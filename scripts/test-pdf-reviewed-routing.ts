import assert from "node:assert/strict";
import { firstPdfCity, lastPdfCity, reviewedPdfProgramme, splitPdfRouteCities } from "../src/lib/pdf-routing-review";
import type { ItineraryRecord } from "../src/lib/itineraries-store";
import { hasCompleteSavedRouting } from "../src/lib/itineraries-store";
import { programmeRoutingFingerprint } from "../src/lib/programme-routing-identity";

assert.deepEqual(splitPdfRouteCities(" Indore → Ujjain → Omkareshwar "), ["Indore", "Ujjain", "Omkareshwar"]);
assert.equal(firstPdfCity("Indore → Ujjain"), "Indore");
assert.equal(lastPdfCity("Mandu → Indore"), "Indore");
const days = [
  {day:1,title:"Indore → Ujjain",route:"Indore → Ujjain",cities:["Indore → Ujjain"],overnightCity:"Ujjain",tourTitles:["HDCT"],meals:"CP",description:"",sightseeing:"",activities:"",hotelNotes:""},
  {day:2,title:"Ujjain → Omkareshwar",route:"Ujjain → Omkareshwar",cities:["Ujjain","Omkareshwar"],overnightCity:"Omkareshwar",tourTitles:[],meals:"CP",description:"",sightseeing:"",activities:"",hotelNotes:""},
  {day:3,title:"Omkareshwar → Maheshwar → Mandu",route:"Omkareshwar → Maheshwar → Mandu",cities:["Omkareshwar","Maheshwar","Mandu"],overnightCity:"Mandu",tourTitles:[],meals:"CP",description:"",sightseeing:"",activities:"",hotelNotes:""},
  {day:4,title:"Mandu → Indore",route:"Mandu → Indore",cities:["Mandu","Indore"],overnightCity:"Indore",tourTitles:[],meals:"CP",description:"",sightseeing:"",activities:"",hotelNotes:""},
  {day:5,title:"Departure",route:"Indore",cities:["Indore"],overnightCity:"",tourTitles:[],meals:"",description:"",sightseeing:"",activities:"",hotelNotes:""},
];
const base = {
  importIdentity: "crm-pdf-review:qry-3010-0429",
  id:"itinerary-a", code:"EMP005", title:"Malwa Journey", nights:4, daysCount:5,
  startCity:"Indore → Ujjain",endCity:"Indore",route:"Indore | Ujjain | Mandu | Indore",
  days, sourcePricing:[{sellingPrice: 25988,verified:false,publishingEligible:false}]
} as unknown as ItineraryRecord;
const created = reviewedPdfProgramme(base,"44444444-4444-4444-8444-444444444444","empind05");
assert.equal(created.snapshot.startCity, "Indore");
assert.equal(created.snapshot.endCity, "Indore");
assert.equal(created.programme.routing[2].destination_city,"Mandu");
assert.deepEqual(created.programme.routing[2].intermediate_cities,["Maheshwar"]);
assert.equal(created.programme.routing[0].overnight_city,"Ujjain");
assert.equal(created.snapshot.sourceType,"manual");
assert.equal(created.snapshot.sourceQuotationId,"");
assert.equal(created.programme.code,"EMPIND05");
assert.equal(created.snapshot.routingFingerprint,programmeRoutingFingerprint(created.programme));
assert(hasCompleteSavedRouting({...base,programmeId:created.programme.id,routingSnapshot:created.snapshot}));
assert.equal((created.programme as unknown as {scenarios?:unknown}).scenarios,undefined);
assert.equal((created.snapshot as unknown as {portalSnapshot?:unknown}).portalSnapshot,undefined);
assert.throws(()=>reviewedPdfProgramme({...base,days:days.map((day)=>day.day===3?{...day,overnightCity:""}:day)},"p2","EMPIND06"),/Day 3.*overnight/);
assert.throws(()=>reviewedPdfProgramme({...base,nights:3},"p3","EMPIND07"),/Duration/);
assert.throws(()=>reviewedPdfProgramme({...base,days:days.slice(0,4)},"p4","EMPIND08"),/All touring days/);
assert.throws(()=>reviewedPdfProgramme({...base,importIdentity:undefined},"p5","EMPIND09"),/recognized CRM quotation-review/);
assert.throws(()=>reviewedPdfProgramme({...base,days:days.map((day)=>day.day===5?{...day,overnightCity:"Indore"}:day)},"p6","EMPIND10"),/Departure day/);
console.log("PASS: PDF city splitting, 4N/5D validated routing, saved master fingerprint, no pricing authority, incomplete days blocked.");
