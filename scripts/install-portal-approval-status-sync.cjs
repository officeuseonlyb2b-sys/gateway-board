/**
 * Backup-safe, narrow CRM Itinerary Builder fix.
 * The authoritative review endpoint already approves the price snapshot, but
 * the UI's approval-queue handler did not update the current itinerary status.
 * Existing 276 saved rates, PDF, Programme and unrelated CRM customizations
 * must survive byte-for-byte.
 *
 * Preflight (NO WRITE):
 *   CRM_PORTAL_APPROVAL_STATUS_PREFLIGHT_ONLY=1 node scripts/install-portal-approval-status-sync.cjs
 * Apply:
 *   node scripts/install-portal-approval-status-sync.cjs
 */
const fs = require("node:fs");
const cp = require("node:child_process");

const path = "src/routes/_authenticated/brochures/itineraries.tsx";
const branch = "origin/fix/real-3page-pdf-autofill-20261209";
const start = "  const approveQueueSnapshot = async () => {\n";
const end = "  const uploadBanner = async (file?: File) => {\n";
const normalize = (s) => s.replace(/\r\n/g, "\n");
const occurrences = (s, token) => s.split(token).length - 1;
const section = (s, label) => {
  if (occurrences(s, start) !== 1 || occurrences(s, end) !== 1) {
    throw Error("STOP: " + label + " reviewer callback anchors differ from approved CRM source");
  }
  const a = s.indexOf(start), b = s.indexOf(end, a + start.length);
  if (b <= a) throw Error("STOP: reviewer callback structure changed");
  return s.slice(a, b);
};
if (!fs.existsSync(path)) throw Error("STOP: Run in the real CRM feature checkout");
const official = normalize(cp.execFileSync("git", ["show", branch + ":" + path], {encoding:"utf8", maxBuffer:15*1024*1024}));
const expected = section(official, "remote");
const original = normalize(fs.readFileSync(path, "utf8"));
const current = section(original, "local");
const old = "  const approveQueueSnapshot = async () => {\n    if (!queueSnapshot?.id) return;\n    try { await approvePortalBrochureSnapshot(queueSnapshot.id, verificationMethod, attestationReference, reviewerRemarks); setApprovalQueue((items) => items.filter((item) => item.id !== queueSnapshot.id)); setQueueSnapshot(null); toast.success(\"Authoritative snapshot independently approved.\"); }\n    catch (error) { toast.error(error instanceof Error ? error.message : \"Snapshot approval failed.\"); }\n  };\n";
if (!expected.includes("const server = await approvePortalBrochureSnapshot(snapshotId") ||
    !expected.includes("current.portalSnapshot?.id === server.id") ||
    !expected.includes("await saveItinerary(updated)"))
  throw Error("STOP: remote approval handler does not meet server receipt/identity/persistence contract");
if (!original.includes("listPortalBrochureApprovalQueue()") ||
    !original.includes('record.portalSnapshot?.status !== "Approved"') ||
    !original.includes("approvePortalBrochureSnapshot"))
  throw Error("STOP: local Brochure approval and publication integrity guards missing");
let next = original;
if (current === expected) {
  console.log("PASS: Local CRM already has server-confirmed approval status sync.");
} else if (current === old) {
  next = original.replace(current, expected);
} else {
  throw Error("STOP: Local reviewer callback has independent modifications; no CRM files changed.");
}
if (process.env.CRM_PORTAL_APPROVAL_STATUS_PREFLIGHT_ONLY === "1") {
  console.log("PASS: NO-WRITE approval status sync preflight; " + (next===original ? "already installed" : "one surgical UI patch needed") + ".");
  process.exit(0);
}
if (next === original) {
  console.log("PASS: No file change necessary.");
  process.exit(0);
}
const stamp = new Date().toISOString().replace(/[^0-9]/g, "").slice(0,14);
const backup = path + ".before-approval-sync-" + stamp + ".bak";
fs.copyFileSync(path, backup);
try {
  fs.writeFileSync(path, next, "utf8");
  const build = cp.spawnSync(process.platform === "win32" ? "npm.cmd" : "npm", ["run", "build:dev"], {
    stdio:"inherit", shell:process.platform === "win32", timeout:180000
  });
  if (build.status !== 0) throw Error("CRM development build failed");
  console.log("PASS: Independent reviewer receipt now synchronizes linked Itinerary approval status.");
  console.log("PASS: Existing CRM Programme, PDF pricing, banner, draft and unrelated code preserved.");
} catch (error) {
  fs.copyFileSync(backup, path);
  console.error("ROLLBACK: CRM reviewer handler restored. " + String(error));
  process.exitCode=1;
}
