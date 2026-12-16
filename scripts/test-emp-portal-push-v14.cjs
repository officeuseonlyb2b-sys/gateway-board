'use strict';
const fs=require('node:fs');
const vm=require('node:vm');
const assert=require('node:assert/strict');
const ts=require('typescript');
const path=require('node:path');
const helper=path.resolve(__dirname,'../src/lib/portal-push-intent.ts');
const builder=path.resolve(__dirname,'../src/routes/_authenticated/brochures/itineraries.tsx');
const tsSource=fs.readFileSync(helper,'utf8');
const transpiled=ts.transpileModule(tsSource,{fileName:helper,compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022},reportDiagnostics:true});
assert.equal(transpiled.diagnostics?.length,0,'helper syntax');
const env={module:{exports:{}},exports:{}};env.exports=env.module.exports;
vm.runInNewContext(transpiled.outputText,env);
const {nextPortalPushStep}=env.module.exports;
const base={sourcePresent:true,sourceLinked:true,verifiedFinalPricing:true,canLockSavedPricing:false,contentComplete:true,snapshotStatus:'Approved'};
const testcases=[
 [{...base,sourcePresent:false},'choose-source'],
 [{...base,sourceLinked:false},'link-source'],
 [{...base,verifiedFinalPricing:false,canLockSavedPricing:true},'lock-pricing'],
 [{...base,verifiedFinalPricing:false,canLockSavedPricing:false},'confirm-pricing'],
 [{...base,contentComplete:false},'complete-content'],
 [{...base,snapshotStatus:undefined},'submit-approval'],
 [{...base,snapshotStatus:'Pending'},'check-approval'],
 [{...base,snapshotStatus:'Rejected'},'check-approval'],
 [base,'check-approval'],
];
for(const [input,expected] of testcases) assert.equal(nextPortalPushStep(input),expected,JSON.stringify(input));
const source=fs.readFileSync(builder,'utf8');
const jsx=ts.transpileModule(source,{fileName:builder,compilerOptions:{jsx:ts.JsxEmit.ReactJSX,module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022},reportDiagnostics:true});
assert.equal(jsx.diagnostics?.length,0,'Itinerary TSX syntax');
const section=source.split('const continueSavedBrochureToPortal = async () => {')[1]?.split('const uploadBanner = async')[0];
assert.ok(section?.includes('nextPortalPushStep('),'Push must use tested action ordering');
assert.ok(section?.indexOf('nextPortalPushStep(')<section?.indexOf('setLinkCheckOpen(true)'), 'First run state machine before a blocker dialog');
assert.ok(!section?.includes('if (linkReadiness.issues.length)'), 'early global blocker regression');
assert.ok(section.includes('await lockSavedCloudPricingAndRequestApproval()'),'Reuse existing price-lock operation');
assert.ok(section.includes('await submitSnapshot()'),'Submit for independent review');
assert.ok(section.includes('const server = await getPortalBrochureSnapshot('),'Read real server approval');
assert.ok(section.includes('await pushToPortal(verifiedRecord)'),'Approve + publish should not need an extra click');
assert.ok(!section.includes('await approvePortalBrochureSnapshot('),'Do not self-approve');
assert.ok(source.includes('await publishItineraryToPortal(publishRecord, linkedPricingVersion, publishRecord.portalSnapshot.id)'),'Publisher must use refreshed server-approved record');
assert.ok(source.includes('if (publishRecord.portalSnapshot?.status !== "Approved")'),'Approval remains enforced');
assert.ok(source.includes('const existingLive = records.find('),'Duplicate guard stays active');
assert.ok(source.includes('Link Brochure') && source.includes('Upload Brochure PDF'),'Both import choices remain');
console.log('PASS: 9 prioritised Push states, no premature validation return, independent approval, one-click approval refresh, same-package guard, Link + Upload UI, TypeScript syntax.');
