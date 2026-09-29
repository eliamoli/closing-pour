-- Run as project administrator AFTER replacing the Auth user UUID.
-- Creates one organization, one location and one area in a transaction.
begin;
do $$
declare pilot_user uuid := '00000000-0000-0000-0000-000000000000';
        org uuid; loc uuid;
begin
  if not exists(select 1 from auth.users where id=pilot_user) then
    raise exception 'Replace pilot_user with the UUID of your confirmed Supabase Auth user.';
  end if;
  insert into public.organizations(name) values('Pilot Bar') returning id into org;
  insert into public.memberships(organization_id,user_id,role) values(org,pilot_user,'owner');
  insert into public.locations(organization_id,name,timezone) values(org,'Pilot location','America/Edmonton') returning id into loc;
  insert into public.bar_areas(organization_id,location_id,name) values(org,loc,'Main bar');
end $$;
commit;
