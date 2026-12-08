// Bounded hotfix for the actual 3-page Commercial Matrix browser import.
// Preserves all locally modified parsing, pricing and Itinerary Builder code.
// All validation and backups complete BEFORE changes are made.
const fs=require("node:fs"),path=require("node:path"),cp=require("node:child_process");
const ref="origin/fix/pdf-commercial-matrix-real-upload-20261208";
const base="origin/fix/pdf-commercial-matrix-layout-20261208";
const matrixFile="src/lib/itinerary-costing-pdf-matrix.ts";
const legacyFile="src/lib/itinerary-costing-pdf.ts";
const tests=[
  "scripts/test-itinerary-pdf-matrix-detection.ts",
  "scripts/test-itinerary-pdf-real-file.ts"
];
const show=(branch,file)=>{
 try{return cp.execFileSync("git",["show",branch+":"+file],{encoding:"utf8",maxBuffer:20*1024*1024,stdio:["ignore","pipe","ignore"]})}
 catch{return null;}
};
const changes=[];
const normal=(value)=>value.replace(/\r\n/g,"\n");
function bounded(text,start,end,label){
 const i=text.indexOf(start);
 if(i<0||text.indexOf(start,i+start.length)>=0)throw Error("STOP: Non-unique "+label+" start.");
 const j=text.indexOf(end,i+start.length);
 if(j<0)throw Error("STOP: Missing "+label+" end.");
 return text.slice(i,j);
}
try{
 for(const file of tests){
   const target=show(ref,file);
   if(target===null)throw Error("STOP: Feature test not fetched: "+file);
   const local=fs.existsSync(file)?fs.readFileSync(file,"utf8"):null;
   if(local!==null&&normal(local)!==normal(target))
     throw Error("STOP: Existing local test "+file+" differs. No files changed.");
   if(local===null)changes.push({file,original:null,next:target});
 }
 {
   const file=matrixFile;
   if(!fs.existsSync(file))throw Error("STOP: 3-page parser is not installed: "+file);
   const original=fs.readFileSync(file,"utf8");
   const local=normal(original),before=show(base,file),after=show(ref,file);
   if(before===null||after===null)throw Error("STOP: Missing reviewed matrix parser base.");
   const first="export function isCompactMatrixBrochurePdf(";
   const last="\nexport function parseCompactMatrixBrochurePdf(";
   const oldBlock=bounded(normal(before),first,last,"old matrix layout detector");
   const newBlock=bounded(normal(after),first,last,"new matrix layout detector");
   let next=local;
   if(!next.includes(newBlock)){
     if(next.split(oldBlock).length!==2)
       throw Error("STOP: Existing PDF matrix-layout detector has custom changes; no files changed.");
     next=next.replace(oldBlock,newBlock);
   }
   if(next!==local){
     const output=original.includes("\r\n")?next.replace(/\n/g,"\r\n"):next;
     changes.push({file,original,next:output});
   }
 }
 {
   const file=legacyFile;
   if(!fs.existsSync(file))throw Error("STOP: Missing CRM PDF importer.");
   const original=fs.readFileSync(file,"utf8");
   const local=normal(original);
   // Existing customized PDFs can have different validation text or already
   // contain the compact dispatch lower in the function. NEVER replace the
   // original parser's existing logic. Add only an early, short-circuit guard.
   if(!/from\s+["']@\/lib\/itinerary-costing-pdf-matrix["']/.test(local))
     throw Error("STOP: The 3-page commercial matrix parser import is missing. No files changed.");
   const signature=/export\s+function\s+parseBrochureCostingPdfFragments\s*\([\s\S]{0,350}?\)\s*:\s*PdfCostingDraft\s*\{/g;
   const matches=[...local.matchAll(signature)];
   if(matches.length!==1)
     throw Error("STOP: Could not locate a unique PDF fragment parser entrypoint. No files changed.");
   const matched=matches[0];
   const bodyStart=matched.index+matched[0].length;
   const earlyGuard='if (isCompactMatrixBrochurePdf(fragments)) return parseCompactMatrixBrochurePdf(fragments, fileName);';
   const leading=local.slice(bodyStart).match(/^\s*/)?.[0]??"";
   const immediatelyFollowing=local.slice(bodyStart+leading.length);
   const leadingGuard=/^(?:(?:\/\/[^\n]*\n)\s*)*if\s*\(\s*isCompactMatrixBrochurePdf\(fragments\)\s*\)\s*return\s+parseCompactMatrixBrochurePdf\(fragments,\s*fileName\)\s*;/;
   const newGuard='\n  // Run 3-page Standard Hotel Mode detection before any legacy format checks.\n  '+earlyGuard+'\n';
   let next=local;
   if(!leadingGuard.test(immediatelyFollowing)){
     next=local.slice(0,bodyStart)+newGuard+local.slice(bodyStart);
   }
   if(next!==local){
     const output=original.includes("\r\n")?next.replace(/\n/g,"\r\n"):next;
     changes.push({file,original,next:output});
   }
 }

 if(!changes.length){console.log("PASS: Real-upload PDF matrix hotfix already applied.");process.exit(0);}
 const backup=".crm-pdf-real-upload-backup-"+new Date().toISOString().replace(/[:.]/g,"-");
 fs.mkdirSync(backup);
 for(const item of changes){
   const dest=path.join(backup,item.file);
   fs.mkdirSync(path.dirname(dest),{recursive:true});
   if(item.original!==null)fs.writeFileSync(dest,item.original,"utf8");
 }
 const written=[];
 try{
   for(const item of changes){
     fs.mkdirSync(path.dirname(item.file),{recursive:true});
     fs.writeFileSync(item.file,item.next,"utf8");
     written.push(item);
   }
 }catch(error){
   for(const item of written.reverse()){
     if(item.original===null)fs.rmSync(item.file,{force:true});
     else fs.writeFileSync(item.file,item.original,"utf8");
   }
   throw error;
 }
 console.log("PASS: New 3-page PDF layout is detected before the legacy page-four parser.");
 console.log("BACKUP:",backup);
 changes.forEach(item=>console.log("UPDATED:",item.file));
}catch(error){
 console.error(error instanceof Error?error.message:error);
 process.exitCode=1;
}
