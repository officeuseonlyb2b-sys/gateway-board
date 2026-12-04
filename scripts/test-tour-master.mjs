import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createServer } from "vite";

const migration = await readFile(new URL("../supabase/migrations/20261130100000_destination_tour_code.sql", import.meta.url), "utf8");
const changeMigration = await readFile(new URL("../supabase/migrations/20261130110000_destination_tour_code_change_history.sql", import.meta.url), "utf8");
assert.match(migration, /ADD COLUMN IF NOT EXISTS tour_code text/);
assert.match(migration, /destination_tours_tour_code_ci_key/);
assert.match(migration, /tour_code is immutable once created/);
assert.match(migration, /WHERE tour_code IS NULL OR btrim\(tour_code\) = ''/);
assert.match(changeMigration, /destination_tour_code_aliases/);
assert.match(changeMigration, /destination_tour_code_audit/);
assert.match(changeMigration, /Only an active linked Super Admin may change a Tour Code/);
assert.match(changeMigration, /destination_tour_code_lookup/);
assert.match(changeMigration, /tour_code is reserved as a historical code/);

const vite = await createServer({ server: { middlewareMode: true }, appType: "custom" });
try {
  const { db } = await vite.ssrLoadModule("/src/lib/mock-store.ts");
  const { asTourMasterLookup, findTourByCode, matchesTourSearch, normalizeTourCode, tourMasterLabel } = await vite.ssrLoadModule("/src/lib/tour-master.ts");
  const { landDayContext } = await vite.ssrLoadModule("/src/lib/wizard/land-eligibility.ts");

  const city = db.addDestinationCity("Tour Code Test City");
  assert.ok(city);
  const tour = db.addDestinationTour({ city_id: city.id, tour_code: "mp-hdct-001", title: "Heritage Day City Tour", description: "Test" });
  assert.ok(tour);
  assert.equal(tour.tour_code, "MP-HDCT-001");
  assert.equal(normalizeTourCode(" mp-hdct-001 "), "MP-HDCT-001");
  assert.equal(tourMasterLabel(tour), "MP-HDCT-001 — Heritage Day City Tour");
  assert.equal(findTourByCode(db.get().destination_tours, "MP-hdct-001")?.id, tour.id);
  assert.equal(matchesTourSearch(tour, "hdct"), true);
  assert.equal(matchesTourSearch(tour, "heritage"), true);
  assert.equal(db.addDestinationTour({ city_id: city.id, tour_code: "MP-HDCT-001", title: "Different title" }), null, "code duplicates are rejected independently of title/city");

  assert.equal(db.updateDestinationTour(tour.id, { tour_code: "BHO-001", title: "Renamed Heritage Tour" }), true);
  const renamed = db.get().destination_tours.find((item) => item.id === tour.id);
  assert.equal(renamed.tour_code, "BHO-001", "an authorized code edit normalizes and keeps the same UUID");
  const other = db.addDestinationTour({ city_id: city.id, tour_code: "GWL-001", title: "Other Tour" });
  assert.ok(other);
  assert.equal(db.updateDestinationTour(tour.id, { tour_code: "gwl-001" }), false, "editing to another tour's code is rejected case-insensitively");
  assert.equal(renamed.tour_code, "BHO-001", "a rejected code edit cannot overwrite the current code");
  assert.equal(db.updateDestinationTour(tour.id, { tour_code: " " }), false, "missing replacement codes are rejected locally");
  assert.deepEqual(asTourMasterLookup(renamed), {
    id: tour.id, tour_code: "BHO-001", title: "Renamed Heritage Tour", city_id: city.id, description: "Test",
  });
  assert.equal(
    findTourByCode(db.get().destination_tours, "MP-HDCT-001", [{ old_tour_code: "MP-HDCT-001", tour_id: tour.id }])?.id,
    tour.id,
    "a historical code resolves to the current tour UUID through the alias contract",
  );

  const context = landDayContext({} , {
    day: 1, date: "2026-12-01", city_id: city.id,
    tour_ids_by_city: { [city.id]: [tour.id] },
    tour_codes_by_city: { [city.id]: ["mp-hdct-001"] },
  }, db.get());
  assert.deepEqual(context.tourIds, [tour.id], "itinerary/costing resolves immutable code without a title join");
  assert.deepEqual(context.tourCodes, ["BHO-001"]);
  console.log("Tour master passed: code edit, duplicate protection, Super Admin migration guard, historical lookup, and itinerary selection.");
} finally {
  await vite.close();
}
