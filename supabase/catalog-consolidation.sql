-- Additive catalog identity links. Apply after count-sessions.sql.
-- Existing product, measurement, document and inventory history rows remain intact.
begin;
create table public.product_redirects(
 source_id uuid primary key,target_id uuid not null,organization_id uuid not null,
 reason text not null check(length(trim(reason)) between 10 and 1000),
 created_by uuid not null default auth.uid() references auth.users(id),created_at timestamptz not null default clock_timestamp(),
 check(source_id<>target_id),foreign key(organization_id,source_id) references public.products(organization_id,id),foreign key(organization_id,target_id) references public.products(organization_id,id)
);
create index product_redirect_target on public.product_redirects(organization_id,target_id);
alter table public.product_redirects enable row level security;
revoke all on public.product_redirects from public,anon,authenticated,service_role;
grant select on public.product_redirects to authenticated;
grant select,insert on public.product_redirects to service_role;
create policy product_redirect_read on public.product_redirects for select to authenticated using(public.has_role(organization_id));

create function inventory_private.guard_product_redirect() returns trigger language plpgsql security definer set search_path='' as $$
declare source public.products;target public.products;
begin
 if tg_op<>'INSERT' then raise exception 'Product consolidation links are immutable; historical identities must be retained';end if;
 if auth.uid() is null or new.created_by is distinct from auth.uid() or not public.has_role(new.organization_id,array['owner','manager']) then raise exception 'An acting owner or manager is required for catalog consolidation';end if;
 perform pg_advisory_xact_lock(hashtextextended(new.organization_id::text,84));
 select * into source from public.products where id=new.source_id and organization_id=new.organization_id for update;
 if not found then raise exception 'Unknown source product in this organization';end if;
 select * into target from public.products where id=new.target_id and organization_id=new.organization_id for update;
 if not found then raise exception 'Unknown target product in this organization';end if;
 if source.id=target.id or exists(select 1 from public.product_redirects where source_id=target.id or target_id=source.id) then raise exception 'Consolidation chains and cycles are not allowed';end if;
 if source.size_ml is not null and target.size_ml is not null and source.size_ml<>target.size_ml then raise exception 'Different bottle sizes cannot be consolidated';end if;
 if exists(select 1 from public.inventory_balances where product_id=source.id and sealed_bottles is distinct from 0) then raise exception 'Reconcile all source sealed stock to zero before consolidation';end if;
 if exists(select 1 from public.open_bottles where product_id=source.id and status='open') then raise exception 'Source product still has an open bottle; resolve it before consolidation';end if;
 if exists(select 1 from public.inventory_count_expectations where product_id=source.id) or exists(select 1 from public.inventory_count_tasks t join public.inventory_count_sessions s on s.id=t.session_id where t.product_id=source.id and s.status='active') then raise exception 'Source product is still expected or included in an active count';end if;
 return new;
end;$$;
create trigger product_redirect_guard before insert or update or delete on public.product_redirects for each row execute function inventory_private.guard_product_redirect();
create function inventory_private.audit_product_redirect() returns trigger language plpgsql security definer set search_path='' as $$begin
 insert into public.audit_logs(organization_id,actor_id,entity_type,entity_id,action,previous_value,new_value) values(new.organization_id,auth.uid(),'product_redirects',new.source_id,'consolidate',null,to_jsonb(new));return new;
end;$$;
create trigger product_redirect_audit after insert on public.product_redirects for each row execute function inventory_private.audit_product_redirect();

create function inventory_private.guard_retired_product_write() returns trigger language plpgsql security definer set search_path='' as $$
declare current_row jsonb;prior_row jsonb;pid uuid;prior_pid uuid;org uuid;prior_org uuid;
begin
 current_row:=case when tg_op='DELETE' then to_jsonb(old) else to_jsonb(new) end;
 prior_row:=case when tg_op='UPDATE' then to_jsonb(old) else null end;
 org:=(current_row->>'organization_id')::uuid;prior_org:=(prior_row->>'organization_id')::uuid;
 pid:=(current_row->>case when tg_table_name='products' then 'id' when tg_table_name='vision_attempts' then 'expected_product_id' else 'product_id' end)::uuid;
 prior_pid:=(prior_row->>case when tg_table_name='products' then 'id' when tg_table_name='vision_attempts' then 'expected_product_id' else 'product_id' end)::uuid;
 if pid is not null or prior_pid is not null then
  perform pg_advisory_xact_lock(hashtextextended(coalesce(org,prior_org)::text,84));
  if exists(select 1 from public.product_redirects where (source_id=pid and organization_id=org) or (source_id=prior_pid and organization_id=prior_org)) then raise exception 'This product was consolidated. Refresh and use the current product.';end if;
 end if;
 if tg_op='DELETE' then return old;end if;return new;
end;$$;
create trigger retired_product_edit before update or delete on public.products for each row execute function inventory_private.guard_retired_product_write();
create trigger retired_product_balance before insert or update or delete on public.inventory_balances for each row execute function inventory_private.guard_retired_product_write();
create trigger retired_product_open_bottle before insert or update or delete on public.open_bottles for each row execute function inventory_private.guard_retired_product_write();
create trigger retired_product_measurement before insert or update or delete on public.measurements for each row execute function inventory_private.guard_retired_product_write();
create trigger retired_product_event before insert on public.inventory_events for each row execute function inventory_private.guard_retired_product_write();
create trigger retired_product_expected before insert or update on public.inventory_count_expectations for each row execute function inventory_private.guard_retired_product_write();
create trigger retired_product_count_task before insert or update on public.inventory_count_tasks for each row execute function inventory_private.guard_retired_product_write();
create trigger retired_product_photo before insert on public.vision_attempts for each row execute function inventory_private.guard_retired_product_write();
create trigger retired_product_calibration before insert or update on public.product_calibrations for each row execute function inventory_private.guard_retired_product_write();
create trigger retired_product_cost before insert or update on public.product_costs for each row execute function inventory_private.guard_retired_product_write();
create trigger retired_product_supplier_match before insert or update on public.supplier_product_matches for each row execute function inventory_private.guard_retired_product_write();
-- Profile support is additive and may be installed before this migration. Retired
-- identities retain their calibration provenance; new work uses the canonical SKU.
do $$begin
 if to_regclass('public.product_bottle_profiles') is not null then
  execute 'create trigger retired_product_profile before insert or update or delete on public.product_bottle_profiles for each row execute function inventory_private.guard_retired_product_write()';
 end if;
 if to_regclass('public.bottle_calibration_samples') is not null then
  execute 'create trigger retired_product_profile_sample before insert or update on public.bottle_calibration_samples for each row execute function inventory_private.guard_retired_product_write()';
 end if;
end;$$;
revoke all on function inventory_private.guard_product_redirect(),inventory_private.audit_product_redirect(),inventory_private.guard_retired_product_write() from public,anon,authenticated;
commit;
