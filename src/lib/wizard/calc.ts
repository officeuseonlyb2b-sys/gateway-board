// Costing calculator — rolls up totals for a single hotel option.
import type { DB, RatePlan } from "@/lib/mock-store";
import { miscRateForPax } from "@/lib/mock-store";
import {
  accommodationNightsForOption,
  isAccommodationNightForOption,
  hotelSelectionForDay,
  isDynamicAccommodationMode,
  type DynamicRoomAllocation,
  type QuoteDraft,
  type HotelOption,
} from "./types";
import { addDaysISO } from "@/lib/format";
import { resolveBrochureMealRate } from "@/lib/brochure-hotel-rates";
import {
  getEscortPricingMode,
  guideRawRateForPax,
  guideSelectionStatusForPax,
  isEscortEnabled,
} from "./guide-pricing";
import { getQuotationScope } from "@/lib/query-for";

const warnedDynamicStayMappings = new Set<string>();

export interface OptionTotals {
  key: string;
  label: string;
  room_net_sgl: number;
  room_net_dbl: number;
  room_net_trp: number;
  gst_rooms_sgl: number;
  gst_rooms_dbl: number;
  gst_rooms_trp: number;
  addons_total: number;
  markup_sgl: number;
  markup_dbl: number;
  markup_trp: number;
  gst5_sgl: number;
  gst5_dbl: number;
  gst5_trp: number;
  grand_sgl: number;
  grand_dbl: number;
  grand_trp: number;
  per_pax_sgl: number;
  per_pax_dbl: number;
  per_pax_trp: number;
  rate_matches: number;
  rate_missing: number;
}

import { findRatePlan } from "./rate-lookup";
import { isSelectedLandServiceValid } from "./land-eligibility";

function pickPlan(
  plans: RatePlan[],
  room_id: string,
  meal: string,
  dateISO: string,
): RatePlan | null {
  return findRatePlan(plans, room_id, meal, dateISO);
}

export function accommodationNightDate(
  draft: QuoteDraft,
  day: QuoteDraft["routing"][number],
  routingIndex: number,
): string {
  // A brochure without a selected departure is day-number based. Do not use a
  // retained start date from another context for Hotel Master lookups.
  if (draft.has_dates === false) return "";
  if (day.is_day_zero || day.day === 0)
    return day.date || addDaysISO(draft.start_date, -1);
  return addDaysISO(draft.start_date, draft.query_type === "Brochure" ? Math.max(0, day.day - 1) : routingIndex);
}

// Apply a per-day, per-quotation rate override on top of the hotel's saved
// contract rate. Returns a clone — the stored rate plan is never mutated.
// Triple is modelled as (double_rate + extra_bed_rate) everywhere, so a TRP
// override is folded back into extra_bed_rate.
export function applyRateOverride(
  plan: RatePlan | null,
  ovr: import("./types").DayRateOverride | undefined,
): RatePlan | null {
  if (!ovr) return plan;
  const hasAny = [ovr.sgl, ovr.dbl, ovr.trp, ovr.quad].some((v) => typeof v === "number" && v > 0);
  if (!hasAny) return plan;
  // An authorized quotation-level manual rate can supply a genuine gap in
  // Hotel Master coverage. It remains audit-marked on the draft and never
  // mutates or invents a Hotel Master rate plan.
  const now = ovr.changed_at || new Date().toISOString();
  const out: RatePlan = plan
    ? { ...plan }
    : {
        id: "manual-quotation-override",
        room_category_id: "",
        validity_start: "",
        validity_end: "",
        season_label: "Manual quotation rate",
        meal_plan: "EP",
        double_rate: 0,
        single_rate: 0,
        extra_bed_rate: 0,
        include_in_quote: true,
        created_at: now,
        updated_at: now,
      };
  if (typeof ovr.sgl === "number" && ovr.sgl > 0) out.single_rate = ovr.sgl;
  if (typeof ovr.dbl === "number" && ovr.dbl > 0) out.double_rate = ovr.dbl;
  if (typeof ovr.trp === "number" && ovr.trp > 0)
    out.extra_bed_rate = Math.max(0, ovr.trp - out.double_rate);
  if (typeof ovr.quad === "number" && ovr.quad > 0) out.quad_rate = ovr.quad;
  return out;
}

export function planForDay(
  opt: HotelOption,
  dayNumber: number,
  plan: RatePlan | null,
): RatePlan | null {
  return applyRateOverride(plan, opt.rate_overrides?.[dayNumber]);
}

// GST slab per business rule: effective per-room tariff (meal-inclusive,
// including extra-bed / mandatory hotel supplements) > ₹7,500 → 18%,
// otherwise 5%. Applied uniformly for SGL / DBL / TRP and every meal plan,
// so changing meal plan, room, hotel or season auto-reevaluates the slab
// because the stored rate is already meal-inclusive.
export function gstRateFor(net: number): number {
  return net > 7500 ? 0.18 : 0.05;
}

export interface DynamicAccommodationBreakdown {
  net: number;
  supplier_gst: number;
  total: number;
  capacity: number;
  missing: number;
}

export interface DynamicAccommodationRoomLine {
  allocation_id: string;
  day: number;
  date: string;
  city_id: string;
  hotel_id: string;
  room_id: string;
  room_name: string;
  occupancy: DynamicRoomAllocation["occupancy"];
  rooms: number;
  capacity: number;
  net_rate: number;
  supplier_gst_per_room: number;
  rate_inclusive_gst: number;
  line_total: number;
}

export interface DynamicAccommodationRoomResolution {
  lines: DynamicAccommodationRoomLine[];
  missing: number;
}

/** Resolve the authoritative Dynamic room lines for both totals and review. */
function resolveDynamicAccommodationRoomLines(
  draft: QuoteDraft,
  option: HotelOption,
  d: DB,
): DynamicAccommodationRoomResolution {
  const lines: DynamicAccommodationRoomLine[] = [];
  let missing = 0;
  const capacityFor = { single: 1, double: 2, triple: 3, quad: 4 } as const;

  accommodationNightsForOption(draft.routing, option).forEach((day) => {
    const isDynamic = isDynamicAccommodationMode(draft);
    if (!isDynamic) return;
    const selection = hotelSelectionForDay(option, day, true);
    if (import.meta.env.DEV) {
      const daySelections = option.selections.filter((item) => item.routing_day === day.day);
      const warningKey = `${option.key}:${day.day}:${day.date}`;
      if (
        !warnedDynamicStayMappings.has(warningKey) &&
        (daySelections.length > 1 || (option.dynamic_allocations?.[day.day]?.length && !selection))
      ) {
        warnedDynamicStayMappings.add(warningKey);
        const hotel = d.hotels.find((item) => item.id === selection?.hotel_id);
        console.warn("[dynamic-accommodation] resolved conflicting stay mapping", {
          option: option.key,
          routingDay: day.day,
          stayDate: day.date,
          routingCityId: day.city_id,
          selectedHotelId: selection?.hotel_id || null,
          selectedHotelName: hotel?.name || null,
          accommodationStatus: selection?.accommodation_status || null,
          roomCombinations: option.dynamic_allocations?.[day.day]?.length ?? 0,
          resolvedSelectionCount: daySelections.length,
        });
      }
    }
    if (selection?.no_hotel) return;
    if (!selection?.hotel_id) {
      missing++;
      return;
    }
    const date = draft.has_dates === false
      ? ""
      : day.date || addDaysISO(draft.start_date, day.day === 0 ? -1 : draft.routing.indexOf(day));
    const allocations = option.dynamic_allocations?.[day.day] ?? [];
    const hotel = d.hotels.find((item) => item.id === selection.hotel_id);
    const blackout = hotel?.blackout_ranges?.some(
      (range) => range.from <= date && range.to >= date,
    );
    if (blackout) {
      missing += Math.max(1, allocations.length);
      return;
    }
    allocations.forEach((allocation) => {
      const rooms = Math.max(0, allocation.rooms);
      if (!allocation.room_id || rooms === 0) {
        missing++;
        return;
      }
      const room = d.room_categories.find((item) => item.id === allocation.room_id);
      if (!room || room.hotel_id !== selection.hotel_id) {
        missing++;
        return;
      }
      const plan = findRatePlan(
        d.rate_plans,
        allocation.room_id,
        selection.meal_plan,
        date,
        option.category,
      );
      const masterNet = plan
        ? allocation.occupancy === "single"
          ? plan.single_rate_missing
            ? 0
            : plan.single_rate
          : allocation.occupancy === "double"
            ? plan.double_rate_missing
              ? 0
              : plan.double_rate
            : allocation.occupancy === "triple"
              ? plan.double_rate_missing
                ? 0
                : plan.double_rate + (plan.extra_bed_rate || 0)
              : (plan.quad_rate ?? 0)
        : 0;
      const netRate = allocation.manual_net_rate ?? masterNet;
      if (!(netRate > 0)) {
        missing++;
        return;
      }
      const supplierGstPerRoom = netRate * gstRateFor(netRate);
      lines.push({
        allocation_id: allocation.id,
        day: day.day,
        date,
        city_id: day.city_id,
        hotel_id: selection.hotel_id,
        room_id: allocation.room_id,
        room_name: room.name,
        occupancy: allocation.occupancy,
        rooms,
        capacity: rooms * capacityFor[allocation.occupancy],
        net_rate: netRate,
        supplier_gst_per_room: supplierGstPerRoom,
        rate_inclusive_gst: netRate + supplierGstPerRoom,
        line_total: (netRate + supplierGstPerRoom) * rooms,
      });
    });
  });

  return { lines, missing };
}

export function dynamicAccommodationRoomLines(
  draft: QuoteDraft,
  option: HotelOption,
  d: DB,
): DynamicAccommodationRoomResolution {
  return resolveDynamicAccommodationRoomLines(draft, option, d);
}

/** Shared totals for the option/day-scoped Dynamic room-combination model. */
export function dynamicAccommodationBreakdown(
  draft: QuoteDraft,
  option: HotelOption,
  d: DB,
): DynamicAccommodationBreakdown {
  const resolved = resolveDynamicAccommodationRoomLines(draft, option, d);
  return resolved.lines.reduce<DynamicAccommodationBreakdown>(
    (breakdown, line) => ({
      net: breakdown.net + line.net_rate * line.rooms,
      supplier_gst: breakdown.supplier_gst + line.supplier_gst_per_room * line.rooms,
      total: breakdown.total + line.line_total,
      capacity: breakdown.capacity + line.capacity,
      missing: resolved.missing,
    }),
    { net: 0, supplier_gst: 0, total: 0, capacity: 0, missing: resolved.missing },
  );
}

export function dynamicAccommodationTotal(draft: QuoteDraft, option: HotelOption, d: DB): number {
  return dynamicAccommodationBreakdown(draft, option, d).total;
}

export function isSplitAccommodation(draft: QuoteDraft): boolean {
  return (
    draft.accommodation_planning_mode === "split_group" &&
    !paxRangeActive(draft) &&
    isDynamicAccommodationMode(draft)
  );
}

/** Accommodation-only pax target; global quotation/Land pax is never changed. */
export function effectiveAccommodationPax(draft: QuoteDraft, option: HotelOption): number {
  return isSplitAccommodation(draft)
    ? Math.max(0, Math.trunc(option.allocated_pax ?? 0))
    : Math.max(1, effectivePaxForPricing(draft));
}

export function splitAccommodationAllocation(draft: QuoteDraft) {
  const total = Math.max(0, totalPax(draft));
  const allocated = draft.hotel_options.reduce(
    (sum, option) => sum + Math.max(0, Math.trunc(option.allocated_pax ?? 0)),
    0,
  );
  return {
    total,
    allocated,
    remaining: Math.max(0, total - allocated),
    excess: Math.max(0, allocated - total),
  };
}

export function transportLineTotal(l: QuoteDraft["transport"][number]): number {
  const additions = (l.extra_costs ?? []).reduce((sum, row) => sum + (Number(row.amount) || 0), 0);
  // Per-vehicle "Total" mode overrides per-route day-wise entry with one lump-sum rate.
  if (l.rate_mode === "total") {
    return (l.total_rate ?? 0) * (l.vehicles || 1) + (l.reporting_cost ?? 0) + additions;
  }
  if (l.rate_format === "total") return (l.total_override ?? 0) + additions;
  if (l.rate_format === "per_route") {
    const regularDays = (l.per_route_rates ?? []).reduce((s, r) => s + (Number(r) || 0), 0);
    const dayZero = Object.values(l.per_route_day_rates ?? {}).reduce(
      (sum, rate) => sum + (Number(rate) || 0),
      0,
    );
    const sum = regularDays + dayZero;
    return sum * (l.vehicles || 1) + (l.reporting_cost ?? 0) + additions;
  }
  // "per_day" or "prefilled" or undefined
  return l.rate * l.vehicles * l.days + (l.reporting_cost ?? 0) + additions;
}

// ------------------------------------------------------------
// Meals step (Lunch / Dinner) — day-by-day, from hotel or restaurant.
// ------------------------------------------------------------
export interface MealDayRow {
  day: number;
  date: string;
  city: string;
  city_id: string;
  meal_type: "Lunch" | "Dinner";
  source: import("./types").MealSource;
  label: string;
  per_person: number;
  pax: number;
  total: number;
}

export interface MealCostingRow extends MealDayRow {
  status: "included" | "optional" | "hotel_plan";
  rate_unavailable?: boolean;
}

export interface MealCostingTotal {
  rows: MealCostingRow[];
  base_total: number;
  markup: number;
  gst: number;
  final_total: number;
  pax: number;
  per_person: number;
}

/** Markup / GST percentages, split into Land Part vs Hotels & Meals. */
export function landMarkup(d: QuoteDraft): number {
  return (d.land_markup_percent ?? d.markup_percent ?? 0) / 100;
}
export function landGst(d: QuoteDraft): number {
  return (d.land_gst_percent ?? 5) / 100;
}
export function hotelsMarkup(d: QuoteDraft): number {
  return (d.hotel_markup_percent ?? d.markup_percent ?? 0) / 100;
}
export function hotelsGst(d: QuoteDraft): number {
  return (d.hotel_gst_percent ?? 5) / 100;
}

/** Meal selections for one accommodation option (falls back to the shared map). */
export function mealSelectionsFor(
  draft: QuoteDraft,
  optionKey?: string,
): Record<string, import("./types").MealDaySelection> {
  if (!optionKey) return draft.meal_selections ?? {};
  const byOpt = draft.meal_selections_by_option?.[optionKey as import("./types").OptionKey];
  return byOpt ?? (optionKey === "A" ? (draft.meal_selections ?? {}) : {});
}

/** Meals already included by the selected hotel meal plan. */
export function mealPlanCoverage(plan?: string): { lunch: boolean; dinner: boolean } {
  const value = (plan || "").toUpperCase();
  return { lunch: value === "AP", dinner: value === "AP" || value === "MAP" };
}

export function computeMealDays(
  draft: QuoteDraft,
  d: import("@/lib/mock-store").DB,
  optionKey?: string,
): { rows: MealDayRow[]; total: number } {
  const rows = calculateMealCostingRows(draft, d, optionKey).filter(
    (row) => row.status === "included",
  );
  return { rows, total: rows.reduce((sum, row) => sum + row.total, 0) };
}

/** Shared meal projection for Step 8 and the final reviews. Optional rows never enter computeMealDays. */
export function calculateMealCostingRows(
  draft: QuoteDraft,
  d: import("@/lib/mock-store").DB,
  optionKey?: string,
  paxOverride?: number,
): MealCostingRow[] {
  const scope = getQuotationScope(draft.query_for, draft.commercial_mode);
  const opt = scope.accommodationPart
    ? (draft.hotel_options?.find((o) => o.key === optionKey) ?? draft.hotel_options?.[0])
    : undefined;
  const pax =
    paxOverride ??
    (opt ? effectiveAccommodationPax(draft, opt) : Math.max(1, effectivePaxForPricing(draft)));
  const selections = mealSelectionsFor(draft, optionKey);
  const rows: MealCostingRow[] = [];

  draft.routing.forEach((day, i) => {
    const date = draft.has_dates === false ? "" : draft.query_type === "Brochure" ? accommodationNightDate(draft, day, i) : day.date || addDaysISO(draft.start_date, i);
    const fromName = day.from_city?.trim().toLowerCase();
    const fromCityId = d.cities.find(
      (city) => city.id === day.from_city || city.name.trim().toLowerCase() === fromName,
    )?.id;
    const cityIds = Array.from(
      new Set(
        [
          fromCityId,
          ...(day.to_city_ids ?? []),
          day.to_city_id,
          day.city_id,
          d.cities.find(
            (city) => city.name.trim().toLowerCase() === (day.to_city ?? "").trim().toLowerCase(),
          )?.id,
        ].filter(Boolean) as string[],
      ),
    );
    cityIds.forEach((cityId) => {
      const selected = selections[`${day.day}:${cityId}`];
      if (!selected) return;
      const city = d.cities.find((c) => c.id === cityId)?.name || day.to_city || "—";
      // A saved CP meal selection must not remain chargeable if the hotel meal
      // plan is later changed to MAP/AP. Only the overnight city's selected
      // hotel plan covers meals; excursion-city meals remain independently
      // selectable.
      const overnightSelection =
        day.overnight && day.city_id === cityId ? hotelSelectionForDay(opt, day) : undefined;
      const covered = mealPlanCoverage(overnightSelection?.meal_plan);
      (["lunch", "dinner"] as const).forEach((mealKey) => {
        const meal_type = mealKey === "lunch" ? "Lunch" : "Dinner";
        if (covered[mealKey]) {
          rows.push({
            day: day.day,
            date,
            city,
            city_id: cityId,
            meal_type,
            source: "none",
            label: "Included in Hotel Plan",
            per_person: 0,
            pax,
            total: 0,
            status: "hotel_plan",
          });
          return;
        }
        const choice = selected[mealKey];
        if (!choice || choice.source === "none" || choice.inclusion_status === "removed") return;
        let perPerson = choice.per_person_rate ?? 0;
        let rateUnavailable = false;
        let label = choice.label || "";
        if (choice.source === "restaurant") {
          const restaurant = (d.restaurants ?? []).find((item) => item.id === choice.restaurant_id);
          perPerson = choice.per_person_rate ?? restaurant?.price_per_person ?? 0;
          label ||= restaurant?.name || "Restaurant";
        } else if (choice.source === "hotel") {
          const hs =
            opt?.selections.find((item) => item.hotel_id === choice.hotel_id) ??
            hotelSelectionForDay(opt, day);
          if (draft.query_type === "Brochure") {
            const offset = day.is_day_zero || day.day === 0 ? -1 : Math.max(0, day.day - 1);
            const from = date || addDaysISO(draft.brochure_validity_from ?? "", offset);
            const till = date || addDaysISO(draft.brochure_validity_till ?? "", offset);
            const amount = resolveBrochureMealRate(choice.hotel_id ?? hs?.hotel_id ?? "", from, till, mealKey, d.brochure_hotel_rates ?? []);
            rateUnavailable = amount === undefined;
            perPerson = amount ?? 0;
          } else {
            const plan = hs
              ? findRatePlan(d.rate_plans, hs.room_id, hs.meal_plan, date, opt?.category)
              : null;
            perPerson = choice.per_person_rate ?? (mealKey === "lunch" ? plan?.lunch_rate : plan?.dinner_rate) ?? 0;
          }
          label ||= d.hotels.find((hotel) => hotel.id === choice.hotel_id)?.name || "Hotel";
        }
        const rowTotal = perPerson * pax;
        rows.push({
          day: day.day,
          date,
          city,
          city_id: cityId,
          meal_type,
          source: choice.source,
          label,
          per_person: perPerson,
          pax,
          total: rowTotal,
          status: choice.inclusion_status === "optional" ? "optional" : "included",
          ...(rateUnavailable ? { rate_unavailable: true } : {}),
        });
      });
    });
  });

  return rows;
}

export function mealCostingTotal(
  draft: QuoteDraft,
  rows: MealCostingRow[],
  mealType: "Lunch" | "Dinner",
  status: "included" | "optional",
): MealCostingTotal {
  const selected = rows.filter((row) => row.meal_type === mealType && row.status === status);
  const base_total = selected.reduce((sum, row) => sum + row.total, 0);
  const commercial = hotelMealCommercials(draft, base_total);
  const pax = selected[0]?.pax ?? rows.find((row) => row.status === "hotel_plan")?.pax ?? 0;
  return {
    rows: selected,
    base_total,
    markup: commercial.markup,
    gst: commercial.gst,
    final_total: commercial.final,
    pax,
    per_person: pax > 0 ? commercial.final / pax : 0,
  };
}

export function hotelMealCommercials(draft: QuoteDraft, base: number) {
  const markup = base * hotelsMarkup(draft);
  const gst = (base + markup) * hotelsGst(draft);
  return { base, markup, gst, final: base + markup + gst };
}

export function computeMealsTotal(
  draft: QuoteDraft,
  d?: import("@/lib/mock-store").DB,
  optionKey?: string,
): number {
  if (!d) return 0;
  return computeMealDays(draft, d, optionKey).total;
}

export function computeAddonsTotal(draft: QuoteDraft, d?: import("@/lib/mock-store").DB): number {
  const scope = getQuotationScope(draft.query_for, draft.commercial_mode);
  // Configured transport options are alternatives, never add-ons to be summed.
  // Option-aware Rate Sheets/scenarios inject exactly one alternative instead.
  const t =
    scope.landPart && !draft.transport_options?.length
      ? draft.transport.reduce((s, l) => s + transportLineTotal(l), 0)
      : 0;
  const a = scope.landPart
    ? draft.activities.reduce((sum, line) => {
        if (line.inclusion_status === "optional") return sum;
        if (
          d &&
          !isSelectedLandServiceValid(
            "activity",
            line.activity_id,
            line.from_routing_days?.[0],
            draft,
            d,
          )
        )
          return sum;
        return sum + line.rate * line.qty;
      }, 0)
    : 0;
  const entranceCategory = draft.entrance_traveller_category ?? draft.traveler_type ?? "indian";
  const entrancePax = effectivePaxForPricing(draft);
  const e = scope.landPart
    ? draft.entrances.reduce((sum, line) => {
        if (
          d &&
          !isSelectedLandServiceValid(
            "entrance",
            line.site_id,
            line.from_routing_days?.[0],
            draft,
            d,
          )
        )
          return sum;
        const rate =
          entranceCategory === "foreign"
            ? line.foreign_rate
            : entranceCategory === "student"
              ? (line.student_rate ?? 0)
              : line.indian_rate;
        return sum + rate * entrancePax;
      }, 0)
    : 0;
  const g = scope.landPart
    ? draft.guides.reduce((sum, line) => {
        if (line.is_escort && isEscortEnabled(draft) && getEscortPricingMode(draft)) return sum;
        if (line.is_escort) return sum + line.rate * line.guides * line.days;
        const master = d?.guides.find((guide) => guide.id === line.guide_id);
        const language = line.language;
        if (!(language === "Hindi" || language === "English" || language === "Language")) {
          return line.inclusion_status === "optional"
            ? sum
            : sum + line.rate * line.guides * line.days;
        }
        const targetDays = line.from_routing_days?.length
          ? line.from_routing_days
          : draft.routing.map((day) => day.day);
        if (!targetDays.length) return sum;
        const serviceKey = `${master?.city ?? master?.destination ?? ""}||${master?.tour_program ?? master?.name ?? ""}`;
        const pricingPax = effectivePaxForPricing(draft);
        return targetDays.reduce((lineTotal, day) => {
          if (d && !isSelectedLandServiceValid("guide", line.guide_id, day, draft, d))
            return lineTotal;
          const tourSelection = draft.guide_tour_selected_by_day?.[day];
          if (tourSelection !== undefined && !tourSelection.includes(serviceKey)) return lineTotal;
          const legacySelected = line.inclusion_status === "optional" ? "optional" : "included";
          const status = guideSelectionStatusForPax(
            draft,
            day,
            serviceKey,
            line.guide_id,
            language,
            pricingPax,
            legacySelected,
            line.id,
          );
          if (status !== "included") return lineTotal;
          const daySelections = draft.costing_selection?.guide?.[day];
          if (daySelections !== undefined && !daySelections.includes(`${line.id}::${language}`))
            return lineTotal;
          const rate = guideRawRateForPax(line, master, language, pricingPax, pricingPax) ?? 0;
          return lineTotal + (rate * line.guides * line.days) / targetDays.length;
        }, sum);
      }, 0)
    : 0;
  const m = scope.landPart
    ? draft.misc.reduce((sum, line) => {
        const master = line.item_id
          ? d?.miscellaneous_items.find((item) => item.id === line.item_id)
          : undefined;
        if (line.item_id && (!master || !master.is_active)) return sum;
        const miscDay = draft.routing[0]?.day;
        const selected = miscDay == null ? undefined : draft.costing_selection?.misc?.[miscDay];
        if (selected && !selected.includes(line.id)) return sum;
        const isSlab = (master?.pricing_type ?? master?.unit) === "slab";
        return (
          sum +
          (isSlab && master
            ? miscRateForPax(master, effectivePaxForPricing(draft), Math.max(1, draft.nights)).total
            : line.rate * line.qty)
        );
      }, 0)
    : 0;
  const meals = scope.mealsPart ? computeMealsTotal(draft, d) : 0;
  // Optional supplements are deliberately excluded from the package total.
  // They are priced and displayed separately in Step 9.
  return t + a + e + g + m + meals;
}

export function computeOptionalTotal(draft: QuoteDraft): number {
  return draft.optionals.reduce((sum, line) => sum + line.rate * line.qty, 0);
}

export function totalPax(draft: QuoteDraft): number {
  return draft.adults + draft.ss + draft.children.length;
}

/** Dynamic accommodation requires the explicit Exact mode and a positive actual traveller total. */
export function canUseDynamicAccommodation(draft: QuoteDraft): boolean {
  return !paxRangeActive(draft) && draft.pax_mode === "exact" && totalPax(draft) > 0;
}

/** True when the admin is costing for a pax RANGE instead of an exact headcount. */
export function paxRangeActive(draft: QuoteDraft): boolean {
  // Brochure bounds remain authoritative for legacy snapshots with stale
  // exact/default traveller fields.
  if (draft.query_type === "Brochure" && parsePaxRange(draft)) return true;
  if (draft.pax_mode) return draft.pax_mode === "range";
  if (
    Number.isInteger(draft.pax_min) &&
    Number.isInteger(draft.pax_max) &&
    (draft.pax_min ?? 0) >= 1 &&
    (draft.pax_max ?? 0) >= (draft.pax_min ?? 0)
  )
    return true;
  const r = draft.pax_range;
  return !!r && r !== "auto";
}

function normalizeInt(value: number | null | undefined, fallback = 1): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
  return Math.max(1, Math.floor(value));
}

export function getQueryPricingPaxRange(
  query?: Partial<{
    min_pax?: number | null;
    max_pax?: number | null;
    pax_mode?: "exact" | "range";
  }>,
): { min: number; max: number } | null {
  if (query?.pax_mode === "exact") return null;
  const minRaw = typeof query?.min_pax === "number" ? query.min_pax : null;
  const maxRaw = typeof query?.max_pax === "number" ? query.max_pax : null;

  if (minRaw == null && maxRaw == null) return null;

  const min = minRaw == null ? null : normalizeInt(minRaw, 1);
  const max = maxRaw == null ? null : normalizeInt(maxRaw, min ?? 1);

  if (min != null && max != null) {
    return { min: Math.min(min, max), max: Math.max(min, max) };
  }
  if (min != null) return { min, max: Math.max(min, min) };
  if (max != null) return { min: Math.min(max, max), max };
  return null;
}

export function resolveQuotationPricingRange({
  savedQuotationRange,
  linkedQueryRange,
  actualPax,
}: {
  savedQuotationRange?: string | null;
  linkedQueryRange?: { min: number; max: number } | null;
  actualPax?: number | null;
}): { min: number; max: number } | null {
  const explicit = typeof savedQuotationRange === "string" ? savedQuotationRange.trim() : "";
  if (explicit && explicit !== "auto") {
    const normalized = parsePaxRangeText(explicit);
    if (normalized) return normalized;
  }

  const range = linkedQueryRange ?? null;
  if (range)
    return { min: Math.max(1, range.min), max: Math.max(Math.max(1, range.min), range.max) };

  if (typeof actualPax === "number" && Number.isFinite(actualPax) && actualPax > 0) {
    const safe = Math.max(1, Math.floor(actualPax));
    return { min: safe, max: safe };
  }

  return null;
}

function parsePaxRangeText(value: string): { min: number; max: number } | null {
  const trimmed = value.trim();
  if (!trimmed || trimmed === "auto") return null;
  if (trimmed.endsWith("+")) {
    const min = normalizeInt(parseInt(trimmed.replace(/\+$/, ""), 10) || 1, 1);
    return { min, max: Math.max(min, min) };
  }
  const [a, b] = trimmed.split("-").map((x) => parseInt(x, 10));
  if (Number.isNaN(a)) return null;
  const min = normalizeInt(a, 1);
  const max = Number.isNaN(b) ? min : Math.max(min, normalizeInt(b, min));
  return { min, max };
}

/** Parsed { min, max } of an active pax range, else null. */
export function parsePaxRange(draft: QuoteDraft): { min: number; max: number } | null {
  // Brochure bounds are authored in Trip Basics and are always the pricing
  // range, including older drafts which were saved before pax_mode was set.
  // Keep B2B/B2C's explicit Exact mode semantics unchanged.
  if (
    draft.query_type === "Brochure" &&
    Number.isInteger(draft.pax_min) &&
    Number.isInteger(draft.pax_max) &&
    (draft.pax_min ?? 0) >= 1 &&
    (draft.pax_max ?? 0) >= (draft.pax_min ?? 0)
  ) {
    return { min: draft.pax_min!, max: draft.pax_max! };
  }
  if (draft.pax_mode === "exact") return null;
  if (
    (!draft.pax_mode || draft.pax_mode === "range") &&
    Number.isInteger(draft.pax_min) &&
    Number.isInteger(draft.pax_max) &&
    (draft.pax_min ?? 0) >= 1 &&
    (draft.pax_max ?? 0) >= (draft.pax_min ?? 0)
  ) {
    return { min: draft.pax_min!, max: draft.pax_max! };
  }
  const r = draft.pax_range;
  if (!r || r === "auto") return null;
  return parsePaxRangeText(r);
}

/** Pax rows used by quotation costing matrices (not master pricing slabs). */
export function getCostingPaxValues(draft: QuoteDraft): number[] {
  const exactPax =
    (Number.isFinite(draft.adults) ? draft.adults : 0) +
    (Number.isFinite(draft.ss) ? draft.ss : 0) +
    (Array.isArray(draft.children) ? draft.children.length : 0);
  const validRange = (
    min: number | undefined,
    max: number | undefined,
  ): { min: number; max: number } | null =>
    Number.isInteger(min) && Number.isInteger(max) && (min ?? 0) >= 1 && (max ?? 0) >= (min ?? 0)
      ? { min: min!, max: max! }
      : null;

  const expand = (range: { min: number; max: number }): number[] => {
    const values: number[] = [];
    for (let pax = range.min; pax <= range.max; pax++) values.push(pax);
    return values;
  };

  // A brochure is always costed at each whole Pax value in its configured
  // Trip Basics range. This is deliberately before the shared exact/range
  // branches so legacy brochure drafts cannot fall back to their default 2A.
  if (draft.query_type === "Brochure") {
    const range = validRange(draft.pax_min, draft.pax_max) ?? parsePaxRange(draft);
    if (range) return expand(range);
  }

  if (draft.pax_mode === "range") {
    const range = validRange(draft.pax_min, draft.pax_max) ?? parsePaxRange(draft);
    if (range) return expand(range);
    if (Number.isInteger(exactPax) && exactPax > 0) return [exactPax];
  } else if (draft.pax_mode === "exact") {
    if (Number.isInteger(exactPax) && exactPax > 0) return [exactPax];
  } else {
    // Legacy drafts may have persisted bounds or an older textual range but
    // no mode field. Prefer that explicit range before exact traveller counts.
    const range = validRange(draft.pax_min, draft.pax_max) ?? parsePaxRange(draft);
    if (range) return expand(range);
    if (Number.isInteger(exactPax) && exactPax > 0) return [exactPax];
  }

  // Safe fallback for incomplete legacy drafts; never invent a 1–40 matrix.
  return [1];
}

/** Compact authoritative traveller label for quotation headers and reviews. */
export function quotationPaxLabel(draft: QuoteDraft): string {
  const range = parsePaxRange(draft);
  if (paxRangeActive(draft) && range) return `${range.min}${String.fromCharCode(8211)}${range.max} Pax`;
  if (draft.pax_mode === "range" && range) return `${range.min}–${range.max} Pax`;
  return `${Math.max(1, totalPax(draft))} Pax`;
}

export function deriveTourTypeFromPricingPax(pax: number | null | undefined): "FIT" | "GIT" {
  const pricingPax =
    typeof pax === "number" && Number.isFinite(pax) ? Math.max(1, Math.floor(pax)) : 1;
  return pricingPax <= 5 ? "FIT" : "GIT";
}

// Pricing pax: when a range is active every downstream lookup (guide,
// activities, entrances, misc, transport capacity, hotel room mixes) uses the
// TOP of the range so the quote covers the whole slab.
export function effectivePaxForPricing(draft: QuoteDraft): number {
  const range = parsePaxRange(draft);
  if (range) return Math.max(1, range.max);
  return Math.max(1, totalPax(draft));
}

export function computeOption(draft: QuoteDraft, opt: HotelOption, d: DB): OptionTotals {
  let sglNet = 0,
    dblNet = 0,
    trpNet = 0;
  let sglGst = 0,
    dblGst = 0,
    trpGst = 0;
  let matches = 0,
    missing = 0;

  draft.routing.forEach((day, i) => {
    if (!isAccommodationNightForOption(opt, day)) return;
    const sel = hotelSelectionForDay(opt, day, true);
    if (sel?.no_hotel) return;
    if (!sel) {
      missing++;
      return;
    }
    const date = accommodationNightDate(draft, day, i);
    const plan = planForDay(opt, day.day, pickPlan(d.rate_plans, sel.room_id, sel.meal_plan, date));
    if (!plan) {
      missing++;
      return;
    }
    matches++;
    const dbl = plan.double_rate;
    const sgl = plan.single_rate;
    const trp = dbl + plan.extra_bed_rate;
    sglNet += sgl;
    dblNet += dbl;
    trpNet += trp;
    sglGst += sgl * gstRateFor(sgl);
    dblGst += dbl * gstRateFor(dbl);
    trpGst += trp * gstRateFor(trp);
  });

  const addons = computeAddonsTotal(draft, d);
  const mk = draft.markup_percent / 100;

  const subSgl = sglNet + sglGst + addons;
  const subDbl = dblNet + dblGst + addons;
  const subTrp = trpNet + trpGst + addons;

  const mkSgl = subSgl * mk;
  const mkDbl = subDbl * mk;
  const mkTrp = subTrp * mk;

  const gst5Sgl = (subSgl + mkSgl) * 0.05;
  const gst5Dbl = (subDbl + mkDbl) * 0.05;
  const gst5Trp = (subTrp + mkTrp) * 0.05;

  const grandSgl = subSgl + mkSgl + gst5Sgl;
  const grandDbl = subDbl + mkDbl + gst5Dbl;
  const grandTrp = subTrp + mkTrp + gst5Trp;

  const pax = Math.max(1, effectivePaxForPricing(draft));
  // Per-pax: SGL assumes 1/room, DBL assumes 2/room, TRP assumes 3/room.
  return {
    key: opt.key,
    label: opt.label || opt.key,
    room_net_sgl: sglNet,
    room_net_dbl: dblNet,
    room_net_trp: trpNet,
    gst_rooms_sgl: sglGst,
    gst_rooms_dbl: dblGst,
    gst_rooms_trp: trpGst,
    addons_total: addons,
    markup_sgl: mkSgl,
    markup_dbl: mkDbl,
    markup_trp: mkTrp,
    gst5_sgl: gst5Sgl,
    gst5_dbl: gst5Dbl,
    gst5_trp: gst5Trp,
    grand_sgl: grandSgl,
    grand_dbl: grandDbl,
    grand_trp: grandTrp,
    per_pax_sgl: grandSgl,
    per_pax_dbl: grandDbl / 2,
    per_pax_trp: grandTrp / 3,
    rate_matches: matches,
    rate_missing: missing,
  };
}

// ============================================================
// Per-Person Room Allocation (Step 15 optional mode)
// ============================================================
import type { PersonAllocation, PersonRoomType } from "./types";

export interface PersonDayCost {
  net: number; // person share of the room tariff for this night
  gst: number; // GST amount at slab based on effective room tariff
}

// Compute a single person's share for a single day given the resolved plan.
export function computePersonDayCost(
  room_type: PersonRoomType,
  plan: {
    single_rate: number;
    double_rate: number;
    extra_bed_rate: number;
    cwb_rate?: number | null;
    quad_rate?: number | null;
  },
): PersonDayCost {
  const sgl = plan.single_rate || 0;
  const dbl = plan.double_rate || 0;
  const eb = plan.extra_bed_rate || 0;
  const cwb = (plan as { cwb_rate?: number }).cwb_rate || 0;
  const trpTariff = dbl + eb;
  const quadTariff = (plan as { quad_rate?: number | null }).quad_rate || dbl + eb * 2;
  switch (room_type) {
    case "single":
      return { net: sgl, gst: sgl * gstRateFor(sgl) };
    case "double":
      return { net: dbl / 2, gst: (dbl / 2) * gstRateFor(dbl) };
    case "triple":
      return { net: trpTariff / 3, gst: (trpTariff / 3) * gstRateFor(trpTariff) };
    case "quad":
      return { net: quadTariff / 4, gst: (quadTariff / 4) * gstRateFor(quadTariff) };
    case "extra_bed":
      return { net: eb, gst: eb * gstRateFor(eb) };
    case "cwb":
      return { net: cwb, gst: cwb * gstRateFor(cwb) };
    default:
      return { net: 0, gst: 0 };
  }
}

export interface PersonOptionTotal {
  person_id: number;
  label: string;
  room_type: PersonRoomType;
  sharing_with: number[];
  room_net: number; // sum across nights
  room_gst: number;
  room_total: number; // room_net + room_gst
  shared_addons: number; // add-ons split equally
  markup: number; // markup% on (room_total + shared_addons)
  gst5: number; // 5% on markup
  grand_total: number;
}

export function optionUsesCustomAllocation(opt: HotelOption): boolean {
  return !!(opt.use_custom_allocation && opt.pax_allocations && opt.pax_allocations.length);
}

// Roll up per-person totals for an option (custom-allocation mode).
export function computePersonTotals(
  draft: import("./types").QuoteDraft,
  opt: HotelOption,
  d: import("@/lib/mock-store").DB,
): PersonOptionTotal[] {
  const allocs = opt.pax_allocations ?? [];
  if (!allocs.length) return [];
  const totPax = Math.max(1, effectivePaxForPricing(draft));
  const addons = computeAddonsTotal(draft, d);
  const sharedPer = addons / totPax;
  const mk = (draft.markup_percent || 0) / 100;

  // Pre-resolve day plans for this option
  const dayPlans = draft.routing.map((day, i) => {
    if (!isAccommodationNightForOption(opt, day)) return null;
    const sel = hotelSelectionForDay(opt, day, true);
    if (sel?.no_hotel) return null;
    if (!sel) return null;
    const date = accommodationNightDate(draft, day, i);
    return planForDay(
      opt,
      day.day,
      findRatePlan(d.rate_plans, sel.room_id, sel.meal_plan, date, opt.category),
    );
  });

  return allocs.map((p) => {
    let net = 0,
      gst = 0;
    dayPlans.forEach((plan) => {
      if (!plan) return;
      const c = computePersonDayCost(p.room_type, plan);
      net += c.net;
      gst += c.gst;
    });
    const room_total = net + gst;
    const markup = (room_total + sharedPer) * mk;
    const gst5 = markup * 0.05;
    const grand_total = room_total + sharedPer + markup + gst5;
    return {
      person_id: p.person_id,
      label: p.label,
      room_type: p.room_type,
      sharing_with: p.sharing_with ?? [],
      room_net: net,
      room_gst: gst,
      room_total,
      shared_addons: sharedPer,
      markup,
      gst5,
      grand_total,
    };
  });
}

export function personRoomTypeLabel(t: PersonRoomType, sharing_with: number[] = []): string {
  switch (t) {
    case "single":
      return "Single Room";
    case "double":
      return sharing_with.length ? `Double (shared)` : "Double";
    case "triple":
      return "Triple Sharing";
    case "quad":
      return "Quad Sharing";
    case "extra_bed":
      return "Extra Bed";
    case "cwb":
      return "Child With Bed";
  }
}

// Build default allocations for N pax (all double sharing pairs).
export function defaultAllocations(count: number): PersonAllocation[] {
  const list: PersonAllocation[] = [];
  for (let i = 1; i <= count; i++) {
    list.push({ person_id: i, label: `Person ${i}`, room_type: "double", sharing_with: [] });
  }
  // pair up consecutive persons
  for (let i = 0; i + 1 < list.length; i += 2) {
    list[i].sharing_with = [list[i + 1].person_id];
    list[i + 1].sharing_with = [list[i].person_id];
  }
  // if odd, last person becomes single
  if (list.length % 2 === 1) {
    const last = list[list.length - 1];
    last.room_type = "single";
    last.sharing_with = [];
  }
  return list;
}

export function presetAllSingle(count: number): PersonAllocation[] {
  return Array.from({ length: count }, (_, i) => ({
    person_id: i + 1,
    label: `Person ${i + 1}`,
    room_type: "single" as PersonRoomType,
    sharing_with: [],
  }));
}

export function presetAllDouble(count: number): PersonAllocation[] {
  return defaultAllocations(count);
}

export function presetOneSingleRestDouble(count: number): PersonAllocation[] {
  if (count <= 0) return [];
  const list: PersonAllocation[] = [
    { person_id: 1, label: "Person 1", room_type: "single", sharing_with: [] },
  ];
  for (let i = 2; i <= count; i++) {
    list.push({ person_id: i, label: `Person ${i}`, room_type: "double", sharing_with: [] });
  }
  for (let i = 1; i + 1 < list.length; i += 2) {
    list[i].sharing_with = [list[i + 1].person_id];
    list[i + 1].sharing_with = [list[i].person_id];
  }
  if ((count - 1) % 2 === 1) {
    const last = list[list.length - 1];
    last.room_type = "single";
    last.sharing_with = [];
  }
  return list;
}

// Reconcile stored allocations with the current pax count.
export function normalizeAllocations(
  allocs: PersonAllocation[] | undefined,
  count: number,
): PersonAllocation[] {
  const src = allocs ?? [];
  if (src.length === count) return src;
  if (src.length < count) {
    const out = [...src];
    for (let i = src.length + 1; i <= count; i++) {
      out.push({ person_id: i, label: `Person ${i}`, room_type: "double", sharing_with: [] });
    }
    return out;
  }
  // Trim extras and remove stale sharing references
  const kept = src.slice(0, count);
  const validIds = new Set(kept.map((p) => p.person_id));
  return kept.map((p) => ({ ...p, sharing_with: p.sharing_with.filter((id) => validIds.has(id)) }));
}

// Look-up per-night room rates for the option (used by preview).

export interface OptionRateLookup {
  perNight: {
    sgl: number;
    dbl: number;
    extra_bed: number;
    cwb: number;
    date: string;
    city_id: string;
  }[];
  missing: number;
  nights: number;
}
export function lookupOptionNightlyRates(
  draft: import("./types").QuoteDraft,
  opt: HotelOption,
  d: import("@/lib/mock-store").DB,
): OptionRateLookup {
  const perNight: OptionRateLookup["perNight"] = [];
  let missing = 0;
  draft.routing.forEach((day, i) => {
    if (!isAccommodationNightForOption(opt, day)) return;
    const sel = hotelSelectionForDay(opt, day, true);
    if (sel?.no_hotel) return;
    if (!sel) {
      missing++;
      return;
    }
    const date = accommodationNightDate(draft, day, i);
    const plan = planForDay(
      opt,
      day.day,
      findRatePlan(d.rate_plans, sel.room_id, sel.meal_plan, date, opt.category),
    );
    if (!plan) {
      missing++;
      return;
    }
    perNight.push({
      sgl: plan.single_rate,
      dbl: plan.double_rate,
      extra_bed: plan.extra_bed_rate,
      cwb: (plan as { cwb_rate?: number }).cwb_rate || 0,
      date,
      city_id: day.city_id,
    });
  });
  return { perNight, missing, nights: perNight.length };
}

// ============================================================
// Group (GIT) Costing — 6+ pax
// ============================================================
import type { GroupRoomMix } from "./types";

export function isGroupTour(draft: import("./types").QuoteDraft): boolean {
  return draft.tour_type === "GIT" || effectivePaxForPricing(draft) >= 6;
}

export function autoDoubleMix(pax: number): GroupRoomMix {
  const double = Math.floor(pax / 2);
  const single = pax % 2;
  return { double, triple: 0, single };
}

export function autoTripleMix(pax: number): GroupRoomMix {
  const triple = Math.floor(pax / 3);
  const rem = pax % 3;
  const double = rem === 2 ? 1 : 0;
  const single = rem === 1 ? 1 : 0;
  return { double, triple, single };
}

export function mixCoversPax(mix: GroupRoomMix): number {
  return mix.double * 2 + mix.triple * 3 + mix.single;
}

export interface GroupOptionTotals {
  key: string;
  label: string;
  mix: GroupRoomMix;
  pax_covered: number;
  room_net: number;
  room_gst: number;
  addons_total: number;
  markup: number;
  gst5: number;
  grand_total: number;
  per_person: number;
  rate_missing: number;
}

// Compute group totals for one hotel option given a room mix.
export function computeGroupOption(
  draft: import("./types").QuoteDraft,
  opt: HotelOption,
  d: import("@/lib/mock-store").DB,
  mix: GroupRoomMix,
): GroupOptionTotals {
  let roomNet = 0,
    roomGst = 0,
    missing = 0;
  draft.routing.forEach((day, i) => {
    if (!isAccommodationNightForOption(opt, day)) return;
    const sel = hotelSelectionForDay(opt, day, true);
    if (sel?.no_hotel) return;
    if (!sel) {
      missing++;
      return;
    }
    const date = accommodationNightDate(draft, day, i);
    const plan = planForDay(
      opt,
      day.day,
      findRatePlan(d.rate_plans, sel.room_id, sel.meal_plan, date, opt.category),
    );
    if (!plan) {
      missing++;
      return;
    }
    const sgl = plan.single_rate;
    const dbl = plan.double_rate;
    const trp = dbl + plan.extra_bed_rate;
    // Each room's tariff drives its own GST slab.
    const nightNet = mix.double * dbl + mix.triple * trp + mix.single * sgl;
    const nightGst =
      mix.double * dbl * gstRateFor(dbl) +
      mix.triple * trp * gstRateFor(trp) +
      mix.single * sgl * gstRateFor(sgl);
    roomNet += nightNet;
    roomGst += nightGst;
  });

  const addons = computeAddonsTotal(draft, d);
  const mk = (draft.markup_percent || 0) / 100;
  const sub = roomNet + roomGst + addons;
  const markup = sub * mk;
  const gst5 = (sub + markup) * 0.05;
  const grand = sub + markup + gst5;
  const covered = mixCoversPax(mix);
  const perPerson = covered > 0 ? grand / covered : 0;

  return {
    key: opt.key,
    label: opt.label || opt.key,
    mix,
    pax_covered: covered,
    room_net: roomNet,
    room_gst: roomGst,
    addons_total: addons,
    markup,
    gst5,
    grand_total: grand,
    per_person: perPerson,
    rate_missing: missing,
  };
}

export function mixLabel(mix: GroupRoomMix): string {
  const parts: string[] = [];
  if (mix.double) parts.push(`${mix.double} Double`);
  if (mix.triple) parts.push(`${mix.triple} Triple`);
  if (mix.single) parts.push(`${mix.single} Single`);
  return parts.join(" + ") || "No rooms";
}

// ============================================================
// Standard allocation pattern — repeating 1 Single, 2 Double, 3 Triple
// ============================================================
export function presetStandardPattern(count: number): PersonAllocation[] {
  const list: PersonAllocation[] = Array.from({ length: count }, (_, i) => ({
    person_id: i + 1,
    label: `Person ${i + 1}`,
    room_type: "single" as PersonRoomType,
    sharing_with: [] as number[],
  }));
  const cycle: { type: PersonRoomType; size: number }[] = [
    { type: "single", size: 1 },
    { type: "double", size: 2 },
    { type: "triple", size: 3 },
  ];
  let idx = 0;
  let c = 0;
  while (idx < count) {
    let { type, size } = cycle[c % cycle.length];
    c++;
    const remaining = count - idx;
    if (size > remaining) {
      size = remaining;
      type = size === 1 ? "single" : size === 2 ? "double" : "triple";
    }
    const group = list.slice(idx, idx + size);
    group.forEach((p) => {
      p.room_type = type;
      p.sharing_with = group.filter((o) => o.person_id !== p.person_id).map((o) => o.person_id);
    });
    idx += size;
  }
  return list;
}

// ============================================================
// Dynamic (day-by-day) room mix costing
// ============================================================
import type { DayRoomMix } from "./types";

export function dayMixCoversPax(mix: DayRoomMix): number {
  return mix.single + mix.double * 2 + mix.triple * 3 + mix.quad * 4;
}

export function defaultDayMix(pax: number): DayRoomMix {
  const double = Math.floor(pax / 2);
  return { single: pax % 2, double, triple: 0, quad: 0 };
}

export interface DynamicDayCost {
  day: number;
  city_id: string;
  mix: DayRoomMix;
  net: number;
  gst: number;
  missing: boolean;
}

export function computeDynamicOption(
  draft: import("./types").QuoteDraft,
  opt: HotelOption,
  d: import("@/lib/mock-store").DB,
): { days: DynamicDayCost[]; room_net: number; room_gst: number } {
  const days: DynamicDayCost[] = [];
  let net = 0,
    gst = 0;
  draft.routing.forEach((day, i) => {
    if (!isAccommodationNightForOption(opt, day)) return;
    const mix =
      draft.day_room_mix?.[day.day] ?? defaultDayMix(Math.max(1, effectivePaxForPricing(draft)));
    const sel = hotelSelectionForDay(opt, day, true);
    if (sel?.no_hotel) return;
    const date = accommodationNightDate(draft, day, i);
    const plan = sel
      ? planForDay(
          opt,
          day.day,
          findRatePlan(d.rate_plans, sel.room_id, sel.meal_plan, date, opt.category),
        )
      : null;
    if (!plan) {
      days.push({
        day: day.day,
        city_id: sel?.city_id || day.city_id,
        mix,
        net: 0,
        gst: 0,
        missing: true,
      });
      return;
    }
    const sgl = plan.single_rate;
    const dbl = plan.double_rate;
    const trp = dbl + plan.extra_bed_rate;
    const quad = (plan as { quad_rate?: number | null }).quad_rate || dbl + plan.extra_bed_rate * 2;
    const dNet = mix.single * sgl + mix.double * dbl + mix.triple * trp + mix.quad * quad;
    const dGst =
      mix.single * sgl * gstRateFor(sgl) +
      mix.double * dbl * gstRateFor(dbl) +
      mix.triple * trp * gstRateFor(trp) +
      mix.quad * quad * gstRateFor(quad);
    net += dNet;
    gst += dGst;
    days.push({
      day: day.day,
      city_id: sel?.city_id || day.city_id,
      mix,
      net: dNet,
      gst: dGst,
      missing: false,
    });
  });
  return { days, room_net: net, room_gst: gst };
}
