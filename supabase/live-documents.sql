-- Import confirmation is atomic: reviewed lines, receipts, costs and stock commit together.
begin;
create function public.confirm_inventory_document(p_request uuid,p_area uuid,p_document uuid,p_review jsonb) returns jsonb language plpgsql security definer set search_path='' as $$
declare d public.inventory_documents;org uuid;payload jsonb;prior inventory_private.requests;r jsonb;p public.products;s public.inventory_balances;qty integer;seen uuid[]:='{}';created integer:=0;total integer:=0;eid uuid;result jsonb;mode text;
begin
 select * into d from public.inventory_documents where id=p_document for update;
 if not found or auth.uid() is null or not public.has_role(d.organization_id,array['owner','manager']) then raise exception 'Document access denied';end if;org:=d.organization_id;
 if not exists(select 1 from public.bar_areas where id=p_area and organization_id=org) then raise exception 'Area access denied';end if;
 perform pg_advisory_xact_lock(hashtextextended(org::text,84));payload:=jsonb_build_object('area',p_area,'document',p_document,'review',p_review);
 select * into prior from inventory_private.requests where id=p_request;
 if found then if prior.user_id<>auth.uid() or prior.payload<>payload or prior.organization_id<>org then raise exception 'Request already used';end if;return prior.result;end if;
 if d.confirmed_at is not null then raise exception 'This document was already confirmed';end if;
 mode:=p_review->>'mode';if mode not in ('catalog','count','delivery') or (mode='delivery' and d.kind<>'invoice') then raise exception 'Invalid import mode';end if;
 if mode='delivery' and (length(trim(coalesce(p_review->>'supplier','')))<1 or length(trim(coalesce(p_review->>'invoice_number','')))<1 or (p_review->>'invoice_date') is null) then raise exception 'Confirm supplier, invoice number and date';end if;
 if exists(select 1 from public.inventory_documents x where x.organization_id=org and x.confirmed_at is not null and x.id<>d.id and (x.sha256=d.sha256 or (lower(trim(x.supplier))=lower(trim(p_review->>'supplier')) and lower(trim(x.invoice_number))=lower(trim(p_review->>'invoice_number')) and x.invoice_date=(p_review->>'invoice_date')::date))) and length(trim(coalesce(p_review->>'duplicate_reason','')))<10 then raise exception 'Likely duplicate document. Review previous deliveries and provide an explicit override reason (10 characters minimum)';end if;
 if jsonb_typeof(p_review->'lines') is distinct from 'array' or jsonb_array_length(p_review->'lines') not between 1 and 500 then raise exception 'Review 1 to 500 lines';end if;
 for r in select value from jsonb_array_elements(p_review->'lines') loop
 if (r->>'product_id') is not null then select * into p from public.products where id=(r->>'product_id')::uuid and organization_id=org;if not found then raise exception 'Unknown matched product';end if;
 else
 if coalesce((r->>'create_product')::boolean,false) is not true then raise exception 'Confirm every product match or creation';end if;
 if exists(select 1 from public.products where organization_id=org and lower(brand)=lower(trim(r->>'brand')) and lower(name)=lower(trim(r->>'name')) and size_ml=(r->>'size_ml')::integer) then raise exception 'Product already exists. Match it instead of creating a duplicate';end if;
 insert into public.products(organization_id,brand,name,category,size_ml,barcode) values(org,trim(r->>'brand'),trim(r->>'name'),trim(r->>'category'),(r->>'size_ml')::integer,nullif(r->>'barcode','')) returning * into p;created:=created+1;
 end if;
 if p.id=any(seen) then raise exception 'Combine duplicate product lines before confirming';end if;seen:=array_append(seen,p.id);
 qty:=(r->>'quantity')::integer;
 if qty is not null and qty not between 0 and 100000 then raise exception 'Invalid bottle quantity';end if;
 if (r->>'cases') is not null then
 if (r->>'cases')::integer<0 or (r->>'units_per_case') is null or (r->>'units_per_case')::integer<1 or (r->>'individual_quantity')::integer<0 or qty is distinct from (r->>'cases')::integer*(r->>'units_per_case')::integer+coalesce((r->>'individual_quantity')::integer,0) then raise exception 'Cases multiplied by units per case plus individual bottles must equal confirmed quantity';end if;end if;
 insert into public.inventory_balances(organization_id,bar_area_id,product_id) values(org,p_area,p.id) on conflict do nothing;
 select * into s from public.inventory_balances where bar_area_id=p_area and product_id=p.id for update;
 if mode<>'catalog' and qty is not null then
 if s.version<>coalesce((r->>'version')::bigint,0) then raise exception 'Inventory changed since review. Reload and review';end if;
 if mode='delivery' then
 if qty<1 then raise exception 'Delivery quantity must be positive';end if;
 if s.sealed_bottles is null and coalesce((r->>'start_at_zero')::boolean,false) is not true then raise exception 'Starting stock unknown. Confirm a zero starting count or establish inventory before receiving';end if;
 if s.sealed_bottles is null then update public.inventory_balances set sealed_bottles=0,last_count_at=clock_timestamp() where bar_area_id=p_area and product_id=p.id;perform inventory_private.emit(org,p_area,p.id,'INITIAL_COUNT',null,null,null,d.id,'Manager confirmed zero sealed bottles before delivery','');end if;
 update public.inventory_balances set sealed_bottles=sealed_bottles+qty,version=version+1,last_delivery_at=clock_timestamp() where bar_area_id=p_area and product_id=p.id;
 eid:=inventory_private.emit(org,p_area,p.id,'DELIVERY_RECEIVED',qty,null,null,d.id,'Confirmed supplier delivery',p_review->>'duplicate_reason');
 else
 update public.inventory_balances set sealed_bottles=qty,version=version+1,last_count_at=clock_timestamp() where bar_area_id=p_area and product_id=p.id;
 eid:=inventory_private.emit(org,p_area,p.id,case when s.sealed_bottles is null then 'INITIAL_COUNT' else 'FULL_BOTTLE_COUNT' end,qty-s.sealed_bottles,null,null,d.id,'Confirmed inventory document','');end if;total:=total+qty;
 elsif mode='delivery' then raise exception 'Confirm a quantity for each delivery item';end if;
 if p_review->>'update_costs'='true' and (r->>'unit_cost') is not null then
 insert into public.product_costs(organization_id,product_id,unit_cost) values(org,p.id,(r->>'unit_cost')::numeric) on conflict(product_id) do update set unit_cost=excluded.unit_cost,updated_at=clock_timestamp();end if;
 if length(trim(coalesce(r->>'supplier_sku','')))>0 and length(trim(coalesce(p_review->>'supplier','')))>0 then
 insert into public.supplier_product_matches values(org,lower(trim(p_review->>'supplier')),lower(trim(r->>'supplier_sku')),p.id) on conflict(organization_id,supplier,supplier_sku) do update set product_id=excluded.product_id;end if;
 end loop;
 update public.inventory_documents set supplier=p_review->>'supplier',invoice_number=p_review->>'invoice_number',invoice_date=(p_review->>'invoice_date')::date,confirmed_at=clock_timestamp() where id=d.id;
 result:=jsonb_build_object('products',array_length(seen,1),'created',created,'bottles',total,'mode',mode);
 insert into inventory_private.requests values(p_request,org,auth.uid(),payload,result);return result;
end;$$;
revoke all on function public.confirm_inventory_document(uuid,uuid,uuid,jsonb) from public,anon;grant execute on function public.confirm_inventory_document(uuid,uuid,uuid,jsonb) to authenticated;
-- Preserve old worksheet snapshots as explicit baselines, never reinterpret them as scale readings.
do $$declare r record;i integer;bid uuid;begin
 for r in select * from public.current_inventory loop
 insert into public.inventory_balances(organization_id,bar_area_id,product_id,sealed_bottles,last_count_at,version) values(r.organization_id,r.bar_area_id,r.product_id,r.sealed_bottles,r.created_at,1) on conflict do nothing;
 perform inventory_private.emit(r.organization_id,r.bar_area_id,r.product_id,'INITIAL_COUNT',null,null,null,null,'Imported last worksheet snapshot','Historical visual estimates; open bottles must be identified and weighed',jsonb_build_object('observation_id',r.id));
 for i in 1..coalesce(r.quarter_bottles,0)+coalesce(r.half_bottles,0)+coalesce(r.three_quarter_bottles,0) loop
 insert into public.open_bottles(organization_id,bar_area_id,product_id,visual_fraction,opened_at) values(r.organization_id,r.bar_area_id,r.product_id,case when i<=coalesce(r.quarter_bottles,0) then .25 when i<=coalesce(r.quarter_bottles,0)+coalesce(r.half_bottles,0) then .5 else .75 end,r.created_at) returning id into bid;
 perform inventory_private.emit(r.organization_id,r.bar_area_id,r.product_id,'VISUAL_ESTIMATE',0,bid,null,null,'Migrated worksheet visual estimate','',jsonb_build_object('observation_id',r.id));end loop;end loop;end;$$;
-- Freeze superseded quantity snapshots. Existing history remains readable.
revoke insert on public.inventory_observations from authenticated;
commit;
