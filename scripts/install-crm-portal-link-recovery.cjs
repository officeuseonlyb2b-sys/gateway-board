/** One-time backup-safe installer for CRM → Portal link recovery.
 * Applies ONLY reviewed code fragments; never checks out or replaces entire
 * Itinerary Builder, PDF pricing parser, environment files or portal approval.
 *
 * Fetch branch: git fetch origin fix/real-3page-pdf-autofill-20261209
 * Run: node scripts/install-crm-portal-link-recovery.cjs
 * Preflight: set CRM_PORTAL_LINK_PREFLIGHT_ONLY=1 (read-only)
 */
const fs = require("node:fs");
const cp = require("node:child_process");
const path = require("node:path");
const cwd = process.cwd();
const oldRef = "b48d5dc39088635cfcf6a34112e84d8505569f9e";
const newRef = "origin/fix/real-3page-pdf-autofill-20261209";
const paths = [
  "src/routes/_authenticated/brochures/itineraries.tsx",
  "src/lib/portal-publication.ts",
];
const gitSource = (ref, file) =>
  cp.execFileSync("git", ["show", ref + ":" + file],
    { cwd, encoding: "utf8", maxBuffer: 16 * 1024 * 1024 }).replace(/\r\n/g, "\n");

function section(text, start, end, name) {
  const a = text.indexOf(start);
  if (a < 0) throw new Error(name + ": opening anchor not found");
  const b = text.indexOf(end, a + start.length);
  if (b <= a) throw new Error(name + ": closing anchor not found");
  return text.slice(a, b);
}
function patch(current, before, after, name) {
  if (before === after || current.includes(after)) return current;
  const count = current.split(before).length - 1;
  if (count !== 1) throw new Error(name + ": original CRM source changed (" + count + " anchors); stopped safely");
  return current.replace(before, after);
}
function piece(oldCode, newCode, current, beforeStart, beforeEnd, afterStart, afterEnd, name) {
  return patch(current,
    section(oldCode, beforeStart, beforeEnd, name + "/old"),
    section(newCode, afterStart || beforeStart, afterEnd || beforeEnd, name + "/new"), name);
}
const old = paths.map(p => gitSource(oldRef,p));
const fresh = paths.map(p => gitSource(newRef,p));
const local = paths.map(p => {
  if (!fs.existsSync(p)) throw new Error("Wrong CRM checkout: missing " + p);
  return fs.readFileSync(p,"utf8").replace(/\r\n/g,"\n");
});
let ui = local[0];
const oldUi = old[0], newUi = fresh[0];
const edits = [
  ["import { listCloudRoutings } from", "import { createReviewedPdfProgramme",
   "Cloud routing import", "import { listCloudRoutings, listCloudRoutingProgrammes } from"],
  ["    const refresh = () => listExplicitlySavedRoutingProgrammes()", "    void refresh();",
   "Local plus Cloud Programme catalogue", "    const refresh = async () =>"],
  ["  const openRecord = (item: ItineraryRecord) => {", "  const focusRecord = (",
   "Restore visible saved Programme selection"],
  ["      const creatingNew = hasSelection ||", "      const hasUnsavedWork =",
   "Re-import same draft, preserve manual content",
   "      // Re-importing the EXACT same unfinished PDF itinerary is an update,"],
  ["        programmeId: \"\", programmeCode: \"\",", "        status: \"Draft\",",
   "Do not lose previously linked canonical routing",
   "        programmeId: sameSavedPdf ? base.programmeId :"],
  ["      const confirmed = await createReviewedPdfProgramme(record, cloud);", "      const saved: ItineraryRecord =",
   "Reconnect exact saved PDF Programme before creating any new routing",
   "      // Prefer reconnecting the already existing canonical routing."],
];
for (const [a,b,name,newA] of edits) {
  ui = piece(oldUi,newUi,ui,a,b,newA,null,name);
}

/** Re-import persistence is patched ONLY within the PDF upload handler. We
 * deliberately do not replace neighbouring customised code in the Hub. */
{
  const start = ui.indexOf("  const handlePdfCosting = async (file?: File) => {");
  const end = ui.indexOf("  const savePdfProgrammeFromReview = async () => {", start);
  if (start < 0 || end <= start) throw new Error("PDF import handler boundaries missing");
  let block = ui.slice(start, end);
  const insert = section(newUi,
    "      if (sameSavedPdf) {",
    "      setRecord(populated);", "Original PDF draft preservation");
  if (!block.includes(insert)) {
    if (!block.includes("const sameSavedPdf =") ||
        block.split("      setRecord(populated);").length !== 2 ||
        block.split("      setHasSelection(false);").length !== 2)
      throw new Error("PDF re-import save/selection differs; no files changed");
    block = block.replace("      setRecord(populated);",
      insert + "      setRecord(populated);");
    block = block.replace("      setHasSelection(false);",
      "      setHasSelection(sameSavedPdf);");
  }
  if (!block.includes("setHasSelection(sameSavedPdf);"))
    throw new Error("PDF re-import selection preservation is not installed");
  ui = ui.slice(0, start) + block + ui.slice(end);
}

// Restrict quote-optional UI changes to the Linked Brochure Pricing section.
// Preserve any existing CRM pricing display customizations.
{
  const start = ui.indexOf("<h3 className=\"flex items-center gap-2 text-xs font-bold\"><FileSpreadsheet className=\"h-4 w-4\" />Linked Brochure Pricing</h3>");
  const end = ui.indexOf("            </section>", start);
  if (start < 0 || end <= start) throw new Error("Linked Brochure Pricing section boundaries missing");
  let block = ui.slice(start, end);
  const oneLine = (source, text) => section(source, text, "\n", "Pricing review one-line anchor");
  block = patch(block,
    oneLine(oldUi, "{record.costingQuoteId && selectedQuote && linkedPricingVersion ? <>"),
    oneLine(newUi, "{record.costingQuoteId && linkedPricingVersion ? <>"),
    "Allow authoritative Reviewed PDF pricing without standalone quotation");
  block = patch(block,
    oneLine(oldUi, '<InfoLine label="Costing snapshot"'),
    oneLine(newUi, '<InfoLine label="Costing snapshot"'),
    "Display verified source PDF identifier");
  const detail = '<details className="mt-2 rounded border bg-slate-50 p-2 text-[10px]"><summary className="cursor-pointer font-semibold">Read saved commercial snapshot (no recalculation)</summary>';
  block = patch(block,detail,"{selectedQuote && " + detail,
    "Only show SavedQuote details where an actual saved quotation exists");
  const closing = '}, null, 2)}</pre></details>\n                <div className="mt-3 border-t pt-2">';
  block = patch(block, closing,
    '}, null, 2)}</pre></details>}\n                <div className="mt-3 border-t pt-2">',
    "Close optional SavedQuote details safely");
  if (!block.includes("{record.costingQuoteId && linkedPricingVersion ? <>"))
    throw new Error("Linked PDF Brochure pricing condition missing");
  ui = ui.slice(0, start) + block + ui.slice(end);
}

const uiImports = 'import { listCloudRoutings, listCloudRoutingProgrammes } from "@/lib/crm-routing-registry";';
if(!ui.includes(uiImports)) throw new Error("Cloud Programme import not installed");
const pricingCondition = "{record.costingQuoteId && linkedPricingVersion ? <>";
if(!ui.includes(pricingCondition)) throw new Error("Reviewed PDF pricing display not installed");
let publication = local[1];
publication = piece(old[1],fresh[1],publication,
  "/** Invokes the protected Edge Function","export async function submitPortalBrochureSnapshot(",
  "/** The Supabase SDK","export async function submitPortalBrochureSnapshot(",
  "Show exact server error response for failed saving / publishing");
publication = patch(publication,
  '  if (error) throw new Error(error.message || "Portal publication failed.");',
  '  if (error) throw await edgeError("publish-portal-package", error);',
  "Show exact publish-portal-package failure");
if (!publication.includes("async function edgeError")) throw new Error("API response parser missing");
const changed = [[paths[0],ui],[paths[1],publication]].filter(([p,v],i)=>v!==local[i]);
if (process.env.CRM_PORTAL_LINK_PREFLIGHT_ONLY === "1") {
  console.log("PASS: No-write CRM link recovery preflight (" + changed.length + " files to patch).");
  process.exit(0);
}
const stamp = new Date().toISOString().replace(/[-:T.Z]/g,"").slice(0,14);
const backups=[];
try {
  for(const [relative,content] of changed) {
    const backup = relative + ".before-portal-recovery-" + stamp + ".bak";
    fs.copyFileSync(relative,backup);
    backups.push([relative,backup]);
    fs.writeFileSync(relative,content,"utf8");
    console.log("PATCHED:",relative,"BACKUP:",backup);
  }
  const test=cp.spawnSync(process.platform==="win32"?"npm.cmd":"npm",
    ["run","build:dev"],{cwd,stdio:"inherit",shell:process.platform==="win32"});
  if(test.status!==0) throw new Error("CRM development build failed");
  console.log("PASS: Exact PDF Programme recovery, saved record preservation and pricing status.");
  console.log("PASS: CRM development build.");
} catch(e) {
  for(const [relative,backup] of backups.reverse()) fs.copyFileSync(backup,relative);
  console.error("ROLLED BACK: ",String(e));
  process.exitCode=1;
}
