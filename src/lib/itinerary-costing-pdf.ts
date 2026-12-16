import type { ItineraryDay, ItineraryRecord } from "@/lib/itineraries-store";
import { readLandServiceDays } from "@/lib/pdf-land-service-mapping";
import { recoverLongFormLandDays } from "@/lib/pdf-longform-land-days";
import { extractProvisionalPackageReferencePrices } from "@/lib/pdf-reference-package-prices";
import { isThreePageCommercialMatrixPdf, parseThreePageCommercialMatrixPdf } from "@/lib/itinerary-costing-pdf-matrix-adaptive";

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
  // Read 3-page Matrix by headings, not 7-page price coordinates.
  if (isThreePageCommercialMatrixPdf(fragments))
    return parseThreePageCommercialMatrixPdf(fragments, fileName);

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

  // Locate the day-wise meals/route table dynamically instead of
  // assuming it always appears on PDF page 4.
  const pageNumbers = [...new Set(fragments.map((item) => item.page))]
    .sort((a, b) => a - b);

  const findDayAnchors = (
    pageFragments: PdfQuoteFragment[],
    relaxed = false,
  ) => quotePdfLines(
    pageFragments.filter((item) =>
      item.x < (relaxed ? 110 : 77) &&
      item.y >= (relaxed ? 45 : 66) &&
      item.y < (relaxed ? 800 : 247)
    ),
  )
    .filter((line) => /^Day\s*0*\d+\s*[:.)-]?$/i.test(line.text))
    .sort((a, b) => a.y - b.y);

  // Prefer the original table geometry for backward compatibility.
  // If it is absent, search other pages and a wider page region.
  const candidates = pageNumbers.map((page) => {
    const items = fragments.filter((item) => item.page === page);
    const strict = findDayAnchors(items);
    const relaxed = strict.length ? strict : findDayAnchors(items, true);

    const numbers = relaxed.map((line) => {
      const match = line.text.match(/^Day\s*0*(\d+)/i);
      return match ? Number(match[1]) : 0;
    });

    const uniqueNumbers = [...new Set(numbers)].sort((a, b) => a - b);
    const consecutiveFromOne = uniqueNumbers.length > 0 &&
      uniqueNumbers.every((number, index) => number === index + 1);

    const pageText = quotePdfLines(items)
      .map((line) => line.text)
      .join(" ");

    const tableHeading = /meals?|meal\s*plan|day.wise/i.test(pageText);

    return {
      page,
      items,
      anchors: relaxed,
      score:
        (consecutiveFromOne ? 100 : 0) +
        (tableHeading ? 20 : 0) +
        uniqueNumbers.length * 10 +
        (strict.length ? 5 : 0),
    };
  });

  const selectedTable = candidates
    .filter((candidate) => candidate.anchors.length > 0)
    .sort((a, b) =>
      b.score - a.score ||
      b.anchors.length - a.anchors.length ||
      a.page - b.page
    )[0];

  const mealPage = selectedTable?.items ?? [];
  const dayAnchors = selectedTable?.anchors ?? [];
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
      route, cities: unique(route.split(/\s*→\s*/)),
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

  // Long-form CRM reviews can put Day 3 on the NEXT Meals page. The complete
  // 1..N sequence is recoverable instead from its numbered Land Services table.
  // Only use this source when every day and route is explicitly present;
  // never fabricate a missing touring day or use selling-price table text.
  const verifiedLandDays = durationDays ? recoverLongFormLandDays(fragments, durationDays) : null;
  const completedDays = verifiedLandDays || days;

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

  const warnings: string[] = [];
  if (isDraft) warnings.push("This is a Draft Final Quotation Review, not approved Brochure Costing.");
  const unselectedHotels = [...hotelSelectionByDay.values()].filter((name) => /^Not selected$/i.test(name)).length;
  if (unselectedHotels) warnings.push(unselectedHotels + " night(s) show 'Not selected' hotel in this PDF.");
  if (missingHotels) warnings.push("Brochure hotel rate validity needs verification for " + missingHotels + " night(s).");
  if (/Rate Not Configured|Brochure Rate Not Configured/i.test(allText))
    warnings.push("Brochure hotel rates are not fully configured. No Portal selling price was imported.");
  if (/published travel validity.*missing or invalid/i.test(allText))
    warnings.push("Published travel validity is missing or invalid; publication remains blocked.");
  if (reviewAlerts.length) warnings.push(...reviewAlerts.map((item) => "Review: " + item));
  if (!programme) warnings.push("Programme name could not be read; please enter it manually.");
  warnings.push("Programme code is not present in this PDF; please enter the correct Programme code manually.");
  if (completedDays.some((day) => !day.route)) warnings.push("Some day-wise routes could not be reliably read; please review them.");
  if (verifiedLandDays && verifiedLandDays.length !== days.length)
    warnings.push(`All ${verifiedLandDays.length} touring days recovered from the PDF Land Services table (the Meals table spans pages). Review dates and day descriptions before saving.`);
  if (!landDays.length && !verifiedLandDays) warnings.push("Land Services day and tour-title rows could not be mapped reliably from this PDF. Check all day tours manually.");
  if (completedDays.some((day) => day.cities.includes("Maheshwar") && day.cities.includes("Mandu")))
    warnings.push("Check multi-stop route order (Maheshwar / Mandu) against Land Services and overnight hotel plan; PDF sections may disagree.");
  warnings.push("Detailed day-by-day narrative descriptions are absent from this pricing PDF and must be added manually or sourced from a verified saved CRM Programme.");
  warnings.push("PDF import is editable content only. It does not grant a valid Brochure pricing snapshot, approval, or Portal publication.");

  const startCity = completedDays[0]?.cities[0] || routeSummary.split("→")[0]?.trim() || "";
  const endCity = completedDays.at(-1)?.cities.at(-1) || "";
  const noteItems = unique([
    ...pleaseNotes,
    ...optionals.map((item) => "Optional / Supplement — " + item),
  ]);
  const printed = extractProvisionalPackageReferencePrices(fragments);
  if (printed.prices.length) warnings.push(...printed.warnings);
  const data: Partial<ItineraryRecord> = {
    title: programme,
    code: "",
    nights,
    daysCount: durationDays || completedDays.length,
    startCity,
    endCity,
    route: completedDays.map((day) => day.route).filter(Boolean).join(" | ") || routeSummary,
    days: completedDays,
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
    sourcePricing: printed.prices.length ? printed.prices : [{ source: "Quotation Review PDF", status: "Review only — prices NOT verified or authorised for Portal publication" }],
    fieldSources: {
      title: "PDF", nights: "PDF", daysCount: "PDF", startCity: "PDF",
      endCity: "PDF", route: "PDF", days: "PDF", inclusions: "PDF",
      exclusions: "PDF", facts: "PDF", notes: "PDF",
    },
  };
  return { data, warnings, sourceQuery: quoteNumber, reviewRequired: true, fileName };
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
