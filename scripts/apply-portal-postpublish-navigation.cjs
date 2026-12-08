// Applies only verified post-publish navigation changes.
// Preserves all existing local CRM route modifications; no reset/deploy.
const fs=require("node:fs"),path=require("node:path"),cp=require("node:child_process");
const ref="origin/feature/open-published-portal-package-20261208";
const route="src/routes/_authenticated/brochures/itineraries.tsx";
const newPaths=["src/lib/portal-destination.ts","scripts/test-portal-publish-navigation.ts"];
const get=(file)=>cp.execFileSync("git",["show",ref+":"+file],{
  encoding:"utf8",maxBuffer:15*1024*1024,stdio:["ignore","pipe","pipe"]
}).replace(/\r\n/g,"\n");
const normalized=(x)=>x.replace(/\r\n/g,"\n");
const changes=[];
function one(value,needle,label) {
 const i=value.indexOf(needle);
 if(i<0||value.indexOf(needle,i+needle.length)>=0)
   throw Error("STOP: "+label+" changed locally; no files altered.");
 return i;
}
try{
 for(const file of newPaths){
  const source=get(file);
  const local=fs.existsSync(file)?fs.readFileSync(file,"utf8"):null;
  if(local!==null&&normalized(local)!==source)
    throw Error("STOP: "+file+" has local customizations; no files altered.");
  if(local===null)changes.push({file,old:null,next:source});
 }
 if(!fs.existsSync(route))throw Error("STOP: CRM itinerary file missing; no files altered.");
 const original=fs.readFileSync(route,"utf8");
 let patched=normalized(original);
 if(!patched.includes('import { publishedPortalDestination } from "@/lib/portal-destination";')) {
  const i=one(patched,"export const Route =","itinerary route entry");
  patched=patched.slice(0,i)+'import { publishedPortalDestination } from "@/lib/portal-destination";\n'+patched.slice(i);
 }
 if(!patched.includes("const portalUrl = publishedPortalDestination(")) {
  const src=get(route);
  const old='      toast.success(\`Published to Portal (v\${receipt.version}): \${receipt.url}\`);';
  const additionStart="      toast.success(\`Published to Portal (v\${receipt.version}): \${receipt.url}\`);";
  const additionEnd="\n    } catch (error) { toast.error(error instanceof Error ? error.message : \"Portal publication failed";
  const a=src.indexOf(additionStart),b=src.indexOf(additionEnd,a+additionStart.length);
  if(a<0||b<a||!src.slice(a,b).includes("window.location.assign(portalUrl)"))
    throw Error("STOP: The reviewed post-publish redirect patch is unavailable; no files altered.");
  const insertion=src.slice(a,b);
  const i=one(patched,old,"local successful publish confirmation");
  const publishStart=patched.indexOf("  const pushToPortal = async");
  if(publishStart<0||i<publishStart||i>patched.indexOf("  const submitSnapshot = async",publishStart))
    throw Error("STOP: The local published receipt flow changed; no files altered.");
  patched=patched.slice(0,i)+insertion+patched.slice(i+old.length);
 }
 if(normalized(original)!==patched)
  changes.push({file:route,old:original,next:original.includes("\r\n")?patched.replace(/\n/g,"\r\n"):patched});
 if(!changes.length){console.log("PASS: Redirect-after-Push fix already installed.");process.exit(0);}
 const backup=".crm-portal-navigation-backup-"+new Date().toISOString().replace(/[:.]/g,"-");
 fs.mkdirSync(backup);
 for(const item of changes)if(item.old!==null){
  const where=path.join(backup,item.file);
  fs.mkdirSync(path.dirname(where),{recursive:true});
  fs.writeFileSync(where,item.old,"utf8");
 }
 const written=[];
 try{
  for(const item of changes){
   fs.mkdirSync(path.dirname(item.file),{recursive:true});
   fs.writeFileSync(item.file,item.next,"utf8");
   written.push(item);
  }
 }catch(e){
  for(const item of written.reverse()){
   if(item.old===null)fs.rmSync(item.file,{force:true});
   else fs.writeFileSync(item.file,item.old,"utf8");
  }
  throw e;
 }
 console.log("PASS: On verified Portal publication, CRM navigates to the exact published package.");
 console.log("BACKUP:",backup);
 for(const item of changes)console.log("UPDATED:",item.file);
 console.log("NOTE: Linking, pricing approval and backend deployment requirements are preserved.");
}catch(e){console.error(e instanceof Error?e.message:e);process.exitCode=1;}
