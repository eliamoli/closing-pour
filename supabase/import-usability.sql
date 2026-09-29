-- Apply after live-documents.sql. Prior receipts and measurements remain intact.
begin;
alter table public.products alter column brand drop not null, alter column category drop not null, alter column size_ml drop not null;
create table public.document_import_rows(
 document_id uuid not null references public.inventory_documents(id),row_key text not null check(length(row_key) between 1 and 80),
 organization_id uuid not null references public.organizations(id),bar_area_id uuid not null,mode text not null,
 product_id uuid not null,receipt jsonb not null,created_at timestamptz not null default now(),primary key(document_id,row_key),
 foreign key(organization_id,bar_area_id) references public.bar_areas(organization_id,id),
 foreign key(organization_id,product_id) references public.products(organization_id,id));
alter table public.document_import_rows enable row level security;
revoke all on public.document_import_rows from public,anon,authenticated;
grant select on public.document_import_rows to authenticated;grant all on public.document_import_rows to service_role;
create policy import_rows_read on public.document_import_rows for select to authenticated using(public.has_role(organization_id,array['owner','manager']));
create table public.import_drafts(
 organization_id uuid not null references public.organizations(id),user_id uuid not null references auth.users(id),bar_area_id uuid not null,
 body jsonb not null check(octet_length(body::text)<=1000000),updated_at timestamptz not null default now(),expires_at timestamptz not null default now()+interval '72 hours',
 primary key(organization_id,user_id,bar_area_id),foreign key(organization_id,bar_area_id) references public.bar_areas(organization_id,id));
alter table public.import_drafts enable row level security;
revoke all on public.import_drafts from public,anon,authenticated;
grant select,insert,update,delete on public.import_drafts to authenticated;grant all on public.import_drafts to service_role;
create policy draft_read on public.import_drafts for select to authenticated using(user_id=auth.uid() and expires_at>now() and public.has_role(organization_id,array['owner','manager']));
create policy draft_create on public.import_drafts for insert to authenticated with check(user_id=auth.uid() and expires_at<=now()+interval '73 hours' and public.has_role(organization_id,array['owner','manager']));
create policy draft_update on public.import_drafts for update to authenticated using(user_id=auth.uid() and public.has_role(organization_id,array['owner','manager'])) with check(user_id=auth.uid() and expires_at<=now()+interval '73 hours' and public.has_role(organization_id,array['owner','manager']));
create policy draft_delete on public.import_drafts for delete to authenticated using(user_id=auth.uid() and public.has_role(organization_id,array['owner','manager']));
create function inventory_private.import_document_line(p_request uuid,p_area uuid,p_document uuid,p_review jsonb) returns jsonb language plpgsql security definer set search_path='' as $$
declare d public.inventory_documents;org uuid;payload jsonb;prior inventory_private.requests;r jsonb;p public.products;s public.inventory_balances;qty integer;seen uuid[]:='{}';created integer:=0;total integer:=0;eid uuid;result jsonb;mode text;
begin
 select * into d from public.inventory_documents where id=p_document for update;
 if not found or auth.uid() is null or not public.has_role(d.organization_id,array['owner','manager']) then raise exception 'Document access denied';end if;org:=d.organization_id;
 if not exists(select 1 from public.bar_areas where id=p_area and organization_id=org) then raise exception 'Area access denied';end if;
 perform pg_advisory_xact_lock(hashtextextended(org::text,84));payload:=jsonb_build_object('area',p_area,'document',p_document,'review',p_review);
 select * into prior from inventory_private.requests where id=p_request;
 if found then if prior.user_id<>auth.uid() or prior.payload<>payload or prior.organization_id<>org then raise exception 'Request already used';end if;return prior.result;end if;

 mode:=p_review->>'mode';if mode not in ('catalog','count','delivery') or (mode='delivery' and d.kind<>'invoice') then raise exception 'Invalid import mode';end if;
 if exists(select 1 from public.inventory_documents x where x.organization_id=org and x.confirmed_at is not null and x.id<>d.id and (x.sha256=d.sha256 or (lower(trim(x.supplier))=lower(trim(p_review->>'supplier')) and lower(trim(x.invoice_number))=lower(trim(p_review->>'invoice_number')) and x.invoice_date=(p_review->>'invoice_date')::date))) and length(trim(coalesce(p_review->>'duplicate_reason','')))<10 then raise exception 'Likely duplicate document. Review previous deliveries and provide an explicit override reason (10 characters minimum)';end if;
 if jsonb_typeof(p_review->'lines') is distinct from 'array' or jsonb_array_length(p_review->'lines') not between 1 and 500 then raise exception 'Review 1 to 500 lines';end if;
 for r in select value from jsonb_array_elements(p_review->'lines') loop
 if (r->>'product_id') is not null then select * into p from public.products where id=(r->>'product_id')::uuid and organization_id=org;if not found then raise exception 'Unknown matched product';end if;
 else
 if coalesce((r->>'create_product')::boolean,false) is not true then raise exception 'Confirm every product match or creation';end if;
 if exists(select 1 from public.products where organization_id=org and lower(brand)=lower(trim(r->>'brand')) and lower(name)=lower(trim(r->>'name')) and size_ml=(r->>'size_ml')::integer) then raise exception 'Product already exists. Match it instead of creating a duplicate';end if;
 insert into public.products(organization_id,brand,name,category,size_ml,barcode) values(org,nullif(trim(r->>'brand'),''),trim(r->>'name'),nullif(trim(r->>'category'),''),(r->>'size_ml')::integer,nullif(r->>'barcode','')) returning * into p;created:=created+1;
 end if;
 if p.id=any(seen) then raise exception 'Combine duplicate product lines before confirming';end if;seen:=array_append(seen,p.id);
 qty:=coalesce((r->>'quantity')::integer,0);
 if qty is not null and qty not between 0 and 100000 then raise exception 'Invalid bottle quantity';end if;
 if (r->>'cases') is not null then
 if (r->>'cases')::integer<0 or (r->>'units_per_case') is null or (r->>'units_per_case')::integer<1 or (r->>'individual_quantity')::integer<0 or qty is distinct from (r->>'cases')::integer*(r->>'units_per_case')::integer+coalesce((r->>'individual_quantity')::integer,0) then raise exception 'Cases multiplied by units per case plus individual bottles must equal confirmed quantity';end if;end if;
 insert into public.inventory_balances(organization_id,bar_area_id,product_id,sealed_bottles) values(org,p_area,p.id,0) on conflict do nothing;
 if found then perform inventory_private.emit(org,p_area,p.id,'INITIAL_COUNT',0,null,null,d.id,'Import initialized sealed stock to zero','');end if;
 select * into s from public.inventory_balances where bar_area_id=p_area and product_id=p.id for update;
 if mode<>'catalog' and qty is not null then
 if s.version<>coalesce((r->>'version')::bigint,0) then raise exception 'Inventory changed since review. Reload and review';end if;
 if mode='delivery' then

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
 result:=jsonb_build_object('products',array_length(seen,1),'created',created,'bottles',total,'mode',mode,'product_id',p.id);
 insert into inventory_private.requests values(p_request,org,auth.uid(),payload,result);return result;
end;$$;

revoke all on function inventory_private.import_document_line(uuid,uuid,uuid,jsonb) from public,anon,authenticated;
create or replace function public.confirm_inventory_document(p_request uuid,p_area uuid,p_document uuid,p_review jsonb) returns jsonb language plpgsql security definer set search_path='' as $$
declare d public.inventory_documents;prior inventory_private.requests;payload jsonb;r jsonb;one jsonb;result jsonb;errors jsonb:='[]';receipts jsonb:='[]';created integer:=0;imported integer:=0;units integer:=0;k text;seen text[]:='{}';state text;msg text;
begin
 select * into d from public.inventory_documents where id=p_document for update;
 if not found or auth.uid() is null or not public.has_role(d.organization_id,array['owner','manager']) then raise exception 'Document access denied';end if;
 if not exists(select 1 from public.bar_areas where id=p_area and organization_id=d.organization_id) then raise exception 'Area access denied';end if;
 perform pg_advisory_xact_lock(hashtextextended(d.organization_id::text,84));
 payload:=jsonb_build_object('area',p_area,'document',p_document,'review',p_review);
 select * into prior from inventory_private.requests where id=p_request;
 if found then if prior.user_id<>auth.uid() or prior.payload<>payload or prior.organization_id<>d.organization_id then raise exception 'Request already used';end if;return prior.result;end if;
 if d.confirmed_at is not null and not exists(select 1 from public.document_import_rows where document_id=d.id) then raise exception 'This document was already confirmed';end if;
 if exists(select 1 from public.document_import_rows where document_id=d.id and (bar_area_id<>p_area or mode<>p_review->>'mode')) then raise exception 'Continue this document with its original area and import action';end if;
 if jsonb_typeof(p_review->'lines') is distinct from 'array' or jsonb_array_length(p_review->'lines') not between 1 and 500 then raise exception 'Review 1 to 500 lines';end if;
 for r in select value from jsonb_array_elements(p_review->'lines') loop
 k:=r->>'row_key';
 if k is null or length(k) not between 1 and 80 or k=any(seen) then raise exception 'Each row needs a unique stable row key';end if;seen:=array_append(seen,k);
 if exists(select 1 from public.document_import_rows where document_id=d.id and row_key=k) then
 receipts:=receipts||jsonb_build_array(jsonb_build_object('row_key',k,'already_imported',true));continue;end if;
 begin
 if (r->>'product_id') is null and coalesce((r->>'separate_product')::boolean,false) is not true and exists(select 1 from public.products p where p.organization_id=d.organization_id and regexp_replace(lower(p.name),'[^a-z0-9]','','g')=regexp_replace(lower(r->>'name'),'[^a-z0-9]','','g') and (p.size_ml is null or (r->>'size_ml') is null or p.size_ml=(r->>'size_ml')::integer) and (p.brand is null or nullif(trim(r->>'brand'),'') is null or regexp_replace(lower(p.brand),'[^a-z0-9]','','g')=regexp_replace(lower(r->>'brand'),'[^a-z0-9]','','g'))) then raise exception 'Possible existing product. Use existing, create separate, or skip.';end if;
 if exists(select 1 from jsonb_each(r) f where f.key in ('quantity','cases','units_per_case','individual_quantity','size_ml') and f.value<>'null'::jsonb and ((f.value#>>'{}')::numeric<>trunc((f.value#>>'{}')::numeric) or (f.value#>>'{}')::numeric<0)) then raise exception 'Bottle counts and size must be nonnegative whole numbers';end if;
 if nullif(trim(r->>'name'),'') is null and (r->>'product_id') is null then raise exception 'Product name is required';end if;
 if (r->>'quantity') is not null and ((r->>'quantity')::numeric<>trunc((r->>'quantity')::numeric) or (r->>'quantity')::numeric not between 0 and 100000) then raise exception 'Total units must be a whole number from 0 to 100000';end if;
 if (r->>'units_per_case') is not null and (r->>'cases') is null then raise exception 'Enter number of cases or clear units per case';end if;
 one:=inventory_private.import_document_line(gen_random_uuid(),p_area,p_document,jsonb_set(p_review,'{lines}',jsonb_build_array(r)));
 if exists(select 1 from public.document_import_rows where document_id=d.id and product_id=(one->>'product_id')::uuid) then raise exception 'This product is already included in this document. Combine duplicate rows or skip.';end if;
 insert into public.document_import_rows(document_id,row_key,organization_id,bar_area_id,mode,product_id,receipt) values(d.id,k,d.organization_id,p_area,p_review->>'mode',(one->>'product_id')::uuid,one);
 imported:=imported+1;created:=created+(one->>'created')::integer;units:=units+(one->>'bottles')::integer;
 receipts:=receipts||jsonb_build_array(jsonb_build_object('row_key',k,'product_id',one->>'product_id'));
 exception when raise_exception or integrity_constraint_violation or data_exception then
 get stacked diagnostics state=returned_sqlstate,msg=message_text;
 errors:=errors||jsonb_build_array(jsonb_build_object('row_key',k,'error',case when state='23505' then 'Product or barcode already exists. Use the existing product.' when state='23514' then 'A field is outside its allowed range. Check size, quantity, barcode and cost.' else msg end));
 end;
 end loop;
 result:=jsonb_build_object('products',imported,'created',created,'matched',imported-created,'bottles',units,'receipts',receipts,'errors',errors,'mode',p_review->>'mode');
 insert into inventory_private.requests values(p_request,d.organization_id,auth.uid(),payload,result);return result;
end;$$;
revoke all on function public.confirm_inventory_document(uuid,uuid,uuid,jsonb) from public,anon;grant execute on function public.confirm_inventory_document(uuid,uuid,uuid,jsonb) to authenticated;
create function public.edit_catalog_product(p_id uuid,p_data jsonb) returns jsonb language plpgsql security definer set search_path='' as $$
declare p public.products;n public.products;
begin
 select * into p from public.products where id=p_id for update;
 if not found or auth.uid() is null or not public.has_role(p.organization_id,array['owner','manager']) then raise exception 'Product access denied';end if;
 update public.products set name=trim(p_data->>'name'),brand=nullif(trim(p_data->>'brand'),''),category=nullif(trim(p_data->>'category'),''),size_ml=(p_data->>'size_ml')::integer,barcode=nullif(p_data->>'barcode',''),tare_weight_g=(p_data->>'tare_weight_g')::numeric where id=p_id returning * into n;
 insert into public.audit_logs(organization_id,actor_id,entity_type,entity_id,action,previous_value,new_value) values(p.organization_id,auth.uid(),'products',p_id,'update',to_jsonb(p),to_jsonb(n));return to_jsonb(n);
end;$$;
revoke all on function public.edit_catalog_product(uuid,jsonb) from public,anon;grant execute on function public.edit_catalog_product(uuid,jsonb) to authenticated;
commit;
