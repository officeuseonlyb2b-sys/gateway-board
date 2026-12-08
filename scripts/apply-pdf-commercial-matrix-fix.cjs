// Guarded update for CRM's new 3-page Commercial Package Matrix PDF export.
// Does not reset branches, stage changes, alter existing Approved Costing, or deploy.
const fs=require("node:fs"), path=require("node:path"), cp=require("node:child_process");
const ref="origin/fix/pdf-commercial-matrix-layout-20261208";
const additions=["src/lib/itinerary-costing-pdf-matrix.ts","scripts/test-itinerary-pdf-commercial-matrix.ts"];
const mainFile="src/lib/itinerary-costing-pdf.ts";
const uiFile="src/routes/_authenticated/brochures/itineraries.tsx";
const show=(file)=>{try{return cp.execFileSync("git",["show",ref+":"+file],{encoding:"utf8",maxBuffer:20*1024*1024,stdio:["ignore","pipe","ignore"]})}catch{return null}};
function once(current,needle,replacement,label) {
 if(current.includes(replacement))return current;
 if(current.split(needle).length!==2)throw Error("STOP: Local "+label+" has a different implementation; no files changed.");
 return current.replace(needle,replacement);
}
function patchPdf(current) {
 let c=current;
 const imp='import { isCompactMatrixBrochurePdf, parseCompactMatrixBrochurePdf } from "@/lib/itinerary-costing-pdf-matrix";';
 const anchor='import type { ItineraryDay, ItineraryRecord } from "@/lib/itineraries-store";';
 if(!c.includes(imp))c=once(c,anchor,anchor+"\n"+imp,"PDF parser import");
 const before='category: "Transport" | "Guides" | "Miscellaneous" | "Meals";';
 const after='category: "Transport" | "Guides" | "Miscellaneous" | "Meals" | "Package" | "Accommodation" | "Entrances";';
 c=once(c,before,after,"PDF source-price categories");
 const dispatch='  if (isCompactMatrixBrochurePdf(fragments)) return parseCompactMatrixBrochurePdf(fragments, fileName);';
 if(!c.includes(dispatch)){
   const start='export function parseBrochureCostingPdfFragments(';
   const end='export async function parseBrochureCostingPdf(';
   const a=c.indexOf(start),b=c.indexOf(end,a+start.length);
   if(a<0||b<=a)throw Error("STOP: PDF fragment parser function changed; no files changed.");
   const part=c.slice(a,b),anchorLine='  const page1 = fragments.filter((item) => item.page === 1);';
   if(part.split(anchorLine).length!==2)throw Error("STOP: New PDF dispatch cannot be located; no files changed.");
   c=c.slice(0,a)+part.replace(anchorLine,
     '  // New Standard Hotel Mode has the commercial matrix on page 1 and meals on page 2.\n'+
     '  // Preserve legacy seven-page parser as the fallback.\n'+dispatch+'\n'+anchorLine)+c.slice(b);
 }
 return c;
}
function patchUi(current) {
 let c=current;
 const oldMessage='These amounts are copied from the quotation PDF, not a verified final per-person package rate. Hotel rates and independent Brochure approval must be completed in CRM before publication.';
 const newMessage='Figures may include printed final per-person package prices; they are PDF reference values only, not verified or approved Portal rates. Complete independent Brochure pricing approval before publication.';
 if(c.includes(oldMessage))c=c.replace(oldMessage,newMessage);
 const anchor='                         <div className="mt-2 overflow-x-auto">\n                           <table className="w-full min-w-[480px] text-left text-xs">';
 const changed='                         <div className="mt-2 max-h-[380px] overflow-auto">\n                           <table className="w-full min-w-[480px] text-left text-xs">';
 if(c.includes(anchor))c=c.replace(anchor,changed);
 return c;
}
const changes=[];
try {
 for(const file of additions){
   const remote=show(file);
   if(remote===null)throw Error("STOP: New parser file not fetched: "+file);
   const local=fs.existsSync(file)?fs.readFileSync(file,"utf8"):null;
   if(local!==null&&local!==remote)
     throw Error("STOP: Existing locally customized "+file+" differs. No files changed.");
   if(local!==remote)changes.push({file,previous:local,next:remote});
 }
 for(const [file,patch]of [[mainFile,patchPdf],[uiFile,patchUi]]){
   const local=fs.existsSync(file)?fs.readFileSync(file,"utf8"):null;
   if(local===null)throw Error("STOP: Missing existing CRM source: "+file);
   const updated=patch(local);
   if(updated!==local)changes.push({file,previous:local,next:updated});
 }
 if(!changes.length){console.log("PASS: Commercial Matrix PDF fix already applied.");process.exit(0);}
 const backup=".crm-pdf-commercial-matrix-backup-"+new Date().toISOString().replace(/[:.]/g,"-");
 fs.mkdirSync(backup);
 for(const item of changes) {
   const dest=path.join(backup,item.file);fs.mkdirSync(path.dirname(dest),{recursive:true});
   if(item.previous!==null)fs.writeFileSync(dest,item.previous,"utf8");
 }
 const applied=[];
 try{
   for(const item of changes){
     fs.mkdirSync(path.dirname(item.file),{recursive:true});
     fs.writeFileSync(item.file,item.next,"utf8");applied.push(item);
   }
 }catch(error){
   for(const item of applied.reverse()){
     if(item.previous===null)fs.rmSync(item.file,{force:true});
     else fs.writeFileSync(item.file,item.previous,"utf8");
   }
   throw error;
 }
 console.log("PASS: New 3-page commercial matrix parser added; existing PDF imports preserved.");
 console.log("BACKUP: "+backup);
 changes.forEach(item=>console.log("UPDATED: "+item.file));
}catch(error){console.error(error instanceof Error?error.message:error);process.exitCode=1;}
