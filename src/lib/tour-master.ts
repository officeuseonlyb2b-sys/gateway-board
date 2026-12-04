import type { DestinationTour } from "@/lib/mock-store";

/** Canonical format shared by CRM, MP Portal, and Itinerary Builder integrations. */
export function normalizeTourCode(value: string): string {
  return value.trim().toUpperCase();
}

/** Stable fallback used only while a browser cache awaits the database backfill. */
export function legacyTourCodeForId(id: string): string {
  return `LEGACY-${id.replace(/[^A-Za-z0-9_-]/g, "_").toUpperCase()}`.slice(0, 64);
}

export function tourCodeOf(tour: Pick<DestinationTour, "id" | "tour_code">): string {
  return tour.tour_code || legacyTourCodeForId(tour.id);
}

export function tourMasterLabel(tour: Pick<DestinationTour, "id" | "tour_code" | "title">): string {
  return `${tourCodeOf(tour)} — ${tour.title}`;
}

/** Result shape of `destination_tour_code_lookup` for consumers with historical codes. */
export type TourCodeAliasLookup = Readonly<{ old_tour_code: string; tour_id: string }>;

export function findTourByCode(
  tours: readonly DestinationTour[],
  code: string | undefined,
  aliases: readonly TourCodeAliasLookup[] = [],
): DestinationTour | undefined {
  const normalized = code ? normalizeTourCode(code) : "";
  if (!normalized) return undefined;
  const current = tours.find((tour) => tourCodeOf(tour) === normalized);
  if (current) return current;
  const alias = aliases.find((item) => normalizeTourCode(item.old_tour_code) === normalized);
  return alias ? tours.find((tour) => tour.id === alias.tour_id) : undefined;
}

export function matchesTourSearch(tour: Pick<DestinationTour, "id" | "tour_code" | "title">, query: string): boolean {
  const normalized = query.trim().toLowerCase();
  return !normalized || tourCodeOf(tour).toLowerCase().includes(normalized) || tour.title.toLowerCase().includes(normalized);
}

/** Minimal portable record for code-based consumers; never use title as a join key. */
export type TourMasterLookup = Readonly<{
  id: string;
  tour_code: string;
  title: string;
  city_id: string;
  description?: string;
}>;

export function asTourMasterLookup(tour: DestinationTour): TourMasterLookup {
  return { id: tour.id, tour_code: tourCodeOf(tour), title: tour.title, city_id: tour.city_id, description: tour.description };
}
