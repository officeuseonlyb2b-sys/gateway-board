/**
 * Backup-safe original PDF recovery installer, preserving local CRM changes.
 * Preflight: CRM_PDF_EVIDENCE_PREFLIGHT_ONLY=1 node scripts/install-pdf-original-evidence-recovery.cjs
 * Installer uses git show; fetch the named feature branch before execution.
 */
const fs=require("node:fs");
const cp=require("node:child_process");
const oldRef="52c8426";
const freshRef="origin/fix/real-3page-pdf-autofill-20261209";
const uiPath="src/routes/_authenticated/brochures/itineraries.tsx";
const newFiles=["src/lib/pdf-original-evidence-cache.ts","src/lib/pdf-original-evidence-verify.ts"];
const source=(ref,path)=>cp.execFileSync("git",["show",ref+":"+path],{encoding:"utf8",maxBuffer:16*1024*1024}).replace(/\r\n/g,"\n");
const count=(a,b)=>a.split(b).length-1;
function section(code,start,end,name){
 const a=code.indexOf(start);
 const b=code.indexOf(end,a+start.length);
 if(a<0||b<=a)throw Error(name+": source marker not found");
 return code.slice(a,b);
}
function replace(code,oldValue,newValue,name){
 if(!oldValue||!newValue)throw Error(name+": empty patch");
 if(code.includes(newValue))return code;
 if(count(code,oldValue)!==1)throw Error(name+": existing local CRM differs; stopped before any writes");
 return code.replace(oldValue,newValue);
}
function insert(code,anchor,text,name){
 if(code.includes(text))return code;
 if(count(code,anchor)!==1)throw Error(name+": local CRM insertion point differs; stopped before any writes");
 return code.replace(anchor,text+anchor);
}
const old=source(oldRef,uiPath);
const next=source(freshRef,uiPath);
if(!fs.existsSync(uiPath))throw Error("Run in the correct CRM feature folder.");
const local=fs.readFileSync(uiPath,"utf8").replace(/\r\n/g,"\n");
let ui=local;
ui=insert(ui,'import { persistReviewedPdfBrochureVersion }',
 section(next,'import { cacheOriginalReviewPdf, loadOriginalReviewPdf, removeOriginalReviewPdf }','import { persistReviewedPdfBrochureVersion }',"Imports"),
 "Import original evidence recovery helpers");
ui=replace(ui,'  const [pdfSourceFile, setPdfSourceFile] = useState<File | null>(null);',
 section(next,'  const [pdfSourceFile, setPdfSourceFile]','  const [pdfPricingReviewed,',"State"),
 "Retain original-file loading state");
ui=replace(ui,'  const pdfCostingInput = useRef<HTMLInputElement>(null);',
 section(next,'  const pdfCostingInput = useRef<HTMLInputElement>(null);','  const editorRef =',"Input ref"),
 "Add separate original-file picker reference");
ui=insert(ui,'  useEffect(() => {\n    if (!record.portalSnapshot?.id) return;',
 section(next,'  // Recover the original reviewed file after a browser refresh.',
 '  useEffect(() => {\n    if (!record.portalSnapshot?.id) return;',"Restoration effect"),
 "Recover original file after refresh");
ui=insert(ui,'  const handlePdfCosting = async (file?: File) => {',
 section(next,'  // Selecting the original PDF HERE does not import or replace any itinerary,',
 '  const handlePdfCosting = async (file?: File) => {',"Attach callback"),
 "Attach PDF without changing saved Programme, overview or banner");
ui=replace(ui,
 '      setPdfSourceFile(file);\n      setPdfPricingReviewed(false);',
 section(next,'      if (source.importIdentity?.startsWith("crm-pdf-review:")) {',
 '      setPdfPricingReviewed(false);',"New PDF cache insertion") + '      setPdfPricingReviewed(false);',
 "Cache verified original PDF without disturbing other local import logic");
ui=replace(ui,
 section(old,'    if (!pdfSourceFile) return toast.error(','      await saveServerConfirmedPdfBrochureVersion(brochure);',"Old pricing save"),
 section(next,'    if (!pdfPricingReviewed) return toast.error(','      await saveServerConfirmedPdfBrochureVersion(brochure);',"New pricing save"),
 "Save reviewed prices with automatically restored original PDF");
const setRows='      setRecords(items => [next, ...items.filter(item => item.id !== next.id)]);\n';
ui=replace(ui,setRows,setRows+section(next,
 '      // Private server evidence is now retained, so remove local PDF bytes.',
 '      toast.success("Original PDF and ',"Cache cleanup"),"Purge local original after server confirmation");
ui=replace(ui,
 section(old,'            <input ref={pdfCostingInput} type="file"',
 '            <input ref={workbookInput} type="file"',"Old file input"),
 section(next,'            <input ref={pdfCostingInput} type="file"',
 '            <input ref={workbookInput} type="file"',"New file input"),
 "Add attach-only original PDF input");
ui=replace(ui,
 '                        {!pdfSourceFile && <p className="text-xs text-amber-700">Re-upload the original PDF to bind these prices to their private original source evidence.</p>}\n',
 section(next,'                        {pdfSourceFile\n',
 '                      </div>\n                    )}',"Attach-only picker UI"),
 "Offer original attachment without resetting itinerary");

for(const required of ["Attach Original PDF — Keep Existing Itinerary",
  "assertOriginalReviewMatchesItinerary(fresh.data, record)",
  "const original = pdfSourceFile || await loadOriginalReviewPdf",
  "cacheOriginalReviewPdf(source.importIdentity, file, user?.id)"]){
 if(!ui.includes(required))throw Error("Final source integrity guard failed: "+required);
}
const targets=[[uiPath,ui]];
for(const path of newFiles){
 const content=source(freshRef,path);
 if(fs.existsSync(path)){
   if(fs.readFileSync(path,"utf8").replace(/\r\n/g,"\n")!==content)
     throw Error("Existing helper modified, refusing to overwrite: "+path);
 }else targets.push([path,content]);
}
const changed=targets.filter(([p,s])=>!fs.existsSync(p)||fs.readFileSync(p,"utf8").replace(/\r\n/g,"\n")!==s);
if(process.env.CRM_PDF_EVIDENCE_PREFLIGHT_ONLY==="1"){
 console.log("PASS: NO-WRITE original PDF evidence preflight ("+changed.length+" files).");
 process.exit(0);
}
const stamp=new Date().toISOString().replace(/[^0-9]/g,"").slice(0,14);
const backups=[],created=[];
try{
 for(const [path,content] of changed){
  if(fs.existsSync(path)){
    const backup=path+".before-pdf-evidence-"+stamp+".bak";
    fs.copyFileSync(path,backup);backups.push([path,backup]);
  }else created.push(path);
  fs.writeFileSync(path,content,"utf8");console.log("PATCHED:",path);
 }
 const result=cp.spawnSync(process.platform==="win32"?"npm.cmd":"npm",
    ["run","build:dev"],{stdio:"inherit",shell:process.platform==="win32",timeout:180_000});
 if(result.status!==0)throw Error("CRM development build failed");
 console.log("PASS: PDF attachment without draft reset and refresh recovery installed.");
 console.log("PASS: CRM development build; original file still requires server checksum and independent pricing approval.");
}catch(e){
 for(const [p,backup] of backups.reverse())fs.copyFileSync(backup,p);
 for(const p of created.reverse())if(fs.existsSync(p))fs.unlinkSync(p);
 console.error("ROLLED BACK PDF evidence integration:",String(e));
 process.exitCode=1;
}
