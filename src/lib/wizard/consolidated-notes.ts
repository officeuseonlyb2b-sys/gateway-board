/**
 * v25 LOCAL-ONLY Consolidated Notes: read-only projection of saved Costing selections.
 * Approved text: BOS Price Sheet Pre Defined Text Content, Sections 02–04.
 * Do not persist this projection or claim it has been approved for final PDF output.
 */
import type { DB } from "@/lib/mock-store";
import type { HotelOption, QuoteDraft } from "@/lib/wizard/types";
import { calculateMealCostingRows, mealCostingTotal } from "@/lib/wizard/calc";
import { buildAccommodationApprovedContent } from "@/lib/wizard/accommodation-approved-content";
import { buildMealsApprovedContent } from "@/lib/wizard/meals-approved-content";
import { buildLandApprovedContent } from "@/lib/wizard/land-approved-content";
import { hotelSelectionForDay } from "@/lib/wizard/types";

export interface NotesGroup {
  label: string;
  bullets: string[];
}
export interface ConsolidatedNotes {
  included: NotesGroup[];
  excluded: NotesGroup[];
  optional: NotesGroup[];
  review: string[];
}

const normalize = (value: string) => value.trim().replace(/\s+/g, " ").toLowerCase();

function uniquePlaces(values: string[]): string[] {
  const seen = new Set<string>();
  return values.filter((value) => {
    const key = normalize(value);
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function joinPlaces(places: string[]): string {
  if (places.length < 2) return places[0] ?? "";
  if (places.length === 2) return `${places[0]} and ${places[1]}`;
  return `${places.slice(0, -1).join(", ")} and ${places[places.length - 1]}`;
}

function makeCollector() {
  const rows = new Map<string, string[]>();
  const seen = new Set<string>();
  return {
    add(label: string, text: string) {
      const line = text.trim();
      if (!line) return;
      const token = normalize(line);
      if (seen.has(token)) return;
      seen.add(token);
      if (!rows.has(label)) rows.set(label, []);
      rows.get(label)!.push(line);
    },
    groups(): NotesGroup[] {
      return [...rows].map(([label, bullets]) => ({ label, bullets }));
    },
  };
}

/**
 * Consolidates the already-tested v22/v23/v24.1 approved text sources.
 * The current selected hotel option is an ALTERNATIVE; it is never merged with
 * other hotel options, which would overstate nights and included meals.
 */
export function buildConsolidatedNotes(
  draft: QuoteDraft,
  db: DB,
  option: HotelOption,
  enabled: { accommodation: boolean; meals: boolean; land: boolean },
): ConsolidatedNotes {
  const included = makeCollector();
  const excluded = makeCollector();
  const optional = makeCollector();
  const review: string[] = [];

  const configuredOptions = (enabled.accommodation || enabled.meals)
    ? draft.hotel_options.filter((item) => item.selections.length > 0)
    : [];
  const options = configuredOptions.length ? configuredOptions : [option];
  const accommodationByOption = new Map(
    options.map((hotelOption) => [
      hotelOption.key,
      buildAccommodationApprovedContent(draft, hotelOption, db),
    ] as const),
  );
  const totalNights = Math.max(
    0,
    ...[...accommodationByOption.values()].map((item) => item.counts.nights),
  );
  if (enabled.accommodation && totalNights > 0) {
    included.add(
      "Accommodation & Meal Plan",
      `Accommodation for a total of ${totalNights} nights at the hotels specified under the respective accommodation options.`,
    );
  }

  for (const hotelOption of options) {
    const optionHeading = `Option ${hotelOption.key} – ${hotelOption.category || hotelOption.label || "Accommodation Category Pending"}`;
    const accommodation = accommodationByOption.get(hotelOption.key);
    const rows = enabled.meals ? calculateMealCostingRows(draft, db, hotelOption.key) : [];

    if (enabled.accommodation && accommodation) {
      if (accommodation.stays.length > 0) {
        included.add("Accommodation & Meal Plan", optionHeading);
        for (const line of accommodation.inclusions) {
          if (/^accommodation for a total of/i.test(line) || /^total meals included:/i.test(line) ||
              /^all included meals at the hotels/i.test(line)) continue;
          included.add("Accommodation & Meal Plan", `Option ${hotelOption.key} – ${line}`);
        }
      }
      for (const line of accommodation.optionals) optional.add("Accommodation & Meal Plan", `Option ${hotelOption.key} – ${line}`);
      for (const line of accommodation.explicitlyExcludedNights) {
        excluded.add("Accommodation & Meal Plan", `Not included: ${line}.`);
      }
      for (const line of accommodation.pendingNights) {
        review.push(`Hotel booking pending: ${line}. Do not claim it as included.`);
      }
      for (const line of accommodation.unsupportedPlans) {
        review.push(`Meal plan requires review: ${line}.`);
      }
    }

    const optionalLunch = mealCostingTotal(draft, rows, "Lunch", "optional");
    const optionalDinner = mealCostingTotal(draft, rows, "Dinner", "optional");
    const meal = buildMealsApprovedContent(draft, hotelOption, db, rows, {
      optionalLunchFinal: optionalLunch.final_total,
      optionalDinnerFinal: optionalDinner.final_total,
      optionalLunchPP: optionalLunch.per_person,
      optionalDinnerPP: optionalDinner.per_person,
    });

    const hotelMealCoverage = (row: (typeof rows)[number]) => {
      const route = draft.routing.find((day) => day.day === row.day);
      if (!route) return false;
      const stay = hotelSelectionForDay(hotelOption, route, true);
      if (!stay?.hotel_id || (stay.city_id || route.city_id) !== row.city_id) return false;
      const plan = String(stay.meal_plan || "").toUpperCase().replace(/\s+/g, " ").trim();
      return row.meal_type === "Lunch"
        ? plan === "AP" || ["MAP-L", "MAP L", "MAP-LUNCH", "MAP LUNCH", "MAP (LUNCH)"].includes(plan)
        : plan === "MAP" || plan === "AP";
    };
    const additionalMeals = rows.filter((row, index) =>
      row.status === "included" && !hotelMealCoverage(row) &&
      rows.findIndex((other) => other.status === "included" && other.day === row.day &&
        other.city_id === row.city_id && other.meal_type === row.meal_type) === index,
    );
    const counts = {
      breakfasts: accommodation?.counts.breakfasts ?? 0,
      lunches: accommodation?.counts.lunches ?? 0,
      dinners: accommodation?.counts.dinners ?? 0,
    };
    additionalMeals.forEach((row) => {
      if (row.meal_type === "Lunch") counts.lunches++;
      else counts.dinners++;
    });

    for (const mealType of ["Lunch", "Dinner"] as const) {
      const mealCities = uniquePlaces(
        additionalMeals.filter((row) => row.meal_type === mealType).map((row) => row.city),
      );
      if (mealCities.length) {
        const plural = mealType === "Lunch" ? "lunches" : "dinners";
        included.add(
          "Accommodation & Meal Plan",
          `Option ${hotelOption.key} – Selected ${plural} in ${joinPlaces(mealCities)} are included as per the meal selections.`,
        );
      }
    }

    if (counts.breakfasts + counts.lunches + counts.dinners > 0) {
      included.add(
        "Accommodation & Meal Plan",
        `Option ${hotelOption.key} – Total Meals Included: ${counts.breakfasts} Breakfasts, ${counts.lunches} Lunches & ${counts.dinners} Dinners.`,
      );
    }
    const hotelMealsIncluded = (accommodation?.counts.breakfasts ?? 0) +
      (accommodation?.counts.lunches ?? 0) + (accommodation?.counts.dinners ?? 0) > 0 ||
      additionalMeals.some((row) => row.source === "hotel");
    if (hotelMealsIncluded) {
      included.add(
        "Accommodation & Meal Plan",
        "All included meals at the hotels shall be served on a fixed-menu or buffet basis.",
      );
    }

    for (const line of meal.optionalText) optional.add("Accommodation & Meal Plan", `Option ${hotelOption.key} – ${line}`);
    for (const line of meal.optionalDetails) optional.add("Accommodation & Meal Plan", `Option ${hotelOption.key} – ${line}`);
    for (const line of meal.excludedSelections) excluded.add("Accommodation & Meal Plan", line);
    const optionalCount = meal.counts.optionalLunch + meal.counts.optionalDinner;
    if (optionalCount > 0 && meal.supplementPrice.finalTotal > 0) {
      optional.add(
        "Accommodation & Meal Plan",
        `Option ${hotelOption.key} – Meal supplement (current costing scenario): ₹${Math.round(meal.supplementPrice.finalTotal).toLocaleString("en-IN")} total; ₹${Math.round(meal.supplementPrice.perPerson).toLocaleString("en-IN")} per person.`,
      );
    }
    review.push(...meal.priceReviewWarnings.map((line) => `Option ${hotelOption.key} – ${line}`));
  }

  if (enabled.land) {
    const land = buildLandApprovedContent(draft, db);
    for (const row of land.included) included.add(row.section, row.text);
    for (const row of land.optional) optional.add(row.section, row.text);
    for (const line of land.exclusions) {
      if (/^not included:\s*services of professional/i.test(line)) {
        excluded.add("Guides & Escorts", line);
      } else if (/^not included:/i.test(line)) {
        excluded.add("Miscellaneous Services", line);
      } else if (/^GST as applicable/i.test(line)) {
        excluded.add("Taxes", line);
      } else {
        excluded.add("General Exclusions", line);
      }
    }
    review.push(...land.review);
  } else {
    // The master document's universal exclusions still apply to accommodation-
    // only quotations, but we do not invent a selected Land service.
    excluded.add("General Exclusions", "Accommodation, meals and transportation services other than those specifically mentioned under Inclusions.");
    excluded.add("General Exclusions", "Entrance fees, admission tickets, permits, guide and escort services, activities and experiences other than those specifically mentioned under Inclusions.");
    excluded.add("General Exclusions", "Airfare and train fare.");
    excluded.add("General Exclusions", "Expenses of a personal nature, such as laundry, telephone calls, room service, minibar consumption and beverages.");
    excluded.add("General Exclusions", "Tips and gratuities to drivers, guides, hotel staff and other service providers.");
    excluded.add("General Exclusions", "Travel and medical insurance.");
    excluded.add("General Exclusions", "Any services not specifically mentioned under Inclusions.");
  }

  return {
    included: included.groups(),
    excluded: excluded.groups(),
    optional: optional.groups(),
    review: [...new Set(review.filter(Boolean))],
  };
}
