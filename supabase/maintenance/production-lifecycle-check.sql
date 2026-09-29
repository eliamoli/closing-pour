-- Run after product-lifecycle.sql. Every test write is rolled back.
begin;
create function pg_temp.lifecycle_baseline(p_org uuid) returns jsonb language plpgsql as $$
declare relation_name text;row_count bigint;fingerprint text;result jsonb:='{}';begin
 foreach relation_name in array array['products','memberships','inventory_balances','open_bottles','measurements','inventory_events','inventory_count_sessions','inventory_count_tasks','inventory_count_expectations','inventory_setup_batches','inventory_observations','inventory_documents','document_import_rows','recognition_feedback','product_redirects','product_calibrations','product_costs','supplier_product_matches','product_bottle_profiles','bottle_calibration_samples','audit_logs'] loop
  execute format('select count(*),md5(coalesce(jsonb_agg(to_jsonb(t) order by to_jsonb(t)::text),''[]''::jsonb)::text) from public.%I t where organization_id=$1',relation_name) into row_count,fingerprint using p_org;
  result:=result||jsonb_build_object(relation_name,jsonb_build_object('rows',row_count,'hash',fingerprint));
 end loop;return result;
end;$$;
create temp table lifecycle_probe_baseline as select pg_temp.lifecycle_baseline('4b412951-0b15-4e1f-8e16-bab0197e225e') snapshot;
savepoint lifecycle_probe;
do $$
declare org uuid:='4b412951-0b15-4e1f-8e16-bab0197e225e';actor uuid:='b6c79ca8-877c-4139-ba01-f2397c5bf73f';area uuid;pid uuid:=gen_random_uuid();product_name text;result jsonb;rejected boolean;count_before integer;
begin
 if not exists(select 1 from public.memberships where organization_id=org and user_id=actor and role='owner') then raise exception 'Expected production owner membership is missing';end if;
 select id into area from public.bar_areas where organization_id=org order by id limit 1;
 if area is null then raise exception 'No production bar area found';end if;
 if to_regprocedure('public.change_product_lifecycle(uuid,text,text,text)') is null or not has_function_privilege('authenticated','public.change_product_lifecycle(uuid,text,text,text)','EXECUTE') or has_function_privilege('anon','public.change_product_lifecycle(uuid,text,text,text)','EXECUTE') then raise exception 'Lifecycle RPC grants are incorrect';end if;
 if has_table_privilege('authenticated','inventory_private.product_lifecycle_writes','INSERT') or has_table_privilege('service_role','inventory_private.product_lifecycle_writes','INSERT') or not (select relrowsecurity from pg_class where oid='inventory_private.product_lifecycle_writes'::regclass) then raise exception 'Lifecycle capability table is not private';end if;
 perform pg_advisory_xact_lock(hashtextextended(org::text,84));
 perform set_config('request.jwt.claim.sub',actor::text,true);
 product_name:='Rollback lifecycle verification '||pid;
 execute 'set local role authenticated';
 insert into public.products(id,organization_id,brand,name,category,size_ml) values(pid,org,'Verification fixture',product_name,'Gin',750);
 execute 'reset role';
 insert into public.inventory_balances(organization_id,bar_area_id,product_id,sealed_bottles) values(org,area,pid,2);
 execute 'set local role authenticated';rejected:=false;
 begin perform public.change_product_lifecycle(pid,'archive','Rollback stock safeguard test',null);exception when raise_exception then if sqlerrm not like '%sealed stock%' then raise;end if;rejected:=true;end;
 if not rejected then raise exception 'Archive accepted positive stock';end if;
 execute 'reset role';update public.inventory_balances set sealed_bottles=0 where product_id=pid;
 insert into public.inventory_count_expectations(organization_id,bar_area_id,product_id,updated_by) values(org,area,pid,actor);
 -- Temporary membership change is invisible to other transactions and rolled back.
 update public.memberships set role='staff' where organization_id=org and user_id=actor;
 execute 'set local role authenticated';rejected:=false;
 begin perform public.change_product_lifecycle(pid,'archive','Rollback staff permission test',null);exception when raise_exception then if sqlerrm not like '%Management product access%' then raise;end if;rejected:=true;end;
 if not rejected then raise exception 'Staff changed product lifecycle';end if;
 execute 'reset role';update public.memberships set role='owner' where organization_id=org and user_id=actor;
 execute 'set local role authenticated';
 result:=public.change_product_lifecycle(pid,'archive','Rollback archive verification',null);
 if result->>'archived_at' is null or result->>'deleted_at' is not null then raise exception 'Archive state is incorrect';end if;
 if exists(select 1 from public.inventory_count_expectations where product_id=pid) then raise exception 'Archived product stayed on future count checklist';end if;
 select count(*) into count_before from public.audit_logs where entity_id=pid and action='lifecycle_archive';
 perform public.change_product_lifecycle(pid,'archive','Rollback archive retry',null);
 if (select count(*) from public.audit_logs where entity_id=pid and action='lifecycle_archive')<>count_before then raise exception 'Archive retry duplicated audit';end if;
 rejected:=false;
 begin perform public.change_product_lifecycle(pid,'delete','Rollback incorrect confirmation','Wrong name');exception when raise_exception then if sqlerrm not like '%current product name%' then raise;end if;rejected:=true;end;
 if not rejected then raise exception 'Trash accepted incorrect confirmation';end if;
 result:=public.change_product_lifecycle(pid,'delete','Rollback Trash verification',product_name);
 if result->>'archived_at' is null or result->>'deleted_at' is null then raise exception 'Trash state is incorrect';end if;
 execute 'reset role';rejected:=false;
 begin update public.products set archived_at=null,deleted_at=null where id=pid;exception when raise_exception then if sqlerrm not like '%lifecycle action%' then raise;end if;rejected:=true;end;
 if not rejected then raise exception 'Direct lifecycle column bypass succeeded';end if;
 rejected:=false;
 begin insert into public.open_bottles(organization_id,bar_area_id,product_id) values(org,area,pid);exception when raise_exception then if sqlerrm not like '%archived or in Trash%' then raise;end if;rejected:=true;end;
 if not rejected then raise exception 'Trash product accepted an open bottle';end if;
 execute 'set local role authenticated';result:=public.change_product_lifecycle(pid,'restore','Rollback restore verification',null);
 if result->>'archived_at' is not null or result->>'deleted_at' is not null or (result->>'id')::uuid<>pid then raise exception 'Restore changed product identity or failed';end if;
 if exists(select 1 from public.inventory_count_expectations where product_id=pid) then raise exception 'Restore silently re-added old count expectations';end if;
 execute 'reset role';
 if exists(select 1 from inventory_private.product_lifecycle_writes) then raise exception 'Private lifecycle write capability was not cleared';end if;
end;$$;
rollback to savepoint lifecycle_probe;
do $$begin
 if (select snapshot from lifecycle_probe_baseline) is distinct from pg_temp.lifecycle_baseline('4b412951-0b15-4e1f-8e16-bab0197e225e') then raise exception 'Lifecycle probe changed production data';end if;
end;$$;
select 'PASS — lifecycle permissions, stock guards, Archive, Trash, Restore, retries, and rollback verified' result,snapshot unchanged_before_and_after from lifecycle_probe_baseline;
rollback;
