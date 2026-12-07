import type { ItineraryDay, ItineraryRecord } from "@/lib/itineraries-store";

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

  const stayPage = fragments.filter((item) => item.page === 2);
  const overnightCities = new Map<number, string>();
  // PDF.js can split visual cell text "Day 1" into separate "Day" and "1" items.
  const nightLabels = quotePdfLines(stayPage.filter((item) => item.x < 75 && item.y > 340 && item.y < 475))
    .filter((line) => /^Day\s+\d+$/i.test(line.text));
  for (const label of nightLabels) {
    const number = Number(label.text.match(/\d+/)?.[0]);
    const city = textNear(stayPage, 272, 412, label.y + 1, label.y + 18);
    if (number && city && !/ROUTING CITY/i.test(city)) overnightCities.set(number, city);
  }
  const missingHotels = quotePdfLines(stayPage.filter((item) => item.x > 405 && item.x < 515 && item.y > 340 && item.y < 475))
    .filter((line) => /Not selected/i.test(line.text)).length;

  const mealPage = fragments.filter((item) => item.page === 4);
  const dayAnchors = quotePdfLines(mealPage.filter((item) => item.x < 90 && item.y < 265))
    .filter((line) => /^Day\s+\d+$/i.test(line.text))
    .sort((a, b) => a.y - b.y);
  if (!dayAnchors.length)
    throw new Error("The PDF has no readable Day-wise meals/route table. Upload a text-selectable CRM PDF, not a screenshot or scanned document.");

  const tourPage = fragments.filter((item) => item.page === 1);
  const tourDates = quotePdfLines(tourPage.filter((item) => item.x >= 49 && item.x < 105 && item.y > 315 && item.y < 490))
    .filter((line) => /^20\d\d-\d\d-\d\d$/.test(line.text))
    .sort((a, b) => a.y - b.y);
  const tourNames = (day: number) => {
    const start = tourDates[day - 1]?.y;
    const next = tourDates[day]?.y;
    if (!start) return [];
    return unique(tourPage.filter((item) => item.x >= 180 && item.x < 240 &&
      item.y >= start - 11 && item.y < (next ?? start + 36) - 7 &&
      /FDCT|HDCT|Aarti|Sarafa|tour|sightseeing/i.test(item.text))
      .map((item) => item.text));
  };

  const days: ItineraryDay[] = dayAnchors.map((anchor, index) => {
    const day = Number(anchor.text.match(/\d+/)?.[0] || index + 1);
    const nextY = dayAnchors[index + 1]?.y ?? anchor.y + 45;
    const route = mealPage.filter((item) => item.x < 152 && item.y >= anchor.y + 9 && item.y < nextY)
      .sort((a, b) => a.y - b.y || a.x - b.x)
      .map((item) => clean(item.text))
      .filter((text) => text && !/^20\d\d-\d\d-\d\d$|^Day\s*\d+$/i.test(text))
      .join(" ").replace(/\s*→\s*/g, " → ").trim();
    const mealPlan = mealPage.filter((item) => item.x >= 150 && item.x < 230 && item.y >= anchor.y + 2 && item.y < nextY)
      .find((item) => /^(CP|MAP|AP|EP|AI|BB|HB|FB)$/i.test(clean(item.text)))?.text || "";
    const hotels = overnightCities.get(day) || "";
    const titles = tourNames(day);
    return {
      day,
      title: titles.length ? titles.join(" + ") : route ? "Day " + day + " — " + route : "Day " + day,
      route,
      cities: unique(route.split(/\s*→\s*/)),
      overnightCity: day < (durationDays || dayAnchors.length) ? hotels : "",
      meals: mealPlan,
      description: "", // Full narrative is absent from the quotation review PDF.
      sightseeing: titles.join(" · "),
      activities: "",
      hotelNotes: hotels ? "Overnight: " + hotels + (day <= missingHotels ? " (hotel selection/rate to be verified)" : "") : "",
    };
  });

  const inclusions = unique([
    ...paragraphs(fragments, 4, 55, 421, 470, 590),
    ...paragraphs(fragments, 5, 57, 420, 15, 250),
  ]).filter((item) => !/^(?:Transport|Taxes|Accommodation\s*&\s*Meal Plan)$/i.test(item));
  const exclusions = unique([
    ...paragraphs(fragments, 4, 452, 829, 470, 590),
    ...paragraphs(fragments, 5, 450, 829, 15, 165),
  ]).filter((item) => !/^General Exclusions$/i.test(item));
  const optionals = unique(paragraphs(fragments, 5, 59, 600, 326, 463))
    .filter((item) => !/^Accommodation\s*&\s*Meal Plan$/i.test(item));
  const pleaseNotes = unique([
    ...paragraphs(fragments, 6, 59, 818, 205, 590),
    ...paragraphs(fragments, 7, 59, 818, 15, 68),
  ]);
  const reviewAlerts = unique([
    ...paragraphs(fragments, 5, 65, 822, 491, 595),
    ...paragraphs(fragments, 6, 68, 820, 15, 137),
    ...paragraphs(fragments, 7, 68, 820, 91, 190),
  ]);

  const warnings: string[] = [];
  if (isDraft) warnings.push("This is a Draft Final Quotation Review, not approved Brochure Costing.");
  if (missingHotels) warnings.push(missingHotels + " night(s) show 'Not selected' hotel in this PDF.");
  if (/Rate Not Configured|Brochure Rate Not Configured/i.test(allText))
    warnings.push("Brochure hotel rates are not fully configured. No Portal selling price was imported.");
  if (/published travel validity.*missing or invalid/i.test(allText))
    warnings.push("Published travel validity is missing or invalid; publication remains blocked.");
  if (reviewAlerts.length) warnings.push(...reviewAlerts.map((item) => "Review: " + item));
  if (!programme) warnings.push("Programme name could not be read; please enter it manually.");
  warnings.push("Programme code is not present in this PDF; please enter the correct Programme code manually.");
  if (days.some((day) => !day.route)) warnings.push("Some day-wise routes could not be reliably read; please review them.");
  warnings.push("Detailed day-by-day narrative descriptions are absent from this pricing PDF and must be added manually or sourced from a verified saved CRM Programme.");
  warnings.push("PDF import is editable content only. It does not grant a valid Brochure pricing snapshot, approval, or Portal publication.");

  const startCity = days[0]?.cities[0] || routeSummary.split("→")[0]?.trim() || "";
  const endCity = days.at(-1)?.cities.at(-1) || "";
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
      "Source: CRM quotation review PDF" + (quoteNumber ? " · " + quoteNumber : ""),
    ]),
    notes: noteItems,
    importIdentity: quoteNumber ? "crm-pdf-review:" + quoteNumber.toLocaleLowerCase() : undefined,
    importWarnings: warnings,
    sourcePricing: [{ source: "Quotation Review PDF", status: "Review only — prices NOT verified or authorised for Portal publication" }],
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
