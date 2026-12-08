/**
 * Client-facing explanation of the EXISTING protected publication checks.
 * This does not grant publication authority or bypass the server.
 */
export type PortalPublishStage = {
  key: "programme" | "itinerary" | "pricing" | "approval";
  title: string;
  complete: boolean;
  explanation: string;
};
export type PortalPublishReadinessInput = {
  hasProgramme: boolean;
  itineraryValidation: readonly string[];
  hasPricingVersion: boolean;
  pricingStatus: string | undefined;
  pricingValidationErrors: readonly string[];
  pricingEligible: boolean;
  snapshotStatus: string | undefined;
};
export function portalPublishReadiness(input: PortalPublishReadinessInput) {
  const pricingComplete = input.hasPricingVersion &&
    ["Published", "Ready for Review"].includes(input.pricingStatus || "") &&
    input.pricingValidationErrors.length === 0 &&
    input.pricingEligible;
  const stages: PortalPublishStage[] = [
    {
      key: "programme",
      title: "1. Save & link Programme",
      complete: input.hasProgramme,
      explanation: input.hasProgramme
        ? "Canonical Programme linked."
        : "PDF routes are imported, but not yet a saved canonical Programme. Use Review & Save Routing or select an existing Programme.",
    },
    {
      key: "itinerary",
      title: "2. Complete package content",
      complete: input.itineraryValidation.length === 0,
      explanation: input.itineraryValidation.length
        ? input.itineraryValidation.join(" ")
        : "Required itinerary fields, Overview and Banner are complete.",
    },
    {
      key: "pricing",
      title: "3. Save reviewed Brochure Pricing",
      complete: pricingComplete,
      explanation: !input.hasPricingVersion
        ? "Imported PDF prices are reference-only. Review the original PDF and save an authoritative Brochure Pricing version."
        : input.pricingValidationErrors.length
          ? input.pricingValidationErrors.join(" ")
          : !input.pricingEligible
            ? "Pricing is not linked to this Programme and the server-verified PDF source."
            : !["Published", "Ready for Review"].includes(input.pricingStatus || "")
              ? "Pricing version must be Ready for Review or Published."
              : "Reviewed pricing is linked; missing hotel category prices may remain Price Not Available.",
    },
    {
      key: "approval",
      title: "4. Independent pricing approval",
      complete: input.snapshotStatus === "Approved",
      explanation: input.snapshotStatus === "Approved"
        ? "Server-confirmed Brochure snapshot approved."
        : input.snapshotStatus
          ? "Current snapshot is " + input.snapshotStatus + ". A separate authorised approver must approve it before publication."
          : "No approved server snapshot exists. Submit the reviewed pricing snapshot and have a separate authorised approver verify it.",
    },
  ];
  return {
    stages,
    blockedCount: stages.filter((stage) => !stage.complete).length,
    canPublish: stages.every((stage) => stage.complete),
    nextStage: stages.find((stage) => !stage.complete),
  };
}
