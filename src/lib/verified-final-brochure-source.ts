import type { QuoteDraft } from "@/lib/wizard/types";
import type { SavedQuote, SavedRateSheetRow } from "@/lib/quotes-store";
import type { BrochureVersion, BrochureScenario } from "@/lib/brochures-store";
import { brochureSaveStage, cloudFinalPricingSnapshot, sameBrochureCosting } from "@/lib/brochure-save-stage";

export type VerifiedFinalPricing = { quote: SavedQuote; brochure: BrochureVersion };
export type FinalEvidenceResolution = { ok: true; source: VerifiedFinalPricing } | { ok: false; reason: string };

/** Price parity is a strict comparison against the SAVED selling-rate rows, not recomputation. */
export function savedScenarioMatchesRateRow(scenario: BrochureScenario, rows: readonly SavedRateSheetRow[]): boolean {
  const rateField: Record<string, "single" | "double" | "triple" | "quad"> = {
    "Single Sharing": "single", "Twin Sharing": "double", "Triple Sharing": "triple", "Quad Sharing": "quad",
  };
  const key = rateField[scenario.occupancy];
  if (!key || !Number.isFinite(scenario.price_per_person) || scenario.price_per_person <= 0) return false;
  return rows.some(row => row.option_key === scenario.accommodation_option_id &&
    row.option_label === scenario.hotel_category && row.pax === scenario.pax &&
    row.vehicle === scenario.transport &&
    (row.transport_variation_id || "") === (scenario.transport_variation_id || "") &&
    (row.brochure_validity_from || "") === (scenario.validity_from || "") &&
    (row.brochure_validity_till || "") === (scenario.validity_till || "") &&
    row[key] === scenario.price_per_person &&
    scenario.currency === "INR" && scenario.group_total === scenario.price_per_person * scenario.pax);
}

export function verifyFinalBrochureSource(
  state: QuoteDraft,
  source: VerifiedFinalPricing | undefined,
): FinalEvidenceResolution {
  if (state.query_type !== "Brochure" || brochureSaveStage({ wizard_state: state }) !== "final")
    return { ok: false, reason: "The Brochure is not currently Final." };
  if (!source) return { ok: false, reason: "CRM Cloud Final has no immutable selling-price snapshot. Recover the original quote/PDF to preserve historical rates. Re-finalizing would create a NEW price version using current rates; review it before approval." };
  const { quote, brochure } = source;
  if (quote.costing_complete !== true || quote.status === "Void" || quote.status === "Superseded" ||
      quote.draft_snapshot?.query_type !== "Brochure" ||
      !sameBrochureCosting(state, quote.draft_snapshot))
    return { ok: false, reason: "The Final Costing does not match the currently saved Brochure content." };
  if (!state.program_id || quote.brochure_source?.programme_id !== state.program_id ||
      brochure.programme_id !== state.program_id || !brochure.route_fingerprint ||
      brochure.source_quote_id !== quote.id || !quote.content_hash ||
      brochure.source_quote_hash !== quote.content_hash ||
      !["Ready for Review", "Published"].includes(brochure.status) || brochure.validation_errors.length)
    return { ok: false, reason: "Saved Quote, Programme, Brochure version or source hash do not match." };
  if (!quote.rate_sheet_rows?.length || !brochure.scenarios.length ||
      !brochure.scenarios.every(s => savedScenarioMatchesRateRow(s, quote.rate_sheet_rows || [])))
    return { ok: false, reason: "Saved Final Pricing rows and Brochure selling-price matrix do not match exactly." };
  return { ok: true, source };
}

/** An old CRM Cloud Final badge is not proof of an immutable priced snapshot. */
export function resolveCloudFinalPricing(state: QuoteDraft): FinalEvidenceResolution {
  const evidence = cloudFinalPricingSnapshot(state);
  if (!evidence || evidence.schemaVersion !== 1 || evidence.serverPersisted !== true)
    return verifyFinalBrochureSource(state, undefined);
  return verifyFinalBrochureSource(state, { quote: evidence.quote, brochure: evidence.brochure });
}
