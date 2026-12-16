/**
 * Enchanting MP CRM — shared brochure drafts (STAGING V1).
 * No direct INSERT/UPDATE/DELETE grants. Every write uses authenticated,
 * employee-authorised, optimistic-revision RPCs installed separately.
 */
import { useSyncExternalStore } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { supabase } from "@/integrations/supabase/client";
import type { DraftRecord } from "@/lib/drafts-store";
import { brochureCostingKey, sameBrochureCosting } from "@/lib/brochure-save-stage";
// EMP_BROCHURE_STAGE_AND_NO_DUPLICATE_V1

const client = supabase as unknown as SupabaseClient;
const TABLE = "crm_shared_brochure_drafts";
export type CloudDraftSyncStatus = "saving" | "synced" | "conflict" | "failed";
export type CloudDraftRecord = DraftRecord & {
  revision: number;
  created_by_name: string;
  last_edited_by_name: string;
};

type RawRow = {
  id: string;
  draft_name: string;
  wizard_state: DraftRecord["wizard_state"];
  last_step: number;
  created_at: string;
  updated_at: string;
  revision: number;
  created_by_name: string;
  last_edited_by_name: string;
};
type PendingSave = { next: DraftRecord; before?: DraftRecord };
const knownRevision = new Map<string, number>();
const baseline = new Map<string, string>();
const ownSave = new Set<string>();
const queued = new Map<string, PendingSave>();
const running = new Set<string>();
const timers = new Map<string, ReturnType<typeof setTimeout>>();
const listeners = new Set<() => void>();
const emptyStatus: Readonly<Record<string, CloudDraftSyncStatus>> = Object.freeze({});
let statusSnapshot: Readonly<Record<string, CloudDraftSyncStatus>> = emptyStatus;

function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === "object") {
    const record = value as Record<string, unknown>;
    return Object.fromEntries(Object.keys(record).sort().map((key) => [key, canonical(record[key])]));
  }
  return value;
}
export function draftContentSignature(d: Pick<DraftRecord, "draft_name" | "last_step" | "wizard_state">): string {
  return JSON.stringify(canonical({ draft_name: d.draft_name, last_step: d.last_step, wizard_state: d.wizard_state }));
}
function setStatus(id: string, state: CloudDraftSyncStatus) {
  statusSnapshot = { ...statusSnapshot, [id]: state };
  listeners.forEach((fn) => fn());
}
export function useSharedBrochureSyncStatuses() {
  return useSyncExternalStore(
    (listener) => { listeners.add(listener); return () => { listeners.delete(listener); }; },
    () => statusSnapshot,
    () => emptyStatus,
  );
}
function normalizeRow(row: RawRow): CloudDraftRecord {
  return {
    id: row.id,
    draft_name: row.draft_name,
    wizard_state: row.wizard_state,
    last_step: row.last_step,
    created_at: row.created_at,
    updated_at: row.updated_at,
    revision: row.revision,
    created_by_name: row.created_by_name,
    last_edited_by_name: row.last_edited_by_name,
  };
}
function registerBaseline(row: CloudDraftRecord) {
  // Never refresh the optimistic revision behind an open, edited browser copy:
  // another device may have changed the cloud record.
  if (!knownRevision.has(row.id) && !running.has(row.id) && !queued.has(row.id)) {
    knownRevision.set(row.id, row.revision);
    baseline.set(row.id, draftContentSignature(row));
  }
}
export async function fetchSharedBrochureDrafts(): Promise<CloudDraftRecord[]> {
  const { data, error } = await client.from(TABLE)
    .select("id,draft_name,wizard_state,last_step,created_at,updated_at,revision,created_by_name,last_edited_by_name")
    .order("updated_at", { ascending: false }).limit(500);
  if (error) throw new Error(`CRM Cloud draft list unavailable: ${error.message}`);
  const items = ((data ?? []) as RawRow[]).filter((row) => row.wizard_state?.query_type === "Brochure").map(normalizeRow);
  items.forEach(registerBaseline);
  return items;
}


export async function fetchSharedBrochureDraftById(id: string): Promise<CloudDraftRecord | null> {
  const { data, error } = await client.from(TABLE)
    .select("id,draft_name,wizard_state,last_step,created_at,updated_at,revision,created_by_name,last_edited_by_name")
    .eq("id", id).maybeSingle();
  if (error) throw new Error(`CRM Cloud draft lookup unavailable: ${error.message}`);
  if (!data) return null;
  const row = normalizeRow(data as RawRow);
  if (row.wizard_state?.query_type !== "Brochure") throw new Error("The selected Cloud row is not a Brochure Costing.");
  return row;
}

/** Stop a queued local write only as part of an explicit, backed-up reconciliation. */
export function prepareSharedBrochureDraftReconciliation(id: string): void {
  if (running.has(id)) throw new Error("A Brochure Cloud save is still running. Retry editing after it finishes.");
  const timer = timers.get(id);
  if (timer) clearTimeout(timer);
  timers.delete(id);
  queued.delete(id);
}

/** Re-arm optimistic autosave with the version the user explicitly chose. */
export function adoptSharedBrochureCloudBaseline(row: CloudDraftRecord): void {
  prepareSharedBrochureDraftReconciliation(row.id);
  knownRevision.set(row.id, row.revision);
  baseline.set(row.id, draftContentSignature(row));
  ownSave.delete(row.id);
  setStatus(row.id, "synced");
}


export class CloudDraftConflict extends Error {
  constructor() { super("This draft was changed or already exists in CRM Cloud. Local data was preserved; review both copies before retrying."); this.name = "CloudDraftConflict"; }
}

async function lookupBaseline(id: string, before: DraftRecord | undefined): Promise<number> {
  const revision = knownRevision.get(id);
  if (revision !== undefined) {
    const expected = baseline.get(id);
    if (!ownSave.has(id) && expected && (!before || draftContentSignature(before) !== expected)) throw new CloudDraftConflict();
    return revision;
  }
  const { data, error } = await client.from(TABLE)
    .select("id,draft_name,wizard_state,last_step,revision")
    .eq("id", id).maybeSingle();
  if (error) throw new Error(`CRM Cloud revision lookup failed: ${error.message}`);
  if (!data) return 0;
  const remote = data as Pick<RawRow, "draft_name" | "last_step" | "wizard_state" | "revision">;
  if (!before || draftContentSignature(remote) !== draftContentSignature(before)) throw new CloudDraftConflict();
  knownRevision.set(id, remote.revision);
  baseline.set(id, draftContentSignature(remote));
  return remote.revision;
}

export async function saveSharedBrochureDraftNow(draft: DraftRecord, expectedRevision: number): Promise<number> {
  if (draft.wizard_state?.query_type !== "Brochure") throw new Error("Only Brochure drafts can use shared brochure storage.");
  // Prevent new logical duplicate records across laptops. Existing IDs still use
  // revision-checked updates. A conflict never overwrites another employee.
  if (draft.wizard_state.program_id?.trim()) {
    const { data: existing, error: lookupError } = await client.from(TABLE)
      .select("id,draft_name,wizard_state").limit(500);
    if (lookupError) throw new Error("CRM Cloud duplicate-check unavailable: " + lookupError.message);
    const desiredKey = brochureCostingKey(draft);
    const self = (existing ?? []).find(row => row.id === draft.id);
    const previousKey = self ? brochureCostingKey(self as DraftRecord) : "";
    // Allow edits of legacy saved copies, but never let a newly created or
    // renamed different ID claim a costing identity already in CRM Cloud.
    if (desiredKey && (expectedRevision === 0 || desiredKey !== previousKey) &&
        (existing ?? []).some(row => row.id !== draft.id && brochureCostingKey(row as DraftRecord) === desiredKey)) {
      throw new CloudDraftConflict();
    }
  }
  if (expectedRevision === 0 && !draft.wizard_state.program_id?.trim()) {
    const { data: existing, error: lookupError } = await client.from(TABLE)
      .select("id,draft_name,wizard_state").limit(500);
    if (lookupError) throw new Error("CRM Cloud duplicate-check unavailable: " + lookupError.message);
    if ((existing ?? []).some(row => row.id !== draft.id &&
       row.draft_name.trim().toLocaleLowerCase() === draft.draft_name.trim().toLocaleLowerCase() &&
       sameBrochureCosting((row as DraftRecord).wizard_state, draft.wizard_state))) {
      throw new CloudDraftConflict();
    }
  }
  const { data, error } = await client.rpc("emp_save_shared_brochure_draft", {
    p_id: draft.id,
    p_draft_name: draft.draft_name,
    p_wizard_state: draft.wizard_state,
    p_last_step: draft.last_step,
    p_expected_revision: expectedRevision,
  });
  if (error?.code === "23505" && error.message?.includes("Duplicate Brochure costing")) throw new CloudDraftConflict();
  if (error) throw new Error(`CRM Cloud save failed: ${error.message}`);
  const response = data as { status?: string; revision?: number } | null;
  if (response?.status === "conflict") throw new CloudDraftConflict();
  if (response?.status !== "saved" || !Number.isSafeInteger(response.revision)) throw new Error("CRM Cloud did not confirm a revision-checked save.");
  const nextRevision = Number(response.revision);
  knownRevision.set(draft.id, nextRevision);
  baseline.set(draft.id, draftContentSignature(draft));
  ownSave.add(draft.id);
  setStatus(draft.id, "synced");
  return nextRevision;
}

async function drain(id: string): Promise<void> {
  if (running.has(id)) return;
  const item = queued.get(id);
  if (!item) return;
  queued.delete(id);
  running.add(id);
  setStatus(id, "saving");
  try {
    const revision = await lookupBaseline(id, item.before);
    await saveSharedBrochureDraftNow(item.next, revision);
  } catch (error) {
    // Never retry a conflicting edit automatically: it could overwrite a teammate.
    if (error instanceof CloudDraftConflict) {
      queued.delete(id);
      setStatus(id, "conflict");
    } else {
      // Preserve local draft; later edit, refresh, or Retry triggers a new attempt.
      if (!queued.has(id)) queued.set(id, item);
      setStatus(id, "failed");
    }
    console.warn("[shared brochure drafts] Save deferred; local copy retained", error);
  } finally {
    running.delete(id);
    if (queued.has(id) && statusSnapshot[id] !== "failed" && statusSnapshot[id] !== "conflict") {
      const old = timers.get(id);
      if (old) clearTimeout(old);
      timers.set(id, setTimeout(() => { timers.delete(id); void drain(id); }, 150));
    }
  }
}

export function scheduleSharedBrochureAutosave(next: DraftRecord, before?: DraftRecord) {
  if (typeof window === "undefined" || next.wizard_state?.query_type !== "Brochure") return;
  if (statusSnapshot[next.id] === "conflict") return;
  const queuedBefore = queued.get(next.id)?.before;
  queued.set(next.id, { next, before: queuedBefore ?? before });
  setStatus(next.id, "saving");
  const old = timers.get(next.id);
  if (old) clearTimeout(old);
  timers.set(next.id, setTimeout(() => { timers.delete(next.id); void drain(next.id); }, 1200));
}
export function retryFailedSharedBrochureSaves() {
  for (const id of queued.keys()) {
    if (statusSnapshot[id] === "conflict") continue;
    const old = timers.get(id);
    if (old) clearTimeout(old);
    timers.set(id, setTimeout(() => { timers.delete(id); void drain(id); }, 100));
  }
}
export async function deleteSharedBrochureDraftNow(id: string, revision: number): Promise<void> {
  const { data, error } = await client.rpc("emp_delete_shared_brochure_draft", {
    p_id: id, p_expected_revision: revision,
  });
  if (error) throw new Error(`CRM Cloud deletion failed: ${error.message}`);
  const result = data as { status?: string } | null;
  if (result?.status === "conflict") throw new CloudDraftConflict();
  if (result?.status !== "deleted") throw new Error("CRM Cloud did not confirm deletion.");
  knownRevision.delete(id);
  baseline.delete(id);
  ownSave.delete(id);
  queued.delete(id);
}
export async function importBrowserBrochureDraft(draft: DraftRecord): Promise<"imported" | "already-in-cloud"> {
  try {
    await saveSharedBrochureDraftNow(draft, 0);
    return "imported";
  } catch (error) {
    if (error instanceof CloudDraftConflict) return "already-in-cloud";
    throw error;
  }
}
