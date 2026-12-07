import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const read = (path) => readFile(new URL("../" + path, import.meta.url), "utf8");
const [builder, layout, sidebar, parser, guard, client, schema, pkg] = await Promise.all([
  read("src/routes/_authenticated/brochures/itineraries.tsx"),
  read("src/routes/_authenticated/route.tsx"),
  read("src/components/AppSidebar.tsx"),
  read("src/lib/itinerary-costing-pdf.ts"),
  read("src/lib/local-crm-readonly.ts"),
  read("src/integrations/supabase/client.ts"),
  read("src/lib/itineraries-store.ts"),
  read("package.json"),
]);
assert.match(layout, /<AppSidebar\s*\/>/);
assert.match(layout, /<TopBar\s*\/>/);
assert.match(layout, /auth\.ready\(\)/);
assert.match(sidebar, /label: "Itinerary Builder"/);
assert.match(builder, /Upload Brochure PDF/);
assert.match(builder, /Upload PDF & Auto-fill/);
assert.match(builder, /parseBrochureCostingPdf\(/);
assert.match(builder, /enrichPdfItineraryFromTourMaster\(/);
assert.match(builder, /setRecord\(populated\)/);
assert.match(parser, /Final Quotation Review/);
assert.match(schema, /"PDF" \| "Manual"/);
assert.match(guard, /VITE_LOCAL_CRM_READONLY/);
assert.match(client, /localReadOnlyAllows\(method, parsedUrl\.pathname\)/);
assert.ok(JSON.parse(pkg).dependencies["pdfjs-dist"]);
assert.doesNotMatch(layout, /LOCAL_ITINERARY_PDF_TEST_PATH/);
console.log("PASS: Original CRM layout, local read-only protection, and in-place PDF Upload verified.");
