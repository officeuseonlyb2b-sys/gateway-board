// Independent regression for v2 JSX Push button scanner.
// The installer may be saved only in %TEMP%, not in the repository.
const fs=require("node:fs"),path=require("node:path"),os=require("node:os"),assert=require("node:assert/strict");
const candidates=[
  process.argv[2],
  path.join(os.tmpdir(),"apply-portal-push-readiness-fix-v2.cjs"),
  path.join(__dirname,"apply-portal-push-readiness-fix-v2.cjs"),
].filter(Boolean);
const pathToInstaller=candidates.find(x=>fs.existsSync(x));
if(!pathToInstaller)throw Error("V2 installer not found. Pass its exact path as first argument.");
const installer=fs.readFileSync(pathToInstaller,"utf8").replace(/\r\n/g,"\n");
const start=installer.indexOf("function buttonOpenEnd(");
const endMatch=/\ntry\s*\{\s*\n\s*for\s*\(\s*const file of files\s*\)/g;
endMatch.lastIndex=Math.max(start,0);
const boundary=endMatch.exec(installer);
if(start<0||!boundary||boundary.index<=start||
   !installer.slice(start,boundary.index).includes("function patchPushButton("))
  throw Error("Installer does not contain the expected V2 structural button parser. Check the installer path.");
const parse=new Function("const abort=(message)=>{throw Error(message);};\n"+
  installer.slice(start,boundary.index)+"\nreturn patchPushButton;")();
const fixture=(extra="",handler="onClick={() => void pushToPortal()}",disabled="disabled={publishingPortal || !portalBrochureEligible}")=>
  '<Button data-testid="original-push" '+extra+' '+disabled+' '+handler+'><CloudUpload />{publishingPortal ? "Publishing…" : "Push to Portal"}</Button>';
const cases=[
  ["original",fixture()],
  ["custom properties",fixture('className="custom" aria-disabled="true" data-purpose="portal-publish"')],
  ["different guard",fixture("","onClick={() => { void pushToPortal(); }}","disabled={publishingPortal || validation.length > 0}")],
  ["no disabled attribute",fixture("","onClick={() => void pushToPortal()}","")],
];
for(const [label,button] of cases){
  const source="<Button>Save Draft</Button>"+button+"<Button>Cancel</Button>";
  const output=parse(source).code;
  assert(output.includes("disabled={publishingPortal}"),label+": correct disabled rule missing");
  assert(output.includes("onClick={clickPushToPortal}"),label+": readiness action missing");
  assert(output.includes("<Button>Save Draft</Button>")&&output.includes("<Button>Cancel</Button>"),label+": unrelated controls changed");
  if(label==="custom properties")
    assert(output.includes('data-purpose="portal-publish"') && output.includes('aria-disabled="true"'),"Custom properties not preserved");
}
assert.throws(()=>parse(fixture("","onClick={() => void sendToUnreviewedService()}")),/(?:needs|requires) explicit review/);
assert.throws(()=>parse(fixture()+fixture()),/Expected one real Push to Portal Button/);
console.log("PASS: V2 Push JSX scanner regression; local button customizations and publishing guards preserved.");
