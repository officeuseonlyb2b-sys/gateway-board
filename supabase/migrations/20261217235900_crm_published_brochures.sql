-- Read only the published catalogue. Do not grant employee access to base tables.
begin;
create or replace function public.crm_published_brochures(after_id uuid default null)
returns jsonb language plpgsql stable security definer set search_path = pg_catalog
as $$
declare result jsonb;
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
  select coalesce(jsonb_agg(to_jsonb(page) order by page.id), '[]'::jsonb)
  into result from (
    select p.id, p.programme_id, p.programme_code, p.itinerary_id, p.slug,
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
    where p.publication_state = 'published' and (after_id is null or p.id > after_id)
    order by p.id limit 25
  ) page;
  return result;
end;
$$;
revoke all on function public.crm_published_brochures(uuid) from public, anon;
grant execute on function public.crm_published_brochures(uuid) to authenticated;
notify pgrst, 'reload schema';
commit;
