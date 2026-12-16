/** EMP_BROCHURE_STAGE_AND_NO_DUPLICATE_V1
 * Draft/Final is editable Brochure metadata inside the existing wizard_state JSONB.
 * No new DB columns, migration, or loss of existing saved versions.
 */
import type { QuoteDraft } from "@/lib/wizard/types";
import type { DraftRecord } from "@/lib/drafts-store";
import type { SavedQuote } from "@/lib/quotes-store";
import type { BrochureVersion } from "@/lib/brochures-store";
export type BrochureSaveStage = "draft" | "final";
export type CloudFinalPricingSnapshot = {
  schemaVersion: 1;
  serverPersisted: true;
  savedAt: string;
  quote: SavedQuote;
  brochure: BrochureVersion;
};
type StagedBrochure = QuoteDraft & {
  emp_brochure_save_stage?: BrochureSaveStage;
  emp_final_pricing_snapshot?: CloudFinalPricingSnapshot;
};
export function cloudFinalPricingSnapshot(state: QuoteDraft): CloudFinalPricingSnapshot | undefined {
  return (state as StagedBrochure).emp_final_pricing_snapshot;
}
/** Called only after the protected server confirms the immutable source snapshot. */
export function withVerifiedFinalPricing(state: QuoteDraft, quote: SavedQuote, brochure: BrochureVersion): QuoteDraft {
  return { ...state, emp_brochure_save_stage: "final", emp_final_pricing_snapshot: {
    schemaVersion: 1, serverPersisted: true, savedAt: new Date().toISOString(), quote, brochure,
  } } as StagedBrochure;
}

export function brochureSaveStage(record: Pick<DraftRecord, "wizard_state">): BrochureSaveStage {
  return (record.wizard_state as StagedBrochure).emp_brochure_save_stage === "final" ? "final" : "draft";
}
export function withBrochureSaveStage(state: QuoteDraft, stage: BrochureSaveStage): QuoteDraft {
  if (state.query_type !== "Brochure") return state;
  // Editing a final Brochure must never keep a stale attached selling-price snapshot.
  return stage === "draft"
    ? { ...state, emp_brochure_save_stage: "draft", emp_final_pricing_snapshot: undefined } as StagedBrochure
    : { ...state, emp_brochure_save_stage: "final" } as StagedBrochure;
}
/** Only compare actual editable costing content; ignore transient save/navigation markers. */
export function sameBrochureCosting(a: QuoteDraft, b: QuoteDraft): boolean {
  if (a.query_type !== "Brochure" || b.query_type !== "Brochure") return false;
  const clean = (x: QuoteDraft): string => {
    const clone = JSON.parse(JSON.stringify(x)) as Record<string, unknown>;
    for (const key of ["updated_at", "created_at", "step", "emp_brochure_save_stage", "emp_final_pricing_snapshot", "intended_version", "revision_of_quote_id", "revision_of_quote_number"]) delete clone[key];
    // A no-dates Brochure snapshot intentionally strips latent calendar dates.
    if (clone.has_dates === false) {
      clone.start_date = "";
      if (Array.isArray(clone.routing)) clone.routing = clone.routing.map((row: Record<string, unknown>) => ({...row, date: ""}));
    }
    // Canonical keys avoid false mismatches after JSON serialization or migrations.
    const canonical = (x: unknown): unknown => Array.isArray(x) ? x.map(canonical) :
      x && typeof x === "object" ? Object.fromEntries(Object.entries(x as Record<string,unknown>).sort(([a],[b])=>a.localeCompare(b)).map(([k,v])=>[k,canonical(v)])) : x;
    return JSON.stringify(canonical(clone));
  };
  return clean(a) === clean(b);
}
/** Identity is the existing programme + human named costing; never group by title alone. */
export function brochureCostingKey(record: Pick<DraftRecord,"draft_name"|"wizard_state">): string {
  const state=record.wizard_state;
  const programme=state.program_id?.trim();
  const label=record.draft_name.trim().toLocaleLowerCase();
  return programme ? "programme:"+programme+"|costing:"+label : "";
}
