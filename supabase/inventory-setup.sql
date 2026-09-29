begin;
create table public.inventory_observations (
 id uuid primary key default gen_random_uuid(), organization_id uuid not null,bar_area_id uuid not null,product_id uuid not null,
 user_id uuid not null references auth.users(id),sealed_bottles integer check(sealed_bottles between 0 and 100000),quarter_bottles integer check(quarter_bottles between 0 and 100000),half_bottles integer check(half_bottles between 0 and 100000),three_quarter_bottles integer check(three_quarter_bottles between 0 and 100000),created_at timestamptz not null default clock_timestamp(),
 foreign key(organization_id,bar_area_id) references public.bar_areas(organization_id,id),foreign key(organization_id,product_id) references public.products(organization_id,id),check(num_nonnulls(sealed_bottles,quarter_bottles,half_bottles,three_quarter_bottles)>0));
create index inventory_latest_lookup on public.inventory_observations(bar_area_id,product_id,created_at desc,id desc);
create table public.inventory_setup_batches(id uuid primary key,organization_id uuid not null references public.organizations(id),user_id uuid not null references auth.users(id),payload jsonb not null,result jsonb not null,created_at timestamptz not null default now());
alter table public.inventory_observations enable row level security;
alter table public.inventory_setup_batches enable row level security;
create policy inventory_read on public.inventory_observations for select to authenticated using(public.has_role(organization_id));
create policy inventory_insert on public.inventory_observations for insert to authenticated with check(user_id=auth.uid() and public.has_role(organization_id,array['owner','manager']));
create policy setup_read on public.inventory_setup_batches for select to authenticated using(user_id=auth.uid() and public.has_role(organization_id,array['owner','manager']));
create policy setup_insert on public.inventory_setup_batches for insert to authenticated with check(user_id=auth.uid() and public.has_role(organization_id,array['owner','manager']));
revoke all on public.inventory_observations,public.inventory_setup_batches from anon,authenticated;
grant select,insert on public.inventory_observations,public.inventory_setup_batches to authenticated;
create trigger inventory_audit after insert on public.inventory_observations for each row execute function public.audit_insert();
create view public.current_inventory with(security_invoker=true) as select distinct on(bar_area_id,product_id) * from public.inventory_observations order by bar_area_id,product_id,created_at desc,id desc;
revoke all on public.current_inventory from anon,authenticated;grant select on public.current_inventory to authenticated;
create function public.save_inventory_setup(p_org uuid,p_area uuid,p_request uuid,p_rows jsonb) returns jsonb language plpgsql security invoker set search_path='' as $$
declare r jsonb;p public.products;old public.inventory_observations;prior public.inventory_setup_batches;payload jsonb;result jsonb;added integer:=0;counted integer:=0;k text;keys text[]:='{}';seen uuid[]:='{}';matches integer;
begin
 if auth.uid() is null or not public.has_role(p_org,array['owner','manager']) then raise exception 'Owner or manager access required';end if;
 if not exists(select 1 from public.bar_areas where id=p_area and organization_id=p_org) then raise exception 'Bar area access required';end if;
 if jsonb_typeof(p_rows) is distinct from 'array' or jsonb_array_length(p_rows) not between 1 and 500 then raise exception 'Use 1 to 500 rows per save';end if;
 perform pg_advisory_xact_lock(hashtextextended(p_org::text,42));
 payload:=jsonb_build_object('area',p_area,'rows',p_rows);
 select * into prior from public.inventory_setup_batches where id=p_request;
 if found then if prior.payload<>payload or prior.organization_id<>p_org then raise exception 'Request already used with different data';end if;return prior.result;end if;
 for r in select value from jsonb_array_elements(p_rows) loop
 k:=jsonb_build_array(lower(trim(r->>'brand')),lower(trim(r->>'name')),(r->>'size_ml')::integer)::text;
 if k=any(keys) then raise exception 'Duplicate product in worksheet';end if;keys:=array_append(keys,k);
 select count(*) into matches from public.products where organization_id=p_org and lower(brand)=lower(trim(r->>'brand')) and lower(name)=lower(trim(r->>'name')) and size_ml=(r->>'size_ml')::integer;
 if matches>1 then raise exception 'Ambiguous existing product; resolve catalog duplicates first';end if;
 select * into p from public.products where organization_id=p_org and lower(brand)=lower(trim(r->>'brand')) and lower(name)=lower(trim(r->>'name')) and size_ml=(r->>'size_ml')::integer;
 if not found then
 insert into public.products(organization_id,brand,name,category,size_ml,barcode,tare_weight_g) values(p_org,trim(r->>'brand'),trim(r->>'name'),trim(r->>'category'),(r->>'size_ml')::integer,nullif(r->>'barcode',''),(r->>'tare_weight_g')::numeric) returning * into p;added:=added+1;
 else
 if lower(p.category)<>lower(trim(r->>'category')) or (nullif(r->>'barcode','') is not null and (r->>'barcode') is distinct from p.barcode) or ((r->>'tare_weight_g') is not null and (r->>'tare_weight_g')::numeric is distinct from p.tare_weight_g) then raise exception 'Existing product details differ; no products were overwritten';end if;
 end if;
 if p.id=any(seen) then raise exception 'Duplicate product';end if;seen:=array_append(seen,p.id);
 if num_nonnulls(r->>'sealed_bottles',r->>'quarter_bottles',r->>'half_bottles',r->>'three_quarter_bottles')>0 then
 select * into old from public.inventory_observations where bar_area_id=p_area and product_id=p.id order by created_at desc,id desc limit 1;
 if old.id is distinct from (r->>'expected_observation_id')::uuid then raise exception 'Inventory changed since this worksheet loaded. Reload quantities before saving';end if;
 insert into public.inventory_observations(organization_id,bar_area_id,product_id,user_id,sealed_bottles,quarter_bottles,half_bottles,three_quarter_bottles) values(p_org,p_area,p.id,auth.uid(),coalesce((r->>'sealed_bottles')::integer,old.sealed_bottles),coalesce((r->>'quarter_bottles')::integer,old.quarter_bottles),coalesce((r->>'half_bottles')::integer,old.half_bottles),coalesce((r->>'three_quarter_bottles')::integer,old.three_quarter_bottles));counted:=counted+1;
 end if;
 end loop;
 result:=jsonb_build_object('added',added,'counted',counted,'matched',jsonb_array_length(p_rows)-added);
 insert into public.inventory_setup_batches(id,organization_id,user_id,payload,result) values(p_request,p_org,auth.uid(),payload,result);
 return result;
end;$$;
revoke all on function public.save_inventory_setup(uuid,uuid,uuid,jsonb) from public,anon;grant execute on function public.save_inventory_setup(uuid,uuid,uuid,jsonb) to authenticated;
commit;
