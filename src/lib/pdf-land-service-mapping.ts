import type { PdfQuoteFragment } from "@/lib/itinerary-costing-pdf";

export type PdfCityService = { city: string; title: string };
export type PdfLandDay = { day: number; route: string; services: PdfCityService[] };

const squash = (input: string): string => input.replace(/\s+/g, " ").trim();
const titleCaseCityFixes = [
  [/\bomkareshw\s*→\s*ar\b/gi, "Omkareshwar →"],
  [/\bomkareshw\s+ar\b/gi, "Omkareshwar"],
  [/\bomkar\s+eshwa\s+r\b/gi, "Omkareshwar"],
  [/\bmahes\s+hwar\b/gi, "Maheshwar"],
];
const normalize = (value: string): string => titleCaseCityFixes
  .reduce((result, [pattern, replacement]) => result.replace(pattern as RegExp, replacement as string), squash(value));

/**
 * Read the LAND section of CRM's landscape Quotation Review PDF, not the meals
 * section (which may have a different or incorrect multi-stop ordering).
 *
 * The visual routing column wraps each day's path into rows ~11pt apart.
 * Adjacent days are separated by > 13pt in the supported PDF template. Multiple tours per day appear in
 * separate service rows and must NOT be attached to neighbouring dates.
 *
 * Fail closed for layouts that cannot be distinguished, rather than fabricate
 * descriptions or relabel a day.
 */
export function readLandServiceDays(fragments: readonly PdfQuoteFragment[], expectedDays: number): PdfLandDay[] {
  const page = fragments.filter((item) => item.page === 1 && item.y >= 318 && item.y < 485);
  const dateTokens = page.filter((f) => f.x >= 32 && f.x < 100 && /^\d{4}-\d{2}-\d{2}$/.test(squash(f.text)))
    .sort((a, b) => a.y - b.y);
  if (dateTokens.length !== expectedDays || expectedDays < 1) return [];

  const routeTokens = page.filter((f) => f.x >= 99 && f.x < 150 && squash(f.text)).sort((a, b) => a.y - b.y || a.x - b.x);
  if (!routeTokens.length) return [];
  const routeGroups: PdfQuoteFragment[][] = [];
  for (const token of routeTokens) {
    const group = routeGroups.at(-1);
    if (!group || token.y - group.at(-1)!.y > 13.2) routeGroups.push([token]);
    else group.push(token);
  }
  if (routeGroups.length !== expectedDays) return [];

  const services = page.filter((f) => f.x >= 180 && f.x < 232 && squash(f.text));
  const cityTokens = page.filter((f) => f.x >= 150 && f.x < 180 && squash(f.text));
  return routeGroups.map((group, index) => {
    const start = group[0].y;
    const end = routeGroups[index + 1]?.[0].y ?? 485;
    // The visual city/service subrow may extend slightly above/below a route row.
    // Limit each service to this day's land table, never the next day.
    const rowTokens = services.filter((f) => f.y >= start - 3 && f.y < end - 3).sort((a,b) => a.y-b.y || a.x-b.x);
    const serviceLines: Array<{ y: number; words: string[] }> = [];
    for (const token of rowTokens) {
      const line = serviceLines.at(-1);
      if (line && Math.abs(line.y - token.y) < 2.5) line.words.push(token.text);
      else serviceLines.push({y:token.y, words:[token.text]});
    }
    const parsedServices = serviceLines
      .map((line) => {
        const title = normalize(line.words.join(" "));
        const candidates = cityTokens.filter((f) =>
          Math.abs(f.y - line.y) <= 15 && f.y >= start - 3 && f.y < end - 3)
          .sort((a,b)=>a.y-b.y || a.x-b.x);
        // Group vertically wrapped letters into city entries, then choose
        // only the nearest city entry (Day 4 may have Indore and Mandu).
        const cityEntries: PdfQuoteFragment[][] = [];
        for (const token of candidates) {
          const last = cityEntries.at(-1);
          if (last && token.y - last.at(-1)!.y < 13) last.push(token);
          else cityEntries.push([token]);
        }
        const closest = cityEntries
          .map((entry) => ({
            entry, distance: Math.min(...entry.map((part)=>Math.abs(part.y-line.y))),
          }))
          .sort((a,b)=>a.distance-b.distance)[0]?.entry || [];
        const cities = closest.map((f)=>f.text);
        return {city:normalize(cities.join(" ")),title};
      })
      .filter((s) => s.title && !/^(?:base|markup|gst|final total)$/i.test(s.title))
      // Some PDF table rows are not chronological (e.g. Indore Night
      // Sarafa appears above Mandu AM HDCT). Respect explicit time markers.
      .sort((left,right) => {
        const order = (title: string) => /\b(?:EAM|AM|morning)\b/i.test(title) ? 0
          : /\b(?:night|late night)\b/i.test(title) ? 3
          : /\b(?:PM|evening)\b/i.test(title) ? 2 : 1;
        return order(left.title)-order(right.title);
      });
    return {
      day: index+1,
      route: normalize(group.sort((a,b)=>a.y-b.y || a.x-b.x).map((f)=>f.text).join(" ")).replace(/\s*→\s*/g," → "),
      services: parsedServices,
    };
  });
}
