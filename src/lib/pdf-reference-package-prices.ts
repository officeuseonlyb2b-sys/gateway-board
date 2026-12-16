import type { PdfQuoteFragment } from "@/lib/itinerary-costing-pdf";

/** Explicit printed prices ONLY. A Draft/Provisional Quotation Review is never an approved Brochure rate. */
export type SourceReferencePackagePrice = {
  source: "CRM Quotation Review PDF" | "CRM Saved Brochure Costing";
  category: "Package";
  item: string;
  option: "A" | "B" | "C" | "D";
  hotelCategory: string;
  occupancy: "Single" | "Double" | "Triple" | "Quad";
  vehicle: string;
  transportVariationId?: string;
  validityFrom?: string;
  validityTill?: string;
  pax: number;
  priceBasis: string;
  sellingPrice: number;
  currency: "INR";
  verified: false;
  publishingEligible: false;
  sourcePage: number;
};
export type SourceReferencePriceResult = {
  prices: SourceReferencePackagePrice[];
  warnings: string[];
  sourceProgramme: string;
  nights: number;
  days: number;
  validityPending: boolean;
  printedRows: number;
};
const trim = (text: string) => text.replace(/\s+/g, " ").trim();
const options = [
  { option: "A" as const, name: "Excellent Budget", columns: [[397, 413], [413, 429], [429, 445]] },
  { option: "B" as const, name: "3 Star", columns: [[523, 539], [539, 555], [555, 571]] },
  { option: "C" as const, name: "3 Star Deluxe", columns: [[650, 666], [666, 682], [682, 698]] },
  { option: "D" as const, name: "4 Star", columns: [[773, 789], [789, 804.3], [804.3, 823]] },
];
const occupancy = ["Single", "Double", "Triple"] as const;
const pricePattern = /^₹\s*[\d,]+(?:\.\d\d)?$/;

/**
 * Recognises the long, landscape CRM Commercial Package Matrix (the section
 * can spill across pages 1–3). Cells may wrap into 3–4 vertically stacked PDF
 * text fragments. Preserve ONLY explicitly printed numbers, never fill blanks.
 */
export function extractProvisionalPackageReferencePrices(
  fragments: readonly PdfQuoteFragment[],
): SourceReferencePriceResult {
  const first = fragments.filter(item => item.page === 1);
  const firstText = first.map(item => item.text).join(" ");
  const header = first.filter(item => item.y > 139 && item.y < 161);
  const programme = trim(header.filter(item => item.x >= 288 && item.x < 425)
    .sort((a,b) => a.y - b.y || a.x - b.x).map(item => item.text).join(" "));
  const durationHeader = trim(header.filter(item => item.x >= 546 && item.x < 685)
    .sort((a,b) => a.y - b.y || a.x - b.x).map(item => item.text).join(" "));
  const match = durationHeader.match(/(\d+)\s*Nights?\s*\/\s*(\d+)\s*Days?/i);
  const nights = match ? Number(match[1]) : 0;
  const days = match ? Number(match[2]) : 0;
  const empty: SourceReferencePriceResult = {
    prices: [], warnings: [], sourceProgramme: programme, nights, days,
    validityPending: true, printedRows: 0,
  };
  // Template + status verification: the PDF MUST declare these rates provisional.
  if (!/Final Quotation Review/i.test(firstText) ||
      !/Commercial Package Matrix/i.test(firstText) ||
      !/Provisional/i.test(firstText) ||
      !/Selling Validity Pending/i.test(firstText) ||
      !match || days !== nights + 1 || !programme) {
    return { ...empty, warnings: ["This file is not a recognised provisional CRM Commercial Package Matrix; no source prices were imported."] };
  }
  const rows: Array<{page:number; y:number; pax:number; vehicle:string}> = [];
  for (const pageNo of [1, 2, 3]) {
    const page = fragments.filter(item => item.page === pageNo);
    for (const cell of page) {
      if (cell.x < 192 || cell.x >= 206 ||
          !/^(?:[1-9]|1[0-9]|2[0-9])$/.test(trim(cell.text)) ||
          cell.y < (pageNo === 1 ? 320 : 99) || cell.y > 575) continue;
      const vehicle = trim(page.filter(item => item.x >= 24 && item.x < 190 && Math.abs(item.y - cell.y) < 6)
        .sort((a,b) => a.x-b.x).map(item=>item.text).join(" "));
      if (!/^(?:AC\s|TT[-\s]|Tempo\s)/i.test(vehicle)) continue;
      const pax = Number(trim(cell.text));
      if (rows.some(existing => existing.page === pageNo && Math.abs(existing.y - cell.y) < 8)) continue;
      rows.push({ page: pageNo, y: cell.y, pax, vehicle });
    }
  }
  const found: SourceReferencePackagePrice[] = [];
  const seen = new Set<string>();
  const warnings: string[] = [];
  for (const row of rows) {
    const page = fragments.filter(item => item.page === row.page);
    for (const option of options) {
      for (let index = 0; index < 3; index++) {
        const [low, high] = option.columns[index];
        const pieces = page.filter(item => item.x >= low && item.x < high &&
          item.y >= row.y - 19 && item.y < row.y + 25)
          .sort((a,b) => a.y-b.y || a.x-b.x);
        const printed = pieces.map(item => trim(item.text)).join("").replace(/\s/g, "");
        if (!pricePattern.test(printed)) continue;
        const value = Number(printed.replace(/[₹,]/g, ""));
        if (!Number.isFinite(value) || value <= 0) continue;
        const key = [row.vehicle.toLowerCase(),row.pax,option.option,occupancy[index]].join("|");
        if (seen.has(key)) { warnings.push("Duplicate printed price combination skipped: " + key); continue; }
        seen.add(key);
        found.push({
          source:"CRM Quotation Review PDF", category:"Package",
          option:option.option, hotelCategory:option.name, occupancy:occupancy[index],
          item:`Option ${option.option} · ${option.name} · ${occupancy[index]}`,
          vehicle:row.vehicle, pax:row.pax,
          priceBasis:`${row.vehicle} · ${row.pax} pax · Selling validity pending · per person`,
          sellingPrice:value, currency:"INR", verified:false, publishingEligible:false,
          sourcePage:row.page,
        });
      }
    }
  }
  if (!rows.length || !found.length) warnings.push("No explicit package selling-price rows could be read; pricing was not imported.");
  else warnings.push(`${found.length} provisional printed package selling rates retained for reference only. Missing/zero and Not Available cells remain unavailable.`);
  warnings.push("Selling Validity Pending: not an immutable Brochure pricing snapshot. Portal pricing approval and publication remain blocked.");
  return { prices:found, warnings, sourceProgramme:programme, nights, days,
    validityPending:true, printedRows:rows.length };
}

/** Extract text without trusting the PDF: never generate an approval or a source quote. */
export async function readProvisionalReferencePricingPdf(file: File): Promise<SourceReferencePriceResult> {
  if (file.size < 20 || file.size > 15*1024*1024 || !/\.pdf$/i.test(file.name))
    throw new Error("Choose a CRM quotation-review PDF under 15 MB.");
  const bytes = await file.arrayBuffer();
  if (!new TextDecoder("latin1").decode(bytes.slice(0,8)).startsWith("%PDF-"))
    throw new Error("The selected file is not a PDF.");
  const { getDocument, GlobalWorkerOptions } = await import("pdfjs-dist/build/pdf.mjs");
  const worker = await import("pdfjs-dist/build/pdf.worker.min.mjs?url");
  GlobalWorkerOptions.workerSrc = worker.default;
  const doc = await getDocument({ data:new Uint8Array(bytes), isEvalSupported:false, useSystemFonts:true }).promise;
  try {
    if (doc.numPages < 3 || doc.numPages > 30) throw new Error("Unexpected CRM quotation PDF page count.");
    const fragments: PdfQuoteFragment[] = [];
    // Only commercial matrix pages are needed; don't read personal quotation notes.
    for (let pageNo = 1; pageNo <= Math.min(3, doc.numPages); pageNo++) {
      const page = await doc.getPage(pageNo);
      const viewport = page.getViewport({scale:1});
      const contents = await page.getTextContent();
      for (const item of contents.items) {
        if (!("str" in item) || !item.str?.trim()) continue;
        fragments.push({ page:pageNo, x:item.transform[4], y:viewport.height-item.transform[5], text:item.str });
      }
    }
    return extractProvisionalPackageReferencePrices(fragments);
  } finally { await doc.destroy(); }
}
