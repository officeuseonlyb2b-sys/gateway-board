import assert from "node:assert/strict";
import type { ItineraryRecord } from "../src/lib/itineraries-store";
import type { CloudRouting } from "../src/lib/crm-routing-registry";
import type { SavedQuote } from "../src/lib/quotes-store";
import type { DraftRecord } from "../src/lib/drafts-store";
import type { QuoteDraft } from "../src/lib/wizard/types";
import { programmeRoutingFingerprint } from "../src/lib/programme-routing-identity";
import { savedProgrammeFromCloud } from "../src/lib/pdf-existing-programme-match";
import { verifyPdfAgainstCloudProgrammes, findUnverifiedPdfProgrammeHints, findBrochureCostingSourceHints } from "../src/lib/pdf-existing-programme-match";

const pdf: ItineraryRecord = {
  id:"import-1",title:"Mahakaal Darshan",code:"",programmeId:"",
  programmeName:"",programmeCode:"",contentVersion:1,
  nights:1,daysCount:2,startCity:"Indore",endCity:"Indore",
  route:"Indore → Ujjain | Ujjain → Indore",overview:"",
  popular:false,groupOnly:false,
  days:[
    {day:1,title:"Ujjain Full Day",route:"Indore → Ujjain",cities:["Indore","Ujjain"],overnightCity:"Ujjain",description:"",meals:"",sightseeing:"",activities:"",hotelNotes:""},
    {day:2,title:"Return",route:"Ujjain → Indore",cities:["Ujjain","Indore"],overnightCity:"",description:"",meals:"",sightseeing:"",activities:"",hotelNotes:""},
  ],
  highlights:[],inclusions:[],exclusions:[],facts:[],notes:[],status:"Draft",
  createdAt:"2026-12-08",updatedAt:"2026-12-08",createdBy:"Tester",updatedBy:"Tester",
  importIdentity:"crm-pdf-review:draft-mahakaal",
  sourcePricing:[{category:"Package",sellingPrice:10626,verified:false,publishingEligible:false}],
};
const route: CloudRouting = {
  programme_id:"stable-programme-id",programme_code:"EMPMAH02",
  programme_name:"Mahakaal Darshan",itinerary_id:"saved-itinerary-id",
  days:2,nights:1,start_city:"Indore",end_city:"Indore",
  active:true,deleted_at:null,updated_at:"2026-12-08T11:00:00Z",created_at:"2026-12-05T11:00:00Z",
  routing:[
    {day:1,from_city:"Indore",destination_city:"Ujjain",to_cities:["Ujjain"],overnight_city:"Ujjain",program_text:"Full day sightseeing Ujjain and Mahakal Lok"},
    {day:2,from_city:"Ujjain",destination_city:"Indore",to_cities:["Indore"],overnight_city:null,program_text:"Drive back Indore after checkout"},
  ],
  routing_fingerprint:"",
};
route.routing_fingerprint=programmeRoutingFingerprint(savedProgrammeFromCloud(route))!;
assert.match(route.routing_fingerprint,/^route-v1-/);
const before=JSON.stringify(pdf.sourcePricing);
const verified=verifyPdfAgainstCloudProgrammes(pdf,[route]);
assert.equal(verified.status,"matched");
if(verified.status==="matched"){
  assert.equal(verified.programme.code,"EMPMAH02");
  assert.equal(verified.programme.name,pdf.title);
  assert.equal(verified.routing.programme_id,route.programme_id);
}
assert.equal(JSON.stringify(pdf.sourcePricing),before,"Never mutate PDF price data while verifying Programme.");
assert.equal(pdf.programmeId,"","Matching must not bypass CRM UI review or approval.");
const duplicate={...route,programme_id:"second-programme-id",programme_code:"EMPMAH02ALT"};
assert.equal(verifyPdfAgainstCloudProgrammes(pdf,[route,duplicate]).status,"ambiguous");
assert.equal(verifyPdfAgainstCloudProgrammes(pdf,[{...route,active:false}]).status,"not-found");
assert.equal(verifyPdfAgainstCloudProgrammes(pdf,[{...route,deleted_at:"2026-12-01"}]).status,"not-found");
assert.equal(verifyPdfAgainstCloudProgrammes(pdf,[{...route,routing_fingerprint:"route-v1-deadbeef"}]).status,"not-found");
assert.equal(verifyPdfAgainstCloudProgrammes({...pdf,title:"Another Tour"},[route]).status,"not-found");
assert.equal(verifyPdfAgainstCloudProgrammes({...pdf,code:"NOTTHIS"},[route]).status,"not-found");
assert.equal(verifyPdfAgainstCloudProgrammes({...pdf,nights:2},[route]).status,"not-found");
assert.equal(verifyPdfAgainstCloudProgrammes({...pdf,days:[{...pdf.days[0],overnightCity:"Indore"},pdf.days[1]]},[route]).status,"not-found");
assert.equal(verifyPdfAgainstCloudProgrammes({...pdf,days:[pdf.days[0],{...pdf.days[1],route:"Ujjain → Bhopal"}]},[route]).status,"not-found");
assert.equal(verifyPdfAgainstCloudProgrammes({...pdf,importIdentity:""},[route]).status,"not-found");
const numbered={...pdf,importIdentity:"crm-pdf-review:qry-778"};
const otherQuote={
 query_id:"QRY-778",draft_snapshot:{query_type:"Brochure"},
 brochure_source:{programme_id:"another-id"},
} as SavedQuote;
assert.equal(verifyPdfAgainstCloudProgrammes(numbered,[route],[otherQuote]).status,"not-found",
  "A real printed quotation identity must never contradict its saved Programme.");
const matchingQuote={
 ...otherQuote,brochure_source:{programme_id:route.programme_id},
} as SavedQuote;
assert.equal(verifyPdfAgainstCloudProgrammes(numbered,[route],[matchingQuote]).status,"matched");
const localMatches=findUnverifiedPdfProgrammeHints(pdf,[savedProgrammeFromCloud(route)]);
assert.deepEqual(localMatches,[{id:route.programme_id,code:"EMPMAH02",name:"Mahakaal Darshan"}]);
assert.equal(findUnverifiedPdfProgrammeHints(pdf,[{...savedProgrammeFromCloud(route),status:"Archived"}]).length,0);
const cities=[{id:"city-idr",name:"Indore"},{id:"city-ujj",name:"Ujjain"},{id:"city-bho",name:"Bhopal"}];
const brochureDraft = {
  query_type:"Brochure",nights:1,program_id:route.programme_id,program_code:"EMPMAH02",
  program_name:"Mahakaal Darshan",program_mode:"existing",
  tour_start_city:"city-idr",departure_city:"city-idr",
  routing:[
    {day:1,from_city:"city-idr",to_city_ids:["city-ujj"],city_id:"city-ujj",overnight:true},
    {day:2,from_city:"city-ujj",to_city_ids:["city-idr"],city_id:"city-idr",overnight:false},
  ],
} as unknown as QuoteDraft;
const brochureQuote = {
  draft_snapshot:brochureDraft,
  brochure_source:{
    programme_id:route.programme_id,programme_code:"EMPMAH02",
    programme_name:"Mahakaal Darshan",pax_min:1,pax_max:20,
  },
} as SavedQuote;
assert.deepEqual(findBrochureCostingSourceHints(pdf,[brochureQuote],[],cities),[
  {id:route.programme_id,code:"EMPMAH02",name:"Mahakaal Darshan",origin:"Saved Brochure Costing"},
]);
const legacyBrochureQuote = { ...brochureQuote,brochure_source:undefined } as SavedQuote;
assert.deepEqual(findBrochureCostingSourceHints(pdf,[legacyBrochureQuote],[],cities),[
  {id:route.programme_id,code:"EMPMAH02",name:"Mahakaal Darshan",origin:"Saved Brochure Costing"},
]);
const draftRecord={wizard_state:brochureDraft} as DraftRecord;
assert.deepEqual(findBrochureCostingSourceHints(pdf,[],[draftRecord],cities),[
  {id:route.programme_id,code:"EMPMAH02",name:"Mahakaal Darshan",origin:"Brochure Costing Draft"},
]);
const newProgrammeBrochureDraft = {
  ...brochureDraft, program_mode:"new",program_name:"Old Template Name",
  program_code:"OLDPROG",new_program_name:"Mahakaal Darshan",
  new_program_code:"EMPMAH02",program_id:undefined,
} as QuoteDraft;
assert.deepEqual(findBrochureCostingSourceHints(pdf,[],
  [{wizard_state:newProgrammeBrochureDraft} as DraftRecord],cities),[
  {id:undefined,code:"EMPMAH02",name:"Mahakaal Darshan",origin:"Brochure Costing Draft"},
]);
const wrongDraft={...brochureDraft,routing:[
  brochureDraft.routing[0],
  {...brochureDraft.routing[1],to_city_ids:["city-bho"]},
]} as QuoteDraft;
assert.deepEqual(findBrochureCostingSourceHints(pdf,[{...brochureQuote,draft_snapshot:wrongDraft}],[],cities),[],
  "Do not infer code/name from a different day-wise Brochure route");
assert.deepEqual(findBrochureCostingSourceHints({...pdf,title:"A different tour"},[brochureQuote],[],cities),[],
  "Saved Brochure title must match the printed PDF.");
assert.deepEqual(findBrochureCostingSourceHints({...pdf,importIdentity:""},[brochureQuote],[],cities),[],
  "Only a genuine CRM Brochure PDF can recover Brochure programme hints.");
console.log("PASS: PDF links only the exact unique active saved Cloud Programme; route/name/overnight/duration/quote hash conflicts and ambiguities blocked; price reference unchanged.");
