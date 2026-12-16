import type { ItineraryDay } from "@/lib/itineraries-store";
import type { PdfQuoteFragment } from "@/lib/itinerary-costing-pdf";

/** CRM long-form Final Quotation Review: the Land Services table can sit on a
 * later page while the Meals table spans two pages. Its DAY, ROUTE, CITY,
 * TOUR/SERVICE columns are a better source of canonical routing than meals.
 * No price, approval or Programme identity is inferred here. */
export function recoverLongFormLandDays(
  fragments: readonly PdfQuoteFragment[],
  expectedDays: number,
): ItineraryDay[] | null {
  if (!Number.isInteger(expectedDays) || expectedDays < 1 || expectedDays > 45) return null;
  const clean = (value: string) => value.replace(/\s+/g, " ").trim();
  const pages = [...new Set(fragments.map((f) => f.page))];
  for (const page of pages) {
    const pieces = fragments.filter((f) => f.page === page && clean(f.text))
      .sort((a, b) => a.y - b.y || a.x - b.x);
    const lines: Array<{ y: number; text: string }> = [];
    for (const piece of pieces) {
      const previous = lines.at(-1);
      if (previous && Math.abs(previous.y - piece.y) < 2.8) previous.text += " " + piece.text;
      else lines.push({ y: piece.y, text: piece.text });
    }
    const heading = lines.find((line) => /Day-wise\s+Land\s+Services\s+Pricing\s+Review/i.test(line.text));
    if (!heading) continue;
    const nextSection = lines.find((line) => line.y > heading.y &&
      /Miscellaneous\s*\(Selected\s+Items\)/i.test(line.text));
    if (!nextSection || nextSection.y <= heading.y + 35) continue;
    const region = pieces.filter((f) => f.y > heading.y + 15 && f.y < nextSection.y - 8);
    const labelTokens = region.filter((f) => f.x >= 24 && f.x < 59 && /^\d{1,2}$/.test(clean(f.text)))
      .map((f) => ({ number: Number(clean(f.text)), y: f.y }))
      .filter(({ number }) => number >= 1 && number <= expectedDays);
    const positions = new Map<number, number>();
    for (const label of labelTokens) {
      if (positions.has(label.number)) return null; // refuse ambiguous numbered tables
      positions.set(label.number, label.y);
    }
    if (positions.size !== expectedDays) continue;
    const anchors = Array.from({ length: expectedDays }, (_, index) => ({
      number: index + 1,
      y: positions.get(index + 1),
    }));
    if (anchors.some((anchor) => anchor.y === undefined) ||
      anchors.some((anchor, index) => index > 0 && anchor.y! <= anchors[index - 1].y!)) continue;
    const recovered: ItineraryDay[] = [];
    for (const [index, anchor] of anchors.entries()) {
      const top = index ? (anchors[index - 1].y! + anchor.y!) / 2 : anchor.y! - 25;
      const bottom = index + 1 < anchors.length
        ? (anchor.y! + anchors[index + 1].y!) / 2
        : anchor.y! + 14;
      // Read ROUTE column only, never adjacent pricing, CITY or TOUR columns.
      const routeParts = region.filter((f) => f.y >= top && f.y < bottom && f.x >= 95 && f.x < 215)
        .sort((a, b) => a.y - b.y || a.x - b.x);
      const routeLines: Array<{ y: number; fragments: typeof routeParts }> = [];
      for (const fragment of routeParts) {
        const row = routeLines.at(-1);
        if (row && Math.abs(row.y - fragment.y) < 3) row.fragments.push(fragment);
        else routeLines.push({ y: fragment.y, fragments: [fragment] });
      }
      const route = clean(routeLines.map((row) => row.fragments
        .sort((a, b) => a.x - b.x).map((f) => f.text).join(" ")).join(" "))
        .replace(/\s*(?:→|➔|➜|⇒|->)\s*/g, " → ");
      const cities = route.split(" → ").map(clean).filter(Boolean);
      if (cities.length < 2 || cities.some((city) => !/^[\p{L}\p{M}][\p{L}\p{M} .'-]*$/u.test(city))) {
        recovered.length = 0;
        break;
      }
      const serviceFragments = region.filter((f) => f.y >= top && f.y < bottom && f.x >= 270 && f.x < 439);
      const cityFragments = region.filter((f) => f.y >= top && f.y < bottom && f.x >= 216 && f.x < 269);
      const services: Array<{ city: string; title: string }> = [];
      const serviceRows: Array<{ y: number; fragments: typeof serviceFragments }> = [];
      for (const fragment of serviceFragments.sort((a, b) => a.y - b.y || a.x - b.x)) {
        const last = serviceRows.at(-1);
        if (last && Math.abs(last.y - fragment.y) < 2.6) last.fragments.push(fragment);
        else serviceRows.push({ y: fragment.y, fragments: [fragment] });
      }
      for (const row of serviceRows) {
        const title = clean(row.fragments.sort((a, b) => a.x - b.x).map((f) => f.text).join(" "));
        if (!title || /[₹]/.test(title) || /^(?:Base\s*\/\s*Total|Markup|GST|Final\s+Total)$/i.test(title)) continue;
        const city = clean(cityFragments.filter((f) => Math.abs(f.y - row.y) < 3)
          .sort((a, b) => a.x - b.x).map((f) => f.text).join(" "));
        services.push({ city, title });
      }
      const titles = [...new Set(services.map((s) => `${s.city ? s.city + " — " : ""}${s.title}`))];
      recovered.push({
        day: anchor.number,
        title: titles.join(" + ") || `Day ${anchor.number} — ${route}`,
        route,
        cities,
        overnightCity: anchor.number < expectedDays ? cities.at(-1)! : "",
        travelMode: "",
        tourTitles: titles,
        tourSelections: services,
        meals: "",
        description: "",
        sightseeing: titles.join(" · "),
        activities: "",
        hotelNotes: "",
      });
    }
    if (recovered.length === expectedDays) return recovered;
  }
  return null;
}
