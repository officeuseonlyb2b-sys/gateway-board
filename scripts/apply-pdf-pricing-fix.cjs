// Guarded PDF pricing merge for locally customized Itinerary Builder.
const fs=require("node:fs"), path=require("node:path"),cp=require("node:child_process");
const branch="origin/fix/itinerary-pdf-source-pricing-review-20261208";
const pp="src/lib/itinerary-costing-pdf.ts",up="src/routes/_authenticated/brochures/itineraries.tsx",tp="scripts/test-itinerary-pdf-source-prices.ts";
const read=p=>fs.readFileSync(p,"utf8");
const remote=p=>cp.execFileSync("git",["show",branch+":"+p],{encoding:"utf8",maxBuffer:12*1024*1024});
const unique=(s,needle,name)=>{if(s.split(needle).length!==2)throw Error("STOP: "+name+" mismatch — no files changed.")};
try{
  const origParser=read(pp),origPage=read(up),remoteParser=remote(pp),remotePage=remote(up),remoteTest=remote(tp);
  let parser=origParser,page=origPage;
  const a=remoteParser.indexOf("/** Values from a draft review"),b=remoteParser.indexOf("const clean =",a);
  if(a<0||b<=a)throw Error("STOP: Missing reviewed extractor in GitHub.");
  if(!parser.includes("function extractSourceSellingPrices(")){
    unique(parser,"const clean = (value: unknown)","parser insertion point");
    parser=parser.replace("const clean = (value: unknown)",remoteParser.slice(a,b)+"const clean = (value: unknown)");
  }
  const begin=parser.indexOf("const data: Partial<ItineraryRecord> = {"),end=parser.indexOf("return { data, warnings",begin);
  if(begin<0||end<=begin)throw Error("STOP: Local PDF data object differs.");
  let data=parser.slice(begin,end);
  if(!/sourcePricing:\s*extractedPrices\b/.test(data)){
    const matcher=/^([ \t]*)sourcePricing\s*:\s*[\s\S]*?(?=\n[ \t]*(?:sourceHotelSupplements|fieldSources)\s*:)/m;
    const hit=data.match(matcher);
    if(hit)data=data.replace(matcher,hit[1]+"sourcePricing: extractedPrices,");
    else if(!data.includes("sourcePricing:")){
      if(!/^[ \t]*fieldSources\s*:/m.test(data))throw Error("STOP: Pricing insertion anchor missing.");
      data=data.replace(/^([ \t]*fieldSources\s*:)/m,"    sourcePricing: extractedPrices,\n$1");
    }else throw Error("STOP: Local pricing field cannot be safely merged.");
  }
  parser=parser.slice(0,begin)+data+parser.slice(end);
  if(!parser.includes("const extractedPrices = extractSourceSellingPrices(fragments);")){
    unique(parser,"const warnings: string[] = [];","warnings anchor");
    parser=parser.replace("const warnings: string[] = [];","const extractedPrices = extractSourceSellingPrices(fragments);\n  const warnings: string[] = [];");
  }
  if(!parser.includes("if (extractedPrices.length) warnings.push(")){
    const anchor="const warnings: string[] = [];";
    parser=parser.replace(anchor,anchor+'\n  if (extractedPrices.length) warnings.push(extractedPrices.length + " selling-price rows imported as PDF reference only; approved Brochure Costing is still required.");');
  }
  if(!parser.includes("sourcePricing: extractedPrices"))throw Error("STOP: PDF pricing field not merged.");
  const uiStart=remotePage.indexOf("{Array.isArray(record.sourcePricing)"),uiAnchor="{pdfImportSummary.warnings.length > 0 && <details";
  const uiEnd=remotePage.indexOf(uiAnchor,uiStart);
  if(uiStart<0||uiEnd<=uiStart)throw Error("STOP: Reviewed UI section unavailable.");
  if(!page.includes("Imported selling prices — PDF reference only")){
    unique(page,uiAnchor,"local PDF review panel");
    page=page.replace(uiAnchor,remotePage.slice(uiStart,uiEnd)+uiAnchor);
  }
  const changes=[[pp,origParser,parser],[up,origPage,page]].filter(x=>x[1]!==x[2]);
  const makeTest=!fs.existsSync(tp);
  if(!changes.length&&!makeTest){console.log("PASS: Fix already present.");process.exit(0)}
  const backup=".crm-pricing-backup-"+new Date().toISOString().replace(/[:.]/g,"-");
  fs.mkdirSync(backup);
  for(const [p,old]of changes)fs.writeFileSync(path.join(backup,path.basename(p)),old,"utf8");
  const done=[];
  try{
    for(const [p,,next]of changes){fs.writeFileSync(p,next,"utf8");done.push(p)}
    if(makeTest){fs.mkdirSync(path.dirname(tp),{recursive:true});fs.writeFileSync(tp,remoteTest,"utf8");done.push(tp)}
  }catch(err){
    for(const p of done){const saved=path.join(backup,path.basename(p));if(fs.existsSync(saved))fs.copyFileSync(saved,p);else if(p===tp)fs.rmSync(tp,{force:true})}
    throw err;
  }
  console.log("PASS: PDF selling-price review imported into existing local code.");
  console.log("BACKUP: "+backup);
}catch(err){console.error(err.message);process.exitCode=1}
