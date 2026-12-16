'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');
const root = path.resolve(__dirname, '..');
const helperPath = path.join(root,'src/lib/brochure-link-preflight.ts');
const uiPath = path.join(root,'src/routes/_authenticated/brochures/itineraries.tsx');
const helperSrc = fs.readFileSync(helperPath, 'utf8');
const uiSrc = fs.readFileSync(uiPath, 'utf8');
const checkSyntax = (fileName, source) => {
  const result = ts.transpileModule(source,{fileName,reportDiagnostics:true,compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX}});
  const errors=(result.diagnostics||[]).filter(d=>d.category===ts.DiagnosticCategory.Error);
  assert.deepEqual(errors.map(d=>ts.flattenDiagnosticMessageText(d.messageText,' ')),[],fileName + ' syntax');
  return result.outputText;
};
const js=checkSyntax(helperPath,helperSrc);
checkSyntax(uiPath,uiSrc);
const moduleShim={exports:{}};
new Function('module','exports', js)(moduleShim,moduleShim.exports);
const {brochureLinkPreflight}=moduleShim.exports;
assert.equal(typeof brochureLinkPreflight,'function');
const ready={hasSource:true,sourceLinked:true,hasProgramme:true,hasItinerary:true,hasFinalQuote:true,hasPriceScenarios:true,sourceIsDraft:false,validSellingDates:true,sourceHasValidity:true,pricingProblems:[],contentProblems:[],approvalStatus:'Approved'};
let r=brochureLinkPreflight(ready);
assert.equal(r.ready,true,'complete and approved source is ready');
assert.equal(r.issues.length,0);
r=brochureLinkPreflight({...ready,hasSource:false,sourceLinked:false});
assert.equal(r.ready,false); assert.ok(r.issues.some(x=>x.id==='source'));
r=brochureLinkPreflight({...ready,sourceIsDraft:true,hasFinalQuote:false,hasPriceScenarios:false,sourceHasValidity:false,validSellingDates:false,approvalStatus:undefined});
assert.equal(r.ready,false);for(const id of ['final','version','prices','validity']) assert.ok(r.issues.some(x=>x.id===id),id);
r=brochureLinkPreflight({...ready,hasProgramme:false}); assert.ok(r.issues.some(x=>x.id==='programme'));
r=brochureLinkPreflight({...ready,pricingProblems:['Hotel Option C is not configured']}); assert.equal(r.ready,false);assert.ok(r.issues.some(x=>x.kind==='costing'));
r=brochureLinkPreflight({...ready,contentProblems:['Overview is required.','A package banner image is required.']});assert.equal(r.ready,false);assert.equal(r.issues.filter(x=>x.kind==='content').length,2);
r=brochureLinkPreflight({...ready,approvalStatus:'Pending'});assert.equal(r.ready,false);assert.ok(r.issues.some(x=>x.id==='approval'));
r=brochureLinkPreflight({...ready,approvalStatus:'Rejected'});assert.ok(r.issues.some(x=>x.message.includes('rejected')));
r=brochureLinkPreflight({...ready,approvalStatus:undefined});assert.ok(r.issues.some(x=>x.id==='approval'));
for(const required of [
 'Link Brochure</Button>', 'Upload Brochure PDF', 'linkCheckOpen &&',
 'Refresh Linked Costing','Open Original Costing','Edit Itinerary',
 'returnFromCostingKey','sessionStorage.setItem(returnFromCostingKey',
 'importSelectedBrochureSource({ refresh: true, freshDraft: exact })',
 'fetchSharedBrochureDrafts()', 'getPortalBrochureSnapshot(record.portalSnapshot.id)',
 'linkReadiness.issues.length', 'isPortalBrochureCostingLink',
 'submitPortalBrochureSnapshot', 'publishItineraryToPortal']) {
 assert.ok(uiSrc.includes(required),'missing invariant: '+required);
}
assert.ok(!uiSrc.includes('setPortalSnapshot({status:"Approved"}'),'must never fake approval');
console.log('PASS: V13 TypeScript / JSX syntax; 9 readiness states; refresh, original-costing return and approval gates');
