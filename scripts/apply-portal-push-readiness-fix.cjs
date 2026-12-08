// Safely install actionable Push-to-Portal readiness UI into the user's
// customized local CRM without replacing unrelated itinerary code.
// Preflight every unique anchor before changing any file.
const fs=require("node:fs"),path=require("node:path"),cp=require("node:child_process");
const remote="origin/fix/portal-push-readiness-actionable-20261208";
const route="src/routes/_authenticated/brochures/itineraries.tsx";
const files=["src/lib/portal-push-readiness.ts","scripts/test-portal-push-readiness.ts"];
const git=(file)=>cp.execFileSync("git",["show",remote+":"+file],{encoding:"utf8",maxBuffer:20*1024*1024,stdio:["ignore","pipe","pipe"]}).replace(/\r\n/g,"\n");
const norm=(v)=>v.replace(/\r\n/g,"\n");
const changes=[];
const abort=(message)=>{throw Error("STOP: "+message+"; no CRM files changed.");};
function unique(source,needle,label){
  const p=source.indexOf(needle);
  if(p<0||source.indexOf(needle,p+needle.length)!==-1)abort("Local "+label+" is missing/ambiguous");
  return p;
}
function insertAfter(source,needle,text,label){
  const p=unique(source,needle,label);
  return source.slice(0,p+needle.length)+text+source.slice(p+needle.length);
}
function extract(source,begin,end,label){
  const i=unique(source,begin,label+" start"),j=source.indexOf(end,i+begin.length);
  if(j<0)abort("Updated "+label+" end not found");
  return source.slice(i,j);
}
try {
  for(const file of files){
    const content=git(file),old=fs.existsSync(file)?fs.readFileSync(file,"utf8"):null;
    if(old!==null&&norm(old)!==content)abort("Existing customized file "+file);
    if(old===null)changes.push({file,old:null,next:content});
  }
  if(!fs.existsSync(route))abort("Itinerary route source missing");
  const old=fs.readFileSync(route,"utf8"),remoteRoute=git(route);
  let code=norm(old);
  const importMarker='import { publishedPortalDestination } from "@/lib/portal-destination";';
  if(!code.includes('import { portalPublishReadiness } from "@/lib/portal-push-readiness";'))
    code=insertAfter(code,importMarker,'\nimport { portalPublishReadiness } from "@/lib/portal-push-readiness";',"Portal destination import");
  if(!code.includes("const [showPortalReadiness, setShowPortalReadiness]"))
    code=insertAfter(code,'  const [portalPreview, setPortalPreview] = useState(false);',
      '\n  const [showPortalReadiness, setShowPortalReadiness] = useState(false);',"Portal preview state");
  if(!code.includes("  const publishReadiness = portalPublishReadiness({")){
    const calculation=extract(remoteRoute,"  const publishReadiness = portalPublishReadiness({",
      "  const linkedPricingCoverage", "readiness calculation");
    code=insertAfter(code,"  const validation = itineraryValidation(record, programmes);",
      "\n"+calculation.trimEnd(),"itinerary validation");
  }
  if(!code.includes("  const clickPushToPortal = () => {")){
    const handler=extract(remoteRoute,"  const navigateToPublishRequirement = (key:",
      "  const pushToPortal = async () => {","readiness click handler");
    const anchor="  const pushToPortal = async () => {";
    const point=unique(code,anchor,"published package handler");
    code=code.slice(0,point)+handler+code.slice(point);
  }
  const oldButton='<Button className="h-9 text-xs" disabled={publishingPortal || !portalBrochureEligible || record.portalSnapshot?.status !== "Approved"} title={record.portalSnapshot?.status === "Approved" ? undefined : "A separate Super Admin must approve the server snapshot first."} onClick={() => void pushToPortal()}><CloudUpload className="mr-1.5 h-3.5 w-3.5" />{publishingPortal ? "Publishing…" : "Push to Portal"}</Button>';
  const newButton='<Button className="h-9 text-xs" disabled={publishingPortal} title={publishReadiness.canPublish ? "Publish the approved package to Portal" : "Click to see missing Programme, content, Brochure pricing and approval requirements"} onClick={clickPushToPortal}><CloudUpload className="mr-1.5 h-3.5 w-3.5" />{publishingPortal ? "Publishing…" : "Push to Portal"}</Button>';
  if(!code.includes('onClick={clickPushToPortal}')){
    unique(code,oldButton,"old disabled Push button");
    code=code.replace(oldButton,newButton);
  }
  if(!code.includes('aria-label="Portal publishing requirements"')){
    const display=extract(remoteRoute,"              {!publishReadiness.canPublish && (",
      "              {validation.length > 0 &&", "requirements display");
    const footer='<p className="text-center text-[10px] text-slate-500">{portalBrochureEligible ? "Publishing is confirmed only after protected backend readback." : "Portal accepts Brochure Costing packages only. B2B/B2C costing itineraries are internal and cannot be published."}</p>';
    code=insertAfter(code,footer,"\n"+display.trimEnd()+"\n","Portal publishing status footer");
  }
  const bannerOld='<div className="md:col-span-6">\n                <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2"><label className={labelClass + " mb-0"}>Package Banner Image *</label>';
  const bannerNew='<div id="portal-package-banner-panel" className="md:col-span-6">\n                <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2"><label className={labelClass + " mb-0"}>Package Banner Image *</label>';
  if(code.includes(bannerOld))code=code.replace(bannerOld,bannerNew);
  for(const required of [
    'import { portalPublishReadiness }',
    "const [showPortalReadiness, setShowPortalReadiness]",
    "const publishReadiness = portalPublishReadiness({",
    "const clickPushToPortal = () => {",
    'onClick={clickPushToPortal}',
    'aria-label="Portal publishing requirements"'
  ])if(!code.includes(required))abort("Post-merge required marker "+required);
  if(norm(old)!==code)changes.push({file:route,old,next:old.includes("\r\n")?code.replace(/\n/g,"\r\n"):code});
  if(!changes.length){console.log("PASS: Actionable Push readiness was already installed.");process.exit(0)}
  const backup=".crm-push-readiness-backup-"+new Date().toISOString().replace(/[:.]/g,"-");
  fs.mkdirSync(backup);
  for(const item of changes)if(item.old!==null){
    const target=path.join(backup,item.file);
    fs.mkdirSync(path.dirname(target),{recursive:true});
    fs.writeFileSync(target,item.old,"utf8");
  }
  const written=[];
  try{
    for(const item of changes){
      fs.mkdirSync(path.dirname(item.file),{recursive:true});
      fs.writeFileSync(item.file,item.next,"utf8");
      written.push(item);
    }
  }catch(err){
    for(const item of written.reverse()){
      if(item.old===null)fs.rmSync(item.file,{force:true});
      else fs.writeFileSync(item.file,item.old,"utf8");
    }
    throw err;
  }
  console.log("PASS: Push to Portal button is now clickable for missing-step diagnostics; actual server publication remains protected.");
  console.log("BACKUP:",backup);
  changes.forEach(item=>console.log("UPDATED:",item.file));
}catch(error){console.error(error instanceof Error?error.message:error);process.exitCode=1;}
