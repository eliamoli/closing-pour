-- Live inventory: additive, transactionally audited state projections.
begin;
create schema if not exists inventory_private;
revoke all on schema inventory_private from public,anon,authenticated;
create table public.inventory_events(
 id uuid primary key default gen_random_uuid(),organization_id uuid not null references public.organizations(id),location_id uuid not null,bar_area_id uuid not null,product_id uuid not null,
 event_type text not null check(event_type in ('INITIAL_COUNT','FULL_BOTTLE_COUNT','OPEN_BOTTLE_MEASUREMENT','VISUAL_ESTIMATE','BOTTLE_OPENED','BOTTLE_FINISHED','DELIVERY_RECEIVED','TRANSFER_IN','TRANSFER_OUT','WASTE','BREAKAGE','MANUAL_ADJUSTMENT','PHYSICAL_RECONCILIATION','SUPPLIER_RETURN','REVIEW_REQUIRED','CALIBRATION')),
 sealed_delta integer, sealed_after integer check(sealed_after>=0),open_bottle_id uuid,measurement_id uuid references public.measurements(id),document_id uuid,
 gross_weight_g numeric, tare_weight_g numeric,liquid_weight_g numeric,volume_ml numeric,weight_reduction_g numeric,visual_fraction numeric,
 user_id uuid references auth.users(id),reason text not null default '',notes text not null default '',source jsonb not null default '{}',created_at timestamptz not null default clock_timestamp(),
 foreign key(organization_id,location_id) references public.locations(organization_id,id),foreign key(organization_id,bar_area_id) references public.bar_areas(organization_id,id),foreign key(organization_id,product_id) references public.products(organization_id,id));
create index inventory_event_timeline on public.inventory_events(bar_area_id,product_id,created_at desc,id);
create table public.inventory_balances(organization_id uuid not null,bar_area_id uuid not null,product_id uuid not null,sealed_bottles integer check(sealed_bottles>=0),version bigint not null default 0,last_count_at timestamptz,last_measured_at timestamptz,last_delivery_at timestamptz,last_adjustment_at timestamptz,primary key(bar_area_id,product_id),foreign key(organization_id,bar_area_id) references public.bar_areas(organization_id,id),foreign key(organization_id,product_id) references public.products(organization_id,id));
create table public.open_bottles(id uuid primary key default gen_random_uuid(),organization_id uuid not null,bar_area_id uuid not null,product_id uuid not null,status text not null default 'open' check(status in ('open','finished')),quantity_basis text not null default 'VISUAL_ESTIMATE' check(quantity_basis in ('VISUAL_ESTIMATE','SCALE_MEASUREMENT','ADJUSTMENT')),gross_weight_g numeric,tare_weight_g numeric,liquid_weight_g numeric,volume_ml numeric,visual_fraction numeric check(visual_fraction in (.25,.5,.75)),measurement_id uuid references public.measurements(id),opened_at timestamptz not null default clock_timestamp(),measured_at timestamptz,finished_at timestamptz,foreign key(organization_id,bar_area_id) references public.bar_areas(organization_id,id),foreign key(organization_id,product_id) references public.products(organization_id,id));
create index open_bottle_lookup on public.open_bottles(bar_area_id,product_id,status);
create table public.product_calibrations(organization_id uuid not null,product_id uuid primary key,tare_weight_g numeric not null check(tare_weight_g between 0 and 10000),full_liquid_weight_g numeric check(full_liquid_weight_g>0 and full_liquid_weight_g<=50000),updated_at timestamptz not null default now(),foreign key(organization_id,product_id) references public.products(organization_id,id));
create table public.product_costs(organization_id uuid not null,product_id uuid primary key,unit_cost numeric not null check(unit_cost>=0 and unit_cost<=100000),updated_at timestamptz not null default now(),foreign key(organization_id,product_id) references public.products(organization_id,id));
create table public.inventory_documents(id uuid primary key default gen_random_uuid(),organization_id uuid not null references public.organizations(id),user_id uuid not null references auth.users(id),kind text not null check(kind in ('invoice','inventory')),filename text not null,storage_path text not null unique,mime_type text not null,byte_size integer not null check(byte_size between 1 and 4000000),sha256 text not null check(length(sha256)=64),supplier text,invoice_number text,invoice_date date,extracted jsonb,confirmed_at timestamptz,created_at timestamptz not null default now());
create index document_duplicate_hash on public.inventory_documents(organization_id,sha256);
create table public.supplier_product_matches(organization_id uuid not null,supplier text not null,supplier_sku text not null,product_id uuid not null,primary key(organization_id,supplier,supplier_sku),foreign key(organization_id,product_id) references public.products(organization_id,id));
create table inventory_private.requests(id uuid primary key,organization_id uuid not null,user_id uuid not null,payload jsonb not null,result jsonb not null);
alter table inventory_private.requests enable row level security;
alter table public.inventory_events enable row level security;
revoke all on public.inventory_events from anon,authenticated;
grant select on public.inventory_events to authenticated;
grant all on public.inventory_events to service_role;
create policy tenant_read on public.inventory_events for select to authenticated using(public.has_role(organization_id));
alter table public.inventory_balances enable row level security;
revoke all on public.inventory_balances from anon,authenticated;
grant select on public.inventory_balances to authenticated;
grant all on public.inventory_balances to service_role;
create policy tenant_read on public.inventory_balances for select to authenticated using(public.has_role(organization_id));
alter table public.open_bottles enable row level security;
revoke all on public.open_bottles from anon,authenticated;
grant select on public.open_bottles to authenticated;
grant all on public.open_bottles to service_role;
create policy tenant_read on public.open_bottles for select to authenticated using(public.has_role(organization_id));
alter table public.product_calibrations enable row level security;
revoke all on public.product_calibrations from anon,authenticated;
grant select on public.product_calibrations to authenticated;
grant all on public.product_calibrations to service_role;
create policy tenant_read on public.product_calibrations for select to authenticated using(public.has_role(organization_id));
alter table public.product_costs enable row level security;
revoke all on public.product_costs from anon,authenticated;
grant select on public.product_costs to authenticated;
grant all on public.product_costs to service_role;
create policy tenant_read on public.product_costs for select to authenticated using(public.has_role(organization_id,array['owner','manager']));
alter table public.inventory_documents enable row level security;
revoke all on public.inventory_documents from anon,authenticated;
grant select on public.inventory_documents to authenticated;
grant all on public.inventory_documents to service_role;
create policy tenant_read on public.inventory_documents for select to authenticated using(public.has_role(organization_id,array['owner','manager']));
alter table public.supplier_product_matches enable row level security;
revoke all on public.supplier_product_matches from anon,authenticated;
grant select on public.supplier_product_matches to authenticated;
grant all on public.supplier_product_matches to service_role;
create policy tenant_read on public.supplier_product_matches for select to authenticated using(public.has_role(organization_id,array['owner','manager']));
create trigger live_event_audit after insert on public.inventory_events for each row execute function public.audit_insert();
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types) values('inventory-documents','inventory-documents',false,4000000,array['application/pdf','image/jpeg','image/png','image/webp','text/csv','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet','application/vnd.ms-excel']);

-- Central mutation primitive is private. Only validated public transactions call it.
create function inventory_private.emit(p_org uuid,p_area uuid,p_product uuid,p_type text,p_delta integer,p_bottle uuid,p_measurement uuid,p_doc uuid,p_reason text,p_notes text,p_source jsonb default '{}') returns uuid language plpgsql set search_path='' as $$
declare eid uuid;begin
 insert into public.inventory_events(organization_id,location_id,bar_area_id,product_id,event_type,sealed_delta,sealed_after,open_bottle_id,measurement_id,document_id,user_id,reason,notes,source,gross_weight_g,tare_weight_g,liquid_weight_g,volume_ml,visual_fraction,weight_reduction_g)
 select p_org,a.location_id,p_area,p_product,p_type,p_delta,s.sealed_bottles,p_bottle,p_measurement,p_doc,auth.uid(),coalesce(p_reason,''),coalesce(p_notes,''),p_source,b.gross_weight_g,b.tare_weight_g,b.liquid_weight_g,b.volume_ml,b.visual_fraction,(p_source->>'weight_reduction_g')::numeric
 from public.bar_areas a join public.inventory_balances s on s.bar_area_id=a.id and s.product_id=p_product left join public.open_bottles b on b.id=p_bottle where a.id=p_area returning id into eid;
 return eid;end;$$;
create function public.inventory_action(p_request uuid,p_area uuid,p_product uuid,p_action text,p_data jsonb) returns jsonb language plpgsql security definer set search_path='' as $$
declare org uuid;s public.inventory_balances;b public.open_bottles;prior inventory_private.requests;payload jsonb;res jsonb;v integer;n integer;dest uuid;bid uuid;eid uuid;cal public.product_calibrations;man boolean;
begin
 select organization_id into org from public.bar_areas where id=p_area;
 if auth.uid() is null or org is null or not public.has_role(org) or not exists(select 1 from public.products where id=p_product and organization_id=org) then raise exception 'Inventory access denied';end if;
 man:=public.has_role(org,array['owner','manager']);
 if not man and p_action not in ('consumed','review','finish') then raise exception 'Owner or manager required';end if;
 perform pg_advisory_xact_lock(hashtextextended(org::text,84));payload:=jsonb_build_object('area',p_area,'product',p_product,'action',p_action,'data',p_data);
 select * into prior from inventory_private.requests where id=p_request;
 if found then if prior.user_id<>auth.uid() or prior.organization_id<>org or prior.payload<>payload then raise exception 'Request already used';end if;return prior.result;end if;
 insert into public.inventory_balances(organization_id,bar_area_id,product_id) values(org,p_area,p_product) on conflict do nothing;
 select * into s from public.inventory_balances where bar_area_id=p_area and product_id=p_product for update;
 if (p_data->>'version') is null or s.version<>(p_data->>'version')::bigint then raise exception 'Inventory changed. Refresh and review before saving';end if;
 if length(trim(coalesce(p_data->>'reason','')))<3 then raise exception 'Provide a reason';end if;
 if p_action='count' then
 v:=(p_data->>'quantity')::integer;if v is null or v not between 0 and 100000 then raise exception 'Enter a whole count';end if;
 update public.inventory_balances set sealed_bottles=v,last_count_at=clock_timestamp() where bar_area_id=p_area and product_id=p_product;
 eid:=inventory_private.emit(org,p_area,p_product,case when s.sealed_bottles is null then 'INITIAL_COUNT' else 'FULL_BOTTLE_COUNT' end,v-s.sealed_bottles,null,null,null,p_data->>'reason',p_data->>'notes');
 elsif p_action='visual' then
 if (p_data->>'fraction')::numeric not in (.25,.5,.75) or (p_data->>'fraction') is null then raise exception 'Choose a quarter, half or three quarters';end if;
 if (p_data->>'bottle_id') is not null then raise exception 'Visual fallback creates a separate unweighed bottle; it cannot replace a measurement';end if;
 insert into public.open_bottles(organization_id,bar_area_id,product_id,visual_fraction) values(org,p_area,p_product,(p_data->>'fraction')::numeric) returning id into bid;
 eid:=inventory_private.emit(org,p_area,p_product,'VISUAL_ESTIMATE',0,bid,null,null,p_data->>'reason',p_data->>'notes');
 elsif p_action='consumed' then
 n:=(p_data->>'quantity')::integer;if n is null or n not between 1 and 100 then raise exception 'Enter 1 to 100 additional bottles';end if;
 if s.sealed_bottles is null or s.sealed_bottles<n then raise exception 'Count or correct sealed stock first';end if;
 for v in 1..n loop
 update public.inventory_balances set sealed_bottles=sealed_bottles-1 where bar_area_id=p_area and product_id=p_product;
 insert into public.open_bottles(organization_id,bar_area_id,product_id,status,finished_at) values(org,p_area,p_product,'finished',clock_timestamp()) returning id into bid;
 perform inventory_private.emit(org,p_area,p_product,'BOTTLE_OPENED',-1,bid,null,null,p_data->>'reason',p_data->>'notes');
 eid:=inventory_private.emit(org,p_area,p_product,'BOTTLE_FINISHED',0,bid,null,null,p_data->>'reason',p_data->>'notes');end loop;
 elsif p_action='finish' then
 bid:=(p_data->>'bottle_id')::uuid;select * into b from public.open_bottles where id=bid and organization_id=org and bar_area_id=p_area and product_id=p_product and status='open' for update;
 if not found then raise exception 'Choose an active open bottle';end if;
 update public.open_bottles set status='finished',finished_at=clock_timestamp() where id=bid;
 eid:=inventory_private.emit(org,p_area,p_product,'BOTTLE_FINISHED',0,bid,null,null,p_data->>'reason',p_data->>'notes');
 elsif p_action='review' then eid:=inventory_private.emit(org,p_area,p_product,'REVIEW_REQUIRED',0,null,null,null,p_data->>'reason',p_data->>'notes');
 elsif p_action='calibrate' then
 insert into public.product_calibrations(organization_id,product_id,tare_weight_g,full_liquid_weight_g) values(org,p_product,(p_data->>'tare_weight_g')::numeric,(p_data->>'full_liquid_weight_g')::numeric) on conflict(product_id) do update set tare_weight_g=excluded.tare_weight_g,full_liquid_weight_g=excluded.full_liquid_weight_g,updated_at=clock_timestamp();
 eid:=inventory_private.emit(org,p_area,p_product,'CALIBRATION',0,null,null,null,p_data->>'reason',p_data->>'notes',p_data);
 else
 if p_action not in ('WASTE','BREAKAGE','MANUAL_ADJUSTMENT','SUPPLIER_RETURN','TRANSFER_OUT','PHYSICAL_RECONCILIATION') then raise exception 'Unknown action';end if;
 bid:=(p_data->>'bottle_id')::uuid;
 if bid is not null then
 select * into b from public.open_bottles where id=bid and organization_id=org and bar_area_id=p_area and product_id=p_product and status='open' for update;
 if not found or p_action not in ('WASTE','BREAKAGE') then raise exception 'Choose an open bottle for waste or breakage';end if;
 if p_data->>'finish'='true' then update public.open_bottles set status='finished',finished_at=clock_timestamp() where id=bid;
 else
 if b.gross_weight_g is null or (p_data->>'grams') is null or (p_data->>'grams')::numeric<=0 or (p_data->>'grams')::numeric>b.gross_weight_g-coalesce(b.tare_weight_g,0) then raise exception 'Invalid liquid loss weight';end if;
 update public.open_bottles set quantity_basis='ADJUSTMENT',gross_weight_g=gross_weight_g-(p_data->>'grams')::numeric,liquid_weight_g=liquid_weight_g-(p_data->>'grams')::numeric,volume_ml=null where id=bid;end if;
 eid:=inventory_private.emit(org,p_area,p_product,p_action,0,bid,null,null,p_data->>'reason',p_data->>'notes',p_data);
 if p_data->>'finish'='true' then perform inventory_private.emit(org,p_area,p_product,'BOTTLE_FINISHED',0,bid,null,null,p_data->>'reason',p_data->>'notes');end if;
 else
 v:=(p_data->>'quantity')::integer;if v is null or v=0 or abs(v)>100000 or (p_action not in ('MANUAL_ADJUSTMENT','PHYSICAL_RECONCILIATION') and v<=0) then raise exception 'Invalid bottle quantity';end if;
 if p_action not in ('MANUAL_ADJUSTMENT','PHYSICAL_RECONCILIATION') then v:=-v;end if;
 if s.sealed_bottles is null or s.sealed_bottles+v<0 then raise exception 'Count or correct sealed stock first';end if;
 update public.inventory_balances set sealed_bottles=sealed_bottles+v,last_adjustment_at=clock_timestamp() where bar_area_id=p_area and product_id=p_product;
 eid:=inventory_private.emit(org,p_area,p_product,p_action,v,null,null,null,p_data->>'reason',p_data->>'notes');
 if p_action='TRANSFER_OUT' then
 dest:=(p_data->>'destination')::uuid;if dest=p_area or not exists(select 1 from public.bar_areas where id=dest and organization_id=org) then raise exception 'Choose a different area in this organization';end if;
 insert into public.inventory_balances(organization_id,bar_area_id,product_id) values(org,dest,p_product) on conflict do nothing;
 if (select sealed_bottles from public.inventory_balances where bar_area_id=dest and product_id=p_product) is null then raise exception 'Count destination stock first';end if;
 update public.inventory_balances set sealed_bottles=sealed_bottles-v,version=version+1,last_adjustment_at=clock_timestamp() where bar_area_id=dest and product_id=p_product;
 perform inventory_private.emit(org,dest,p_product,'TRANSFER_IN',-v,null,null,null,p_data->>'reason',p_data->>'notes',jsonb_build_object('transfer_event',eid));end if;
 end if;
 end if;
 if p_action in ('WASTE','BREAKAGE','MANUAL_ADJUSTMENT','SUPPLIER_RETURN','TRANSFER_OUT','PHYSICAL_RECONCILIATION') then update public.inventory_balances set last_adjustment_at=clock_timestamp() where bar_area_id=p_area and product_id=p_product;end if;
 update public.inventory_balances set version=version+1 where bar_area_id=p_area and product_id=p_product;
 res:=jsonb_build_object('event_id',eid);insert into inventory_private.requests values(p_request,org,auth.uid(),payload,res);return res;
end;$$;

-- Existing photo validation remains the only way to create a scale reading.
create function public.save_live_measurement(p_attempt uuid,p_product uuid,p_gross numeric,p_reason text,p_gross_confirmed boolean,p_bottle uuid,p_mode text,p_version bigint,p_extra integer default 0) returns uuid language plpgsql security definer set search_path='' as $$
declare a public.vision_attempts;s public.inventory_balances;b public.open_bottles;cal public.product_calibrations;mid uuid;bid uuid;eid uuid;tare numeric;fullmass numeric;previous numeric;i integer;extra_bid uuid;
begin
 select * into a from public.vision_attempts where id=p_attempt;
 if a.user_id is distinct from auth.uid() or not public.has_role(a.organization_id) then raise exception 'Unauthorized attempt';end if;
 perform pg_advisory_xact_lock(hashtextextended(a.organization_id::text,84));
 select m.id into mid from public.measurements m join public.inventory_events e on e.measurement_id=m.id where m.attempt_id=p_attempt and e.event_type='OPEN_BOTTLE_MEASUREMENT' limit 1;
 if mid is not null then if not exists(select 1 from public.inventory_events where measurement_id=mid and event_type='OPEN_BOTTLE_MEASUREMENT' and source->>'mode'=p_mode and (source->>'selected_bottle')::uuid is not distinct from p_bottle and (source->>'additional')::integer=p_extra) then raise exception 'Photo already saved with a different inventory selection';end if;return public.save_measurement(p_attempt,p_product,p_gross,p_reason,p_gross_confirmed);end if;
 insert into public.inventory_balances(organization_id,bar_area_id,product_id) values(a.organization_id,a.bar_area_id,p_product) on conflict do nothing;
 select * into s from public.inventory_balances where bar_area_id=a.bar_area_id and product_id=p_product for update;
 if p_version is null or s.version<>p_version then raise exception 'Inventory changed. Refresh bottle choices before saving';end if;
 if p_extra is null or p_extra not between 0 and 100 or (p_extra>0 and p_mode<>'rollover') then raise exception 'Invalid additional bottles';end if;
 if p_mode is null or p_mode not in ('existing','initial','opened','rollover') then raise exception 'Choose which open bottle is on the scale';end if;
 if p_mode in ('existing','rollover') then
 select * into b from public.open_bottles where id=p_bottle and organization_id=a.organization_id and product_id=p_product and bar_area_id=a.bar_area_id and status='open' for update;
 if not found then raise exception 'Choose an active open bottle';end if;
 previous:=b.gross_weight_g;
 if p_mode='existing' and p_gross>previous+2.835 then raise exception 'Weight increased. Confirm a new bottle, correct the reading, or flag for review';end if;
 end if;
 if p_mode in ('opened','rollover') then
 if s.sealed_bottles is null or s.sealed_bottles<1+p_extra then raise exception 'Count or correct sealed stock before opening a bottle';end if;
 if p_mode='rollover' then
 update public.open_bottles set status='finished',finished_at=clock_timestamp() where id=b.id;
 perform inventory_private.emit(a.organization_id,a.bar_area_id,p_product,'BOTTLE_FINISHED',0,b.id,null,null,'Confirmed bottle rollover',p_reason);
 end if;
 update public.inventory_balances set sealed_bottles=sealed_bottles-1 where bar_area_id=a.bar_area_id and product_id=p_product;
 end if;
 mid:=public.save_measurement(p_attempt,p_product,p_gross,p_reason,p_gross_confirmed);
 select * into cal from public.product_calibrations where product_id=p_product;
 select coalesce(cal.tare_weight_g,p.tare_weight_g),cal.full_liquid_weight_g into tare,fullmass from public.products p where p.id=p_product;
 if tare is not null and p_gross<tare then raise exception 'Gross weight is below empty-bottle tare. Check the reading or calibration';end if;
 if p_mode='existing' then bid:=b.id;
 else insert into public.open_bottles(organization_id,bar_area_id,product_id) values(a.organization_id,a.bar_area_id,p_product) returning id into bid;end if;
 update public.open_bottles set quantity_basis='SCALE_MEASUREMENT',gross_weight_g=p_gross,tare_weight_g=tare,liquid_weight_g=p_gross-tare,volume_ml=case when fullmass is not null and p_gross-tare<=fullmass then (p_gross-tare)/fullmass*(select size_ml from public.products where id=p_product) else null end,visual_fraction=null,measurement_id=mid,measured_at=clock_timestamp() where id=bid;
 if p_mode<>'existing' then perform inventory_private.emit(a.organization_id,a.bar_area_id,p_product,case when p_mode='initial' then 'INITIAL_COUNT' else 'BOTTLE_OPENED' end,case when p_mode='initial' then 0 else -1 end,bid,mid,null,case when p_mode='initial' then 'Existing open bottle added to baseline' else 'Confirmed new bottle opened' end,p_reason);end if;
 if p_extra>0 then for i in 1..p_extra loop
 update public.inventory_balances set sealed_bottles=sealed_bottles-1 where bar_area_id=a.bar_area_id and product_id=p_product;
 insert into public.open_bottles(organization_id,bar_area_id,product_id,status,finished_at) values(a.organization_id,a.bar_area_id,p_product,'finished',clock_timestamp()) returning id into extra_bid;
 perform inventory_private.emit(a.organization_id,a.bar_area_id,p_product,'BOTTLE_OPENED',-1,extra_bid,null,null,'Additional full bottle consumed during rollover',p_reason);
 perform inventory_private.emit(a.organization_id,a.bar_area_id,p_product,'BOTTLE_FINISHED',0,extra_bid,null,null,'Additional full bottle consumed during rollover',p_reason);
 end loop;end if;
 eid:=inventory_private.emit(a.organization_id,a.bar_area_id,p_product,'OPEN_BOTTLE_MEASUREMENT',0,bid,mid,null,p_reason,'',jsonb_build_object('mode',p_mode,'selected_bottle',p_bottle,'additional',p_extra,'weight_reduction_g',case when p_mode='existing' then greatest(previous-p_gross,0) else null end));
 update public.inventory_balances set version=version+1,last_measured_at=clock_timestamp() where bar_area_id=a.bar_area_id and product_id=p_product;
 return mid;
end;$$;
-- No exposed write paths for projections or the event ledger.
revoke all on function public.inventory_action(uuid,uuid,uuid,text,jsonb),public.save_live_measurement(uuid,uuid,numeric,text,boolean,uuid,text,bigint,integer) from public,anon;
grant execute on function public.inventory_action(uuid,uuid,uuid,text,jsonb),public.save_live_measurement(uuid,uuid,numeric,text,boolean,uuid,text,bigint,integer) to authenticated;
revoke all on all functions in schema inventory_private from public,anon,authenticated;
-- Ledger rows can never be overwritten, even through a privileged client.
create function inventory_private.immutable_event() returns trigger language plpgsql set search_path='' as $$begin raise exception 'Inventory events are append only';end;$$;
create trigger immutable_inventory_event before update or delete on public.inventory_events for each row execute function inventory_private.immutable_event();
revoke all on function inventory_private.immutable_event() from public,anon,authenticated;
revoke execute on function public.save_measurement(uuid,uuid,numeric,text,boolean) from anon,authenticated;
commit;
