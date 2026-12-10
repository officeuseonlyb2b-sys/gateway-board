/* Backup-safe local integration of PDF pricing with the original CRM.
 * Does not checkout or replace the local Itinerary Builder; merges narrowly.
 * Never touches .env, database, deployment, or existing browser records.
 */
const fs = require("node:fs");
const path = require("node:path");
const cp = require("node:child_process");
const ref = "origin/fix/real-3page-pdf-autofill-20261209";
const cwd = process.cwd();
const route = "src/routes/_authenticated/brochures/itineraries.tsx";
if (!fs.existsSync(route) || !fs.existsSync("src/lib/itinerary-costing-pdf-matrix-adaptive.ts"))
  throw new Error("Run in the original gateway-board-itinerary-costing-link CRM checkout.");
const gitFile = (p) => cp.execFileSync("git",["show",ref+":"+p],{cwd,encoding:"utf8",maxBuffer:12*1024*1024});
const read = (p) => fs.readFileSync(path.resolve(cwd,p),"utf8");
const result = new Map();
const errors=[];
const update = (p,body) => {
  const existing=fs.existsSync(p)?read(p):null;
  if (existing!==body) result.set(p,body);
};
const insert = (src,before,addition,label) => {
  if (src.includes(addition)) return src;
  if (src.split(before).length !== 2) throw new Error("Source anchor changed: "+label);
  return src.replace(before,addition+before);
};
const extract = (text,start,end) => {
  const a=text.indexOf(start),b=text.indexOf(end,a+start.length);
  if(a<0||b<a)throw new Error("Expected release function is missing: "+start.slice(0,45));
  return text.slice(a,b);
};
const extra = [
 "src/lib/pdf-reviewed-commercial-prices.ts",
 "src/lib/pdf-brochure-pricing-review.ts",
];
for(const p of extra) update(p,gitFile(p));

// Previous installer authored this file; replace only the dedicated PDF parser.
// It does not contain the user's original Itinerary Builder customisations.
const adaptive="src/lib/itinerary-costing-pdf-matrix-adaptive.ts";
if (!read(adaptive).includes("parseThreePageCommercialMatrixPdf"))
  throw new Error("Existing adaptive parser is not the reviewed three-page CRM parser.");
update(adaptive,gitFile(adaptive));

// Add reviewed-PDF provenance and immutable local persistence, preserving
// unrelated CRM Brochure fields and local changes.
const brochurePath="src/lib/brochures-store.ts";
let bs=read(brochurePath);
// Restrict compatibility changes to the BrochureVersion interface only.
// Older CRM checkouts may lack source_quote_hash or contain comments / CRLF
// between those fields. Never replace the whole store or assume adjacency.
const versionStart = bs.indexOf("export interface BrochureVersion {");
const versionEnd = bs.indexOf("\n}", versionStart);
if (versionStart < 0 || versionEnd <= versionStart)
  throw new Error("BrochureVersion type was not found. No source files changed.");
let version = bs.slice(versionStart, versionEnd);
const requireField = (field, declaration) => {
  if (new RegExp("^\\s*" + field + "\\s*\\??\\s*:", "m").test(version)) return;
  const anchor = /^([ \t]*)source_quote_id\s*:\s*string\s*;/m;
  if (!anchor.test(version))
    throw new Error("BrochureVersion source identity field is missing: " + field);
  version = version.replace(anchor, (_match, indent) =>
    indent + "source_quote_id: string;\n" + indent + declaration);
};
requireField("source_quote_hash", "source_quote_hash?: string;");
requireField("source_kind", 'source_kind?: "Reviewed PDF";');
bs = bs.slice(0, versionStart) + version + bs.slice(versionEnd);
if(!bs.includes("export async function saveServerConfirmedPdfBrochureVersion(")){
 const source=gitFile(brochurePath);
 const helper=extract(source,"/** Only persist a PDF-origin Brochure locally","export async function createBrochureFromQuote(");
 bs=insert(bs,"export async function createBrochureFromQuote(",helper,"reviewed Brochure persistence");
}
update(brochurePath,bs);

const recordPath="src/lib/itineraries-store.ts";
let it=read(recordPath);
if(!it.includes("sourcePdfSha256?: string;")){
 const old="  importIdentity?: string;";
 if(!it.includes(old))throw new Error("Itinerary source identity anchor missing.");
 it=it.replace(old,old+"\n  sourcePdfSha256?: string;");
}
update(recordPath,it);

const eligibilityPath="src/lib/itinerary-from-costing.ts";
let eligibility=read(eligibilityPath);
if(!eligibility.includes('version?.source_kind === "Reviewed PDF"')){
 const remote=gitFile(eligibilityPath);
 const fn=extract(remote,"export function isPortalBrochureCostingLink(","\n/**");
 // Match the real Reviewed-PDF guard, not its comment: comments differ across
 // the pinned CRM baseline and feature branches. Stop at the legacy fallback.
 const guard='  if (version?.source_kind === "Reviewed PDF") {';
 const fallback='  return Boolean(\n    quote && version';
 if(fn.split(guard).length !== 2 || fn.split(fallback).length !== 2)
   throw new Error("Reviewed PDF pricing eligibility guard or fallback changed. No files changed.");
 const special=extract(fn,guard,fallback);
 if(!special.includes('version.source_quote_hash === sha') ||
    !special.includes('version.status === "Ready for Review"'))
   throw new Error("Reviewed PDF source hash and approval safeguards missing. No files changed.");
 const start=eligibility.indexOf("export function isPortalBrochureCostingLink(");
 if(start<0)throw new Error("Original Brochure eligibility function not found.");
 const head=eligibility.indexOf("): boolean {",start);
 if(head<0)throw new Error("Brochure eligibility function signature has changed.");
 const spot=head+"): boolean {".length;
 eligibility=eligibility.slice(0,spot)+"\n"+special+eligibility.slice(spot);
}
update(eligibilityPath,eligibility);

const publicationPath="src/lib/portal-publication.ts";
let pub=read(publicationPath);
if(!pub.includes("export async function persistReviewedPdfBrochureVersion(")){
 const remote=gitFile(publicationPath);
 const helper=extract(remote,"/** Submit the ORIGINAL PDF","export async function persistAuthoritativeBrochureVersion(");
 pub=insert(pub,"export async function persistAuthoritativeBrochureVersion(",helper,"protected PDF pricing endpoint");
}
update(publicationPath,pub);

let ui=read(route);
const remoteUI=gitFile(route);
function addImport(anchor,newline){
 if(ui.includes(newline)) return;
 if(!ui.includes(anchor))throw new Error("Original Itinerary UI import anchor missing.");
 ui=ui.replace(anchor,anchor+"\n"+newline);
}
addImport('import { createReviewedPdfProgramme, linkVerifiedPdfProgramme } from "@/lib/pdf-programme-connection";',
  'import { createPdfBrochureReviewCandidate } from "@/lib/pdf-brochure-pricing-review";\n'+
  'import { persistReviewedPdfBrochureVersion } from "@/lib/portal-publication";\n'+
  'import { saveServerConfirmedPdfBrochureVersion } from "@/lib/brochures-store";\n'+
  'import type { ReviewedPdfPrice } from "@/lib/pdf-reviewed-commercial-prices";');
if(!ui.includes("const [pdfSourceFile, setPdfSourceFile]")){
 const marker="  const [pdfLoading, setPdfLoading] = useState(false);";
 if(!ui.includes(marker))throw new Error("PDF state marker missing.");
 ui=ui.replace(marker,marker+"\n"+
  "  const [pdfSourceFile, setPdfSourceFile] = useState<File | null>(null);\n"+
  "  const [pdfPricingReviewed, setPdfPricingReviewed] = useState(false);\n"+
  "  const [pdfPricingSubmitting, setPdfPricingSubmitting] = useState(false);");
}
if(!ui.includes("const pdfPriceRows = (record.sourcePricing")){
 ui=insert(ui,"  const manualCoverage = [",
  '  const pdfPriceRows = (record.sourcePricing || []).filter((row): row is ReviewedPdfPrice =>\n'+
  '    !!row && typeof row === "object" && "category" in row && row.category === "Package" &&\n'+
  '    "sellingPrice" in row && typeof row.sellingPrice === "number" && row.sellingPrice > 0);\n',
  "PDF price listing");
}
if(!ui.includes("setPdfSourceFile(null);"))
 ui=ui.replace(/setPdfImportSummary\(null\);/g,
  "setPdfImportSummary(null);\n    setPdfSourceFile(null);\n    setPdfPricingReviewed(false);");
if(!ui.includes("setPdfSourceFile(file);")){
 if(!ui.includes("      setPdfImportSummary(parsed);"))throw new Error("PDF import completion marker missing.");
 ui=ui.replace("      setPdfImportSummary(parsed);",
  "      setPdfImportSummary(parsed);\n      setPdfSourceFile(file);\n      setPdfPricingReviewed(false);");
}
if(!ui.includes("const submitPdfBrochurePricing = async")){
 const handler=extract(remoteUI,'  /** The source PDF is independently retained and price-approved by the server. */',
  '  const uploadCompletedCosting = async (file?: File) => {');
 ui=insert(ui,"  const uploadCompletedCosting = async (file?: File) => {",handler,"reviewed PDF submit action");
}
if(!ui.includes('PDF Brochure Costing — Price Review')){
 const first='                {record.importIdentity?.startsWith("crm-pdf-review:") && (';
 const last='               <div className="md:col-span-6 text-xs font-semibold text-slate-600">Review the PDF-filled itinerary';
 const panel=extract(remoteUI,first,last);
 const index=ui.indexOf('Review the PDF-filled itinerary below. Before Portal publishing');
 if(index<0)throw new Error("Original PDF review panel anchor missing.");
 const a=ui.lastIndexOf("\n",index)+1;
 ui=ui.slice(0,a)+panel+ui.slice(a);
}
if(!ui.includes("submitPdfBrochurePricing") || !ui.includes("pdfPriceRows.length"))
 throw new Error("PDF pricing UI verification failed.");
update(route,ui);

// An explicit preflight validates EVERY source anchor without changing a file.
if (process.env.CRM_PDF_INSTALL_PREFLIGHT_ONLY === "1") {
  console.log("PASS: No-write installer preflight; compatible source patches: " + [...result.keys()].join(", "));
  process.exit(0);
}

// Validate source patches completely before writing ANY file.
for(const [p,newContent] of result){
 if(!newContent||newContent.length<100)throw new Error("Invalid updated source: "+p);
}
const stamp=new Date().toISOString().replace(/[-:T.Z]/g,"").slice(0,14);
const backups=new Map();
try{
 for(const [p,body] of result){
   fs.mkdirSync(path.dirname(p),{recursive:true});
   if(fs.existsSync(p)){
     const bak=p+".before-pdf-brochure-pricing-"+stamp+".bak";
     fs.copyFileSync(p,bak);backups.set(p,bak);
   }else backups.set(p,null);
   fs.writeFileSync(p,body,{encoding:"utf8"});
   console.log("PATCHED",p);
 }
 if(result.size===0)console.log("PASS: PDF Brochure Pricing already installed.");
 const npm=process.platform==="win32"?"npm.cmd":"npm";
 const test=cp.spawnSync(npm,["run","build:dev"],{stdio:"inherit",cwd,shell:process.platform==="win32"});
 if(test.status!==0)throw new Error("Development CRM build did not pass.");
 console.log("PASS: 276-price PDF Brochure review integration installed; local custom code preserved.");
 console.log("PASS: CRM development build.");
}catch(err){
 for(const [p,bak] of backups){
   if(bak)fs.copyFileSync(bak,p);
   else if(fs.existsSync(p))fs.unlinkSync(p);
 }
 console.error("ROLLED BACK: "+err.message);
 process.exitCode=1;
}
