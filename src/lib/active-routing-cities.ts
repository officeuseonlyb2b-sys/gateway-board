import type { City, DestinationCity } from "@/lib/mock-store";

/**
 * Routing pickers must offer only cities in the CURRENT Destination Master.
 *
 * Keep matching legacy City IDs: routing drafts, tour lookups and saved
 * programmes still reference those IDs. Never erase historical master data
 * just to clean up a dropdown.
 */
export function activeDestinationRoutingCities(
  cities: readonly City[],
  destinations: readonly DestinationCity[],
): City[] {
  const normalize = (name: string) => name.trim().toLocaleLowerCase();
  // Match the sidebar's active Destinations & Tours master: retired cities
  // stay in the shared store for historical references but are not selectable.
  const activeNames = new Set(
    destinations.filter((city) => !city.retired_at).map((city) => normalize(city.name)).filter(Boolean),
  );
  const seen = new Set<string>();
  return cities.filter((city) => {
    const name = normalize(city.name);
    if (!activeNames.has(name) || seen.has(name)) return false;
    seen.add(name);
    return true;
  });
}
