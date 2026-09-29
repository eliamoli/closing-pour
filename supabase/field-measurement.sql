-- Apply after import-reconciliation.sql, before count-sessions.sql.
begin;
alter table public.vision_attempts add column expected_product_id uuid,
 add column recognition_mode text not null default 'unknown' check(recognition_mode in ('known','unknown')),
 add column count_task_id uuid,add column capture_group_id uuid,
 add column retake_index integer not null default 0 check(retake_index between 0 and 1000),
 add foreign key(organization_id,expected_product_id) references public.products(organization_id,id);
create index vision_capture_group on public.vision_attempts(organization_id,capture_group_id,received_at);
create table public.recognition_feedback(
 id uuid primary key default gen_random_uuid(),organization_id uuid not null references public.organizations(id),
 attempt_id uuid not null unique,measurement_id uuid not null unique references public.measurements(id),user_id uuid not null references auth.users(id),
 expected_product_id uuid,confirmed_product_id uuid not null,product_corrected boolean not null,weight_corrected boolean not null,
 raw_result jsonb,reason text not null default '',created_at timestamptz not null default clock_timestamp(),
 foreign key(organization_id,attempt_id) references public.vision_attempts(organization_id,id),
 foreign key(organization_id,confirmed_product_id) references public.products(organization_id,id));
alter table public.recognition_feedback enable row level security;
revoke all on public.recognition_feedback from public,anon,authenticated;
grant select on public.recognition_feedback to authenticated;grant all on public.recognition_feedback to service_role;
create policy recognition_feedback_read on public.recognition_feedback for select to authenticated using(public.has_role(organization_id,array['owner','manager']));
create function inventory_private.record_recognition_feedback() returns trigger language plpgsql security definer set search_path='' as $$
declare a public.vision_attempts;raw_g numeric;
begin
 select * into a from public.vision_attempts where id=new.attempt_id and organization_id=new.organization_id;
 raw_g:=(a.result->>'displayed_weight')::numeric*case a.result->>'unit' when 'g' then 1 when 'kg' then 1000 when 'oz' then 28.349523125 else null end;
 insert into public.recognition_feedback(organization_id,attempt_id,measurement_id,user_id,expected_product_id,confirmed_product_id,product_corrected,weight_corrected,raw_result,reason)
 values(new.organization_id,a.id,new.id,new.user_id,a.expected_product_id,new.product_id,a.result->>'product_id' is distinct from new.product_id::text,raw_g is null or abs(raw_g-new.gross_weight_g)>0.001,a.result,new.reason);
 return new;
end;$$;
revoke all on function inventory_private.record_recognition_feedback() from public,anon,authenticated;
create trigger measurement_recognition_feedback after insert on public.measurements for each row execute function inventory_private.record_recognition_feedback();
create trigger immutable_recognition_feedback before update or delete on public.recognition_feedback for each row execute function inventory_private.immutable_event();
-- BEGIN HISTORICAL FEEDBACK BACKFILL
-- Copy recorded evidence only. No measurement, catalog, inventory or original attempt is changed.
insert into public.recognition_feedback(organization_id,attempt_id,measurement_id,user_id,expected_product_id,confirmed_product_id,product_corrected,weight_corrected,raw_result,reason,created_at)
select m.organization_id,a.id,m.id,m.user_id,a.expected_product_id,m.product_id,
 a.result->>'product_id' is distinct from m.product_id::text,
 raw.weight_g is null or abs(raw.weight_g-m.gross_weight_g)>0.001,a.result,m.reason,m.measured_at
from public.measurements m join public.vision_attempts a on a.id=m.attempt_id and a.organization_id=m.organization_id
cross join lateral (select case when jsonb_typeof(a.result->'displayed_weight')='number' then
 (a.result->>'displayed_weight')::numeric*case a.result->>'unit' when 'g' then 1 when 'kg' then 1000 when 'oz' then 28.349523125 else null end else null end as weight_g) raw
on conflict do nothing;
-- END HISTORICAL FEEDBACK BACKFILL
-- Staff retain their own operational events; full area history is management-only.
alter policy tenant_read on public.inventory_events using(public.has_role(organization_id,array['owner','manager']) or (user_id=auth.uid() and public.has_role(organization_id)));
create or replace function public.save_measurement(p_attempt uuid,p_product uuid,p_gross numeric,p_reason text,p_gross_confirmed boolean)
returns uuid language plpgsql security definer set search_path='' as $$
declare a public.vision_attempts;found_id uuid;expected_g numeric;uncertain boolean;scale_issues jsonb;
begin
 select * into a from public.vision_attempts where id=p_attempt for update;
 if not found or a.user_id is distinct from auth.uid() or not public.has_role(a.organization_id) then raise exception 'Unauthorized attempt';end if;
 select id into found_id from public.measurements where attempt_id=p_attempt;
 if found_id is not null then
  if not exists(select 1 from public.measurements where id=found_id and product_id=p_product and gross_weight_g=p_gross and reason=coalesce(p_reason,'') and p_gross_confirmed is true) then raise exception 'This photo was already saved with a different reading. Review history.';end if;
  return found_id;
 end if;
 if not a.photo_ready or a.status not in ('ready','failed') then raise exception 'Photo is not ready';end if;
 if p_gross is null or p_gross<=0 or p_gross>50000 or p_gross::text in ('NaN','Infinity','-Infinity') or p_gross_confirmed is distinct from true then raise exception 'Confirm a valid gross weight';end if;
 if not exists(select 1 from public.products where id=p_product and organization_id=a.organization_id) then raise exception 'Unknown product';end if;
 if a.recognition_mode='known' and a.expected_product_id is distinct from p_product then raise exception 'This photo belongs to the preselected product. Start a new capture to change it.';end if;
 expected_g:=(a.result->>'displayed_weight')::numeric*case a.result->>'unit' when 'g' then 1 when 'kg' then 1000 when 'oz' then 28.349523125 else null end;
 scale_issues:=coalesce(a.result->'scale_issues',(select coalesce(jsonb_agg(value),'[]'::jsonb) from jsonb_array_elements(coalesce(a.result->'issues','[]'::jsonb)) where value#>>'{}' in ('blur','glare','dark','display_obscured','tare_indicator','multiple_bottles','unstable','unknown_unit')));
 uncertain:=a.result is null or expected_g is null or abs(expected_g-p_gross)>0.001 or coalesce((a.result->>'weight_confidence')::numeric,0)<0.8 or jsonb_array_length(scale_issues)>0
  or (a.recognition_mode<>'known' and (a.result->>'product_id' is distinct from p_product::text or coalesce((a.result->>'product_confidence')::numeric,0)<0.8 or jsonb_array_length(coalesce(a.result->'product_issues','[]'::jsonb))>0));
 if uncertain and length(trim(coalesce(p_reason,'')))<3 then raise exception 'A reason is required for uncertain or edited readings';end if;
 insert into public.measurements(organization_id,bar_area_id,user_id,attempt_id,product_id,gross_weight_g,reason,gross_confirmed)
 values(a.organization_id,a.bar_area_id,auth.uid(),a.id,p_product,p_gross,coalesce(p_reason,''),true) returning id into found_id;
 return found_id;
end;$$;
revoke all on function public.save_measurement(uuid,uuid,numeric,text,boolean) from public,anon,authenticated;
commit;
