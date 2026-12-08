// All-or-nothing guarded local integration for PDF reviewed routing -> Itinerary Master.
// Never checks out, resets, stages, pushes or deploys the user's CRM.
const fs = require("node:fs");
const path = require("node:path");
const cp = require("node:child_process");

const feature = "origin/feature/pdf-reviewed-routing-link-20261208";
const newFiles = ["src/lib/pdf-routing-review.ts", "scripts/test-pdf-reviewed-routing.ts"];
const pdf = "src/lib/itinerary-costing-pdf.ts";
const page = "src/routes/_authenticated/brochures/itineraries.tsx";

function show(ref, file) {
  try {
    return cp.execFileSync("git", ["show", ref + ":" + file], {
      encoding: "utf8", maxBuffer: 20 * 1024 * 1024,
      stdio: ["ignore", "pipe", "ignore"],
    });
  } catch { return null; }
}
function replaceOnce(current, oldValue, newValue, context) {
  if (current.includes(newValue)) return current;
  if (!oldValue || current.split(oldValue).length !== 2)
    throw Error("STOP: Local customization differs at " + context + "; no files changed.");
  return current.replace(oldValue, newValue);
}
function extract(text, start, end, name) {
  const a = text.indexOf(start);
  if (a < 0 || text.indexOf(start, a + start.length) >= 0)
    throw Error("STOP: Cannot find unique " + name + " start anchor.");
  const b = text.indexOf(end, a + start.length);
  if (b < 0) throw Error("STOP: Cannot find " + name + " end anchor.");
  return text.slice(a, b);
}
function alterPdf(local, next) {
  // Preserve the entire existing PDF day-city implementation. Normalize only
  // the returned import data; this is compatible with customized parsing.
  let result = local;
  const importLine='import { normalizePdfImportedRouteFields } from "@/lib/pdf-routing-review";';
  if (!/import\s*\{[^}]*\bnormalizePdfImportedRouteFields\b[^}]*\}\s*from\s*["']@\/lib\/pdf-routing-review["']/.test(result)) {
    const anchor=/^import\s+\{\s*readLandServiceDays\s*\}\s+from\s+["']@\/lib\/pdf-land-service-mapping["'];?\s*$/m;
    const matched=result.match(anchor);
    if(!matched)throw Error("STOP: Cannot identify PDF parser imports; no files changed.");
    result=result.replace(anchor,matched[0]+"\n"+importLine);
  }
  const fn='export function parseBrochureCostingPdfFragments(';
  const nextFn='export async function parseBrochureCostingPdf(';
  const start=result.indexOf(fn),end=result.indexOf(nextFn,start);
  if(start<0||end<=start||result.indexOf(fn,start+fn.length)>=0)
    throw Error("STOP: PDF fragment parser function is missing or ambiguous; no files changed.");
  const prefix=result.slice(0,start),body=result.slice(start,end),suffix=result.slice(end);
  if(body.includes("normalizePdfImportedRouteFields(data)"))return result;
  const re=/\breturn\s*\{\s*data\s*,\s*warnings\s*,\s*sourceQuery\s*:\s*quoteNumber\s*,\s*reviewRequired\s*:\s*true\s*,\s*fileName\s*\}\s*;/g;
  if([...body.matchAll(re)].length!==1)
    throw Error("STOP: Customized PDF parser return shape needs review; no files changed.");
  return prefix+body.replace(re,'return { data: normalizePdfImportedRouteFields(data), warnings, sourceQuery: quoteNumber, reviewRequired: true, fileName };')+suffix;
}
function alterPage(local, next) {
  let result = local;
  const enrichment='import { enrichPdfItineraryFromTourMaster } from "@/lib/pdf-tour-master-enrichment";';
  const newImports=[
    'import { reviewedPdfProgramme } from "@/lib/pdf-routing-review";',
    'import { listCloudRoutings, syncRoutingToCloud, toCloudProgramme } from "@/lib/crm-routing-registry";'
  ];
  if (!result.includes(newImports[0]))
    result=replaceOnce(result,enrichment,enrichment+"\n"+newImports.join("\n"),"Itinerary routing imports");
  // The existing Itinerary Master refresh is user-customized; leave it intact.
  // The reviewed-PDF routing action itself checks the authoritative Cloud
  // registry for duplicate codes, reuses exact routes, and populates the local
  // Programme state only after an explicit user review.
  result=replaceOnce(result,
    'import { reviewedPdfProgramme } from "@/lib/pdf-routing-review";',
    'import { exactSavedBrochuresForPdf, reviewedPdfProgramme } from "@/lib/pdf-routing-review";',
    "Saved Brochure PDF matching import");
  const hookAnchor='  const portalBrochureEligible = isPortalBrochureCostingLink(record, selectedQuote, linkedPricingVersion);';
  const hookLine='  const pdfSavedBrochureMatches = useMemo(() => exactSavedBrochuresForPdf(record, selectedProgramme, quotes, brochures, db.cities), [record, selectedProgramme, quotes, brochures, db.cities]);';
  if (!result.includes(hookLine))
    result=replaceOnce(result,hookAnchor,hookAnchor+"\n"+hookLine,"exact saved Brochure matches");
  const state='  const [pdfLoading, setPdfLoading] = useState(false);';
  const newState='  const [pdfProgrammeCode, setPdfProgrammeCode] = useState("");\n  const [savingPdfRouting, setSavingPdfRouting] = useState(false);';
  if (!result.includes('const [pdfProgrammeCode, setPdfProgrammeCode]'))
    result=replaceOnce(result,state,state+"\n"+newState,"PDF routing review state");
  // Reset is an independent hook, not a textual edit to customized new/open handlers.
  const identityRef='  const appliedSearchRef = useRef("");';
  const resetEffect='  // Reset temporary Programme Code when moving between PDF imports/itineraries.\n  // Do not depend on the user\'s customized new-itinerary/open-record handlers.\n  useEffect(() => {\n    setPdfProgrammeCode("");\n  }, [record.id, record.importIdentity]);';
  if (!result.includes('setPdfProgrammeCode("");\n  }, [record.id, record.importIdentity]'))
    result=replaceOnce(result,identityRef,identityRef+"\n"+resetEffect,"PDF Programme identity reset hook");
  // A same-query re-upload keeps the same ID. Clear its temporary Code at PDF
  // import completion, without depending on adjacent custom UI statements.
  if (!/setPdfImportSummary\(parsed\);\s*setPdfProgrammeCode\(""\)/.test(result)){
    const importReset=/^([ \t]*)setPdfImportSummary\(parsed\);[ \t]*$/gm;
    const matches=[...result.matchAll(importReset)];
    if (matches.length===1){
      result=result.replace(importReset,(line,indent)=>line+"\n"+indent+'setPdfProgrammeCode("");');
    }else{
      console.warn("WARN: Custom PDF import completion differs; identity-based Code reset is still installed.");
    }
  }
  const handleStart='  /** A verified PDF route may become a canonical routing only through an';
  const uploadStart='  const uploadCompletedCosting = async (file?: File) => {';
  const handler=extract(next,handleStart,uploadStart,"reviewed routing handler");
  if (!result.includes('const saveReviewedPdfRouting = async () =>'))
    result=replaceOnce(result,uploadStart,handler+uploadStart,"PDF save-routing action");
  // Extract the reviewed feature panels using their own JSX closing boundary,
  // never a neighbouring customized Field label.
  function reviewedPanel(source, opening, closing, name) {
    const begin=source.indexOf(opening);
    if (begin<0 || source.indexOf(opening,begin+opening.length)!==-1)
      throw Error("STOP: Reviewed "+name+" panel is not unique in the feature branch.");
    const finish=source.indexOf(closing,begin+opening.length);
    if(finish<0)throw Error("STOP: Reviewed "+name+" panel is incomplete.");
    return source.slice(begin,finish+closing.length);
  }
  const exactStart='              {record.importIdentity?.startsWith("crm-pdf-review:") && record.programmeId && !record.brochureVersionId && (';
  const exactPanel=reviewedPanel(next,exactStart,'\n              )}',"Brochure matching");
  if (!result.includes('Step 3 — Match the saved Brochure Costing')) {
    const linkedBrochure=/^([ \t]*)<Field\b[^\n]*\blabel="Linked Brochure Costing \*"[^\n]*>/gm;
    const matches=[...result.matchAll(linkedBrochure)];
    if(matches.length!==1)throw Error("STOP: Unable to find a unique linked Brochure Costing Field; no files changed.");
    const fieldStart=matches[0].index, fieldFinish=result.indexOf('</Field>',fieldStart);
    if(fieldFinish<0 || fieldFinish-fieldStart>7000)throw Error("STOP: Linked Brochure Costing Field boundary changed; no files changed.");
    const at=fieldFinish+'</Field>'.length;
    result=result.slice(0,at)+'\n'+exactPanel+result.slice(at);
  }
  const step2Start='               {record.importIdentity?.startsWith("crm-pdf-review:") && !record.programmeId && (';
  const step2Panel=reviewedPanel(next,step2Start,'\n               )}',"Programme routing");
  if(!result.includes('Step 2 — Review & Save PDF Routing to Itinerary Master')) {
    const linkedProgramme=/^([ \t]*)<Field\b[^\n]*\blabel="Linked Programme"[^\n]*>/gm;
    const matches=[...result.matchAll(linkedProgramme)];
    if(matches.length!==1)throw Error("STOP: Unable to find a unique Linked Programme Field; no files changed.");
    const at=matches[0].index;
    result=result.slice(0,at)+step2Panel+'\n'+result.slice(at);
  }
  return result;
}
const updates=[];
try {
  for(const file of newFiles){
    const target=show(feature,file);
    if(target===null)throw Error("STOP: New feature file is not available: "+file);
    const current=fs.existsSync(file)?fs.readFileSync(file,"utf8"):null;
    if(current===target)continue;
    if(current!==null)throw Error("STOP: File "+file+" already exists and differs; no files changed.");
    updates.push({file,previous:null,next:target});
  }
  for(const file of [pdf,page]){
    const target=show(feature,file);
    if(target===null)throw Error("STOP: Feature file is unavailable: "+file);
    const current=fs.existsSync(file)?fs.readFileSync(file,"utf8"):null;
    if(current===null)throw Error("STOP: Your local CRM is missing "+file);
    const next=current===target?current:
      file===pdf?alterPdf(current,target):alterPage(current,target);
    if(next!==current)updates.push({file,previous:current,next});
  }
  if(!updates.length){console.log("PASS: PDF reviewed-routing changes are already present.");process.exit(0);}
  const backup=".crm-pdf-routing-backup-"+new Date().toISOString().replace(/[:.]/g,"-");
  fs.mkdirSync(backup,{recursive:false});
  for(const change of updates){
    const location=path.join(backup,change.file);
    fs.mkdirSync(path.dirname(location),{recursive:true});
    if(change.previous!==null)fs.writeFileSync(location,change.previous,"utf8");
  }
  const written=[];
  try {
    for(const change of updates){
      fs.mkdirSync(path.dirname(change.file),{recursive:true});
      fs.writeFileSync(change.file,change.next,"utf8");
      written.push(change);
    }
  }catch(error){
    for(const change of written.reverse()){
      if(change.previous===null)fs.rmSync(change.file,{force:true});
      else fs.writeFileSync(change.file,change.previous,"utf8");
    }
    throw error;
  }
  console.log("PASS: PDF routing-review code integrated without replacing local customizations.");
  console.log("BACKUP:",backup);
  for(const change of updates)console.log("UPDATED:",change.file);
}catch(error){
  console.error(error instanceof Error?error.message:error);
  process.exitCode=1;
}
