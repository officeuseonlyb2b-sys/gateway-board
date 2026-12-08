const fs=require("node:fs"),cp=require("node:child_process"),assert=require("node:assert/strict");
const installer=fs.readFileSync("scripts/apply-reviewed-pdf-portal-flow-v4.cjs","utf8");
const start=installer.indexOf("function safelyAugmentPublicHotelAvailability(");
const end=installer.indexOf("\nconst planned=[],temporary=",start);
assert(start>=0 && end>start,"V4 protected availability adapter missing");
const adapt=new Function(installer.slice(start,end)+"\nreturn safelyAugmentPublicHotelAvailability;")();
const show=(ref,p)=>cp.execFileSync("git",["show",ref+":"+p],{encoding:"utf8"});
const p="supabase/functions/_shared/portal-publication.ts";
const ancestor=show("origin/fix/pdf-matrix-276-price-fragments-20261208",p);
const target=show("origin/feature/pdf-brochure-authoritative-publish-review-20261208",p);
const cases=[
  {name:"original public projection",local:ancestor},
  {name:"custom Hotel categories",local:ancestor.replace(
    'const categories = ["3 Star", "4 Star", "5 Star"];',
    'const categories = ["3 Star", "4 Star", "5 Star", "Heritage"];'),keep:'"Heritage"'},
  {name:"custom status",local:ancestor.replace('"partial-or-ready"','"custom-reviewed"'),keep:'"custom-reviewed"'},
  {name:"custom security check",local:ancestor.replace('const i = input.itinerary;',
    '// local extra validation\n  const i = input.itinerary;'),keep:'// local extra validation'},
  {name:"already applied",local:target},
];
for(const example of cases){
 const next=adapt(example.local,target,ancestor);
 assert(next.includes("Excellent Budget") && next.includes("3 Star Deluxe"),"Missing major hotel categories: "+example.name);
 if(example.keep)assert(next.includes(example.keep),"Local custom code was lost: "+example.name);
 assert(next.includes("Price Not Available"),"Missing unpriced category warning: "+example.name);
 assert.equal(adapt(next,target,ancestor),next,"Adapter is not idempotent: "+example.name);
}
console.log("PASS: CRM V4 Portal availability merge preserves custom categories, statuses, security checks and rerun identity.");
