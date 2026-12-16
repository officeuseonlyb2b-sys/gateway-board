-- Read-only post-seed verification for phase1b-optionb-db.
SELECT id, rev,
  jsonb_array_length(data->'cities') AS cities,
  jsonb_array_length(data->'destination_tours') AS tours,
  jsonb_array_length(data->'hotels') AS hotels,
  jsonb_array_length(data->'room_categories') AS rooms,
  jsonb_array_length(data->'rate_plans') AS rate_plans,
  jsonb_array_length(data->'travel_options') AS vehicles,
  jsonb_array_length(data->'restaurants') AS meals,
  jsonb_array_length(data->'guides') AS guides,
  jsonb_array_length(data->'entrance_sites') AS entrances,
  jsonb_array_length(data->'activities') AS activities
FROM public.app_master_state
WHERE id = 'shared';
