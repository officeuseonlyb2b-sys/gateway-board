const fs=require("node:fs"),assert=require("node:assert/strict");
const installer=fs.readFileSync("scripts/apply-portal-push-readiness-fix-v2.cjs","utf8");
const begin=installer.indexOf("/** Locate the actual JSX Push button");
const end=installer.indexOf("\ntry {\n  for(const file of files)",begin);
assert(begin>=0&&end>begin,"Missing safe structural Push button scanner");
const parse=new Function("const abort=(message)=>{throw Error(message);};"+
  installer.slice(begin,end)+"\nreturn {patchPushButton};")().patchPushButton;
const cases=[
 ['base','<Button className="h-9 text-xs" disabled={publishingPortal || !portalBrochureEligible || record.portalSnapshot?.status !== "Approved"} onClick={() => void pushToPortal()}><CloudUpload />{publishingPortal ? "Publishing…" : "Push to Portal"}</Button>'],
 ['custom class','<Button data-testid="personal-push" className="my-awesome-button" disabled={publishingPortal || !portalBrochureEligible} title="Custom helper" onClick={() => void pushToPortal()}><CloudUpload />{publishingPortal ? "Publishing…" : "Push to Portal"}</Button>'],
 ['multiline','<Button\n className="custom"\n onClick={() => {\n   void pushToPortal();\n }}\n disabled={publishingPortal || validation.length > 0}\n><CloudUpload />{publishingPortal ? "Publishing…" : "Push to Portal"}</Button>'],
 ['no disabled','<Button className="custom" onClick={() => void pushToPortal()}><CloudUpload />{publishingPortal ? "Publishing…" : "Push to Portal"}</Button>'],
];
for(const [name,button] of cases){
  const fixture='<Button>Save Draft</Button>'+button+'<Button>Cancel</Button>';
  const applied=parse(fixture);
  assert(applied.code.includes('disabled={publishingPortal}'),name+": guard not set");
  assert(applied.code.includes('onClick={clickPushToPortal}'),name+": click not changed");
  assert(applied.code.includes('<Button>Save Draft</Button>'),name+": previous button changed");
  assert(applied.code.includes('<Button>Cancel</Button>'),name+": later button changed");
  if(name==="custom class")assert(applied.code.includes('data-testid="personal-push"'),"local custom props lost");
}
assert.throws(()=>parse('<Button onClick={() => void sendToUnknownService()}><CloudUpload />{publishingPortal ? "Publishing…" : "Push to Portal"}</Button>'),/requires explicit review/);
assert.throws(()=>parse(cases[0][1]+cases[0][1]),/Expected one real Push to Portal Button/);
console.log("PASS: Custom JSX Push button safely converts to clickable readiness action without replacing unrelated local controls.");
