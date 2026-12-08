// Minimal, conflict-aware fix for split PDF.js currency fragments.
// Only patches the dedicated money(value) parser; never edits local test files,
// itinerary routing, approval, cloud data or existing CRM customizations.
const fs=require("node:fs"), path=require("node:path"),cp=require("node:child_process");
const source="src/lib/itinerary-costing-pdf-matrix.ts";
const testTarget="scripts/test-pdf-matrix-currency-276-independent.ts";
const diagnosticTarget="scripts/diagnose-pdf-matrix-geometry.ts";
const ref="origin/fix/pdf-matrix-276-price-fragments-20261208";
const base="origin/fix/pdf-commercial-matrix-real-upload-20261208";
const gitShow=(branch,file)=>{try{return cp.execFileSync("git",["show",branch+":"+file],{encoding:"utf8",maxBuffer:12*1024*1024,stdio:["ignore","pipe","ignore"]})}catch{return null}};
function section(code,start,end,label){
 const i=code.indexOf(start);
 if(i<0 || code.indexOf(start,i+start.length)>=0)throw Error("STOP: "+label+" start is missing/ambiguous; no files changed.");
 const j=code.indexOf(end,i+start.length);
 if(j<0)throw Error("STOP: "+label+" end is missing; no files changed.");
 return code.slice(i,j);
}
try{
 if(!fs.existsSync(source))throw Error("STOP: Local PDF matrix parser not installed; no files changed.");
 const original=fs.readFileSync(source,"utf8");
 const normal=original.replace(/\r\n/g,"\n");
 const upstream=gitShow(base,source),fixed=gitShow(ref,source);
 const unitTest=gitShow(ref,testTarget);
 const diagnostic=gitShow(ref,diagnosticTarget);
 if(upstream===null||fixed===null||unitTest===null||diagnostic===null)
   throw Error("STOP: Fetch the requested Git branch; source/test unavailable.");
 const anchor="function money(value: string): number | null {",next="\nfunction value(";
 const previous=section(upstream.replace(/\r\n/g,"\n"),anchor,next,"upstream amount lexer");
 const replacement=section(fixed.replace(/\r\n/g,"\n"),anchor,next,"reviewed amount lexer");
 const actual=section(normal,anchor,next,"local amount lexer");
 let revised=normal;
 if(actual===replacement)console.log("PASS: Fixed amount parser is already installed.");
 else if(actual===previous)revised=normal.replace(previous,replacement);
 else throw Error("STOP: Local amount parser was customized; no files changed. Please inspect it before applying.");
 if(revised===normal && fs.existsSync(testTarget) && fs.existsSync(diagnosticTarget)){
   if(fs.readFileSync(testTarget,"utf8")!==unitTest)console.log("NOTE: Independent regression test is customized; leaving it untouched.");
   console.log("PASS: Currency parser already fixed.");
   process.exit(0);
 }
 const updates=[];
 if(revised!==normal)updates.push({file:source,old:original,next:original.includes("\r\n")?revised.replace(/\n/g,"\r\n"):revised});
 if(!fs.existsSync(testTarget))updates.push({file:testTarget,old:null,next:unitTest});
 if(!fs.existsSync(diagnosticTarget))updates.push({file:diagnosticTarget,old:null,next:diagnostic});
 if(!updates.length){console.log("PASS: No changes needed.");process.exit(0);}
 const backup=".crm-matrix-minimal-currency-backup-"+new Date().toISOString().replace(/[:.]/g,"-");
 fs.mkdirSync(backup);
 for(const item of updates){
   if(item.old!==null){
    const dest=path.join(backup,item.file);
    fs.mkdirSync(path.dirname(dest),{recursive:true});
    fs.writeFileSync(dest,item.old,"utf8");
   }
 }
 const written=[];
 try {
   for(const item of updates){
    fs.mkdirSync(path.dirname(item.file),{recursive:true});
    fs.writeFileSync(item.file,item.next,"utf8");
    written.push(item);
   }
 } catch (error) {
   for(const item of written.reverse()){
    if(item.old===null)fs.rmSync(item.file,{force:true});
    else fs.writeFileSync(item.file,item.old,"utf8");
   }
   throw error;
 }
 console.log("PASS: Minimal amount parser fix installed; existing synthetic test untouched.");
 console.log("BACKUP:",backup);
 for(const item of updates)console.log("UPDATED:",item.file);
} catch(error){
 console.error(error instanceof Error?error.message:error);
 process.exitCode=1;
}
