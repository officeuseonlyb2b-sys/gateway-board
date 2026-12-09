import type { ItineraryDay, ItineraryRecord } from "@/lib/itineraries-store";
import type { PdfCostingDraft, PdfQuoteFragment } from "@/lib/itinerary-costing-pdf";

/**
 * The three-page CRM Standard Hotel Mode has a very wide commercial matrix.
 * Never take itinerary metadata from numeric table coordinates: the print
 * layout can shift between exports. Instead locate Trip Information and the
 * labelled Day-wise Land Services table and derive row positions from them.
 */
type PdfLine = { page: number; x: number; y: number; text: string };
const clean = (s: unknown) => String(s ?? "").replace(/\s+/g, " ").trim();
const unique = (xs: string[]) => [...new Set(xs.map(clean).filter(Boolean))];

function grouped(input: readonly PdfQuoteFragment[]): PdfLine[] {
  const items = input.filter(f => clean(f.text))
    .sort((a, b) => a.page - b.page || a.y - b.y || a.x - b.x);
  const rows: Array<{ page: number; y: number; items: PdfQuoteFragment[] }> = [];
  for (const item of items) {
    const last = rows.at(-1);
    if (last && last.page === item.page && Math.abs(last.y - item.y) <= 1.4) last.items.push(item);
    else rows.push({ page: item.page, y: item.y, items: [item] });
  }
  return rows.map(row => ({
    page: row.page,
    x: Math.min(...row.items.map(i => i.x)),
    y: row.y,
    text: clean(row.items.sort((a, b) => a.x - b.x).map(f => f.text).join(" ")),
  }));
}
const routeCities = (value: string) => clean(value).split(/\s*(?:→|➔|➜|->|⇒)\s*/).map(clean).filter(Boolean);
const validCity = (s: string) => Boolean(s) && !/[\d₹]/.test(s) && !/\b(?:hotel|charge|plan|stayzo|net|optional|included)\b/i.test(s);
const normalizeRoute = (s: string) => clean(s.replace(/\s*(?:→|➔|➜|->|⇒)\s*/g, " → "));
const atRow = (items: readonly PdfQuoteFragment[], page: number, x1: number, x2: number, y: number, tolerance = 2.8) =>
  clean(items.filter(f => f.page === page && f.x >= x1 && f.x < x2 && Math.abs(f.y - y) <= tolerance)
    .sort((a, b) => a.x - b.x).map(f => f.text).join(" "));

function findLine(rows: PdfLine[], page: number, expression: RegExp): PdfLine | undefined {
  return rows.find(line => line.page === page && expression.test(line.text));
}
function columnX(items: readonly PdfQuoteFragment[], y: number, matcher: RegExp, fallback: number): number {
  const token = items.filter(f => f.page === 1 && Math.abs(f.y - y) < 4)
    .find(f => matcher.test(clean(f.text)));
  return token?.x ?? fallback;
}
function sectionLines(items: readonly PdfQuoteFragment[], page: number, y1: number, y2: number, x1: number, x2: number): string[] {
  return grouped(items.filter(f => f.page === page && f.y > y1 + 2 && f.y < y2 &&
    f.x >= x1 && f.x < x2)).map(line => line.text)
    .filter(line => line && !/^(?:Inclusions|Exclusions|Accommodation & Meal Plan|General Exclusions|Transport|Taxes|Optionals \/ Supplements|Please Note)$/i.test(line));
}
function ensureName(text: string): string {
  const value = clean(text);
  if (!value || value.length > 110 || /[₹]/.test(value) || !/[a-z]/i.test(value) ||
    /^([\d,\s.–-]+|(?:draft|quotation|programme|nights?|days?)\b)/i.test(value))
    throw new Error("The PDF Programme field cannot be verified without mixing commercial prices. Please use a CRM Final Quotation Review PDF with readable Trip Information.");
  return value;
}

export function isThreePageCommercialMatrixPdf(fragments: readonly PdfQuoteFragment[]): boolean {
  const pages = Math.max(0, ...fragments.map(f => f.page));
  if (pages !== 3) return false;
  const firstPage = grouped(fragments.filter(f => f.page === 1)).map(row => row.text).join(" ")
    .toLowerCase().replace(/[^a-z0-9]/g, "");
  return firstPage.includes("finalquotationreview") &&
    firstPage.includes("tripinformation") &&
    firstPage.includes("commercialpackagematrix") &&
    firstPage.includes("landservices");
}

export function parseThreePageCommercialMatrixPdf(
  fragments: readonly PdfQuoteFragment[],
  fileName: string,
): PdfCostingDraft {
  if (!isThreePageCommercialMatrixPdf(fragments)) throw new Error("Not a three-page CRM Commercial Package Matrix PDF.");
  const rows = grouped(fragments);
  const tripLabels = findLine(rows, 1, /TRAVEL\s*PARTNER.*PROGRAMME.*TRAVEL\s*DATES.*DURATION/i);
  const routing = findLine(rows, 1, /\bRouting\s*:/i);
  const commercial = findLine(rows, 1, /Commercial\s+Package\s+Matrix/i);
  const landHead = findLine(rows, 1, /Day-wise\s+Land\s+Services\s+Pricing\s+Review/i);
  const miscellaneous = findLine(rows, 1, /Miscellaneous\s*\(Selected\s+Items\)/i);
  if (!tripLabels || !routing || !commercial || !landHead || !miscellaneous ||
      !(tripLabels.y < routing.y && routing.y < commercial.y &&
        commercial.y < landHead.y && landHead.y < miscellaneous.y)) {
    throw new Error("Trip Information or Day-wise Land Services could not be reliably separated from the price matrix.");
  }

  // The value row is directly under the labelled header, before Routing.
  // A fixed y=76 is unsafe: other exports put package selling prices there.
  const tripValues = rows.filter(row => row.page === 1 &&
    row.y > tripLabels.y && row.y < routing.y &&
    /20\d{2}-\d\d-\d\d/.test(row.text) && /Nights?\s*\/\s*\d+\s*Days?/i.test(row.text))
    .sort((a, b) => a.y - b.y)[0];
  if (!tripValues) throw new Error("Trip Information values are not readable.");
  const durationMatch = tripValues.text.match(/(\d+)\s*Nights?\s*\/\s*(\d+)\s*Days?/i);
  const nights = Number(durationMatch?.[1]), daysCount = Number(durationMatch?.[2]);
  if (!Number.isInteger(nights) || nights < 0 || !Number.isInteger(daysCount) ||
      daysCount !== nights + 1 || daysCount > 45) {
    throw new Error("The PDF trip duration could not be safely verified.");
  }
  const titleMatch = tripValues.text.match(/(?:\bDraft\b|\bQRY-[a-z0-9-]+\b)\s+(.+?)\s+20\d{2}-\d\d-\d\d/i);
  // Fallback is still relative to the identified value baseline, never price rows.
  const programme = ensureName(titleMatch?.[1] || atRow(fragments, 1, 288, 422, tripValues.y, 2));
  const sourceQuery = tripValues.text.match(/\bQRY-[\w-]+/i)?.[0] || "Draft";
  const headlineRoute = clean(routing.text.match(/Routing\s*:\s*(.*?)(?:\s*·\s*Tour\s*type\b|$)/i)?.[1]);
  const draft = sourceQuery === "Draft" || /Draft quotation/i.test(rows.filter(row => row.page === 1 && row.y < commercial.y).map(row => row.text).join(" "));

  // Find the *actual* Land Services row y coordinates. Never assume its rows
  // lie at y=401..423: a tall commercial matrix shifts them significantly.
  const page1 = fragments.filter(f => f.page === 1);
  const landHeader = rows.find(row => row.page === 1 && row.y > landHead.y &&
    row.y < miscellaneous.y && /\bDAY\b.*\bDATE\b.*\bROUTE\b.*\bCITY\b.*\bTOUR\b/i.test(row.text));
  if (!landHeader) throw new Error("The Land Services DAY / ROUTE / CITY / TOUR columns are missing.");
  const dateX = columnX(page1, landHeader.y, /^DATE$/i, 47);
  const routeX = columnX(page1, landHeader.y, /^ROUTE$/i, 73);
  const cityX = columnX(page1, landHeader.y, /^CITY$/i, 146);
  const tourX = columnX(page1, landHeader.y, /^TOUR(?:\s*\/\s*SERVICE)?$/i, 189);
  if (!(routeX < cityX && cityX < tourX)) throw new Error("Land Services columns overlap; PDF layout requires review.");
  const dayAnchorTokens = page1.filter(f => f.y > landHeader.y && f.y < miscellaneous.y &&
    f.x >= 10 && f.x < Math.min(routeX, Math.max(dateX, 60)) &&
    /^\d{1,2}$/.test(clean(f.text)))
    .sort((a, b) => a.y - b.y || a.x - b.x);
  const dayAnchors = new Map<number, number>();
  for (const token of dayAnchorTokens) {
    const dayNumber = Number(clean(token.text));
    if (dayNumber >= 1 && dayNumber <= daysCount &&
      !dayAnchors.has(dayNumber) &&
      atRow(fragments, 1, routeX, cityX, token.y).includes("→")) {
      dayAnchors.set(dayNumber, token.y);
    }
  }
  if (dayAnchors.size !== daysCount) {
    throw new Error("The PDF has " + daysCount +
      " days, but only " + dayAnchors.size +
      " complete Land Services day rows were readable. Nothing was auto-filled.");
  }

  // Read accommodation nights from the stay-plan table, not the meals table:
  // the latter contains hotel names and "No Overnight" text in city columns.
  const stayHead = findLine(rows, 1, /Routing-based\s+Hotel\s+Stay\s+Plan/i);
  const stayEnd = findLine(rows, 1, /Night-wise\s+Brochure\s+Rate\s+Verification/i);
  const overnight = new Map<number, string>();
  if (stayHead && stayEnd && stayHead.y < stayEnd.y) {
    for (const f of page1.filter(f => f.y > stayHead.y && f.y < stayEnd.y &&
      f.x < 74 && /^Day\s+\d+$/i.test(clean(f.text)))) {
      const day = Number(clean(f.text).match(/\d+/)?.[0]);
      const city = atRow(fragments, 1, 132, 190, f.y, 3);
      if (day < daysCount && validCity(city)) overnight.set(day, city);
    }
  }

  const days: ItineraryDay[] = Array.from({ length: daysCount }, (_, index) => {
    const number = index + 1;
    const y = dayAnchors.get(number)!;
    const dayRoute = normalizeRoute(atRow(fragments, 1, routeX, cityX, y));
    const cities = routeCities(dayRoute);
    const city = atRow(fragments, 1, cityX, tourX, y);
    const service = atRow(fragments, 1, tourX, Math.max(282, tourX + 80), y);
    if (cities.length < 2 || cities.some(c => !validCity(c)) || (city && !validCity(city)) ||
        !service || /[₹]/.test(service)) {
      throw new Error("Day " + number + " contains invalid route/city/service data; no commercial price is allowed in itinerary fields.");
    }
    const stay = number < daysCount ? overnight.get(number) || "" : "";
    const titles = [service];
    return {
      day: number,
      title: "Day " + number + " — " + (city || cities.at(-1)) + " · " + service,
      route: dayRoute,
      cities,
      overnightCity: stay,
      travelMode: "",
      tourTitles: titles,
      tourSelections: city ? [{ city, title: service }] : [],
      meals: "",
      description: "",
      sightseeing: service,
      activities: "",
      hotelNotes: stay ? "Overnight: " + stay : "",
    };
  });

  // Consolidated notes appear in two columns on page 2 and may shift
  // vertically when the accommodation matrix gains rows.
  const inc = fragments.find(f => f.page === 2 && /^Inclusions$/i.test(clean(f.text)));
  const exc = fragments.find(f => f.page === 2 && /^Exclusions$/i.test(clean(f.text)));
  const notesStart = inc && exc ? Math.min(inc.y, exc.y) : Number.POSITIVE_INFINITY;
  const page2Last = Math.max(0, ...fragments.filter(f => f.page === 2).map(f => f.y)) + 3;
  const inclusions = Number.isFinite(notesStart)
    ? sectionLines(fragments, 2, notesStart, page2Last, 18, 426)
    : [];
  const exclusions = Number.isFinite(notesStart)
    ? sectionLines(fragments, 2, notesStart, page2Last, 433, 834)
    : [];
  const page3Lines = rows.filter(row => row.page === 3);
  const optionalsHead = page3Lines.find(row => /Optionals\s*\/\s*Supplements/i.test(row.text));
  const reviewHead = page3Lines.find(row => /Review\s+Required\s+Before\s+Quotation/i.test(row.text));
  const pleaseHead = [...page3Lines].reverse().find(row => /^Please\s+Note(?:\s+B2B\s+Brochure)?$/i.test(row.text));
  const optionals = optionalsHead ? page3Lines.filter(row =>
    row.y > optionalsHead.y && row.y < (reviewHead?.y ?? pleaseHead?.y ?? Infinity))
    .map(row => row.text).filter(s => !/^(?:Accommodation\s*&\s*Meal\s*Plan|Entrances)$/i.test(s)) : [];
  const pleaseNotes = pleaseHead ? page3Lines.filter(row => row.y > pleaseHead.y)
    .map(row => row.text).filter(s => !/^Please Note/i.test(s)) : [];

  const completeRoute = unique(days.flatMap((day, index) =>
    index === 0 ? routeCities(day.route) : routeCities(day.route).slice(1)))
    // Do not de-duplicate an itinerary that returns to its origin.
    ;
  const chronologicalCities = days.flatMap((day, index) =>
    index === 0 ? routeCities(day.route) : routeCities(day.route).slice(1));
  const startCity = routeCities(days[0].route)[0] || "";
  const endCity = routeCities(days.at(-1)!.route).at(-1) || "";
  const warnings = [
    ...(draft ? ["This is a DRAFT quotation review, not an approved Brochure price or Portal publication."] : []),
    ...(headlineRoute && normalizeRoute(headlineRoute) !== days.map(day => day.route).join(" | ")
      ? ["Trip Information route is a summary; chronological Land Services routes were used."] : []),
    ...(!overnight.has(1) && nights > 0 ? ["The overnight hotel-plan city could not be verified; check Day 1 overnight before saving."] : []),
    "Detailed sightseeing narratives are not present in this pricing PDF; only verified Tour Master matches may supply descriptions.",
    "Programme code is not present in the PDF; it must be selected or entered manually.",
    "Commercial prices are source reference only: an independently approved saved Brochure Costing version is required to publish.",
  ];
  const data: Partial<ItineraryRecord> = {
    title: programme,
    code: "",
    nights, daysCount,
    startCity, endCity,
    route: chronologicalCities.join(" → "),
    days,
    overview: "",
    highlights: [],
    inclusions: unique(inclusions),
    exclusions: unique(exclusions),
    notes: unique([...optionals.map(o => "Optional / Supplement — " + o), ...pleaseNotes]),
    facts: ["Source: CRM Final Quotation Review · " + sourceQuery],
    sourcePricing: [{
      source: "CRM Quotation Review PDF",
      status: "Unverified draft source only; no price may be published without approved saved Brochure pricing.",
    }],
    importIdentity: "crm-pdf-review:" + (sourceQuery === "Draft" ? "draft-" +
      [programme, nights, ...chronologicalCities].join("-").toLowerCase().replace(/[^a-z0-9-]/g, "-") : sourceQuery.toLowerCase()),
    importWarnings: warnings,
    fieldSources: {
      title: "PDF", nights: "PDF", daysCount: "PDF", startCity: "PDF",
      endCity: "PDF", route: "PDF", days: "PDF", inclusions: "PDF",
      exclusions: "PDF", facts: "PDF", notes: "PDF",
    },
  };
  // Last gate: prevent misclassified commercial matrix cells from being saved.
  if (/[₹]/.test([data.title, data.startCity, data.endCity, data.route, ...days.map(d => d.title)].join(" ")))
    throw new Error("Commercial price text was found in itinerary fields; refusing PDF auto-fill.");
  return { data, warnings, fileName, sourceQuery, reviewRequired: true };
}
