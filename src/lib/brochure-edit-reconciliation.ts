/**
 * Resolve a Brochure Draft editing conflict explicitly, preserving both copies.
 * Never silently replace a local draft or an independently edited CRM Cloud row.
 * The server RPC owns revision checking and permissions.
 */
import { getDraft, mirrorCloudBrochureDraftLocally, type DraftRecord } from "@/lib/drafts-store";
import { withBrochureSaveStage } from "@/lib/brochure-save-stage";
import {
  adoptSharedBrochureCloudBaseline,
  draftContentSignature,
  fetchSharedBrochureDraftById,
  prepareSharedBrochureDraftReconciliation,
  saveSharedBrochureDraftNow,
  type CloudDraftRecord,
} from "@/lib/shared-brochure-cloud";

export type BrochureEditChoice = "cloud" | "local" | "cancel";
export type BrochureResumeResult = "cloud" | "local" | "unchanged" | "cancelled";

export interface BrochureEditDecision {
  cloud: CloudDraftRecord;
  local: DraftRecord;
}

/** Browser prompts are used only for a genuine conflict. Cancel never loses data. */
export function chooseBrochureEditVersion({ cloud, local }: BrochureEditDecision): BrochureEditChoice {
  const message =
    `Brochure Costing: ${cloud.draft_name}\n\n` +
    `This browser and CRM Cloud contain different edits of the SAME draft.\n` +
    `Cloud last modified: ${new Date(cloud.updated_at).toLocaleString("en-IN")}\n` +
    `Browser last modified: ${new Date(local.updated_at).toLocaleString("en-IN")}\n\n` +
    `OK = edit the LATEST CRM CLOUD version (local copy is backed up).\n` +
    `Cancel = see options for your LOCAL version.`;
  if (window.confirm(message)) return "cloud";
  return window.confirm(
    "Keep this browser's LOCAL edits instead?\n\n" +
    "OK = back up BOTH versions and save your local edits as the next CRM Cloud DRAFT revision. " +
    "This requires an unchanged Cloud revision and does not approve or publish prices.\n\n" +
    "Cancel = change nothing."
  ) ? "local" : "cancel";
}

const BACKUP_PREFIX = "emp_brochure_conflict_backup_v1:";
/** Fail closed when the browser cannot durably preserve the version being replaced. */
function backupBrochureCopy(record: DraftRecord, origin: "browser" | "cloud") {
  const timestamp = new Date().toISOString();
  const unique = typeof crypto !== "undefined" && crypto.randomUUID
    ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  const key = `${BACKUP_PREFIX}${record.id}:${timestamp}:${origin}:${unique}`;
  try {
    localStorage.setItem(key, JSON.stringify({ backed_up_at: timestamp, origin, record }));
    if (!localStorage.getItem(key)) throw new Error("Backup readback failed");
  } catch {
    throw new Error(
      "CRM editing stopped: a recoverable backup could not be stored in this browser. " +
      "Use Backup Local Drafts to export your work and free browser storage; neither version was replaced."
    );
  }
}

/**
 * Run before navigating to the Brochure Costing editor on ANY browser.
 * Both choices keep the original draft ID; there is never a duplicate costing.
 */
export async function resumeEditableBrochureDraft(draft: DraftRecord): Promise<BrochureResumeResult> {
  if (draft.wizard_state.query_type !== "Brochure") return "unchanged";
  // Use the actual local version, not the merged Cloud row displayed in the table.
  const local = getDraft(draft.id);
  const cloud = await fetchSharedBrochureDraftById(draft.id);
  if (!cloud) return "unchanged";

  if (!local) {
    if (!mirrorCloudBrochureDraftLocally(cloud)) throw new Error("Could not prepare this CRM Cloud draft for local editing.");
    adoptSharedBrochureCloudBaseline(cloud);
    return "cloud";
  }

  if (draftContentSignature(local) === draftContentSignature(cloud)) {
    adoptSharedBrochureCloudBaseline(cloud);
    return "unchanged";
  }

  const decision = chooseBrochureEditVersion({ cloud, local });
  if (decision === "cancel") return "cancelled";

  // Back up BOTH source versions before any local write or server revision change.
  backupBrochureCopy(local, "browser");
  backupBrochureCopy(cloud, "cloud");
  const fresh = await fetchSharedBrochureDraftById(draft.id);
  if (!fresh || fresh.revision !== cloud.revision || draftContentSignature(fresh) !== draftContentSignature(cloud)) {
    throw new Error("CRM Cloud was updated while choosing a version. Neither copy was replaced; refresh and retry.");
  }
  prepareSharedBrochureDraftReconciliation(draft.id);

  if (decision === "cloud") {
    // Compare with the exact browser version that was backed up.
    if (!mirrorCloudBrochureDraftLocally(fresh, draftContentSignature(local))) {
      throw new Error("This browser draft changed while resolving the conflict. Nothing was overwritten; retry.");
    }
    adoptSharedBrochureCloudBaseline(fresh);
    return "cloud";
  }

  // An edited local costing must be reviewed as a DRAFT, even when its old
  // browser metadata said Final. Never inherit an old Final pricing approval.
  const editable = {
    ...local,
    updated_at: new Date().toISOString(),
    wizard_state: withBrochureSaveStage(local.wizard_state, "draft"),
  };
  const nextRevision = await saveSharedBrochureDraftNow(editable, fresh.revision);
  if (!mirrorCloudBrochureDraftLocally(editable, draftContentSignature(local))) {
    throw new Error("CRM Cloud saved the edited draft, but the browser copy changed. " +
      "Backups were retained. Refresh the CRM Cloud list before editing further.");
  }
  adoptSharedBrochureCloudBaseline({
    ...fresh,
    ...editable,
    revision: nextRevision,
  });
  return "local";
}
