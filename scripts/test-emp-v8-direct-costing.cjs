const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');
const ts = require('typescript');
const root = path.resolve(__dirname, '..');
const compile = (p, stubs={}) => {
  const full = path.join(root, p);
  const source = fs.readFileSync(full, 'utf8');
  const result = ts.transpileModule(source, {fileName:full,reportDiagnostics:true,compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX}});
  assert.equal(result.diagnostics?.length || 0,0, p + ' has transpile diagnostics');
  const mod = new Module(full, module);mod.filename=full;mod.paths=module.paths;
  mod.require = (id) => { if (id in stubs)return stubs[id];throw new Error('Unexpected runtime dependency: '+id) };mod._compile(result.outputText, full); return mod.exports;
};
for (const p of ['src/lib/saved-brochure-costing-preview.ts','src/lib/pdf-reference-package-prices.ts','src/components/brochures/ProvisionalSourcePricing.tsx','src/routes/_authenticated/brochures/itineraries.tsx']){
  const code=fs.readFileSync(path.join(root,p),'utf8');const result=ts.transpileModule(code,{fileName:p,reportDiagnostics:true,compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX}});assert.equal(result.diagnostics?.length||0,0,`${p} syntax`);
}
const {extractProvisionalPackageReferencePrices} = compile('src/lib/pdf-reference-package-prices.ts');
const fragments = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures','heritage-pilgrimage-quotation-layout.json'), 'utf8'));
const printed = extractProvisionalPackageReferencePrices(fragments);
assert.equal(printed.sourceProgramme, 'Heritage Pilgrimage');
assert.equal(printed.nights,2);assert.equal(printed.days,3);
assert.equal(printed.prices.length,189);
const group=new Map();
for(const price of printed.prices){
  const key=[price.option,price.hotelCategory,price.vehicle,price.pax].join('|');
  if(!group.has(key))group.set(key,{option_key:price.option,option_label:price.hotelCategory,vehicle:price.vehicle,pax:price.pax,single:0,double:0,triple:0,quad:0});
  group.get(key)[price.occupancy.toLowerCase()]=price.sellingPrice;
}
const rows=[...group.values()];
let call=0, draftSeen=null, optsSeen=null;
const {sourcePricesFromSavedRateRows,previewSavedBrochureCostingPrices} = compile('src/lib/saved-brochure-costing-preview.ts',{
 '@/lib/wizard/build-saved-quote': {buildSavedQuote:(draft,db,actor,prepared,options)=>{call++;draftSeen=draft;optsSeen=options;assert.ok(actor.includes('preview'));assert.equal(db.magic,99);return {rate_sheet_rows:rows}}},
});
const transformed=sourcePricesFromSavedRateRows(rows);
assert.equal(transformed.length,189,'Direct costing row mapping must retain the 189 printed prices');
for(const p of printed.prices){
 const exact=transformed.find(r=>r.option===p.option && r.pax===p.pax && r.vehicle===p.vehicle && r.occupancy===p.occupancy);
 assert.ok(exact,'Missing source combination: '+JSON.stringify(p));
 assert.equal(exact.sellingPrice,p.sellingPrice,'Selling price parity');
 assert.equal(exact.source,'CRM Saved Brochure Costing');
 assert.equal(exact.verified,false);assert.equal(exact.publishingEligible,false);
}
assert.equal(transformed.some(row=>row.option==='C'),false,'Option C is price unavailable: never invent a selling rate');
assert.equal(sourcePricesFromSavedRateRows([{...rows[0],single:0,double:-1,triple:NaN,quad:Infinity}]).length,0,'never fabricate zero/missing/non-finite price');
const draft={query_type:'Brochure', program_id:'programme-her-001',program_name:'Heritage Pilgrimage',has_dates:false,brochure_validity_from:'',brochure_validity_till:'',routing:[{day:1},{day:2},{day:3}], nights:2};
const snapshot=JSON.stringify(draft);
const preview=previewSavedBrochureCostingPrices(draft,{magic:99});
assert.equal(call,1);assert.equal(draftSeen,draft);assert.equal(optsSeen.preview,true);
assert.equal(JSON.stringify(draft),snapshot,'source draft must not be mutated');
assert.equal(preview.prices.length,189);assert.equal(preview.sourceProgrammeId,'programme-her-001');assert.equal(preview.sourceRoutingDays,3);
assert.equal(preview.sourceValidity,null);assert.ok(preview.warnings.some(x=>x.includes('validity pending')));
assert.throws(()=>previewSavedBrochureCostingPrices({...draft,query_type:'B2B'},{magic:99}),/no saved Brochure routing/i);
const builder=fs.readFileSync(path.join(root,'src/routes/_authenticated/brochures/itineraries.tsx'),'utf8');
assert.ok(builder.includes('previewSavedBrochureCostingPrices(state, db)'));
assert.ok(builder.includes('sourcePricing: pricing ? undefined : currentCostingPrices.length ? currentCostingPrices'));
assert.ok(builder.includes('record.portalSnapshot?.status !== "Approved"'),'Must retain independent Portal approval gate');
console.log('PASS: user sample 189/189 printed prices retained by direct saved-costing rate-row transform');
console.log('PASS: 2N/3D source identity, untouched saved draft, preview-only option, no PDF required');
console.log('PASS: unavailable, invalid and zero rates rejected; no approved/Portal identity invented');
console.log('PASS: V8 Builder UI uses saved costing directly and preserves Portal approval gate');
