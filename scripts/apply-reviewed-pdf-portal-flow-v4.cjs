// CRM PDF Brochure review → independent approval integration.
// Three-way, all-or-nothing: does not reset/checkout/stage/deploy, and keeps
// local edits unless Git cannot merge the changed lines without a conflict.
const fs=require("node:fs"),path=require("node:path"),os=require("node:os"),cp=require("node:child_process");
const base="origin/fix/pdf-matrix-276-price-fragments-20261208";
const feature="origin/feature/pdf-brochure-authoritative-publish-review-20261208";
const git=(args)=>cp.execFileSync("git",args,{encoding:"utf8",maxBuffer:30*1024*1024,stdio:["ignore","pipe","pipe"]});
const normal=(s)=>s.replace(/\r\n/g,"\n");
function content(ref,file){return git(["show",ref+":"+file]);}

/** Applies feature changes only at unique semantic anchors. Does not delete
 * local customisations in PDF import, brochure lookup or manual editor UI. */
function safeMergeItineraryRoute(local, featureText) {
  let output = local;
  const fail = (why) => { throw Error("STOP: Cannot safely merge itinerary UI: " + why + "; NO files changed."); };
  const unique = (s, term, name) => {
    const i = s.indexOf(term);
    if (i < 0 || s.indexOf(term, i + term.length) >= 0) fail(name + " anchor missing or repeated");
    return i;
  };
  const snippet = (from, to, name) => {
    const i = unique(featureText, from, name + " start");
    const j = featureText.indexOf(to, i + from.length);
    if (j < 0) fail(name + " end missing");
    return featureText.slice(i, j);
  };
  const before = (term, piece, name) => {
    const i = unique(output, term, name);
    output = output.slice(0, i) + piece + output.slice(i);
  };
  const after = (term, piece, name) => {
    const i = unique(output, term, name) + term.length;
    output = output.slice(0, i) + piece + output.slice(i);
  };
  for (const pair of [
    ["createPdfBrochureReviewCandidate", "pdf-brochure-pricing-review"],
    ["preparePdfBrochurePricingReview", "pdf-brochure-pricing-review"],
    ["saveServerConfirmedPdfBrochureVersion", "brochures-store"],
    ["persistReviewedPdfBrochureVersion", "portal-publication"],
  ]) {
    const symbol=pair[0], library=pair[1];
    const imported=output.split("\n").some(line=>line.startsWith("import ") && line.includes(symbol));
    if(!imported) before("export const Route =", 'import { ' + symbol + ' } from "@/lib/' + library + '";\n', "new " + symbol + " import");
  }
  const states = snippet("  const [pdfSourceFile, setPdfSourceFile] =", "  const [tab, setTab]", "source file state");
  if (!output.includes("const [pdfSourceFile, setPdfSourceFile]"))
    after("  const [savingPdfRouting, setSavingPdfRouting] = useState(false);", "\n" + states.trimEnd(), "review state");
  const memo = snippet("  const pdfPriceReview = useMemo(() => {", "  const publishedPricingVersions", "price review memo");
  if(!output.includes("const pdfPriceReview = useMemo(")) {
    const line=output.split("\n").find(line=>line.includes("const pdfSavedBrochureMatches = useMemo("));
    if(!line) fail("matching PDF Brochure state");
    after(line, "\n" + memo.trimEnd(), "pricing review memo");
  }
  const within = (begin,end,marker,addition,name) => {
    const start=unique(output,begin,name+" start");
    const stop=output.indexOf(end,start+begin.length);
    if(stop<0)fail(name+" end");
    const block=output.slice(start,stop);
    if(block.includes(addition.trim()))return;
    if(!block.includes(marker))fail(name+" insertion line");
    output=output.slice(0,start)+block.replace(marker,marker+addition)+output.slice(stop);
  };
  within("  const startNew = () => {","  const openRecord =",
    "    setPdfImportSummary(null);", "\n    setPdfSourceFile(null);\n    setPdfPricingReviewed(false);", "new itinerary cleanup");
  within("  const openRecord = (","  const focusRecord =",
    "    setPdfImportSummary(null);", "\n    setPdfSourceFile(null);\n    setPdfPricingReviewed(false);", "open itinerary cleanup");
  within("  const handlePdfCosting = async (","  const saveReviewedPdfRouting =",
    "      setPdfImportSummary(parsed);", "\n      setPdfSourceFile(file);\n      setPdfPricingReviewed(false);", "PDF import source");

  for(const pair of [
    ["programme.id","programme.code"],
    ["draft.programme.id","draft.programme.code"],
  ]) {
    const statement="code: record.code.trim() || "+pair[1];
    if(output.includes(statement))continue;
    const start=unique(output,"  const saveReviewedPdfRouting =","routing code handler");
    const end=output.indexOf("  const uploadCompletedCosting",start);
    if(end<0)fail("routing handler end");
    const source=output.slice(start,end);
    const candidates=source.split("\n").filter(line=>line.trim()==="programmeId: "+pair[0]+",");
    if(!candidates.length)fail("Programme code reference "+pair[0]);
    const lengths=candidates.map(line=>line.match(/^\s*/)[0].length);
    const shortest=Math.min(...lengths);
    const matching=candidates.filter(line=>line.match(/^\s*/)[0].length===shortest);
    if(matching.length!==1)fail("Ambiguous canonical Programme ID "+pair[0]);
    const line=matching[0],indent=line.match(/^\s*/)[0],i=source.indexOf(line);
    output=output.slice(0,start+i)+indent+statement+",\n"+output.slice(start+i);
  }

  const handler=snippet("  /** Convert original PDF pricing into a server-authored Ready for Review",
    "  const uploadCompletedCosting", "PDF pricing submit handler");
  if(!output.includes("  const submitPdfBrochurePricing = async"))
    before("  const uploadCompletedCosting",handler,"PDF pricing submit insert");

  if(!output.includes("Save PDF Brochure Pricing for Independent Approval")){
    // Local CRM can have a completely redesigned or removed saved Brochure
    // matching panel. Never depend on Step 3's exact heading/fallback copy.
    // Anchor to the existing Linked Brochure Costing FIELD only, and insert an
    // independent sibling that does not replace or modify local JSX children.
    const matches=[...output.matchAll(/<Field\b[^\n>]*label="Linked Brochure Costing[^"\n]*"[^\n>]*>/g)];
    if(matches.length!==1)
      fail("Unable to locate a unique Linked Brochure Costing Field; custom CRM remains unchanged");
    const fieldStart=matches[0].index,fieldEnd=output.indexOf("</Field>",fieldStart);
    if(fieldEnd<0 || fieldEnd-fieldStart>9000)
      fail("Linked Brochure Costing Field boundary changed; custom CRM remains unchanged");
    const form=snippet('                    <div className="mt-2 space-y-2 rounded border border-amber-200 bg-white p-3">',
      "\n                  )}", "PDF pricing review form");
    const panel=[
      '',
      '              {record.importIdentity?.startsWith("crm-pdf-review:") && record.programmeId && !record.brochureVersionId && (',
      '                <div className="md:col-span-6 rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs">',
      '                  <strong className="text-amber-900">Step 3 — Verify imported PDF Brochure Pricing</strong>',
      form,
      '                </div>',
      '              )}',
      ''
    ].join("\n");
    const at=fieldEnd+"</Field>".length;
    output=output.slice(0,at)+panel+output.slice(at);
  }

  if(!output.includes("queueSnapshot.pdfSource")){
    const review=snippet("{queueSnapshot.pdfSource && <div","</div>}<pre","approver private evidence");
    after('<p className="text-[10px] font-semibold">Authoritative server snapshot</p>',
      review+"</div>}","original source evidence");
  }
  for(const expected of [
    "const [pdfSourceFile, setPdfSourceFile]", "const pdfPriceReview = useMemo(",
    "const submitPdfBrochurePricing = async",
    "Save PDF Brochure Pricing for Independent Approval","queueSnapshot.pdfSource",
    "code: record.code.trim() || programme.code","code: record.code.trim() || draft.programme.code",
  ])if(!output.includes(expected))fail("post-merge check "+expected);
  return output;
}


function safelyAugmentPublicHotelAvailability(local, target, ancestor) {
  const oldMarker='  const categories = ["3 Star", "4 Star", "5 Star"];';
  const featureMarker='  const canonicalCategory = (label: string) => {';
  const endMarker="\n  return { schemaVersion: 1, pricingAvailability,";
  const oldStart=ancestor.indexOf(oldMarker),oldEnd=ancestor.indexOf(endMarker,oldStart);
  const newStart=target.indexOf("  const normalise = (category: string)",target.indexOf("export function publicPayload("));
  const newEnd=target.indexOf(endMarker,newStart);
  if(oldStart<0||oldEnd<0||newStart<0||newEnd<0)
    throw Error("STOP: Upstream hotel category anchors changed; NO files changed.");
  const originalSection=ancestor.slice(oldStart,oldEnd);
  const featureSection=target.slice(newStart,newEnd);
  if(local.includes(featureMarker) && local.includes("Excellent Budget") && local.includes("3 Star Deluxe"))
    return local;
  if(local.split(originalSection).length===2 && !local.includes("const canonicalCategory =")){
    return local.replace(originalSection,featureSection);
  }
  const fnName='export function publicPayload(';
  if(!local.includes(fnName)||local.indexOf(fnName)!==local.lastIndexOf(fnName)){
    console.log("NOTE: Custom Portal payload retained; hotel category labels require separate review.");
    return local;
  }
  const start=local.indexOf(fnName),body=local.slice(start);
  const originalReturn='return { schemaVersion: 1, pricingAvailability,';
  if(!body.includes('const scenarios =')||!body.includes('const pricingAvailability =')||
     body.split(originalReturn).length!==2){
    console.log("NOTE: Custom Portal pricing retained without modification; category labels require later review.");
    return local;
  }
  if(local.includes("const reviewedHotelCategoryAvailability ="))return local;
  const helperCode="  // Final category labels derive from the real verified per-person scenarios.\n  // They never expose prices. Missing categories are Price Not Available.\n  const checkedHotelCategory = (label: string) => {\n    const value = label.toLowerCase().replace(/[^a-z0-9]/g, \"\");\n    if (value.includes(\"excellentbudget\")) return \"Excellent Budget\";\n    if (value.includes(\"3stardeluxe\")) return \"3 Star Deluxe\";\n    if (value.includes(\"3star\")) return \"3 Star\";\n    if (value.includes(\"4star\")) return \"4 Star\";\n    if (value.includes(\"5star\")) return \"5 Star\";\n    return label.trim();\n  };\n  const availableReviewedHotelCategories = new Set(scenarios\n    .filter(s => Number.isFinite(Number(s.price_per_person)) && Number(s.price_per_person) > 0 &&\n      s.pax && s.occupancy && s.accommodation_option_id)\n    .map(s => checkedHotelCategory(String(s.hotel_category || \"\"))).filter(Boolean));\n  const categoryNamesForPublicReview = [...new Set([\n    \"Excellent Budget\", \"3 Star\", \"3 Star Deluxe\", \"4 Star\", \"5 Star\",\n    ...scenarios.map(s => checkedHotelCategory(String(s.hotel_category || \"\"))).filter(Boolean),\n    ...(Array.isArray(pricingAvailability.hotelCategories)\n      ? pricingAvailability.hotelCategories.map(s => String(s.category || \"\")).filter(Boolean) : []),\n  ])];\n  const reviewedHotelCategoryAvailability = categoryNamesForPublicReview.map(category => ({\n    category,\n    available: availableReviewedHotelCategories.has(category),\n    label: availableReviewedHotelCategories.has(category)\n      ? \"Price available after agent verification\" : \"Price Not Available\",\n  }));\n";
  const replacement='return { schemaVersion: 1, pricingAvailability: { ...pricingAvailability, hotelCategories: reviewedHotelCategoryAvailability },';
  const result=body.replace(originalReturn,helperCode+'  '+replacement);
  return local.slice(0,start)+result;
}

const planned=[],temporary=fs.mkdtempSync(path.join(os.tmpdir(),"crm-pdf-review-merge-"));
try{
  const status=git(["diff","--name-status",base,feature]).trim().split(/\r?\n/).filter(Boolean);
  if(!status.length){console.log("PASS: No feature differences remain.");process.exit(0);}
  for(const line of status){
    const [kind,file]=line.split("\t");
    if(!file||!/^(A|M)$/.test(kind))throw Error("STOP: Unsupported change "+line+"; nothing written.");
    const target=normal(content(feature,file));
    const previous=fs.existsSync(file)?fs.readFileSync(file,"utf8"):null;
    if(kind==="A"){
      if(previous!==null && normal(previous)!==target)
        throw Error("STOP: New feature path already has local custom data: "+file+"; nothing written.");
      if(previous===null)planned.push({file,previous,next:target});
      continue;
    }
    if(previous===null)throw Error("STOP: Existing CRM path is missing: "+file+"; nothing written.");
    const old=normal(previous),ancestor=normal(content(base,file));
    if(old===target)continue;
    let merged=target;
    if(old!==ancestor){
      const currentPath=path.join(temporary,"local.txt");
      const basePath=path.join(temporary,"base.txt");
      const targetPath=path.join(temporary,"feature.txt");
      fs.writeFileSync(currentPath,old);
      fs.writeFileSync(basePath,ancestor);
      fs.writeFileSync(targetPath,target);
      try { merged=cp.execFileSync("git",["merge-file","-p","--diff3",currentPath,basePath,targetPath],{encoding:"utf8",maxBuffer:30*1024*1024,stdio:["ignore","pipe","pipe"]}); }
      catch(error) {
        if (file === "src/routes/_authenticated/brochures/itineraries.tsx") {
          merged = safeMergeItineraryRoute(old, target);
          console.log("SAFE: Applied only checked PDF review additions to locally customised itinerary UI.");
        } else if (file === "supabase/functions/_shared/portal-publication.ts") {
          merged = safelyAugmentPublicHotelAvailability(old, target, ancestor);
          console.log("SAFE: Preserved local public Portal projection.");
        } else {
          throw Error("STOP: Local custom changes require a human three-way merge in "+file+
            "; NO files were changed. Review the conflicting source before retrying.");
        }
      }
    }
    if(merged!==old)
      planned.push({file,previous,next:previous.includes("\r\n")?merged.replace(/\n/g,"\r\n"):merged});
  }
  if(!planned.length){console.log("PASS: PDF Brochure review integration is already applied.");process.exit(0);}
  const backup=".crm-reviewed-pdf-publishing-backup-"+new Date().toISOString().replace(/[:.]/g,"-");
  fs.mkdirSync(backup);
  for(const item of planned){
    if(item.previous===null)continue;
    const location=path.join(backup,item.file);
    fs.mkdirSync(path.dirname(location),{recursive:true});
    fs.writeFileSync(location,item.previous,"utf8");
  }
  const written=[];
  try{
    for(const item of planned){
      fs.mkdirSync(path.dirname(item.file),{recursive:true});
      fs.writeFileSync(item.file,item.next,"utf8");
      written.push(item);
    }
  }catch(error){
    for(const item of written.reverse()){
      if(item.previous===null)fs.rmSync(item.file,{force:true});
      else fs.writeFileSync(item.file,item.previous,"utf8");
    }
    throw error;
  }
  console.log("PASS: Reviewed-PDF Brochure integration safely merged into local CRM.");
  console.log("BACKUP:",backup);
  planned.forEach(item=>console.log("UPDATED:",item.file));
  console.log("NEXT: Run the new tests and build locally. Do not deploy or submit production data yet.");
}catch(error){
  console.error(error instanceof Error?error.message:error);
  process.exitCode=1;
}finally{
  fs.rmSync(temporary,{recursive:true,force:true});
}
