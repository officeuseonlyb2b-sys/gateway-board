-- Isolated Option B synthetic costing catalogue.
-- Native shared-master shape consumed by src/lib/masters-remote.ts and
-- src/lib/mock-store.ts. This is intentionally insert-only and refuses to
-- touch an initialized catalogue, employee records, or RLS/policy metadata.
BEGIN;
SELECT pg_advisory_xact_lock(hashtext('optionb-synthetic-costing-catalogue-v1'));

DO $$
BEGIN
  IF to_regclass('public.app_master_state') IS NULL THEN
    RAISE EXCEPTION 'public.app_master_state is missing';
  END IF;
  IF (SELECT count(*) FROM public.app_master_state) <> 0 THEN
    RAISE EXCEPTION 'Refusing seed: app_master_state is not completely empty';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_class WHERE oid='public.app_master_state'::regclass AND relrowsecurity) THEN
    RAISE EXCEPTION 'Refusing seed: app_master_state RLS is not enabled';
  END IF;
  IF to_regprocedure('public.is_linked_super_admin()') IS NULL
     OR to_regprocedure('public.is_linked_costing_master_reader()') IS NULL THEN
    RAISE EXCEPTION 'Refusing seed: employee authorization helpers are missing';
  END IF;
END $$;

INSERT INTO public.app_master_state (id, data, rev, updated_at)
VALUES ('shared', $catalogue$
{
  "cities":[
    {"id":"seed-city-bhopal","name":"Bhopal"},
    {"id":"seed-city-sanchi","name":"Sanchi"},
    {"id":"seed-city-ujjain","name":"Ujjain"}
  ],
  "destination_cities":[
    {"id":"seed-destination-bhopal","name":"Bhopal","created_at":"2026-11-21T00:00:00.000Z"},
    {"id":"seed-destination-sanchi","name":"Sanchi","created_at":"2026-11-21T00:00:00.000Z"},
    {"id":"seed-destination-ujjain","name":"Ujjain","created_at":"2026-11-21T00:00:00.000Z"}
  ],
  "destination_tours":[
    {"id":"seed-tour-bhopal-arrival","city_id":"seed-destination-bhopal","title":"Bhopal Arrival and Lakes","description":"Arrival, Upper Lake and city orientation.","created_at":"2026-11-21T00:00:00.000Z"},
    {"id":"seed-tour-sanchi-stupa","city_id":"seed-destination-sanchi","title":"Sanchi Buddhist Heritage","description":"Great Stupa and heritage complex.","created_at":"2026-11-21T00:00:00.000Z"},
    {"id":"seed-tour-ujjain-mahakal","city_id":"seed-destination-ujjain","title":"Ujjain Spiritual Circuit","description":"Mahakaleshwar and Shipra riverfront.","created_at":"2026-11-21T00:00:00.000Z"}
  ],
  "hotels":[
    {"id":"seed-hotel-bhopal","city_id":"seed-city-bhopal","name":"Bhopal Lakeview Residency","hotel_category":"3 Star","contact_name":"Synthetic Contracting Desk","contact_phone":"0000000000","email":"bhopal-hotel@local.invalid","has_wifi":true,"has_pool":false,"address":"Shyamla Hills, Bhopal","created_at":"2026-11-21T00:00:00.000Z","updated_at":"2026-11-21T00:00:00.000Z"},
    {"id":"seed-hotel-sanchi","city_id":"seed-city-sanchi","name":"Sanchi Heritage Retreat","hotel_category":"3 Star","contact_name":"Synthetic Contracting Desk","contact_phone":"0000000000","email":"sanchi-hotel@local.invalid","has_wifi":true,"has_pool":false,"address":"Sanchi Road, Raisen","created_at":"2026-11-21T00:00:00.000Z","updated_at":"2026-11-21T00:00:00.000Z"},
    {"id":"seed-hotel-ujjain","city_id":"seed-city-ujjain","name":"Ujjain Riverfront Stay","hotel_category":"3 Star","contact_name":"Synthetic Contracting Desk","contact_phone":"0000000000","email":"ujjain-hotel@local.invalid","has_wifi":true,"has_pool":false,"address":"Ram Ghat Road, Ujjain","created_at":"2026-11-21T00:00:00.000Z","updated_at":"2026-11-21T00:00:00.000Z"}
  ],
  "room_categories":[
    {"id":"seed-room-bhopal-deluxe","hotel_id":"seed-hotel-bhopal","name":"Deluxe Double","created_at":"2026-11-21T00:00:00.000Z"},
    {"id":"seed-room-sanchi-deluxe","hotel_id":"seed-hotel-sanchi","name":"Heritage Double","created_at":"2026-11-21T00:00:00.000Z"},
    {"id":"seed-room-ujjain-deluxe","hotel_id":"seed-hotel-ujjain","name":"Temple View Double","created_at":"2026-11-21T00:00:00.000Z"}
  ],
  "rate_plans":[
    {"id":"seed-rate-bhopal-cp","room_category_id":"seed-room-bhopal-deluxe","hotel_category":"3 Star","validity_start":"2026-01-01","validity_end":"2027-12-31","season_label":"Synthetic Standard","meal_plan":"CP","single_rate":3600,"double_rate":4400,"triple_rate":6000,"quad_rate":7600,"extra_bed_rate":1100,"lunch_rate":450,"dinner_rate":550,"created_at":"2026-11-21T00:00:00.000Z","updated_at":"2026-11-21T00:00:00.000Z"},
    {"id":"seed-rate-sanchi-cp","room_category_id":"seed-room-sanchi-deluxe","hotel_category":"3 Star","validity_start":"2026-01-01","validity_end":"2027-12-31","season_label":"Synthetic Standard","meal_plan":"CP","single_rate":3300,"double_rate":4000,"triple_rate":5600,"quad_rate":7000,"extra_bed_rate":900,"lunch_rate":400,"dinner_rate":500,"created_at":"2026-11-21T00:00:00.000Z","updated_at":"2026-11-21T00:00:00.000Z"},
    {"id":"seed-rate-ujjain-cp","room_category_id":"seed-room-ujjain-deluxe","hotel_category":"3 Star","validity_start":"2026-01-01","validity_end":"2027-12-31","season_label":"Synthetic Standard","meal_plan":"CP","single_rate":3500,"double_rate":4200,"triple_rate":5800,"quad_rate":7200,"extra_bed_rate":1000,"lunch_rate":425,"dinner_rate":525,"created_at":"2026-11-21T00:00:00.000Z","updated_at":"2026-11-21T00:00:00.000Z"}
  ],
  "travel_options":[
    {"id":"seed-transport-sedan","vehicle_type":"AC Sedan","description":"Bhopal–Sanchi–Ujjain routing","capacity_persons":4,"min_pax":1,"max_pax":4,"rate_per_day":3200,"rate_per_km":16,"is_active":true,"created_at":"2026-11-21T00:00:00.000Z"},
    {"id":"seed-transport-innova","vehicle_type":"AC Innova","description":"Bhopal–Sanchi–Ujjain routing","capacity_persons":6,"min_pax":5,"max_pax":6,"rate_per_day":4800,"rate_per_km":22,"is_active":true,"created_at":"2026-11-21T00:00:00.000Z"}
  ],
  "restaurants":[
    {"id":"seed-meal-bhopal","city_id":"seed-destination-bhopal","city_name":"Bhopal","name":"Bhopal Lakeside Kitchen","price_per_person":450,"category":"Standard","meal_type":"Lunch/Dinner","notes":"Synthetic contracted meal","is_active":true,"created_at":"2026-11-21T00:00:00.000Z"},
    {"id":"seed-meal-sanchi","city_id":"seed-destination-sanchi","city_name":"Sanchi","name":"Sanchi Heritage Kitchen","price_per_person":400,"category":"Standard","meal_type":"Lunch/Dinner","notes":"Synthetic contracted meal","is_active":true,"created_at":"2026-11-21T00:00:00.000Z"},
    {"id":"seed-meal-ujjain","city_id":"seed-destination-ujjain","city_name":"Ujjain","name":"Ujjain Riverside Kitchen","price_per_person":425,"category":"Standard","meal_type":"Lunch/Dinner","notes":"Synthetic contracted meal","is_active":true,"created_at":"2026-11-21T00:00:00.000Z"}
  ],
  "entrance_cities":[
    {"id":"seed-destination-bhopal","name":"Bhopal","created_at":"2026-11-21T00:00:00.000Z"},
    {"id":"seed-destination-sanchi","name":"Sanchi","created_at":"2026-11-21T00:00:00.000Z"},
    {"id":"seed-destination-ujjain","name":"Ujjain","created_at":"2026-11-21T00:00:00.000Z"}
  ],
  "entrance_sites":[
    {"id":"seed-entry-bhopal","city_id":"seed-destination-bhopal","site_name":"Upper Lake Orientation","indian_rate":100,"foreigner_rate":300,"student_rate":50,"notes":"Synthetic local entry","is_active":true,"tour_id":"seed-tour-bhopal-arrival","created_at":"2026-11-21T00:00:00.000Z"},
    {"id":"seed-entry-sanchi","city_id":"seed-destination-sanchi","site_name":"Great Stupa","indian_rate":100,"foreigner_rate":600,"student_rate":50,"notes":"Synthetic local entry","is_active":true,"tour_id":"seed-tour-sanchi-stupa","created_at":"2026-11-21T00:00:00.000Z"},
    {"id":"seed-entry-ujjain","city_id":"seed-destination-ujjain","site_name":"Mahakaleshwar Circuit","indian_rate":150,"foreigner_rate":450,"student_rate":75,"notes":"Synthetic local entry","is_active":true,"tour_id":"seed-tour-ujjain-mahakal","created_at":"2026-11-21T00:00:00.000Z"}
  ],
  "activity_destinations":[
    {"id":"seed-destination-bhopal","name":"Bhopal","created_at":"2026-11-21T00:00:00.000Z"},
    {"id":"seed-destination-sanchi","name":"Sanchi","created_at":"2026-11-21T00:00:00.000Z"},
    {"id":"seed-destination-ujjain","name":"Ujjain","created_at":"2026-11-21T00:00:00.000Z"}
  ],
  "activities":[
    {"id":"seed-activity-bhopal","destination_id":"seed-destination-bhopal","activity_name":"Bhopal Evening Walk","description":"Guided lakeside orientation.","pricing_type":"per_person","price":350,"unit_label":"per person","is_active":true,"created_at":"2026-11-21T00:00:00.000Z","per_person_indian":350,"per_person_inbound":500,"slab_pricing_type":"per_person"},
    {"id":"seed-activity-sanchi","destination_id":"seed-destination-sanchi","activity_name":"Sanchi Heritage Walk","description":"Guided interpretation walk.","pricing_type":"per_person","price":500,"unit_label":"per person","is_active":true,"created_at":"2026-11-21T00:00:00.000Z","per_person_indian":500,"per_person_inbound":700,"slab_pricing_type":"per_person"},
    {"id":"seed-activity-ujjain","destination_id":"seed-destination-ujjain","activity_name":"Ujjain Evening Aarti","description":"Local spiritual circuit escort.","pricing_type":"per_person","price":400,"unit_label":"per person","is_active":true,"created_at":"2026-11-21T00:00:00.000Z","per_person_indian":400,"per_person_inbound":600,"slab_pricing_type":"per_person"}
  ],
  "guides":[
    {"id":"seed-guide-bhopal","name":"Bhopal Local Guide","guide_type":"English Guide - Local","destination":"Bhopal","city":"Bhopal","tour_program":"Bhopal Arrival and Lakes","tour_id":"seed-tour-bhopal-arrival","rate_per_day":1800,"rate_1_to_5":1800,"rate_6_to_14":2400,"rate_15_plus":3200,"description":"Synthetic English local guide","is_active":true,"languages":["English","Hindi"],"created_at":"2026-11-21T00:00:00.000Z"},
    {"id":"seed-guide-sanchi","name":"Sanchi Local Guide","guide_type":"English Guide - Local","destination":"Sanchi","city":"Sanchi","tour_program":"Sanchi Buddhist Heritage","tour_id":"seed-tour-sanchi-stupa","rate_per_day":2000,"rate_1_to_5":2000,"rate_6_to_14":2600,"rate_15_plus":3400,"description":"Synthetic English local guide","is_active":true,"languages":["English","Hindi"],"created_at":"2026-11-21T00:00:00.000Z"},
    {"id":"seed-guide-ujjain","name":"Ujjain Local Guide","guide_type":"English Guide - Local","destination":"Ujjain","city":"Ujjain","tour_program":"Ujjain Spiritual Circuit","tour_id":"seed-tour-ujjain-mahakal","rate_per_day":1900,"rate_1_to_5":1900,"rate_6_to_14":2500,"rate_15_plus":3300,"description":"Synthetic English local guide","is_active":true,"languages":["English","Hindi"],"created_at":"2026-11-21T00:00:00.000Z"}
  ],
  "guide_cities":["Bhopal","Sanchi","Ujjain"],
  "miscellaneous_items":[
    {"id":"seed-misc-permit","name":"MP Tourism Permit and Coordination","description":"Synthetic package-level coordination charge","rate":750,"unit":"fixed","pricing_type":"fixed","is_active":true,"created_at":"2026-11-21T00:00:00.000Z"},
    {"id":"seed-misc-water","name":"Water and Amenities","description":"Synthetic traveller amenity charge","rate":125,"unit":"per_person","pricing_type":"per_person","is_active":true,"created_at":"2026-11-21T00:00:00.000Z"}
  ],
  "brochure_hotel_rates":[],
  "quotes":[]
}
$catalogue$::jsonb, 'optionb-synthetic-costing-catalogue-v1', now());

DO $$
DECLARE payload jsonb;
BEGIN
  SELECT data INTO payload FROM public.app_master_state WHERE id='shared';
  IF jsonb_array_length(payload->'cities') < 3 OR jsonb_array_length(payload->'destination_tours') < 3
     OR jsonb_array_length(payload->'hotels') < 3 OR jsonb_array_length(payload->'room_categories') < 3
     OR jsonb_array_length(payload->'rate_plans') < 3 OR jsonb_array_length(payload->'travel_options') < 2
     OR jsonb_array_length(payload->'restaurants') < 3 OR jsonb_array_length(payload->'guides') < 3
     OR jsonb_array_length(payload->'entrance_sites') < 3 OR jsonb_array_length(payload->'activities') < 3 THEN
    RAISE EXCEPTION 'Synthetic costing catalogue structural validation failed';
  END IF;
END $$;
COMMIT;
