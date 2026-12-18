import { isISOCalendarDate } from "@/lib/format";
import type { QuoteDraft } from "./types";

/** India-local date, independent of UTC midnight. */
export function brochureToday(now = new Date()): string {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(now);
  return ["year", "month", "day"].map((type) => parts.find((part) => part.type === type)?.value).join("-");
}

/** Inclusive business seasons; wildlife uses its own calendar (October–July). */
export function brochureSeasonForRange(from: string, till: string, wildlife = false): "summer" | "winter" | "wildlife" | undefined {
  if (!isISOCalendarDate(from) || !isISOCalendarDate(till) || till < from) return undefined;
  const year = Number(from.slice(0, 4));
  const month = Number(from.slice(5, 7));
  if (wildlife) {
    if (month === 8 || month === 9) return undefined;
    const endYear = month >= 10 ? year + 1 : year;
    return till <= `${endYear}-07-31` ? "wildlife" : undefined;
  }
  if (month >= 4 && month <= 9) return till <= `${year}-09-30` ? "summer" : undefined;
  const endYear = month >= 10 ? year + 1 : year;
  return till <= `${endYear}-03-31` ? "winter" : undefined;
}

/** Selling validity is mandatory only when a Brochure pricing snapshot is published. */
export function brochureSellingValidityError(draft: QuoteDraft): string | undefined {
  if (draft.query_type !== "Brochure") return undefined;
  if (!draft.brochure_validity_from || !draft.brochure_validity_till)
    return "Brochure selling validity: enter both Valid From and Valid Till before saving the final pricing snapshot.";
  if (!isISOCalendarDate(draft.brochure_validity_from) || !isISOCalendarDate(draft.brochure_validity_till))
    return "Brochure selling validity: enter valid calendar dates.";
  if (draft.brochure_validity_from < brochureToday())
    return "Brochure selling validity: Valid From must be today or later.";
  if (draft.brochure_validity_till < draft.brochure_validity_from)
    return "Brochure selling validity: Valid Till must be on or after Valid From.";
  return undefined;
}
