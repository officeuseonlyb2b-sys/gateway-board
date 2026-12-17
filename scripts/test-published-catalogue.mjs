import assert from "node:assert/strict";
import {reviewRows,libraryItems,readCatalogue,publishedCopy,bannerUrlFor} from "../src/lib/published-catalogue.ts";
const row = id => ({publication_state:"published",id,programme_id:"P",programme_code:"EX",slug:"ex",itinerary_id:"I"+id,
  current_revision:3,brochure_version_id:"V",updated_at:"2026-12-17",prices:[{amount:4500,route:"F"}],
  public_payload:{title:"Sample "+id,routeRaw:"A-B",overview:"Test",itineraries:[{title:"Visit",body:"Description"}]}});
const a=row("01"), b=row("02");
const saved=publishedCopy(a);
assert.equal(libraryItems([a,b],[]).length,2);
assert.equal(libraryItems([a,a,b],[saved]).length,2);
assert.equal(libraryItems([a],[{...saved,status:"Draft"}]).length,2);
assert.equal(libraryItems([], [saved])[0].remote,undefined);
assert.equal(libraryItems([a],[])[0].remote.prices[0].amount,4500);
assert.equal(saved.days[0].description,"Description");
assert.equal(saved.portalPublication.revision,3);
assert.equal(saved.portalSnapshot,undefined);
assert.equal(bannerUrlFor({...a,public_payload:{media:{banner:{url:"javascript:invalid"}}}}),"");
const page=Array.from({length:25},(_,i)=>row(String(i).padStart(2,"0")));
assert.equal((await readCatalogue(cursor=>cursor?[row("25")]:page)).length,26);
await assert.rejects(readCatalogue(()=>page));
await assert.rejects(readCatalogue(async()=>{throw new Error("offline")}));
console.log("Published catalogue tests passed");

const sample=[...Array(288)].map((_,i)=>({pax:1+Math.floor(i/24),vehicle:"V"+Math.floor(i%24/4),occupancy:["Single","Twin","Triple","Quad"][i%4]+" Sharing",amount:i+1000}));
const matrix=reviewRows(sample);
assert.equal(matrix.rows.length,72);
assert.deepEqual(matrix.columns,["Single","Twin","Triple","Quad"]);
assert.equal(matrix.rows.flatMap(r=>[...r.cells.values()].flat()).length,288);
assert.equal(reviewRows([...sample,sample[0]]).rows[0].cells.get("Single").length,2);
assert.equal(reviewRows([sample[0],{...sample[0],from:"2027"}]).rows.length,2);
console.log("Review matrix passed");
