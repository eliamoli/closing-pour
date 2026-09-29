-- Apply after catalog-consolidation.sql and bottle-profiles.sql.
-- Archive and Trash are recoverable states. No product or inventory history is deleted.
-- Standalone deployment matches the existing migrations (local CLI profile creation is unavailable).
begin;
alter table public.products add column archived_at timestamptz,add column deleted_at timestamptz;
alter table public.products add constraint product_trash_is_archived check(deleted_at is null or archived_at is not null);
create index products_active_catalog on public.products(organization_id,name,id) where archived_at is null and deleted_at is null;

-- A private, transaction-scoped capability lets only the lifecycle RPC change these
-- columns. A client-set configuration flag cannot bypass the lifecycle checks.
create table inventory_private.product_lifecycle_writes(
 transaction_id bigint not null,product_id uuid not null,actor_id uuid not null,
 archived_at timestamptz,deleted_at timestamptz,primary key(transaction_id,product_id)
);
alter table inventory_private.product_lifecycle_writes enable row level security;
revoke all on inventory_private.product_lifecycle_writes from public,anon,authenticated,service_role;

create function inventory_private.guard_product_lifecycle() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if tg_op='DELETE' then raise exception 'Products cannot be permanently deleted. Move the product to Trash instead.';end if;
 if tg_op='INSERT' then
  if new.archived_at is not null or new.deleted_at is not null then raise exception 'Use the product lifecycle action to archive or delete a product';end if;
 elsif new.archived_at is distinct from old.archived_at or new.deleted_at is distinct from old.deleted_at then
  if not exists(select 1 from inventory_private.product_lifecycle_writes w where w.transaction_id=txid_current() and w.product_id=old.id and w.actor_id=auth.uid() and w.archived_at is not distinct from new.archived_at and w.deleted_at is not distinct from new.deleted_at)
   or to_jsonb(new)-'archived_at'-'deleted_at' is distinct from to_jsonb(old)-'archived_at'-'deleted_at' then
   raise exception 'Use the product lifecycle action to archive, restore, or delete a product';
  end if;
 elsif old.archived_at is not null or old.deleted_at is not null then
  raise exception 'This product is archived or in Trash. Restore it before making changes.';
 end if;
 perform pg_advisory_xact_lock(hashtextextended(new.organization_id::text,84));
 if (tg_op='INSERT' or new.name is distinct from old.name or new.brand is distinct from old.brand or new.size_ml is distinct from old.size_ml or new.barcode is distinct from old.barcode or new.organization_id is distinct from old.organization_id)
  and exists(select 1 from public.products p where p.organization_id=new.organization_id and p.id<>new.id and (p.archived_at is not null or p.deleted_at is not null)
  and p.size_ml is not distinct from new.size_ml
  and regexp_replace(lower(p.name),'[^a-z0-9]','','g')=regexp_replace(lower(new.name),'[^a-z0-9]','','g')
  and regexp_replace(lower(coalesce(p.brand,'')),'[^a-z0-9]','','g')=regexp_replace(lower(coalesce(new.brand,'')),'[^a-z0-9]','','g')) then
  raise exception 'This product already exists in Archived or Trash. Restore the existing product instead of creating a duplicate.';
 end if;
 return new;
end;$$;

-- The superseded worksheet can save a catalog-only batch without touching stock.
-- Validate its persisted rows so that path cannot silently reuse an inactive SKU.
create function inventory_private.guard_inactive_setup_batch() returns trigger language plpgsql security definer set search_path='' as $$
begin
 perform pg_advisory_xact_lock(hashtextextended(new.organization_id::text,84));
 if exists(select 1 from jsonb_array_elements(new.payload->'rows') r join public.products p on p.organization_id=new.organization_id and
  (p.id::text=r->>'product_id' or (p.size_ml is not distinct from (r->>'size_ml')::integer
   and regexp_replace(lower(p.name),'[^a-z0-9]','','g')=regexp_replace(lower(r->>'name'),'[^a-z0-9]','','g')
   and regexp_replace(lower(coalesce(p.brand,'')),'[^a-z0-9]','','g')=regexp_replace(lower(coalesce(r->>'brand','')),'[^a-z0-9]','','g')))
  where p.archived_at is not null or p.deleted_at is not null or exists(select 1 from public.product_redirects where source_id=p.id)) then
  raise exception 'This worksheet contains an archived, deleted, or consolidated product. Refresh the catalog and restore or choose the current product.';
 end if;
 return new;
end;$$;
create trigger inactive_setup_batch before insert on public.inventory_setup_batches for each row execute function inventory_private.guard_inactive_setup_batch();
create trigger product_lifecycle_guard before insert or update or delete on public.products for each row execute function inventory_private.guard_product_lifecycle();

create function public.change_product_lifecycle(p_product uuid,p_action text,p_reason text,p_confirmation text default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare p public.products;n public.products;org uuid;removed_expectations jsonb;archived timestamptz;deleted timestamptz;
begin
 select organization_id into org from public.products where id=p_product;
 if org is null or auth.uid() is null or not public.has_role(org,array['owner','manager']) then raise exception 'Management product access required';end if;
 if p_action is null or p_action not in ('archive','restore','delete') then raise exception 'Choose archive, restore, or delete';end if;
 if length(trim(coalesce(p_reason,''))) not between 3 and 500 then raise exception 'Explain the product lifecycle change (3–500 characters)';end if;
 perform pg_advisory_xact_lock(hashtextextended(org::text,84));
 select * into p from public.products where id=p_product and organization_id=org for update;
 if not found then raise exception 'Product changed. Refresh the catalog.';end if;
 if exists(select 1 from public.product_redirects where source_id=p.id and organization_id=org) then raise exception 'This product was consolidated. Refresh and use the current product.';end if;
 if p_action='delete' and trim(coalesce(p_confirmation,''))<>p.name then raise exception 'Type the current product name exactly to move it to Trash';end if;
 if p_action='archive' and p.deleted_at is not null then raise exception 'This product is already in Trash. Restore it before archiving.';end if;
 -- Repeating a successful action is harmless and does not duplicate audit records.
 if (p_action='archive' and p.archived_at is not null) or (p_action='delete' and p.deleted_at is not null) or (p_action='restore' and p.archived_at is null and p.deleted_at is null) then return to_jsonb(p);end if;
 if p_action in ('archive','delete') then
  if exists(select 1 from public.inventory_balances where organization_id=org and product_id=p.id and sealed_bottles>0) then raise exception 'This product has sealed stock. Reconcile stock in every bar area before archiving or deleting.';end if;
  if exists(select 1 from public.open_bottles where organization_id=org and product_id=p.id and status='open') then raise exception 'This product has an open bottle. Finish or reconcile it before archiving or deleting.';end if;
  if exists(select 1 from public.inventory_count_tasks t join public.inventory_count_sessions s on s.organization_id=t.organization_id and s.id=t.session_id where t.organization_id=org and t.product_id=p.id and s.status='active') then raise exception 'This product belongs to an active count. Finish the count before archiving or deleting.';end if;
  select coalesce(jsonb_agg(to_jsonb(e) order by e.bar_area_id),'[]'::jsonb) into removed_expectations from public.inventory_count_expectations e where e.organization_id=org and e.product_id=p.id;
  delete from public.inventory_count_expectations where organization_id=org and product_id=p.id;
  archived:=coalesce(p.archived_at,clock_timestamp());
  deleted:=case when p_action='delete' then clock_timestamp() else null end;
 else
  archived:=null;deleted:=null;removed_expectations:='[]'::jsonb;
 end if;
 insert into inventory_private.product_lifecycle_writes values(txid_current(),p.id,auth.uid(),archived,deleted);
 update public.products set archived_at=archived,deleted_at=deleted where id=p.id returning * into n;
 delete from inventory_private.product_lifecycle_writes where transaction_id=txid_current() and product_id=p.id;
 insert into public.audit_logs(organization_id,actor_id,entity_type,entity_id,action,previous_value,new_value)
 values(org,auth.uid(),'products',p.id,'lifecycle_'||p_action,to_jsonb(p),to_jsonb(n)||jsonb_build_object('lifecycle_reason',trim(p_reason),'removed_count_expectations',removed_expectations));
 return to_jsonb(n);
end;$$;

create function inventory_private.guard_inactive_product_write() returns trigger language plpgsql security definer set search_path='' as $$
declare current_row jsonb;prior_row jsonb;org uuid;prior_org uuid;ids uuid[];prior_ids uuid[];
begin
 current_row:=case when tg_op='DELETE' then to_jsonb(old) else to_jsonb(new) end;
 prior_row:=case when tg_op='UPDATE' then to_jsonb(old) else null end;
 org:=(current_row->>'organization_id')::uuid;prior_org:=(prior_row->>'organization_id')::uuid;
 if tg_table_name='product_redirects' then
  ids:=array[(current_row->>'source_id')::uuid,(current_row->>'target_id')::uuid];
  prior_ids:=array[(prior_row->>'source_id')::uuid,(prior_row->>'target_id')::uuid];
 elsif tg_table_name='vision_attempts' then
  ids:=array[(current_row->>'expected_product_id')::uuid];prior_ids:=array[(prior_row->>'expected_product_id')::uuid];
 else
  ids:=array[(current_row->>'product_id')::uuid];prior_ids:=array[(prior_row->>'product_id')::uuid];
 end if;
 if org is not null then perform pg_advisory_xact_lock(hashtextextended(org::text,84));end if;
 if exists(select 1 from public.products p where (p.archived_at is not null or p.deleted_at is not null) and ((p.organization_id=org and p.id=any(ids)) or (p.organization_id=prior_org and p.id=any(prior_ids)))) then
  raise exception 'This product is archived or in Trash. Restore it before making changes.';
 end if;
 if tg_op='DELETE' then return old;end if;return new;
end;$$;

-- Shared guards cover server-side imports and RPCs as well as stale browser requests.
do $$declare relation_name text;begin
 foreach relation_name in array array['inventory_balances','open_bottles','measurements','inventory_observations','product_calibrations','product_costs','supplier_product_matches','product_bottle_profiles','bottle_calibration_samples'] loop
  if to_regclass('public.'||relation_name) is not null then
   execute format('create trigger inactive_product_write before insert or update or delete on public.%I for each row execute function inventory_private.guard_inactive_product_write()',relation_name);
  end if;
 end loop;
 foreach relation_name in array array['inventory_events','inventory_count_expectations','inventory_count_tasks','document_import_rows','product_redirects'] loop
  execute format('create trigger inactive_product_write before insert or update on public.%I for each row execute function inventory_private.guard_inactive_product_write()',relation_name);
 end loop;
end;$$;
create trigger inactive_product_photo before insert or update of expected_product_id,organization_id on public.vision_attempts for each row execute function inventory_private.guard_inactive_product_write();
revoke all on function inventory_private.guard_product_lifecycle(),inventory_private.guard_inactive_product_write(),inventory_private.guard_inactive_setup_batch() from public,anon,authenticated,service_role;
revoke all on function public.change_product_lifecycle(uuid,text,text,text) from public,anon;
grant execute on function public.change_product_lifecycle(uuid,text,text,text) to authenticated;
commit;
