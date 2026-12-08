// Safely install actionable Push-to-Portal readiness UI into the user's
// customized local CRM without replacing unrelated itinerary code.
// Preflight every unique anchor before changing any file.
const fs=require("node:fs"),path=require("node:path"),cp=require("node:child_process");
const remote="origin/fix/portal-push-readiness-actionable-20261208";
const route="src/routes/_authenticated/brochures/itineraries.tsx";
const files=["src/lib/portal-push-readiness.ts","scripts/test-portal-push-readiness.ts","scripts/test-portal-push-button-v2.cjs"];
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

/** Locate the actual JSX Push button, not a static copy of the whole tag. */
function buttonOpenEnd(source, start) {
  let braces=0, quote="", escaped=false, lineComment=false, blockComment=false;
  for(let i=start;i<source.length;i++){
    const ch=source[i],next=source[i+1];
    if(lineComment){if(ch==="\n")lineComment=false;continue;}
    if(blockComment){if(ch==="*"&&next==="/"){blockComment=false;i++;}continue;}
    if(quote){
      if(escaped){escaped=false;continue;}
      if(ch==="\\"){escaped=true;continue;}
      if(ch===quote)quote="";
      continue;
    }
    if(ch==="/"&&next==="/"){lineComment=true;i++;continue;}
    if(ch==="/"&&next==="*"){blockComment=true;i++;continue;}
    if(ch==="'"||ch==='"'||ch.charCodeAt(0)===96){quote=ch;continue;}
    if(ch==="{"){braces++;continue;}
    if(ch==="}"){braces--;if(braces<0)abort("Invalid JSX attribute brace");continue;}
    if(ch===">"&&braces===0)return i;
    if(i-start>4000)break;
  }
  abort("Cannot parse unique Push to Portal Button opening tag");
}
function matchingAttributeExpression(tag,openBrace){
  let level=0,quote="",escaped=false;
  for(let i=openBrace;i<tag.length;i++){
    const ch=tag[i];
    if(quote){
      if(escaped){escaped=false;continue;}
      if(ch==="\\"){escaped=true;continue;}
      if(ch===quote)quote="";
      continue;
    }
    if(ch==="'"||ch==='"'||ch.charCodeAt(0)===96){quote=ch;continue;}
    if(ch==="{")level++;
    if(ch==="}"){
      level--;
      if(level===0)return i+1;
      if(level<0)break;
    }
  }
  abort("Cannot parse JSX Button attribute expression safely");
}
function replaceProp(tag,name,newValue) {
  const matches=[...tag.matchAll(new RegExp("(^|\\s)("+name+"\\s*=)","g"))];
  if(matches.length>1)abort("Duplicate "+name+" on Portal Button");
  if(!matches.length)return tag.slice(0,-1)+" "+name+"={"+newValue+"}>";
  const start=matches[0].index+matches[0][1].length;
  let valueStart=start+matches[0][2].length;
  while(/\s/.test(tag[valueStart]))valueStart++;
  let end;
  if(tag[valueStart]==="{")end=matchingAttributeExpression(tag,valueStart);
  else if(tag[valueStart]==='"'||tag[valueStart]==="'"){
    const quote=tag[valueStart];end=tag.indexOf(quote,valueStart+1);
    if(end<0)abort("Unclosed "+name+" attribute on Portal Button");end++;
  }else abort("Cannot safely understand "+name+" prop format");
  const prior=tag.slice(start,end);
  if(name==="onClick"&&!/(?:pushToPortal|clickPushToPortal)/.test(prior))
    abort("Custom Portal Push click handler needs explicit review");
  if(name==="disabled"&&!/publishingPortal/.test(prior))
    abort("Custom Portal Push disabled guard lacks publishingPortal; requires review");
  return tag.slice(0,start)+name+"={"+newValue+"}"+tag.slice(end);
}
function patchPushButton(source) {
  const candidates=[];
  for(const match of source.matchAll(/<Button\b/g)){
    const start=match.index;
    const end=buttonOpenEnd(source,start);
    const close=source.indexOf("</Button>",end+1);
    if(close<0||close-end>1900)continue;
    const child=source.slice(end+1,close);
    if(!child.includes("Push to Portal")||!child.includes("Publishing"))continue;
    candidates.push({start,end,close,opening:source.slice(start,end+1)});
  }
  if(candidates.length!==1)
    abort("Expected one real Push to Portal Button, found "+candidates.length+"; inspect the local button.");
  const b=candidates[0];
  const updated=replaceProp(replaceProp(b.opening,"disabled","publishingPortal"),"onClick","clickPushToPortal");
  return {code:source.slice(0,b.start)+updated+source.slice(b.end+1),original:b.opening,updated};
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

  if(!code.includes('onClick={clickPushToPortal}')){
    const patch=patchPushButton(code);
    code=patch.code;
    console.log("SAFE: Preserved local Push button markup; updated only disabled/onClick props.");
  }
  if(!code.includes('aria-label="Portal publishing requirements"')){
    const display=extract(remoteRoute,
      "              {!publishReadiness.canPublish && (",
      "              {validation.length > 0 &&", "requirements display");
    const candidates=[];
    for(const match of code.matchAll(/<Button\b/g)){
      const pos=match.index,end=buttonOpenEnd(code,pos),close=code.indexOf("</Button>",end+1);
      if(close<0||close-end>1900)continue;
      const child=code.slice(end+1,close);
      if(child.includes("Push to Portal")&&child.includes("Publishing"))
        candidates.push(close+"</Button>".length);
    }
    if(candidates.length!==1)abort("Cannot locate unique Push button checklist position");
    const checklist="\n                <div className=\"col-span-2\">"+
      "\n"+display.trimEnd()+"\n                </div>";
    code=code.slice(0,candidates[0])+checklist+code.slice(candidates[0]);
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
