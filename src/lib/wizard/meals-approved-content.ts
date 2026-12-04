/**
 * LOCAL PROTOTYPE v23 — Approved meal inclusion/optional/exclusion copy.
 * Pure projection: no state writes, API calls, or quotation publication.
 *
 * Approved wording source:
 * BOS – Price Sheet Pre Defined Text Content (1)(1).docx
 * Sections 2.3, 3.2, and 4.1–4.6.
 */
import type { DB } from "@/lib/mock-store";
import type { MealCostingRow } from "@/lib/wizard/calc";
import type { HotelOption, QuoteDraft } from "@/lib/wizard/types";
import { accommodationNightsForOption, hotelSelectionForDay } from "@/lib/wizard/types";

export interface MealsApprovedCopy {
  optionHeading: string;
  inclusions: string[];
  optionalText: string[];
  exclusions: string[];
  includedDetails: string[];
  optionalDetails: string[];
  excludedSelections: string[];
  priceReviewWarnings: string[];
  counts: {
    breakfasts: number;
    includedLunch: number;
    includedDinner: number;
    optionalLunch: number;
    optionalDinner: number;
  };
  supplementPrice: {
    finalTotal: number;
    perPerson: number;
  };
}

type PriceSummary = {
  optionalLunchFinal: number;
  optionalDinnerFinal: number;
  optionalLunchPP: number;
  optionalDinnerPP: number;
};

function rowLabel(day: number, city: string, meal: string, venue: string): string {
  return `Day ${day} · ${city} — ${meal} at ${venue}`;
}

function isSelectedHotelStay(option: HotelOption, day: QuoteDraft["routing"][number]) {
  const stay = hotelSelectionForDay(option, day, true);
  return stay && stay.hotel_id && !stay.no_hotel
    && stay.accommodation_status !== "own_arrangement"
    && stay.accommodation_status !== "no_hotel_required"
    ? stay : undefined;
}

export function buildMealsApprovedContent(
  draft: QuoteDraft,
  option: HotelOption,
  db: Pick<DB, "cities" | "destination_cities" | "hotels">,
  mealRows: MealCostingRow[],
  prices: PriceSummary,
): MealsApprovedCopy {
  const hotelMeals = new Map<string, { day: number; city: string; meal: "Lunch" | "Dinner"; hotel: string }>();
  let breakfasts = 0;

  const cityName = (id: string | undefined) => {
    if (!id) return "";
    return db.cities.find((city) => city.id === id)?.name
      || db.destination_cities.find((city) => city.id === id)?.name
      || "";
  };

  // The Hotel selection is authoritative for breakfasts and MAP/AP meals.
  // These are covered even if there is no separately-selected meal venue.
  for (const day of accommodationNightsForOption(draft.routing, option)) {
    const stay = isSelectedHotelStay(option, day);
    if (!stay) continue;
    const plan = String(stay.meal_plan || "").toUpperCase().trim();
    if (!["EP", "CP", "MAP", "AP"].includes(plan)) continue;
    if (plan !== "EP") breakfasts++;
    const cityId = stay.city_id || day.city_id || day.to_city_id || "";
    const city = cityName(cityId) || day.to_city || "Destination pending";
    const hotel = db.hotels.find((item) => item.id === stay.hotel_id)?.name || "selected hotel";

    for (const meal of (["Lunch", "Dinner"] as const)) {
      const covered = meal === "Lunch" ? plan === "AP" : plan === "MAP" || plan === "AP";
      if (!covered) continue;
      const key = `${day.day}|${cityId || city.toLowerCase()}|${meal}`;
      hotelMeals.set(key, { day: day.day, city, meal, hotel });
    }
  }

  const includedDetails: string[] = [];
  let includedLunch = 0;
  let includedDinner = 0;
  let hasIncludedHotelMeals = breakfasts > 0;
  const includedKeys = new Set<string>();

  for (const [key, item] of hotelMeals) {
    includedKeys.add(key);
    if (item.meal === "Lunch") includedLunch++;
    else includedDinner++;
    hasIncludedHotelMeals = true;
    includedDetails.push(rowLabel(item.day, item.city, item.meal, `${item.hotel} (included in hotel plan)`));
  }

  for (const row of mealRows) {
    if (row.status !== "included") continue; // do not count optionals or hotel-plan placeholders twice
    const meal = row.meal_type === "Lunch" ? "Lunch" : "Dinner";
    const key = `${row.day}|${row.city_id || row.city.toLowerCase()}|${meal}`;
    if (includedKeys.has(key)) continue;
    includedKeys.add(key);
    if (meal === "Lunch") includedLunch++;
    else includedDinner++;
    if (row.source === "hotel") hasIncludedHotelMeals = true;
    const venue = row.source === "hotel" ? `hotel ${row.label || "selected venue"}` :
      row.source === "restaurant" ? `local restaurant ${row.label || "selected venue"}` :
      row.label || "selected venue";
    includedDetails.push(rowLabel(row.day, row.city, meal, venue));
  }

  const optionalDetails: string[] = [];
  let optionalLunch = 0;
  let optionalDinner = 0;
  let hotelLunch = 0;
  let restaurantLunch = 0;
  let hotelDinner = 0;
  let restaurantDinner = 0;
  for (const row of mealRows) {
    if (row.status !== "optional") continue;
    const meal = row.meal_type === "Lunch" ? "Lunch" : "Dinner";
    if (meal === "Lunch") {
      optionalLunch++;
      if (row.source === "hotel") hotelLunch++;
      if (row.source === "restaurant") restaurantLunch++;
    } else {
      optionalDinner++;
      if (row.source === "hotel") hotelDinner++;
      if (row.source === "restaurant") restaurantDinner++;
    }
    optionalDetails.push(rowLabel(
      row.day, row.city, meal,
      `${row.source === "hotel" ? "hotel" : row.source === "restaurant" ? "local restaurant" : "selected venue"} ${row.label || ""}`.trim(),
    ));
  }

  // Only use an approved supplement sentence where its service basis matches.
  // The source document has no optional restaurant-dinner sentence.
  const optionalText: string[] = [];
  if (hotelLunch + restaurantLunch > 0 && hotelDinner > 0) {
    optionalText.push(`Meal Supplement (${hotelLunch} Lunches at hotels, ${restaurantLunch} Lunches at local restaurants & ${hotelDinner} Dinners at hotels).`);
  } else if (hotelLunch + restaurantLunch > 0) {
    optionalText.push(`Half Board Supplement (${hotelLunch} Lunches at hotels & ${restaurantLunch} Lunches at local restaurants).`);
  } else if (hotelDinner > 0) {
    optionalText.push(`Half Board Supplement (${hotelDinner} Dinners at hotels).`);
  }

  const priceReviewWarnings: string[] = [];
  if (restaurantDinner > 0) {
    priceReviewWarnings.push(`${restaurantDinner} optional restaurant dinner(s) need approved supplement wording; the document specifies hotel dinners only.`);
  }
  if ((optionalLunch + optionalDinner > 0) &&
      prices.optionalLunchFinal + prices.optionalDinnerFinal <= 0) {
    priceReviewWarnings.push("Optional meal(s) are selected but the calculated selling total is ₹0; verify pricing before issuing the quotation.");
  }

  const excludedSelections: string[] = [];
  const mealPicks = draft.meal_selections_by_option?.[option.key]
    ?? (option.key === "A" ? draft.meal_selections ?? {} : {});
  for (const [key, value] of Object.entries(mealPicks)) {
    const day = Number(key.split(":")[0]);
    const city = cityName(key.split(":")[1]) || "selected city";
    (["lunch", "dinner"] as const).forEach((meal) => {
      const choice = value[meal];
      const hotelPlanKey = `${day}|${key.split(":")[1]}|${meal === "lunch" ? "Lunch" : "Dinner"}`;
      if (choice?.source && choice.source !== "none" && choice.inclusion_status === "removed"
          && !hotelMeals.has(hotelPlanKey)) {
        excludedSelections.push(`Day ${day} · ${city} — ${meal === "lunch" ? "Lunch" : "Dinner"} explicitly removed from the package.`);
      }
    });
  }

  const inclusions: string[] = [];
  if (breakfasts + includedLunch + includedDinner > 0) {
    inclusions.push(`Total Meals Included: ${breakfasts} Breakfasts, ${includedLunch} Lunches & ${includedDinner} Dinners.`);
    if (hasIncludedHotelMeals)
      inclusions.push("All included meals at the hotels shall be served on a fixed-menu or buffet basis.");
  }

  return {
    optionHeading: `Option ${option.key} – ${option.category || option.label || "Accommodation Category Pending"}`,
    inclusions,
    optionalText,
    exclusions: [
      "Accommodation, meals and transportation services other than those specifically mentioned under Inclusions.",
    ],
    includedDetails,
    optionalDetails,
    excludedSelections,
    priceReviewWarnings,
    counts: { breakfasts, includedLunch, includedDinner, optionalLunch, optionalDinner },
    supplementPrice: {
      finalTotal: prices.optionalLunchFinal + prices.optionalDinnerFinal,
      perPerson: prices.optionalLunchPP + prices.optionalDinnerPP,
    },
  };
}
