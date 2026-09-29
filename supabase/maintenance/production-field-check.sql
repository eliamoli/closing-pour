-- Run only after field-measurement.sql and count-sessions.sql.
-- Every probe write, including temporary role changes and count progress, is rolled back.
begin;
create temporary table field_check_baseline on commit drop as
select jsonb_build_object(
 'products',(select count(*) from public.products where organization_id='4b412951-0b15-4e1f-8e16-bab0197e225e'),
 'measurements',(select count(*) from public.measurements where organization_id='4b412951-0b15-4e1f-8e16-bab0197e225e'),
 'inventory_events',(select count(*) from public.inventory_events where organization_id='4b412951-0b15-4e1f-8e16-bab0197e225e'),
 'sessions',(select count(*) from public.inventory_count_sessions where organization_id='4b412951-0b15-4e1f-8e16-bab0197e225e'),
 'tasks',(select count(*) from public.inventory_count_tasks where organization_id='4b412951-0b15-4e1f-8e16-bab0197e225e'),
 'expectations',(select count(*) from public.inventory_count_expectations where organization_id='4b412951-0b15-4e1f-8e16-bab0197e225e'),
 'feedback',(select count(*) from public.recognition_feedback where organization_id='4b412951-0b15-4e1f-8e16-bab0197e225e'),
 'balances_hash',(select md5(coalesce(jsonb_agg(to_jsonb(b) order by b.bar_area_id,b.product_id),'[]')::text) from public.inventory_balances b where organization_id='4b412951-0b15-4e1f-8e16-bab0197e225e'),
 'open_bottles_hash',(select md5(coalesce(jsonb_agg(to_jsonb(b) order by b.id),'[]')::text) from public.open_bottles b where organization_id='4b412951-0b15-4e1f-8e16-bab0197e225e'),
 'memberships_hash',(select md5(coalesce(jsonb_agg(to_jsonb(m) order by m.user_id),'[]')::text) from public.memberships m where organization_id='4b412951-0b15-4e1f-8e16-bab0197e225e')
) as snapshot;
savepoint field_probe;
do $$
declare org constant uuid:='4b412951-0b15-4e1f-8e16-bab0197e225e';who constant uuid:='b6c79ca8-877c-4139-ba01-f2397c5bf73f';
 area uuid;sid uuid;tid uuid;product uuid;expected integer;actual integer;rev bigint;request uuid;rejected boolean;signature text;original_role text;feedback_total integer;
begin
 select role into original_role from public.memberships where organization_id=org and user_id=who;
 if original_role is distinct from 'owner' then raise exception 'Expected live owner membership is missing; verification stopped';end if;
 select id into area from public.bar_areas where organization_id=org order by id limit 1;
 if area is null then raise exception 'Live organization has no bar area';end if;
 if exists(select 1 from public.inventory_count_sessions where organization_id=org and bar_area_id=area and started_by=who and status='active') then raise exception 'Owner already has an active count. Preserve that progress and run verification before a new count is started.';end if;
 if exists(select 1 from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relname in ('inventory_count_sessions','inventory_count_tasks','inventory_count_expectations','recognition_feedback') and not c.relrowsecurity) then raise exception 'A new table is missing row-level security';end if;
 foreach signature in array array['public.start_inventory_count(uuid,uuid,uuid[])','public.inventory_count_action(uuid,uuid,uuid,text,jsonb)','public.save_count_measurement(uuid,uuid,uuid,numeric,text,boolean,uuid,text,bigint,integer)'] loop
  if to_regprocedure(signature) is null then raise exception 'Missing count function: %',signature;end if;
  if has_function_privilege('anon',signature,'EXECUTE') then raise exception 'Anonymous count function access is enabled: %',signature;end if;
  if not has_function_privilege('authenticated',signature,'EXECUTE') then raise exception 'Authenticated count access is missing: %',signature;end if;
 end loop;
 if has_function_privilege('authenticated','public.save_measurement(uuid,uuid,numeric,text,boolean)','EXECUTE') or has_function_privilege('anon','public.save_measurement(uuid,uuid,numeric,text,boolean)','EXECUTE') then raise exception 'Unwrapped measurement write path is exposed';end if;
 if has_table_privilege('authenticated','public.recognition_feedback','INSERT,UPDATE,DELETE') or has_table_privilege('authenticated','public.inventory_count_tasks','INSERT,UPDATE,DELETE') then raise exception 'Direct client mutation of evidence or count tasks is exposed';end if;
 if has_table_privilege('anon','public.recognition_feedback','SELECT') or has_table_privilege('anon','public.inventory_count_sessions','SELECT') then raise exception 'Anonymous private evidence/count reads are exposed';end if;
 if exists(select 1 from public.measurements m left join public.recognition_feedback f on f.measurement_id=m.id where m.organization_id=org and f.id is null) then raise exception 'Historical feedback backfill missed a measurement';end if;
 if exists(select 1 from public.recognition_feedback f join public.measurements m on m.id=f.measurement_id join public.vision_attempts a on a.id=f.attempt_id where f.organization_id=org and (f.raw_result is distinct from a.result or f.reason is distinct from m.reason or f.confirmed_product_id is distinct from m.product_id)) then raise exception 'Feedback does not preserve original recorded evidence';end if;
 select count(*) into feedback_total from public.recognition_feedback where organization_id=org;
 perform set_config('request.jwt.claim.sub',who::text,true);
 execute 'set local role authenticated';
 -- Management-only expected products allow a meaningful check even before the first open bottle exists.
 if not exists(select 1 from public.open_bottles where bar_area_id=area and status='open') and not exists(select 1 from public.inventory_count_expectations where bar_area_id=area) then
  select id into product from public.products where organization_id=org order by id limit 1;
  if product is null then raise exception 'No catalog product exists for the count probe';end if;
  perform public.inventory_count_action(gen_random_uuid(),area,null,'expectations',jsonb_build_object('product_ids',jsonb_build_array(product)));
 end if;
 select (select count(*) from public.open_bottles where bar_area_id=area and status='open')+
  (select count(*) from public.inventory_count_expectations e where e.bar_area_id=area and not exists(select 1 from public.open_bottles b where b.bar_area_id=area and b.product_id=e.product_id and b.status='open')) into expected;
 request:=gen_random_uuid();sid:=public.start_inventory_count(request,area,'{}');
 if public.start_inventory_count(request,area,'{}')<>sid or public.start_inventory_count(gen_random_uuid(),area,'{}')<>sid then raise exception 'Count resume or request replay failed';end if;
 select count(*) into actual from public.inventory_count_tasks where session_id=sid;
 if actual<>expected or actual<1 then raise exception 'Count snapshot mismatch: expected %, got %',expected,actual;end if;
 select id into tid from public.inventory_count_tasks where session_id=sid order by position limit 1;
 select revision into rev from public.inventory_count_sessions where id=sid;
 rejected:=false;begin perform public.inventory_count_action(gen_random_uuid(),area,sid,'skip',jsonb_build_object('revision',rev,'task_id',tid,'reason',''));
 exception when raise_exception then if sqlerrm not like 'Provide a reason%' then raise;end if;rejected:=true;end;
 if not rejected then raise exception 'Skipping without a reason was accepted';end if;
 rejected:=false;begin perform public.inventory_count_action(gen_random_uuid(),area,sid,'finish',jsonb_build_object('revision',rev,'exception_task_ids','[]'::jsonb));
 exception when raise_exception then if sqlerrm not like 'Complete, skip, or flag every remaining%' then raise;end if;rejected:=true;end;
 if not rejected then raise exception 'Count finished with pending bottles';end if;
 -- The same real user is temporarily treated as staff solely inside this rollback-only transaction.
 execute 'reset role';update public.memberships set role='staff' where organization_id=org and user_id=who;execute 'set local role authenticated';
 if exists(select 1 from public.recognition_feedback where organization_id=org) then raise exception 'Staff can read management recognition feedback';end if;
 if exists(select 1 from public.inventory_events where organization_id=org and user_id is distinct from who) then raise exception 'Staff can read another user''s operational history';end if;
 rejected:=false;begin perform public.inventory_count_action(gen_random_uuid(),area,null,'expectations',jsonb_build_object('product_ids','[]'::jsonb));
 exception when raise_exception then if sqlerrm not like 'Management must configure%' then raise;end if;rejected:=true;end;
 if not rejected then raise exception 'Staff changed count expectations';end if;
 perform public.inventory_count_action(gen_random_uuid(),area,sid,'skip',jsonb_build_object('revision',rev,'task_id',tid,'reason','Rollback-only access verification'));
 if (select status from public.inventory_count_tasks where id=tid)<>'skipped' then raise exception 'Staff could not record its own count exception';end if;
 execute 'reset role';update public.memberships set role='manager' where organization_id=org and user_id=who;execute 'set local role authenticated';
 if (select count(*) from public.recognition_feedback where organization_id=org)<>feedback_total then raise exception 'Management feedback access is incomplete';end if;
 execute 'reset role';update public.memberships set role=original_role where organization_id=org and user_id=who;
 raise notice 'PASS: % tasks, correct open-bottle/expected-product snapshot, safe skip and finish checks, resume/replay, staff/manager/anonymous boundaries',actual;
end $$;
rollback to savepoint field_probe;
do $$
declare before_state jsonb;after_state jsonb;
begin
 select snapshot into before_state from field_check_baseline;
 select jsonb_build_object(
  'products',(select count(*) from public.products where organization_id='4b412951-0b15-4e1f-8e16-bab0197e225e'),
  'measurements',(select count(*) from public.measurements where organization_id='4b412951-0b15-4e1f-8e16-bab0197e225e'),
  'inventory_events',(select count(*) from public.inventory_events where organization_id='4b412951-0b15-4e1f-8e16-bab0197e225e'),
  'sessions',(select count(*) from public.inventory_count_sessions where organization_id='4b412951-0b15-4e1f-8e16-bab0197e225e'),
  'tasks',(select count(*) from public.inventory_count_tasks where organization_id='4b412951-0b15-4e1f-8e16-bab0197e225e'),
  'expectations',(select count(*) from public.inventory_count_expectations where organization_id='4b412951-0b15-4e1f-8e16-bab0197e225e'),
  'feedback',(select count(*) from public.recognition_feedback where organization_id='4b412951-0b15-4e1f-8e16-bab0197e225e'),
  'balances_hash',(select md5(coalesce(jsonb_agg(to_jsonb(b) order by b.bar_area_id,b.product_id),'[]')::text) from public.inventory_balances b where organization_id='4b412951-0b15-4e1f-8e16-bab0197e225e'),
  'open_bottles_hash',(select md5(coalesce(jsonb_agg(to_jsonb(b) order by b.id),'[]')::text) from public.open_bottles b where organization_id='4b412951-0b15-4e1f-8e16-bab0197e225e'),
  'memberships_hash',(select md5(coalesce(jsonb_agg(to_jsonb(m) order by m.user_id),'[]')::text) from public.memberships m where organization_id='4b412951-0b15-4e1f-8e16-bab0197e225e')
 ) into after_state;
 if after_state is distinct from before_state then raise exception 'Rollback verification changed baseline records: before %, after %',before_state,after_state;end if;
end $$;
select 'PASS: rollback verified; baseline counts, stock, and memberships are identical' as verification,snapshot as before_and_after from field_check_baseline;
rollback;
