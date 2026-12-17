import assert from "node:assert/strict";
import {libraryItems,readCatalogue,publishedCopy,bannerUrlFor} from "../src/lib/published-catalogue.ts";
const row = id => ({id,programme_id:"P",programme_code:"EX",slug:"ex",itinerary_id:"I"+id,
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
