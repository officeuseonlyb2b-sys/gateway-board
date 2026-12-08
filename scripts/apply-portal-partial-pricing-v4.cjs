// Conflict-aware three-way merge for partial-pricing feature into custom CRM.
const fs=require("node:fs"),path=require("node:path"),os=require("node:os"),cp=require("node:child_process");
const base="origin/fix/itinerary-pdf-source-pricing-review-20261208";
const target="origin/feature/partial-portal-pricing-20261208";
const files=[
"src/lib/brochures-store.ts",
"src/lib/itinerary-from-costing.ts",
"src/lib/itinerary-costing-upload.ts",
"src/routes/_authenticated/brochures/itineraries.tsx",
"supabase/functions/_shared/portal-publication.ts",
"supabase/functions/_shared/portal-snapshot.ts",
"supabase/functions/publish-portal-package/index.ts",
"supabase/functions/portal-public-packages/index.ts",
"scripts/test-portal-partial-pricing.ts"];
const show=(ref,p)=>{try{return cp.execFileSync("git",["show",ref+":"+p],{encoding:"utf8",maxBuffer:16*1024*1024,stdio:["ignore","pipe","pipe"]})}catch{return null}};

function patchBrochures(local,baseText,newText){
  // Four bounded replacements, never a whole-file overwrite.
  const extract=(content,start,end)=>{
    const a=content.indexOf(start);
    if(a<0||content.indexOf(start,a+1)>=0)throw Error("STOP: Ambiguous brochure segment start: "+start.slice(0,40));
    const b=content.indexOf(end,a+start.length);
    if(b<0)throw Error("STOP: Missing brochure segment end: "+end.slice(0,40));
    return content.slice(a,b);
  };
  const blocks=[
    ['  if (quote.costing_complete !== true) reasons.push("Not finalised");','  // Missing rate combinations may be sold as Price on Request','  if (\n    !source?.validity_from'],
    ['  const rows = quote.rate_sheet_rows || [];','  // Missing pax/transport/hotel rate combinations are recorded','  return { eligible: reasons.length === 0, reasons };'],
    ['  // Preserve unresolved snapshot issues:','  // Missing rate combinations are availability notices, not validation failures.','  const at = new Date().toISOString();'],
    ['  if (\n    status === "Published" &&','  if (\n    status === "Published" &&','  const next = { ...record, status, updated_at:']
  ];
  let updated=local.replace(/\r\n/g,"\n");
  const previous=baseText.replace(/\r\n/g,"\n");
  const desired=newText.replace(/\r\n/g,"\n");
  for(const [oldStart,newStart,end] of blocks){
    const oldBlock=extract(previous,oldStart,end),newBlock=extract(desired,newStart,end);
    if(updated.includes(newBlock))continue;
    if(updated.split(oldBlock).length!==2)
      throw Error("STOP: Custom Brochure business logic differs in "+oldStart.slice(0,55)+". No files changed.");
    updated=updated.replace(oldBlock,newBlock);
  }
  const oldLine="    coverage_warnings: source.rate_coverage_gaps ?? [],";
  const newLine=extract(desired,"    coverage_warnings: ","\n    created_at:").trimEnd();
  if(!updated.includes(newLine)){
    if(updated.split(oldLine).length!==2)
      throw Error("STOP: Custom coverage warnings differ; no files changed.");
    updated=updated.replace(oldLine,newLine);
  }
  return local.includes("\r\n")?updated.replace(/\n/g,"\r\n"):updated;
}

function patchCostingItinerary(local,baseText,newText){
  // Function-scoped updates: preserve custom conditions, error messages and routing.
  // Do NOT make substring-wide changes to this customized CRM module.
  let result=local;
  const helperStart='/** Partial-price Brochures still require a finalised, immutable source quote and real saved routing. */';
  const functionStart='export function isPortalBrochureCostingLink(';
  const i=newText.indexOf(helperStart),j=newText.indexOf(functionStart,i);
  if(i<0||j<=i)throw Error("STOP: Reviewed partial-price guard is missing.");
  const helper=newText.slice(i,j);
  if(!result.includes('export function isFinalizedBrochureRouting(')){
    if(result.split(functionStart).length!==2)
      throw Error("STOP: Portal Brochure link declaration is not unique.");
    result=result.replace(functionStart,helper+functionStart);
  }
  const segments=[
    ['export function isPortalBrochureCostingLink(', 'export function matchingCompletedCostingProgramme('],
    ['export function itineraryFromCompletedCosting(', '  const draft = quote.draft_snapshot;']
  ];
  for(const [from,to]of segments){
    const begin=result.indexOf(from),end=result.indexOf(to,begin+from.length);
    if(begin<0||end<=begin||result.indexOf(from,begin+from.length)>=0)
      throw Error("STOP: Existing costing function boundaries changed: "+from);
    const block=result.slice(begin,end);
    if(block.includes('isFinalizedBrochureRouting(quote)'))continue;
    const predicate=/\bisCompletedItineraryCosting\s*\(\s*quote\s*\)/g;
    const hits=[...block.matchAll(predicate)];
    if(hits.length!==1)
      throw Error("STOP: Expected one existing completed-costing guard in "+from+"; found "+hits.length+". No files changed.");
    const changed=block.replace(predicate,'isFinalizedBrochureRouting(quote)');
    result=result.slice(0,begin)+changed+result.slice(end);
  }
  return result;
}
function patchCostingUpload(local,baseText,newText){
  let result=local;
  if(result.includes("isFinalizedBrochureRouting")&&!result.includes("isCompletedItineraryCosting"))return result;
  const oldImport='import { isCompletedItineraryCosting } from "@/lib/itinerary-from-costing";';
  const newImport='import { isFinalizedBrochureRouting } from "@/lib/itinerary-from-costing";';
  if(!result.includes(oldImport)&&!result.includes(newImport))
    throw Error("STOP: Local completed costing uploader uses different validation logic.");
  result=result.replace(oldImport,newImport);
  result=result.replace(/\bisCompletedItineraryCosting\(/g,"isFinalizedBrochureRouting(");
  if(result.includes("isCompletedItineraryCosting"))
    throw Error("STOP: Old completed-costing guard remains in uploader; no files changed.");
  return result;
}

function patchItineraryUi(local,baseText,newText){
  const oldImport=baseText.split("\n").find(x=>x.includes('from "@/lib/itinerary-from-costing"'));
  const newImport=newText.split("\n").find(x=>x.includes('from "@/lib/itinerary-from-costing"'));
  if(!oldImport || !newImport)throw Error("STOP: Itinerary import declaration unavailable.");
  let c=local;
  if(!c.includes("isFinalizedBrochureRouting")){
    const importRe=/^import \{[^\n]+\} from "@\/lib\/itinerary-from-costing";/m;
    const match=c.match(importRe);
    if(!match)throw Error("STOP: Custom itinerary import declaration differs.");
    c=c.replace(importRe,match[0].replace(/ \} from/,', isFinalizedBrochureRouting } from'));
  }
  const pairs=[
    ['quotes.filter(isCompletedItineraryCosting)','quotes.filter(isFinalizedBrochureRouting)'],
    ['if (linkedPricingCoverage?.readiness !== "Ready") { toast.error("Published pricing coverage must be complete before publishing."); return; }',
     'if (linkedPricingVersion.validation_errors.length) { toast.error("Resolve invalid Brochure pricing entries before publishing. Missing hotel/category prices may remain unavailable."); return; }'],
    ['if (linkedPricingCoverage?.readiness !== "Ready") return toast.error("Complete the saved Brochure pricing coverage before submission.");',
     'if (linkedPricingVersion.validation_errors.length) return toast.error("Resolve invalid pricing entries first. Missing hotel-category prices can remain Price Not Available.");']
  ];
  for(const [from,to]of pairs){
    if(c.includes(to))continue;
    if(c.split(from).length!==2)throw Error("STOP: Existing itinerary guard differs ("+from.slice(0,45)+").");
    c=c.replace(from,to);
  }
  return c;
}

const temp=fs.mkdtempSync(path.join(os.tmpdir(),"crm-partial-pricing-"));
const changes=[];
try {
 for(const p of files){
   const next=show(target,p);
   if(next===null)throw Error("STOP: Feature branch file missing: "+p);
   const local=fs.existsSync(p)?fs.readFileSync(p,"utf8"):null;
   let old=show(base,p);
   if(old===null && p.endsWith("portal-public-packages/index.ts"))old=show("origin/integration/vps-portal-public-reader",p);
   if(local===next)continue;
   if(local===null){
     if(old!==null && !p.endsWith("portal-public-packages/index.ts"))throw Error("STOP: Your local CRM lacks an existing file: "+p);
     changes.push({p,old:null,next});
     continue;
   }
   if(local===old){changes.push({p,old:local,next});continue}
   if(old===null){
     if(p.endsWith("portal-public-packages/index.ts") && local.includes('"reviewFlags",') && !local.includes('"reviewFlags", "pricingAvailability",')){
       changes.push({p,old:local,next:local.replace('"reviewFlags",','"reviewFlags", "pricingAvailability",')});
       continue;
     }
     throw Error("STOP: Existing custom file has no safe merge base: "+p);
   }
   const suffix=String(changes.length);
   const localTemp=path.join(temp,"local"+suffix),baseTemp=path.join(temp,"base"+suffix),newTemp=path.join(temp,"new"+suffix);
   fs.writeFileSync(localTemp,local);fs.writeFileSync(baseTemp,old);fs.writeFileSync(newTemp,next);
   const merged=cp.spawnSync("git",["merge-file","--stdout",localTemp,baseTemp,newTemp],{encoding:"utf8",maxBuffer:16*1024*1024});
   if(merged.status!==0 || /^(<<<<<<< |=======|>>>>>>> )/m.test(merged.stdout||"")){
     const resolved=p==="src/lib/brochures-store.ts"
       ? patchBrochures(local,old,next)
       : p==="src/lib/itinerary-from-costing.ts"
         ? patchCostingItinerary(local,old,next)
         : p==="src/lib/itinerary-costing-upload.ts"
           ? patchCostingUpload(local,old,next)
           : p==="src/routes/_authenticated/brochures/itineraries.tsx"
             ? patchItineraryUi(local,old,next)
             : null;
     if(resolved===null)
       throw Error("STOP: Local edits need manual review in "+p+"; no files changed.");
     changes.push({p,old:local,next:resolved});
     console.log("PASS: Preserved local customizations while applying targeted changes in "+p);
   }else{
     changes.push({p,old:local,next:merged.stdout});
   }
 }
 if(!changes.length){console.log("PASS: Partial pricing changes already present.");process.exit(0)}
 const backup=".crm-partial-pricing-backup-"+new Date().toISOString().replace(/[:.]/g,"-");
 fs.mkdirSync(backup);
 // Stage every backup before touching working files.
 for(const {p,old}of changes){
   const save=path.join(backup,p);fs.mkdirSync(path.dirname(save),{recursive:true});
   if(old!==null)fs.writeFileSync(save,old,"utf8");
 }
 const written=[];
 try {
   for(const {p,next}of changes){fs.mkdirSync(path.dirname(p),{recursive:true});fs.writeFileSync(p,next,"utf8");written.push(p)}
 }catch(err){
   for(const p of written){const save=path.join(backup,p);if(fs.existsSync(save))fs.copyFileSync(save,p);else fs.rmSync(p,{force:true})}
   throw err;
 }
 console.log("PASS: Partial pricing code merged into local CRM; existing uncommitted edits preserved.");
 console.log("BACKUP:",backup);
 console.log("Changed:",changes.map(x=>x.p).join(", "));
}catch(err){console.error(err.message);process.exitCode=1}
finally{fs.rmSync(temp,{recursive:true,force:true})}
