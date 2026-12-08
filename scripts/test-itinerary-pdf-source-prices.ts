import assert from "node:assert/strict";
import { extractSourceSellingPrices, type PdfQuoteFragment } from "../src/lib/itinerary-costing-pdf";

const rows: PdfQuoteFragment[] = [];
const put = (page: number, x: number, y: number, text: string) => rows.push({ page, x, y, text });
// Position samples from CRM's 842pt landscape Quotation Review template.
put(2, 34, 62, "Option 1"); put(2, 118, 62, "1 AC Ertiga / Rumion");
put(2, 482, 62, "4–4"); put(2, 550, 62, "₹22,500"); put(2, 778, 62, "₹25,988");
put(2, 34, 77, "Option 2"); put(2, 118, 77, "1 AC Innova Crysta");
put(2, 482, 77, "4–4"); put(2, 550, 77, "₹30,000"); put(2, 778, 77, "₹34,650");
put(2, 34, 92, "Option 3"); put(2, 118, 92, "1 Urbania 09 Seater");
put(2, 482, 92, "4–4"); put(2, 550, 92, "₹52,500"); put(2, 778, 92, "₹60,638");
put(2, 57, 151, "Water"); put(2, 183, 151, "40–40"); put(2, 289, 151, "Per Person");
put(2, 549, 151, "₹400"); put(2, 790, 151, "₹462");
put(2, 57, 166, "Welcome kit"); put(2, 183, 166, "1–4");
put(2, 289, 166, "Fixed Total / Pax Range"); put(2, 542, 166, "₹1,000"); put(2, 783, 166, "₹1,155");
put(4, 33, 308, "FINAL MEALS PRICE PP");
put(4, 681, 308, "₹1,796"); put(4, 733, 308, "₹2,179"); put(4, 800, 308, "₹0");

put(1, 193, 533, "Final Total");
put(1, 269, 533, "₹13,283"); put(1, 339, 533, "₹15,593");
put(1, 410, 533, "₹17,903"); put(1, 480, 533, "₹15,593");
put(1, 550, 533, "₹17,903"); put(1, 620, 533, "₹20,790");

const prices = extractSourceSellingPrices(rows);
const byName = (name: string) => prices.find((row) => row.item.includes(name));

assert.equal(prices.length, 13);
assert.equal(byName("Hindi optional guides — 1–5 pax")?.sellingPrice, 13283);
assert.equal(byName("English optional guides — 15+ pax")?.sellingPrice, 20790);
assert.equal(byName("Ertiga")?.sellingPrice, 25988);
assert.equal(byName("Crysta")?.sellingPrice, 34650);
assert.equal(byName("Urbania")?.sellingPrice, 60638);
assert.equal(byName("Water")?.sellingPrice, 462);
assert.equal(byName("Welcome kit")?.sellingPrice, 1155);
assert.equal(byName("Optional lunches")?.sellingPrice, 1796);
assert.equal(byName("Included dinners")?.sellingPrice, 2179);
assert(prices.every((p) => p.verified === false && p.publishingEligible === false));
assert(!prices.some((p) => p.sellingPrice === 22500 || p.sellingPrice === 30000));
console.log("PASS: PDF selling-price reference extraction and non-publication safeguard");
