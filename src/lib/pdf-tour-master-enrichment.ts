import type { ItineraryDay } from "@/lib/itineraries-store";
import type { DestinationCity, DestinationTour } from "@/lib/mock-store";

const normal = (value: string) => value.toLocaleLowerCase().replace(/[–—]/g, "-").replace(/\s+/g, " ").trim();

export type TourEnrichmentResult = {
  days: ItineraryDay[];
  matched: number;
  unavailable: Array<{ day: number; city: string; title: string }>;
};

/**
 * Only exact, city-scoped active Destination & Tours Master matches may fill
 * narrative descriptions. "HDCT"/"FDCT" are not sufficient to infer any
 * sightseeing; never substitute another city's master or hallucinate a tour.
 */
export function enrichPdfItineraryFromTourMaster(
  days: readonly ItineraryDay[],
  cities: readonly DestinationCity[],
  tours: readonly DestinationTour[],
): TourEnrichmentResult {
  let matched = 0;
  const unavailable: TourEnrichmentResult["unavailable"] = [];
  const enriched = days.map((day) => {
    const selections = day.tourSelections || [];
    const tourSelections = selections.map((selection) => {
      const cityMatches = cities.filter((city) =>
        !city.retired_at && normal(city.name) === normal(selection.city));
      const candidates = tours.filter((tour) =>
        !tour.archived_at && cityMatches.some((city) => city.id === tour.city_id) &&
        normal(tour.title) === normal(selection.title) && Boolean(tour.description?.trim()));
      if (cityMatches.length === 1 && candidates.length === 1) {
        matched++;
        return { ...selection, description: candidates[0].description!.trim(), source: "Destination Tour Master" as const };
      }
      unavailable.push({ day: day.day, city: selection.city, title: selection.title });
      return selection;
    });
    const narratives = tourSelections.filter((selection) => selection.description?.trim())
      .map((selection) => (selection.city ? selection.city + " — " : "") + selection.title + "\n" + selection.description!.trim());
    return {
      ...day,
      tourSelections,
      description: day.description?.trim() || narratives.join("\n\n"),
      sightseeing: tourSelections.length ? tourSelections.map((entry) => (entry.city ? entry.city + " — " : "") + entry.title).join(" · ") : day.sightseeing,
    };
  });
  return { days: enriched, matched, unavailable };
}
