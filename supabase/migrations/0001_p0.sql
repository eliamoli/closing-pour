-- Apply once to a new Supabase project. P0 only; no inventory ledger yet.
begin;
create table public.organizations (
  id uuid primary key default gen_random_uuid(), name text not null check (length(name) between 1 and 120)
);
create table public.memberships (
  organization_id uuid not null references public.organizations(id),
  user_id uuid not null references auth.users(id),
  role text not null check (role in ('owner','manager','staff')),
  primary key (organization_id,user_id)
);
create function public.has_role(p_org uuid, p_roles text[] default array['owner','manager','staff'])
returns boolean language sql stable security definer set search_path = '' as $$
  select exists(select 1 from public.memberships where organization_id = p_org and user_id = auth.uid() and role = any(p_roles));
$$;
create table public.locations (
  id uuid primary key default gen_random_uuid(), organization_id uuid not null references public.organizations(id),
  name text not null, timezone text not null default 'America/Edmonton', unique(organization_id,id)
);
create table public.bar_areas (
  id uuid primary key default gen_random_uuid(), organization_id uuid not null,
  location_id uuid not null, name text not null, unique(organization_id,id),
  foreign key(organization_id,location_id) references public.locations(organization_id,id)
);
create table public.products (
  id uuid primary key default gen_random_uuid(), organization_id uuid not null references public.organizations(id),
  brand text not null check(length(brand) between 1 and 100), name text not null check(length(name) between 1 and 160),
  category text not null check(length(category) between 1 and 60), size_ml integer not null check(size_ml > 0 and size_ml <= 20000),
  barcode text check(barcode ~ '^(\d{8}|\d{12}|\d{13}|\d{14})$'),
  tare_weight_g numeric(12,3) check(tare_weight_g >= 0 and tare_weight_g <= 10000),
  created_at timestamptz not null default now(), unique(organization_id,id), unique(organization_id,barcode),
  unique(organization_id,brand,name,size_ml)
);
create table public.vision_attempts (
  id uuid primary key default gen_random_uuid(), organization_id uuid not null,
  bar_area_id uuid not null, user_id uuid not null references auth.users(id), request_id uuid not null,
  photo_hash text not null check(length(photo_hash)=64), photo_path text not null,
  captured_at timestamptz not null, received_at timestamptz not null default now(),
  status text not null default 'pending' check(status in ('pending','ready','failed')),
  photo_ready boolean not null default false, result jsonb, model text, elapsed_ms integer, error text,
  unique(organization_id,id), unique(organization_id,request_id), unique(organization_id,photo_hash),
  foreign key(organization_id,bar_area_id) references public.bar_areas(organization_id,id)
);
create index on public.vision_attempts(user_id,received_at);
create table public.measurements (
  id uuid primary key default gen_random_uuid(), organization_id uuid not null,
  bar_area_id uuid not null, user_id uuid not null references auth.users(id), attempt_id uuid not null unique,
  product_id uuid not null, gross_weight_g numeric(12,3) not null check(gross_weight_g > 0 and gross_weight_g <= 50000),
  reason text not null default '' check(length(reason)<=500), gross_confirmed boolean not null check(gross_confirmed),
  measured_at timestamptz not null default now(),
  foreign key(organization_id,bar_area_id) references public.bar_areas(organization_id,id),
  foreign key(organization_id,product_id) references public.products(organization_id,id),
  foreign key(organization_id,attempt_id) references public.vision_attempts(organization_id,id)
);
create index on public.measurements(organization_id,measured_at desc);
create table public.audit_logs (
  id bigint generated always as identity primary key, organization_id uuid not null references public.organizations(id),
  actor_id uuid, entity_type text not null, entity_id uuid not null, action text not null,
  previous_value jsonb, new_value jsonb, occurred_at timestamptz not null default now()
);
create function public.audit_insert() returns trigger language plpgsql security definer set search_path='' as $$
begin
  insert into public.audit_logs(organization_id,actor_id,entity_type,entity_id,action,new_value)
  values(new.organization_id,auth.uid(),tg_table_name,new.id,'create',to_jsonb(new));
  return new;
end; $$;
create trigger products_audit after insert on public.products for each row execute function public.audit_insert();
create trigger measurements_audit after insert on public.measurements for each row execute function public.audit_insert();

-- Shared quota survives server restarts/instances. Counts failed attempts too.
create function public.limit_attempts() returns trigger language plpgsql security definer set search_path='' as $$
begin
  perform pg_advisory_xact_lock(hashtextextended(new.user_id::text,0));
  if (select count(*) from public.vision_attempts where user_id=new.user_id and received_at>now()-interval '1 minute') >= 20 then
    raise exception 'Photo request limit reached. Wait one minute.';
  end if;
  if (select count(*) from public.vision_attempts where user_id=new.user_id and received_at>now()-interval '1 day') >= 1000 then
    raise exception 'Daily photo request limit reached.';
  end if;
  return new;
end; $$;
create trigger attempts_quota before insert on public.vision_attempts for each row execute function public.limit_attempts();

-- Only this transaction can create a measurement. Revalidates authorization at save time.
create function public.save_measurement(p_attempt uuid,p_product uuid,p_gross numeric,p_reason text,p_gross_confirmed boolean)
returns uuid language plpgsql security definer set search_path='' as $$
declare a public.vision_attempts; found_id uuid; expected_g numeric; uncertain boolean;
begin
  select * into a from public.vision_attempts where id=p_attempt for update;
  if not found or a.user_id is distinct from auth.uid() or not public.has_role(a.organization_id) then raise exception 'Unauthorized attempt'; end if;
  select id into found_id from public.measurements where attempt_id=p_attempt;
  if found_id is not null then
    if not exists(select 1 from public.measurements where id=found_id and product_id=p_product and gross_weight_g=p_gross and reason=coalesce(p_reason,'') and p_gross_confirmed is true) then
      raise exception 'This photo was already saved with a different reading. Review history.';
    end if;
    return found_id;
  end if;
  if not a.photo_ready or a.status not in ('ready','failed') then raise exception 'Photo is not ready'; end if;
  if p_gross is null or p_gross <= 0 or p_gross > 50000 or p_gross::text in ('NaN','Infinity','-Infinity') or p_gross_confirmed is distinct from true then raise exception 'Confirm a valid gross weight'; end if;
  if not exists(select 1 from public.products where id=p_product and organization_id=a.organization_id) then raise exception 'Unknown product'; end if;
  expected_g := (a.result->>'displayed_weight')::numeric * case a.result->>'unit' when 'g' then 1 when 'kg' then 1000 when 'oz' then 28.349523125 else null end;
  uncertain := a.status='failed' or a.result is null or a.result->>'product_id' is distinct from p_product::text
    or a.result->>'size_ml' is null or expected_g is null or abs(expected_g-p_gross)>0.001
    or coalesce((a.result->>'product_confidence')::numeric,0)<0.8
    or coalesce((a.result->>'weight_confidence')::numeric,0)<0.8
    or jsonb_array_length(coalesce(a.result->'issues','[]'::jsonb))>0;
  if uncertain and length(trim(coalesce(p_reason,'')))<3 then raise exception 'A reason is required for uncertain or edited readings'; end if;
  insert into public.measurements(organization_id,bar_area_id,user_id,attempt_id,product_id,gross_weight_g,reason,gross_confirmed)
  values(a.organization_id,a.bar_area_id,auth.uid(),a.id,p_product,p_gross,coalesce(p_reason,''),true) returning id into found_id;
  return found_id;
end; $$;

alter table public.organizations enable row level security;
alter table public.memberships enable row level security;
alter table public.locations enable row level security;
alter table public.bar_areas enable row level security;
alter table public.products enable row level security;
alter table public.vision_attempts enable row level security;
alter table public.measurements enable row level security;
alter table public.audit_logs enable row level security;
create policy org_read on public.organizations for select to authenticated using(public.has_role(id));
create policy membership_read on public.memberships for select to authenticated using(user_id=auth.uid());
create policy location_read on public.locations for select to authenticated using(public.has_role(organization_id));
create policy area_read on public.bar_areas for select to authenticated using(public.has_role(organization_id));
create policy product_read on public.products for select to authenticated using(public.has_role(organization_id));
create policy product_create on public.products for insert to authenticated with check(public.has_role(organization_id,array['owner','manager']));
create policy attempt_read on public.vision_attempts for select to authenticated using(public.has_role(organization_id) and (user_id=auth.uid() or public.has_role(organization_id,array['owner','manager'])));
create policy measurement_read on public.measurements for select to authenticated using(public.has_role(organization_id) and (user_id=auth.uid() or public.has_role(organization_id,array['owner','manager'])));
create policy audit_read on public.audit_logs for select to authenticated using(public.has_role(organization_id,array['owner','manager']));

revoke all on public.organizations,public.memberships,public.locations,public.bar_areas,public.products,public.vision_attempts,public.measurements,public.audit_logs from anon,authenticated;
grant select on public.organizations,public.memberships,public.locations,public.bar_areas,public.products,public.vision_attempts,public.measurements,public.audit_logs to authenticated;
grant insert on public.products to authenticated;
grant all on public.organizations,public.memberships,public.locations,public.bar_areas,public.products,public.vision_attempts,public.measurements,public.audit_logs to service_role;
revoke all on function public.has_role(uuid,text[]),public.audit_insert(),public.limit_attempts(),public.save_measurement(uuid,uuid,numeric,text,boolean) from public;
grant execute on function public.has_role(uuid,text[]),public.save_measurement(uuid,uuid,numeric,text,boolean) to authenticated;

insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values('measurement-photos','measurement-photos',false,8388608,array['image/jpeg','image/png','image/webp']);
-- No client Storage policies: authenticated server issues signed URLs only after RLS checks.
commit;
