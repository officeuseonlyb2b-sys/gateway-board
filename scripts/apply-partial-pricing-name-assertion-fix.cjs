// Minimal verified fix for the partial Portal pricing regression test.
// Updates ONLY two position-dependent expectations. Preserves all
// local custom code, local pricing/publication logic and cloud state.
const fs=require("node:fs"),path=require("node:path"),cp=require("node:child_process");
const file="scripts/test-portal-partial-pricing.ts";
const branch="origin/feature/pdf-brochure-authoritative-publish-review-20261208";
const base="origin/fix/pdf-matrix-276-price-fragments-20261208";
const git=(ref)=>cp.execFileSync("git",["show",ref+":"+file],
  {encoding:"utf8",maxBuffer:5*1024*1024,stdio:["ignore","pipe","pipe"]}).replace(/\r\n/g,"\n");
const start="assert.equal(partialPayload.pricingAvailability.hotelCategories[0].available,true);";
const end='assert(!JSON.stringify(partialPayload).includes("18500"));';
const block=(txt)=>{
  const begin=txt.indexOf(start),finish=txt.indexOf(end,begin+start.length);
  if(begin<0||finish<0||txt.indexOf(start,begin+start.length)>=0)
    throw Error("STOP: Historic index-based test anchor missing/ambiguous; no files changed.");
  return txt.slice(begin,finish);
};
try{
 if(!fs.existsSync(file))throw Error("STOP: Local pricing test missing; nothing modified.");
 const source=fs.readFileSync(file,"utf8");
 const norm=source.replace(/\r\n/g,"\n");
 const upstream=git(branch),historic=git(base);
 const original=block(historic);
 const marker='const categoryByName = (payload: typeof partialPayload, category: string) =>';
 const updatedStart=upstream.indexOf("// Hotel categories are name-addressed");
 const updatedEnd=upstream.indexOf(end,updatedStart);
 if(updatedStart<0||updatedEnd<0||!upstream.slice(updatedStart,updatedEnd).includes(marker))
    throw Error("STOP: Updated name-based test is missing upstream; no files changed.");
 const replacement=upstream.slice(updatedStart,updatedEnd);
 if(norm.includes(marker)){
   console.log("PASS: Portal pricing test is already using named categories.");
   process.exit(0);
 }
 if(norm.split(original).length!==2)
   throw Error("STOP: Local pricing test has customized assertions; no files changed.");
 const next=norm.replace(original,replacement);
 const backup=".crm-pricing-test-backup-"+new Date().toISOString().replace(/[:.]/g,"-");
 const backupPath=path.join(backup,file);
 fs.mkdirSync(path.dirname(backupPath),{recursive:true});
 fs.writeFileSync(backupPath,source,"utf8");
 fs.writeFileSync(file,source.includes("\r\n")?next.replace(/\n/g,"\r\n"):next,"utf8");
 console.log("PASS: Changed only stale pricing test expectations; no CRM publication code changed.");
 console.log("BACKUP:",backup);
}catch(e){console.error(e instanceof Error?e.message:e);process.exitCode=1}
