-- Read only the published catalogue. Do not grant employee access to base tables.
begin;
set local lock_timeout='3s';
set local statement_timeout='25s';
alter table public.portal_packages drop constraint portal_packages_publication_state_check,
  add constraint portal_packages_publication_state_check check(publication_state in ('published','unpublished','deleted'));
create table public.crm_brochure_events (
 id bigint generated always as identity primary key, package_id uuid not null, actor uuid not null,
 action text not null, previous_state text not null, new_state text not null,
 revision integer not null, changed_at timestamptz not null default now()
);
alter table public.crm_brochure_events enable row level security;
revoke all on public.crm_brochure_events from public, anon, authenticated;
create function public.crm_change_brochure(pkg uuid, expected_revision integer, expected_state text, expected_update timestamptz, operation text)
returns text language plpgsql security definer set search_path=pg_catalog as $$
declare item public.portal_packages%rowtype; dest text;
begin
 if not exists(select 1 from public.crm_employees e where e.data->>'auth_user_id'=auth.uid()::text
   and e.data->>'role'='Super Admin' and e.data->>'active'='true'
   and e.data->>'account_status'='Active' and (e.data->>'employee_status') is distinct from 'Exited')
 then raise exception 'Active Super Admin required' using errcode='42501'; end if;
 select * into item from public.portal_packages where id=pkg and current_revision=expected_revision
   and publication_state=expected_state and updated_at=expected_update for update;
 if not found then raise exception 'Package changed. Refresh first.'; end if;
 dest=case
  when operation='Unpublish' and expected_state='published' then 'unpublished'
  when operation='Publish' and expected_state='unpublished' then 'published'
  when operation='Delete' and expected_state in ('published','unpublished') then 'deleted'
  when operation='Restore' and expected_state='deleted' then 'unpublished' end;
 if dest is null then raise exception 'Invalid transition'; end if;
 if dest='published' and not exists(select 1 from public.portal_package_prices r where r.package_id=pkg and r.brochure_version_id=item.brochure_version_id and r.programme_id=item.programme_id and r.validity_till>=current_date)
 then raise exception 'No current or future prices'; end if;
 update public.portal_packages set publication_state=dest,updated_at=clock_timestamp() where id=pkg;
 insert into public.crm_brochure_events(package_id,actor,action,previous_state,new_state,revision)
 values(pkg,auth.uid(),operation,expected_state,dest,expected_revision);
 return dest;
end $$;
revoke all on function public.crm_change_brochure(uuid,integer,text,timestamptz,text) from public,anon;
grant execute on function public.crm_change_brochure(uuid,integer,text,timestamptz,text) to authenticated;
create function public.crm_guard_hidden_brochure() returns trigger language plpgsql set search_path=pg_catalog as $$
begin
 if old.publication_state<>'published' and (new.current_revision<>old.current_revision or new.public_payload is distinct from old.public_payload or new.brochure_version_id<>old.brochure_version_id) then
 raise exception 'Restore and publish this package before pushing a new revision'; end if;
 return new;
end $$;
create trigger crm_guard_hidden before update on public.portal_packages for each row execute function public.crm_guard_hidden_brochure();
create function public.crm_manageable_brochures(after_id uuid default null)
returns jsonb language plpgsql stable security definer set search_path = pg_catalog
as $$
declare result jsonb; manager boolean;
begin
  if auth.uid() is null or not exists (
    select 1 from public.crm_employees e
    where e.data->>'auth_user_id' = auth.uid()::text
      and e.data->>'active' = 'true'
      and e.data->>'account_status' = 'Active'
      and (e.data->>'employee_status') is distinct from 'Exited'
  ) then
    raise exception 'Active employee required' using errcode = '42501';
  end if;
  select exists(select 1 from public.crm_employees e where e.data->>'auth_user_id'=auth.uid()::text and e.data->>'role'='Super Admin' and e.data->>'active'='true' and e.data->>'account_status'='Active' and (e.data->>'employee_status') is distinct from 'Exited') into manager;
  select coalesce(jsonb_agg(to_jsonb(page) order by page.id), '[]'::jsonb)
  into result from (
    select p.publication_state, manager as can_manage, p.id, p.programme_id, p.programme_code, p.itinerary_id, p.slug,
      p.current_revision, p.brochure_version_id, p.public_payload, p.updated_at,
      coalesce((select jsonb_agg(jsonb_build_object(
        'pax', r.pax, 'hotel', r.hotel_category, 'option', r.accommodation_option_id,
        'vehicle', r.transport_description, 'occupancy', r.occupancy,
        'from', r.validity_from, 'till', r.validity_till, 'amount', r.selling_price_per_person,
        'currency', r.currency, 'route', r.route_fingerprint
      ) order by r.pax, r.scenario_id)
        from public.portal_package_prices r where r.package_id = p.id
          and r.programme_id = p.programme_id and r.brochure_version_id = p.brochure_version_id
      ), '[]'::jsonb) as prices
    from public.portal_packages p
    where (manager or p.publication_state = 'published') and (after_id is null or p.id > after_id)
    order by p.id limit 25
  ) page;
  return result;
end;
$$;
revoke all on function public.crm_manageable_brochures(uuid) from public, anon;
grant execute on function public.crm_manageable_brochures(uuid) to authenticated;
notify pgrst, 'reload schema';
commit;
