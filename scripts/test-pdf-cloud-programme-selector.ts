import assert from "node:assert/strict";
import type { SavedProgram } from "../src/lib/wizard/agents-store";
import type { ItineraryRecord } from "../src/lib/itineraries-store";
import { programmeRoutingFingerprint } from "../src/lib/programme-routing-identity";
import {
  cloudVerifiedProgrammeForRecord,
  programmeCatalogueWithVerifiedPdf,
  type PdfVerifiedProgrammeSelection,
} from "../src/lib/pdf-verified-programme-selector";

const programme: SavedProgram = {
  id:"verified-cloud-id",code:"EXIDR01",name:"Mahakaal Darshan",
  nights:1,days:2,duration_label:"1 Night / 2 Days",
  routing_summary:"Indore → Ujjain → Indore",
  routing:[
    {day:1,from_city:"Indore",destination_city:"Ujjain",to_cities:["Ujjain"],
      overnight_city:"Ujjain",program_text:"HDCT + Aarti"},
    {day:2,from_city:"Ujjain",destination_city:"Indore",to_cities:["Indore"],
      overnight_city:null,program_text:"PM HDCT + Dep"},
  ],
  cities:["Indore","Ujjain"],categories:[],
  source:"Manual",status:"Active",
};
const routingFingerprint = programmeRoutingFingerprint(programme)!;
const record = {
  id:"draft-one",programmeId:programme.id,programmeCode:programme.code,
  programmeName:programme.name,routingFingerprint,cloudSyncStatus:"Cloud Synced",
} as const satisfies Pick<ItineraryRecord,
"id"|"programmeId"|"programmeCode"|"programmeName"|"routingFingerprint"|"cloudSyncStatus">;
const proof: PdfVerifiedProgrammeSelection = {
  itineraryId:record.id,programme,routingFingerprint,
};
const verified = cloudVerifiedProgrammeForRecord(record,proof);
assert.equal(verified?.id,programme.id);
const catalogue = programmeCatalogueWithVerifiedPdf([],verified);
assert.equal(catalogue[0]?.code,"EXIDR01");
assert.deepEqual(programmeCatalogueWithVerifiedPdf(
  [{...programme,id:"stale-id",routing_summary:"old route"}],verified
).map(p=>p.id),[programme.id],"verified Cloud identity replaces same-code stale local Programme");
assert.equal(cloudVerifiedProgrammeForRecord({...record,id:"different-draft"},proof),undefined,
  "Verified Programme must never carry to another itinerary");
assert.equal(cloudVerifiedProgrammeForRecord({...record,programmeId:"another-id"},proof),undefined);
assert.equal(cloudVerifiedProgrammeForRecord({...record,programmeCode:"CHANGED"},proof),undefined);
assert.equal(cloudVerifiedProgrammeForRecord({...record,programmeName:"Different"},proof),undefined);
assert.equal(cloudVerifiedProgrammeForRecord({...record,routingFingerprint:"route-v1-deadbeef"},proof),undefined);
assert.equal(cloudVerifiedProgrammeForRecord({...record,cloudSyncStatus:"Local Saved"},proof),undefined);
assert.equal(cloudVerifiedProgrammeForRecord(record,{...proof,programme:{...programme,status:"Archived"}}),undefined);
assert.equal(cloudVerifiedProgrammeForRecord(record,{...proof,programme:{
  ...programme,routing:[{...programme.routing[0],destination_city:"Bhopal"},programme.routing[1]]
}}),undefined,"Changed day-wise routing cannot inherit the old verified fingerprint");
assert.deepEqual(programmeCatalogueWithVerifiedPdf([programme],undefined),[programme]);
console.log("PASS: Cloud verified Programme remains selected across registry refresh; old, changed, removed and other-draft identities never inherit approval.");
