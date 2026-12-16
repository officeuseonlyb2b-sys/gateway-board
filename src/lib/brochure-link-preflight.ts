/** Pure, auditable readiness check for linking a saved Brochure to the Portal.
 * Does not create prices or grant publishing privileges.
 */
export type BrochureLinkIssueKind = "costing" | "content" | "approval";
export interface BrochureLinkIssue { id: string; kind: BrochureLinkIssueKind; message: string }
export interface BrochureLinkInput {
  hasSource: boolean;
  sourceLinked: boolean;
  hasProgramme: boolean;
  hasItinerary: boolean;
  hasFinalQuote: boolean;
  hasPriceScenarios: boolean;
  sourceIsDraft: boolean;
  validSellingDates: boolean;
  sourceHasValidity: boolean;
  pricingProblems: readonly string[];
  contentProblems: readonly string[];
  approvalStatus?: "Pending" | "Approved" | "Rejected";
}
export function brochureLinkPreflight(source: BrochureLinkInput): { issues: BrochureLinkIssue[]; ready: boolean } {
  const issues: BrochureLinkIssue[] = [];
  const add = (id: string, kind: BrochureLinkIssueKind, message: string) => {
    if (!issues.some(issue => issue.id === id)) issues.push({ id, kind, message });
  };
  if (!source.hasSource) add("source", "costing", "Link the original saved Brochure Costing.");
  else if (!source.sourceLinked) add("source", "costing", "Click Link & Auto-fill on this original Brochure; existing data cannot be published until its source identity matches.");
  if (!source.hasProgramme) add("programme", "costing", "Original canonical Programme and exact day-wise routing are not verified. Save/correct the Programme routing in the original costing.");
  if (!source.hasItinerary) add("days", "costing", "Day-wise itinerary is missing or has incomplete routing.");
  if (source.sourceIsDraft) add("final", "costing", "Source is currently a Draft. Save a Final Brochure Costing with an immutable selling-price version.");
  if (!source.hasFinalQuote) add("version", "costing", "Exact server-confirmed Final Brochure Pricing version is not linked. Final status or a calculated preview alone is insufficient.");
  if (!source.hasPriceScenarios) add("prices", "costing", "No verified selling-price scenarios are linked for the saved hotel, transport, occupancy and pax combinations.");
  if (!source.validSellingDates && !source.sourceHasValidity) add("validity", "costing", "Selling validity (start and end dates) is missing or invalid in the original costing.");
  for (const [index, message] of source.pricingProblems.entries())
    add(`price-${index}`, "costing", `Pricing: ${message}`);
  for (const [index, message] of source.contentProblems.entries())
    add(`content-${index}`, "content", message);
  // Direct Portal publication needs verified Final rates, not separate reviewer approval.
  return { issues, ready: issues.length === 0 };
}
