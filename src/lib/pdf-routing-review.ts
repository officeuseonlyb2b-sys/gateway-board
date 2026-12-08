import type { ItineraryRecord, ItineraryRoutingSnapshot } from "@/lib/itineraries-store";
import type { SavedProgram, ProgramRoutingRow } from "@/lib/wizard/agents-store";
import type { SavedQuote } from "@/lib/quotes-store";
import type { BrochureVersion } from "@/lib/brochures-store";
import { programmeRoutingFingerprint, quoteMatchesProgrammeRouting, type RouteCityReference } from "@/lib/programme-routing-identity";

/** Split genuine route arrows. A PDF table sometimes stores "Indore → Ujjain" in
 * a single city cell; that is a route, not a valid city name. */
export function splitPdfRouteCities(value: string): string[] {
  return String(value || "")
    .replace(/\s*(?:→|➔|➜|->|⇒)\s*/g, " → ")
    .split(/\s*→\s*/)
    .map((part) => part.replace(/\s+/g, " ").trim())
    .filter(Boolean);
}

export function firstPdfCity(value: string): string {
  return splitPdfRouteCities(value)[0] || "";
}
export function lastPdfCity(value: string): string {
  return splitPdfRouteCities(value).at(-1) || "";
}

const unique = (cities: string[]) => [...new Set(cities.filter(Boolean))];

/** Non-destructive PDF normalization, applied after whatever local parser is in use.
 * Preserve existing day descriptions and service selections while repairing city
 * cells that accidentally contain an entire arrow-separated route. */
export function normalizePdfImportedRouteFields(data: Partial<ItineraryRecord>): Partial<ItineraryRecord> {
  const days = data.days?.map((day) => ({
    ...day,
    cities: unique((day.cities?.length ? day.cities : [day.route || ""]).flatMap(splitPdfRouteCities)),
    overnightCity: lastPdfCity(day.overnightCity || ""),
  }));
  const first = data.startCity || days?.[0]?.cities?.[0] || days?.[0]?.route || "";
  const last = data.endCity || days?.at(-1)?.cities.at(-1) || days?.at(-1)?.route || "";
  return {
    ...data,
    startCity: firstPdfCity(first),
    endCity: lastPdfCity(last),
    ...(days ? { days } : {}),
  };
}


/** Review-only conversion. Never supplies Brochure monetary scenarios or approval. */
export function reviewedPdfProgramme(
  record: ItineraryRecord,
  programmeId: string,
  programmeCode: string,
): { programme: SavedProgram; snapshot: ItineraryRoutingSnapshot } {
  if (!record.importIdentity?.startsWith("crm-pdf-review:"))
    throw new Error("Only a recognized CRM quotation-review PDF can use this routing review.");
  if (record.routingSnapshot)
    throw new Error("This routing is already saved. Select an existing Programme or start a new itinerary.");
  const code = programmeCode.trim().toUpperCase();
  if (!/^[A-Z0-9][A-Z0-9_-]{2,29}$/.test(code))
    throw new Error("Enter a unique Programme Code (3–30 letters, digits, hyphens or underscores).");
  if (!record.title.trim())
    throw new Error("Programme Name is required before routing review.");
  const nights = record.nights;
  const daysCount = record.daysCount;
  if (typeof nights !== "number" || typeof daysCount !== "number" || !Number.isInteger(nights) || !Number.isInteger(daysCount) || nights < 1 || daysCount !== nights + 1)
    throw new Error("Review Duration: nights and days must equal N Nights / N+1 Days.");
  const days = [...record.days].sort((a, b) => a.day - b.day);
  if (days.length !== daysCount || days.some((d, index) => d.day !== index + 1))
    throw new Error("All touring days must be present in order before saving the Programme.");
  const startCity = firstPdfCity(record.startCity) || firstPdfCity(days[0]?.route || "");
  const endCity = lastPdfCity(record.endCity) || lastPdfCity(days.at(-1)?.route || "");
  if (!startCity || !endCity)
    throw new Error("Review start and end cities; both are required.");
  const routing: ProgramRoutingRow[] = [];
  for (const day of days) {
    const cities = splitPdfRouteCities(day.route || "");
    const from = cities[0] || firstPdfCity(day.cities[0] || "");
    const destination = cities.at(-1) || lastPdfCity(day.cities.at(-1) || "");
    const overnight = day.day < daysCount ? lastPdfCity(day.overnightCity || "") : "";
    if (!from || !destination)
      throw new Error(`Day ${day.day}: route needs a From City and Destination City.`);
    if (day.day < daysCount && !overnight)
      throw new Error(`Day ${day.day}: overnight city is missing. Verify it in the day editor before saving.`);
    if (day.day === daysCount && day.overnightCity?.trim())
      throw new Error("Departure day cannot have an overnight hotel.");
    routing.push({
      day: day.day,
      from_city: from,
      destination_city: destination,
      to_cities: cities.slice(1),
      intermediate_cities: cities.slice(1, -1),
      overnight_city: overnight || null,
      tour_titles: [...(day.tourTitles || [])],
      program_text: day.title || `Day ${day.day}`,
    });
  }
  if (firstPdfCity(routing[0].from_city || "") !== startCity ||
      lastPdfCity(routing.at(-1)?.destination_city || "") !== endCity)
    throw new Error("Start / end city does not match the first / last day route. Review PDF routing first.");
  const summary = routing
    .flatMap((row, idx) => idx ? [...(row.to_cities?.length ? row.to_cities : [row.destination_city || ""])] : [row.from_city || "", ...(row.to_cities?.length ? row.to_cities : [row.destination_city || ""])])
    .filter((city, idx, arr) => Boolean(city) && (idx === 0 || city !== arr[idx - 1]))
    .join(" → ");
  const programme: SavedProgram = {
    id: programmeId,
    code,
    name: record.title.trim(),
    nights,
    days: daysCount,
    duration_label: `${nights} Nights / ${daysCount} Days`,
    routing_summary: summary,
    routing,
    cities: unique([startCity, ...routing.flatMap((row) => [row.from_city || "", ...(row.to_cities || []), row.overnight_city || ""]), endCity]),
    categories: [],
    departure_city: startCity,
    ending_city: endCity,
    inclusions: Array.isArray(record.inclusions) ? [...record.inclusions] : [],
    exclusions: Array.isArray(record.exclusions) ? [...record.exclusions] : [],
    source: "Manual",
    status: "Active",
  };
  const fingerprint = programmeRoutingFingerprint(programme);
  if (!fingerprint) throw new Error("Programme routing could not be verified.");
  const snapshot: ItineraryRoutingSnapshot = {
    programmeId,
    programmeName: programme.name,
    programmeCode: code,
    startCity,
    endCity,
    nights,
    daysCount,
    routingSummary: summary,
    routingFingerprint: fingerprint,
    routing,
    sourceQuotationId: "",
    sourceType: "manual",
    savedAt: new Date().toISOString(),
  };
  return { programme, snapshot };
}

/** Only a genuine saved, route-identical Brochure version is linkable.
 * A PDF query number by itself is never an approved source quotation. */
export function exactSavedBrochuresForPdf(
  record: ItineraryRecord,
  programme: SavedProgram | undefined,
  quotes: readonly SavedQuote[],
  brochures: readonly BrochureVersion[],
  cities: RouteCityReference[],
): Array<{ quote: SavedQuote; version: BrochureVersion }> {
  const query = record.importIdentity?.startsWith("crm-pdf-review:")
    ? record.importIdentity.slice("crm-pdf-review:".length).trim().toLowerCase()
    : "";
  if (!query || !programme || record.programmeId !== programme.id) return [];
  const fingerprint = programmeRoutingFingerprint(programme);
  if (!fingerprint || fingerprint !== record.routingFingerprint) return [];
  const matches = quotes.filter((quote) =>
    [quote.query_id, quote.quote_number, quote.display_number].some((value) =>
      typeof value === "string" && value.trim().toLowerCase() === query) &&
    ["Generated", "Sent", "Accepted"].includes(quote.status) &&
    quote.draft_snapshot?.query_type === "Brochure" &&
    quoteMatchesProgrammeRouting(quote, programme, cities));
  return matches.flatMap((quote) =>
    brochures
      .filter((version) =>
        version.source_quote_id === quote.id &&
        version.source_quote_hash && version.source_quote_hash === quote.content_hash &&
        version.programme_id === programme.id &&
        version.route_fingerprint === fingerprint &&
        version.validation_errors.length === 0 &&
        ["Published", "Ready for Review"].includes(version.status))
      .map((version) => ({ quote, version })),
  ).sort((left, right) => right.version.version - left.version.version);
}
