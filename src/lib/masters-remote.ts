// Account-based (cloud) persistence for ALL master data: hotels, rates,
// guides, entrance fees, activities, destinations & tours, transport,
// restaurants/meals and other services.
//
// The whole master store is kept in one shared database record so every
// signed-in team member sees identical data on any device or link. The
// browser copy is only a cache: on start we adopt the cloud record, and every
// local write is pushed back (debounced) as an UPDATE of the same row — never
// a delete, and never a blank overwrite.
import { supabase } from "@/integrations/supabase/client";
import { db, onMastersPersist, type DB } from "@/lib/mock-store";
import { isVerifiedBulkMutationTarget } from "@/lib/bulk-mutation-gate";

const ROW_ID = "shared";

export type MasterSyncStatus = "idle" | "loading" | "ready" | "empty" | "uninitialized" | "denied" | "error";

export interface MasterSyncState {
  status: MasterSyncStatus;
  message: string;
  source: string;
}

let started = false;
let ready = false;
let readOnlyMode = false;
let myRev = "";
let pushTimer: ReturnType<typeof setTimeout> | null = null;
let pending: DB | null = null;
let pendingExpectedRev: string | null = null;
let channel: ReturnType<typeof supabase.channel> | null = null;
const onInitialPull: (() => void)[] = [];
const statusListeners = new Set<() => void>();
let syncState: MasterSyncState = { status: "idle", message: "", source: "" };

function setSyncState(next: MasterSyncState) {
  syncState = next;
  statusListeners.forEach((listener) => listener());
}

export function getMasterSyncState(): MasterSyncState {
  return syncState;
}

export function subscribeMasterSync(listener: () => void) {
  statusListeners.add(listener);
  return () => statusListeners.delete(listener);
}

/** v19: client-side preview revision for CAS-guarded costing imports. */
export function getSharedMasterImportRevisionV19(): string {
  if (!ready || readOnlyMode || syncState.status !== "ready" || !myRev || pending || pushTimer) {
    throw new Error("Shared costing master is not ready for a safe import. Refresh this page and retry preview.");
  }
  return myRev;
}

function classifyRemoteError(error: { code?: string; message?: string; details?: string } | null) {
  const text = `${error?.code ?? ""} ${error?.message ?? ""} ${error?.details ?? ""}`.toLowerCase();
  if (
    error?.code === "42501" ||
    text.includes("row-level security") ||
    text.includes("permission denied") ||
    text.includes("not authorized")
  ) {
    return "denied" as const;
  }
  return "error" as const;
}

/** Record a costing-master read failure without replacing the catalogue with []. */
export function reportMasterSyncIssue(
  status: "denied" | "error" | "empty" | "uninitialized",
  error: unknown,
  source: string,
) {
  const message =
    error && typeof error === "object" && "message" in error
      ? String((error as { message?: string }).message)
      : error
        ? String(error)
        : status === "uninitialized"
          ? "Staging master catalogue not initialized. No browser-local master data was uploaded."
          : status === "empty"
          ? "No shared costing master record is visible."
          : "Costing master data could not be loaded.";
  console.error(`[${source}] ${status}`, error ?? message);
  setSyncState({ status, message, source });
}

/** Runs cb once the shared master record has been adopted (or created). */
export function afterMastersReady(cb: () => void) {
  if (ready) cb();
  else onInitialPull.push(cb);
}

const newRev = () =>
  typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(36).slice(2)}`;

function isUsable(data: unknown): data is DB {
  const d = data as DB | null;
  return !!d && typeof d === "object" && Array.isArray(d.destination_cities);
}

/**
 * v16: background browser writes use compare-and-swap on the revision that
 * existed when the local edit was scheduled. A delayed cache reconciliation
 * must NEVER overwrite a newer audited City/Tour RPC commit.
 * Only explicit operator initialization is allowed to insert a missing row.
 */
async function pushNow(next: DB, expectedRev?: string) {
  if (expectedRev && expectedRev !== myRev) {
    console.warn("[masters] refusing obsolete browser snapshot after server revision changed");
    return;
  }
  const rev = newRev();
  const { data: userData, error: authError } = await supabase.auth.getUser();
  if (authError || !userData.user) {
    reportMasterSyncIssue("error", authError ?? new Error("Cannot authorize master save"), "masters-save");
    return;
  }
  const payload = {
    data: JSON.parse(JSON.stringify(next)),
    rev,
    updated_by: userData.user.id,
    updated_at: new Date().toISOString(),
  };
  if (!expectedRev) {
    // Explicit initialization path only; never called by the debounced writer.
    const { data, error } = await supabase.from("app_master_state")
      .upsert({ id: ROW_ID, ...payload }, { onConflict: "id" })
      .select("rev").single();
    if (error || data?.rev !== rev) {
      reportMasterSyncIssue("error", error ?? new Error("Initialization not confirmed"), "masters-initialize");
      return;
    }
    myRev = rev;
    return;
  }
  const { data, error } = await supabase.from("app_master_state")
    .update(payload)
    .eq("id", ROW_ID)
    .eq("rev", expectedRev)
    .select("rev")
    .maybeSingle();
  if (error || !data || data.rev !== rev) {
    reportMasterSyncIssue(
      "error",
      error ?? new Error("Shared master changed: obsolete local snapshot NOT published; refresh the page"),
      "masters-revision-guard",
    );
    return;
  }
  myRev = rev;
}
/** Explicit operator action only; startup never calls this function. */
export async function initializeSharedMastersFromLocal(): Promise<void> {
  if (readOnlyMode) throw new Error("Only an authorised Super Admin can initialize shared costing masters.");
  await pushNow(db.get());
  ready = true;
  setSyncState({ status: "ready", message: "Shared costing master catalogue initialized by an explicit operator action.", source: "masters-initialize" });
}

/** Persist a protected recovery merge immediately and wait for Supabase confirmation. */
export async function persistMastersAndWait(next: DB): Promise<void> {
  if (!ready || readOnlyMode) throw new Error("The authenticated shared Hotel Master is not writable by this account.");
  if (pushTimer) clearTimeout(pushTimer);
  pushTimer = null;
  pending = null;
  pendingExpectedRev = null;
  const rev = newRev();
  const { data: userData, error: userError } = await supabase.auth.getUser();
  if (userError || !userData.user) throw userError || new Error("No authenticated user is available to save the Hotel Master recovery.");
  const { data, error } = await supabase
    .from("app_master_state")
    .upsert({
      id: ROW_ID,
      data: JSON.parse(JSON.stringify(next)),
      rev,
      updated_by: userData.user.id,
      updated_at: new Date().toISOString(),
    }, { onConflict: "id" })
    .select("id,rev")
    .single();
  if (error) {
    const status = classifyRemoteError(error);
    setSyncState({ status, message: error.message || "Shared Hotel Master recovery save failed.", source: "masters-recovery" });
    throw error;
  }
  if (data?.id !== ROW_ID || data.rev !== rev) throw new Error("Supabase did not confirm the Hotel Master recovery revision.");
  myRev = rev;
  setSyncState({ status: "ready", message: "Hotel Master recovery was saved to the shared record.", source: "masters-recovery" });
}

export type CostingMasterBulkCollection = "entrance_sites" | "guides" | "activities";

export type CostingMasterDeleteCollection = CostingMasterBulkCollection | "destination_tours";

/** Persist selected master changes through the Super-Admin-only atomic RPC. */
export async function bulkEditCostingMasterRows(
  collection: CostingMasterBulkCollection,
  ids: string[],
  patch: Record<string, unknown>,
): Promise<{ updatedCount: number; updatedRows: unknown[] }> {
  if (import.meta.env.VITE_ENABLE_COSTING_MASTER_BULK_EDIT !== "true") {
    throw new Error("Bulk master writes are disabled until this environment and migration are verified.");
  }
  if (!isVerifiedBulkMutationTarget()) throw new Error("Bulk edits require a verified isolated target or a staging build whose URL matches its approved target.");
  if (!ready || readOnlyMode) {
    throw new Error("The shared costing master is not ready for writes in this session.");
  }
  if (syncState.status !== "ready") throw new Error("The shared costing master has not completed synchronization.");
  if (pending || pushTimer) {
    throw new Error("A recent master change is still syncing. Wait for sync to finish, then retry.");
  }
  if (!myRev) throw new Error("The shared master revision is unavailable. Refresh and retry.");

  const { data, error } = await supabase.rpc("bulk_edit_costing_master_rows", {
    p_collection: collection,
    p_ids: ids,
    p_patch: patch as import("@/integrations/supabase/types").Json,
    p_expected_rev: myRev,
  });
  if (error) {
    if (error.message.includes("changed since preview")) {
      throw new Error("Shared master data changed since preview. Refresh and review the latest records.");
    }
    throw new Error(error.message);
  }

  const result = data as {
    rev?: string;
    data?: unknown;
    updated_count?: number;
    updated_rows?: unknown[];
  } | null;
  if (!result?.rev || !isUsable(result.data) || result.updated_count !== ids.length) {
    throw new Error("The trusted bulk-edit RPC returned an incomplete result. Reload the master data before continuing.");
  }

  myRev = result.rev;
  db.hydrateAll(result.data);
  setSyncState({ status: "ready", message: "Selected master records were saved by the trusted RPC.", source: "masters-bulk-edit" });
  return { updatedCount: result.updated_count, updatedRows: result.updated_rows ?? [] };
}

/** Execute an audited, dependency-checked delete through the Super-Admin-only RPC. */
export async function bulkDeleteCostingMasterRows(input: {
  collection: CostingMasterDeleteCollection;
  ids: string[];
  scopeDestinationId: string;
  deleteAll: boolean;
  confirmation: string;
  expectedUpdatedAt?: Record<string, string>;
}): Promise<{ deletedCount: number; deletedIds: string[]; backupAuditId: number }> {
  const flagEnabled = input.collection === "destination_tours"
    ? import.meta.env.VITE_ENABLE_DESTINATION_BULK_DELETE === "true"
    : import.meta.env.VITE_ENABLE_COSTING_MASTER_BULK_DELETE === "true";
  if (!flagEnabled) throw new Error("Bulk deletion is disabled until this target environment is verified and approved.");
  if (!isVerifiedBulkMutationTarget()) throw new Error("Bulk deletion requires a verified isolated target or a staging build whose URL matches its approved target.");
  if (!ready || readOnlyMode || syncState.status !== "ready") {
    throw new Error("The shared costing master is not synchronized and writable in this session.");
  }
  if (pending || pushTimer) throw new Error("A recent master change is still syncing. Wait, refresh, then retry.");
  if (!myRev) throw new Error("The shared master revision is unavailable. Refresh and retry.");

  const { data, error } = await supabase.rpc("bulk_delete_costing_master_rows", {
    p_collection: input.collection,
    p_ids: input.deleteAll ? [] : input.ids,
    p_scope_destination_id: input.scopeDestinationId,
    p_delete_all: input.deleteAll,
    p_expected_rev: myRev,
    p_expected_updated_at: input.expectedUpdatedAt
      ? input.expectedUpdatedAt as import("@/integrations/supabase/types").Json
      : null,
    p_confirmation: input.confirmation,
  });
  if (error) {
    if (error.message.includes("changed since preview")) {
      throw new Error("Master data changed since preview. Refresh and review the current records.");
    }
    throw new Error(error.message);
  }
  const result = data as {
    collection?: string;
    deleted_count?: number;
    deleted_ids?: string[];
    audit_id?: number;
    rev?: string;
    data?: unknown;
  } | null;
  if (!result?.rev || !isUsable(result.data) || !result.deleted_count || !result.audit_id) {
    throw new Error("The delete RPC returned an incomplete audit/backup result. Reload the master data before continuing.");
  }

  myRev = result.rev;
  db.hydrateAll(result.data);
  setSyncState({ status: "ready", message: "Selected master records were deleted by the trusted RPC and backed up to audit.", source: "masters-bulk-delete" });
  if (input.collection === "destination_tours") {
    const destinations = await import("@/lib/destinations-remote");
    await destinations.pullDestinations();
  }
  return {
    deletedCount: result.deleted_count,
    deletedIds: result.deleted_ids ?? [],
    backupAuditId: result.audit_id,
  };
}

/** Delete only an empty destination city via the audited, dependency-checked RPC. */
export async function cleanupDestinationCity(
  id: string,
  confirmation: string,
): Promise<{ auditId: number }> {
  if (import.meta.env.VITE_ENABLE_DESTINATION_BULK_DELETE !== "true") {
    throw new Error("Destination city cleanup is not enabled in this frontend build.");
  }
  if (!isVerifiedBulkMutationTarget()) {
    throw new Error("Destination city cleanup requires an explicitly approved API target.");
  }
  if (!id || confirmation !== "CLEAN UP DESTINATION CITIES (1)") {
    throw new Error("Destination city cleanup requires the exact typed confirmation.");
  }
  if (!ready || readOnlyMode || syncState.status !== "ready" || !myRev || pending || pushTimer) {
    throw new Error("Shared master synchronization is not ready. Refresh and retry.");
  }

  const cleanupRpc = supabase.rpc.bind(supabase) as unknown as (
    name: string,
    args: Record<string, unknown>,
  ) => Promise<{ data: unknown; error: { message: string } | null }>;
  const { data, error } = await cleanupRpc("cleanup_destination_cities", {
    p_city_ids: [id],
    p_expected_rev: myRev,
    p_confirmation: confirmation,
  });
  if (error) throw new Error(error.message);
  const result = data as {
    deleted_count?: number;
    deleted_ids?: string[];
    audit_id?: number;
    rev?: string;
    data?: unknown;
  } | null;
  if (result?.deleted_count !== 1 || result.deleted_ids?.[0] !== id || !result.audit_id || !result.rev || !isUsable(result.data)) {
    throw new Error("City cleanup returned incomplete audit data; refresh before further changes.");
  }

  myRev = result.rev;
  db.hydrateAll(result.data);
  setSyncState({ status: "ready", message: "Empty destination city was removed with an audit backup.", source: "masters-city-cleanup" });
  const { pullDestinations } = await import("@/lib/destinations-remote");
  await pullDestinations();
  return { auditId: result.audit_id };
}

/**
 * Remove a City from operational CRM views while preserving relational Tours,
 * reserved Tour Codes and audit history. This is NOT physical erasure.
 */
export async function deleteDestinationWithArchivedTours(input: {
  cityId: string;
  confirmation: string; // Legacy UI argument; no typed confirmation is requested.
}): Promise<{ deletedTours: number; archiveAuditId: null; deleteAuditId: null; cityAuditId: number }> {
  if (import.meta.env.VITE_ENABLE_DESTINATION_BULK_DELETE !== "true" ||
      import.meta.env.VITE_ENABLE_DESTINATION_ARCHIVE !== "true") {
    throw new Error("Destination removal is not enabled for this environment.");
  }
  if (!isVerifiedBulkMutationTarget()) {
    throw new Error("Destination removal requires an explicitly approved API target.");
  }
  if (!input.cityId) throw new Error("Destination ID is missing.");
  if (!ready || readOnlyMode || syncState.status !== "ready" || !myRev || pending || pushTimer) {
    throw new Error("Shared master synchronization is not ready. Refresh and retry.");
  }
  // Generated types predate this narrowly scoped, history-preserving RPC.
  const invoke = supabase.rpc.bind(supabase) as unknown as (
    name: string, args: Record<string, unknown>
  ) => Promise<{ data: unknown; error: { message: string } | null }>;
  const { data, error } = await invoke("retire_destination_city_current_v13", {
    p_city_id: input.cityId,
  });
  if (error) throw new Error(error.message);
  const result = data as {
    retired_city_id?: string;
    preserved_tours?: number;
    audit_id?: number;
    rev?: string;
    data?: unknown;
  } | null;
  if (result?.retired_city_id !== input.cityId ||
      typeof result.preserved_tours !== "number" ||
      !result.audit_id || !result.rev || !isUsable(result.data)) {
    throw new Error("Destination retirement returned an incomplete audit result. Refresh before continuing.");
  }
  myRev = result.rev;
  db.hydrateAll(result.data);
  setSyncState({ status: "ready", message: "Destination removed from active catalogue. Tour Code history preserved.", source: "masters-city-retire" });
  const { pullDestinations } = await import("@/lib/destinations-remote");
  await pullDestinations();
  return {
    deletedTours: result.preserved_tours,
    archiveAuditId: null,
    deleteAuditId: null,
    cityAuditId: result.audit_id,
  };
}

/** Audited reversible Tour archive. No linked Fee/Guide/Hotel rows are removed. */
export async function setDestinationToursArchived(input: {
  tourIds: string[];
  scopeDestinationId: string;
  expectedUpdatedAt: Record<string, string>;
  reason: string;
  restore: boolean;
}): Promise<{ updatedCount: number; auditId: number }> {
  if (import.meta.env.VITE_ENABLE_DESTINATION_ARCHIVE !== "true") {
    throw new Error("Tour archival is disabled until the reviewed database migration is installed.");
  }
  if (!isVerifiedBulkMutationTarget()) throw new Error("Tour archival requires an approved, pinned API.");
  if (!ready || readOnlyMode || syncState.status !== "ready" || !myRev || pending || pushTimer) {
    throw new Error("Master synchronization is not ready. Refresh and retry.");
  }
  if (!input.tourIds.length || input.tourIds.length > 200) {
    throw new Error("Select between 1 and 200 tours.");
  }

  const archiveRpc = supabase.rpc.bind(supabase) as unknown as (
    name: string, args: Record<string, unknown>
  ) => Promise<{ data: unknown; error: { message: string } | null }>;
  const { data, error } = await archiveRpc("set_destination_tours_archived_current_v13", {
    p_ids: input.tourIds,
    p_scope_destination_id: input.scopeDestinationId,
    p_expected_updated_at: input.expectedUpdatedAt,
    p_reason: input.reason,
    p_restore: input.restore,
  });
  if (error) throw new Error(error.message);
  const result = data as { updated_count?: number; audit_id?: number; rev?: string; data?: unknown } | null;
  if (!result?.rev || !isUsable(result.data) || result.updated_count !== input.tourIds.length || !result.audit_id) {
    throw new Error("Archive RPC returned incomplete audit data. Refresh before any further changes.");
  }
  myRev = result.rev;
  db.hydrateAll(result.data);
  setSyncState({ status: "ready", message: "Audited Tour archive change saved.", source: "masters-tour-archive" });
  const destinations = await import("@/lib/destinations-remote");
  await destinations.pullDestinations();
  return { updatedCount: result.updated_count, auditId: result.audit_id };
}

/** Reactivate a previously removed City when someone types its name in Add City. */
export async function reactivateRetiredDestinationCity(name: string): Promise<string | null> {
  if (!isVerifiedBulkMutationTarget()) {
    throw new Error("Re-adding a removed City requires the approved CRM API target.");
  }
  if (!ready || readOnlyMode || syncState.status !== "ready" || !myRev || pending || pushTimer) {
    throw new Error("Shared destination catalogue is not synchronized. Refresh and retry.");
  }
  const rpc = supabase.rpc.bind(supabase) as unknown as (
    name: string, args: Record<string, unknown>
  ) => Promise<{ data: unknown; error: { message: string } | null }>;
  const { data, error } = await rpc("reactivate_retired_destination_city_atomic_v12", {
    p_city_name: name.trim(),
  });
  if (error) throw new Error(error.message);
  const result = data as {
    reactivated_city_id?: string;
    not_retired?: boolean;
    audit_id?: number;
    rev?: string;
    data?: unknown;
  } | null;
  if (result?.not_retired === true) {
    if (!result.rev || !isUsable(result.data)) {
      throw new Error("City RPC returned an incomplete shared-master snapshot.");
    }
    myRev = result.rev;
    db.hydrateAll(result.data);
    setSyncState({ status: "ready", message: "Current City catalogue synchronized.", source: "masters-city-check" });
    return null;
  }
  if (!result?.reactivated_city_id || !result.audit_id || !result.rev || !isUsable(result.data)) {
    throw new Error("City Add RPC returned incomplete audit data. Refresh the page before continuing.");
  }
  myRev = result.rev;
  db.hydrateAll(result.data);
  setSyncState({ status: "ready", message: "City added to active catalogue; history preserved.", source: "masters-city-reactivate" });
  const { pullDestinations } = await import("@/lib/destinations-remote");
  await pullDestinations();
  return result.reactivated_city_id;
}
function schedulePush(next: DB) {
  if (!ready) return;
  pending = next;
  pendingExpectedRev = myRev;
  if (pushTimer) clearTimeout(pushTimer);
  pushTimer = setTimeout(() => {
    pushTimer = null;
    const payload = pending;
    const revAtSchedule = pendingExpectedRev;
    pending = null;
    pendingExpectedRev = null;
    if (payload && revAtSchedule) void pushNow(payload, revAtSchedule);
  }, 600);
}

/** Adopt the cloud record. Only a managing session may publish a missing record. */
export async function pullMasters(): Promise<void> {
  const readOnly = readOnlyMode;
  setSyncState({
    status: "loading",
    message: "Loading shared costing masters.",
    source: "masters",
  });
  const { data, error } = await supabase
    .from("app_master_state")
    .select("data,rev")
    .eq("id", ROW_ID)
    .maybeSingle();

  if (error) {
    const status = classifyRemoteError(error);
    reportMasterSyncIssue(status, error, "masters");
    return;
  }

  if (data && isUsable(data.data)) {
    myRev = (data.rev as string) ?? "";
    db.hydrateAll(data.data);
    ready = true;
    const counts = data.data;
    const emptyCatalogue =
      counts.destination_cities.length === 0 &&
      counts.hotels.length === 0 &&
      counts.guides.length === 0 &&
      counts.travel_options.length === 0 &&
      counts.entrance_sites.length === 0 &&
      counts.activities.length === 0 &&
      counts.miscellaneous_items.length === 0 &&
      (counts.restaurants?.length ?? 0) === 0;
    setSyncState({
      status: emptyCatalogue ? "empty" : "ready",
      message: emptyCatalogue
        ? "The shared costing master record exists, but it has no catalogue rows."
        : "",
      source: "masters",
    });
    return;
  }

  if (readOnly) {
    // SELECT that is hidden by RLS and a genuinely missing row look the same.
    // Do not publish this browser's local cache, and do not pretend it is cloud data.
    reportMasterSyncIssue(
      "empty",
      new Error(
        "Shared costing master row was not returned. It is missing, or this login is not allowed to read it.",
      ),
      "masters",
    );
    return;
  }

  // No shared record yet — publish what this managing account currently has.
  reportMasterSyncIssue(
    "uninitialized",
    new Error("Staging master catalogue not initialized. No browser-local master data was uploaded."),
    "masters",
  );
}

/** Initial pull + realtime subscription. Writers also push local master edits. */
export function startMastersSync(options?: { readOnly?: boolean }): () => void {
  if (started) return () => {};
  started = true;
  readOnlyMode = options?.readOnly === true;

  const initial = pullMasters();
  void initial.then(() => {
    if (!ready) return;
    onInitialPull.forEach((cb) => cb());
    onInitialPull.length = 0;
  });

  const offPersist = readOnlyMode ? () => {} : onMastersPersist((d) => schedulePush(d));

  channel = supabase
    .channel("masters-shared")
    .on(
      "postgres_changes",
      { event: "*", schema: "public", table: "app_master_state" },
      (payload) => {
        const row = payload.new as { rev?: string; data?: unknown } | null;
        if (!row || row.rev === myRev) return; // our own write
        if (!isUsable(row.data)) return;
        myRev = row.rev ?? "";
        db.hydrateAll(row.data);
      },
    )
    .subscribe();

  return () => {
    offPersist();
    if (pushTimer) clearTimeout(pushTimer);
    if (pending && pendingExpectedRev && !readOnlyMode) void pushNow(pending, pendingExpectedRev);
    pending = null;
    if (channel) supabase.removeChannel(channel);
    channel = null;
    started = false;
    ready = false;
    readOnlyMode = false;
  };
}
