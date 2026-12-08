// CRM PDF Brochure review → independent approval integration.
// Three-way, all-or-nothing: does not reset/checkout/stage/deploy, and keeps
// local edits unless Git cannot merge the changed lines without a conflict.
const fs=require("node:fs"),path=require("node:path"),os=require("node:os"),cp=require("node:child_process");
const base="origin/fix/pdf-matrix-276-price-fragments-20261208";
const feature="origin/feature/pdf-brochure-authoritative-publish-review-20261208";
const git=(args)=>cp.execFileSync("git",args,{encoding:"utf8",maxBuffer:30*1024*1024,stdio:["ignore","pipe","pipe"]});
const normal=(s)=>s.replace(/\r\n/g,"\n");
function content(ref,file){return git(["show",ref+":"+file]);}
const planned=[],temporary=fs.mkdtempSync(path.join(os.tmpdir(),"crm-pdf-review-merge-"));
try{
  const status=git(["diff","--name-status",base,feature]).trim().split(/\r?\n/).filter(Boolean);
  if(!status.length){console.log("PASS: No feature differences remain.");process.exit(0);}
  for(const line of status){
    const [kind,file]=line.split("\t");
    if(!file||!/^(A|M)$/.test(kind))throw Error("STOP: Unsupported change "+line+"; nothing written.");
    const target=normal(content(feature,file));
    const previous=fs.existsSync(file)?fs.readFileSync(file,"utf8"):null;
    if(kind==="A"){
      if(previous!==null && normal(previous)!==target)
        throw Error("STOP: New feature path already has local custom data: "+file+"; nothing written.");
      if(previous===null)planned.push({file,previous,next:target});
      continue;
    }
    if(previous===null)throw Error("STOP: Existing CRM path is missing: "+file+"; nothing written.");
    const old=normal(previous),ancestor=normal(content(base,file));
    if(old===target)continue;
    let merged=target;
    if(old!==ancestor){
      const currentPath=path.join(temporary,"local.txt");
      const basePath=path.join(temporary,"base.txt");
      const targetPath=path.join(temporary,"feature.txt");
      fs.writeFileSync(currentPath,old);
      fs.writeFileSync(basePath,ancestor);
      fs.writeFileSync(targetPath,target);
      try { merged=cp.execFileSync("git",["merge-file","-p","--diff3",currentPath,basePath,targetPath],{encoding:"utf8",maxBuffer:30*1024*1024,stdio:["ignore","pipe","pipe"]}); }
      catch(error) {
        throw Error("STOP: Local custom changes require a human three-way merge in "+file+
          "; NO files were changed. Review the conflicting source before retrying.");
      }
    }
    if(merged!==old)
      planned.push({file,previous,next:previous.includes("\r\n")?merged.replace(/\n/g,"\r\n"):merged});
  }
  if(!planned.length){console.log("PASS: PDF Brochure review integration is already applied.");process.exit(0);}
  const backup=".crm-reviewed-pdf-publishing-backup-"+new Date().toISOString().replace(/[:.]/g,"-");
  fs.mkdirSync(backup);
  for(const item of planned){
    if(item.previous===null)continue;
    const location=path.join(backup,item.file);
    fs.mkdirSync(path.dirname(location),{recursive:true});
    fs.writeFileSync(location,item.previous,"utf8");
  }
  const written=[];
  try{
    for(const item of planned){
      fs.mkdirSync(path.dirname(item.file),{recursive:true});
      fs.writeFileSync(item.file,item.next,"utf8");
      written.push(item);
    }
  }catch(error){
    for(const item of written.reverse()){
      if(item.previous===null)fs.rmSync(item.file,{force:true});
      else fs.writeFileSync(item.file,item.previous,"utf8");
    }
    throw error;
  }
  console.log("PASS: Reviewed-PDF Brochure integration safely merged into local CRM.");
  console.log("BACKUP:",backup);
  planned.forEach(item=>console.log("UPDATED:",item.file));
  console.log("NEXT: Run the new tests and build locally. Do not deploy or submit production data yet.");
}catch(error){
  console.error(error instanceof Error?error.message:error);
  process.exitCode=1;
}finally{
  fs.rmSync(temporary,{recursive:true,force:true});
}
