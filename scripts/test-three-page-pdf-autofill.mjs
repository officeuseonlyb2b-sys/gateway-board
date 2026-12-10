import assert from "node:assert/strict";
import {
  isThreePageCommercialMatrixPdf,
  parseThreePageCommercialMatrixPdf,
} from "../src/lib/itinerary-costing-pdf-matrix-adaptive.ts";

function threePagePdf(landShift = 0) {
  const items = [];
  const put = (page, x, y, text) => items.push({ page, x, y, text });
  put(1, 20, 10, "Final Quotation Review");
  put(1, 20, 25, "1. Trip Information");
  for (const [x, label] of [
    [20, "TRAVEL PARTNER / CLIENT"], [155, "QUOTATION / QUERY NO."],
    [288, "PROGRAMME"], [425, "TRAVEL DATES"], [553, "DURATION"], [685, "TRAVELLERS"],
  ]) put(1, x, 49, label);
  for (const [x, text] of [
    [20, "—"], [155, "Draft"], [288, "Mahakaal Darshan"],
    [425, "2026-12-08 — 2026-12-09"], [553, "1 Nights / 2 Days"],
    [685, "1–20 Pax · Brochure"],
  ]) put(1, x, 63, text);
  put(1, 20, 83, "Routing: Ujjain → Indore · Tour type: Brochure · Nationality / entrance basis: indian");
  put(1, 20, 100, "2. Commercial Package Matrix");
  put(1, 20, 120, "LAND PART · PER PERSON");
  put(1, 288, 137, "₹ 9,471");
  put(1, 553, 137, "₹ 0");
  put(1, 20, 170 + landShift, "2. Land Services — Pricing & Selection Review");
  put(1, 20, 195 + landShift, "A. Day-wise Land Services Pricing Review (View Only)");
  for (const [x, label] of [[25, "DAY"],[47,"DATE"],[73,"ROUTE"],[146,"CITY"],[189,"TOUR / SERVICE"]])
    put(1, x, 213 + landShift, label);
  for (const [y, day, route, city, service] of [
    [239 + landShift, "1", "Indore → Ujjain", "Ujjain", "HDCT + Aarti"],
    [259 + landShift, "2", "Ujjain → Indore", "Indore", "PM HDCT + Dep"],
  ]) {
    put(1, 25, y, day);put(1, 49, y, "—");put(1, 75, y, route);put(1, 153, y, city);put(1, 202, y, service);
  }
  put(1, 20, 291 + landShift, "C. Miscellaneous (Selected Items)");
  put(1, 20, 342 + landShift, "4. Accommodation & Meals — Hotel Verification · Brochure Rates");
  put(1, 20, 366 + landShift, "A. Routing-based Hotel Stay Plan");
  put(1, 25, 391 + landShift, "DAY / NIGHT");
  put(1, 135, 391 + landShift, "ROUTING CITY");
  put(1, 28, 411 + landShift, "Day 1");put(1, 141, 411 + landShift, "Ujjain");
  put(1, 28, 431 + landShift, "Day 2");put(1, 141, 431 + landShift, "Indore");
  put(1, 20, 462 + landShift, "B. Night-wise Brochure Rate Verification");

  put(2, 30, 485, "Final Consolidated Notes");
  put(2, 40, 510, "Inclusions");put(2, 451, 510, "Exclusions");
  put(2, 40, 525, "Accommodation for a total of 1 nights at the hotels specified.");
  put(2, 451, 525, "Airfare and train fare.");
  put(2, 40, 542, "Option A – Stay in Ujjain inclusive of breakfast.");
  put(2, 451, 542, "Travel and medical insurance.");
  put(3, 40, 44, "Optionals / Supplements");
  put(3, 40, 61, "Option A – Day 1 · Ujjain — Lunch at hotel Varay Express");
  put(3, 40, 135, "Review Required Before Quotation");
  put(3, 40, 235, "Please Note");
  put(3, 40, 255, "Currency & Pricing: All rates are quoted on a per-person basis.");
  return items;
}

for (const shift of [0, 130]) {
  const fragments = threePagePdf(shift);
  assert.equal(isThreePageCommercialMatrixPdf(fragments), true);
  const result = parseThreePageCommercialMatrixPdf(fragments, "New Brochure Costing1.pdf");
  const data = result.data;
  assert.equal(data.title, "Mahakaal Darshan");
  assert.equal(data.code, "");
  assert.equal(data.nights, 1);
  assert.equal(data.daysCount, 2);
  assert.equal(data.startCity, "Indore");
  assert.equal(data.endCity, "Indore");
  assert.equal(data.route, "Indore → Ujjain → Indore");
  assert.equal(data.days.length, 2);
  assert.equal(data.days[0].route, "Indore → Ujjain");
  assert.equal(data.days[0].sightseeing, "HDCT + Aarti");
  assert.equal(data.days[0].overnightCity, "Ujjain");
  assert.equal(data.days[1].route, "Ujjain → Indore");
  assert.equal(data.days[1].sightseeing, "PM HDCT + Dep");
  assert.equal(data.days[1].overnightCity, "");
  assert.equal(data.days[0].description, "");
  assert.ok(data.inclusions.some(s => s.includes("breakfast")));
  assert.ok(data.exclusions.some(s => s.includes("Airfare")));
  assert.ok(data.notes.some(s => s.includes("Varay Express")));
  assert.ok(data.importWarnings.some(s => s.includes("DRAFT")));
  assert.doesNotMatch(JSON.stringify([data.title,data.route,data.startCity,data.endCity]), /₹/);
}
const corrupt = threePagePdf(130);
corrupt.find(f => f.page===1 && f.text==="HDCT + Aarti").text="₹ 9,471";
assert.throws(() => parseThreePageCommercialMatrixPdf(corrupt, "bad.pdf"), /invalid route\/city\/service/);
console.log("PASS: CRM three-page Commercial Package Matrix auto-fill regression tests");
