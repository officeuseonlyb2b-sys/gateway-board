import assert from "node:assert/strict";
import { portalPublishReadiness } from "../src/lib/portal-push-readiness";

const first = portalPublishReadiness({
  hasProgramme: false, itineraryValidation: [
    "Itinerary code is required.",
    "Select a valid canonical Programme.",
    "Overview is required.",
    "A package banner image is required.",
  ],
  hasPricingVersion: false, pricingStatus: undefined,
  pricingValidationErrors: [], pricingEligible: false, snapshotStatus: undefined,
});
assert.equal(first.canPublish, false);
assert.equal(first.blockedCount, 4);
assert.equal(first.nextStage?.key, "programme");
assert.match(first.stages[1].explanation, /Overview is required/);
assert.match(first.stages[2].explanation, /reference-only/);
const linked = portalPublishReadiness({
  hasProgramme: true, itineraryValidation: [],
  hasPricingVersion: true, pricingStatus: "Ready for Review",
  pricingValidationErrors: [], pricingEligible: true, snapshotStatus: "Pending",
});
assert.equal(linked.blockedCount, 1);
assert.equal(linked.nextStage?.key, "approval");
assert.equal(linked.canPublish, false);
const full = portalPublishReadiness({
  hasProgramme: true, itineraryValidation: [],
  hasPricingVersion: true, pricingStatus: "Ready for Review",
  pricingValidationErrors: [], pricingEligible: true, snapshotStatus: "Approved",
});
assert.equal(full.canPublish, true);
assert.equal(full.blockedCount, 0);
assert(!full.nextStage);
const bad = portalPublishReadiness({
  hasProgramme: true, itineraryValidation: [],
  hasPricingVersion: true, pricingStatus: "Published",
  pricingValidationErrors: ["Invalid supplier rate"], pricingEligible: true, snapshotStatus: "Approved",
});
assert.equal(bad.canPublish, false, "Bad price rows must never unlock publication.");
const wrongQuote = portalPublishReadiness({
  hasProgramme: true, itineraryValidation: [],
  hasPricingVersion: true, pricingStatus: "Published",
  pricingValidationErrors: [], pricingEligible: false, snapshotStatus: "Approved",
});
assert.equal(wrongQuote.canPublish, false, "Incorrect Brochure/Programme linkage must not bypass the guard.");
console.log("PASS: Push to Portal is actionable while blocked, exact readiness explains missing steps, and actual publishing still requires all approvals.");
