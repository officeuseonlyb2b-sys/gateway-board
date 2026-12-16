/**
 * LOCAL PROTOTYPE v22 — Accommodation-only approved Price Sheet wording.
 * Read-only: no DB mutation, no saved-draft mutation and no network access.
 * Source: BOS – Price Sheet Pre Defined Text Content, sections 2.2, 3.2, 4.1–4.6.
 */
import type { DB } from "@/lib/mock-store";
import type { HotelOption, QuoteDraft } from "@/lib/wizard/types";
import { accommodationNightsForOption, hotelSelectionForDay } from "@/lib/wizard/types";

type ApprovedPlan = "EP" | "CP" | "MAP" | "MAP_LUNCH" | "AP" | "UNKNOWN";

export interface AccommodationCopyStay {
  day: number;
  destination: string;
  hotel: string;
  room: string;
  mealPlan: string;
  roomPending: boolean;
}

export interface AccommodationApprovedContent {
  optionHeading: string;
  inclusions: string[];
  optionals: string[];
  exclusions: string[];
  stays: AccommodationCopyStay[];
  pendingNights: string[];
  explicitlyExcludedNights: string[];
  unsupportedPlans: string[];
  notIncludedMeals: string[];
  counts: { nights: number; breakfasts: number; lunches: number; dinners: number };
}

function resolveMealPlan(value: string): ApprovedPlan {
  const plan = value.trim().toUpperCase().replace(/\s+/g, " ");
  if (plan === "EP") return "EP";
  if (plan === "CP") return "CP";
  if (plan === "MAP") return "MAP";
  if (["MAP-L", "MAP L", "MAP-LUNCH", "MAP LUNCH", "MAP (LUNCH)", "MAP – ALTERNATE"].includes(plan)) {
    return "MAP_LUNCH";
  }
  if (plan === "AP") return "AP";
  return "UNKNOWN";
}

function orderedUnique(values: string[]): string[] {
  return values.filter((value, i) => value && values.indexOf(value) === i);
}

function joinPlaces(places: string[]): string {
  if (places.length === 1) return places[0];
  if (places.length === 2) return `${places[0]} and ${places[1]}`;
  return `${places.slice(0, -1).join(", ")} and ${places[places.length - 1]}`;
}

export function buildAccommodationApprovedContent(
  draft: QuoteDraft,
  option: HotelOption,
  data: Pick<DB, "cities" | "destination_cities" | "hotels" | "room_categories">,
): AccommodationApprovedContent {
  const stays: AccommodationCopyStay[] = [];
  const pendingNights: string[] = [];
  const explicitlyExcludedNights: string[] = [];
  const unsupportedPlans: string[] = [];

  const planDestinations = new Map<ApprovedPlan, string[]>();
  let breakfasts = 0;
  let lunches = 0;
  let dinners = 0;

  const cityNameById = (id?: string) => {
    if (!id) return "";
    return data.cities.find((city) => city.id === id)?.name
      || data.destination_cities.find((city) => city.id === id)?.name
      || "";
  };

  for (const day of accommodationNightsForOption(draft.routing, option)) {
    const selection = hotelSelectionForDay(option, day, true);
    const hotel = selection?.hotel_id ? data.hotels.find((row) => row.id === selection.hotel_id) : undefined;
    const destination = cityNameById(selection?.city_id)
      || cityNameById(hotel?.city_id)
      || cityNameById(day.city_id)
      || day.to_city?.trim()
      || day.from_city?.trim()
      || "Destination pending";
    const nightLabel = `Day ${day.day} – ${destination}`;

    // The saved selection is authoritative. An own-arrangement or no-hotel
    // exemption must never be claimed as package accommodation.
    if (selection?.no_hotel || selection?.accommodation_status === "own_arrangement"
      || selection?.accommodation_status === "no_hotel_required") {
      explicitlyExcludedNights.push(`${nightLabel} (${selection.accommodation_status === "own_arrangement" ? "own arrangement" : "no hotel required"})`);
      continue;
    }
    if (!selection?.hotel_id) {
      pendingNights.push(nightLabel);
      continue;
    }

    const room = selection.room_id
      ? data.room_categories.find((item) => item.id === selection.room_id)?.name || "Room not identified"
      : "Room pending";
    const rawPlan = String(selection.meal_plan || "").trim();
    const approvedPlan = resolveMealPlan(rawPlan);
    stays.push({ day: day.day, destination, hotel: hotel?.name || "Hotel name pending", room,
      mealPlan: rawPlan || "Plan pending", roomPending: !selection.room_id });

    if (approvedPlan === "UNKNOWN") {
      unsupportedPlans.push(`${nightLabel}: ${rawPlan || "meal plan not selected"}`);
      continue;
    }
    const destinations = planDestinations.get(approvedPlan) || [];
    destinations.push(destination);
    planDestinations.set(approvedPlan, destinations);

    if (approvedPlan !== "EP") breakfasts += 1;
    if (approvedPlan === "MAP_LUNCH" || approvedPlan === "AP") lunches += 1;
    if (approvedPlan === "MAP" || approvedPlan === "AP") dinners += 1;
  }

  // Applicability notes derived only from selected meal plans. These are
  // informational; the approved legal Exclusion paragraph is retained verbatim.
  const notIncludedMeals: string[] = [];
  const missingMealText: Record<Exclude<ApprovedPlan, "UNKNOWN">, string> = {
    EP: "Breakfast, lunch and dinner",
    CP: "Lunch and dinner",
    MAP: "Lunch",
    MAP_LUNCH: "Dinner",
    AP: "",
  };
  for (const plan of ["EP", "CP", "MAP", "MAP_LUNCH", "AP"] as const) {
    const places = orderedUnique(planDestinations.get(plan) || []);
    if (places.length && missingMealText[plan]) {
      notIncludedMeals.push(`${joinPlaces(places)} (${plan.replace("_LUNCH", " – Lunch")}): ${missingMealText[plan]} not included under the selected hotel meal plan.`);
    }
  }

  const inclusions: string[] = [];
  if (stays.length > 0) {
    inclusions.push(`Accommodation for a total of ${stays.length} nights at the hotels specified under the respective accommodation options.`);
    const planWording: Record<Exclude<ApprovedPlan, "UNKNOWN">, (destination: string) => string> = {
      EP: (place) => `Stay in ${place} on a room-only basis.`,
      CP: (place) => `Stay in ${place} inclusive of breakfast.`,
      MAP: (place) => `Stay in ${place} inclusive of breakfast and dinner.`,
      MAP_LUNCH: (place) => `Stay in ${place} inclusive of breakfast and lunch.`,
      AP: (place) => `Stay in ${place} inclusive of breakfast, lunch and dinner.`,
    };
    for (const plan of ["EP", "CP", "MAP", "MAP_LUNCH", "AP"] as const) {
      const places = orderedUnique(planDestinations.get(plan) || []);
      if (places.length) inclusions.push(planWording[plan](joinPlaces(places)));
    }
    inclusions.push(`Total Meals Included: ${breakfasts} Breakfasts, ${lunches} Lunches & ${dinners} Dinners.`);
    inclusions.push("All included meals at the hotels shall be served on a fixed-menu or buffet basis.");
  }

  return {
    optionHeading: `Option ${option.key} – ${option.category || option.label || "Accommodation Category Pending"}`,
    inclusions,
    // The current HotelOption schema has no persisted optional-stay / single
    // room supplement flag. Do NOT manufacture paid supplements or prices.
    optionals: [],
    exclusions: [
      "Accommodation, meals and transportation services other than those specifically mentioned under Inclusions.",
    ],
    stays,
    pendingNights,
    explicitlyExcludedNights,
    unsupportedPlans,
    notIncludedMeals,
    counts: { nights: stays.length, breakfasts, lunches, dinners },
  };
}
