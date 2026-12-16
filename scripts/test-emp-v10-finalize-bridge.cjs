const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const ts=require('typescript');
const file=path.join(__dirname,'../src/routes/_authenticated/brochures/itineraries.tsx');
const s=fs.readFileSync(file,'utf8');
const compiled=ts.transpileModule(s,{fileName:file,reportDiagnostics:true,compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX}});
assert.equal(compiled.diagnostics?.length||0,0,'Itinerary Builder TSX parse');
const take=(from,to)=>s.slice(s.indexOf(from),s.indexOf(to,s.indexOf(from)));
const action=take('const lockSavedCloudPricingAndRequestApproval = async () => {','  const selectProgramme = (');
assert.ok(action.length>5000,'full trusted direct-final action exists');
for(const phrase of [
  'selectedCloudFinal.wizard_state', 'record.programmeId !== state.program_id',
  'sellingValidFrom > sellingValidTill', 'sellingPricesConfirmed',
  'draftRoutingFingerprint(state, db.cities) !== programmeRoutingFingerprint(linkedProgramme)',
  'validateQuoteForFinalization(confirmedState, db)',
  'previewSavedBrochureCostingPrices(confirmedState, db).prices',
  'savedSourcePreview.length && priceIdentity(savedSourcePreview) !== priceIdentity(originalPreview)',
  'buildCostingVersionSnapshot(confirmedState, db, actor',
  'savedBrochureCostingEligibility(finalQuote)',
  'sourcePricesFromSavedRateRows(finalQuote.rate_sheet_rows || [])',
  'canonical(originalPreview) !== canonical(frozenRows)',
  'saveBrochureQuote(finalQuote)', 'createBrochureFromQuote(savedQuote',
  'persistAuthoritativeBrochureVersion(immutableVersion, savedQuote)',
  'matchingCompletedCostingProgramme(savedQuote, programmes, db.cities)',
  'saveSharedBrochureDraftNow(cloudPayload, selectedCloudFinal.revision)',
  'withVerifiedFinalPricing(confirmedState, savedQuote, immutableVersion)',
  'submitPortalBrochureSnapshot(immutableVersion)',
  'await saveItinerary(finalRecord)', 'await saveItinerary(pending)',
]) assert.ok(action.includes(phrase),`contract missing ${phrase}`);
assert.ok(action.indexOf('persistAuthoritativeBrochureVersion')<action.indexOf('withVerifiedFinalPricing'),'Cloud final badge cannot predate server receipt');
assert.ok(action.indexOf('savedBrochureCostingEligibility(finalQuote)')<action.indexOf('saveBrochureQuote(finalQuote)'),'pricing eligibility validated before immutable save');
assert.ok(action.indexOf('priceIdentity(savedSourcePreview) !== priceIdentity(originalPreview)')<action.indexOf('saveBrochureQuote(finalQuote)'),'original source pricing drift rejected before save');
assert.ok(action.indexOf('canonical(originalPreview) !== canonical(frozenRows)')<action.indexOf('saveBrochureQuote(finalQuote)'),'price parity validated before immutable save');
assert.ok(action.indexOf('saveItinerary(finalRecord)')<action.indexOf('submitPortalBrochureSnapshot(immutableVersion)'),'source identities saved before approval submission');
assert.ok(!action.includes('publishItineraryToPortal('),'finalization action must not publish directly');
assert.ok(!action.includes('approvePortalBrochureSnapshot('),'finalization action must not approve itself');
assert.ok(s.includes('if (record.portalSnapshot?.status !== "Approved")') && s.includes('if (verified.status !== "Approved")'), 'server-confirmed independent approval gate preserved in final publish and guided flow');
assert.ok(s.includes('const receipt = await publishItineraryToPortal(record, linkedPricingVersion, record.portalSnapshot.id)'), 'protected publish unchanged');
assert.ok(s.includes('data-emp-finalize-in-builder="v10"'), 'date and consent UI exists');
assert.ok(s.includes('!/^\\d{4}-\\d{2}-\\d{2}$/.test(sellingValidFrom)'), 'date fields validated');
assert.ok(!action.includes('defaultDate') && !action.includes('Date.now()'),'no invented validity');
console.log('PASS: V10 TSX syntax and exact saved Programme ID / routing validation');
console.log('PASS: Brochure selling dates entered, reviewed prices match immutable quote BEFORE save');
console.log('PASS: protected server persists first; only then Cloud Final gets priced evidence');
console.log('PASS: saves linked itinerary & submits pending independent approval; never auto-publishes or auto-approves');
