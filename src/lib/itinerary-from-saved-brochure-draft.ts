import type { QuoteDraft } from "@/lib/wizard/types";
import type { ItineraryDay, ItineraryRecord } from "@/lib/itineraries-store";

type City = { id: string; name: string };

/** Draft content is editable working data, never an approved pricing identity. */
export function itineraryFromSavedBrochureDraft(
  current: ItineraryRecord,
  draft: QuoteDraft,
  draftId: string,
  cities: readonly City[],
): ItineraryRecord {
  if (draft.query_type !== "Brochure") throw new Error("Select a saved Brochure draft, not a B2B/B2C quotation.");
  const rows = (draft.routing || []).filter((day) => day.day > 0 && !day.is_day_zero).sort((a, b) => a.day - b.day);
  if (!rows.length) throw new Error("Saved Brochure has no day-wise routing yet. Complete the routing in Draft Brochures first.");
  const name = (value: string | undefined | null) => {
    const v = (value || "").trim();
    return cities.find((city) => city.id === v || city.name.toLocaleLowerCase() === v.toLocaleLowerCase())?.name || v;
  };
  const uniq = (values: string[]) => [...new Set(values.map((value) => value.trim()).filter(Boolean))];
  let previousCity = name(draft.tour_start_city || draft.departure_city);
  const days: ItineraryDay[] = rows.map((day) => {
    const from = name(day.from_city) || previousCity;
    const destinations = uniq((day.to_city_ids?.length ? day.to_city_ids : [day.to_city_id || day.to_city || day.city_id]).map(name));
    const stops = uniq([from, ...destinations]);
    const overnight = day.overnight ? name(day.city_id || destinations.at(-1)) : "";
    previousCity = overnight || destinations.at(-1) || from;
    const tourSelections: NonNullable<ItineraryDay["tourSelections"]> = [];
    const add = (city: string, title: string) => {
      const resolvedCity = name(city), cleanedTitle = title.trim();
      if (resolvedCity && cleanedTitle && !tourSelections.some((item) => item.city === resolvedCity && item.title === cleanedTitle))
        tourSelections.push({ city: resolvedCity, title: cleanedTitle });
    };
    for (const [city, titles] of Object.entries(day.tours_selected_by_city || {}))
      for (const title of titles) add(city, title);
    for (const [city, title] of Object.entries(day.tour_titles_by_city || {})) add(city, title);
    if (day.tour_title && !tourSelections.some((item) => item.title === day.tour_title))
      add(day.to_city_id || day.city_id || destinations.at(-1) || "", day.tour_title);
    const titles = uniq([...(day.tour_title ? [day.tour_title] : []), ...tourSelections.map((item) => item.title)]);
    const option = draft.hotel_options?.find((item) => item.key === draft.recommended_option);
    const savedStay = option?.selections.filter((item) => item.routing_day === day.day).at(-1);
    const hotelNotes = savedStay?.no_hotel ? "No hotel required (saved draft)" : savedStay?.hotel_id ? `Saved accommodation: ${option?.label || option?.key || "Option"} (${option?.category || "category not specified"}). Verify exact hotel in costing.` : "";
    return {
      day: day.day,
      title: titles.join(" · ") || day.day_name || day.program || `Day ${day.day}`,
      route: stops.join(" → "),
      cities: stops,
      overnightCity: overnight,
      travelMode: day.travel_by,
      tourTitles: titles,
      tourSelections,
      meals: savedStay?.meal_plan || "",
      description: (day.program || "").trim(),
      sightseeing: tourSelections.map((selection) => `${selection.city} — ${selection.title}`).join(" · "),
      activities: "",
      hotelNotes,
    };
  });
  const first = days[0], last = days.at(-1);
  const selectedOption = draft.hotel_options?.find((item) => item.key === draft.recommended_option);
  const retainManual = (key: "inclusions" | "exclusions") => current[key].length > 0 &&
    (current.fieldSources?.[key] === "Manual" || current.fieldSources?.[key] === "Excel");
  const inclusions = retainManual("inclusions") ? current.inclusions : uniq([...(draft.inclusions || []), ...(selectedOption?.inclusions || [])]);
  const exclusions = retainManual("exclusions") ? current.exclusions : uniq([...(draft.exclusions || []), ...(selectedOption?.exclusions || [])]);
  return {
    ...current,
    title: current.fieldSources?.title === "Manual" && current.title ? current.title : draft.program_name || "Saved Brochure",
    code: current.fieldSources?.code === "Manual" && current.code ? current.code : draft.program_code || "",
    programmeId: "", // A saved draft alone cannot authenticate a canonical routing identity.
    programmeName: draft.program_name || "",
    programmeCode: draft.program_code || "",
    costingQuoteId: undefined,
    costingVersion: undefined,
    brochureId: undefined,
    brochureVersionId: undefined,
    pricingValidity: undefined,
    pricingCoverage: undefined,
    routingFingerprint: undefined,
    portalSnapshot: undefined,
    portalPublication: undefined,
    routingSnapshot: undefined,
    sourceQuotationId: undefined,
    nights: Number.isInteger(draft.nights) && draft.nights >= 0 ? draft.nights : Math.max(0, days.length - 1),
    daysCount: days.length,
    startCity: name(draft.tour_start_city || draft.departure_city) || first?.cities[0] || "",
    endCity: name(draft.tour_end_city) || last?.cities.at(-1) || "",
    route: days.map((day) => day.route).filter(Boolean).join(" | "),
    days,
    overview: current.overview,
    banner: current.banner,
    highlights: current.highlights,
    inclusions,
    exclusions,
    facts: current.facts,
    notes: current.notes,
    importIdentity: `saved-brochure-draft:${draftId}`,
    importedAt: new Date().toISOString(),
    status: "Draft",
    fieldSources: {
      ...current.fieldSources,
      title: current.fieldSources?.title === "Manual" && current.title ? "Manual" : "Brochure Costing",
      code: current.fieldSources?.code === "Manual" && current.code ? "Manual" : "Brochure Costing",
      nights: "Brochure Costing",
      daysCount: "Brochure Costing",
      startCity: "Brochure Costing",
      endCity: "Brochure Costing",
      route: "Brochure Costing",
      days: "Brochure Costing",
      inclusions: retainManual("inclusions") ? current.fieldSources?.inclusions : "Brochure Costing",
      exclusions: retainManual("exclusions") ? current.fieldSources?.exclusions : "Brochure Costing",
    },
  };
}
