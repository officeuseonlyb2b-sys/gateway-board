import assert from "node:assert/strict";
import {
  isPortalSubmissionId,
  normalizePortalQueryForm,
  portalAgentProfile,
  portalQueryRow,
} from "../supabase/functions/_shared/portal-query.ts";

const submissionId = "3b241101-e2bb-4255-8caf-4136c566a962";
assert.equal(isPortalSubmissionId(submissionId), true);
assert.equal(isPortalSubmissionId("not-a-submission-id"), false);

const valid = normalizePortalQueryForm({
  marketRegion: "Inbound - UK", queryType: "Regular Tour Package - FIT", queryFor: "Package",
  sourceType: "Agent", contactPerson: "Portal Contact", contactNumber: "9999999999", emailId: "contact@example.test",
  conversationMedium: "Email", costingBasis: "FIT", paxMode: "exact", adults: "2", children: "1", singleSharing: "0",
  childAges: ["8"], destination: "bhopal", programmeSlug: "mp-heritage", notes: "Vegetarian meals",
  bottomLineRate: "12000", topLineRate: "15000",
});
assert.ok(valid.form, valid.error);
assert.equal(normalizePortalQueryForm({ ...valid.form, paxMode: "range", minPax: "5", maxPax: "2" }).error, "Enter a valid minimum and maximum traveller count.");
assert.equal(normalizePortalQueryForm({ ...valid.form, tourStartDate: "2026-06-20", tourEndDate: "2026-06-19" }).error, "Tour end date cannot be earlier than the start date.");

const profile = portalAgentProfile({
  email: "agent@example.test",
  user_metadata: { first_name: "Asha", last_name: "Sharma", agency_name: "Test Travel", phone: "9999999999", city: "Bhopal" },
});
assert.deepEqual(profile, { name: "Asha Sharma", agency: "Test Travel", email: "agent@example.test", phone: "9999999999", city: "Bhopal" });

const row = portalQueryRow({
  recordId: `portal-query:user-1:${submissionId}`,
  queryId: "QRY-1612-1000",
  agentId: "agent-1",
  authUserId: "user-1",
  submittedAt: "2026-12-16T08:00:00.000Z",
  profile,
  form: valid.form!,
});
assert.equal(row.owner, "");
assert.equal(row.stage, "New");
assert.equal(row.data.assignment_status, "Awaiting Assignment");
assert.equal(row.data.customer, "Test Travel");
assert.equal(row.data.pax, 3);
assert.deepEqual(row.data.lifecycle, [{ label: "New", at: "2026-12-16T08:00:00.000Z" }]);
assert.equal(row.data.portal_auth_user_id, "user-1");
console.log("portal submit-query contract tests passed");

