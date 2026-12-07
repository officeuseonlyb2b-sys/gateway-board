import assert from "node:assert/strict";
import fs from "node:fs/promises";
import { createServer } from "vite";
import * as XLSX from "xlsx";

const databases = new Map();
const localValues = new Map();
const sessionValues = new Map();
globalThis.window = globalThis;
globalThis.localStorage = {
  getItem: (key) => localValues.get(key) ?? null,
  setItem: (key, value) => localValues.set(key, String(value)),
  removeItem: (key) => localValues.delete(key),
  clear: () => localValues.clear(),
};
globalThis.sessionStorage = {
  getItem: (key) => sessionValues.get(key) ?? null,
  setItem: (key, value) => sessionValues.set(key, String(value)),
  removeItem: (key) => sessionValues.delete(key),
  clear: () => sessionValues.clear(),
};
const requestResult = (result) => {
  const request = {};
  queueMicrotask(() => { request.result = result; request.onsuccess?.(); });
  return request;
};
globalThis.indexedDB = {
  open(name) {
    const request = {};
    queueMicrotask(() => {
      let database = databases.get(name);
      if (!database) {
        database = { stores: new Map() };
        databases.set(name, database);
        request.result = {
          objectStoreNames: { contains: (store) => database.stores.has(store) },
          createObjectStore(store) { database.stores.set(store, new Map()); },
          transaction(storeName) {
            const store = database.stores.get(storeName);
            return { objectStore() { return {
              getAll: () => requestResult([...store.values()]),
              get: (key) => requestResult(store.get(key)),
              put(value, key) { const id = key ?? value.id; store.set(id, value); return requestResult(id); },
              delete(key) { store.delete(key); return requestResult(undefined); },
            }; } };
          },
          close() {},
        };
        request.onupgradeneeded?.();
      } else {
        request.result = {
          objectStoreNames: { contains: (store) => database.stores.has(store) },
          transaction(storeName) {
            const store = database.stores.get(storeName);
            return { objectStore() { return {
              getAll: () => requestResult([...store.values()]),
              get: (key) => requestResult(store.get(key)),
              put(value, key) { const id = key ?? value.id; store.set(id, value); return requestResult(id); },
              delete(key) { store.delete(key); return requestResult(undefined); },
            }; } };
          },
          close() {},
        };
      }
      request.onsuccess?.();
    });
    return request;
  },
};

const vite = await createServer({ server: { middlewareMode: true }, appType: "custom" });
try {
  const { activeDestinationRoutingCities } = await vite.ssrLoadModule("/src/lib/active-routing-cities.ts");
  const routingCityOptions = activeDestinationRoutingCities(
    [
      { id: "legacy-hii", name: "hii" },
      { id: "historical-dabra", name: "Dabra" },
      { id: "active-gwalior", name: "Gwalior" },
      { id: "active-dfghj", name: "dfghj" },
      { id: "active-rewa", name: "Rewa" },
      { id: "duplicate-gwalior", name: "GWALIOR" },
    ],
    [{ id: "dest-gwalior", name: "gwalior" }, { id: "dest-dfghj", name: "DFGHJ", retired_at: "2026-12-07T00:00:00Z" }],
  );
  assert.deepEqual(routingCityOptions.map((city) => city.name), ["Gwalior"],
    "Routing pickers match the sidebar: exclude retired and legacy-only cities and de-duplicate active names.");
  assert.deepEqual(routingCityOptions.map((city) => city.id), ["active-gwalior"],
    "Filtering preserves original active City IDs used by saved routing snapshots.");
  assert.deepEqual(activeDestinationRoutingCities(
    [{ id: "current", name: "Rewa" }, { id: "former", name: "dfghj" }],
    [{ id: "live", name: "Rewa" }, { id: "old", name: "dfghj", retired_at: "2026-12-07T00:00:00Z" }],
  ).map((city) => city.name), ["Rewa"],
    "Retired destinations cannot return to routing selectors through stale cloud city caches.");
  assert.deepEqual(activeDestinationRoutingCities([{ id: "old", name: "hii" }], []), [],
    "An unavailable active Destination Master must not silently show the legacy city list.");
  const costingLink = await vite.ssrLoadModule("/src/lib/itinerary-from-costing.ts");
  const costingUpload = await vite.ssrLoadModule("/src/lib/itinerary-costing-upload.ts");
  const costingPdf = await vite.ssrLoadModule("/src/lib/itinerary-costing-pdf.ts");
  const store = await vite.ssrLoadModule("/src/lib/itineraries-store.ts");
  const importer = await vite.ssrLoadModule("/src/lib/itinerary-import.ts");
  const { emptyDraft } = await vite.ssrLoadModule("/src/lib/wizard/types.ts");
  const programsStore = await vite.ssrLoadModule("/src/lib/wizard/agents-store.ts");
  const routingSave = await vite.ssrLoadModule("/src/lib/wizard/customized-routing-save.ts");
  const routingIdentity = await vite.ssrLoadModule("/src/lib/programme-routing-identity.ts");
  const brochureProgram = await vite.ssrLoadModule("/src/lib/wizard/brochure-program.ts");
  const brochureValidation = await vite.ssrLoadModule("/src/lib/wizard/brochure-validation.ts");
  const draftsStore = await vite.ssrLoadModule("/src/lib/drafts-store.ts");
  const programme = {
    id: "CANONICAL-EXBHP03", code: "EXBHP03", name: "Wilderness Getaway from Bhopal",
    nights: 4, days: 5, duration_label: "4 Nights / 5 Days", routing_summary: "Bhopal → Bhimbetka → Bhopal",
    departure_city: "Bhopal", cities: ["Bhopal", "Bhimbetka", "Sanchi", "Madai", "Pachmarhi"], categories: [],
    routing: Array.from({ length: 5 }, (_, index) => ({
      day: index + 1, from_city: index ? "Bhopal" : "Bhopal", destination_city: ["Bhimbetka", "Sanchi", "Madai", "Pachmarhi", "Bhopal"][index],
      overnight_city: index < 4 ? ["Bhopal", "Bhopal", "Madai", "Pachmarhi"][index] : null,
      program_text: `Programme day ${index + 1}`,
    })),
    source: "Excel Import", status: "Active",
    inclusions: ["Road transfers"], exclusions: ["Airfare"],
  };
  const draft = store.newItinerary(undefined, "Test User");
  const hydrated = store.hydrateItineraryFromProgramme(draft, programme);
  assert.equal(hydrated.programmeId, "CANONICAL-EXBHP03", "Canonical Programme ID is stored; no title-derived ID is generated.");
  assert.equal(hydrated.days.length, 5, "A 4-night / 5-day Programme has five day rows.");
  assert.equal(hydrated.startCity, "Bhopal");
  assert.equal(hydrated.nights, 4);
  assert.equal(hydrated.days[2].overnightCity, "Madai");
  assert.deepEqual(hydrated.inclusions, ["Road transfers"], "Available Programme inclusions are prefilled as a default.");
  assert.deepEqual(hydrated.exclusions, ["Airfare"], "Available Programme exclusions are prefilled as a default.");
  const completedCosting = {
    id: "saved-costing-1", status: "Generated", costing_complete: true,
    version: 1, quote_number: "QT-TEST-1", saved_at: "2026-12-07T00:00:00Z",
    tour_title: "Wilderness Getaway from Bhopal", total_nights: 4,
    itinerary: [{ day_number: 1, hotel_name: "Test Lodge", hotel_category: "Deluxe", meal_plan: "CP" }],
    inclusions: { accommodation_nights: 4, breakfast_count: 4, lunch_count: 0, dinner_count: 0, travels_included: false, guide_included: false },
    addons: { travels: [], guide: [], entrances: [], activities: [], miscellaneous: [] },
    draft_snapshot: {
      query_type: "B2B", program_id: "CANONICAL-EXBHP03", program_code: "EXBHP03",
      program_name: "Wilderness Getaway from Bhopal", nights: 4,
      tour_start_city: "Bhopal", tour_end_city: "Bhopal",
      inclusions: ["Park visit"], exclusions: ["Personal expenses"],
      hotel_options: [{ key: "A", inclusions: ["Breakfast"], exclusions: [] }], recommended_option: "A",
      routing: Array.from({ length: 5 }, (_, index) => ({
        day: index + 1, city_id: index < 4 ? "bhopal-id" : "",
        from_city: "Bhopal", to_city: ["Bhimbetka", "Sanchi", "Madai", "Pachmarhi", "Bhopal"][index],
        program: "Day " + (index + 1) + " description", overnight: index < 4,
      })),
    },
  };
  const fullExport = {
    kind: costingUpload.ITINERARY_COSTING_UPLOAD_KIND,
    schemaVersion: 1,
    quote: completedCosting,
  };
  const jsonBytes = new TextEncoder().encode(JSON.stringify(fullExport));
  const importedJson = costingUpload.parseCompletedCostingUpload(jsonBytes.buffer, "CRM_Completed_Costing.json", []);
  assert.equal(importedJson.quote.id, completedCosting.id, "Full costing export uploads without saved browser cache.");
  assert.equal(importedJson.source, "Full costing JSON");

  const embeddedData = JSON.stringify(fullExport);
  const chunkSize = 16000;
  const chunks = Array.from({ length: Math.ceil(embeddedData.length / chunkSize) },
    (_, index) => embeddedData.slice(index * chunkSize, (index + 1) * chunkSize));
  const embeddedCostingWorkbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(embeddedCostingWorkbook, XLSX.utils.aoa_to_sheet([
    ["Quote No: QT-TEST-1"], ["Tour: Wilderness Getaway from Bhopal"],
    ["Duration: 4 Nights / 5 Days"],
  ]), "Cost Sheet");
  XLSX.utils.book_append_sheet(embeddedCostingWorkbook, XLSX.utils.aoa_to_sheet([
    ["CRM Completed Costing", costingUpload.ITINERARY_COSTING_UPLOAD_KIND],
    ["Schema Version", 1], ["Quote ID", completedCosting.id], ["Chunk", "JSON Data"],
    ...chunks.map((chunk, index) => [index + 1, chunk]),
  ]), "Itinerary Builder Data");
  const embeddedCostingWorkbookBytes = XLSX.write(embeddedCostingWorkbook, { type: "array", bookType: "xlsx" });
  const importedExcel = costingUpload.parseCompletedCostingUpload(embeddedCostingWorkbookBytes, "Quote.xlsx", []);
  assert.equal(importedExcel.quote.id, completedCosting.id, "CRM Excel embedded source imports without browser cache.");
  assert.equal(importedExcel.source, "Embedded CRM costing Excel");

  const oldWorkbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(oldWorkbook, XLSX.utils.aoa_to_sheet([
    ["Quote No: QT-TEST-1"], ["Tour: Wilderness Getaway from Bhopal"],
    ["Duration: 4 Nights / 5 Days"],
  ]), "Cost Sheet");
  const oldExcelBytes = XLSX.write(oldWorkbook, { type: "array", bookType: "xlsx" });
  assert.equal(costingUpload.parseCompletedCostingUpload(oldExcelBytes, "old.xlsx", [completedCosting]).quote.id,
    completedCosting.id, "Old CRM Excel resolves only to exact stored costing.");
  assert.throws(() => costingUpload.parseCompletedCostingUpload(oldExcelBytes, "old.xlsx", []),
    /matching completed costing is not available/i, "Old Excel cannot invent missing narrative if source snapshot absent.");
  assert.throws(() => costingUpload.parseCompletedCostingUpload(oldExcelBytes, "old.xlsx", [completedCosting, { ...completedCosting, id: "duplicate" }]),
    /More than one completed costing/i, "Ambiguous saved quotes cannot be silently linked.");
  const preparedCosting = costingLink.itineraryFromCompletedCosting(
    { ...store.newItinerary(), overview: "Written by editor", banner: { assetKey: "banner-key", name: "banner.webp", type: "image/webp", size: 3 } },
    completedCosting,
    [{ id: "bhopal-id", name: "Bhopal" }],
  );
  assert.equal(costingLink.isCompletedItineraryCosting(completedCosting), true);
  assert.equal(preparedCosting.costingQuoteId, "saved-costing-1");
  assert.equal(preparedCosting.days.length, 5);
  assert.equal(preparedCosting.days[0].description, "Day 1 description");
  assert.match(preparedCosting.days[0].hotelNotes, /Test Lodge/);
  assert.ok(preparedCosting.inclusions.includes("Park visit"));
  assert.ok(preparedCosting.exclusions.includes("Personal expenses"));
  assert.equal(preparedCosting.overview, "Written by editor");
  assert.equal(preparedCosting.banner.assetKey, "banner-key");
  assert.equal(preparedCosting.brochureVersionId, undefined, "B2B costings do not impersonate brochure pricing versions.");
  assert.equal(costingLink.isPortalBrochureCostingLink(preparedCosting, completedCosting, undefined), false,
    "B2B/B2C costing cannot be published to the Portal.");
  const fakeVersion = { id: "brochure-version-1", source_quote_id: completedCosting.id, programme_id: "CANONICAL-EXBHP03", route_fingerprint: "route-v1-sample" };
  assert.equal(costingLink.isPortalBrochureCostingLink(
    { ...preparedCosting, brochureVersionId: fakeVersion.id, programmeId: fakeVersion.programme_id, routingFingerprint: fakeVersion.route_fingerprint },
    completedCosting, fakeVersion,
  ), false, "Adding a brochure version identifier cannot turn B2B/B2C costing into a publishable brochure.");
  const realBrochureQuote = { ...completedCosting, draft_snapshot: { ...completedCosting.draft_snapshot, query_type: "Brochure" },
    brochure_source: { programme_id: "CANONICAL-EXBHP03" } };
  assert.equal(costingLink.isPortalBrochureCostingLink(
    { ...preparedCosting, brochureVersionId: fakeVersion.id, programmeId: fakeVersion.programme_id, routingFingerprint: fakeVersion.route_fingerprint },
    realBrochureQuote, fakeVersion,
  ), true, "Only a matched finalized Brochure costing is portal-eligible.");

  assert.equal(preparedCosting.programmeId, "", "Unmatched route must not inherit an unverified canonical Programme.");
  assert.equal(costingLink.isCompletedItineraryCosting({ ...completedCosting, costing_complete: false }), false);
  assert.equal(costingLink.isCompletedItineraryCosting({ ...completedCosting, status: "Void" }), false);
  const relinked = costingLink.itineraryFromCompletedCosting(
    { ...preparedCosting, overview: "Keep this overview", fieldSources: { ...preparedCosting.fieldSources, inclusions: "Manual" }, inclusions: ["Custom inclusion"] },
    completedCosting,
    [{ id: "bhopal-id", name: "Bhopal" }],
  );
  assert.deepEqual(relinked.inclusions, ["Custom inclusion"], "Manual edits are not overwritten when relinking a costing.");
  assert.equal(relinked.overview, "Keep this overview");
  const pdfFragments = [
    { page: 1, x: 29, y: 47, text: "Final Quotation Review" },
    { page: 1, x: 33, y: 110, text: "1. Trip Information" },
    { page: 1, x: 163, y: 147, text: "QRY-TEST-PDF" },
    { page: 1, x: 295, y: 147, text: "Indore" },
    { page: 1, x: 560, y: 147, text: "4 Nights / 5 Days" },
    { page: 1, x: 692, y: 147, text: "1–40 Pax · FIT" },
    { page: 1, x: 31, y: 167, text: "Routing: Ujjain → Omkareshwar → Mandu → Indore · Tour type: FIT" },
    { page: 1, x: 796, y: 47, text: "Draft" },
    { page: 1, x: 260, y: 82, text: "Brochure Rates" },
    ...["2026-12-01", "2026-12-02", "2026-12-03", "2026-12-04", "2026-12-05"].map((date,i)=>
      ({ page: 1, x: 50, y: 336 + i * 34, text: date })),
    ...["Ujjain", "Omkareshwar", "Mandu", "Indore"].flatMap((city,i)=>[
      {page:3,x:33,y:65+i*60,text:"Day "+(i+1)},
      {page:3,x:33,y:88+i*60,text:city},
      {page:3,x:260,y:74+i*60,text:"Brochure Rate Not Configured"},
    ]),
    ...["Indore → Ujjain", "Ujjain → Omkareshwar", "Omkareshwar → Mandu", "Mandu → Indore", "Indore"].flatMap((route,i)=>[
      { page: 4, x: 33, y: 72 + i * 35, text: "Day " + (i + 1) },
      { page: 4, x: 33, y: 93 + i * 35, text: route },
      { page: 4, x: 158, y: 82 + i * 35, text: i < 4 ? "CP" : "No Overnight Plan" },
    ]),
    { page: 4, x: 67, y: 427, text: "Inclusions" },
    { page: 4, x: 64, y: 478, text: "Accommodation for a total of 4 nights" },
    { page: 4, x: 455, y: 478, text: "Accommodation other than inclusions is excluded" },
    { page: 4, x: 455, y: 517, text: "Airfare and personal expenses" },
    { page: 5, x: 64, y: 25, text: "All included meals on fixed-menu basis." },
    { page: 5, x: 455, y: 25, text: "Airfare and train fare." },
    { page: 6, x: 64, y: 213, text: "Currency & Pricing: All rates are quoted in INR." },
    { page: 7, x: 74, y: 98, text: "Brochure published travel validity missing or invalid." },
  ];
  const landReader = await vite.ssrLoadModule("/src/lib/pdf-land-service-mapping.ts");
  const tourEnrichment = await vite.ssrLoadModule("/src/lib/pdf-tour-master-enrichment.ts");
  const src = (x,y,text) => ({page:1,x,y,text});
  const sampleLand = [
    ...[336,367.5,411,443.4,472.5].map((y,i)=>src(50,y,"2026-12-0"+(i+1))),
    ...[
      [328.7,"Indore →"],[341.2,"Ujjain"],[354.9,"Ujjain →"],[367.5,"Omkareshw"],[378.7,"ar"],
      [393.7,"Omkareshw"],[405,"ar →"],[416.2,"Maheshwar"],[427.5,"→ Mandu"],
      [443.4,"Mandu →"],[456,"Indore"],[472.5,"Indore"],
    ].map(([y,text])=>src(103,y,text)),
    ...[
      [336,"Ujjain"],[356.2,"Omkar"],[367.5,"eshwa"],[378.7,"r"],
      [396,"Mahes"],[407.2,"hwar"],[426,"Mandu"],[442.5,"Indore"],[457.5,"Mandu"],[472.5,"Indore"]
    ].map(([y,text])=>src(152,y,text)),
    ...[
      [336,"FDCT + Aarti"],[367.5,"FDCT + Aarti"],[402,"HDCT"],[426,"PM HDCT"],
      [442.5,"Night Sarafa"],[457.5,"AM HDCT"],[472.5,"AM HDCT"],
    ].map(([y,text])=>src(183,y,text)),
  ];
  const mappedLand = landReader.readLandServiceDays(sampleLand,5);
  assert.equal(mappedLand.length,5,"5 land-service day groups must survive wrapped route cities.");
  assert.deepEqual(mappedLand.map((day)=>day.services.length),[1,1,2,2,1],
    "Day 3 and 4 each keep their two city-specific tour titles.");
  assert.deepEqual(mappedLand[2].services.map((tour)=>tour.city+" — "+tour.title),
    ["Maheshwar — HDCT","Mandu — PM HDCT"]);
  assert.deepEqual(mappedLand[3].services.map((tour)=>tour.city+" — "+tour.title),
    ["Indore — Night Sarafa","Mandu — AM HDCT"]);
  assert.match(mappedLand[2].route,/Omkareshwar.*Maheshwar.*Mandu/,
    "Land-route order, not incorrect Meals routing, remains authoritative.");
  const enriched = tourEnrichment.enrichPdfItineraryFromTourMaster([
    {day:3,title:"Maheshwar — HDCT + Mandu — PM HDCT",route:mappedLand[2].route,
      cities:["Omkareshwar","Maheshwar","Mandu"],overnightCity:"Mandu",meals:"CP",
      description:"",sightseeing:"",activities:"",hotelNotes:"",
      tourSelections:mappedLand[2].services},
  ],[{id:"ma",name:"Maheshwar"},{id:"md",name:"Mandu"},{id:"old",name:"Old",retired_at:"today"}],
  [{id:"t1",city_id:"ma",title:"HDCT",description:"Verified Maheshwar Tour Master text"},
   {id:"t2",city_id:"md",title:"PM HDCT",description:"Verified Mandu Tour Master text",archived_at:"2026-12-01"}]);
  assert.equal(enriched.matched,1);
  assert.equal(enriched.unavailable.length,1);
  assert.match(enriched.days[0].description,/Verified Maheshwar Tour Master text/);
  assert.doesNotMatch(enriched.days[0].description,/Verified Mandu Tour Master text/,
    "Archived tour descriptions are never imported.");
  const pdfDraft = costingPdf.parseBrochureCostingPdfFragments(pdfFragments, "CRM-quotation.pdf");
  assert.equal(pdfDraft.data.days.length, 5, "PDF review auto-populates five day rows.");
  assert.equal(pdfDraft.data.nights, 4);
  assert.equal(pdfDraft.data.title, "Indore");
  assert.equal(pdfDraft.data.days[0].route, "Indore → Ujjain");
  assert.ok(pdfDraft.data.inclusions.some((text) => text.includes("Accommodation for a total of 4 nights")));
  assert.ok(pdfDraft.data.exclusions.some((text) => text.includes("Airfare")));
  assert.ok(pdfDraft.data.notes.some((text) => text.includes("Currency & Pricing")));
  assert.equal(pdfDraft.data.brochureVersionId, undefined, "PDF never supplies a pricing snapshot.");
  assert.equal(pdfDraft.data.programmeId, undefined, "PDF never impersonates a verified Programme ID.");
  assert.equal(pdfDraft.data.code, "", "Code missing from PDF must be manually entered.");
  assert.ok(pdfDraft.warnings.some((text) => text.includes("Draft")));
  assert.ok(pdfDraft.warnings.some((text) => text.includes("validity")));
  assert.throws(() => costingPdf.parseBrochureCostingPdfFragments([{page: 1, x: 1, y: 1, text: "Generic random PDF"}], "misc.pdf"), /not a recognized CRM costing/i);
  const loginPageSource = await fs.readFile(new URL("../src/routes/login.tsx", import.meta.url), "utf8");
  assert.match(loginPageSource, /if \(localPdfTest\) \{\s*navigate\(\{ to: LOCAL_ITINERARY_PDF_TEST_PATH, replace: true \}\);/,
    "Local login redirects to real Itinerary Builder only in explicit local PDF test mode.");
  assert.match(loginPageSource, /Real CRM sign-in requires Supabase environment configuration/,
    "Real login continues to require Cloud authentication.");
  const localTestGuard = await fs.readFile(new URL("../src/lib/local-itinerary-pdf-test.ts", import.meta.url), "utf8");
  const layoutSource = await fs.readFile(new URL("../src/routes/_authenticated/route.tsx", import.meta.url), "utf8");
  assert.match(localTestGuard, /import\.meta\.env\.DEV/, "Local test is not available in production builds.");
  assert.match(localTestGuard, /VITE_LOCAL_PDF_BUILDER/, "Local test requires explicit opt-in.");
  assert.match(localTestGuard, /VITE_SUPABASE_URL/, "Local test refuses cloud-configured CRM.");
  assert.match(localTestGuard, /localhost/, "Local test is limited to loopback hosts.");
  assert.match(layoutSource, /LOCAL_ITINERARY_PDF_TEST_PATH/, "Auth exemption applies only to the existing itinerary route.");
  assert.match(layoutSource, /if \(isLocalPdfTest\) return/, "Developer view is explicitly separated from authenticated layout.");
  const builderSource = await fs.readFile(new URL("../src/routes/_authenticated/brochures/itineraries.tsx", import.meta.url), "utf8");
  assert.match(builderSource, /if \(localPdfTest\) \{ setLoading\(false\); return; \}/, "Local mode does not load persisted CRM itineraries.");
  assert.match(builderSource, /if \(localPdfTest\) \{ toast\.error\("LOCAL PDF TEST: Saving is disabled\."\); return false; \}/, "Local preview cannot save itinerary drafts.");
  assert.match(builderSource, /if \(localPdfTest\) \{ toast\.error\("LOCAL PDF TEST: Portal publishing is disabled\."\); return; \}/, "Local preview cannot publish to Portal.");
  assert.match(builderSource, /setPdfImportSummary\(parsed\)/, "PDF results remain inside Itinerary Builder.");
  assert.match(builderSource, /Upload PDF & Auto-fill/, "Main Itinerary Builder exposes the direct PDF auto-fill button.");
  assert.match(builderSource, /setRecord\(populated\)/, "PDF import populates the actual Itinerary Builder editor state.");
  assert.match(builderSource, /setPdfImportSummary\(parsed\)/, "Review warnings appear inside the same Itinerary Builder screen.");
  assert.doesNotMatch(builderSource, /pdfPreview|applyPdfCostingPreview/, "PDF workflow does not require a separate import modal.");
  assert.match(builderSource, /routingFingerprint: undefined, pricingValidity: undefined, pricingCoverage: undefined/,
    "PDF import never impersonates authoritative Brochure prices or a saved Programme.");
  const brochurePdfSource = await fs.readFile(new URL("../src/lib/itinerary-costing-pdf.ts", import.meta.url), "utf8");
  assert.match(brochurePdfSource, /Optionals \/ Supplements|optionals = unique/, "Optional supplements can be imported.");
  assert.match(brochurePdfSource, /hotelSelectionByDay/, "Selected hotels are reviewed separately from approved hotel rates.");
  const manualContent = { ...hydrated, overview: "Keep this Overview", inclusions: ["Custom manual inclusion"], fieldSources: { ...hydrated.fieldSources, inclusions: "Manual" } };
  const anotherProgramme = { ...programme, id: "CANONICAL-SECOND", code: "SECOND", inclusions: ["New programme inclusion"] };
  const changedProgramme = store.hydrateItineraryFromProgramme(manualContent, anotherProgramme);
  assert.equal(changedProgramme.overview, "Keep this Overview", "Programme replacement preserves the manual Overview.");
  assert.deepEqual(changedProgramme.inclusions, ["Custom manual inclusion"], "Programme replacement preserves user-edited inclusion content.");
  assert.equal(changedProgramme.fieldSources.inclusions, "Manual", "Manually populated inclusion content retains its manual source marker.");
  hydrated.days[0].description = "Long manual itinerary content\n\nSecond paragraph.";
  assert.equal(programme.routing[0].program_text, "Programme day 1", "Editing itinerary copy never mutates Programme Master.");

  const assetKey = `${hydrated.id}:banner:one`;
  hydrated.banner = { assetKey, name: "banner.webp", type: "image/webp", size: 12 };
  hydrated.title = "Wilderness Getaway from Bhopal";
  hydrated.code = "EXBHP03";
  hydrated.overview = "A manual package overview.";
  await store.saveItinerary(hydrated);
  await store.saveItineraryBanner(assetKey, new Blob(["banner-bytes"], { type: "image/webp" }));
  const restored = (await store.listItineraries())[0];
  assert.equal(restored.days[0].description, "Long manual itinerary content\n\nSecond paragraph.", "Draft persistence retains complete multiline descriptions.");
  assert.equal(restored.overview, "A manual package overview.", "Draft persistence retains the separate manual Overview.");
  assert.equal(restored.banner.assetKey, assetKey, "Only the banner asset reference is kept in the itinerary record.");
  assert.equal((await store.getItineraryBanner(assetKey)).type, "image/webp", "Banner binary is stored separately from record content.");
  const valid = store.itineraryValidation(restored, [programme]);
  assert.deepEqual(valid, [], "Publish validation passes only when required fields and canonical Programme are present.");
  assert.equal(store.bannerFileValidation({ type: "image/webp", size: 1024 }), undefined);
  assert.match(store.bannerFileValidation({ type: "image/gif", size: 1024 }), /JPG, PNG or WebP/);
  assert.match(store.bannerFileValidation({ type: "image/png", size: 5 * 1024 * 1024 + 1 }), /5 MB/);
  const portalPayload = store.toPortalPackagePayload(restored);
  assert.equal(portalPayload.itineraryId, restored.id);
  assert.equal(portalPayload.programmeId, programme.id === restored.programmeId ? programme.id : null);
  assert.equal(portalPayload.days[0].description, restored.days[0].description);
  assert.ok(store.itineraryValidation({ ...restored, programmeId: "not-a-real-id" }, [programme]).some((message) => message.includes("canonical Programme")));
  assert.ok(store.itineraryValidation({ ...restored, overview: "", banner: undefined }, [programme]).length >= 2);
  await store.removeItineraryBanner(assetKey);
  assert.equal(await store.getItineraryBanner(assetKey), undefined, "Replacing/removing the primary banner deletes only its own asset key.");

  const workbook = XLSX.utils.book_new();
  const addSheet = (name, rows) => XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet(rows), name);
  addSheet("Main Info", [["Title", "Workbook Wilderness"], ["Code", "EXBHP03"], ["Duration", "4 Nights / 5 Days"], ["Start City", "Bhopal"], ["End City", "Bhopal"], ["Overview", "Workbook overview"]]);
  addSheet("Included", [["Item"], ["Accommodation and transfers"]]);
  addSheet("Excluded", [["Item"], ["Airfare"]]);
  addSheet("Highlights", [["Highlight"], ["Bhimbetka rock shelters"]]);
  addSheet("Itineraries", [["Day", "Title", "Route / City", "Meals", "Description"], [1, "Arrival", "Bhopal → Bhimbetka", "Dinner", "First paragraph\n\nSecond paragraph"], [2, "Sanchi", "Bhopal → Sanchi", "Breakfast", "Visit the Stupa"]]);
  addSheet("Pricing", [["Category", "Price"], ["Source only", 12345]]);
  addSheet("Hotel Supplements", [["Hotel", "Supplement"], ["Example Hotel", 500]]);
  addSheet("Facts", [["Fact"], ["Nearest airport: Bhopal"]]);
  addSheet("Please Note", [["Note"], ["Carry valid identification"]]);
  const buffer = XLSX.write(workbook, { type: "array", bookType: "xlsx" });
  const preview = importer.parseItineraryWorkbook(buffer, "EXBHP03.xlsx");
  assert.equal(preview.sheets.length, 9);
  assert.ok(preview.sheets.every((sheet) => sheet.status === "mapped"));
  assert.equal(preview.data.days.length, 2);
  assert.equal(preview.data.title, "Workbook Wilderness", "Two-column Main Info sheets are read as key/value pairs.");
  assert.equal(preview.data.days[0].description, "First paragraph\n\nSecond paragraph", "Long multiline workbook copy remains intact.");
  assert.deepEqual(preview.data.inclusions, ["Accommodation and transfers"]);
  assert.deepEqual(preview.data.exclusions, ["Airfare"]);
  assert.deepEqual(preview.data.highlights, ["Bhimbetka rock shelters"]);
  assert.equal(preview.sourcePricing.length, 1);
  assert.equal(preview.sourceHotelSupplements.length, 1);
  assert.equal(preview.data.fieldSources.nights, "Excel", "Imported duration is marked for preservation during Programme linking.");
  assert.equal(preview.data.fieldSources.startCity, "Excel", "Imported city fields are marked for preservation during Programme linking.");
  assert.equal(store.findImportDuplicate([hydrated], preview.data.importIdentity, preview.data.code), hydrated, "Reliable import identity/code detects duplicates without overwriting.");
  assert.equal(store.searchProgrammes([programme], "Bhopal" )[0].id, programme.id, "Programme search includes city and route fields.");
  assert.equal(store.explicitlySavedRoutingItineraries([hydrated]).length, 0, "Ordinary itinerary content is not listed as an explicit routing-master record.");
  assert.equal(
    store.explicitlySavedRoutingItineraries([{ ...hydrated, status: "Routing Saved" }]).length,
    0,
    "A legacy status label alone never makes a historical Programme selectable.",
  );

  const unpricedDraft = {
    ...store.newItinerary(undefined, "Test User"),
    ...preview.data,
    title: "Unpriced editable itinerary",
    code: "UNPRICED-1",
    programmeId: programme.id,
    programmeName: programme.name,
    programmeCode: programme.code,
    costingQuoteId: undefined,
    brochureVersionId: undefined,
  };
  await store.saveItinerary(unpricedDraft);
  const savedRecords = await store.listItineraries();
  assert.ok(savedRecords.some((item) => item.id === hydrated.id), "Existing itinerary IDs remain saved.");
  assert.ok(savedRecords.some((item) => item.id === unpricedDraft.id), "An itinerary draft persists without completed pricing.");
  assert.equal(savedRecords.find((item) => item.id === unpricedDraft.id).costingQuoteId, undefined);

  const routeCities = [
    { id: "route-agra", name: "Agra" },
    { id: "route-fatehpur", name: "Fatehpur Sikri" },
    { id: "route-mathura", name: "Mathura" },
  ];
  const routingRow = (day, from, to, overnight, extra = {}) => ({
    day,
    ...(day === 0 ? { is_day_zero: true } : {}),
    date: "",
    city_id: overnight ? routeCities.find((city) => city.name === overnight).id : "",
    to_city_id: routeCities.find((city) => city.name === to).id,
    to_city_ids: [routeCities.find((city) => city.name === to).id],
    from_city: from,
    to_city: to,
    program: `Day ${day} route`,
    program_mode: "text",
    overnight: Boolean(overnight),
    travel_by: "Road",
    ...extra,
  });
  const customDraft = {
    ...emptyDraft(),
    query_type: "B2B",
    program_mode: "new",
    program_id: undefined,
    program_name: "Customized Agra Tour",
    program_code: "AGRA004",
    new_program_name: "Customized Agra Tour",
    new_program_code: "AGRA004",
    save_program_as_new: true,
    nights: 3,
    categories: ["Heritage"],
    tour_start_city: "Agra",
    tour_end_city: "Agra",
    departure_city: "Agra",
    routing: [
      routingRow(0, "Agra", "Agra", undefined, { overnight: false, program: "Pre-tour arrival" }),
      routingRow(1, "Agra", "Fatehpur Sikri", "Agra", {
        to_city_ids: ["route-fatehpur"],
        tours_selected_by_city: { "route-fatehpur": ["Panch Mahal"] },
      }),
      routingRow(2, "Fatehpur Sikri", "Mathura", "Mathura"),
      routingRow(3, "Mathura", "Agra", "Agra"),
      routingRow(4, "Agra", "Agra", undefined, { overnight: false }),
    ],
  };
  const beforePrograms = programsStore.getPrograms();
  const beforeItineraries = await store.listItineraries();
  assert.deepEqual(routingSave.customizedRoutingSaveErrors(customDraft, routeCities, beforePrograms), []);
  assert.equal(programsStore.getPrograms().length, beforePrograms.length, "Validating/continuing with a customized route does not write Programme Master.");
  assert.equal((await store.listItineraries()).length, beforeItineraries.length, "Validating/continuing does not create an Itinerary Master record.");

  const originalSetItem = globalThis.localStorage.setItem;
  globalThis.localStorage.setItem = (key, value) => {
    if (key === "mp_tourism_programs") throw new DOMException("quota", "QuotaExceededError");
    return originalSetItem(key, value);
  };
  let savedRouting;
  try {
    savedRouting = await routingSave.saveCustomizedRoutingToItineraryMaster(
      customDraft,
      routeCities,
      "Test User",
      "QUOTE-DRAFT-AGRA-1",
    );
  } finally {
    globalThis.localStorage.setItem = originalSetItem;
  }
  assert.equal(savedRouting.program.id, "AGRA004", "Routing save succeeds even when legacy Programme localStorage is quota-blocked.");
  assert.equal(savedRouting.program.ending_city, "Agra");
  assert.equal(savedRouting.program.nights, 3);
  assert.equal(savedRouting.program.days, 4);
  assert.equal(savedRouting.itinerary.sourceQuotationId, "QUOTE-DRAFT-AGRA-1");
  assert.equal(savedRouting.itinerary.routingSnapshot.programmeId, savedRouting.program.id);
  assert.equal(savedRouting.itinerary.status, "Routing Saved");
  assert.equal(savedRouting.itinerary.days[0].day, 0, "Day 0 is retained without changing the duration count.");
  assert.ok(savedRouting.itinerary.days[1].route.includes("Fatehpur Sikri"), "Intermediate routing destinations are retained.");
  assert.equal(savedRouting.itinerary.days[1].travelMode, "Road");
  assert.ok(savedRouting.itinerary.days[1].tourTitles.includes("Panch Mahal"), "Selected Tour Titles are retained.");
  assert.equal(programsStore.getPrograms().length, beforePrograms.length, "Explicit routing save does not rewrite the legacy localStorage Programme collection.");
  assert.equal((await store.listItineraries()).length, beforeItineraries.length + 1);
  assert.equal(store.explicitlySavedRoutingItineraries([...beforeItineraries, savedRouting.itinerary]).length, 1, "Only the explicit routing save appears in the Master record set.");
  assert.deepEqual(
    (await store.listExplicitlySavedRoutingItineraries()).map((item) => item.programmeId),
    [savedRouting.program.id],
    "The active reusable-routing registry contains only the verified explicit-save Programme ID.",
  );
  await store.saveItinerary({
    ...savedRouting.itinerary,
    programmeId: "UNRELATED-EDIT",
    sourceQuotationId: "UNRELATED-QUOTE",
    routingSnapshot: { ...savedRouting.itinerary.routingSnapshot, programmeId: "UNRELATED-EDIT" },
    route: "Edited content route text",
    overview: "Builder content saved separately.",
  });
  const contentEditReadback = (await store.listItineraries()).find((item) => item.id === savedRouting.itinerary.id);
  assert.equal(contentEditReadback.programmeId, savedRouting.program.id, "Builder saves cannot replace the master Programme link.");
  assert.equal(contentEditReadback.sourceQuotationId, "QUOTE-DRAFT-AGRA-1", "Builder saves cannot replace the source quotation link.");
  assert.equal(contentEditReadback.routingSnapshot.programmeId, savedRouting.program.id, "Builder saves preserve the master routing snapshot.");
  assert.equal(contentEditReadback.overview, "Builder content saved separately.");
  draftsStore.upsertDraft(savedRouting.draft, "QUOTE-DRAFT-AGRA-1", "Customized Agra Tour");
  const resumedSavedDraft = draftsStore.getDraft("QUOTE-DRAFT-AGRA-1").wizard_state;
  assert.equal(resumedSavedDraft.program_id, savedRouting.program.id, "The quotation draft keeps the canonical Programme ID on resume.");
  assert.equal(resumedSavedDraft.customized_routing_itinerary_id, savedRouting.itinerary.id, "The saved Itinerary ID remains linked on resume.");

  const resumedDraft = resumedSavedDraft;
  const repeatedSave = await routingSave.saveCustomizedRoutingToItineraryMaster(
    resumedDraft,
    routeCities,
    "Test User",
    "QUOTE-DRAFT-AGRA-1",
  );
  assert.equal(repeatedSave.program.id, savedRouting.program.id, "Retry/refresh keeps the canonical Programme ID stable.");
  assert.equal(repeatedSave.itinerary.id, savedRouting.itinerary.id, "Retry/refresh reuses the linked Itinerary ID.");
  assert.equal(repeatedSave.programCreated, false);
  assert.equal(repeatedSave.itineraryCreated, false);
  assert.equal(programsStore.getPrograms().length, beforePrograms.length, "Repeated explicit saves do not rewrite the legacy Programme cache.");
  assert.equal((await store.listItineraries()).length, beforeItineraries.length + 1, "Repeated explicit saves do not duplicate Itineraries.");

  const staleLegacyProgramme = { ...savedRouting.program, routing: [], status: "Archived" };
  assert.deepEqual(
    routingSave.customizedRoutingSaveErrors(customDraft, routeCities, [staleLegacyProgramme]),
    [],
    "An archived/stale legacy Programme cache row does not block a new routing form before durable state is checked.",
  );
  const metadataOnlyRetry = await routingSave.saveCustomizedRoutingToItineraryMaster(
    { ...customDraft, categories: ["Changed presentation category"], travel_modes: ["Road"] },
    routeCities,
    "Test User",
    "QUOTE-DRAFT-AGRA-1",
  );
  assert.equal(metadataOnlyRetry.itinerary.id, savedRouting.itinerary.id, "The same Programme code and route associates idempotently despite irrelevant metadata changes.");
  await assert.rejects(
    () => routingSave.saveCustomizedRoutingToItineraryMaster(
      { ...customDraft, routing: [...customDraft.routing.slice(0, 2), { ...customDraft.routing[2], to_city: "Agra", to_city_id: "route-agra", to_city_ids: ["route-agra"] }, ...customDraft.routing.slice(3)] },
      routeCities,
      "Test User",
      "QUOTE-DRAFT-AGRA-2",
    ),
    /Active Programme conflict.*different saved route/i,
    "An active canonical Programme code cannot be repurposed for a different route.",
  );
  assert.equal((await store.listItineraries()).length, beforeItineraries.length + 1, "A rejected active conflict does not create another Itinerary Master record.");

  const existingSelection = { ...customDraft, program_mode: "existing", save_program_as_new: false };
  await assert.rejects(
    () => routingSave.saveCustomizedRoutingToItineraryMaster(existingSelection, routeCities, "Test User", "QUOTE-EXISTING"),
    /Enable saving|Select New Routing/i,
    "Selecting an existing Programme without explicit save never creates another Programme or Itinerary.",
  );
  assert.equal(programsStore.getPrograms().length, beforePrograms.length);
  assert.equal((await store.listItineraries()).length, beforeItineraries.length + 1);

  const loadedBrochureRoute = brochureProgram.routingFromProgramme(
    savedRouting.program,
    "",
    (name) => routeCities.find((city) => city.name === name)?.id || "",
  );
  assert.equal(loadedBrochureRoute[0].day, 0);
  assert.equal(loadedBrochureRoute[1].to_city_ids.length, 1);
  assert.equal(
    routingIdentity.draftRoutingFingerprint({ ...customDraft, routing: loadedBrochureRoute }, routeCities),
    routingIdentity.programmeRoutingFingerprint(savedRouting.program),
    "A future Brochure route hydrates to the same canonical routing identity for price-snapshot linking.",
  );

  // Regression: a routing saved in Itinerary Master must be the exact record
  // surfaced by Brochure Step 2, without reading the legacy Programme cache.
  const ujjainProgramme = {
    id: "EMP-002",
    code: "EMP-002",
    name: "UjjainSpecial",
    nights: 2,
    days: 3,
    duration_label: "2 Nights / 3 Days",
    routing_summary: "Indore → Ujjain → Omkareshwar → Indore",
    departure_city: "Indore",
    ending_city: "Indore",
    cities: ["Indore", "Ujjain", "Omkareshwar"],
    categories: [],
    routing: [
      { day: 1, from_city: "Indore", destination_city: "Ujjain", overnight_city: "Ujjain", to_cities: ["Ujjain"], travel_mode: "Road", tour_titles: ["Mahakaleshwar"], program_text: "Indore to Ujjain" },
      { day: 2, from_city: "Ujjain", destination_city: "Omkareshwar", overnight_city: "Omkareshwar", to_cities: ["Omkareshwar"], travel_mode: "Road", tour_titles: ["Omkareshwar Temple"], program_text: "Ujjain to Omkareshwar" },
      { day: 3, from_city: "Omkareshwar", destination_city: "Indore", overnight_city: null, to_cities: ["Indore"], travel_mode: "Road", tour_titles: ["Return"], program_text: "Omkareshwar to Indore" },
    ],
    source: "Quotation Builder",
    status: "Active",
    inclusions: [],
    exclusions: [],
  };
  const ujjainItinerary = {
    ...store.newItinerary(undefined, "EMP-002"),
    id: "routing-emp-002",
    title: "UjjainSpecial",
    code: "EMP-002",
    programmeId: "EMP-002",
    programmeName: "UjjainSpecial",
    programmeCode: "EMP-002",
    sourceQuotationId: "QUOTE-EMP-002",
    status: "Routing Saved",
    nights: 2,
    daysCount: 3,
    startCity: "Indore",
    endCity: "Indore",
    route: ujjainProgramme.routing_summary,
    routingSnapshot: {
      programmeId: "EMP-002",
      programmeName: "UjjainSpecial",
      programmeCode: "EMP-002",
      startCity: "Indore",
      endCity: "Indore",
      nights: 2,
      daysCount: 3,
      routingSummary: ujjainProgramme.routing_summary,
      routingFingerprint: "emp-002-indore-ujjain-omkareshwar-indore",
      routing: ujjainProgramme.routing,
      sourceQuotationId: "QUOTE-EMP-002",
      savedAt: new Date().toISOString(),
    },
  };
  await store.saveItinerary(ujjainItinerary);
  const brochureOptions = await store.listExplicitlySavedRoutingProgrammes();
  const ujjainOption = brochureOptions.find((item) => item.id === "EMP-002");
  assert.ok(ujjainOption, "A saved EMP-002 routing is visible to the Brochure Step 2 registry.");
  assert.equal(ujjainOption.code, "EMP-002");
  assert.equal(ujjainOption.name, "UjjainSpecial");
  assert.equal(`${ujjainOption.nights}N/${ujjainOption.days}D`, "2N/3D");
  assert.equal(ujjainOption.routing_summary, "Indore → Ujjain → Omkareshwar → Indore");
  const brochureSelection = brochureProgram.prepareBrochureProgrammeSelection(
    { ...emptyDraft(), query_type: "Brochure", tour_type: "Brochure", has_dates: false, pax_min: 1, pax_max: 40 },
    ujjainOption,
    (name) => ({ Indore: "city-indore", Ujjain: "city-ujjain", Omkareshwar: "city-omkareshwar" })[name] || "",
    true,
  );
  assert.equal(brochureSelection.status, "changed");
  const selectedBrochureDraft = brochureSelection.nextDraft;
  assert.equal(selectedBrochureDraft.program_id, ujjainItinerary.programmeId, "Itinerary Master and Brochure use the same canonical Programme ID.");
  assert.equal(selectedBrochureDraft.program_code, "EMP-002");
  assert.equal(selectedBrochureDraft.program_name, "UjjainSpecial");
  assert.equal(selectedBrochureDraft.nights, 2);
  assert.equal(selectedBrochureDraft.programme_days, 3);
  assert.equal(selectedBrochureDraft.tour_start_city, "Indore");
  assert.equal(selectedBrochureDraft.tour_end_city, "Indore");
  assert.equal(selectedBrochureDraft.routing.length, 3);
  assert.equal(selectedBrochureDraft.routing[0].to_city, "Ujjain");
  assert.equal(selectedBrochureDraft.routing[1].city_id, "city-omkareshwar");
  assert.equal(selectedBrochureDraft.routing[1].tour_title, "Omkareshwar Temple");
  draftsStore.upsertDraft(selectedBrochureDraft, "BROCHURE-EMP-002", "UjjainSpecial");
  const resumedBrochureDraft = draftsStore.getDraft("BROCHURE-EMP-002").wizard_state;
  assert.equal(resumedBrochureDraft.program_id, "EMP-002", "A saved Brochure draft retains its canonical Programme identity.");
  assert.deepEqual(resumedBrochureDraft.routing, selectedBrochureDraft.routing, "A saved Brochure draft retains the hydrated routing and tour selections on resume.");
  assert.equal(selectedBrochureDraft.has_dates, false, "The saved routing does not fabricate a specific departure date.");
  assert.equal(selectedBrochureDraft.brochure_validity_from, "");
  assert.equal(selectedBrochureDraft.brochure_validity_till, "");
  assert.equal(
    brochureValidation.brochureSellingValidityError(selectedBrochureDraft),
    "Brochure selling validity: enter both Valid From and Valid Till before saving the final pricing snapshot.",
    "Blank selling validity blocks final publication but is retained on the editable draft.",
  );
  assert.equal(
    brochureValidation.brochureSellingValidityError({ ...selectedBrochureDraft, query_type: "B2B" }),
    undefined,
    "The Brochure final-publication gate does not change B2B/B2C validation.",
  );

  const manualRoutingDraft = {
    ...customDraft,
    program_name: "Manual Agra Circuit",
    new_program_name: "Manual Agra Circuit",
    program_code: "MANUAL-AGRA-901",
    new_program_code: "MANUAL-AGRA-901",
  };
  const retainedProgramme = programsStore.getPrograms().find((item) => item.code === "EMPRT05");
  assert.ok(retainedProgramme, "The imported Programme remains in its local cache.");
  const reusedDraft = { ...manualRoutingDraft, program_name: retainedProgramme.name, new_program_name: retainedProgramme.name, program_code: retainedProgramme.code, new_program_code: retainedProgramme.code };
  const unchangedMaster = structuredClone(retainedProgramme);
  assert.equal(routingSave.resolveProgrammeForNewRouting(reusedDraft, [retainedProgramme], []), undefined, "stale local Programme rows do not claim a code absent from the cloud routing registry");
  const activeCloudRow = { programme_id: retainedProgramme.id, programme_code: retainedProgramme.code, programme_name: retainedProgramme.name, active: true };
  const inactiveCloudRow = { ...activeCloudRow, active: false };
  assert.throws(() => routingSave.resolveProgrammeForNewRouting(reusedDraft, [], [activeCloudRow]), /already occupied by active routing/i);
  assert.throws(() => routingSave.resolveProgrammeForNewRouting(reusedDraft, [], [inactiveCloudRow]), /already occupied by inactive routing/i);
  const freshProgramme = routingSave.newProgrammeRoutingIdentity(reusedDraft);
  assert.ok(freshProgramme.id && freshProgramme.id !== freshProgramme.code, "new routes get a fresh stable ID independent of Programme Code");
  assert.throws(() => routingSave.resolveProgrammeForNewRouting({ ...reusedDraft, new_program_name: "Different owner" }, [], [activeCloudRow]), /already occupied by active routing/i);
  const reusedManual = await routingSave.saveManualRoutingToItineraryMaster(reusedDraft, routeCities, "Test", undefined, retainedProgramme);
  assert.equal(reusedManual.program.id, retainedProgramme.id);
  assert.equal(reusedManual.itinerary.routingSnapshot.routing[1].program_text, "Day 1 route");
  assert.deepEqual(programsStore.getPrograms().find((item) => item.code === retainedProgramme.code), unchangedMaster);
  const quoteOwner = { ...retainedProgramme, id: "TEST-REUSE-QUOTE", code: "TEST-REUSE-QUOTE", name: "Reusable quote programme" };
  programsStore.addProgram(quoteOwner);
  const quoteReuseDraft = { ...manualRoutingDraft, program_name: quoteOwner.name, new_program_name: quoteOwner.name, program_code: quoteOwner.code, new_program_code: quoteOwner.code };
  const reusedQuote = await routingSave.saveCustomizedRoutingToItineraryMaster(quoteReuseDraft, routeCities, "Test", "QUOTE-REUSE-TEST", quoteOwner);
  assert.equal(reusedQuote.itinerary.programmeId, quoteOwner.id);
  assert.equal(reusedQuote.programCreated, true, "the first explicit routing creates an Itinerary Master record for the Programme");
  const manualSaved = await routingSave.saveManualRoutingToItineraryMaster(manualRoutingDraft, routeCities, "Manual Test User");
  assert.equal(manualSaved.itinerary.sourceQuotationId, "", "Manual routing has no quotation link.");
  assert.equal(manualSaved.itinerary.routingSnapshot.sourceType, "manual", "Manual routing is explicitly identified without pretending to be a quote.");
  assert.equal(store.explicitlySavedRoutingItineraries([manualSaved.itinerary]).length, 1, "Manual routing is visible in the routing master only after explicit save.");
  assert.equal(manualSaved.itinerary.brochureVersionId, undefined, "Manual routing does not fabricate brochure pricing coverage.");
  const cloudRevision = routingSave.prepareManualRoutingCloudRevision(
    { ...manualRoutingDraft, routing: manualRoutingDraft.routing.map((day) =>
      day.day === 2 ? { ...day, program: "Cloud-edit route day two" } : day) },
    routeCities, "Cloud Editor",
    { ...manualSaved.itinerary, cloudActive: true },
  );
  assert.equal(cloudRevision.id, manualSaved.itinerary.id, "Cloud edits preserve the existing Itinerary ID.");
  assert.equal(cloudRevision.programmeId, manualSaved.itinerary.programmeId, "Cloud edits preserve canonical Programme ID.");
  assert.equal(cloudRevision.programmeCode, manualSaved.itinerary.programmeCode, "Cloud edits preserve Programme Code.");
  assert.notEqual(cloudRevision.routingFingerprint, manualSaved.itinerary.routingFingerprint, "Cloud editing recalculates the fingerprint.");
  assert.throws(() => routingSave.prepareManualRoutingCloudRevision(
    { ...manualRoutingDraft, program_code: "DIFFERENT", new_program_code: "DIFFERENT" },
    routeCities, "Cloud Editor", { ...manualSaved.itinerary, cloudActive: true },
  ), /Programme Code cannot be changed/i, "Existing Programme Codes cannot be hijacked by edits.");
  assert.throws(() => routingSave.prepareManualRoutingCloudRevision(
    manualRoutingDraft, routeCities, "Cloud Editor", { ...manualSaved.itinerary, cloudActive: false },
  ), /Inactive or deleted/i, "Inactive cloud routing edits fail closed.");
  const cloudRegistryText = await fs.readFile("supabase/functions/crm-routing-registry/index.ts", "utf8");
  assert.match(cloudRegistryText, /body.action === "delete"/, "Server supports guarded recoverable Delete action.");
  assert.match(cloudRegistryText, /deleted_at/, "Server retains a soft-delete tombstone.");
  assert.match(cloudRegistryText, /body.action === "restore"/, "Server supports guarded restoration.");
  const masterPageText = await fs.readFile("src/routes/_authenticated/brochures/itinerary-master.tsx", "utf8");
  assert.match(masterPageText, /prepareManualRoutingCloudRevision/, "Manual Routing editor supports cloud-first edits.");
  assert.match(masterPageText, /deleteCloudRouting/, "Itinerary Master offers guarded Delete.");
  const manualEdit = await routingSave.saveManualRoutingToItineraryMaster({ ...manualRoutingDraft, routing: manualRoutingDraft.routing.map((row) => row.day === 2 ? { ...row, program: "Edited manual day two" } : row) }, routeCities, "Manual Test User", manualSaved.itinerary.id);
  assert.equal(manualEdit.itinerary.id, manualSaved.itinerary.id, "Editing a manual routing retains its explicit itinerary record.");
  assert.notEqual(manualEdit.itinerary.routingFingerprint, manualSaved.itinerary.routingFingerprint, "Editing routing content regenerates the canonical fingerprint.");
  assert.equal(manualEdit.itinerary.brochureVersionId, undefined, "A changed manual routing does not retain old pricing eligibility.");
  assert.equal(
    store.explicitlySavedRoutingItineraries([{ ...manualSaved.itinerary, routingSnapshot: { ...manualSaved.itinerary.routingSnapshot, routing: manualSaved.itinerary.routingSnapshot.routing.slice(0, -1) } }]).length,
    0,
    "An incomplete saved-looking snapshot is never offered as a selectable Programme.",
  );
  assert.equal(
    store.explicitlySavedRoutingItineraries([{ ...manualSaved.itinerary, routingSnapshot: { ...manualSaved.itinerary.routingSnapshot, routingFingerprint: "" } }]).length,
    0,
    "A routing without a canonical fingerprint is never offered as a selectable Programme.",
  );
  await assert.rejects(
    () => routingSave.saveManualRoutingToItineraryMaster({ ...manualRoutingDraft, new_program_name: "Different programme under same code", program_name: "Different programme under same code" }, routeCities, "Manual Test User"),
    /already linked|already belongs/i,
    "Duplicate Programme Codes never overwrite an existing routing identity.",
  );

  const retiredCode = "TEST-RECREATE-01";
  const retiredName = "Kingdom Of Mahakaal";
  const retiredId = "retired-test-programme-id";
  const staleLocal = { ...savedRouting.program, id: retiredId, code: retiredCode, name: retiredName, status: "Active" };
  globalThis.localStorage.setItem("mp_tourism_programs", JSON.stringify([...programsStore.getPrograms(), staleLocal]));
  const oldSnapshot = {
    ...savedRouting.itinerary,
    id: "historical-retired-route",
    title: retiredName,
    code: retiredCode,
    programmeId: retiredId,
    programmeName: retiredName,
    programmeCode: retiredCode,
    sourceQuotationId: "historical-retired-quote",
    routingSnapshot: {
      ...savedRouting.itinerary.routingSnapshot,
      programmeId: retiredId,
      programmeName: retiredName,
      programmeCode: retiredCode,
      sourceQuotationId: "historical-retired-quote",
    },
  };
  await store.saveItinerary(oldSnapshot, { replaceRoutingSnapshot: true });
  const recreationDraft = {
    ...customDraft,
    program_name: retiredName,
    program_code: retiredCode,
    new_program_name: retiredName,
    new_program_code: retiredCode,
  };
  assert.equal(routingSave.resolveProgrammeForNewRouting(recreationDraft, programsStore.getPrograms(), []), undefined, "a deleted routing code is absent from current ownership despite stale local/history records");
  const beforeTargetedRefresh = routingSave.newProgrammeRoutingIdentity(recreationDraft);
  const freshId = beforeTargetedRefresh.id;
  assert.notEqual(freshId, retiredId, "the new route receives a fresh stable ID rather than reusing the retired one");
  programsStore.refreshLocalProgrammeCodeOwnership(retiredCode, retiredId, null);
  assert.equal(programsStore.getPrograms().find((item) => item.id === retiredId)?.status, "Archived", "targeted refresh retires the stale local master");
  const recreatedRouting = await routingSave.saveCustomizedRoutingToItineraryMaster(
    recreationDraft,
    routeCities,
    "Programme recreation regression",
    "new-recreation-quote",
    beforeTargetedRefresh,
  );
  assert.equal(recreatedRouting.program.id, freshId, "same-code and same-name recreation uses a fresh stable Programme ID");
  assert.equal(recreatedRouting.programCreated, true);
  const preservedRetiredRoute = (await store.listItineraries()).find((item) => item.id === oldSnapshot.id);
  assert.equal(preservedRetiredRoute.routingSnapshot.programmeId, retiredId, "the retired IndexedDB route snapshot is preserved unchanged");
  assert.equal(recreatedRouting.itinerary.routingSnapshot.programmeId, freshId, "the new route snapshot points to the fresh identity");

  const costingSource = await fs.readFile("src/routes/_authenticated/costing.tsx", "utf8");
  const stepFourSource = costingSource.slice(costingSource.indexOf("function Step4("), costingSource.indexOf("export function CustomizedRoutingEditor"));
  assert.match(stepFourSource, /listCloudRoutingProgrammes\(\)/, "New Quotation Step 4 reads the authorized shared CRM Cloud registry.");
  assert.doesNotMatch(stepFourSource, /usePrograms\(|getPrograms\(/, "New Quotation Step 4 never falls back to the legacy Programme Master catalogue.");
  assert.match(stepFourSource, /No saved Itinerary Master routing available\./, "An empty saved-routing collection has an explicit no-fallback message.");
  assert.doesNotMatch(costingSource, /ensureProgramInMaster|addProgram\(/, "Ordinary Continue, draft autosave and Step 10 contain no shared Programme writer.");
  const continueSource = costingSource.slice(costingSource.indexOf("const go ="), costingSource.indexOf("const goNext ="));
  assert.doesNotMatch(continueSource, /saveCustomizedRoutingToItineraryMaster/, "Continue does not invoke explicit route persistence.");
  const stepThreeValidation = costingSource.slice(costingSource.indexOf("case 3:"), costingSource.indexOf("case 4:"));
  assert.match(stepThreeValidation, /if \(d\.query_type === "Brochure"\) return true;/, "A valid no-date Brochure draft can continue from Step 3 without selling validity dates.");
  assert.match(costingSource, /brochureSellingValidityError/, "Final Brochure publication keeps an explicit selling-validity gate.");
  const registrySource = await fs.readFile("src/lib/crm-routing-registry.ts", "utf8");
  const masterSource = await fs.readFile("src/routes/_authenticated/brochures/itinerary-master.tsx", "utf8");
  assert.match(registrySource, /listCloudRoutings/, "Brochure and quotation can resolve the shared registry through one cloud client.");
  assert.match(masterSource, /setCloudRoutingActive/, "Itinerary Master has a cloud deactivate/reactivate operation.");
  assert.match(masterSource, /cloudSyncStatus/, "Local records retain explicit Local Saved/Cloud Synced/Sync Failed evidence.");

  try {
    const exampleBuffer = await fs.readFile("C:/Users/Acer/Downloads/EXBHP03.xlsx");
    const actualExample = importer.parseItineraryWorkbook(exampleBuffer.buffer.slice(exampleBuffer.byteOffset, exampleBuffer.byteOffset + exampleBuffer.byteLength), "EXBHP03.xlsx");
    assert.equal(actualExample.data.code, "EXBHP03");
    assert.equal(actualExample.data.title, "Wilderness Getaway from Bhopal");
    assert.equal(actualExample.data.daysCount, 5, "Actual workbook max_days maps to five itinerary days.");
    assert.equal(actualExample.data.days.length, 5);
    assert.ok(actualExample.data.route.includes("Satpura National Park"), "The full Main Info route expression remains intact.");
    assert.ok(actualExample.data.days.every((day) => day.description.length > 200), "All five long workbook day descriptions are retained.");
    assert.ok(actualExample.sourcePricing.some((row) => row.sourceSheet === "Main Info" && row.field === "amount"), "Main Info legacy amount remains source-only.");
    assert.equal(actualExample.sourceHotelSupplements.length > 0, true);
    console.log("EXBHP03 workbook verified: five narrative itinerary days, route retained, and source prices isolated.");
  } catch (error) {
    if (error?.code !== "ENOENT") throw error;
    console.log("EXBHP03 workbook path unavailable; generated nine-sheet fixture used.");
  }

  console.log("Itinerary Master tests passed: explicit customized-route persistence, Continue isolation, idempotent retry, canonical Brochure routing identity, draft/banner persistence, workbook mapping and duplicate detection.");
} finally {
  await vite.close();
}
