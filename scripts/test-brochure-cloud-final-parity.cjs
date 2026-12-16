// Read-only integration contract tests. Runs from the user's CRM checkout.
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const assert = require('node:assert/strict');
const ts = require('typescript');
const root = path.resolve(__dirname, '..');
function importSource(file, dependencies = {}) {
  const source = fs.readFileSync(path.join(root, file), 'utf8');
  const result = ts.transpileModule(source, { fileName: file, reportDiagnostics: true, compilerOptions: {
    target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, esModuleInterop: true,
  }});
  const errors = (result.diagnostics || []).filter(x => x.category === ts.DiagnosticCategory.Error);
  assert.equal(errors.length, 0, `Syntax errors in ${file}: ` + errors.map(x => ts.flattenDiagnosticMessageText(x.messageText, ' ')).join('; '));
  const module = { exports: {} };
  vm.runInNewContext('(function(module, exports, require) {' + result.outputText + '\n})', {})(module, module.exports, name => {
    if (name in dependencies) return dependencies[name];
    throw new Error('Unexpected runtime dependency ' + name + ' from ' + file);
  });
  return module.exports;
}
const stages = importSource('src/lib/brochure-save-stage.ts');
const link = importSource('src/lib/verified-final-brochure-source.ts', { '@/lib/brochure-save-stage': stages });
const draft = { query_type: 'Brochure', program_id: 'programme-123', program_name: 'Heritage Pilgrimage',
  program_code: 'EXIDR04', nights: 2, has_dates: false, start_date: '2026-12-12', updated_at: 'now',
  routing: [{ day: 1, date: '2026-12-12', program: 'Ujjain HDCT', from_city: 'Indore', to_city_id: 'ujj', city_id: 'ujj', overnight: true }],
  hotel_options: [{ key: 'A', label: '3 Star' }], transport: [], inclusions: ['Breakfast'], exclusions: ['Flights'] };
const quoteDraft = JSON.parse(JSON.stringify(draft));
quoteDraft.start_date = '';
quoteDraft.routing[0].date = '';
const row = { option_key: 'A', option_label: '3 Star', vehicle: 'Crysta', transport_variation_id: 'crysta',
  brochure_validity_from: '2027-01-01', brochure_validity_till: '2027-06-30', pax: 6,
  single: 22500, double: 20500, triple: 19200, quad: 18500 };
const quote = { id: 'locked-quote-id', content_hash: 'immutable-quote-hash', version: 3, status: 'Generated', costing_complete: true,
  brochure_source: { programme_id: 'programme-123' }, draft_snapshot: quoteDraft, rate_sheet_rows: [row] };
const occupancy = { 'Single Sharing': 'single', 'Twin Sharing': 'double', 'Triple Sharing': 'triple', 'Quad Sharing': 'quad' };
const brochure = { id: 'locked-brochure-version', brochure_id: 'brochure-family', source_quote_id: quote.id,
  source_quote_hash: quote.content_hash, programme_id: 'programme-123', route_fingerprint: 'route-v1-actual',
  status: 'Ready for Review', version: 3, validation_errors: [], scenarios: Object.entries(occupancy).map(([name, key]) => ({
    id: name, pax: 6, hotel_category: '3 Star', accommodation_option_id: 'A', transport: 'Crysta', transport_variation_id: 'crysta',
    validity_from: '2027-01-01', validity_till: '2027-06-30', occupancy: name, price_per_person: row[key],
    group_total: row[key] * 6, currency: 'INR'
  })) };
const finalDraft = stages.withVerifiedFinalPricing(draft, quote, brochure);
assert.equal(stages.brochureSaveStage({wizard_state: finalDraft}), 'final');
assert.equal(stages.sameBrochureCosting(finalDraft, quoteDraft), true, 'No-dates sanitized quote has same actual costing');
let result = link.resolveCloudFinalPricing(finalDraft);
assert.equal(result.ok, true, `Expected exact Final: ${result.reason || ''}`);
assert.equal(result.source.quote.rate_sheet_rows[0].double, 20500);
assert.equal(result.source.brochure.scenarios[1].price_per_person, 20500);
assert.equal(result.source.brochure.id, 'locked-brochure-version', 'MUST reuse same immutable version ID');
assert.equal(link.resolveCloudFinalPricing(stages.withBrochureSaveStage(finalDraft,'draft')).ok, false);
const historicalWithoutEvidence = stages.withBrochureSaveStage(draft, 'final');
assert.equal(link.resolveCloudFinalPricing(historicalWithoutEvidence).ok, false, 'A legacy Final badge never proves a price');
assert.equal(link.verifyFinalBrochureSource(historicalWithoutEvidence, {quote, brochure}).ok, true, 'Exact local snapshot recovery permitted');
const tamperedPrice = structuredClone(finalDraft);
tamperedPrice.emp_final_pricing_snapshot.brochure.scenarios[1].price_per_person += 50;
assert.equal(link.resolveCloudFinalPricing(tamperedPrice).ok, false, 'Modified selling price rejected');
const tamperedProgramme = structuredClone(finalDraft);
tamperedProgramme.program_id = 'another-programme';
assert.equal(link.resolveCloudFinalPricing(tamperedProgramme).ok, false, 'Wrong Programme rejected');
const editedRouting = structuredClone(finalDraft);
editedRouting.routing[0].program = 'Other sightseeing';
assert.equal(link.resolveCloudFinalPricing(editedRouting).ok, false, 'Edited routing invalidates old pricing');
const differentHash = structuredClone(finalDraft);
differentHash.emp_final_pricing_snapshot.brochure.source_quote_hash = 'not-original';
assert.equal(link.resolveCloudFinalPricing(differentHash).ok, false, 'Quote hash mismatch rejected');
const missingRows = structuredClone(finalDraft);
missingRows.emp_final_pricing_snapshot.quote.rate_sheet_rows = [];
assert.equal(link.resolveCloudFinalPricing(missingRows).ok, false, 'Missing original selling rates rejected');
// Exercise the actual saved-quote -> itinerary mapper. No source prices change.
const conversion = importSource('src/lib/itinerary-from-costing.ts', {
  '@/lib/brochures-store': {brochurePricingCoverage: () => ({readiness:'Ready', warnings:[]})},
  '@/lib/programme-routing-identity': {
    programmeRoutingFingerprint: () => 'route-v1-actual', quoteMatchesProgrammeRouting: () => true,
  },
});
const convertedRecord = {
  id:'itinerary-1',title:'',code:'',overview:'Original manual overview',banner:{assetKey:'existing-banner'},
  fieldSources:{overview:'Manual'},days:[],inclusions:[],exclusions:[],highlights:[],facts:[],notes:[],
};
const linkedQuote = structuredClone(quote);
linkedQuote.tour_title = 'Heritage Pilgrimage';
linkedQuote.quote_number = 'BR-001';
linkedQuote.total_nights = 2;
linkedQuote.draft_snapshot = structuredClone(quoteDraft);
linkedQuote.draft_snapshot.has_dates = false;
linkedQuote.draft_snapshot.tour_start_city = 'Indore';
linkedQuote.draft_snapshot.tour_end_city = 'Indore';
linkedQuote.draft_snapshot.recommended_option = 'A';
linkedQuote.draft_snapshot.hotel_options=[{key:'A',label:'3 Star',category:'3 Star',selections:[{
 routing_day:1,city_id:'ujj',hotel_id:'hotel123',room_id:'room1',meal_plan:'CP'
}]}];
linkedQuote.itinerary=[{day_number:1,hotel_name:'Test Heritage Hotel',hotel_category:'3 Star',meal_plan:'CP'}];
linkedQuote.inclusions={accommodation_nights:2,breakfast_count:3,travels_included:true,guide_included:true};
linkedQuote.addons={travels:[{name:'Crysta'}],guide:[{name:'English local guide'}],entrances:[{site_name:'Mahakal'}],activities:[],miscellaneous:[]};
const resultRecord = conversion.itineraryFromCompletedCosting(convertedRecord,linkedQuote,
  [{id:'ujj',name:'Ujjain'}],{id:'programme-123',name:'Heritage Pilgrimage',code:'EXIDR04',routing:[]},brochure);
assert.equal(resultRecord.programmeId,'programme-123');
assert.equal(resultRecord.brochureVersionId,'locked-brochure-version');
assert.equal(resultRecord.costingQuoteId,'locked-quote-id');
assert.equal(resultRecord.routingFingerprint,'route-v1-actual');
assert.equal(resultRecord.days.length,1);
assert.equal(resultRecord.days[0].hotelNotes.includes('Test Heritage Hotel'),true);
assert.equal(resultRecord.days[0].meals,'CP');
assert.equal(resultRecord.overview,'Original manual overview');
assert.equal(resultRecord.banner.assetKey,'existing-banner');
assert(resultRecord.inclusions.some(x=>x.includes('English local guide')));
assert.equal(conversion.isPortalBrochureCostingLink(resultRecord,linkedQuote,brochure),true);
assert.equal(conversion.isPortalBrochureCostingLink({...resultRecord,programmeId:'wrong'},linkedQuote,brochure),false);
// Parity: original locked sell prices remain untouched by itinerary conversion.
assert.equal(linkedQuote.rate_sheet_rows[0].double,20500);
assert.equal(brochure.scenarios[1].price_per_person,20500);
// A regression guard against accidentally bypassing the independent server authorization.
const builder = fs.readFileSync(path.join(root, 'src/routes/_authenticated/brochures/itineraries.tsx'), 'utf8');
assert(builder.includes('record.portalSnapshot?.status !== "Approved"'), 'Independent approved pricing snapshot remains required');
assert(builder.includes('linkedPricingVersion.validation_errors.length || linkedPricingCoverage?.readiness === "Incomplete"'), 'Unresolved price errors block while partial coverage remains explicitly unavailable');
assert(builder.includes('publishItineraryToPortal(record, linkedPricingVersion, record.portalSnapshot.id)'), 'Publisher passes approved source');
assert(builder.includes('fetchSharedBrochureDrafts()'), 'Builder loads CRM Cloud Final Costings');
assert(builder.includes('importExactFinalBrochureVersion(pricing.brochure, pricing.quote)'), 'Builder imports exact saved price version');
assert(builder.includes('matchingCompletedCostingProgramme(pricing.quote, catalog, db.cities)'), 'Exact programme routing matching required');
assert(builder.includes('await saveItinerary(published)'), 'Live package record persisted before reset');
const source = fs.readFileSync(path.join(root, 'src/routes/_authenticated/costing.tsx'), 'utf8');
assert(source.includes('withVerifiedFinalPricing(latest, quote, brochure)'), 'Final save synchronizes actual price data to cloud state');
assert(source.includes('await persistAuthoritativeBrochureVersion(brochure, quote)'), 'Server confirmation before evidence attachment');
assert(source.includes('emp_final_pricing_snapshot: undefined'), 'Any edits remove stale Final pricing evidence');
console.log('PASS: exact-price parity, original IDs, routing, hotel, meals, quote mapping, tampering and Portal approval checks.');
