import type { ItineraryDay, ItineraryRecord } from "@/lib/itineraries-store";
import { readLandServiceDays } from "@/lib/pdf-land-service-mapping";
import { firstPdfCity, lastPdfCity, splitPdfRouteCities, normalizePdfImportedRouteFields } from "@/lib/pdf-routing-review";
import { isCompactMatrixBrochurePdf, parseCompactMatrixBrochurePdf } from "@/lib/itinerary-costing-pdf-matrix";

/** Text-only extraction: raw quote-review PDFs are untrusted, non-authoritative input. */
export type PdfQuoteFragment = { page: number; x: number; y: number; text: string };
export type PdfCostingDraft = {
  data: Partial<ItineraryRecord>;
  warnings: string[];
  sourceQuery: string;
  reviewRequired: boolean;
  fileName: string;
};

type PdfLine = { page: number; x: number; y: number; text: string };

/** Values from a draft review are evidence only, never Brochure approval. */
export type PdfSourcePrice = {
  source: "CRM Quotation Review PDF";
  category: "Transport" | "Guides" | "Miscellaneous" | "Meals" | "Package" | "Accommodation" | "Entrances";
  item: string;
  priceBasis: string;
  sellingPrice: number;
  currency: "INR";
  verified: false;
  publishingEligible: false;
};

function currencyValue(fragments: readonly PdfQuoteFragment[], page: number, xMin: number, xMax: number, y: number): number | null {
  const values = fragments.filter((fragment) =>
    fragment.page === page && fragment.x >= xMin && fragment.x < xMax &&
    Math.abs(fragment.y - y) < 4)
    .sort((a, b) => a.x - b.x).map((fragment) => clean(fragment.text)).join("");
  const match = values.match(/(?:₹|Rs\.?\s*)([\d,]+(?:\.\d{1,2})?)/i);
  if (!match) return null;
  const amount = Number(match[1].replace(/,/g, ""));
  return Number.isFinite(amount) && amount > 0 ? amount : null;
}

export function extractSourceSellingPrices(fragments: readonly PdfQuoteFragment[]): PdfSourcePrice[] {
  const prices: PdfSourcePrice[] = [];
  const add = (category: PdfSourcePrice["category"], item: string, priceBasis: string, amount: number | null) => {
    if (amount === null) return;
    prices.push({
      source: "CRM Quotation Review PDF", category, item,
      priceBasis, sellingPrice: amount, currency: "INR",
      verified: false, publishingEligible: false,
    });
  };
  // Page 1: Final Total of OPTIONAL guides, separately for each language/pax slab.
  // Do not confuse this with included guides or a final package total.
  const guideTotalRow = quotePdfLines(fragments.filter((f) =>
    f.page === 1 && f.x >= 185 && f.x < 240 && f.y > 515 && f.y < 550))
    .find((line) => /^Final\s+Total$/i.test(line.text));
  if (guideTotalRow) {
    const guideColumns = [
      { language: "Hindi", slab: "1–5 pax", xMin: 262, xMax: 312 },
      { language: "Hindi", slab: "6–14 pax", xMin: 330, xMax: 384 },
      { language: "Hindi", slab: "15+ pax", xMin: 402, xMax: 455 },
      { language: "English", slab: "1–5 pax", xMin: 473, xMax: 525 },
      { language: "English", slab: "6–14 pax", xMin: 543, xMax: 596 },
      { language: "English", slab: "15+ pax", xMin: 613, xMax: 663 },
    ];
    for (const column of guideColumns) {
      add("Guides", column.language + " optional guides — " + column.slab,
        "Optional guide total · " + column.slab,
        currencyValue(fragments, 1, column.xMin, column.xMax, guideTotalRow.y));
    }
  }
  // Original CRM landscape quote-review layout (842pt wide).
  // Capture only FINAL SELLING TOTAL columns, never supplier base/markup/GST.
  const transport = quotePdfLines(fragments.filter((f) =>
    f.page === 2 && f.x >= 30 && f.x < 112 && f.y >= 50 && f.y < 115))
    .filter((line) => /^Option\s+\d+$/i.test(line.text));
  for (const option of transport) {
    const vehicle = quotePdfLines(fragments.filter((f) =>
      f.page === 2 && f.x >= 114 && f.x < 478 && Math.abs(f.y - option.y) < 4))
      .map((line) => line.text).join(" ").trim();
    const pax = quotePdfLines(fragments.filter((f) =>
      f.page === 2 && f.x >= 478 && f.x < 535 && Math.abs(f.y - option.y) < 4))
      .map((line) => line.text).join(" ").trim();
    if (!vehicle || !pax) continue;
    add("Transport", option.text + " — " + vehicle, "Vehicle total · applicable pax " + pax,
      currencyValue(fragments, 2, 757, 839, option.y));
  }
  const miscellaneous = quotePdfLines(fragments.filter((f) =>
    f.page === 2 && f.x >= 55 && f.x < 175 && f.y >= 145 && f.y < 190));
  for (const item of miscellaneous) {
    const label = item.text.trim();
    if (!/^(Water|Welcome\s+kit)$/i.test(label)) continue;
    const basis = quotePdfLines(fragments.filter((f) =>
      f.page === 2 && f.x >= 178 && f.x < 535 && Math.abs(f.y - item.y) < 4))
      .map((line) => line.text).join(" ").trim();
    add("Miscellaneous", label, basis || "As printed on quotation",
      currencyValue(fragments, 2, 765, 839, item.y));
  }
  const mealRows = quotePdfLines(fragments.filter((f) =>
    f.page === 4 && f.x >= 30 && f.x < 265 && f.y >= 280 && f.y < 327));
  const perPerson = mealRows.find((row) => /^FINAL\s+MEALS\s+PRICE\s+PP$/i.test(row.text));
  if (perPerson) {
    add("Meals", "Optional lunches", "Per person · optional",
      currencyValue(fragments, 4, 660, 722, perPerson.y));
    add("Meals", "Included dinners", "Per person · included",
      currencyValue(fragments, 4, 724, 790, perPerson.y));
  }
  return prices;
}

const clean = (value: unknown) => String(value ?? "").replace(/\s+/g, " ").trim();
const unique = (values: string[]) => [...new Set(values.map(clean).filter(Boolean))];

/** Merge fragments on the same visual baseline without mixing PDF table columns. */
export function quotePdfLines(fragments: readonly PdfQuoteFragment[]): PdfLine[] {
  const sorted = fragments
    .filter((item) => clean(item.text))
    .map((item) => ({ ...item, text: clean(item.text) }))
    .sort((a, b) => a.page - b.page || a.y - b.y || a.x - b.x);
  const groups: Array<{ page: number; y: number; entries: PdfQuoteFragment[] }> = [];
  for (const item of sorted) {
    const line = groups.at(-1);
    if (line && line.page === item.page && Math.abs(line.y - item.y) < 2.6) line.entries.push(item);
    else groups.push({ page: item.page, y: item.y, entries: [item] });
  }
  return groups.map((line) => ({
    page: line.page,
    y: line.y,
    x: Math.min(...line.entries.map((item) => item.x)),
    text: line.entries.sort((a, b) => a.x - b.x).map((item) => item.text).join(" "),
  }));
}

function paragraphs(fragments: readonly PdfQuoteFragment[], page: number, xMin: number, xMax: number, yMin: number, yMax: number): string[] {
  // Split visual columns before line grouping; otherwise Inclusions and
  // Exclusions on the same baseline would be merged into one paragraph.
  const eligible = quotePdfLines(fragments.filter((item) =>
    item.page === page && item.x >= xMin && item.x < xMax && item.y >= yMin && item.y < yMax))
    .sort((a, b) => a.y - b.y);
  const collected: string[] = [];
  let text = "";
  let previousY = -Infinity;
  for (const line of eligible) {
    if (line.y - previousY >= 19.5 && text) { collected.push(clean(text)); text = ""; }
    text = clean(text ? text + " " + line.text : line.text);
    previousY = line.y;
  }
  if (text) collected.push(clean(text));
  return collected;
}

/**
 * Supports the CRM's landscape "Final Quotation Review" print template, not
 * arbitrary PDFs. It imports visible, reviewable narrative only and MUST NOT
 * derive a Brochure selling rate, publication approval or canonical Programme
 * identity from an editable document.
 */
export function parseBrochureCostingPdfFragments(
  fragments: readonly PdfQuoteFragment[],
  fileName: string,
): PdfCostingDraft {
  // Detect the newer 3-page Commercial Package Matrix FIRST. Its PDF.js
  // text flow differs from legacy seven-page quotation reviews; generic
  // line validation and page-four routing must never intercept it.
  if (isCompactMatrixBrochurePdf(fragments)) return parseCompactMatrixBrochurePdf(fragments, fileName);

  const lines = quotePdfLines(fragments);
  const allText = lines.map((line) => line.text).join(" ");
  if (!/Final Quotation Review/i.test(allText) || !/Trip Information/i.test(allText))
    throw new Error("Please upload a CRM 'Final Quotation Review' Brochure Costing PDF. This file is not a recognized CRM costing review.");
  if (!/Brochure Rate|Brochure Rates|Brochure\s+Costing|B2B Brochure/i.test(allText))
    throw new Error("This PDF does not contain recognizable Brochure Costing information.");

  const page1 = fragments.filter((item) => item.page === 1);
  const textNear = (page: readonly PdfQuoteFragment[], xMin: number, xMax: number, yMin: number, yMax: number) =>
    clean(page.filter((item) => item.x >= xMin && item.x < xMax && item.y >= yMin && item.y <= yMax)
      .sort((a, b) => a.y - b.y || a.x - b.x).map((item) => item.text).join(" "));
  const programme = textNear(page1, 285, 420, 141, 166);
  const quoteNumber = textNear(page1, 155, 288, 141, 166) ||
    allText.match(/\bQRY-[\w-]+/)?.[0] || "";
  const durationText = textNear(page1, 548, 685, 141, 169);
  const duration = durationText.match(/(\d+)\s*Nights?\s*\/\s*(\d+)\s*Days?/i);
  const nights = duration ? Number(duration[1]) : null;
  const durationDays = duration ? Number(duration[2]) : null;
  const travellerBasis = textNear(page1, 684, 825, 141, 168);
  const routeHeader = lines.find((line) => line.page === 1 && /Routing\s*:/i.test(line.text));
  const routeSummary = clean(routeHeader?.text.match(/Routing\s*:\s*(.*?)(?:\s*·\s*Tour type\b|$)/i)?.[1] || "");
  const isDraft = page1.some((fragment) => /^Draft$/i.test(clean(fragment.text)));

  // Coordinates correspond to the landscape CRM Final Quotation Review
  // template (842 × 595pt). Page 1 = land tours, 3 = accommodation,
  // 4 = day/meal routing, 4–5 = consolidated inclusions/exclusions,
  // 6–7 = Please Note. The extraction is read-only and non-authoritative.
  const hotelPlanPage = fragments.filter((item) => item.page === 2);
  const hotelSelectionByDay = new Map<number, string>();
  const hotelPlanDays = quotePdfLines(hotelPlanPage.filter((item) =>
    item.x < 75 && item.y >= 344 && item.y < 472))
    .filter((line) => /^Day\s+\d+$/i.test(line.text))
    .sort((a, b) => a.y - b.y);
  for (const label of hotelPlanDays) {
    const day = Number(label.text.match(/\d+/)?.[0]);
    const selected = quotePdfLines(hotelPlanPage.filter((item) =>
      item.x >= 413 && item.x < 655 && Math.abs(item.y - label.y) < 9))
      .map((line) => line.text).join(" ").trim();
    if (day && selected) hotelSelectionByDay.set(day, selected);
  }
  const transportOptions = unique(quotePdfLines(hotelPlanPage.filter((item) =>
    item.x >= 33 && item.x < 270 && item.y >= 60 && item.y < 115))
    .map((line) => line.text)
    .filter((line) => /^Option\s+\d+\b/i.test(line)));
  const stayPage = fragments.filter((item) => item.page === 3);
  const overnightCities = new Map<number, string>();
  const stayDays = quotePdfLines(stayPage.filter((item) => item.x < 90 && item.y >= 54 && item.y < 280))
    .filter((line) => /^Day\s+\d+$/i.test(line.text)).sort((a,b)=>a.y-b.y);
  for (const [i, label] of stayDays.entries()) {
    const day = Number(label.text.match(/\d+/)?.[0]);
    const nextY = stayDays[i+1]?.y ?? label.y + 60;
    const cityWords = quotePdfLines(stayPage.filter((item) =>
      item.x >= 31 && item.x < 110 && item.y > label.y + 12 && item.y < nextY - 5));
    const city = cityWords.filter((line) =>
      !/^20\d\d-\d\d-\d\d$|^Day \d+$/.test(line.text)).map((line)=>line.text).join(" ").trim();
    if (day && city) overnightCities.set(day,city);
  }
  const missingHotels = quotePdfLines(stayPage.filter((item) =>
    item.x >= 253 && item.x < 475 && item.y >= 70 && item.y < 285))
    .filter((line) => /Brochure Rate Not Configured/i.test(line.text)).length;

  const mealPage = fragments.filter((item) => item.page === 4);
  const dayAnchors = quotePdfLines(mealPage.filter((item) => item.x < 77 && item.y >= 66 && item.y < 247))
    .filter((line) => /^Day\s+\d+$/i.test(line.text))
    .sort((a,b)=>a.y-b.y);
  if (!dayAnchors.length)
    throw new Error("The PDF has no readable Day-wise meals/route table. Upload a text-selectable CRM PDF, not a screenshot or scanned document.");

  const landDays = readLandServiceDays(fragments, dayAnchors.length);
  const landByDay = new Map(landDays.map((item) => [item.day, item]));
  // Route and city-specific tour titles are sourced from LAND services, not
  // the meals matrix, where multi-stop city order may be inconsistent.
  const days: ItineraryDay[] = dayAnchors.map((anchor, index) => {
    const day = Number(anchor.text.match(/\d+/)?.[0] || index+1);
    const nextY = dayAnchors[index+1]?.y ?? anchor.y+35;
    const row = quotePdfLines(mealPage.filter((item) =>
      item.x >= 30 && item.x < 151 && item.y > anchor.y + 11 && item.y < nextY - 3));
    const mealRoute = clean(row.map((line)=>line.text)
      .filter((item)=>!/^20\d\d-\d\d-\d\d$|^Day\s*\d+$/i.test(item)).join(" "))
      .replace(/\s*→\s*/g," → ");
    const landDay = landByDay.get(day);
    const route = landDay?.route || mealRoute;
    const mealPlan = quotePdfLines(mealPage.filter((item) =>
      item.x >= 154 && item.x < 231 && item.y >= anchor.y && item.y < nextY))
      .find((line)=>/^(CP|MAP|AP|EP|AI|BB|HB|FB)$/i.test(line.text))?.text || "";
    const stay = overnightCities.get(day) || "";
    const selections = landDay?.services || [];
    const titles = unique(selections.map((service) =>
      service.city ? service.city + " — " + service.title : service.title));
    return {
      day, title: titles.join(" + ") || (route ? "Day "+day+" — "+route : "Day "+day),
      route, cities: unique(splitPdfRouteCities(route)),
      overnightCity: day < (durationDays || dayAnchors.length) ? stay : "",
      travelMode: "", tourTitles: titles,
      tourSelections: selections,
      meals: mealPlan, description: "",
      sightseeing: titles.join(" · "),
      activities: "", hotelNotes: [
        stay ? "Overnight: "+stay : "",
        hotelSelectionByDay.get(day) && !/No hotel charge/i.test(hotelSelectionByDay.get(day) || "")
          ? "Hotel: "+hotelSelectionByDay.get(day) : "",
        hotelSelectionByDay.get(day) === "Not selected"
          ? "Hotel and Brochure rate pending verification" : "",
      ].filter(Boolean).join(" · "),
    };
  });

  const inclusions = unique([
    ...paragraphs(fragments, 4, 60, 415, 473, 590),
    ...paragraphs(fragments, 5, 58, 426, 18, 243),
  ]).filter((item) => !/^(?:Transport|Taxes|Accommodation\s*&\s*Meal Plan)$/i.test(item));
  const exclusions = unique([
    ...paragraphs(fragments, 4, 451, 830, 473, 590),
    ...paragraphs(fragments, 5, 453, 830, 18, 160),
  ]).filter((item) => !/^General Exclusions$/i.test(item));
  const optionals = unique(paragraphs(fragments, 5, 60, 819, 328, 460))
    .filter((item) => !/^Accommodation\s*&\s*Meal Plan$/i.test(item));
  const pleaseNotes = unique([
    ...paragraphs(fragments, 6, 60, 825, 208, 592),
    ...paragraphs(fragments, 7, 60, 820, 18, 67),
  ]);
  const reviewAlerts = unique([
    ...paragraphs(fragments, 5, 68, 820, 492, 595),
    ...paragraphs(fragments, 6, 68, 820, 17, 125),
    ...paragraphs(fragments, 7, 68, 820, 95, 193),
  ]);

  const extractedPrices = extractSourceSellingPrices(fragments);
  const warnings: string[] = [];
  if (isDraft) warnings.push("This is a Draft Final Quotation Review, not approved Brochure Costing.");
  if (extractedPrices.length) warnings.push(extractedPrices.length + " reference selling-price rows were extracted (transport, guides, meals, miscellaneous). They are review-only and cannot become Portal prices.");
  const unselectedHotels = [...hotelSelectionByDay.values()].filter((name) => /^Not selected$/i.test(name)).length;
  if (unselectedHotels) warnings.push(unselectedHotels + " night(s) show 'Not selected' hotel in this PDF.");
  if (missingHotels) warnings.push("Brochure hotel rate validity needs verification for " + missingHotels + " night(s).");
  if (/Rate Not Configured|Brochure Rate Not Configured/i.test(allText))
    warnings.push("Brochure hotel rates are not fully configured. No approved final per-person Portal package price was imported.");
  if (/published travel validity.*missing or invalid/i.test(allText))
    warnings.push("Published travel validity is missing or invalid; publication remains blocked.");
  if (reviewAlerts.length) warnings.push(...reviewAlerts.map((item) => "Review: " + item));
  if (!programme) warnings.push("Programme name could not be read; please enter it manually.");
  warnings.push("Programme code is not present in this PDF; please enter the correct Programme code manually.");
  if (days.some((day) => !day.route)) warnings.push("Some day-wise routes could not be reliably read; please review them.");
  if (!landDays.length) warnings.push("Land Services day and tour-title rows could not be mapped reliably from this PDF. Check all day tours manually.");
  if (days.some((day) => day.cities.includes("Maheshwar") && day.cities.includes("Mandu")))
    warnings.push("Check multi-stop route order (Maheshwar / Mandu) against Land Services and overnight hotel plan; PDF sections may disagree.");
  warnings.push("Detailed day-by-day narrative descriptions are absent from this pricing PDF and must be added manually or sourced from a verified saved CRM Programme.");
  warnings.push("PDF import is editable content only. It does not grant a valid Brochure pricing snapshot, approval, or Portal publication.");

  const startCity = firstPdfCity(days[0]?.cities[0] || "") || firstPdfCity(days[0]?.route || "") || firstPdfCity(routeSummary);
  const endCity = lastPdfCity(days.at(-1)?.cities.at(-1) || "") || lastPdfCity(days.at(-1)?.route || "") || lastPdfCity(routeSummary);
  const noteItems = unique([
    ...pleaseNotes,
    ...optionals.map((item) => "Optional / Supplement — " + item),
  ]);
  const data: Partial<ItineraryRecord> = {
    title: programme,
    code: "",
    nights,
    daysCount: durationDays || days.length,
    startCity,
    endCity,
    route: days.map((day) => day.route).filter(Boolean).join(" | ") || routeSummary,
    days,
    overview: "",
    inclusions,
    exclusions,
    highlights: [],
    facts: unique([
      travellerBasis ? "Traveller basis: " + travellerBasis : "",
      ...transportOptions.map((item) => "Transport choice — " + item + " (selection/rate must be confirmed)"),
      "Source: CRM quotation review PDF" + (quoteNumber ? " · " + quoteNumber : ""),
    ]),
    notes: noteItems,
    importIdentity: quoteNumber ? "crm-pdf-review:" + quoteNumber.toLocaleLowerCase() : undefined,
    importWarnings: warnings,
    sourcePricing: extractedPrices,
    fieldSources: {
      title: "PDF", nights: "PDF", daysCount: "PDF", startCity: "PDF",
      endCity: "PDF", route: "PDF", days: "PDF", inclusions: "PDF",
      exclusions: "PDF", facts: "PDF", notes: "PDF",
    },
  };
  return { data: normalizePdfImportedRouteFields(data), warnings, sourceQuery: quoteNumber, reviewRequired: true, fileName };
}

export async function parseBrochureCostingPdf(buffer: ArrayBuffer, filename: string): Promise<PdfCostingDraft> {
  if (buffer.byteLength < 20 || buffer.byteLength > 15 * 1024 * 1024)
    throw new Error("The PDF must be a readable file under 15 MB.");
  const header = new TextDecoder("latin1").decode(buffer.slice(0, 8));
  if (!header.startsWith("%PDF-")) throw new Error("The selected file is not a valid PDF.");
  const { getDocument, GlobalWorkerOptions } = await import("pdfjs-dist/build/pdf.mjs");
  const worker = await import("pdfjs-dist/build/pdf.worker.min.mjs?url");
  GlobalWorkerOptions.workerSrc = worker.default;
  const document = await getDocument({
    data: new Uint8Array(buffer),
    isEvalSupported: false,
    useSystemFonts: true,
  }).promise;
  try {
    if (document.numPages > 50) throw new Error("Costing PDF has too many pages.");
    const fragments: PdfQuoteFragment[] = [];
    for (let pageNo = 1; pageNo <= document.numPages; pageNo++) {
      const page = await document.getPage(pageNo);
      const viewport = page.getViewport({ scale: 1 });
      const text = await page.getTextContent();
      for (const item of text.items) {
        if (!("str" in item) || !item.str?.trim()) continue;
        fragments.push({
          page: pageNo, x: item.transform[4], y: viewport.height - item.transform[5],
          text: item.str,
        });
      }
    }
    return parseBrochureCostingPdfFragments(fragments, filename);
  } finally {
    await document.destroy();
  }
}
