import type { DestinationTour } from "@/lib/mock-store";

export function normalizeTourCode(value: string): string {
  return value.trim().toUpperCase();
}

export function legacyTourCodeForId(id: string): string {
  return `LEGACY-${id.replace(/[^A-Za-z0-9_-]/g, "_").toUpperCase()}`.slice(0, 64);
}

export function tourCodeOf(tour: Pick<DestinationTour, "id" | "tour_code">): string {
  return tour.tour_code || legacyTourCodeForId(tour.id);
}

export function tourMasterLabel(tour: Pick<DestinationTour, "id" | "tour_code" | "title">): string {
  return `${tourCodeOf(tour)} — ${tour.title}`;
}

export type TourCodeAliasLookup = Readonly<{ old_tour_code: string; tour_id: string }>;

export function findTourByCode(tours: readonly DestinationTour[], code: string | undefined, aliases: readonly TourCodeAliasLookup[] = []): DestinationTour | undefined {
  const normalized = code ? normalizeTourCode(code) : "";
  if (!normalized) return undefined;
  const current = tours.find((tour) => tourCodeOf(tour) === normalized);
  if (current) return current;
  const alias = aliases.find((item) => normalizeTourCode(item.old_tour_code) === normalized);
  return alias ? tours.find((tour) => tour.id === alias.tour_id) : undefined;
}
