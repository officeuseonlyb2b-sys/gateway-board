/* EMP CRM V7 - zero network, zero user data fixture; read-only parity/safety checks. */
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const ts = require('typescript');
const source = fs.readFileSync(path.join(__dirname,'../src/lib/pdf-reference-package-prices.ts'),'utf8');
const transpiled=ts.transpileModule(source,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}).outputText;
const obj={exports:{}};new Function('exports','require','module',transpiled)(obj.exports,require,obj);
const extract=obj.exports.extractProvisionalPackageReferencePrices;
const header=[
  {page:1,x:30,y:50,text:'Final Quotation Review'},
  {page:1,x:30,y:200,text:'Commercial Package Matrix'},
  {page:1,x:30,y:215,text:'Provisional — Selling Validity Pending'},
  {page:1,x:295,y:149,text:'Heritage Pilgrimage'},
  {page:1,x:560,y:149,text:'2 Nights / 3 Days'},
  {page:1,x:27,y:355,text:'AC Innova Crysta'},
  {page:1,x:200,y:355,text:'1'},
];
const numbers=[
  {page:1,x:400,y:340,text:'₹1'},
  {page:1,x:402,y:351,text:'8,'},
  {page:1,x:400,y:364,text:'900'},
  {page:1,x:526,y:340,text:'₹2'},
  {page:1,x:528,y:351,text:'5,'},
  {page:1,x:526,y:364,text:'326'},
  {page:1,x:775,y:340,text:'₹3'},
  {page:1,x:777,y:351,text:'1,'},
  {page:1,x:775,y:364,text:'500'},
];
const rows=extract([...header,...numbers]);
assert.equal(rows.prices.length,3,'Read only actually printed prices; no fabrication for other hotel categories or occupancies');
assert.equal(rows.prices.find(x=>x.option==='A')?.sellingPrice,18900);
assert.equal(rows.prices.find(x=>x.option==='B')?.sellingPrice,25326);
assert.equal(rows.prices.find(x=>x.option==='D')?.sellingPrice,31500);
assert(rows.prices.every(x=>!x.verified&&!x.publishingEligible));
assert.equal(extract([...header.filter(x=>!x.text.includes('Provisional')),...numbers]).prices.length,0);
assert.equal(extract([...header,...numbers.filter(x=>x.text!=='₹1')]).prices.length,2);
const builder=fs.readFileSync(path.join(__dirname,'../src/routes/_authenticated/brochures/itineraries.tsx'),'utf8');
const pdf=fs.readFileSync(path.join(__dirname,'../src/lib/itinerary-costing-pdf.ts'),'utf8');
assert(builder.includes('readProvisionalReferencePricingPdf'));
assert(builder.includes('ProvisionalSourcePricing prices={record.sourcePricing}'));
assert(builder.includes('oldSourceIsSame'));
assert(pdf.includes('extractProvisionalPackageReferencePrices(fragments)'));
assert(builder.includes('record.portalSnapshot?.status !== "Approved"'),'Portal approval must not be bypassed');
console.log('PASS: V7 source price parser, no synthetic rates, no cross-brochure leakage and Portal approval gate.');
