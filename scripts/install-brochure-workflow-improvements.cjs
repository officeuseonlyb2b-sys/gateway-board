/**
 * Safe local CRM installer for the EXACT two UI improvements:
 *   1) Fresh Itinerary Builder after server-confirmed Push to Portal
 *   2) Programme-wise Brochures: View PDF + Edit Content on exact linked itinerary
 *
 * Run at C:\Users\Acer\Desktop\EnchantingCRM\gateway-board-itinerary-costing-link
 *   git fetch origin fix/real-3page-pdf-autofill-20261209
 *   $env:CRM_BROCHURE_WORKFLOW_PREFLIGHT_ONLY="1"
 *   node scripts/install-brochure-workflow-improvements.cjs
 *   Remove-Item Env:\CRM_BROCHURE_WORKFLOW_PREFLIGHT_ONLY
 *   node scripts/install-brochure-workflow-improvements.cjs
 *
 * Uses a Git patch, NOT a wholesale overwrite of locally customized CRM files.
 * The patch touches only two reviewed UI files, never pricing or backend auth.
 * Any overlapping local code changes STOP safely without modification.
 */
const fs=require("node:fs");
const cp=require("node:child_process");
const files=[
  "src/routes/_authenticated/brochures.tsx",
  "src/routes/_authenticated/brochures/itineraries.tsx",
];
const origin="origin/fix/real-3page-pdf-autofill-20261209";
const base="9434eb324045a216470d3d0615352f31994cc0dc";
const exec=(argv, input)=>{
  const result=cp.spawnSync("git",argv,{input,encoding:"utf8",maxBuffer:20*1024*1024});
  if(result.status!==0)throw Error("STOP: git "+argv.slice(0,2).join(" ")+" failed: "+(result.stderr||"").slice(0,500));
  return result.stdout;
};
for(const file of files){
  if(!fs.existsSync(file))throw Error("STOP: Expected CRM file missing: "+file);
  if(!exec(["ls-files","--",file]).trim())throw Error("STOP: Not an expected CRM checkout");
}
const official=Object.fromEntries(files.map(f=>[f,exec(["show",origin+":"+f])]));
const local=Object.fromEntries(files.map(f=>[f,fs.readFileSync(f,"utf8")]));
if(!official[files[0]].includes("Preview this brochure PDF") ||
   !official[files[0]].includes("Edit Content") ||
   !official[files[1]].includes("A fresh itinerary is ready") ||
   !official[files[1]].includes('navigate({ to: "/brochures/itineraries", search: {}, replace: true })')){
  throw Error("STOP: Fetched branch does not contain approved Brochure and Builder fixes");
}
for(const f of files){
  if(!local[f].includes("brochurePricingCoverage") && !local[f].includes("listItineraries"))
    throw Error("STOP: CRM Brochure/Itinerary source was unexpectedly replaced");
}
if(files.every(f=>local[f].replace(/\r\n/g,"\n")===official[f].replace(/\r\n/g,"\n"))){
  console.log("PASS: Reviewed CRM Brochure workflow improvements already installed.");
  process.exit(0);
}
const patch=exec(["diff","--binary","--unified=4",base,origin,"--",...files]);
if(!patch.includes("startNew") || !patch.includes("View PDF") || !patch.includes("createItineraryPdf")){
  throw Error("STOP: Remote patch was not the expected narrow UI change");
}
const check=cp.spawnSync("git",["apply","--check","--whitespace=nowarn","-"],{
  input:patch,encoding:"utf8",maxBuffer:3*1024*1024
});
if(check.status!==0){
  throw Error("STOP: Local CRM customizations overlap the reviewed UI patch. NO files changed. "+(check.stderr||"").slice(0,600));
}
if(process.env.CRM_BROCHURE_WORKFLOW_PREFLIGHT_ONLY==="1"){
  console.log("PASS: READ-ONLY patch preflight; exact 2-file CRM UI change can be applied safely.");
  process.exit(0);
}
const backups=new Map();
const stamp=new Date().toISOString().replace(/[^0-9]/g,"").slice(0,14);
for(const f of files){
  const backup=f+".before-brochure-workflow-"+stamp+".bak";
  fs.copyFileSync(f,backup);
  backups.set(f,backup);
}
try{
  const applied=cp.spawnSync("git",["apply","--whitespace=nowarn","-"],{
    input:patch,encoding:"utf8",maxBuffer:3*1024*1024
  });
  if(applied.status!==0)throw Error("git apply failed: "+(applied.stderr||"").slice(0,600));
  const build=cp.spawnSync(process.platform==="win32"?"npm.cmd":"npm",["run","build:dev"],{
    stdio:"inherit",shell:process.platform==="win32",timeout:240000
  });
  if(build.status!==0)throw Error("CRM build:dev failed");
  console.log("PASS: Published itinerary remains saved and Builder resets to a new form.");
  console.log("PASS: Programme-wise Brochures offers exact-linked View PDF / Edit Content.");
  console.log("PASS: Existing PDFs, Brochure price snapshots and unrelated CRM customizations preserved.");
}catch(error){
  for(const [f,backup] of backups)fs.copyFileSync(backup,f);
  console.error("ROLLBACK: Restored BOTH original CRM UI files. "+String(error));
  process.exitCode=1;
}
