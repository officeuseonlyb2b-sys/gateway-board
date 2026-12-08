// Conflict-aware three-way merge for partial-pricing feature into custom CRM.
const fs=require("node:fs"),path=require("node:path"),os=require("node:os"),cp=require("node:child_process");
const base="origin/fix/itinerary-pdf-source-pricing-review-20261208";
const target="origin/feature/partial-portal-pricing-20261208";
const files=[
"src/lib/brochures-store.ts",
"src/lib/itinerary-from-costing.ts",
"src/lib/itinerary-costing-upload.ts",
"src/routes/_authenticated/brochures/itineraries.tsx",
"supabase/functions/_shared/portal-publication.ts",
"supabase/functions/_shared/portal-snapshot.ts",
"supabase/functions/publish-portal-package/index.ts",
"supabase/functions/portal-public-packages/index.ts",
"scripts/test-portal-partial-pricing.ts"];
const show=(ref,p)=>{try{return cp.execFileSync("git",["show",ref+":"+p],{encoding:"utf8",maxBuffer:16*1024*1024,stdio:["ignore","pipe","pipe"]})}catch{return null}};
const temp=fs.mkdtempSync(path.join(os.tmpdir(),"crm-partial-pricing-"));
const changes=[];
try {
 for(const p of files){
   const next=show(target,p);
   if(next===null)throw Error("STOP: Feature branch file missing: "+p);
   const local=fs.existsSync(p)?fs.readFileSync(p,"utf8"):null;
   let old=show(base,p);
   if(old===null && p.endsWith("portal-public-packages/index.ts"))old=show("origin/integration/vps-portal-public-reader",p);
   if(local===next)continue;
   if(local===null){
     if(old!==null)throw Error("STOP: Your local CRM lacks an existing file: "+p);
     changes.push({p,old:null,next});
     continue;
   }
   if(local===old){changes.push({p,old:local,next});continue}
   if(old===null)throw Error("STOP: Existing custom file has no safe merge base: "+p);
   const suffix=String(changes.length);
   const localTemp=path.join(temp,"local"+suffix),baseTemp=path.join(temp,"base"+suffix),newTemp=path.join(temp,"new"+suffix);
   fs.writeFileSync(localTemp,local);fs.writeFileSync(baseTemp,old);fs.writeFileSync(newTemp,next);
   const merged=cp.spawnSync("git",["merge-file","--stdout",localTemp,baseTemp,newTemp],{encoding:"utf8",maxBuffer:16*1024*1024});
   if(merged.status!==0 || /^(<<<<<<< |=======|>>>>>>> )/m.test(merged.stdout||""))
     throw Error("STOP: Local edits need manual review in "+p+"; no files changed.");
   changes.push({p,old:local,next:merged.stdout});
 }
 if(!changes.length){console.log("PASS: Partial pricing changes already present.");process.exit(0)}
 const backup=".crm-partial-pricing-backup-"+new Date().toISOString().replace(/[:.]/g,"-");
 fs.mkdirSync(backup);
 // Stage every backup before touching working files.
 for(const {p,old}of changes){
   const save=path.join(backup,p);fs.mkdirSync(path.dirname(save),{recursive:true});
   if(old!==null)fs.writeFileSync(save,old,"utf8");
 }
 const written=[];
 try {
   for(const {p,next}of changes){fs.mkdirSync(path.dirname(p),{recursive:true});fs.writeFileSync(p,next,"utf8");written.push(p)}
 }catch(err){
   for(const p of written){const save=path.join(backup,p);if(fs.existsSync(save))fs.copyFileSync(save,p);else fs.rmSync(p,{force:true})}
   throw err;
 }
 console.log("PASS: Partial pricing code merged into local CRM; existing uncommitted edits preserved.");
 console.log("BACKUP:",backup);
 console.log("Changed:",changes.map(x=>x.p).join(", "));
}catch(err){console.error(err.message);process.exitCode=1}
finally{fs.rmSync(temp,{recursive:true,force:true})}
