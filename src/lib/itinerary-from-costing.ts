import type { BrochureVersion } from "@/lib/brochures-store";
import { brochurePricingCoverage } from "@/lib/brochures-store";
import type { ItineraryDay, ItineraryRecord } from "@/lib/itineraries-store";
import { programmeRoutingFingerprint, quoteMatchesProgrammeRouting } from "@/lib/programme-routing-identity";
import type { SavedQuote } from "@/lib/quotes-store";
import type { SavedProgram } from "@/lib/wizard/agents-store";

type CityName = { id: string; name: string };

const trim = (value: unknown) => typeof value === "string" ? value.trim() : "";
const same = (a: string, b: string) => trim(a).toLocaleLowerCase() === trim(b).toLocaleLowerCase();
const unique = (items: string[]) => {
  const keys = new Set<string>();
  return items.map(trim).filter((item) => {
    const key = item.toLocaleLowerCase();
    if (!key || keys.has(key)) return false;
    keys.add(key);
    return true;
  });
};

export function isCompletedItineraryCosting(quote: SavedQuote): boolean {
  return quote.costing_complete === true &&
    quote.status !== "Void" && quote.status !== "Superseded" &&
    Array.isArray(quote.draft_snapshot?.routing) &&
    quote.draft_snapshot.routing.some((day) => day.day > 0 && !day.is_day_zero);
}

/** Partial-price Brochures still require a finalised, immutable source quote and real saved routing. */
export function isFinalizedBrochureRouting(quote: SavedQuote): boolean {
  return (quote.costing_complete === true || ["Generated", "Sent", "Accepted"].includes(quote.status)) &&
    quote.status !== "Void" && quote.status !== "Superseded" &&
    quote.draft_snapshot?.query_type === "Brochure" &&
    Array.isArray(quote.draft_snapshot?.routing) &&
    quote.draft_snapshot.routing.some(day => day.day > 0 && !day.is_day_zero);
}

/** Portal publication is exclusively for an exact, completed Brochure costing. */
export function isPortalBrochureCostingLink(
  record: ItineraryRecord,
  quote: SavedQuote | undefined,
  version: BrochureVersion | undefined,
): boolean {
  // A privately stored original PDF is a distinct documentary source, not a
  // fabricated generated CRM quote. Its server-confirmed brochure lineage is
  // eligible to SUBMIT for independent approval, never immediate publication.
  if (version?.source_kind === "Reviewed PDF") {
    const sha = record.sourcePdfSha256 || "";
    return Boolean(record.importIdentity?.startsWith("crm-pdf-review:") &&
      /^[a-f0-9]{64}$/.test(sha) &&
      version.source_quote_id === "pdf:sha256:" + sha &&
      version.source_quote_hash === sha &&
      record.costingQuoteId === version.source_quote_id &&
      version.status === "Ready for Review" &&
      version.validation_errors.length === 0 &&
      record.programmeId && record.routingFingerprint &&
      version.programme_id === record.programmeId &&
      version.route_fingerprint === record.routingFingerprint &&
      record.brochureVersionId === version.id);
  }
  return Boolean(
    quote && version &&
    isFinalizedBrochureRouting(quote) &&
    quote.brochure_source?.programme_id &&
    quote.brochure_source.programme_id === record.programmeId &&
    record.costingQuoteId === quote.id &&
    version.source_quote_id === quote.id &&
    version.programme_id === record.programmeId &&
    record.brochureVersionId === version.id &&
    record.routingFingerprint &&
    version.route_fingerprint === record.routingFingerprint,
  );
}

/**
 * Canonical Programme IDs are only trusted when this immutable costing has the
 * exact saved routing. A quotation with a changed / deleted Programme may still
 * seed an editable draft, but cannot silently inherit a different Programme.
 */
export function matchingCompletedCostingProgramme(
  quote: SavedQuote,
  programmes: readonly SavedProgram[],
  cities: readonly CityName[],
): SavedProgram | undefined {
  const requestedId = quote.brochure_source?.programme_id ||
    quote.draft_snapshot?.program_id ||
    quote.query_snapshot?.program_id;
  const programme = programmes.find((item) => item.id === requestedId);
  return programme && quoteMatchesProgrammeRouting(quote, programme, cities)
    ? programme
    : undefined;
}

/** Finalised pricing must retain the exact saved quote AND route identity. */
export function matchingCompletedCostingBrochureVersion(
  quote: SavedQuote,
  programme: SavedProgram | undefined,
  versions: readonly BrochureVersion[],
): BrochureVersion | undefined {
  if (!programme || quote.draft_snapshot?.query_type !== "Brochure") return undefined;
  const fingerprint = programmeRoutingFingerprint(programme);
  if (!fingerprint) return undefined;
  return [...versions]
    .filter((version) =>
      version.source_quote_id === quote.id &&
      version.programme_id === programme.id &&
      version.status !== "Draft" && version.status !== "Archived" &&
      (!version.route_fingerprint || version.route_fingerprint === fingerprint))
    .sort((a, b) => b.version - a.version || b.updated_at.localeCompare(a.updated_at))[0];
}

/**
 * Build public-facing, editable itinerary content from the SAVED costing
 * snapshot, never from an unsaved/changed quotation wizard or recalculated
 * prices. Overview and banner are intentionally always manual.
 */
export function itineraryFromCompletedCosting(
  current: ItineraryRecord,
  quote: SavedQuote,
  cities: readonly CityName[],
  programme?: SavedProgram,
  brochureVersion?: BrochureVersion,
): ItineraryRecord {
  if (!isFinalizedBrochureRouting(quote) || !quote.draft_snapshot)
    throw new Error("Select a finalised Brochure costing with verified saved routing; incomplete drafts cannot be published.");

  const draft = quote.draft_snapshot;
  const cityName = (value?: string | null) => {
    const original = trim(value);
    return cities.find((city) => city.id === original || same(city.name, original))?.name || original;
  };
  const sourceDays = draft.routing
    .filter((day) => day.day > 0 && !day.is_day_zero)
    .sort((a, b) => a.day - b.day);
  const compatibleManualDays = current.costingQuoteId === quote.id ||
    Boolean(programme && current.programmeId === programme.id);
  const keepManualDays = compatibleManualDays &&
    (current.fieldSources?.days === "Manual" || current.fieldSources?.days === "Excel");
  let previousDestination = "";
  const days: ItineraryDay[] = sourceDays.map((day) => {
    const sourceHotel = quote.itinerary?.find((item) => item.day_number === day.day);
    const sourceProgrammeDay = programme?.routing.find((item) => item.day === day.day);
    const from = cityName(day.from_city) ||
      previousDestination ||
      cityName(draft.tour_start_city || draft.departure_city) ||
      cityName(sourceProgrammeDay?.from_city);
    const destinations = unique(
      (day.to_city_ids?.length
        ? day.to_city_ids.map(cityName)
        : [cityName(day.to_city_id || day.to_city || day.city_id)]).filter(Boolean),
    );
    const to = destinations.length ? destinations : [cityName(day.to_city || day.city_id || sourceProgrammeDay?.destination_city)];
    const stops = unique([from, ...to]);
    previousDestination = cityName(day.city_id) || to.at(-1) || from;
    // Preserve the original city for each selected Tour Title. This enables
    // the same exact city-scoped Destination Tour Master enrichment as PDF import.
    const byCity = new Map<string, { city: string; title: string }>();
    const addTour = (city: string, title: string) => {
      const resolvedCity = cityName(city);
      const cleanedTitle = trim(title);
      if (!resolvedCity || !cleanedTitle) return;
      const key = resolvedCity.toLocaleLowerCase() + "|" + cleanedTitle.toLocaleLowerCase();
      if (!byCity.has(key)) byCity.set(key, { city: resolvedCity, title: cleanedTitle });
    };
    for (const [city, titles] of Object.entries(day.tours_selected_by_city || {}))
      for (const title of titles) addTour(city, title);
    for (const [city, title] of Object.entries(day.tour_titles_by_city || {}))
      addTour(city, title);
    const fallbackTitle = trim(day.tour_title);
    if (fallbackTitle && ![...byCity.values()].some((selection) => same(selection.title, fallbackTitle))) {
      addTour(day.to_city_id || day.city_id || to.at(-1) || "", fallbackTitle);
    }
    const tourSelections = [...byCity.values()];
    const selectedTitles = unique([
      ...(fallbackTitle ? [fallbackTitle] : []),
      ...tourSelections.map((selection) => selection.title),
    ]);
    const sourceText = trim(day.program) || trim(sourceProgrammeDay?.program_text);
    const sourceTitle = selectedTitles.join(" · ") || trim(day.day_name) || trim(sourceProgrammeDay?.program_text);
    const hotelName = trim(sourceHotel?.hotel_name);
    const stay = hotelName && hotelName !== "—"
      ? "Costing stay: " + hotelName + (sourceHotel?.hotel_category && sourceHotel.hotel_category !== "—" ? " (" + sourceHotel.hotel_category + ")" : "")
      : "";
    const sourceDay: ItineraryDay = {
      day: day.day,
      title: sourceTitle,
      route: [from, ...to].filter((item, index, items) => item && (index === 0 || item !== items[index - 1])).join(" → "),
      cities: stops,
      overnightCity: day.overnight ? cityName(day.city_id) : "",
      travelMode: day.travel_by || sourceProgrammeDay?.travel_mode,
      tourTitles: selectedTitles,
      tourSelections,
      meals: sourceHotel?.meal_plan && sourceHotel.meal_plan !== "—" ? sourceHotel.meal_plan : "",
      description: sourceText,
      sightseeing: selectedTitles.join(" · "),
      activities: "",
      hotelNotes: stay,
    };
    if (!keepManualDays) return sourceDay;
    const previous = current.days.find((item) => item.day === day.day);
    if (!previous) return sourceDay;
    return {
      ...sourceDay,
      title: previous.title || sourceDay.title,
      description: previous.description || sourceDay.description,
      sightseeing: previous.sightseeing || sourceDay.sightseeing,
      activities: previous.activities || sourceDay.activities,
      hotelNotes: previous.hotelNotes || sourceDay.hotelNotes,
      meals: previous.meals || sourceDay.meals,
    };
  });

  const recommendedOption = draft.hotel_options?.find((option) => option.key === draft.recommended_option);
  const sourceInclusions = unique([
    ...(draft.inclusions || []),
    ...(recommendedOption?.inclusions || []),
    ...(quote.inclusions?.accommodation_nights ? ["Accommodation for " + quote.inclusions.accommodation_nights + " night(s)"] : []),
    ...(quote.inclusions?.breakfast_count ? ["Breakfast for " + quote.inclusions.breakfast_count + " day(s)"] : []),
    ...(quote.inclusions?.lunch_count ? ["Lunch for " + quote.inclusions.lunch_count + " day(s)"] : []),
    ...(quote.inclusions?.dinner_count ? ["Dinner for " + quote.inclusions.dinner_count + " day(s)"] : []),
    ...(quote.inclusions?.travels_included ? (quote.addons?.travels || []).map((item) => "Transport: " + item.name) : []),
    ...(quote.inclusions?.guide_included ? (quote.addons?.guide || []).map((item) => "Guide: " + item.name) : []),
    ...(quote.addons?.entrances || []).map((item) => "Entrance: " + item.site_name),
    ...(quote.addons?.activities || []).map((item) => "Activity: " + item.name),
    ...(quote.addons?.miscellaneous || []).map((item) => "Other included service: " + item.name),
  ]);
  const sourceExclusions = unique([
    ...(draft.exclusions || []),
    ...(recommendedOption?.exclusions || []),
  ]);
  const manualList = (field: "inclusions" | "exclusions") =>
    (current.fieldSources?.[field] === "Manual" || current.fieldSources?.[field] === "Excel") &&
    current[field].length > 0;
  const first = days[0], last = days.at(-1);
  const sameCosting = current.costingQuoteId === quote.id &&
    current.brochureVersionId === brochureVersion?.id;
  const versionCoverage = brochureVersion ? brochurePricingCoverage(brochureVersion) : undefined;

  return {
    ...current,
    title: current.fieldSources?.title === "Manual" && current.title ? current.title : programme?.name || quote.tour_title || draft.program_name || "",
    code: current.fieldSources?.code === "Manual" && current.code ? current.code : programme?.code || trim(draft.program_code) || quote.display_number || quote.quote_number,
    programmeId: programme?.id || "",
    programmeName: programme?.name || trim(draft.program_name) || quote.tour_title,
    programmeCode: programme?.code || trim(draft.program_code) || trim(quote.brochure_source?.programme_code),
    costingQuoteId: quote.id,
    costingVersion: quote.version,
    brochureId: brochureVersion?.brochure_id,
    brochureVersionId: brochureVersion?.id,
    pricingValidity: brochureVersion ? { from: brochureVersion.validity_from, till: brochureVersion.validity_till } : undefined,
    pricingCoverage: versionCoverage ? { readiness: versionCoverage.readiness, warnings: [...brochureVersion!.validation_errors, ...(brochureVersion!.coverage_warnings || [])] } : undefined,
    routingFingerprint: programme ? programmeRoutingFingerprint(programme) : undefined,
    nights: Number.isInteger(quote.total_nights) ? quote.total_nights : draft.nights,
    daysCount: days.length,
    startCity: cityName(draft.tour_start_city || draft.departure_city) || first?.cities[0] || "",
    endCity: cityName(draft.tour_end_city) || last?.cities.at(-1) || "",
    route: days.map((day) => day.route).filter(Boolean).join(" | "),
    days,
    overview: current.overview,
    banner: current.banner,
    inclusions: manualList("inclusions") ? current.inclusions : sourceInclusions,
    exclusions: manualList("exclusions") ? current.exclusions : sourceExclusions,
    // Marketing content is never guessed from costing prices or client data.
    highlights: current.highlights,
    facts: current.facts,
    notes: current.notes,
    portalSnapshot: sameCosting ? current.portalSnapshot : undefined,
    portalPublication: sameCosting ? current.portalPublication : undefined,
    status: "Draft",
    fieldSources: {
      ...current.fieldSources,
      title: current.fieldSources?.title === "Manual" && current.title ? "Manual" : "Completed Costing",
      code: current.fieldSources?.code === "Manual" && current.code ? "Manual" : "Completed Costing",
      nights: "Completed Costing",
      daysCount: "Completed Costing",
      startCity: "Completed Costing",
      endCity: "Completed Costing",
      route: "Completed Costing",
      days: keepManualDays ? current.fieldSources?.days : "Completed Costing",
      inclusions: manualList("inclusions") ? current.fieldSources?.inclusions : "Completed Costing",
      exclusions: manualList("exclusions") ? current.fieldSources?.exclusions : "Completed Costing",
      ...(current.overview ? { overview: current.fieldSources?.overview || "Manual" as const } : {}),
    },
  };
}
