const assert=require('node:assert/strict');
const fs=require('node:fs');
const ts=require('typescript');
const src=fs.readFileSync(process.argv[2]||'src/lib/brochure-edit-reconciliation.ts','utf8');
const {outputText,diagnostics}=ts.transpileModule(src,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS},reportDiagnostics:true});
assert.equal(diagnostics.filter(d=>d.category===ts.DiagnosticCategory.Error).length,0,'TypeScript syntax');
function state(stage='draft'){return {query_type:'Brochure', program_id:'prog-1',emp_brochure_save_stage:stage,routing:[{day:1,program:'A'}]};}
function copy(id='d1', v='Cloud', stage='draft', revision){return {id,draft_name:'Heritage Pilgrimage '+v,last_step:10,wizard_state:state(stage),updated_at:'2026-12-14T10:00:00Z',created_at:'2026-12-12T10:00:00Z',...(revision?{revision,created_by_name:'A',last_edited_by_name:'B'}:{})}}
async function scenario({local,remote,answer=[],failBackup=false,remoteChanges=false}={}){
 let localRow=local||null,remoteRow=remote||null;let cloudWrites=0,mirrors=0,adopts=0,prepares=0,prompts=0;
 const storage=new Map();let fetched=0;
 const stubs={
 '@/lib/drafts-store':{getDraft:()=>localRow,mirrorCloudBrochureDraftLocally:(row,expected)=>{mirrors++;if(localRow && expected && sig(localRow)!==expected)return false;localRow={...row};return true}},
 '@/lib/brochure-save-stage':{withBrochureSaveStage:(v,stage)=>({...v,emp_brochure_save_stage:stage})},
 '@/lib/shared-brochure-cloud':{
   draftContentSignature: sig,
   fetchSharedBrochureDraftById:async()=>{fetched++;if(remoteChanges&&fetched>1)return {...remoteRow,revision:remoteRow.revision+1};return remoteRow},
   prepareSharedBrochureDraftReconciliation:()=>{prepares++},
   adoptSharedBrochureCloudBaseline:(row)=>{assert.ok(Number.isInteger(row.revision));adopts++},
   saveSharedBrochureDraftNow:async(row,rev)=>{assert.equal(rev,remoteRow.revision);cloudWrites++;remoteRow={...row,revision:rev+1,created_by_name:'A',last_edited_by_name:'B'};return rev+1},
 },
 };
 const backups={setItem:(k,v)=>{if(failBackup)throw Error('quota');storage.set(k,v)},getItem:k=>storage.get(k)};
 const win={confirm:()=>{prompts++;return !!answer.shift()}};
 const mod={exports:{}};
 new Function('require','module','exports','window','localStorage','crypto',outputText)((id)=>{if(!stubs[id])throw Error('Unknown mock '+id);return stubs[id]},mod,mod.exports,win,backups,{randomUUID:()=>`uuid-${storage.size}`});
 const result=await mod.exports.resumeEditableBrochureDraft(local||remote||copy());
 return {result,localRow,remoteRow,cloudWrites,mirrors,adopts,prepares,prompts,storage};
}
function sig(v){return JSON.stringify([v.draft_name,v.last_step,v.wizard_state])}
(async()=>{
 let x=await scenario({local:copy(),remote:null});assert.equal(x.result,'unchanged');assert.equal(x.cloudWrites,0);
 x=await scenario({local:null,remote:copy('d1','Cloud','final',3)});assert.equal(x.result,'cloud');assert.equal(x.mirrors,1);assert.equal(x.adopts,1);
 x=await scenario({local:copy('d1','Same'),remote:copy('d1','Same','draft',3)});assert.equal(x.result,'unchanged');assert.equal(x.prompts,0);assert.equal(x.cloudWrites,0);
 x=await scenario({local:copy('d1','Local'),remote:copy('d1','Cloud','final',5),answer:[true]});assert.equal(x.result,'cloud');assert.equal(x.mirrors,1);assert.equal(x.cloudWrites,0);assert.equal(x.storage.size,2);assert.equal(x.localRow.draft_name,'Heritage Pilgrimage Cloud');
 x=await scenario({local:copy('d1','Local','final'),remote:copy('d1','Cloud','final',5),answer:[false,true]});assert.equal(x.result,'local');assert.equal(x.cloudWrites,1);assert.equal(x.remoteRow.revision,6);assert.equal(x.remoteRow.wizard_state.emp_brochure_save_stage,'draft');assert.equal(x.storage.size,2);assert.equal(x.mirrors,1);
 x=await scenario({local:copy('d1','Local'),remote:copy('d1','Cloud','draft',5),answer:[false,false]});assert.equal(x.result,'cancelled');assert.equal(x.cloudWrites,0);assert.equal(x.mirrors,0);assert.equal(x.storage.size,0);
 await assert.rejects(scenario({local:copy('d1','Local'),remote:copy('d1','Cloud','draft',5),answer:[true],failBackup:true}),/backup could not be stored/i);
 await assert.rejects(scenario({local:copy('d1','Local'),remote:copy('d1','Cloud','draft',5),answer:[true],remoteChanges:true}),/updated while choosing/i);
 console.log('PASS: 8 Brochure Cloud/Local editing scenarios: safe Cloud resume, local version save, both backups, version conflict, quota failure, cancel, no duplicate ID.');
})().catch(e=>{console.error('FAIL:',e);process.exitCode=1});
