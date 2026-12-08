// Scoped, backup-first fix for verified Programme disappearing from CRM UI.
// Does NOT deploy SQL/Edge, alter price approvals, or replace custom code.
const fs=require("node:fs"),path=require("node:path"),cp=require("node:child_process");
const ref="origin/fix/pdf-cloud-programme-selector-and-pdf-edge-preflight-20261208";
const route="src/routes/_authenticated/brochures/itineraries.tsx";
const created=["src/lib/pdf-verified-programme-selector.ts","scripts/test-pdf-cloud-programme-selector.ts"];
const fetch=file=>cp.execFileSync("git",["show",ref+":"+file],{
  encoding:"utf8",maxBuffer:24*1024*1024,stdio:["ignore","pipe","pipe"]
}).replace(/\r\n/g,"\n");
const nl=v=>v.replace(/\r\n/g,"\n");
const fail=why=>{throw Error("STOP: "+why+"; no existing CRM files were modified.")};
const replacements=[];
function once(s,a,b,label){
  const pos=s.indexOf(a);
  if(pos<0||s.indexOf(a,pos+a.length)>=0)fail("Local "+label+" changed/ambiguous");
  return s.slice(0,pos)+b+s.slice(pos+a.length);
}
function getBetween(s,a,b,label){
  const i=s.indexOf(a);
  if(i<0||s.indexOf(a,i+a.length)>=0)fail("Reviewed "+label+" start changed");
  const j=s.indexOf(b,i+a.length);
  if(j<0)fail("Reviewed "+label+" end changed");
  return s.slice(i,j);
}
try{
  for(const file of created){
    const content=fetch(file);
    const existing=fs.existsSync(file)?fs.readFileSync(file,"utf8"):null;
    if(existing!==null&&nl(existing)!==content)fail("Existing customized file "+file);
    if(existing===null)replacements.push({file,old:null,next:content});
  }
  if(!fs.existsSync(route))fail("Itinerary Builder route not found");
  const original=fs.readFileSync(route,"utf8"),upstream=fetch(route);
  let current=nl(original);
  const im='import { portalPublishReadiness } from "@/lib/portal-push-readiness";';
  const addedImport='import { cloudVerifiedProgrammeForRecord, programmeCatalogueWithVerifiedPdf, type PdfVerifiedProgrammeSelection } from "@/lib/pdf-verified-programme-selector";';
  if(!current.includes(addedImport))
    current=once(current,im,im+"\n"+addedImport,"Portal readiness import");
  const state='  const [savingPdfRouting, setSavingPdfRouting] = useState(false);';
  const proof='  const [pdfCloudVerifiedProgramme, setPdfCloudVerifiedProgramme] = useState<PdfVerifiedProgrammeSelection | null>(null);';
  if(!current.includes(proof))
    current=once(current,state,proof+"\n"+state,"PDF verified programme state");
  const start='  const selectedProgramme = programmes.find((programme) => programme.id === record.programmeId);';
  const end='  const directlyLinkedVersion = brochures.find(';
  const reviewed=getBetween(upstream,'  const cloudVerifiedSelection = cloudVerifiedProgrammeForRecord(record, pdfCloudVerifiedProgramme);',end,"verified selector");
  if(!current.includes('  const cloudVerifiedSelection = cloudVerifiedProgrammeForRecord(')){
    const oldSelector=getBetween(current,start,end,"current Programme selector");
    if(!oldSelector.includes("buildProgrammeRoutingRegistry(programmes,") ||
       !oldSelector.includes("costedProgrammeChoices(programmes,") ||
       !oldSelector.includes("searchProgrammes(programmes,"))
      fail("Local Programme selector customized; no unreviewed replacement");
    current=once(current,oldSelector,reviewed,"programme selector");
  }
  const oldValidation='  const validation = itineraryValidation(record, programmes);';
  const newValidation='  const validation = itineraryValidation(record, effectiveProgrammes);';
  if(!current.includes(newValidation))
    current=once(current,oldValidation,newValidation,"publish validation");
  const oldReset='    setPdfProgrammeVerification(null);\n    setPdfSourceFile(null);';
  const newReset='    setPdfProgrammeVerification(null);\n    setPdfCloudVerifiedProgramme(null);\n    setPdfSourceFile(null);';
  const resetCount=current.split(oldReset).length-1;
  if(resetCount===2)current=current.split(oldReset).join(newReset);
  else if(resetCount!==0)fail("Only some PDF import resets were customized");
  const autoStart='  const autoVerifyPdfProgramme = async (imported: ItineraryRecord): Promise<ItineraryRecord> => {';
  if(!current.includes(autoStart+"\n    setPdfCloudVerifiedProgramme(null);"))
    current=once(current,autoStart,autoStart+"\n    setPdfCloudVerifiedProgramme(null);","Cloud verification entry");
  const match='      if (result.status === "matched") {\n        const row = result.routing;';
  const insert=match+'\n        setPdfCloudVerifiedProgramme({\n          itineraryId: imported.id,\n          programme: result.programme,\n          routingFingerprint: row.routing_fingerprint,\n        });';
  if(!current.includes('        setPdfCloudVerifiedProgramme({\n          itineraryId: imported.id,'))
    current=once(current,match,insert,"Cloud verification match");
  for(const marker of [addedImport,proof,'cloudVerifiedProgrammeForRecord(record, pdfCloudVerifiedProgramme)',
       'itineraryValidation(record, effectiveProgrammes)','setPdfCloudVerifiedProgramme(null);',
       'setPdfCloudVerifiedProgramme({','onClick={clickPushToPortal}'])
    if(!current.includes(marker))fail("Required outcome missing: "+marker);
  if(nl(original)!==current)replacements.push({
    file:route,old:original,next:original.includes("\r\n")?current.replace(/\n/g,"\r\n"):current
  });
  if(replacements.length===0){console.log("PASS: PDF Cloud Programme selector fix already installed.");process.exit(0)}
  const backup=".crm-pdf-cloud-selector-backup-"+new Date().toISOString().replace(/[:.]/g,"-");
  fs.mkdirSync(backup);
  for(const item of replacements)if(item.old!==null){
    const dest=path.join(backup,item.file);
    fs.mkdirSync(path.dirname(dest),{recursive:true});
    fs.writeFileSync(dest,item.old,"utf8");
  }
  const written=[];
  try{
    for(const item of replacements){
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
  console.log("PASS: Verified PDF Programme remains linked in selector and content validation during registry refresh.");
  console.log("BACKUP:",backup);
  replacements.forEach(item=>console.log("UPDATED:",item.file));
  console.log("NOTE: Brochure price backend CORS/deployment still needs an independent live preflight test.");
}catch(e){console.error(e instanceof Error?e.message:e);process.exitCode=1;}
