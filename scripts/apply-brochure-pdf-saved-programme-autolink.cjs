// Safe additive installer for automatic Brochure PDF -> SAVED Programme recovery.
// Does not reset, checkout, merge, deploy or touch existing approval controls.
const fs=require("node:fs"),path=require("node:path"),cp=require("node:child_process");
const ref="origin/feature/auto-verify-brochure-pdf-existing-programme-20261208";
const route="src/routes/_authenticated/brochures/itineraries.tsx";
const added=["src/lib/pdf-existing-programme-match.ts","scripts/test-pdf-existing-programme-link.ts"];
const git=file=>cp.execFileSync("git",["show",ref+":"+file],{encoding:"utf8",maxBuffer:25*1024*1024,stdio:["ignore","pipe","pipe"]}).replace(/\r\n/g,"\n");
const norm=text=>text.replace(/\r\n/g,"\n");
const stop=reason=>{throw Error("STOP: "+reason+"; no existing local CRM files were changed.");};
function one(text,needle,label) {
  const i=text.indexOf(needle);
  if(i<0||text.indexOf(needle,i+needle.length)>=0)stop("Local "+label+" was modified or is ambiguous");
  return i;
}
function between(text,start,end,label){
  const i=one(text,start,label+" start");
  const j=text.indexOf(end,i+start.length);
  if(j<0)stop("Reviewed patch "+label+" end was not found");
  return text.slice(i,j);
}
function replaceOnce(text,original,replacement,label){
  const i=one(text,original,label);
  return text.slice(0,i)+replacement+text.slice(i+original.length);
}
function insertBefore(text,needle,addition,label){
  const i=one(text,needle,label);
  return text.slice(0,i)+addition+text.slice(i);
}
function insertAfter(text,needle,addition,label){
  const i=one(text,needle,label);
  return text.slice(0,i+needle.length)+addition+text.slice(i+needle.length);
}
const changes=[];
try {
  for(const file of added) {
    const upstream=git(file),before=fs.existsSync(file)?fs.readFileSync(file,"utf8"):null;
    if(before!==null&&norm(before)!==upstream)stop("Custom code exists in "+file);
    if(before===null)changes.push({file,before:null,after:upstream});
  }
  if(!fs.existsSync(route))stop("Itinerary Builder route is missing");
  const before=fs.readFileSync(route,"utf8");
  const source=git(route);
  let text=norm(before);
  const savedProgrammeImport='import type { SavedProgram } from "@/lib/wizard/agents-store";';
  if(!text.includes('import { getPrograms } from "@/lib/wizard/agents-store";')){
    text=insertAfter(text,savedProgrammeImport,
      '\nimport { getPrograms } from "@/lib/wizard/agents-store";\nimport { verifyPdfAgainstCloudProgrammes, findUnverifiedPdfProgrammeHints, findBrochureCostingSourceHints } from "@/lib/pdf-existing-programme-match";',
      "SavedProgram type import");
  } else if(!text.includes('from "@/lib/pdf-existing-programme-match"')){
    text=insertAfter(text,savedProgrammeImport,
      '\nimport { verifyPdfAgainstCloudProgrammes, findUnverifiedPdfProgrammeHints, findBrochureCostingSourceHints } from "@/lib/pdf-existing-programme-match";',
      "PDF matcher import");
  }
  if(!text.includes("  hasCompleteSavedRouting,"))
    text=insertAfter(text,"  findImportDuplicate,\n",
      "  hasCompleteSavedRouting,\n","Itinerary Master routing guard import");
  if(!text.includes("  const [pdfProgrammeVerification, setPdfProgrammeVerification]")){
    const state=between(source,"  const [pdfProgrammeVerification, setPdfProgrammeVerification]",
      "  const [savingPdfRouting, setSavingPdfRouting]","PDF verification state");
    text=insertAfter(text,'  const [pdfProgrammeCode, setPdfProgrammeCode] = useState("");',
      '\n'+state.trimEnd(),"PDF programme code state");
  }
  if(!text.includes("  const autoVerifyPdfProgramme = async (imported: ItineraryRecord)")){
    const helper=between(source,
      "  /**\n   * Brochure PDF does not necessarily print the Programme code.",
      "  const handlePdfCosting = async (file?: File) => {","verified saved Programme helper");
    text=insertBefore(text,"  const handlePdfCosting = async (file?: File) => {",helper,"PDF upload handler");
  }
  // Reset only local transient verification status when switching itineraries.
  const reset='    setPdfImportSummary(null);\n    setPdfSourceFile(null);';
  const resetNew='    setPdfImportSummary(null);\n    setPdfProgrammeVerification(null);\n    setPdfSourceFile(null);';
  const occurrences=text.split(reset).length-1;
  if(occurrences===2)text=text.split(reset).join(resetNew);
  else if(occurrences!==0)stop("Unexpected partial import reset customizations");

  const handleStart=one(text,'  const handlePdfCosting = async (file?: File) => {',"PDF import entry");
  const handleEnd=text.indexOf("  /** A verified PDF route",handleStart);
  if(handleEnd<0)stop("PDF import handler boundary changed");
  let handler=text.slice(handleStart,handleEnd);
  if(handler.includes("      const populated: ItineraryRecord = {"))
    handler=replaceOnce(handler,"      const populated: ItineraryRecord = {",
      "      let populated: ItineraryRecord = {","PDF imported itinerary");
  else if(!handler.includes("      let populated: ItineraryRecord = {"))
    stop("PDF imported itinerary declaration changed");
  if(!handler.includes("      populated = await autoVerifyPdfProgramme(populated);"))
    handler=insertBefore(handler,"      setRecord(populated);",
      "      populated = await autoVerifyPdfProgramme(populated);\n","PDF populated record state update");
  const oldNotice='      toast.success("Brochure PDF auto-filled " + populated.days.length + " day(s) in Itinerary Builder. Review missing details, Overview and Banner.", { duration: 9000 });';
  const newNotice=between(source,'      toast.success("Brochure PDF imported " + populated.days.length',
    "    } catch (error) {","verified PDF import message").trimEnd();
  if(handler.includes(oldNotice))handler=handler.replace(oldNotice,newNotice);
  // A custom success toast is retained; the live verification panel is authoritative.
  text=text.slice(0,handleStart)+handler+text.slice(handleEnd);
  if(!text.includes("                 {pdfProgrammeVerification && (")){
    const marker='                 {pdfImportSummary && (\n                   <div className="mt-3 rounded-md border border-emerald-300 bg-white p-3" role="status">';
    const widget=between(source,"                 {pdfProgrammeVerification && (",
      '                     <p className="text-xs font-bold text-emerald-800">PDF Imported:',
      "PDF verification panel").trimEnd();
    text=insertAfter(text,marker,"\n"+widget+"\n","imported PDF summary");
  }
  for(const marker of [
    'from "@/lib/pdf-existing-programme-match"',
    "const [pdfProgrammeVerification, setPdfProgrammeVerification]",
    "const autoVerifyPdfProgramme = async",
    "const syncSavedLocalBrochureProgramme = async",
    "populated = await autoVerifyPdfProgramme(populated);",
    "{pdfProgrammeVerification && (",
    "Verify & Sync Existing Brochure Programme",
  ])if(!text.includes(marker))stop("Reviewed insertion missing marker: "+marker);
  if(norm(before)!==text)
    changes.push({file:route,before,after:before.includes("\r\n")?text.replace(/\n/g,"\r\n"):text});
  if(!changes.length){console.log("PASS: PDF saved Programme auto-link already installed.");process.exit(0)}
  const backup=".crm-pdf-programme-match-backup-"+new Date().toISOString().replace(/[:.]/g,"-");
  fs.mkdirSync(backup);
  for(const change of changes)if(change.before!==null){
    const destination=path.join(backup,change.file);
    fs.mkdirSync(path.dirname(destination),{recursive:true});
    fs.writeFileSync(destination,change.before,"utf8");
  }
  const written=[];
  try{
    for(const change of changes){
      fs.mkdirSync(path.dirname(change.file),{recursive:true});
      fs.writeFileSync(change.file,change.after,"utf8");
      written.push(change);
    }
  }catch(error){
    for(const change of written.reverse()){
      if(change.before===null)fs.rmSync(change.file,{force:true});
      else fs.writeFileSync(change.file,change.before,"utf8");
    }
    throw error;
  }
  console.log("PASS: Existing Brochure Programme is now fetched/verified during PDF upload; no pricing approval bypass.");
  console.log("BACKUP:",backup);
  for(const change of changes)console.log("UPDATED:",change.file);
}catch(error){console.error(error instanceof Error?error.message:error);process.exitCode=1}
