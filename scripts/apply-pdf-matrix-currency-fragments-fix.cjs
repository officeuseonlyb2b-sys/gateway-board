// All-or-nothing hotfix for PDF.js split rupee glyph / numeric price fragments.
// Patches ONLY the amount lexer and two tests, preserves all custom CRM changes.
const fs=require("node:fs"),path=require("node:path"),cp=require("node:child_process");
const ref="origin/fix/pdf-matrix-276-price-fragments-20261208";
const targets=[
 {file:"src/lib/itinerary-costing-pdf-matrix.ts",oldStart:"function money(value: string): number | null {",newStart:"function money(value: string): number | null {",end:"\nfunction value("},
 {file:"scripts/test-itinerary-pdf-commercial-matrix.ts",oldStart:"for (const [x, amount] of priceColumns)",newStart:"for (const [x, amount] of priceColumns)",end:"\nput(1, 255, 438"},
 {file:"scripts/test-itinerary-pdf-real-file.ts",oldStart:"  if (process.argv[3]) assert.equal(packagePrices.length",newStart:"  if (process.argv[3] && packagePrices.length !== Number(process.argv[3])) {",end:"\n  assert.equal(parsed.data.title,"}
];
const show=(reference,file)=>{
 try{return cp.execFileSync("git",["show",reference+":"+file],{encoding:"utf8",maxBuffer:20*1024*1024,stdio:["ignore","pipe","ignore"]})}
 catch{return null;}
};
const normalized=x=>x.replace(/\r\n/g,"\n");
function bounded(content,start,end,label){
 const i=content.indexOf(start);
 if(i<0||content.indexOf(start,i+start.length)>=0)throw Error("STOP: Nonunique "+label+" start; no files changed.");
 const j=content.indexOf(end,i+start.length);
 if(j<0)throw Error("STOP: Missing "+label+" end; no files changed.");
 return content.slice(i,j);
}
const updates=[];
try{
 for(const item of targets){
  const remote=show(ref,item.file),local=fs.existsSync(item.file)?fs.readFileSync(item.file,"utf8"):null;
  if(remote===null||local===null)throw Error("STOP: Missing remote or local file: "+item.file+"; no files changed.");
  const oldNorm=normalized(local),newNorm=normalized(remote);
  const newSegment=bounded(newNorm,item.newStart,item.end,item.file+" updated");
  let next=oldNorm;
  if(!oldNorm.includes(newSegment)){
   const oldSegment=bounded(oldNorm,item.oldStart,item.end,item.file+" original");
   if(item.file.endsWith("pdf-matrix.ts") && !oldSegment.includes("const matched = clean(value).match("))
    throw Error("STOP: Local money parser is already customized; no files changed.");
   if(item.file.includes("commercial-matrix.ts") && !oldSegment.includes('put(1, x, 131.4, "₹"'))
    throw Error("STOP: Local synthetic price fixture differs; no files changed.");
   if(item.file.includes("real-file.ts") && !oldSegment.includes("Some final per-person price cells were not read."))
    throw Error("STOP: Local real-PDF assertion differs; no files changed.");
   next=oldNorm.replace(oldSegment,newSegment);
  }
  if(item.file==="scripts/test-itinerary-pdf-commercial-matrix.ts"){
   const assertLine='assert.equal(prices.filter((item) => item.category === "Package").length, 276, "23 rows × 4 hotel options × 3 occupancies must be extracted");';
   const anchor='const rate = (name: string, category = "Package") => prices.find((item) => item.category === category && item.item.includes(name));';
   if(!next.includes(assertLine)){
    if(next.split(anchor).length!==2)throw Error("STOP: Synthetic price test assertion anchor changed; no files changed.");
    next=next.replace(anchor,anchor+"\n"+assertLine);
   }
  }
  if(next!==oldNorm)updates.push({file:item.file,old:local,next:local.includes("\r\n")?next.replace(/\n/g,"\r\n"):next});
 }
 if(!updates.length){console.log("PASS: Matrix currency-fragment fix already present.");process.exit(0);}
 const backup=".crm-matrix-currency-fragment-backup-"+new Date().toISOString().replace(/[:.]/g,"-");
 fs.mkdirSync(backup);
 for(const item of updates){
  const dest=path.join(backup,item.file);fs.mkdirSync(path.dirname(dest),{recursive:true});
  fs.writeFileSync(dest,item.old,"utf8");
 }
 const applied=[];
 try{
  for(const item of updates){fs.writeFileSync(item.file,item.next,"utf8");applied.push(item);}
 }catch(error){
  for(const item of applied.reverse())fs.writeFileSync(item.file,item.old,"utf8");
  throw error;
 }
 console.log("PASS: Only matrix currency parsing and regression tests updated.");
 console.log("BACKUP:",backup);
 updates.forEach(item=>console.log("UPDATED:",item.file));
}catch(error){
 console.error(error instanceof Error?error.message:error);
 process.exitCode=1;
}
