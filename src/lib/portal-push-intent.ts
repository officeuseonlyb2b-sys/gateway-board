/** Order of actions for the existing Link/Upload -> Push to Portal workflow.
 * No price re-entry and no implied approval: each step is an actual operation.
 */
export interface PortalPushInput {
  sourcePresent: boolean;
  sourceLinked: boolean;
  verifiedFinalPricing: boolean;
  canLockSavedPricing: boolean;
  contentComplete: boolean;
  snapshotStatus?: "Pending" | "Approved" | "Rejected";
}
export type PortalPushStep = "choose-source" | "link-source" | "lock-pricing" |
  "confirm-pricing" | "complete-content" | "submit-approval" | "check-approval";
export function nextPortalPushStep(input: PortalPushInput): PortalPushStep {
  if (!input.sourcePresent) return "choose-source";
  if (!input.sourceLinked) return "link-source";
  if (!input.verifiedFinalPricing) return input.canLockSavedPricing ? "lock-pricing" : "confirm-pricing";
  if (!input.contentComplete) return "complete-content";
  if (!input.snapshotStatus) return "submit-approval";
  // Always check server approval, including when local state says Approved.
  return "check-approval";
}
