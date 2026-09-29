-- Apply after field-measurement.sql and count-sessions.sql. No calibration values are seeded.
begin;
create table public.bottle_profiles(
 id uuid primary key default gen_random_uuid(),packaging_key text not null check(length(trim(packaging_key)) between 3 and 160),
 version integer not null check(version>0),brand text not null,name text not null,size_ml integer not null check(size_ml between 1 and 20000),
 barcode text check(barcode ~ '^(\d{8}|\d{12}|\d{13}|\d{14})$'),packaging_description text not null check(length(trim(packaging_description)) between 10 and 1000),
 empty_tare_weight_g numeric check(empty_tare_weight_g>0 and empty_tare_weight_g<=10000),full_gross_weight_g numeric check(full_gross_weight_g>0 and full_gross_weight_g<=50000),
 nominal_volume_ml numeric check(nominal_volume_ml>0 and nominal_volume_ml<=20000),
 source text not null check(source in ('centrally_verified','owner_admin_verified','manufacturer_reference','observed_samples')),
 source_reference text not null check(length(trim(source_reference)) between 3 and 2000),confidence numeric check(confidence between 0 and 1),
 tolerance_g numeric check(tolerance_g>0 and tolerance_g<=1000),sample_count integer not null default 0 check(sample_count>=0),
 status text not null default 'draft' check(status in ('draft','approved','retired')),calibrated_at timestamptz,verified_at timestamptz,verified_by text,
 created_at timestamptz not null default clock_timestamp(),unique(packaging_key,version),
 check(full_gross_weight_g is null or empty_tare_weight_g is null or full_gross_weight_g>empty_tare_weight_g),
 check(status<>'approved' or coalesce(empty_tare_weight_g>0 and full_gross_weight_g>empty_tare_weight_g and nominal_volume_ml=size_ml and confidence>=0.9 and tolerance_g>0 and tolerance_g<(full_gross_weight_g-empty_tare_weight_g)*0.1 and sample_count>=1 and calibrated_at is not null and verified_at is not null and length(trim(verified_by))>=3,false))
);
alter table public.bottle_profiles enable row level security;
revoke all on public.bottle_profiles from public,anon,authenticated;
grant select on public.bottle_profiles to authenticated;grant all on public.bottle_profiles to service_role;
create policy approved_profiles_read on public.bottle_profiles for select to authenticated using(status='approved' and (select auth.uid()) is not null);
create function inventory_private.protect_profile_version() returns trigger language plpgsql set search_path='' as $$
begin
 if tg_op='DELETE' then
  if old.status in ('approved','retired') then raise exception 'Published calibration versions are immutable. Retire the profile instead of deleting it.';end if;
  return old;
 end if;
 if old.status in ('approved','retired') and (to_jsonb(new)-'status' is distinct from to_jsonb(old)-'status' or new.status not in ('approved','retired') or (old.status='retired' and new.status<>'retired')) then raise exception 'Published calibration versions are immutable. Publish a new version.';end if;
 return new;
end;$$;
create trigger published_profile_version before update or delete on public.bottle_profiles for each row execute function inventory_private.protect_profile_version();

create table public.product_bottle_profiles(
 organization_id uuid not null,product_id uuid primary key,profile_id uuid not null references public.bottle_profiles(id),
 product_snapshot jsonb not null check(jsonb_typeof(product_snapshot)='object'),packaging_confirmation text not null check(length(trim(packaging_confirmation)) between 10 and 1000),
 verified_by uuid not null references auth.users(id),verified_at timestamptz not null default clock_timestamp(),
 foreign key(organization_id,product_id) references public.products(organization_id,id)
);
create index product_bottle_profile_reference on public.product_bottle_profiles(profile_id);
alter table public.product_bottle_profiles enable row level security;
revoke all on public.product_bottle_profiles from public,anon,authenticated;
grant select on public.product_bottle_profiles to authenticated;grant all on public.product_bottle_profiles to service_role;
create policy product_profile_tenant_read on public.product_bottle_profiles for select to authenticated using(public.has_role(organization_id));

create table public.bottle_calibration_samples(
 id uuid primary key default gen_random_uuid(),organization_id uuid not null,product_id uuid not null,profile_id uuid references public.bottle_profiles(id),
 sample_kind text not null check(sample_kind in ('empty_bottle','full_unopened_bottle')),gross_weight_g numeric not null check(gross_weight_g>0 and gross_weight_g<=50000),
 packaging_description text not null check(length(trim(packaging_description)) between 10 and 1000),source_reference text not null check(length(trim(source_reference)) between 3 and 2000),
 source text not null default 'owner_observed' check(source in ('owner_observed','verified_empty','verified_unopened','manufacturer_reference')),
 batch_reference text not null default '',source_photo_path text,verification_status text not null default 'pending' check(verification_status in ('pending','verified','rejected')),
 recorded_by uuid not null references auth.users(id),recorded_at timestamptz not null default clock_timestamp(),verified_by uuid references auth.users(id),verified_at timestamptz,
 foreign key(organization_id,product_id) references public.products(organization_id,id),
 check(verification_status<>'verified' or (verified_by is not null and verified_at is not null)),
 check(source_photo_path is null or split_part(source_photo_path,'/',1)=organization_id::text)
);
create index bottle_samples_product on public.bottle_calibration_samples(organization_id,product_id,recorded_at desc);
create index bottle_samples_profile on public.bottle_calibration_samples(profile_id);
alter table public.bottle_calibration_samples enable row level security;
revoke all on public.bottle_calibration_samples from public,anon,authenticated;
grant select on public.bottle_calibration_samples to authenticated;grant all on public.bottle_calibration_samples to service_role;
create policy calibration_sample_manager_read on public.bottle_calibration_samples for select to authenticated using(public.has_role(organization_id,array['owner','manager']));
create trigger calibration_sample_audit after insert on public.bottle_calibration_samples for each row execute function public.audit_insert();

-- Exact packaging requires an explicit manager decision; shared-name similarity never links profiles.
create function public.link_bottle_profile(p_product uuid,p_profile uuid,p_packaging text,p_reason text) returns jsonb language plpgsql security definer set search_path='' as $$
declare p public.products;b public.bottle_profiles;previous jsonb;after_value jsonb;
begin
 select * into p from public.products where id=p_product for update;
 if not found or auth.uid() is null or not public.has_role(p.organization_id,array['owner','manager']) then raise exception 'Management product access required';end if;
 if length(trim(coalesce(p_reason,''))) not between 3 and 500 then raise exception 'Explain this calibration link change';end if;
 select to_jsonb(l) into previous from public.product_bottle_profiles l where l.product_id=p.id;
 if p_profile is null then delete from public.product_bottle_profiles where product_id=p.id;
 else
  select * into b from public.bottle_profiles where id=p_profile and status='approved';
  if not found then raise exception 'Choose an approved calibration profile';end if;
  if p.size_ml is distinct from b.size_ml then raise exception 'Calibration must match the exact bottle size';end if;
  if p.barcode is not null and b.barcode is not null and lpad(p.barcode,14,'0')<>lpad(b.barcode,14,'0') then raise exception 'Calibration barcode conflicts with this product';end if;
  if length(trim(coalesce(p_packaging,''))) not between 10 and 1000 then raise exception 'Confirm the exact bottle packaging, closure, and applicable batch';end if;
  insert into public.product_bottle_profiles(organization_id,product_id,profile_id,product_snapshot,packaging_confirmation,verified_by)
  values(p.organization_id,p.id,b.id,jsonb_build_object('name',p.name,'brand',p.brand,'size_ml',p.size_ml,'barcode',p.barcode),trim(p_packaging),auth.uid())
  on conflict(product_id) do update set profile_id=excluded.profile_id,product_snapshot=excluded.product_snapshot,packaging_confirmation=excluded.packaging_confirmation,verified_by=excluded.verified_by,verified_at=clock_timestamp();
  select to_jsonb(l) into after_value from public.product_bottle_profiles l where l.product_id=p.id;
 end if;
 insert into public.audit_logs(organization_id,actor_id,entity_type,entity_id,action,previous_value,new_value) values(p.organization_id,auth.uid(),'product_bottle_profiles',p.id,'update',previous,jsonb_build_object('link',after_value,'reason',p_reason));
 return coalesce(after_value,'null'::jsonb);
end;$$;
create function public.record_bottle_calibration_sample(p_product uuid,p_kind text,p_gross numeric,p_packaging text,p_source text,p_batch text default '') returns uuid language plpgsql security definer set search_path='' as $$
declare p public.products;sample_id uuid;
begin
 select * into p from public.products where id=p_product;
 if not found or auth.uid() is null or not public.has_role(p.organization_id,array['owner','manager']) then raise exception 'Management product access required';end if;
 if length(coalesce(p_batch,''))>500 then raise exception 'Batch reference is too long';end if;
 insert into public.bottle_calibration_samples(organization_id,product_id,sample_kind,gross_weight_g,packaging_description,source_reference,batch_reference,recorded_by)
 values(p.organization_id,p.id,p_kind,p_gross,trim(p_packaging),trim(p_source),coalesce(p_batch,''),auth.uid()) returning id into sample_id;
 return sample_id;
end;$$;

alter table public.measurements add column nominal_volume_ml numeric check(nominal_volume_ml>0 and nominal_volume_ml<=20000),add column calibration_snapshot jsonb check(jsonb_typeof(calibration_snapshot)='object');
alter table public.open_bottles add column nominal_volume_ml numeric check(nominal_volume_ml>0 and nominal_volume_ml<=20000),add column calibration_snapshot jsonb check(jsonb_typeof(calibration_snapshot)='object');
alter table public.inventory_events add column nominal_volume_ml numeric check(nominal_volume_ml>0 and nominal_volume_ml<=20000),add column calibration_snapshot jsonb check(jsonb_typeof(calibration_snapshot)='object');

create function inventory_private.measurement_calibration(p_org uuid,p_product uuid,p_gross numeric) returns jsonb language plpgsql set search_path='' as $$
declare p public.products;c public.product_calibrations;b public.bottle_profiles;l public.product_bottle_profiles;basis text:='uncalibrated';source_name text:='No calibrated bottle profile';snapshot jsonb;tare numeric;fullmass numeric;nominal numeric;liquid numeric;volume numeric;status_name text:='gross_only';
begin
 select * into p from public.products where id=p_product and organization_id=p_org;
 if not found then raise exception 'Unknown calibration product';end if;
 nominal:=p.size_ml;
 select * into c from public.product_calibrations where product_id=p.id and organization_id=p_org;
 if found then basis:='local_calibration';source_name:='Local owner/admin calibration (approximate; confidence and tolerance unverified)';tare:=c.tare_weight_g;fullmass:=c.full_liquid_weight_g;
 else
  select * into l from public.product_bottle_profiles where product_id=p.id and organization_id=p_org;
  if found and l.product_snapshot=jsonb_build_object('name',p.name,'brand',p.brand,'size_ml',p.size_ml,'barcode',p.barcode) then
   select * into b from public.bottle_profiles where id=l.profile_id and status='approved' and size_ml=p.size_ml and confidence>=0.9 and sample_count>=1 and tolerance_g>0;
   if found then basis:='shared_profile';source_name:=b.source||': '||b.source_reference;tare:=b.empty_tare_weight_g;fullmass:=b.full_gross_weight_g-b.empty_tare_weight_g;nominal:=b.nominal_volume_ml;end if;
  end if;
  if basis='uncalibrated' and p.tare_weight_g is not null then basis:='catalog_tare';source_name:='Catalog tare only (source and tolerance unverified)';tare:=p.tare_weight_g;end if;
 end if;
 if tare is not null then
  if p_gross>=tare then liquid:=p_gross-tare;status_name:='tare_only';else status_name:='out_of_range';end if;
  if liquid is not null and fullmass is not null and nominal is not null then
   if liquid<=fullmass then volume:=liquid/fullmass*nominal;status_name:='estimated';else status_name:='out_of_range';end if;
  end if;
 end if;
 snapshot:=jsonb_build_object('snapshot_version',1,'basis',basis,'source',source_name,'approximate',true,'status',status_name,
  'profile_id',case when basis='shared_profile' then b.id end,'profile_version',case when basis='shared_profile' then b.version end,
  'packaging_key',case when basis='shared_profile' then b.packaging_key end,'confidence',case when basis='shared_profile' then b.confidence end,'tolerance_g',case when basis='shared_profile' then b.tolerance_g end,
  'sample_count',case when basis='shared_profile' then b.sample_count end,'calibrated_at',case when basis='shared_profile' then b.calibrated_at else c.updated_at end,'local_version',case when basis='local_calibration' then c.updated_at end,
  'nominal_volume_ml',nominal,'tare_weight_g',tare,'full_liquid_weight_g',fullmass,'full_gross_weight_g',tare+fullmass,'liquid_weight_g',liquid,'volume_ml',volume,
  'fraction_remaining',case when volume is not null then volume/nominal end,'product_snapshot',jsonb_build_object('name',p.name,'brand',p.brand,'size_ml',p.size_ml,'barcode',p.barcode));
 return snapshot;
end;$$;
create function inventory_private.snapshot_measurement_calibration() returns trigger language plpgsql set search_path='' as $$
begin
 new.calibration_snapshot:=inventory_private.measurement_calibration(new.organization_id,new.product_id,new.gross_weight_g);
 new.nominal_volume_ml:=(new.calibration_snapshot->>'nominal_volume_ml')::numeric;
 return new;
end;$$;
create trigger measurement_calibration_snapshot before insert on public.measurements for each row execute function inventory_private.snapshot_measurement_calibration();
create function inventory_private.adjust_calibration_snapshot() returns trigger language plpgsql set search_path='' as $$
begin
 if new.quantity_basis='ADJUSTMENT' and new.calibration_snapshot is not null and (new.gross_weight_g is distinct from old.gross_weight_g or new.volume_ml is distinct from old.volume_ml) then
  new.calibration_snapshot:=new.calibration_snapshot||jsonb_build_object('status','adjusted_gross_only','liquid_weight_g',new.liquid_weight_g,'volume_ml',null,'fraction_remaining',null);
 end if;
 return new;
end;$$;
create trigger bottle_adjustment_snapshot before update on public.open_bottles for each row execute function inventory_private.adjust_calibration_snapshot();

revoke all on function inventory_private.protect_profile_version(),inventory_private.measurement_calibration(uuid,uuid,numeric),inventory_private.snapshot_measurement_calibration(),inventory_private.adjust_calibration_snapshot() from public,anon,authenticated;
revoke all on function public.link_bottle_profile(uuid,uuid,text,text),public.record_bottle_calibration_sample(uuid,text,numeric,text,text,text) from public,anon;
grant execute on function public.link_bottle_profile(uuid,uuid,text,text),public.record_bottle_calibration_sample(uuid,text,numeric,text,text,text) to authenticated;
-- SNAPSHOT LEDGER FUNCTIONS
create or replace function inventory_private.emit(p_org uuid,p_area uuid,p_product uuid,p_type text,p_delta integer,p_bottle uuid,p_measurement uuid,p_doc uuid,p_reason text,p_notes text,p_source jsonb default '{}') returns uuid language plpgsql set search_path='' as $$
declare eid uuid;begin
 insert into public.inventory_events(organization_id,location_id,bar_area_id,product_id,event_type,sealed_delta,sealed_after,open_bottle_id,measurement_id,document_id,user_id,reason,notes,source,gross_weight_g,tare_weight_g,liquid_weight_g,volume_ml,visual_fraction,weight_reduction_g,nominal_volume_ml,calibration_snapshot)
 select p_org,a.location_id,p_area,p_product,p_type,p_delta,s.sealed_bottles,p_bottle,p_measurement,p_doc,auth.uid(),coalesce(p_reason,''),coalesce(p_notes,''),p_source,b.gross_weight_g,b.tare_weight_g,b.liquid_weight_g,b.volume_ml,b.visual_fraction,(p_source->>'weight_reduction_g')::numeric,b.nominal_volume_ml,b.calibration_snapshot
 from public.bar_areas a join public.inventory_balances s on s.bar_area_id=a.id and s.product_id=p_product left join public.open_bottles b on b.id=p_bottle where a.id=p_area returning id into eid;
 return eid;end;$$;
create or replace function public.save_live_measurement(p_attempt uuid,p_product uuid,p_gross numeric,p_reason text,p_gross_confirmed boolean,p_bottle uuid,p_mode text,p_version bigint,p_extra integer default 0) returns uuid language plpgsql security definer set search_path='' as $$
declare a public.vision_attempts;s public.inventory_balances;b public.open_bottles;cal public.product_calibrations;mid uuid;bid uuid;eid uuid;tare numeric;fullmass numeric;previous numeric;i integer;extra_bid uuid;snapshot jsonb;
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
 select calibration_snapshot into snapshot from public.measurements where id=mid;
 tare:=(snapshot->>'tare_weight_g')::numeric;fullmass:=(snapshot->>'full_liquid_weight_g')::numeric;
 if snapshot->>'basis' in ('local_calibration','catalog_tare') and tare is not null and p_gross<tare then raise exception 'Gross weight is below empty-bottle tare. Check the reading or calibration';end if;
 if p_mode='existing' then bid:=b.id;
 else insert into public.open_bottles(organization_id,bar_area_id,product_id) values(a.organization_id,a.bar_area_id,p_product) returning id into bid;end if;
 update public.open_bottles set quantity_basis='SCALE_MEASUREMENT',gross_weight_g=p_gross,tare_weight_g=tare,liquid_weight_g=(snapshot->>'liquid_weight_g')::numeric,volume_ml=(snapshot->>'volume_ml')::numeric,nominal_volume_ml=(snapshot->>'nominal_volume_ml')::numeric,calibration_snapshot=snapshot,visual_fraction=null,measurement_id=mid,measured_at=clock_timestamp() where id=bid;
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
revoke all on function inventory_private.emit(uuid,uuid,uuid,text,integer,uuid,uuid,uuid,text,text,jsonb) from public,anon,authenticated;
revoke all on function public.save_live_measurement(uuid,uuid,numeric,text,boolean,uuid,text,bigint,integer) from public,anon;
grant execute on function public.save_live_measurement(uuid,uuid,numeric,text,boolean,uuid,text,bigint,integer) to authenticated;
commit;
