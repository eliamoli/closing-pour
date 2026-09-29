-- Additive operational count progress; apply after live-inventory.sql and field-measurement.sql.
-- Kept as a standalone deployment script because the installed migration CLI cannot create its profile directory.
begin;
create table public.inventory_count_sessions(
 id uuid primary key default gen_random_uuid(),organization_id uuid not null,bar_area_id uuid not null,
 started_by uuid not null references auth.users(id),status text not null default 'active' check(status in ('active','completed','completed_with_exceptions')),
 revision bigint not null default 0,torch_enabled boolean not null default false,started_at timestamptz not null default clock_timestamp(),updated_at timestamptz not null default clock_timestamp(),finished_at timestamptz,
 unique(organization_id,id),foreign key(organization_id,bar_area_id) references public.bar_areas(organization_id,id),
 check((status='active' and finished_at is null) or (status<>'active' and finished_at is not null))
);
create unique index one_active_inventory_count on public.inventory_count_sessions(bar_area_id,started_by) where status='active';
create index inventory_count_org_history on public.inventory_count_sessions(organization_id,started_at desc);
create unique index count_open_bottle_org_id on public.open_bottles(organization_id,id);
create unique index count_measurement_org_id on public.measurements(organization_id,id);
create table public.inventory_count_tasks(
 id uuid primary key default gen_random_uuid(),organization_id uuid not null,session_id uuid not null,product_id uuid not null,open_bottle_id uuid,
 position integer not null check(position>=0),status text not null default 'pending' check(status in ('pending','completed','skipped','needs_review')),reason text not null default '' check(length(reason)<=500),
 measurement_id uuid unique,attempt_id uuid,product_snapshot jsonb not null,completed_at timestamptz,
 unique(organization_id,id),unique(session_id,position),unique(session_id,open_bottle_id),
 foreign key(organization_id,session_id) references public.inventory_count_sessions(organization_id,id),foreign key(organization_id,product_id) references public.products(organization_id,id),
 foreign key(organization_id,open_bottle_id) references public.open_bottles(organization_id,id),foreign key(organization_id,measurement_id) references public.measurements(organization_id,id),foreign key(organization_id,attempt_id) references public.vision_attempts(organization_id,id),
 check((status='completed' and measurement_id is not null and attempt_id is not null and completed_at is not null) or (status<>'completed' and measurement_id is null and attempt_id is null and completed_at is null)),
 check(status not in ('skipped','needs_review') or length(trim(reason))>=3)
);
create index inventory_count_task_status on public.inventory_count_tasks(session_id,status,position);
-- Field-attempt context is added by field-measurement.sql. Keep older test fixtures compatible.
do $$begin
 if exists(select 1 from information_schema.columns where table_schema='public' and table_name='vision_attempts' and column_name='count_task_id') then
  alter table public.vision_attempts add constraint vision_attempt_count_task_fk foreign key(organization_id,count_task_id) references public.inventory_count_tasks(organization_id,id);
 end if;
end;$$;
create table public.inventory_count_expectations(
 organization_id uuid not null,bar_area_id uuid not null,product_id uuid not null,updated_by uuid not null references auth.users(id),updated_at timestamptz not null default clock_timestamp(),
 primary key(bar_area_id,product_id),foreign key(organization_id,bar_area_id) references public.bar_areas(organization_id,id),foreign key(organization_id,product_id) references public.products(organization_id,id)
);
alter table public.inventory_count_sessions enable row level security;
alter table public.inventory_count_tasks enable row level security;
alter table public.inventory_count_expectations enable row level security;
revoke all on public.inventory_count_sessions,public.inventory_count_tasks,public.inventory_count_expectations from public,anon,authenticated;
grant select on public.inventory_count_sessions,public.inventory_count_tasks,public.inventory_count_expectations to authenticated;
grant all on public.inventory_count_sessions,public.inventory_count_tasks,public.inventory_count_expectations to service_role;
create policy count_session_read on public.inventory_count_sessions for select to authenticated using(public.has_role(organization_id) and (started_by=(select auth.uid()) or public.has_role(organization_id,array['owner','manager'])));
create policy count_task_read on public.inventory_count_tasks for select to authenticated using(public.has_role(organization_id) and exists(select 1 from public.inventory_count_sessions s where s.id=session_id));
create policy count_expectation_read on public.inventory_count_expectations for select to authenticated using(public.has_role(organization_id));

create function inventory_private.audit_count() returns trigger language plpgsql security definer set search_path='' as $$begin
 insert into public.audit_logs(organization_id,actor_id,entity_type,entity_id,action,previous_value,new_value)
 values(new.organization_id,auth.uid(),tg_table_name,new.id,lower(tg_op),case when tg_op='UPDATE' then to_jsonb(old) else null end,to_jsonb(new));return new;
end;$$;
create trigger count_session_audit after insert or update on public.inventory_count_sessions for each row execute function inventory_private.audit_count();
create trigger count_task_audit after update on public.inventory_count_tasks for each row execute function inventory_private.audit_count();

create function public.start_inventory_count(p_request uuid,p_area uuid,p_products uuid[] default '{}') returns uuid language plpgsql security definer set search_path='' as $$
declare org uuid;s public.inventory_count_sessions;prior inventory_private.requests;payload jsonb;pid uuid;n integer;before_ids jsonb;after_ids jsonb;
begin
 select organization_id into org from public.bar_areas where id=p_area;
 if auth.uid() is null or org is null or not public.has_role(org) then raise exception 'Count area access denied';end if;
 if p_request is null or p_products is null or cardinality(p_products)>500 or array_position(p_products,null) is not null then raise exception 'Invalid expected products';end if;
 if cardinality(p_products)>0 and not public.has_role(org,array['owner','manager']) then raise exception 'Management must configure expected products';end if;
 if exists(select 1 from unnest(p_products) x(id) where not exists(select 1 from public.products p where p.id=x.id and p.organization_id=org)) then raise exception 'Unknown expected product';end if;
 perform pg_advisory_xact_lock(hashtextextended(org::text,84));payload:=jsonb_build_object('operation','start_inventory_count','area',p_area,'products',p_products);
 select * into prior from inventory_private.requests where id=p_request;
 if found then if prior.user_id<>auth.uid() or prior.organization_id<>org or prior.payload<>payload then raise exception 'Request already used';end if;return (prior.result->>'session_id')::uuid;end if;
 select * into s from public.inventory_count_sessions where bar_area_id=p_area and started_by=auth.uid() and status='active' for update;
 if found then
  insert into inventory_private.requests values(p_request,org,auth.uid(),payload,jsonb_build_object('session_id',s.id));return s.id;
 end if;
 select coalesce(jsonb_agg(product_id order by product_id),'[]') into before_ids from public.inventory_count_expectations where bar_area_id=p_area;
 foreach pid in array p_products loop
  insert into public.inventory_count_expectations(organization_id,bar_area_id,product_id,updated_by) values(org,p_area,pid,auth.uid()) on conflict do nothing;
 end loop;
 if (select count(*) from public.inventory_count_expectations where bar_area_id=p_area)>500 then raise exception 'Choose at most 500 expected products for this area';end if;
 if cardinality(p_products)>0 then
  select coalesce(jsonb_agg(product_id order by product_id),'[]') into after_ids from public.inventory_count_expectations where bar_area_id=p_area;
  if before_ids<>after_ids then insert into public.audit_logs(organization_id,actor_id,entity_type,entity_id,action,previous_value,new_value) values(org,auth.uid(),'inventory_count_expectations',p_area,'update',before_ids,after_ids);end if;
 end if;
 insert into public.inventory_count_sessions(organization_id,bar_area_id,started_by) values(org,p_area,auth.uid()) returning * into s;
 insert into public.inventory_count_tasks(organization_id,session_id,product_id,open_bottle_id,position,product_snapshot)
 select org,s.id,p.id,b.id,(row_number() over(order by lower(p.name),p.size_ml,b.opened_at,b.id)-1)::integer,jsonb_build_object('name',p.name,'brand',p.brand,'size_ml',p.size_ml)
 from public.open_bottles b join public.products p on p.id=b.product_id and p.organization_id=org where b.bar_area_id=p_area and b.organization_id=org and b.status='open';
 get diagnostics n=row_count;
 insert into public.inventory_count_tasks(organization_id,session_id,product_id,position,product_snapshot)
 select org,s.id,p.id,n+(row_number() over(order by lower(p.name),p.size_ml,p.id)-1)::integer,jsonb_build_object('name',p.name,'brand',p.brand,'size_ml',p.size_ml)
 from public.inventory_count_expectations e join public.products p on p.id=e.product_id and p.organization_id=org where e.bar_area_id=p_area and not exists(select 1 from public.inventory_count_tasks t where t.session_id=s.id and t.product_id=p.id);
 if not exists(select 1 from public.inventory_count_tasks where session_id=s.id) then raise exception 'No open bottles or expected products in this area. Management can choose products that need weighing.';end if;
 if (select count(*) from public.inventory_count_tasks where session_id=s.id)>5000 then raise exception 'This area has too many open bottles for one count. Split it into smaller bar areas.';end if;
 insert into inventory_private.requests values(p_request,org,auth.uid(),payload,jsonb_build_object('session_id',s.id));return s.id;
end;$$;

create function public.inventory_count_action(p_request uuid,p_area uuid,p_session uuid,p_action text,p_data jsonb) returns uuid language plpgsql security definer set search_path='' as $$
declare org uuid;s public.inventory_count_sessions;t public.inventory_count_tasks;prior inventory_private.requests;payload jsonb;pid uuid;ids uuid[];expected uuid[];before_ids jsonb;after_ids jsonb;
begin
 select organization_id into org from public.bar_areas where id=p_area;
 if auth.uid() is null or org is null or not public.has_role(org) then raise exception 'Count area access denied';end if;
 if p_request is null or jsonb_typeof(p_data) is distinct from 'object' then raise exception 'Invalid count action';end if;
 perform pg_advisory_xact_lock(hashtextextended(org::text,84));payload:=jsonb_build_object('operation','inventory_count_action','area',p_area,'session',p_session,'action',p_action,'data',p_data);
 select * into prior from inventory_private.requests where id=p_request;
 if found then if prior.user_id<>auth.uid() or prior.organization_id<>org or prior.payload<>payload then raise exception 'Request already used';end if;return (prior.result->>'session_id')::uuid;end if;
 if p_action='expectations' then
  if not public.has_role(org,array['owner','manager']) then raise exception 'Management must configure expected products';end if;
  if jsonb_typeof(p_data->'product_ids') is distinct from 'array' or jsonb_array_length(p_data->'product_ids')>500 then raise exception 'Invalid expected products';end if;
  select coalesce(array_agg(value::uuid),'{}') into ids from jsonb_array_elements_text(p_data->'product_ids');
  if array_position(ids,null) is not null or exists(select 1 from unnest(ids) x(id) where not exists(select 1 from public.products p where p.id=x.id and p.organization_id=org)) then raise exception 'Unknown expected product';end if;
  select coalesce(jsonb_agg(product_id order by product_id),'[]') into before_ids from public.inventory_count_expectations where bar_area_id=p_area;
  delete from public.inventory_count_expectations where bar_area_id=p_area;
  foreach pid in array ids loop insert into public.inventory_count_expectations(organization_id,bar_area_id,product_id,updated_by) values(org,p_area,pid,auth.uid()) on conflict do nothing;end loop;
  select coalesce(jsonb_agg(product_id order by product_id),'[]') into after_ids from public.inventory_count_expectations where bar_area_id=p_area;
  insert into public.audit_logs(organization_id,actor_id,entity_type,entity_id,action,previous_value,new_value) values(org,auth.uid(),'inventory_count_expectations',p_area,'update',before_ids,after_ids);
  insert into inventory_private.requests values(p_request,org,auth.uid(),payload,jsonb_build_object('session_id',null));return null;
 end if;
 select * into s from public.inventory_count_sessions where id=p_session and organization_id=org and bar_area_id=p_area for update;
 if not found or s.started_by is distinct from auth.uid() then raise exception 'Only the person performing this count can change it';end if;
 if s.status<>'active' then raise exception 'Inventory Count is already finished';end if;
 if (p_data->>'revision') is null or s.revision<>(p_data->>'revision')::bigint then raise exception 'Count progress changed. Refresh before continuing';end if;
 if p_action in ('skip','review','reset') then
  select * into t from public.inventory_count_tasks where id=(p_data->>'task_id')::uuid and session_id=s.id for update;
  if not found then raise exception 'Count task not found';end if;
  if t.status='completed' then raise exception 'Saved measurements cannot be reset or skipped';end if;
  if p_action in ('skip','review') and length(trim(coalesce(p_data->>'reason','')))<3 then raise exception 'Provide a reason for every skipped or review bottle';end if;
  if length(coalesce(p_data->>'reason',''))>500 then raise exception 'Reason is too long';end if;
  update public.inventory_count_tasks set status=case p_action when 'skip' then 'skipped' when 'review' then 'needs_review' else 'pending' end,reason=case when p_action='reset' then '' else trim(p_data->>'reason') end where id=t.id;
 elsif p_action='torch' then
  if jsonb_typeof(p_data->'enabled') is distinct from 'boolean' then raise exception 'Choose whether the torch is enabled';end if;
  update public.inventory_count_sessions set torch_enabled=(p_data->>'enabled')::boolean where id=s.id;
 elsif p_action='finish' then
  if exists(select 1 from public.inventory_count_tasks where session_id=s.id and status='pending') then raise exception 'Complete, skip, or flag every remaining bottle before finishing';end if;
  if jsonb_typeof(p_data->'exception_task_ids') is distinct from 'array' then raise exception 'Review every skipped bottle and item needing review before finishing';end if;
  select coalesce(array_agg(id order by id),'{}') into expected from public.inventory_count_tasks where session_id=s.id and status in ('skipped','needs_review');
  select coalesce(array_agg(value::uuid order by value::uuid),'{}') into ids from jsonb_array_elements_text(p_data->'exception_task_ids');
  if ids is distinct from expected then raise exception 'Review and acknowledge the current skipped and needs-review list before finishing';end if;
  update public.inventory_count_sessions set status=case when cardinality(expected)=0 then 'completed' else 'completed_with_exceptions' end,finished_at=clock_timestamp() where id=s.id;
 else raise exception 'Unknown count action';end if;
 update public.inventory_count_sessions set revision=revision+1,updated_at=clock_timestamp() where id=s.id;
 insert into inventory_private.requests values(p_request,org,auth.uid(),payload,jsonb_build_object('session_id',s.id));return s.id;
end;$$;

create function public.save_count_measurement(p_task uuid,p_attempt uuid,p_product uuid,p_gross numeric,p_reason text,p_gross_confirmed boolean,p_bottle uuid,p_mode text,p_version bigint,p_extra integer default 0) returns uuid language plpgsql security definer set search_path='' as $$
declare t public.inventory_count_tasks;s public.inventory_count_sessions;a public.vision_attempts;org uuid;mid uuid;
begin
 select organization_id into org from public.inventory_count_tasks where id=p_task;
 if auth.uid() is null or org is null or not public.has_role(org) then raise exception 'Count task access denied';end if;
 perform pg_advisory_xact_lock(hashtextextended(org::text,84));
 select cs.* into s from public.inventory_count_sessions cs join public.inventory_count_tasks ct on ct.session_id=cs.id where ct.id=p_task for update of cs;
 if s.started_by is distinct from auth.uid() then raise exception 'Only the person performing this count can save its measurements';end if;
 select * into t from public.inventory_count_tasks where id=p_task for update;
 select * into a from public.vision_attempts where id=p_attempt;
 if not found or a.user_id is distinct from auth.uid() or a.organization_id<>org or a.bar_area_id<>s.bar_area_id or a.received_at<s.started_at then raise exception 'Take a new photo for this count task in the correct bar area';end if;
 if t.product_id is distinct from p_product then raise exception 'This count task belongs to a different product';end if;
 if (to_jsonb(a)->>'count_task_id') is not null and (to_jsonb(a)->>'count_task_id')::uuid<>p_task then raise exception 'The photo belongs to a different count task';end if;
 if (to_jsonb(a)->>'expected_product_id') is not null and (to_jsonb(a)->>'expected_product_id')::uuid<>p_product then raise exception 'The photo expected a different product';end if;
 if t.open_bottle_id is not null and (p_bottle is distinct from t.open_bottle_id or p_mode not in ('existing','rollover') or p_mode is null) then raise exception 'Measure the open bottle assigned to this count task';end if;
 if t.status='completed' then
  if t.attempt_id is distinct from p_attempt then raise exception 'This task already has a saved measurement';end if;
  mid:=public.save_live_measurement(p_attempt,p_product,p_gross,p_reason,p_gross_confirmed,p_bottle,p_mode,p_version,p_extra);
  if mid is distinct from t.measurement_id then raise exception 'Saved task measurement does not match';end if;return mid;
 end if;
 if s.status<>'active' or t.status<>'pending' then raise exception 'Resume this skipped or review task before measuring it';end if;
 mid:=public.save_live_measurement(p_attempt,p_product,p_gross,p_reason,p_gross_confirmed,p_bottle,p_mode,p_version,p_extra);
 update public.inventory_count_tasks set status='completed',measurement_id=mid,attempt_id=p_attempt,completed_at=clock_timestamp(),reason=coalesce(p_reason,'') where id=t.id;
 update public.inventory_count_sessions set revision=revision+1,updated_at=clock_timestamp() where id=s.id;
 return mid;
end;$$;
revoke all on function inventory_private.audit_count() from public,anon,authenticated;
revoke all on function public.start_inventory_count(uuid,uuid,uuid[]),public.inventory_count_action(uuid,uuid,uuid,text,jsonb),public.save_count_measurement(uuid,uuid,uuid,numeric,text,boolean,uuid,text,bigint,integer) from public,anon;
grant execute on function public.start_inventory_count(uuid,uuid,uuid[]),public.inventory_count_action(uuid,uuid,uuid,text,jsonb),public.save_count_measurement(uuid,uuid,uuid,numeric,text,boolean,uuid,text,bigint,integer) to authenticated;
commit;
