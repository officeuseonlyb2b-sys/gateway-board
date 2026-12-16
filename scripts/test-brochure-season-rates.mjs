import assert from "node:assert/strict";
import { createServer } from "vite";

const vite = await createServer({ server: { middlewareMode: true }, appType: "custom" });
try {
  const { resolveBrochureHotelRate, validateBrochureHotelRatePeriods } = await vite.ssrLoadModule("/src/lib/brochure-hotel-rates.ts");
  const pricing_basis = {
    single: "per_room", double: "per_room", triple: "per_room", extra_bed: "per_add_on", child: "per_child",
  };
  const rate = (id, from, to, season_category, custom_season_name) => ({
    id, hotel_id: "hotel-1", rate_basis: "per_night", season_category, custom_season_name,
    pricing_basis, validity_from: from, validity_to: to, single: 100, double: 200, triple: 300, extra_bed: 50, child: 25,
    updated_at: "2026-01-01T00:00:00.000Z",
  });
  const rates = [
    rate("winter", "2026-10-01", "2027-03-31", "winter"),
    rate("summer", "2027-04-01", "2027-09-30", "summer"),
  ];

  assert.equal(resolveBrochureHotelRate("hotel-1", "2027-03-31", "2027-03-31", rates).status, "covered");
  assert.equal(resolveBrochureHotelRate("hotel-1", "2027-04-01", "2027-04-01", rates).status, "covered");
  assert.equal(resolveBrochureHotelRate("hotel-1", "2027-03-31", "2027-04-01", rates).status, "multiple_periods");
  assert.equal(resolveBrochureHotelRate("hotel-1", "2027-05-01", "2027-05-01", [rate("legacy", "2027-05-01", "2027-05-31")]).status, "unverified_season");
  assert.equal(resolveBrochureHotelRate("hotel-1", "2027-06-01", "2027-06-01", [rate("custom", "2027-06-01", "2027-06-30", "custom", "Monsoon")]).status, "covered");
  assert.equal(validateBrochureHotelRatePeriods(rates), undefined);
  assert.match(validateBrochureHotelRatePeriods([rates[0], rate("conflict", "2027-03-01", "2027-04-30", "wildlife")]), /cannot overlap/);
  console.log("Brochure season rates passed: boundaries, legacy confirmation, custom labels, and overlap protection.");
} finally {
  await vite.close();
}
