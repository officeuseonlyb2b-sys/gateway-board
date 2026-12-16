'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');
const repo = path.resolve(__dirname, '..');
const helperPath = path.join(repo, 'src/lib/pdf-longform-land-days.ts');
const helperSource = fs.readFileSync(helperPath, 'utf8');
const js = ts.transpileModule(helperSource, { compilerOptions: {
  module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022,
}}).outputText;
const mod = { exports: {} };
vm.runInNewContext(js, { exports: mod.exports, module: mod }, { filename: 'pdf-longform-land-days.js' });
const { recoverLongFormLandDays: recover } = mod.exports;
assert.equal(typeof recover, 'function');
const fragment = (page, x, y, text) => ({ page, x, y, text });
const fixed = [
  fragment(4, 39.8, 29.3, 'A.'), fragment(4, 49.8, 29.3, 'Day-wise'),
  fragment(4, 87.8, 29.3, 'Land'), fragment(4, 108.7, 29.3, 'Services'),
  fragment(4, 144.1, 29.3, 'Pricing'), fragment(4, 172.9, 29.3, 'Review'),
  fragment(4, 33.8, 102.7, '1'), fragment(4, 108.7, 102.7, 'Indore'), fragment(4, 133.4, 101.4, '→'), fragment(4, 142, 102.7, 'Ujjain'),
  fragment(4, 220, 87.7, 'Ujjain'), fragment(4, 283, 87.7, 'HDCT + Aarti'),
  fragment(4, 33.8, 140.2, '2'), fragment(4, 108.7, 133.7, 'Ujjain'), fragment(4, 137.8, 133.7, '→'), fragment(4, 148, 133.7, 'Omkareshwar'), fragment(4, 199, 133.7, '→'), fragment(4, 108.7, 146.2, 'Maheshwar'),
  fragment(4, 220, 132.7, 'Ujjain'), fragment(4, 283, 132.7, 'Ujj – Omk – Mah'),
  fragment(4, 33.8, 170.2, '3'), fragment(4, 108.7, 163.7, 'Maheshwar'), fragment(4, 155, 163.7, '→'), fragment(4, 164, 163.7, 'Mandu'), fragment(4, 188, 163.7, '→'), fragment(4, 108.7, 176.2, 'Indore'),
  fragment(4, 220, 162.7, 'Maheshwar'), fragment(4, 283, 162.7, 'Mah – Man – IDR & Dep IDR'),
  fragment(4, 40, 263.3, 'C.'), fragment(4, 49.9, 263.3, 'Miscellaneous'), fragment(4, 107.2, 263.3, '(Selected'), fragment(4, 145.7, 263.3, 'Items)'),
];
// Standalone day index order must be exactly 1..N; no invented placeholder day.
const days = recover(fixed, 3);
assert.equal(days?.length, 3);
assert.deepEqual(Array.from(days, d => d.day), [1, 2, 3]);
assert.equal(days[0].route, 'Indore → Ujjain');
assert.equal(days[1].route, 'Ujjain → Omkareshwar → Maheshwar');
assert.equal(days[2].route, 'Maheshwar → Mandu → Indore');
assert.equal(days[2].overnightCity, '');
assert.ok(days[2].tourTitles.some(t => t.includes('Mah – Man – IDR')));
assert.equal(recover(fixed.filter(f => !(f.x === 33.8 && f.y === 170.2)), 3), null, 'Missing Day 3 must not be created');
assert.equal(recover([...fixed, fragment(4, 33.8, 170.21, '3')], 3), null, 'Repeated Day 3 is ambiguous');
assert.equal(recover([...fixed, fragment(4, 300, 105, '₹1,99,999')], 3)?.length, 3, 'Selling prices cannot affect routes');
assert.equal(recover(fixed.map(f => ({ ...f, page: 1 })).filter(f => !/Day-wise/.test(f.text)), 3), null, 'Absent heading must not match random numbers');
const parser = fs.readFileSync(path.join(repo, 'src/lib/itinerary-costing-pdf.ts'), 'utf8');
const builder = fs.readFileSync(path.join(repo, 'src/routes/_authenticated/brochures/itineraries.tsx'), 'utf8');
assert.ok(parser.includes('recoverLongFormLandDays(fragments, durationDays)'));
assert.ok(parser.includes('days: completedDays'));
assert.ok(builder.includes('await loadOriginalReviewPdf(record.importIdentity, user?.id)'));
assert.ok(builder.includes('createReviewedPdfProgramme(reviewedRecord, cloud)'));
assert.ok(!/status:\s*"Approved"/.test(helperSource));
console.log('PASS: V16 3-day PDF Land Services recovery, missing/duplicate-day safety, prices isolation and save wiring.');
