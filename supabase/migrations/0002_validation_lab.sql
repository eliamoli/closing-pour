begin;
create table public.validation_sessions (
  id uuid primary key default gen_random_uuid(), organization_id uuid not null references public.organizations(id),
  user_id uuid not null references auth.users(id), name text not null check(length(name) between 1 and 100),
  candidates jsonb not null check(jsonb_typeof(candidates)='array' and jsonb_array_length(candidates) between 1 and 80),
  tolerance_g numeric not null default 2 check(tolerance_g between 0 and 100),
  high_threshold numeric not null default .98 check(high_threshold between .8 and 1),
  medium_threshold numeric not null default .8 check(medium_threshold between 0 and high_threshold),
  latency_target_ms integer not null default 5000 check(latency_target_ms between 1000 and 30000),
  block_dark boolean not null default true, created_at timestamptz not null default now(), unique(organization_id,id)
);
create table public.validation_trials (
  id uuid primary key default gen_random_uuid(), organization_id uuid not null, session_id uuid not null,
  user_id uuid not null references auth.users(id), request_id uuid not null,
  expected_product_id uuid not null, expected_product jsonb not null,
  expected_display_weight numeric not null check(expected_display_weight>0 and expected_display_weight<=50000),
  expected_unit text not null check(expected_unit in ('g','kg','oz')),
  expected_weight_g numeric not null check(expected_weight_g>0 and expected_weight_g<=50000),
  conditions text[] not null, glass text not null, shape text not null, scale_model text not null,
  scale_visible boolean not null, notes text not null default '', device text not null default '', orientation text not null,
  status text not null default 'pending' check(status in ('pending','processing','ready','failed')),
  photo_path text, photo_hash text, quality jsonb, result jsonb,
  failure_reasons text[] not null default '{}', provider_error text, model text, prompt_version text not null default 'bottle-scale-v2-ranked',
  captured_at timestamptz, created_at timestamptz not null default now(), processing_at timestamptz, completed_at timestamptz,
  server_timings jsonb not null default '{}', review jsonb, reviewed_at timestamptz, reviewed_by uuid references auth.users(id),
  completion jsonb,
  foreign key(organization_id,session_id) references public.validation_sessions(organization_id,id),
  foreign key(organization_id,expected_product_id) references public.products(organization_id,id),
  unique(organization_id,request_id),unique(organization_id,id)
);
create index on public.validation_trials(session_id,created_at);
create index on public.validation_trials(user_id,created_at);
create index on public.validation_trials(organization_id,photo_hash);

create function public.audit_validation() returns trigger language plpgsql security definer set search_path='' as $$
begin
  insert into public.audit_logs(organization_id,actor_id,entity_type,entity_id,action,previous_value,new_value)
  values(new.organization_id,coalesce(auth.uid(),new.user_id),tg_table_name,new.id,lower(tg_op),case when tg_op='UPDATE' then to_jsonb(old) else null end,to_jsonb(new));
  return new;
end; $$;
create trigger validation_sessions_audit after insert on public.validation_sessions for each row execute function public.audit_validation();
create trigger validation_trials_audit after insert or update on public.validation_trials for each row execute function public.audit_validation();

-- Ground truth and configuration cannot be revised after a result has been observed.
create function public.guard_validation_truth() returns trigger language plpgsql set search_path='' as $$
begin
  if row(new.organization_id,new.session_id,new.user_id,new.expected_product_id,new.expected_product,new.expected_display_weight,new.expected_unit,new.expected_weight_g,new.conditions,new.glass,new.shape,new.scale_model,new.scale_visible,new.notes,new.device,new.orientation)
    is distinct from row(old.organization_id,old.session_id,old.user_id,old.expected_product_id,old.expected_product,old.expected_display_weight,old.expected_unit,old.expected_weight_g,old.conditions,old.glass,old.shape,old.scale_model,old.scale_visible,old.notes,old.device,old.orientation) then
    raise exception 'Ground truth is immutable. Record a new trial and annotate the old one.';
  end if;
  if old.review is not null and new.review is distinct from old.review then raise exception 'Review is immutable'; end if;
  if old.completion is not null and new.completion is distinct from old.completion then raise exception 'Timing is immutable'; end if;
  if old.status in ('ready','failed') and row(new.status,new.result,new.photo_path,new.photo_hash,new.quality,new.server_timings,new.failure_reasons)
    is distinct from row(old.status,old.result,old.photo_path,old.photo_hash,old.quality,old.server_timings,old.failure_reasons) then raise exception 'Completed trial is immutable'; end if;
  return new;
end; $$;
create trigger validation_truth before update on public.validation_trials for each row execute function public.guard_validation_truth();
create function public.limit_validation_trials() returns trigger language plpgsql security definer set search_path='' as $$
begin
  perform pg_advisory_xact_lock(hashtextextended(new.user_id::text,0));
  if (select count(*) from public.validation_trials where user_id=new.user_id and created_at>now()-interval '1 minute') >= 20
     or (select count(*) from public.validation_trials where user_id=new.user_id and created_at>now()-interval '1 day') >= 1000 then
    raise exception 'Validation trial limit reached';
  end if;
  return new;
end; $$;
create trigger validation_quota before insert on public.validation_trials for each row execute function public.limit_validation_trials();

create function public.review_validation_trial(p_trial uuid,p_review jsonb) returns uuid
language plpgsql security definer set search_path='' as $$
declare t public.validation_trials; k text; v numeric; reason text;
begin
  select * into t from public.validation_trials where id=p_trial for update;
  if not found or not public.has_role(t.organization_id,array['owner']) then raise exception 'Owner access required'; end if;
  if t.status not in ('ready','failed') then raise exception 'Trial is still pending'; end if;
  if t.review is not null then
    if t.review<>p_review then raise exception 'Review already recorded'; end if;
    return t.id;
  end if;
  if jsonb_typeof(p_review->'product_correct') is distinct from 'boolean' or jsonb_typeof(p_review->'weight_correct') is distinct from 'boolean'
    or jsonb_typeof(p_review->'correction_required') is distinct from 'boolean' or jsonb_typeof(p_review->'failure_reasons') is distinct from 'array'
    or jsonb_typeof(p_review->'timings') is distinct from 'object' then raise exception 'Invalid review'; end if;
  if jsonb_typeof(p_review->'notes') is distinct from 'string' or length(p_review->>'notes')>1000 then raise exception 'Invalid notes'; end if;
  if (select count(*) from jsonb_object_keys(p_review))<>6 or (select count(*) from jsonb_object_keys(p_review->'timings'))<>5 then raise exception 'Unexpected review fields'; end if;
  if jsonb_array_length(p_review->'failure_reasons')>13 then raise exception 'Too many failure reasons'; end if;
  for reason in select jsonb_array_elements_text(p_review->'failure_reasons') loop
    if reason not in ('PRODUCT_NOT_RECOGNIZED','WRONG_PRODUCT','WRONG_SIZE','SCALE_NOT_VISIBLE','WEIGHT_NOT_READ','WRONG_WEIGHT','LOW_CONFIDENCE','BLURRED_IMAGE','GLARE','BAD_LIGHTING','NETWORK_FAILURE','PROVIDER_FAILURE','OTHER') then raise exception 'Invalid failure reason'; end if;
  end loop;
  foreach k in array array['preparation_ms','camera_to_upload_ms','upload_ms','capture_to_confirmation_ms','confirmation_ms'] loop
    if not ((p_review->'timings') ? k) then raise exception 'Missing timing'; end if;
    if (p_review->'timings'->k)='null'::jsonb then continue; end if;
    if jsonb_typeof(p_review->'timings'->k) is distinct from 'number' then raise exception 'Invalid timing type'; end if;
    v:=(p_review->'timings'->>k)::numeric;
    if v is null or v<0 or v>86400000 or v::text in ('NaN','Infinity','-Infinity') then raise exception 'Invalid timing'; end if;
  end loop;
  update public.validation_trials set review=p_review,reviewed_at=now(),reviewed_by=auth.uid() where id=t.id;
  return t.id;
end; $$;
create function public.complete_validation_timing(p_trial uuid,p_completion jsonb) returns uuid
language plpgsql security definer set search_path='' as $$
declare t public.validation_trials; k text; v numeric;
begin
  select * into t from public.validation_trials where id=p_trial for update;
  if not found or not public.has_role(t.organization_id,array['owner']) then raise exception 'Owner access required'; end if;
  if t.review is null then raise exception 'Review first'; end if;
  if jsonb_typeof(p_completion) is distinct from 'object' or (select count(*) from jsonb_object_keys(p_completion))<>2 then raise exception 'Invalid completion'; end if;
  if t.completion is not null then
    if t.completion<>p_completion then raise exception 'Timing already recorded'; end if;
    return t.id;
  end if;
  foreach k in array array['workflow_ms','save_ms'] loop
    if jsonb_typeof(p_completion->k) is distinct from 'number' then raise exception 'Invalid timing type'; end if;
    v:=(p_completion->>k)::numeric;
    if v is null or v<0 or v>86400000 or v::text in ('NaN','Infinity','-Infinity') then raise exception 'Invalid timing'; end if;
  end loop;
  update public.validation_trials set completion=p_completion where id=t.id;
  return t.id;
end; $$;
alter table public.validation_sessions enable row level security;
alter table public.validation_trials enable row level security;
create policy validation_session_owner on public.validation_sessions for select to authenticated using(public.has_role(organization_id,array['owner']));
create policy validation_trial_owner on public.validation_trials for select to authenticated using(public.has_role(organization_id,array['owner']));
-- Lab data also appears in audit JSON. Do not expose that back door to managers.
drop policy audit_read on public.audit_logs;
create policy audit_read on public.audit_logs for select to authenticated using(
  public.has_role(organization_id,array['owner']) or
  (public.has_role(organization_id,array['manager']) and entity_type not in ('validation_sessions','validation_trials'))
);
revoke all on public.validation_sessions,public.validation_trials from anon,authenticated;
grant select on public.validation_sessions,public.validation_trials to authenticated;
grant select,insert on public.validation_sessions to service_role;
grant select,insert,update on public.validation_trials to service_role;
revoke all on function public.audit_validation(),public.guard_validation_truth(),public.limit_validation_trials(),public.review_validation_trial(uuid,jsonb),public.complete_validation_timing(uuid,jsonb) from public;
-- API and RPC both validate review input; RLS/owner checks also cover direct RPC calls.
grant execute on function public.review_validation_trial(uuid,jsonb),public.complete_validation_timing(uuid,jsonb) to service_role;
-- Server uses verified user JWT for these transactions.
grant execute on function public.review_validation_trial(uuid,jsonb),public.complete_validation_timing(uuid,jsonb) to authenticated;
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values('validation-photos','validation-photos',false,8388608,array['image/jpeg','image/png','image/webp']);
commit;
