import assert from "node:assert/strict";
import { createServer } from "vite";

const vite = await createServer({ server: { middlewareMode: true }, appType: "custom" });

try {
  const types = await vite.ssrLoadModule("/src/lib/wizard/types.ts");
  const { buildConsolidatedNotes } = await vite.ssrLoadModule(
    "/src/lib/wizard/consolidated-notes.ts",
  );

  const city = (id, name) => ({ id, name, created_at: "2026-01-01T00:00:00Z" });
  const cities = [
    city("indore", "Indore"),
    city("bhopal", "Bhopal"),
    city("kanha", "Kanha"),
    city("ujjain", "Ujjain"),
    city("omkareshwar", "Omkareshwar"),
    city("gwalior", "Gwalior"),
  ];
  const tours = [
    { id: "t-indore-1", city_id: "indore", title: "Indore Morning Tour" },
    { id: "t-indore-2", city_id: "indore", title: "Indore Heritage Tour" },
    { id: "t-kanha", city_id: "kanha", title: "Kanha Wildlife Tour" },
    { id: "t-ujjain", city_id: "ujjain", title: "Ujjain Temple Tour" },
    { id: "t-omkareshwar", city_id: "omkareshwar", title: "Omkareshwar Tour" },
    { id: "t-gwalior", city_id: "gwalior", title: "Gwalior City Tour" },
  ];
  const baseDb = {
    cities,
    destination_cities: cities,
    destination_tours: tours,
    entrance_sites: [],
    guides: [],
    activities: [],
    activity_destinations: [],
    miscellaneous_items: [],
    hotels: [],
    room_categories: [],
    rate_plans: [],
    restaurants: [],
  };

  const route = (day, cityId, tourIds = [], overnight = false) => ({
    day,
    date: `2026-01-${String(day).padStart(2, "0")}`,
    city_id: cityId,
    to_city_id: cityId,
    to_city_ids: [cityId],
    from_city: cities.find((item) => item.id === cityId)?.name ?? "",
    to_city: cities.find((item) => item.id === cityId)?.name ?? "",
    program: "",
    program_mode: "text",
    overnight,
    tour_ids_by_city: tourIds.length ? { [cityId]: tourIds } : undefined,
  });

  const draftWith = (overrides = {}) => ({
    ...types.emptyDraft(),
    query_type: "B2C",
    commercial_mode: "package",
    query_for: "Package",
    adults: 2,
    nights: 2,
    transport: [],
    activities: [],
    entrances: [],
    guides: [],
    misc: [],
    hotel_options: [],
    routing: [],
    ...overrides,
  });
  const build = (draft, db = baseDb, enabled = { accommodation: true, meals: true, land: true }) =>
    buildConsolidatedNotes(draft, db, draft.hotel_options[0] ?? { key: "A", label: "", selections: [] }, enabled);
  const inclusionText = (notes) => notes.included.flatMap((group) => group.bullets).join("\n");
  const category = (notes, label) => notes.included.find((group) => group.label === label);

  // Multiple alternatives retain their own meal plans and actual meal counts.
  const hotelDraft = draftWith({
    routing: [route(1, "indore", [], true), route(2, "bhopal", [], true), route(3, "bhopal")],
    hotels: [],
    hotel_options: [
      {
        key: "A",
        label: "Standard",
        category: "3 Star",
        selections: [
          { routing_day: 1, city_id: "indore", hotel_id: "hotel-i", room_id: "room-i", meal_plan: "CP" },
          { routing_day: 2, city_id: "bhopal", hotel_id: "hotel-b", room_id: "room-b", meal_plan: "CP" },
        ],
      },
      {
        key: "B",
        label: "Premium",
        category: "5 Star",
        selections: [
          { routing_day: 1, city_id: "indore", hotel_id: "hotel-i", room_id: "room-i", meal_plan: "AP" },
          { routing_day: 2, city_id: "bhopal", hotel_id: "hotel-b", room_id: "room-b", meal_plan: "EP" },
        ],
      },
    ],
    meal_selections_by_option: {
      A: {
        "1:indore": {
          lunch: { source: "restaurant", restaurant_id: "rest-i", label: "Local restaurant", inclusion_status: "included", per_person_rate: 500 },
        },
      },
      B: {
        "2:bhopal": {
          dinner: { source: "restaurant", restaurant_id: "rest-b", label: "Optional dinner", inclusion_status: "optional", per_person_rate: 500 },
        },
      },
    },
  });
  const hotelDb = {
    ...baseDb,
    hotels: [
      { id: "hotel-i", name: "Hotel Indore", city_id: "indore" },
      { id: "hotel-b", name: "Hotel Bhopal", city_id: "bhopal" },
    ],
    room_categories: [
      { id: "room-i", hotel_id: "hotel-i", name: "Deluxe" },
      { id: "room-b", hotel_id: "hotel-b", name: "Deluxe" },
    ],
    restaurants: [
      { id: "rest-i", name: "Local restaurant", city_id: "indore", city_name: "Indore", price_per_person: 500 },
      { id: "rest-b", name: "Optional dinner", city_id: "bhopal", city_name: "Bhopal", price_per_person: 500 },
    ],
  };
  const hotelNotes = build(hotelDraft, hotelDb, { accommodation: true, meals: true, land: false });
  const hotelInclusions = inclusionText(hotelNotes);
  const accommodationGroup = category(hotelNotes, "Accommodation & Meal Plan");
  assert.ok(accommodationGroup, "Accommodation and meals share the required category.");
  assert.equal(hotelNotes.included.some((group) => group.label === "Meals"), false, "No separate Meals category is generated.");
  assert.equal((hotelInclusions.match(/Accommodation for a total of 2 nights/g) ?? []).length, 1, "One general accommodation statement reports total nights.");
  assert.ok(hotelInclusions.includes("Option A – 3 Star"));
  assert.ok(hotelInclusions.includes("Option B – 5 Star"));
  assert.ok(hotelInclusions.includes("Option A – Stay in Indore and Bhopal inclusive of breakfast."), "Cities with the same meal plan are grouped into one sentence.");
  assert.ok(hotelInclusions.includes("Option A – Total Meals Included: 2 Breakfasts, 1 Lunches & 0 Dinners."));
  assert.ok(hotelInclusions.includes("Option B – Total Meals Included: 1 Breakfasts, 1 Lunches & 1 Dinners."));
  assert.equal((hotelInclusions.match(/All included meals at the hotels shall be served on a fixed-menu or buffet basis\./g) ?? []).length, 1, "The hotel-meal service note is appended once.");
  assert.doesNotMatch(hotelInclusions, /Day\s+\d+[^\n]*(?:Lunch|Dinner)[^\n]*(?:hotel|restaurant)/i, "Day-wise hotel/restaurant meal details never appear in Inclusions.");
  assert.ok(hotelNotes.optional.some((group) => group.bullets.some((line) => line.includes("Optional dinner"))), "Optional meals remain under Optionals.");
  assert.doesNotMatch(hotelInclusions, /Optional dinner/);

  // Two selected tours in one city deduplicate the city and never expose tour titles.
  const entranceDb = {
    ...baseDb,
    entrance_sites: [
      { id: "entry-i-1", city_id: "indore", tour_id: "t-indore-1", site_name: "Rajwada", indian_rate: 100, foreigner_rate: 200, student_rate: 50, is_active: true },
      { id: "entry-i-2", city_id: "indore", tour_id: "t-indore-2", site_name: "Lal Bagh Palace", indian_rate: 100, foreigner_rate: 200, student_rate: 50, is_active: true },
      { id: "entry-k", city_id: "kanha", tour_id: "t-kanha", site_name: "Kanha Forest Permit", indian_rate: 300, foreigner_rate: 600, student_rate: 150, is_active: true },
      { id: "entry-u", city_id: "ujjain", tour_id: "t-ujjain", site_name: "Shighra Darshan tickets", indian_rate: 300, foreigner_rate: 600, student_rate: 150, is_active: true },
      { id: "entry-o", city_id: "omkareshwar", tour_id: "t-omkareshwar", site_name: "Shighra Darshan tickets", indian_rate: 300, foreigner_rate: 600, student_rate: 150, is_active: true },
    ],
  };
  const entranceRoutes = [
    route(1, "indore", ["t-indore-1", "t-indore-2"]),
    route(2, "kanha", ["t-kanha"]),
    route(3, "ujjain", ["t-ujjain"]),
    route(4, "omkareshwar", ["t-omkareshwar"]),
  ];
  const makeEntranceLines = (selectedIds, parentIds = selectedIds) => {
    const lines = entranceDb.entrance_sites.filter((site) => parentIds.includes(site.id)).map((site) => ({
      id: `line-${site.id}`,
      site_id: site.id,
      indian_pax: 2,
      indian_rate: site.indian_rate,
      foreign_pax: 0,
      foreign_rate: site.foreigner_rate,
      student_pax: 0,
      student_rate: site.student_rate,
      from_routing_days: [entranceRoutes.find((item) => item.city_id === site.city_id).day],
    }));
    const toursByDay = {};
    const ratesByDay = {};
    entranceRoutes.forEach((item) => {
      const sites = entranceDb.entrance_sites.filter((site) => site.city_id === item.city_id && item.tour_ids_by_city?.[item.city_id]?.includes(site.tour_id));
      if (sites.length) toursByDay[item.day] = sites.map((site) => site.id);
      ratesByDay[item.day] = { indian: lines.filter((line) => line.from_routing_days[0] === item.day && selectedIds.includes(line.site_id)).map((line) => line.id) };
    });
    return { lines, toursByDay, ratesByDay };
  };
  const allEntranceIds = entranceDb.entrance_sites.map((site) => site.id);
  const allPicked = makeEntranceLines(allEntranceIds);
  const allEntranceDraft = draftWith({
    routing: entranceRoutes,
    entrances: allPicked.lines,
    entrance_traveller_category: "indian",
    entrance_tour_selected_by_day: allPicked.toursByDay,
    entrance_rate_selection_by_day: allPicked.ratesByDay,
  });
  const allEntranceNotes = build(allEntranceDraft, entranceDb, { accommodation: false, meals: false, land: true });
  const allEntranceInclusions = inclusionText(allEntranceNotes);
  assert.ok(allEntranceInclusions.includes("All monument entrance fees as per the tour programme."));
  assert.ok(allEntranceInclusions.includes("All forest entry fees and permits as per the tour programme."));
  assert.ok(allEntranceInclusions.includes("One-time Shighra Darshan tickets at Mahakaleshwar Jyotirlinga and Kaal Bhairav temples in Ujjain, subject to availability and applicable temple protocols."));
  assert.ok(allEntranceInclusions.includes("One-time Shighra Darshan tickets at Omkareshwar Jyotirlinga Temple in Omkareshwar, subject to availability and applicable temple protocols."));
  assert.doesNotMatch(allEntranceInclusions, /Indore Morning Tour|Indore Heritage Tour|Day\s+\d+/);

  const partialPicked = makeEntranceLines(["entry-i-1"], ["entry-i-1", "entry-i-2"]);
  const partialNotes = build(draftWith({
    routing: [entranceRoutes[0]],
    entrances: partialPicked.lines,
    entrance_traveller_category: "indian",
    entrance_tour_selected_by_day: { 1: ["entry-i-1", "entry-i-2"] },
    entrance_rate_selection_by_day: { 1: { indian: ["line-entry-i-1"] } },
  }), entranceDb, { accommodation: false, meals: false, land: true });
  const partialInclusions = inclusionText(partialNotes);
  assert.doesNotMatch(partialInclusions, /All monument entrance fees/);
  const individualEntrance = partialNotes.included.find((group) => group.label === "Entrances")?.bullets.find((line) => line.includes("selected monuments")) ?? "";
  assert.equal((individualEntrance.match(/Indore/gi) ?? []).length, 1, "Repeated selected tours in one city result in one city mention.");
  assert.ok(partialNotes.optional.some((group) => group.label === "Entrances"), "Unpriced/unselected entrance remains optional.");

  // Merely routing through Ujjain cannot claim Shighra Darshan.
  const ujjainOnly = build(draftWith({ routing: [route(1, "ujjain")] }), entranceDb, { accommodation: false, meals: false, land: true });
  assert.doesNotMatch(inclusionText(ujjainOnly), /Shighra Darshan/);

  // Same-city guides are grouped by language; optional and removed lines stay out of Inclusions.
  const guideDb = {
    ...baseDb,
    destination_tours: [...tours, { id: "t-guide", city_id: "indore", title: "Indore Guide Tour" }],
    entrance_sites: [
      { id: "entry-guide-tour", city_id: "indore", tour_id: "t-guide", site_name: "Guide Tour Monument", indian_rate: 100, foreigner_rate: 200, student_rate: 50, is_active: true },
    ],
    guides: [
      { id: "guide-h1", name: "Guide One", city: "Indore", tour_program: "Indore Guide Tour", tour_id: "t-guide", languages: ["Hindi"], is_active: true },
      { id: "guide-h2", name: "Guide Two", city: "indore", tour_program: "Indore Guide Tour", tour_id: "t-guide", languages: ["Hindi"], is_active: true },
    ],
  };
  const guideLines = ["guide-h1", "guide-h2"].map((guideId, index) => ({
    id: `guide-line-${index + 1}`,
    guide_id: guideId,
    days: 1,
    guides: 1,
    rate: 1000,
    language: "Hindi",
    inclusion_status: "included",
    from_routing_days: [1],
  }));
  const includedGuides = build(draftWith({
    routing: [route(1, "indore", ["t-guide"])],
    guides: guideLines,
    guide_tour_selected_by_day: { 1: ["Indore||Indore Guide Tour"] },
    costing_selection: { guide: { 1: ["guide-line-1::Hindi", "guide-line-2::Hindi"] } },
  }), guideDb, { accommodation: false, meals: false, land: true });
  const guideBullets = category(includedGuides, "Guides & Escorts")?.bullets ?? [];
  assert.equal(guideBullets.length, 1, "Multiple guides in one city/language group into one sentence.");
  assert.ok(guideBullets[0].includes("Hindi-speaking local guides in Indore"));
  assert.equal((guideBullets[0].match(/Indore/gi) ?? []).length, 1, "Guide cities deduplicate case-insensitively.");
  assert.doesNotMatch(guideBullets[0], /Indore Guide Tour|Day\s+\d+/);

  const optionalGuide = build(draftWith({
    routing: [route(1, "indore", ["t-guide"])],
    guides: [{ ...guideLines[0], inclusion_status: "optional" }],
    guide_tour_selected_by_day: { 1: ["Indore||Indore Guide Tour"] },
  }), guideDb, { accommodation: false, meals: false, land: true });
  assert.equal(category(optionalGuide, "Guides & Escorts"), undefined, "Optional guides do not leak into Inclusions.");
  assert.ok(optionalGuide.optional.some((group) => group.label === "Guides & Escorts"));

  const excludedGuide = build(draftWith({
    routing: [route(1, "indore", ["t-guide"])],
    guides: [guideLines[0]],
    guide_tour_selected_by_day: { 1: ["Indore||Indore Guide Tour"] },
    costing_selection: { guide: { 1: [] } },
  }), guideDb, { accommodation: false, meals: false, land: true });
  assert.equal(category(excludedGuide, "Guides & Escorts"), undefined, "Removed guides do not leak into Inclusions.");
  assert.ok(excludedGuide.excluded.some((group) => group.label === "Guides & Escorts"));

  // Escorts and miscellaneous follow the explicit selected classification;
  // duplicate escort cities collapse by language and master copy is retained.
  const escortMiscDb = {
    ...baseDb,
    miscellaneous_items: [
      { id: "misc-assist", name: "Arrival assistance", description: "Arrival and departure assistance by the selected representative.", is_active: true },
      { id: "misc-water", name: "Packaged water", description: "Selected packaged drinking water service.", is_active: true },
      { id: "misc-excluded", name: "Excluded service", description: "Selected excluded service.", is_active: true },
    ],
  };
  const escortMiscNotes = build(draftWith({
    routing: [route(1, "indore"), route(2, "indore"), route(3, "bhopal")],
    guides: [
      { id: "escort-in", guide_id: "escort", is_escort: true, days: 2, guides: 1, rate: 1, language: "English", inclusion_status: "included", from_routing_days: [1, 2] },
      { id: "escort-opt", guide_id: "escort", is_escort: true, days: 1, guides: 1, rate: 1, language: "Hindi", inclusion_status: "optional", from_routing_days: [3] },
    ],
    misc: [
      { id: "misc-in", item_id: "misc-assist", qty: 1, rate: 1, unit: "fixed", inclusion_status: "included" },
      { id: "misc-opt", item_id: "misc-water", qty: 1, rate: 1, unit: "fixed", inclusion_status: "optional" },
      { id: "misc-out", item_id: "misc-excluded", qty: 1, rate: 1, unit: "fixed", inclusion_status: "excluded" },
    ],
  }), escortMiscDb, { accommodation: false, meals: false, land: true });
  const escortIncluded = category(escortMiscNotes, "Guides & Escorts")?.bullets.join("\n") ?? "";
  assert.match(escortIncluded, /English-speaking accompanying guide-cum-tour escort in Indore/);
  assert.equal((escortIncluded.match(/Indore/gi) ?? []).length, 1, "Escort cities deduplicate by language.");
  assert.doesNotMatch(escortIncluded, /Hindi-speaking/);
  assert.ok(escortMiscNotes.optional.some((group) => group.label === "Guides & Escorts" && group.bullets.some((line) => /Hindi-speaking/.test(line))));
  assert.ok(category(escortMiscNotes, "Miscellaneous Services")?.bullets.includes("Arrival and departure assistance by the selected representative."));
  assert.ok(escortMiscNotes.optional.some((group) => group.label === "Miscellaneous Services" && group.bullets.some((line) => /Selected packaged drinking water service/.test(line))));
  assert.ok(escortMiscNotes.excluded.some((group) => group.label === "Miscellaneous Services" && group.bullets.some((line) => /Selected excluded service/.test(line))));
  assert.doesNotMatch(inclusionText(escortMiscNotes), /packaged drinking water|Selected excluded service/i);

  console.log("Consolidated notes regression tests passed: hotel options/meals, entrance claims and deduplication, Shighra gating, guide/escort grouping, and miscellaneous optional/excluded separation.");
} finally {
  await vite.close();
}
