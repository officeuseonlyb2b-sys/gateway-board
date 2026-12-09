import assert from "node:assert/strict";
import { extractReviewedPdfCommercialPrices } from "../src/lib/pdf-reviewed-commercial-prices.ts";

const frags = [];
const put=(x,y,text)=>frags.push({page:1,x,y,text});
put(23,90,"2. Commercial Package Matrix");
put(23,362,"2. Land Services — Pricing & Selection Review");
put(25,119,"Departures 2026-11-02 – 2027-03-31");
const list=[
  ["AC Sedan (Swift Dzire / Etios)",[1,2,3]],
  ["AC Innova Crysta",[1,2,3,4,5,6]],
  ["TT-2x1 - 12 Seater",[4,5,6,7,8,9]],
  ["TT-2x1 - 17 Seater",[10,11,12]],
  ["TT-2x2 - 25 Seater",[16,17,18,19,20]],
];
const xs=[352,373,390,492,512,530,631,651,667,770,790,808];
let y=129;
for (const [vehicle,paxes] of list) for(const pax of paxes) {
  put(24,y-2.1,vehicle);put(121,y,String(pax));
  for(let i=0;i<12;i++)put(xs[i],y,"₹"+(4000+pax*15+i*200).toLocaleString("en-IN"));
  y+=9;
}
assert.equal(frags.filter(f=>f.x===121).length,23);
const got=extractReviewedPdfCommercialPrices(frags);
assert.equal(got.matrixRows,23);
assert.equal(got.expectedPrices,276);
assert.equal(got.prices.length,276);
assert.equal(got.prices[0].sellingPrice,4015);
assert.equal(got.prices[0].item,"Option A · Excellent Budget · Single");
assert.equal(got.prices[0].priceBasis,"AC Sedan (Swift Dzire / Etios) · 1 pax · 2026-11-02 to 2027-03-31 · per person");
assert.equal(got.prices.filter(p=>p.priceBasis.split(" · ")[1]==="2 pax"&&p.item.endsWith("Double")).length,8);
assert.ok(got.prices.every(p=>p.verified===false&&p.publishingEligible===false));
assert.equal(got.warnings.length,1);
const gap=frags.filter(f=>!(f.x===373&&f.y===129));
const partial=extractReviewedPdfCommercialPrices(gap);
assert.equal(partial.matrixRows,23);
assert.equal(partial.prices.length,275);
assert.ok(partial.warnings.some(x=>x.includes("Partial package pricing")));
console.log("PASS: 23 vehicle/pax rows × 12 exact final package rates; missing values remain unavailable.");
