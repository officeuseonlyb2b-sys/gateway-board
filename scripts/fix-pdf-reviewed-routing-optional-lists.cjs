// Narrow hotfix for missing optional inclusion/exclusion arrays in reviewed PDF routing.
// Does not overwrite the local CRM, reset branches, modify backend or deploy.
const fs=require("node:fs"),path=require("node:path"),cp=require("node:child_process");
const ref="origin/feature/pdf-reviewed-routing-link-20261208";
const source="src/lib/pdf-routing-review.ts";
const test="scripts/test-pdf-reviewed-routing.ts";
const show=(file)=>cp.execFileSync("git",["show",ref+":"+file],{encoding:"utf8",maxBuffer:8*1024*1024});
const once=(value,fragment,description)=>{
  const parts=value.split(fragment);
  if(parts.length!==2)throw Error("STOP: Expected unique "+description+" was not found; no files changed.");
};
try {
  const finalSource=show(source),finalTest=show(test);
  const localSource=fs.readFileSync(source,"utf8"),localTest=fs.readFileSync(test,"utf8");
  const oldLines='    inclusions: [...record.inclusions],\n    exclusions: [...record.exclusions],';
  const newLines='    inclusions: Array.isArray(record.inclusions) ? [...record.inclusions] : [],\n    exclusions: Array.isArray(record.exclusions) ? [...record.exclusions] : [],';
  if(!finalSource.includes(newLines))throw Error("STOP: Remote source fix is missing.");
  let updatedSource=localSource;
  if(!localSource.includes(newLines)){
    once(localSource,oldLines,"reviewed PDF optional lists");
    updatedSource=localSource.replace(oldLines,newLines);
  }
  const anchor='const created = reviewedPdfProgramme(base,"44444444-4444-4444-8444-444444444444","empind05");';
  const after='assert.equal(created.snapshot.startCity, "Indore");';
  const idx=finalTest.indexOf(anchor),end=finalTest.indexOf(after,idx+anchor.length);
  if(idx<0||end<0)throw Error("STOP: Remote test assertions are not found.");
  const assertions=finalTest.slice(idx+anchor.length,end);
  if(!assertions.includes('Missing inclusions should be empty')||!assertions.includes('populated.programme.exclusions'))
    throw Error("STOP: Remote regression tests do not cover the fix.");
  let updatedTest=localTest;
  if(!localTest.includes('Missing inclusions should be empty')){
    once(localTest,anchor,"existing PDF review test fixture");
    updatedTest=localTest.replace(anchor,anchor+assertions);
  }
  const changes=[
    {file:source,old:localSource,next:updatedSource},
    {file:test,old:localTest,next:updatedTest}
  ].filter(x=>x.old!==x.next);
  if(!changes.length){console.log("PASS: PDF reviewed-routing optional-list fix already applied.");process.exit(0);}
  const backup=".crm-pdf-routing-list-hotfix-backup-"+new Date().toISOString().replace(/[:.]/g,"-");
  fs.mkdirSync(backup,{recursive:false});
  for(const x of changes){
    const p=path.join(backup,x.file);
    fs.mkdirSync(path.dirname(p),{recursive:true});
    fs.writeFileSync(p,x.old,"utf8");
  }
  let applied=[];
  try{
    for(const x of changes){fs.writeFileSync(x.file,x.next,"utf8");applied.push(x);}
  }catch(e){
    for(const x of applied.reverse())fs.writeFileSync(x.file,x.old,"utf8");
    throw e;
  }
  console.log("PASS: Reviewed PDF routing optional-list hotfix applied.");
  console.log("BACKUP:",backup);
  for(const x of changes)console.log("UPDATED:",x.file);
}catch(e){console.error(e instanceof Error?e.message:e);process.exitCode=1;}
