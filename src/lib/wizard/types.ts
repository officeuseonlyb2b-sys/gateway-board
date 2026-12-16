// Wizard draft types for the 18-step Tour Quotation Builder.
import type { MealPlan } from "@/lib/mock-store";
import type { QueryFor } from "@/lib/query-for";

export type QueryType = "B2B" | "B2C" | "Brochure";
export type TourType = "FIT" | "GIT" | "Brochure";

export interface AgentInfo {
  agent_id?: string;
  name: string;
  agency: string;
  phone: string;
  email: string;
}
export interface GuestInfo {
  name: string;
  phone: string;
  email: string;
  city: string;
}
export interface BrochureInfo {
  tour_type: string;
  theme: string;
  event: string;
  period_start: string;
  period_end: string;
}
export interface ChildInfo {
  age?: number;
}
export interface TravelDetail {
  from_city?: string;
  to_city?: string;
  flight_no?: string;
  train_name?: string;
  date?: string;
  time?: string;
  pnr?: string;
  service_name?: string;
  service_number?: string;
  remarks?: string;
}
export interface DayTransportDetails {
  // Flight
  flight_class?: string;
  airline?: string;
  flight_number?: string;
  // Train
  train_name?: string;
  train_number?: string;
  coach_class?: string;
  boarding_station?: string;
  destination_station?: string;
  bus_name?: string;
  bus_number?: string;
  is_overnight?: boolean;
  // Road
  vehicle_type?: string;
  vehicle_name?: string;
  pickup_city?: string;
  drop_city?: string;
  reporting_time?: string;
  distance_km?: number;
  travel_time?: string;
  // Self Drive
  vehicle_category?: string;
  pickup_location?: string;
  drop_location?: string;
  pickup_time?: string;
  return_time?: string;
  // Common / Flight-Train
  from_city?: string;
  to_city?: string;
  departure_date?: string;
  departure_time?: string;
  arrival_date?: string;
  arrival_time?: string;
  remarks?: string;
}

export interface RoutingDay {
  day: number;
  /** Optional pre-tour accommodation row. It is deliberately outside tour duration. */
  is_day_zero?: boolean;
  date: string;
  day_name?: string;
  city_id: string; // OVERNIGHT city id — where guests sleep (used by Step 15 hotel lookups)
  to_city_id?: string; // DESTINATION city id — primary (kept for backward compat)
  to_city_ids?: string[]; // DESTINATION city ids — multi-select (Same Day Multiple Destinations etc.)

  tour_title?: string; // selected destination tour title for the row
  tour_titles_by_city?: Record<string, string>; // legacy single tour per city
  tours_selected_by_city?: Record<string, string[]>; // NEW multi-select: routing city id → array of tour titles
  tour_ids_by_city?: Record<string, string[]>; // stable destination-tour IDs persisted alongside display titles
  tour_codes_by_city?: Record<string, string[]>; // immutable business keys for cross-application exchange
  from_city?: string; // free-text / city id, day 1 auto from departure_city
  to_city?: string; // mirror of to_city_id/city_id (kept in sync); "Departure" on last day
  travel_by?:
    "Road" | "Train" | "Flight" | "Bus" | "Self Drive" | "Helicopter" | "Boat" | "Walk" | "Custom";
  travel_by_detail?: string; // optional free-text: vehicle, flight no, train name
  transport_details?: DayTransportDetails; // per-day detailed transport info (see Step 9)
  transport_expanded?: boolean; // UI state — remembered so re-entry keeps panel open
  program: string;
  program_mode: "text" | "select";
  overnight: boolean;
}

export type TransportRateFormat = "per_day" | "total" | "prefilled" | "per_route";
export type TransportRateMode = "daywise" | "total";
export interface TransportLine {
  id: string;
  travel_id: string;
  vehicles: number;
  days: number;
  rate: number;
  rate_format?: TransportRateFormat;
  reporting_cost?: number;
  total_override?: number; // used when rate_format === "total"
  per_route_rates?: number[]; // used when rate_format === "per_route"; index matches routing[i]
  /** Day-zero transport rate kept separate from legacy day-indexed rates. */
  per_route_day_rates?: Record<number, number>;
  remarks?: string;
  rate_mode?: TransportRateMode; // per-vehicle toggle: "daywise" (per_route days) or "total" (one lump-sum rate)
  total_rate?: number; // used when rate_mode === "total"
  /** Quotation-only transport additions; never writes to Vehicle Master. */
  extra_costs?: { id: string; name: string; amount: number }[];
}
export interface TransportOptionVehicle {
  transport_line_id: string;
  quantity: number;
}
/** A combination of independently finalised vehicle alternatives. */
export interface TransportOption {
  id: string;
  name: string;
  min_pax: number;
  max_pax: number;
  vehicles: TransportOptionVehicle[];
}
export interface PaxRangePrice {
  from_pax: number;
  to_pax: number;
  rate: number;
  foc_pax?: number;
}
export interface ActivityLine {
  id: string;
  activity_id?: string;
  custom_name?: string;
  qty: number;
  rate: number;
  pricing_mode?: "per_person" | "slab"; // NEW: chosen pricing mode in Step 10
  pax_ranges?: PaxRangePrice[]; // Brochure only
  from_routing_days?: number[]; // day numbers that added this via Step 9
  /** Explicitly added independent activity for a Day 0 with no sightseeing tour. */
  independent_day_zero?: boolean;
  inclusion_status?: "included" | "optional";
}
export interface EntranceLine {
  id: string;
  site_id?: string;
  custom_name?: string;
  indian_pax: number;
  indian_rate: number;
  foreign_pax: number;
  foreign_rate: number;
  student_pax?: number;
  student_rate?: number;
  from_routing_days?: number[]; // day numbers that added this via Step 9
}
export interface GuideLine {
  id: string;
  guide_id: string;
  days: number;
  guides: number;
  rate: number;
  is_escort?: boolean; // true when this line is a Tour Escort add-on
  inclusion_status?: "included" | "optional";
  pax_ranges?: PaxRangePrice[]; // Brochure only
  from_routing_days?: number[]; // day numbers this guide is assigned to
  language?: string; // selected language for this guide line
}
export interface MiscLine {
  id: string;
  item_id?: string;
  custom_name?: string;
  qty: number;
  rate: number;
  unit: string;
  rate_basis?: "per_person" | "fixed_range" | "foc_range";
  /** The costing selection is authoritative for the consolidated quotation notes. */
  inclusion_status?: "included" | "optional" | "excluded" | "removed";
  pax_ranges?: PaxRangePrice[]; // Brochure only
  from_routing_days?: number[]; // day numbers that added this via Step 9
}

export interface HotelSelection {
  city_id: string;
  /** Routing-night key. Legacy selections without it still fall back to city. */
  routing_day?: number;
  hotel_id: string;
  room_id: string;
  meal_plan: MealPlan;
  /** Quotation-only, day-specific accommodation opt-out; never a master rate. */
  no_hotel?: boolean;
  /** Option-scoped extra pre-tour night; does not change Routing or tour duration. */
  pre_tour_night?: boolean;
  /** Explicit reason for a zero-cost accommodation night. */
  accommodation_status?: "no_hotel_required" | "own_arrangement";
  is_fallback?: boolean;
}
export type OptionKey = "A" | "B" | "C" | "D";
export type PersonRoomType = "single" | "double" | "triple" | "quad" | "extra_bed" | "cwb";
export type AllocationMode = "standard" | "dynamic";

/**
 * The explicit persisted mode is authoritative. Only older drafts without it
 * infer Dynamic mode from legacy dynamic_days.
 */
export function accommodationMode(
  draft: Pick<QuoteDraft, "allocation_mode" | "dynamic_days">,
): AllocationMode {
  return draft.allocation_mode ?? ((draft.dynamic_days?.length ?? 0) > 0 ? "dynamic" : "standard");
}

export function isDynamicAccommodationMode(
  draft: Pick<QuoteDraft, "allocation_mode" | "dynamic_days">,
) {
  return accommodationMode(draft) === "dynamic";
}
export interface DayRoomMix {
  single: number;
  double: number;
  triple: number;
  quad: number;
}
export interface PersonAllocation {
  person_id: number; // stable 1-based id
  label: string; // editable, defaults to "Person N"
  room_type: PersonRoomType;
  sharing_with: number[]; // other person_ids in the same shared room
}
// Per-day, per-quotation rate override (never mutates the hotel's saved contract rate).
export interface DayRateOverride {
  sgl?: number;
  dbl?: number;
  trp?: number;
  quad?: number;
  reason?: string;
  changed_by?: string;
  changed_at?: string;
}

export type DynamicOccupancy = "single" | "double" | "triple" | "quad";
export interface DynamicRoomAllocation {
  id: string;
  room_id: string;
  occupancy: DynamicOccupancy;
  rooms: number;
  /** Quotation-only net-rate override for this exact room combination. */
  manual_net_rate?: number;
  original_net_rate?: number;
  override_reason?: string;
  changed_by?: string;
  changed_at?: string;
}

// Meals step — every selection is a per-person rate.  The key used by the
// selection map is "<day>:<cityId>" so an excursion city and an overnight
// city on the same day can each carry their own meal decision.
export type MealSource = "none" | "hotel" | "restaurant";
export interface MealChoice {
  source: MealSource;
  /** Kept even when removed so navigation, drafts and version snapshots do not re-add it. */
  inclusion_status?: "included" | "optional" | "removed";
  hotel_id?: string;
  restaurant_id?: string;
  label?: string;
  /** Resolved contract/master rate per person at the time of selection. */
  per_person_rate?: number;
}
export interface MealDaySelection {
  lunch?: MealChoice;
  dinner?: MealChoice;
}

export interface HotelOption {
  key: OptionKey;
  label: string;
  category?: string;
  selections: HotelSelection[];
  inclusions?: string[];
  exclusions?: string[];
  use_custom_allocation?: boolean;
  pax_allocations?: PersonAllocation[];
  // keyed by routing day number
  rate_overrides?: Record<number, DayRateOverride>;
  /** Dynamic-mode room combinations, isolated by option and routing day. */
  dynamic_allocations?: Record<number, DynamicRoomAllocation[]>;
  /** Accommodation-only subgroup size when Dynamic split planning is enabled. */
  allocated_pax?: number;
}

export type HotelSelectionResolutionReason =
  | "latest_explicit_hotel"
  | "latest_explicit_exemption"
  | "conflicting_hotel_exemption"
  | "single_allocation_match"
  | "legacy_city_match"
  | "missing"
  | "ambiguous";

export interface HotelSelectionResolution {
  selection?: HotelSelection;
  reason: HotelSelectionResolutionReason;
  /** Zero-based position in HotelOption.selections when a record was selected. */
  selectionIndex?: number;
  candidateIndexes: number[];
}

/** A saved hotel ID must never silently negate an explicit accommodation exemption. */
export function hasHotelExemptionConflict(selection: HotelSelection | undefined) {
  return Boolean(selection?.hotel_id && selection.no_hotel && selection.accommodation_status);
}

/**
 * Resolve one saved stay and explain the decision. Step 8 always appends an
 * explicit change, so the last same-night record is the authoritative user
 * choice. This preserves a later No Hotel Required choice even when stale room
 * allocations remain, while a later hotel choice supersedes an older exemption.
 */
export function resolveHotelSelectionForDay(
  option: HotelOption | undefined,
  day: RoutingDay,
  routingDayAuthoritative = false,
): HotelSelectionResolution {
  if (!option) return { reason: "missing", candidateIndexes: [] };

  const indexed = option.selections.map((selection, index) => ({ selection, index }));
  const dayMatches = indexed.filter(({ selection }) => selection.routing_day === day.day);
  if (routingDayAuthoritative && dayMatches.length > 0) {
    const latest = dayMatches.at(-1)!;
    if (hasHotelExemptionConflict(latest.selection)) {
      return {
        selection: latest.selection,
        reason: "conflicting_hotel_exemption",
        selectionIndex: latest.index,
        candidateIndexes: dayMatches.map((item) => item.index),
      };
    }
    if (
      latest.selection.no_hotel &&
      (latest.selection.accommodation_status === "no_hotel_required" ||
        latest.selection.accommodation_status === "own_arrangement")
    ) {
      return {
        selection: latest.selection,
        reason: "latest_explicit_exemption",
        selectionIndex: latest.index,
        candidateIndexes: dayMatches.map((item) => item.index),
      };
    }
    if (
      (day.is_day_zero || day.day === 0) &&
      latest.selection.pre_tour_night &&
      !latest.selection.no_hotel
    ) {
      return {
        selection: latest.selection,
        reason: "latest_explicit_hotel",
        selectionIndex: latest.index,
        candidateIndexes: dayMatches.map((item) => item.index),
      };
    }
    if (!latest.selection.no_hotel && latest.selection.hotel_id) {
      return {
        selection: latest.selection,
        reason: "latest_explicit_hotel",
        selectionIndex: latest.index,
        candidateIndexes: dayMatches.map((item) => item.index),
      };
    }

    const allocatedRoomIds = new Set(
      (option.dynamic_allocations?.[day.day] ?? []).map((allocation) => allocation.room_id),
    );
    const allocationMatches = dayMatches.filter(
      ({ selection }) =>
        !selection.no_hotel &&
        Boolean(selection.hotel_id) &&
        Boolean(selection.room_id) &&
        allocatedRoomIds.has(selection.room_id),
    );
    if (allocationMatches.length === 1) {
      return {
        selection: allocationMatches[0].selection,
        reason: "single_allocation_match",
        selectionIndex: allocationMatches[0].index,
        candidateIndexes: dayMatches.map((item) => item.index),
      };
    }
    return {
      reason: allocationMatches.length > 1 || dayMatches.length > 1 ? "ambiguous" : "missing",
      candidateIndexes: dayMatches.map((item) => item.index),
    };
  }
  return { reason: "missing", candidateIndexes: [] };
}

/** Resolve a stay by its routing night, retaining safe support for legacy city-keyed drafts. */
export function hotelSelectionForDay(
  option: HotelOption | undefined,
  day: RoutingDay,
  routingDayAuthoritative = false,
) {
  if (!option) return undefined;

  const routeIds = new Set<string>(
    (day.city_id ? [day.city_id] : [day.to_city_id ?? "", ...(day.to_city_ids ?? [])]).filter(
      Boolean,
    ),
  );
  const routeHasExplicitIds = routeIds.size > 0 && [...routeIds].some((id) => !!id && id !== "");
  const routeCityKeys = new Set<string>(
    [day.to_city]
      .filter((value): value is string => Boolean(value))
      .map((value) => value.trim().toLowerCase()),
  );

  const matchesCity = (selection: { city_id: string }) => {
    if (!selection.city_id) return false;
    if (routeIds.has(selection.city_id)) return true;
    if (!routeHasExplicitIds) {
      const selectionKey = selection.city_id.trim().toLowerCase();
      return [...routeCityKeys].some(
        (routeKey) =>
          routeKey === selectionKey ||
          routeKey.includes(selectionKey) ||
          selectionKey.includes(routeKey),
      );
    }
    return false;
  };

  if (routingDayAuthoritative) {
    const resolution = resolveHotelSelectionForDay(option, day, true);
    if (resolution.candidateIndexes.length > 0) return resolution.selection;
  }

  const dayMatches = option.selections.filter((selection) => selection.routing_day === day.day);
  const explicitMatch = dayMatches.find(
        (selection) =>
          matchesCity(selection) || (!selection.city_id && selection.routing_day === day.day),
      );
  if (explicitMatch) return explicitMatch;

  return (
    option.selections.find(
      (selection) => selection.routing_day == null && matchesCity(selection),
    ) ??
    option.selections.find(
      (selection) => selection.routing_day == null && selection.city_id === day.city_id,
    )
  );
}

/** Resolve the hotel-night schedule independently for each hotel option. */
export function isAccommodationNightForOption(option: HotelOption, day: RoutingDay): boolean {
  if (!(day.is_day_zero || day.day === 0)) return day.overnight;
  const selection = hotelSelectionForDay(option, day, true);
  if (selection?.pre_tour_night !== undefined)
    return selection.pre_tour_night && !selection.no_hotel;
  // Preserve old Day 0 bookings only when this option already has an explicit stay.
  return Boolean(day.overnight && selection && !selection.no_hotel);
}

export function accommodationNightsForOption(
  routing: RoutingDay[],
  option: HotelOption,
): RoutingDay[] {
  return routing.filter((day) => isAccommodationNightForOption(option, day));
}

/** Pax categories priced on a monument entrance line. */
export type EntranceCat = "indian" | "foreign" | "student";

/**
 * Per routing-day inclusion picks made on the Costing sheet. A missing entry
 * means "everything for that day is included" (backwards compatible default).
 * Values are arrays of the line ids explicitly UNCHECKED-aware: we store the
 * checked ids, and `undefined` = all checked.
 */
export interface CostingSelection {
  transport?: Record<number, string[]>;
  guide?: Record<number, string[]>;
  entrances?: Record<number, string[]>;
  entrance_cats?: Record<number, EntranceCat[]>;
  activities?: Record<number, string[]>;
  misc?: Record<number, string[]>;
}

export interface QuoteDraft {
  step: number;
  linked_query_id?: string;
  linked_query_name?: string;
  query_for?: QueryFor;
  query_type: QueryType | null;
  tour_type?: TourType;
  agent: AgentInfo;
  guest: GuestInfo;
  brochure: BrochureInfo;

  // Duration & dates
  nights: number;
  has_dates?: boolean;
  start_date: string;
  /** Explicit review notice set only after a user-edited trip date. */
  trip_date_review?: string;
  brochure_validity_from?: string;
  brochure_validity_till?: string;

  program_mode: "existing" | "new";
  program_id?: string;
  program_code?: string;
  program_name: string;
  /** Authoritative day count copied from Programme Master for Brochure display. */
  programme_days?: number;
  /** Existing masters are never mutated; this explicitly creates a new copy. */
  save_program_as_new?: boolean;
  new_program_code?: string;
  new_program_name?: string;
  /** Set only after the explicit Step 5 Programme + Itinerary persistence succeeds. */
  customized_routing_saved?: boolean;
  customized_routing_itinerary_id?: string;

  // Pax
  adults: number;
  ss: number;
  children: ChildInfo[];
  pax_mode?: "exact" | "range";
  pax_min?: number;
  pax_max?: number;

  /** Traveler category driving Activities / Entrance-fee pricing. */
  traveler_type?: import("@/lib/mock-store").TravelerType;
  /** Entrance-only costing category; legacy drafts fall back to traveler_type. */
  entrance_traveller_category?: EntranceCat;
  /** Explicit parent Tour/Entrance selections by routing day. */
  entrance_tour_selected_by_day?: Record<number, string[]>;
  /** Included Entrance price selections, keyed by routing day and traveller category. */
  entrance_rate_selection_by_day?: Record<number, Partial<Record<EntranceCat, string[]>>>;

  categories: string[]; // legacy — no UI, retained for saved-quote fidelity
  /** Guest's home/origin city. Never used as the programme's first city. */
  home_city?: string;
  /** Explicit programme gateways. `departure_city` remains as a legacy mirror. */
  tour_start_city?: string;
  tour_end_city?: string;
  departure_city: string;

  travel_modes: string[];
  arrival_mode?: "flight" | "train" | "bus" | "road" | "self";
  departure_mode?: "flight" | "train" | "bus" | "road" | "self";
  travel_flight_class?: string;
  travel_train_class?: string;
  arrival_flight?: TravelDetail;
  departure_flight?: TravelDetail;
  arrival_train?: TravelDetail;
  departure_train?: TravelDetail;
  arrival_other?: TravelDetail;
  departure_other?: TravelDetail;

  routing: RoutingDay[];
  transport: TransportLine[];
  transport_options?: TransportOption[];
  activities: ActivityLine[];
  entrances: EntranceLine[];
  guides: GuideLine[];
  misc: MiscLine[];

  hotel_options: HotelOption[];
  markup_percent: number;
  commercial_mode?: "package" | "transport_only" | "accommodation_only";
  /** Markup/GST for the LAND part (transport, guide, entrances, activities, misc). */
  land_markup_percent?: number;
  land_gst_percent?: number;
  /** Markup/GST for HOTELS & MEALS — independent from the land part. */
  hotel_markup_percent?: number;
  hotel_gst_percent?: number;
  inclusions: string[];
  exclusions: string[];
  recommended_option: OptionKey | null;
  optionals: ActivityLine[];
  included_option_keys?: OptionKey[];
  group_room_mix?: GroupRoomMix;
  // Room allocation step (before hotel selection)
  allocation_mode?: AllocationMode;
  /** Dynamic accommodation options are alternatives by default; split mode combines them. */
  accommodation_planning_mode?: "whole_group" | "split_group";
  // Dynamic mode: per itinerary day number → room mix chosen manually
  day_room_mix?: Record<number, DayRoomMix>;
  /** Costing sheet — per routing day, which land-part components are included. */
  costing_selection?: CostingSelection;
  /** Display-only choices made in Step 9 for the final quotation review. */
  land_review_display_selection?: LandReviewDisplaySelection;
  /**
   * Rate Sheet row picks. Key: "<optionKey>|<vehicle group id>",
   * value: the pax counts checked in that vehicle group. Only these rows
   * carry forward into Final Costing.
   */
  rate_sheet_rows?: Record<string, number[]>;
  // Meals step — per routing day number → lunch/dinner source & selection
  meal_selections?: Record<string, MealDaySelection>;
  /** Per accommodation-option meal selections (category-matched restaurants). */
  meal_selections_by_option?: Partial<Record<OptionKey, Record<string, MealDaySelection>>>;

  // Guide step UI state (Step 12) — non-calc
  guide_language?: string;
  guide_reporting_cost?: number;
  guide_reporting_cost_hindi?: number;
  guide_reporting_cost_english?: number;
  guide_reporting_cost_language?: number;
  // Per-language reporting cost split by pax category (Indian / Foreigner / Student).
  // Shape: { Hindi: { indian, foreigner, student }, English: {...}, Language: {...} }
  guide_reporting_by_pax?: Record<
    string,
    { indian?: number; foreigner?: number; student?: number }
  >;
  guide_tour_disabled_by_day?: Record<number, string[]>;
  /** Explicit per-day parent Tour selections; absent days are normalized from legacy included Guide lines. */
  guide_tour_selected_by_day?: Record<number, string[]>;
  /** Per-day, per-service, per-language Guide selection status by costing alternative slab. */
  guide_slab_selection_by_day?: Record<number, Record<string, "included" | "optional" | "removed">>;
  guide_day_escort?: Record<number, number>;
  guide_day_escort_enabled?: Record<number, boolean>;
  /** Included is the backward-compatible default for existing Escort days. */
  escort_day_inclusion?: Record<number, "included" | "optional">;
  /** Reporting cost is charged once, in this selected Escort bucket. */
  escort_reporting_inclusion?: "included" | "optional";
  /** Routing day → Escort slab ID → base rate. Blank/zero means no Escort that day. */
  escort_day_rates_by_slab?: Record<number, Record<string, number>>;
  guide_remarks?: string;
  guide_escort_reporting?: number;
  escort_enabled?: boolean;
  escort_pricing_mode?: "per_person" | "pax_range" | "day_wise";
  escort_type?: string;
  escort_per_person_rate?: number;
  escort_day_min_pax?: number;
  escort_day_max_pax?: number;
  escort_ranges?: {
    id: string;
    min_pax: number;
    max_pax: number;
    escort_type: string;
    /** Legacy flat slab charge retained as a fallback until day-wise rates are entered. */
    charge: number;
  }[];
  // Optional pax range/slab override — when set, downstream rate lookups
  // (guide, activity, misc, transport, hotel room mixes) use this range
  // instead of the exact headcount. Format: "auto" or "<min>-<max>" / "25+".
  pax_range?: string;
  // Days (routing day numbers) explicitly switched to Dynamic room-mix mode
  // inside Accommodation Options. Every other day stays Standard.
  dynamic_days?: number[];
  // Multi-scenario comparison on the Costing step.
  scenarios?: CostScenario[];
  /** Present only while preparing a new immutable version. */
  revision_of_quote_id?: string;
  revision_of_quote_number?: string;
  revision_reason?: string;
  intended_version?: number;
  updated_at: string;
}

/** A full costing scenario = one vehicle + one accommodation option + all add-ons. */
export interface CostScenario {
  id: string;
  label: string;
  /** A single legacy vehicle line. */
  transport_line_id?: string;
  /** A configured transport alternative, including its vehicle quantities. */
  transport_option_id?: string;
  option_key: OptionKey;
}

/** Step 9 display-only choices persisted with the draft/version snapshot. */
export interface LandReviewDisplaySelection {
  transport: boolean;
  hindi: boolean;
  english: boolean;
  otherLanguage: boolean;
  escort: boolean;
  indian: boolean;
  foreign: boolean;
  student: boolean;
  activities: boolean;
  misc: boolean;
  guideIncluded: boolean;
  guideOptional: boolean;
  entranceIncluded: boolean;
  entranceOptional: boolean;
  activityIncluded: boolean;
  activityOptional: boolean;
  miscIncluded: boolean;
}

export interface GroupRoomMix {
  double: number;
  triple: number;
  single: number;
}

export const emptyDraft = (): QuoteDraft => ({
  step: 1,
  linked_query_id: undefined,
  linked_query_name: undefined,
  query_for: undefined,
  query_type: null,
  tour_type: undefined,
  agent: { name: "", agency: "", phone: "", email: "" },
  guest: { name: "", phone: "", email: "", city: "" },
  brochure: { tour_type: "", theme: "", event: "", period_start: "", period_end: "" },
  nights: 3,
  has_dates: true,
  start_date: new Date().toISOString().slice(0, 10),
  brochure_validity_from: "",
  brochure_validity_till: "",
  program_mode: "new",
  program_code: "",
  program_name: "",
  save_program_as_new: false,
  new_program_code: "",
  new_program_name: "",
  customized_routing_saved: false,
  customized_routing_itinerary_id: undefined,
  adults: 2,
  ss: 0,
  children: [],
  pax_mode: "exact",
  pax_min: 1,
  pax_max: 40,
  traveler_type: "indian",
  categories: [],
  home_city: "",
  tour_start_city: "",
  tour_end_city: "",
  departure_city: "",
  travel_modes: [],
  arrival_mode: undefined,
  departure_mode: undefined,
  arrival_flight: {},
  departure_flight: {},
  arrival_train: {},
  departure_train: {},
  arrival_other: {},
  departure_other: {},
  routing: [],
  transport: [],
  activities: [],
  entrances: [],
  guides: [],
  misc: [],
  hotel_options: [{ key: "A", label: "", category: "", selections: [] }],
  markup_percent: 10,
  commercial_mode: "package",
  land_markup_percent: 10,
  land_gst_percent: 5,
  hotel_markup_percent: 10,
  hotel_gst_percent: 5,
  inclusions: [],
  exclusions: [
    "Airfare / train fare unless specified",
    "Personal expenses (laundry, tips, phone calls)",
    "Anything not mentioned in inclusions",
  ],
  recommended_option: null,
  optionals: [],
  updated_at: new Date().toISOString(),
});
