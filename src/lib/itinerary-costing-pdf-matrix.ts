import type { ItineraryDay, ItineraryRecord } from "@/lib/itineraries-store";
import type { PdfCostingDraft, PdfQuoteFragment, PdfSourcePrice } from "@/lib/itinerary-costing-pdf";
import { firstPdfCity, lastPdfCity, normalizePdfImportedRouteFields, splitPdfRouteCities } from "@/lib/pdf-routing-review";

const clean = (value: unknown) => String(value ?? "").replace(/\s+/g, " ").trim();
const unique = (values: string[]) => [...new Set(values.map(clean).filter(Boolean))];
type Line = { page: number; x: number; y: number; text: string };

function lines(items: readonly PdfQuoteFragment[]): Line[] {
  const sorted = items.filter((f) => clean(f.text)).slice()
    .sort((a, b) => a.page - b.page || a.y - b.y || a.x - b.x);
  const groups: Array<{ page: number; y: number; parts: PdfQuoteFragment[] }> = [];
  for (const fragment of sorted) {
    const group = groups.at(-1);
    if (group && group.page === fragment.page && Math.abs(group.y - fragment.y) < 2.6)
      group.parts.push(fragment);
    else groups.push({ page: fragment.page, y: fragment.y, parts: [fragment] });
  }
  return groups.map((group) => ({
    page: group.page, y: group.y,
    x: Math.min(...group.parts.map((item) => item.x)),
    text: clean(group.parts.sort((a, b) => a.x - b.x).map((item) => item.text).join(" ")),
  }));
}
function inBox(fragments: readonly PdfQuoteFragment[], page: number, x1: number, x2: number, y1: number, y2: number): PdfQuoteFragment[] {
  return fragments.filter((f) => f.page === page && f.x >= x1 && f.x < x2 && f.y >= y1 && f.y < y2);
}
function cell(fragments: readonly PdfQuoteFragment[], page: number, x1: number, x2: number, y: number, tolerance = 3.4): string {
  return clean(inBox(fragments, page, x1, x2, y - tolerance, y + tolerance)
    .sort((a, b) => a.x - b.x).map((f) => f.text).join(" "));
}
function money(value: string): number | null {
  // The actual PDF can split '₹' and the amount into separate PDF.js text
  // fragments. cell() joins fragments with spaces ('₹ 10,626'); tolerate that
  // without ever reading supplier/base/markup columns or accepting ₹0.
  const compact = clean(value).replace(/[\s\u00a0\u2007\u202f]+/g, "");
  const matched = compact.match(/^(?:₹|Rs\.?|INR|¤)?([\d,]+(?:\.\d{1,2})?)$/i);
  const amount = matched ? Number(matched[1].replace(/,/g, "")) : NaN;
  return Number.isFinite(amount) && amount > 0 ? amount : null;
}
function value(fragments: readonly PdfQuoteFragment[], page: number, x1: number, x2: number, y: number, tolerance = 3.4): number | null {
  return money(cell(fragments, page, x1, x2, y, tolerance));
}

/** The later CRM Standard Hotel Mode prints the commercial matrix and land route
 * on page 1, a continued hotel/meals table on page 2, and optionals/notes on
 * page 3. This must not be parsed using the old seven-page template offsets. */
export function isCompactMatrixBrochurePdf(fragments: readonly PdfQuoteFragment[]): boolean {
  // PDF.js often supplies each heading word, or even every glyph, as a
  // separate text item. An entire-page line matcher can also merge unrelated
  // columns on the same baseline. Recognise the export by its page-1 heading
  // instead of requiring four contiguous strings across distant tables.
  const pageOne = fragments.filter((f) => f.page === 1);
  if (!pageOne.length) return false;
  const head = pageOne
    .filter((f) => f.x >= 14 && f.x < 205 && f.y >= 22 && f.y < 120)
    .sort((a, b) => a.y - b.y || a.x - b.x)
    .map((item) => clean(item.text))
    .join("")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");
  if (head.includes("commercialpackagematrix")) return true;

  // Equivalent three-page exports can omit the exact Matrix caption.
  // In that case, also require a Land Services table on page one so we do
  // not misclassify a legacy quotation with the same hotel-mode subtitle.
  const numPages = fragments.reduce((maximum, item) => Math.max(maximum, item.page), 0);
  const landHead = pageOne
    .filter((f) => f.x >= 20 && f.x < 230 && f.y >= 350 && f.y < 393)
    .sort((a, b) => a.y - b.y || a.x - b.x)
    .map((item) => clean(item.text)).join("")
    .toLowerCase().replace(/[^a-z0-9]/g, "");
  return numPages <= 3 &&
    head.includes("standardhotelmode") &&
    head.includes("brochurerate") &&
    landHead.includes("landservices") &&
    landHead.includes("daywisel");
}

export function parseCompactMatrixBrochurePdf(
  fragments: readonly PdfQuoteFragment[],
  fileName: string,
): PdfCostingDraft {
  if (!isCompactMatrixBrochurePdf(fragments))
    throw new Error("Not a recognized Commercial Package Matrix Brochure PDF.");
  const allLines = lines(fragments);
  const wholeText = allLines.map((line) => line.text).join(" ");
  const programme = cell(fragments, 1, 288, 422, 76, 3.2)
    .replace(/^PROGRAMME\s*/i, "").trim();
  const durationText = cell(fragments, 1, 553, 688, 76, 3.2);
  const duration = durationText.match(/(\d+)\s*Nights?\s*\/\s*(\d+)\s*Days?/i);
  if (!programme || !duration)
    throw new Error("The Brochure commercial matrix is readable, but Programme or Duration could not be verified.");
  const nights = Number(duration[1]), daysCount = Number(duration[2]);
  if (!Number.isInteger(nights) || daysCount !== nights + 1)
    throw new Error("The Brochure Duration needs review: expected N Nights / N+1 Days.");
  const printedQuery = cell(fragments, 1, 157, 289, 76, 3.2);
  const queryNumber = printedQuery.match(/\bQRY-[\w-]+/i)?.[0] || wholeText.match(/\bQRY-[\w-]+/i)?.[0] || "";
  const printedRoute = (allLines.find((line) => line.page === 1 && /^Routing\s*:/i.test(line.text))?.text || "")
    .replace(/^Routing\s*:\s*/i, "").split(/\s*·\s*Tour type/i)[0].trim();
  const draft = /^Draft$/i.test(printedQuery) || allLines.some((line) => line.page === 1 && /^Draft quotation$/i.test(line.text));

  // The land-service rows, not the headline route, determine chronological
  // days; header routes can be only the last transfer or a circuit summary.
  const dayLabels = lines(inBox(fragments, 1, 25, 42, 401, 423))
    .filter((line) => /^\d{1,2}$/.test(line.text));
  if (dayLabels.length !== daysCount)
    throw new Error("Commercial matrix detected, but the Day-wise Land Services rows are incomplete. Expected " +
      daysCount + " days; found " + dayLabels.length + ". Review the exported PDF.");

  const stayLabels = lines(inBox(fragments, 1, 25, 73, 493, 520))
    .filter((line) => /^Day\s+\d+$/i.test(line.text));
  const overnight = new Map<number, string>();
  const hotelsByDay = new Map<number, string[]>();
  const hotelBands = [
    { name: "Option A · Excellent Budget", x1: 190, x2: 347 },
    { name: "Option B · 3 Star", x1: 348, x2: 503 },
    { name: "Option C · 3 Star Deluxe", x1: 504, x2: 660 },
    { name: "Option D · 4 Star", x1: 661, x2: 831 },
  ];
  for (const label of stayLabels) {
    const day = Number(label.text.match(/\d+/)?.[0] || 0);
    if (!day) continue;
    const city = cell(fragments, 1, 135, 188, label.y + 1.4, 4.5);
    if (city) overnight.set(day, lastPdfCity(city));
    const hotels = hotelBands.map((band) => {
      const hotel = cell(fragments, 1, band.x1, band.x2, label.y + 1.4, 4.5);
      return hotel && !/No hotel charge/i.test(hotel) ? band.name + ": " + hotel : "";
    }).filter(Boolean);
    hotelsByDay.set(day, hotels);
  }
  const days: ItineraryDay[] = dayLabels.map((label) => {
    const day = Number(label.text);
    const route = cell(fragments, 1, 73, 146, label.y, 3.3).replace(/\s*→\s*/g, " → ");
    const city = cell(fragments, 1, 146, 188, label.y, 3.3);
    const title = cell(fragments, 1, 189, 281, label.y, 3.3);
    const cities = unique(splitPdfRouteCities(route));
    const stay = day < daysCount ? overnight.get(day) || "" : "";
    const meal = day < daysCount
      ? cell(fragments, 2, 63, 88, 301 + (day - 1) * 14, 4)
      : "";
    return {
      day, title: title || ("Day " + day + " — " + (route || city)),
      route, cities, overnightCity: stay,
      travelMode: "", tourTitles: title && city ? [city + " — " + title] : [],
      tourSelections: [], meals: /^(CP|MAP|AP|EP|AI|BB|HB|FB)$/i.test(meal) ? meal : "",
      description: "", sightseeing: title || "",
      activities: "", hotelNotes: [...(stay ? ["Overnight: " + stay] : []), ...(hotelsByDay.get(day) || [])].join(" · "),
    };
  });
  if (days.some((day) => !day.route))
    throw new Error("A Day-wise Land Services route is incomplete in the Brochure matrix.");

  const departures = wholeText.match(/Departures\s+(20\d{2}-\d{2}-\d{2})\s*[-–—]\s*(20\d{2}-\d{2}-\d{2})/i);
  const sellingDates = departures ? departures[1] + " to " + departures[2] : "Unverified selling period";
  const prices: PdfSourcePrice[] = [];
  const add = (category: PdfSourcePrice["category"], item: string, basis: string, amount: number | null) => {
    if (amount === null) return;
    prices.push({ source: "CRM Quotation Review PDF", category, item, priceBasis: basis,
      sellingPrice: amount, currency: "INR", verified: false, publishingEligible: false });
  };
  // Final package price per person: 4 hotel options × SGL/DBL/TRP ×
  // every exact pax/vehicle row. Supplier base and markup cells are ignored.
  const packageBands = [
    { hotel: "Option A · Excellent Budget", prices: [[348,370],[370,387.5],[387.5,406]] },
    { hotel: "Option B · 3 Star", prices: [[487,509],[509,527],[527,545]] },
    { hotel: "Option C · 3 Star Deluxe", prices: [[627,648],[648,665],[665,684]] },
    { hotel: "Option D · 4 Star", prices: [[766,787],[787,805],[805,831]] },
  ] as const;
  const paxRows = lines(inBox(fragments, 1, 115, 133, 126, 355))
    .filter((line) => /^\d{1,2}$/.test(line.text));
  for (const row of paxRows) {
    const pax = Number(row.text);
    const vehicles = lines(inBox(fragments, 1, 23, 112, row.y - 5.2, row.y + 0.3))
      .filter((line) => !/Departures|^\d+$/i.test(line.text));
    const vehicle = vehicles.at(-1)?.text || "";
    if (!vehicle || !pax) continue;
    for (const band of packageBands) {
      for (const [index, range] of band.prices.entries()) {
        add("Package", band.hotel + " · " + ["Single", "Double", "Triple"][index],
          vehicle + " · " + pax + " pax · " + sellingDates + " · per person",
          value(fragments, 1, range[0], range[1], row.y, 2.8));
      }
    }
  }
  // Supplement totals are optional and must not be confused with included land prices.
  const guideFinal = lines(inBox(fragments, 1, 251, 284, 433, 445))
    .find((line) => /^Final\s+Total$/i.test(line.text));
  if (guideFinal) {
    const guides = [
      ["Hindi", "1–5", 315, 343], ["Hindi", "6–14", 377, 405], ["Hindi", "15+", 437, 467],
      ["English", "1–5", 498, 530], ["English", "6–14", 559, 592], ["English", "15+", 623, 650],
    ] as const;
    for (const [language, slab, x1, x2] of guides) {
      add("Guides", language + " optional guide · " + slab + " pax",
        "Optional guide total · " + slab + " pax",
        value(fragments, 1, x1, x2, guideFinal.y, 2.8));
    }
    for (const [basis, x1, x2] of [["Indian",684,708],["Foreigner",741,765],["Student",801,829]] as const)
      add("Entrances", "Optional entrance · " + basis, "Per person · optional",
        value(fragments, 1, x1, x2, guideFinal.y, 2.8));
  }
  const waterRow = lines(inBox(fragments, 1, 52, 102, 452, 469))
    .find((line) => /^Water$/i.test(line.text));
  if (waterRow) add("Miscellaneous", "Water", "Per person · selected miscellaneous item",
    value(fragments, 1, 794, 833, waterRow.y, 3.4));

  // Final accommodation selling per-person values are shown separately on page
  // 2; the hotel's per-night source rate on page 1 is NOT the selling total.
  const hotelTotals = lines(inBox(fragments, 2, 27, 260, 58, 220))
    .filter((line) => /^Option [A-D]\s*·\s*(?:Single|Double|Triple|Extra Bed)/i.test(line.text));
  for (const row of hotelTotals) {
    add("Accommodation", row.text, "Final accommodation selling · per person",
      value(fragments, 2, 795, 830, row.y + 1.6, 3.5));
  }

  const inclusionLines = lines([
    ...inBox(fragments, 2, 38, 424, 413, 570),
    ...inBox(fragments, 3, 38, 425, 20, 41),
  ]).map((line) => line.text)
    .filter((text) => !/^(Inclusions|Accommodation\s*&\s*Meal\s*Plan|Transport|Taxes)$/i.test(text));
  const exclusionLines = lines(inBox(fragments, 2, 433, 832, 414, 485))
    .map((line) => line.text)
    .filter((text) => !/^(Exclusions|General Exclusions)$/i.test(text));
  const optionals = lines(inBox(fragments, 3, 38, 826, 61, 220)).map((line) => line.text)
    .filter((text) => !/^(Accommodation\s*&\s*Meal Plan|Entrances)$/i.test(text));
  const pleaseNotes = lines(inBox(fragments, 3, 38, 825, 302, 424)).map((line) => line.text);
  const alerts = lines(inBox(fragments, 3, 42, 826, 233, 272)).map((line) => line.text);
  const sourceRoute = days.map((day) => day.route).join(" | ");
  const warnings = [
    ...(draft ? ["This is a Draft quotation: PDF prices must be reviewed and independently approved before Portal publication."] : []),
    (!queryNumber ? "This quotation shows Draft rather than a unique QRY number. No authoritative saved source quote can be auto-linked from this PDF." : ""),
    (printedRoute && firstPdfCity(printedRoute) !== firstPdfCity(days[0].route)
      ? "PDF headline routing differs from the first day. Day-wise Land Services routes were used; verify route order." : ""),
    (prices.length ? prices.length + " reference selling prices were extracted. None is an approved Portal rate." : ""),
    ...alerts.map((message) => "Review: " + message),
    "Detailed day-wise narrative descriptions are not included in this pricing PDF; review them against the Destination & Tours Master.",
    "The Programme must be reviewed and saved; the PDF is not an authoritative Brochure approval.",
  ].filter(Boolean);
  const ref = queryNumber.toLowerCase() || ("draft-" + [programme, nights, sourceRoute].join("-")
    .toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0,90));
  const data: Partial<ItineraryRecord> = {
    title: programme, code: "",
    nights, daysCount,
    startCity: firstPdfCity(days[0].route), endCity: lastPdfCity(days.at(-1)?.route || ""),
    route: sourceRoute, days,
    overview: "", inclusions: unique(inclusionLines), exclusions: unique(exclusionLines),
    highlights: [], facts: unique([
      "PDF print format: Commercial Package Matrix",
      "Departure validity: " + sellingDates,
      "Source quotation: " + (queryNumber || "Draft without query number"),
    ]),
    notes: unique([...optionals.map((item) => "Optional / Supplement — " + item), ...pleaseNotes]),
    importIdentity: "crm-pdf-review:" + ref,
    importWarnings: warnings,
    sourcePricing: prices,
    fieldSources: {
      title: "PDF", nights: "PDF", daysCount: "PDF", startCity: "PDF",
      endCity: "PDF", route: "PDF", days: "PDF", inclusions: "PDF",
      exclusions: "PDF", facts: "PDF", notes: "PDF",
    },
  };
  return { data: normalizePdfImportedRouteFields(data), warnings, sourceQuery: queryNumber || "Draft", reviewRequired: true, fileName };
}
