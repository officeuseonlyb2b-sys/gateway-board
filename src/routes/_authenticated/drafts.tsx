import { resumeEditableBrochureDraft } from "@/lib/brochure-edit-reconciliation";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useCallback, useEffect, useMemo, useState } from "react";
import { FileText, Play, Trash2, Search, Pencil, Check, X, Send, Copy } from "lucide-react";
import { toast } from "sonner";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  useDrafts,
  deleteDraft,
  duplicateDraft,
  renameDraft,
  mirrorCloudBrochureDraftLocally,
  removeLocalDraftAfterCloudDelete,
  type DraftRecord,
} from "@/lib/drafts-store";
import { fmtDateShort } from "@/lib/format";
import { useAccessProfile, useAccessibleQueries } from "@/lib/crm/access";
import {
  removeQueryQuotationDraft,
  upsertQueryQuotationDraft,
  useStandaloneQuotationReviews,
} from "@/lib/crm/store";
import { QuotationReviewRequestDialog } from "@/components/quotation/QuotationReviewRequestDialog";
import { accommodationMode } from "@/lib/wizard/types";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
// EMP_BROCHURE_MARK_FINAL_CONFIRM_V1
import { brochureSaveStage, brochureCostingKey, withBrochureSaveStage } from "@/lib/brochure-save-stage";
// EMP_BROCHURE_STAGE_AND_NO_DUPLICATE_V1
import { supabase } from "@/integrations/supabase/client";
import {
  deleteSharedBrochureDraftNow,
  draftContentSignature,
  fetchSharedBrochureDrafts,
  importBrowserBrochureDraft,
  retryFailedSharedBrochureSaves,
  saveSharedBrochureDraftNow,
  useSharedBrochureSyncStatuses,
  type CloudDraftRecord,
} from "@/lib/shared-brochure-cloud";
// EMP_SHARED_BROCHURE_CLOUD_FRONTEND_V1

export const Route = createFileRoute("/_authenticated/drafts")({
  head: () => ({ meta: [{ title: "Drafts — MP Tourism Hub" }] }),
  component: () => <DraftsPage workspace="quotation" />,
});

const BROCHURE_STEPS = ["Type", "Program", "Trip Basics", "Program Review", "Routing",
  "Commercial Setup", "Land Part", "Accommodation Part", "Costing", "Preview & Save"];

const STEP_LABELS = [
  "Type",
  "Who",
  "Trip Basics",
  "Program",
  "Routing",
  "Land Part",
  "Accommodation Part",
  "Costing",
  "Preview & Save",
];

type DraftTypeFilter = "all" | "B2B" | "B2C";
type DraftDateFilter = "all" | "today" | "yesterday" | "last7" | "last30" | "custom";

function localDateKey(value: string | undefined): number | null {
  if (!value) return null;
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return null;
  return date.getFullYear() * 10000 + (date.getMonth() + 1) * 100 + date.getDate();
}

function inputDateKey(value: string): number | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const [year, month, day] = value.split("-").map(Number);
  const date = new Date(year, month - 1, day);
  return date.getFullYear() === year && date.getMonth() === month - 1 && date.getDate() === day
    ? year * 10000 + month * 100 + day
    : null;
}

function dayKeyOffset(days: number): number {
  const date = new Date();
  date.setHours(0, 0, 0, 0);
  date.setDate(date.getDate() + days);
  return date.getFullYear() * 10000 + (date.getMonth() + 1) * 100 + date.getDate();
}

export function DraftsPage({ workspace = "quotation" }: { workspace?: "quotation" | "brochure" }) {
  const localDrafts = useDrafts();
  const access = useAccessProfile();
  const [sharedRows, setSharedRows] = useState<CloudDraftRecord[]>([]);
  const [cloudLoading, setCloudLoading] = useState(false);
  const [cloudError, setCloudError] = useState("");
  const [realtimeMode, setRealtimeMode] = useState<"connecting" | "live" | "fallback">("connecting");
  const [importing, setImporting] = useState(false);
  const syncStatuses = useSharedBrochureSyncStatuses();
  const refreshShared = useCallback(async () => {
    if (workspace !== "brochure" || !access.accountReady) return;
    setCloudLoading(true);
    try {
      const records = await fetchSharedBrochureDrafts();
      setSharedRows(records);
      setCloudError("");
    } catch (error) {
      setCloudError(error instanceof Error ? error.message : "CRM Cloud unavailable.");
    } finally {
      setCloudLoading(false);
    }
  }, [workspace, access.accountReady]);
  useEffect(() => {
    if (workspace !== "brochure" || !access.accountReady) return;
    void refreshShared();
    const onFocus = () => { void refreshShared(); retryFailedSharedBrochureSaves(); };
    window.addEventListener("focus", onFocus);
    // EMP_SHARED_BROCHURE_REALTIME_V2: changes are tiny protected event rows. Fetch actual drafts using authenticated RLS.
    let active = true;
    let refreshDebounce: ReturnType<typeof setTimeout> | undefined;
    const channel = supabase.channel("emp-brochure-change-events-" + Math.random().toString(36).slice(2))
      .on("postgres_changes", {
        event: "INSERT", schema: "public", table: "crm_shared_brochure_events",
      }, () => {
        if (!active) return;
        if (refreshDebounce !== undefined) window.clearTimeout(refreshDebounce);
        refreshDebounce = window.setTimeout(() => { if (active) void refreshShared(); }, 250);
      })
      .subscribe((status) => {
        if (!active) return;
        if (status === "SUBSCRIBED") setRealtimeMode("live");
        else if (status === "TIMED_OUT" || status === "CHANNEL_ERROR" || status === "CLOSED")
          setRealtimeMode("fallback");
      });
    // Polling remains a reliable fallback if WebSocket is unavailable or a signal is missed.
    const timer = window.setInterval(() => { void refreshShared(); }, 30000);
    return () => {
      active = false;
      if (refreshDebounce !== undefined) window.clearTimeout(refreshDebounce);
      window.removeEventListener("focus", onFocus);
      window.clearInterval(timer);
      void supabase.removeChannel(channel);
    };
  }, [workspace, access.accountReady, refreshShared]);
  const sharedById = useMemo(() => new Map(sharedRows.map((row) => [row.id, row])), [sharedRows]);

  const backupBrowserBrochures = () => {
    const records = localDrafts.filter((row) => row.wizard_state.query_type === "Brochure");
    const payload = { format: "EMP-BROWSER-BROCHURE-DRAFTS-BACKUP-V1", exportedAt: new Date().toISOString(), records };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = "EMP-Browser-Brochure-Drafts-" + new Date().toISOString().replace(/[:.]/g, "-") + ".json";
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    toast.success("Local brochure backup downloaded. Keep it private.");
  };
  const importBrowserBrochures = async () => {
    const local = localDrafts.filter((row) => row.wizard_state.query_type === "Brochure");
    if (!local.length) { toast.info("No local brochure drafts found on this browser."); return; }
    if (!window.confirm(
      "Import this browser's " + local.length + " Brochure drafts into shared CRM Cloud? " +
      "Existing IDs will NOT be overwritten. Download a local backup first."
    )) return;
    setImporting(true);
    let imported = 0;
    let existing = 0;
    let failed = 0;
    try {
      for (const row of local) {
        try {
          const result = await importBrowserBrochureDraft(row);
          if (result === "imported") imported++;
          else existing++;
        } catch (error) {
          failed++;
          console.warn("[brochure cloud import] Local copy retained", error);
        }
      }
      const summary = "CRM Cloud import: " + imported + " added, " + existing + " existing IDs skipped, " + failed + " failed. Local copies remain unchanged.";
      if (failed) toast.warning(summary); else toast.success(summary);
      await refreshShared();
    } finally { setImporting(false); }
  };
  const queries = useAccessibleQueries();
  const standaloneReviews = useStandaloneQuotationReviews();
  const cloudDraftMetadata = useMemo(
    () =>
      new Map(
        queries.flatMap((query) => query.quotation_drafts ?? []).map((draft) => [draft.id, draft]),
      ),
    [queries],
  );
  const drafts = useMemo(() => {
    const merged = new Map(localDrafts.map((draft) => [draft.id, draft]));
    for (const shared of sharedRows) merged.set(shared.id, shared);
    for (const cloud of cloudDraftMetadata.values()) {
      // V119: Never let stale quotation metadata mask authoritative brochure save stage.
      if (workspace === "brochure" && sharedRows.some((row) => row.id === cloud.id)) continue;
      merged.set(cloud.id, {
        id: cloud.id,
        draft_name: cloud.draft_name,
        created_at: cloud.created_at,
        updated_at: cloud.updated_at,
        last_step: cloud.draft_data.step,
        wizard_state: cloud.draft_data,
      });
    }
    return [...merged.values()]
      .filter((draft) => (workspace === "brochure" ? draft.wizard_state.query_type === "Brochure" : draft.wizard_state.query_type !== "Brochure"))
      .sort((a, b) => b.updated_at.localeCompare(a.updated_at));
  }, [cloudDraftMetadata, sharedRows, localDrafts, workspace]);
  const [q, setQ] = useState("");
  const [typeFilter, setTypeFilter] = useState<DraftTypeFilter>("all");
  const [dateFilter, setDateFilter] = useState<DraftDateFilter>("all");
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");
  const [programmeFilter, setProgrammeFilter] = useState("all");
  const [brochureSection, setBrochureSection] = useState<"draft" | "final">("draft");
  const [showOlderCopies, setShowOlderCopies] = useState(false);
  const [finalCandidate, setFinalCandidate] = useState<DraftRecord | null>(null);
  const [finalSaving, setFinalSaving] = useState(false);
  // V118: resolve genuine local/cloud divergence before any Final status mutation.
  // This uses the existing, backup-aware brochure reconciliation flow.
  const finalCloudVersion = finalCandidate ? sharedById.get(finalCandidate.id) : undefined;
  const finalLocalVersion = finalCloudVersion
    ? localDrafts.find((row) => row.id === finalCloudVersion.id)
    : undefined;
  const finalHasLocalConflict = Boolean(
    finalCloudVersion && finalLocalVersion &&
    draftContentSignature(finalCloudVersion) !== draftContentSignature(finalLocalVersion)
  );
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editName, setEditName] = useState("");
  const [reviewDraft, setReviewDraft] = useState<DraftRecord | null>(null);
  const navigate = useNavigate();

  const programmes = useMemo(() => {
    const values = new Map<string, string>();
    drafts.forEach((draft) => {
      const name = draft.wizard_state.program_name?.trim();
      if (!name) return;
      const id = draft.wizard_state.program_id?.trim();
      const key = id ? `id:${id}` : `name:${name.toLocaleLowerCase()}`;
      if (!values.has(key)) values.set(key, name);
    });
    return [...values.entries()]
      .map(([value, label]) => ({ value, label }))
      .sort((left, right) => left.label.localeCompare(right.label));
  }, [drafts]);

  const filtered = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const today = dayKeyOffset(0);
    const from = inputDateKey(fromDate);
    const to = inputDateKey(toDate);
    return drafts.filter((d) => {
      const type = d.wizard_state.query_type;
      const programmeName = d.wizard_state.program_name?.trim() || "";
      const programmeId = d.wizard_state.program_id?.trim();
      const programmeKey = programmeName
        ? programmeId
          ? `id:${programmeId}`
          : `name:${programmeName.toLocaleLowerCase()}`
        : "none";
      const modified = localDateKey(d.updated_at);
      const typeMatches = workspace === "brochure" || typeFilter === "all" || type === typeFilter;
      const programmeMatches = programmeFilter === "all" || programmeKey === programmeFilter;
      const dateMatches =
        dateFilter === "all" ||
        (modified !== null &&
          (dateFilter === "today"
            ? modified === today
            : dateFilter === "yesterday"
              ? modified === dayKeyOffset(-1)
              : dateFilter === "last7"
                ? modified >= dayKeyOffset(-6) && modified <= today
                : dateFilter === "last30"
                  ? modified >= dayKeyOffset(-29) && modified <= today
                  : dateFilter === "custom"
                    ? (!from || modified >= from) && (!to || modified <= to)
                    : true));
      const searchMatches =
        !needle ||
        (
        d.draft_name +
        " " +
        (d.wizard_state.query_type || "") +
        " " +
        d.wizard_state.program_name +
        " " +
        (d.wizard_state.linked_query_id || "")
      )
        .toLowerCase()
        .includes(needle);
      return typeMatches && programmeMatches && dateMatches && searchMatches;
    });
  }, [dateFilter, drafts, fromDate, programmeFilter, q, toDate, typeFilter, workspace]);
  const { visibleBrochures, olderCopies } = useMemo(() => {
    if (workspace !== "brochure") return {visibleBrochures: filtered, olderCopies: [] as DraftRecord[]};
    const unique = new Set<string>();
    const visible: DraftRecord[] = [];
    const extras: DraftRecord[] = [];
    for (const row of filtered) {
      // V119: A draft of the same programme must not hide a finalized costing.
      const programmeKey = brochureCostingKey(row);
      const key = programmeKey ? `${brochureSaveStage(row)}:${programmeKey}` : "";
      if (key && unique.has(key)) extras.push(row);
      else { visible.push(row); if (key) unique.add(key); }
    }
    return {visibleBrochures:visible,olderCopies:extras};
  }, [filtered, workspace]);
  const sectionRows = workspace === "brochure" ?
    [...visibleBrochures, ...(showOlderCopies ? olderCopies : [])].filter(row => brochureSaveStage(row) === brochureSection) : filtered;
  const draftCount = visibleBrochures.filter(row => brochureSaveStage(row) === "draft").length;
  const finalCount = visibleBrochures.filter(row => brochureSaveStage(row) === "final").length;


  const clearFilters = () => {
    setQ("");
    setTypeFilter("all");
    setDateFilter("all");
    setFromDate("");
    setToDate("");
    setProgrammeFilter("all");
  };

  function resume(d: DraftRecord) {
    if (workspace === "brochure") {
      void resumeEditableBrochureDraft(d).then((result) => {
        if (result === "cancelled") return;
        if (result === "cloud") toast.success("CRM Cloud version opened. Both versions backed up if they differed.");
        else if (result === "local") toast.success("Local edits saved to CRM Cloud as a Draft revision. Both versions backed up.");
        navigate({ to: "/brochures/new", search: { id: d.id } as never });
      }).catch((error: unknown) => {
        toast.error(error instanceof Error ? error.message : "Could not resolve this Brochure edit safely.");
      });
      return;
    }
    const shared = workspace === "brochure" ? sharedById.get(d.id) : undefined;
    if (shared && !mirrorCloudBrochureDraftLocally(shared)) {
      toast.error("This browser has a different local version of the same draft. Back it up first; cloud copy was NOT overwritten.");
      return;
    }
    navigate({ to: workspace === "brochure" ? "/brochures/new" : "/costing", search: { id: d.id } as never });
  }
  function beginRename(d: DraftRecord) {
    setEditingId(d.id);
    setEditName(d.draft_name);
  }
  async function saveRename() {
    if (!editingId || !editName.trim()) { setEditingId(null); return; }
    const shared = workspace === "brochure" ? sharedById.get(editingId) : undefined;
    if (shared) {
      const local = localDrafts.find((row) => row.id === shared.id);
      if (local && draftContentSignature(local) !== draftContentSignature(shared)) {
        toast.error("Local/cloud versions differ. Back up and resolve this draft before renaming."); return;
      }
      try {
        const before = draftContentSignature(shared);
        const renamed: CloudDraftRecord = { ...shared, draft_name: editName.trim(), updated_at: new Date().toISOString() };
        const revision = await saveSharedBrochureDraftNow(renamed, shared.revision);
        const next = { ...renamed, revision };
        if (!mirrorCloudBrochureDraftLocally(next, before)) toast.warning("Cloud renamed. Local copy has unsaved differences; no overwrite performed.");
        setSharedRows((rows) => rows.map((row) => row.id === next.id ? next : row));
        toast.success("Renamed in CRM Cloud.");
      } catch (error) { toast.error(error instanceof Error ? error.message : "Cloud rename failed"); return; }
    } else { renameDraft(editingId, editName.trim()); toast.success("Renamed locally; cloud autosave queued."); }
    setEditingId(null);
  }
  const removeSelectedDraft = async (d: DraftRecord) => {
    if (!window.confirm('Delete saved draft "' + d.draft_name + '"? Shared cloud deletion uses revision checks and retains database recovery history.')) return;
    const shared = workspace === "brochure" ? sharedById.get(d.id) : undefined;
    if (shared) {
      const local = localDrafts.find((row) => row.id === shared.id);
      if (local && draftContentSignature(local) !== draftContentSignature(shared)) {
        toast.error("This draft has a different local copy. Back it up and resolve before deleting."); return;
      }
      try {
        await deleteSharedBrochureDraftNow(shared.id, shared.revision);
        removeLocalDraftAfterCloudDelete(shared.id);
        setSharedRows((rows) => rows.filter((row) => row.id !== shared.id));
        toast.success("Draft removed from CRM Cloud (recoverable soft deletion).");
      } catch (error) { toast.error(error instanceof Error ? error.message : "Cloud deletion failed"); }
      return;
    }
    deleteDraft(d.id);
    const cloud = cloudDraftMetadata.get(d.id);
    if (cloud) removeQueryQuotationDraft(cloud.query_id, d.id);
    toast.success("Local draft deleted.");
  };

  // Final is a cloud-backed status on the SAME brochure draft ID; no copy and
  // no new pricing-version snapshot. This explicit action is revision checked.
  const confirmFinalBrochure = async () => {
    if (!finalCandidate || finalSaving || workspace !== "brochure") return;
    const shared = sharedById.get(finalCandidate.id);
    if (!shared) {
      toast.error("Save this brochure to CRM Cloud before marking it Final.");
      setFinalCandidate(null);
      return;
    }
    if (brochureSaveStage(shared) === "final") {
      toast.info("This brochure is already marked Final.");
      setFinalCandidate(null);
      return;
    }
    if (["saving", "failed", "conflict"].includes(syncStatuses[shared.id] || "")) {
      toast.error("Cloud sync is not ready. Resolve the pending save/conflict and retry.");
      return;
    }
    const previousSignature = draftContentSignature(shared);
    const local = localDrafts.find((row) => row.id === shared.id);
    if (local && draftContentSignature(local) !== previousSignature) {
      // A stale copy must never be silently promoted to Final. Reuse the
      // existing reconciliation UI, which backs up both versions first.
      setFinalCandidate(null);
      resume(shared);
      return;
    }
    setFinalSaving(true);
    try {
      const updated: CloudDraftRecord = {
        ...shared,
        wizard_state: withBrochureSaveStage(shared.wizard_state, "final"),
        updated_at: new Date().toISOString(),
      };
      // RPC confirms the cloud update; optimistic local tab-move alone is NOT success.
      const revision = await saveSharedBrochureDraftNow(updated, shared.revision);
      const confirmed = { ...updated, revision };
      const mirrored = mirrorCloudBrochureDraftLocally(confirmed, previousSignature);
      setSharedRows((rows) => rows.map((row) => row.id === confirmed.id ? confirmed : row));
      setFinalCandidate(null);
      setBrochureSection("final");
      toast.success(confirmed.draft_name + " moved to Final Costings in CRM Cloud.");
      if (!mirrored) toast.warning("Cloud is Final, but local copy has edits. Local changes were preserved.");
      void refreshShared();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not mark Final; brochure remains in Draft.");
      void refreshShared();
    } finally {
      setFinalSaving(false);
    }
  };

  function duplicate(draft: DraftRecord) {
    let copy: DraftRecord | null = null;
    try {
      copy = duplicateDraft(draft);
      const employee = access.employee;
      if (copy.wizard_state.linked_query_id && employee) {
        upsertQueryQuotationDraft(copy.wizard_state.linked_query_id, {
          id: copy.id,
          draft_name: copy.draft_name,
          draft_data: copy.wizard_state,
          created_by_employee_id: employee.id,
          created_by_name: employee.name,
          created_by_role: employee.role,
          last_edited_by_employee_id: employee.id,
          last_edited_by_name: employee.name,
          last_edited_by_role: employee.role,
        });
      }
      toast.success(`Created independent draft “${copy.draft_name}”.`);
    } catch (error) {
      if (copy) deleteDraft(copy.id);
      toast.error(`Could not duplicate costing: ${(error as Error).message}`);
    }
  }

  return (
    <div className="p-6 lg:p-8 max-w-[1500px] mx-auto">
      <div className="mb-6 flex items-start justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="h-10 w-10 rounded-lg bg-primary/10 flex items-center justify-center">
            <FileText className="h-5 w-5 text-primary" />
          </div>
          <div>
            <h1 className="text-2xl font-bold tracking-tight">{workspace === "brochure" ? "Brochure Costings" : "Draft Quotations"}</h1>
            <p className="text-sm text-muted-foreground">
              {workspace === "brochure" ? "Editable Programme-based brochure costings you can resume anytime." : "In-progress B2B and B2C quotations you can resume anytime."}
            </p>
          </div>
        </div>
        <div className="flex flex-wrap gap-2 items-center">
          {workspace === "brochure" && (
            <>
              <Button size="sm" variant="outline" onClick={backupBrowserBrochures}>Backup Local Drafts</Button>
              <Button size="sm" variant="outline" disabled={importing || !access.accountReady} onClick={() => { void importBrowserBrochures(); }}>
                {importing ? "Importing…" : "Import Browser Drafts to CRM Cloud"}
              </Button>
              <Button size="sm" variant="outline" disabled={cloudLoading} onClick={() => { retryFailedSharedBrochureSaves(); void refreshShared(); }}>
                {cloudLoading ? "Loading Cloud…" : "Refresh Cloud"}
              </Button>
            </>
          )}
          <Link to={workspace === "brochure" ? "/brochures/new" : "/costing"} search={{ id: undefined } as never}>
            <Button size="sm">Start new</Button>
          </Link>
        </div>
      </div>

      {workspace === "brochure" && (
        <div className="mb-3 text-xs text-muted-foreground" role="status">
          {cloudError ? <span className="text-destructive">CRM Cloud unavailable: {cloudError}. Your local drafts remain safe.</span> :
            cloudLoading ? "Loading shared CRM Cloud drafts…" :
            "CRM Cloud: " + sharedRows.length + " shared brochure drafts. " + (realtimeMode === "live" ? "Live updates connected. " : realtimeMode === "fallback" ? "Live connection unavailable; 30-second refresh active. " : "Connecting to live updates. ") + "Local copies are retained until explicitly removed."}
        </div>
      )}
      <Card className="p-4 mb-4">
        <div className="relative">
          <Search className="h-4 w-4 absolute left-2.5 top-1/2 -translate-y-1/2 text-muted-foreground" />
          <Input
            placeholder="Search drafts by name, program, or type…"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            className="pl-8"
          />
        </div>
        <div className="mt-3 flex flex-wrap items-end gap-2">
          <div className="w-full sm:w-40">
            <label className="mb-1 block text-xs font-medium text-muted-foreground">Quotation Type</label>
            <Select value={typeFilter} onValueChange={(value) => setTypeFilter(value as DraftTypeFilter)}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All Types</SelectItem>
                <SelectItem value="B2B">B2B</SelectItem>
                <SelectItem value="B2C">B2C</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="w-full sm:w-44">
            <label className="mb-1 block text-xs font-medium text-muted-foreground">Modified Date</label>
            <Select value={dateFilter} onValueChange={(value) => setDateFilter(value as DraftDateFilter)}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All Dates</SelectItem>
                <SelectItem value="today">Today</SelectItem>
                <SelectItem value="yesterday">Yesterday</SelectItem>
                <SelectItem value="last7">Last 7 Days</SelectItem>
                <SelectItem value="last30">Last 30 Days</SelectItem>
                <SelectItem value="custom">Custom Date Range</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="w-full sm:w-56">
            <label className="mb-1 block text-xs font-medium text-muted-foreground">Programme</label>
            <Select value={programmeFilter} onValueChange={setProgrammeFilter}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All Programmes</SelectItem>
                <SelectItem value="none">No Programme Selected</SelectItem>
                {programmes.map((programme) => (
                  <SelectItem key={programme.value} value={programme.value}>{programme.label}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          {dateFilter === "custom" && (
            <>
              <div className="w-full sm:w-36">
                <label className="mb-1 block text-xs font-medium text-muted-foreground">From Date</label>
                <Input type="date" value={fromDate} onChange={(event) => setFromDate(event.target.value)} />
              </div>
              <div className="w-full sm:w-36">
                <label className="mb-1 block text-xs font-medium text-muted-foreground">To Date</label>
                <Input type="date" value={toDate} onChange={(event) => setToDate(event.target.value)} />
              </div>
            </>
          )}
          <Button size="sm" variant="outline" onClick={clearFilters}>Clear Filters</Button>
          <span className="pb-2 text-xs text-muted-foreground">Showing {sectionRows.length} of {drafts.length} records</span>
        </div>
      </Card>

      {workspace === "brochure" && (
        <div className="mb-3 space-y-2">
          <div className="flex flex-wrap items-center gap-2" role="tablist" aria-label="Brochure costing stage">
            <Button size="sm" variant={brochureSection === "draft" ? "default" : "outline"}
              role="tab" aria-selected={brochureSection === "draft"} onClick={() => setBrochureSection("draft")}>Draft Costings ({draftCount})</Button>
            <Button size="sm" variant={brochureSection === "final" ? "default" : "outline"}
              role="tab" aria-selected={brochureSection === "final"} onClick={() => setBrochureSection("final")}>Final Costings ({finalCount})</Button>
          </div>
          <div className="flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
            <span>Work in progress stays in Draft. Successful Final Brochure Save moves the same costing to Final without creating a second record.</span>
            {olderCopies.length > 0 && (
              <Button size="sm" variant="outline" onClick={() => setShowOlderCopies(!showOlderCopies)}>
                {showOlderCopies ? "Hide" : "Review"} {olderCopies.length} existing older {olderCopies.length === 1 ? "copy" : "copies"}
              </Button>
            )}
          </div>
        </div>
      )}
      <Card className="p-0 overflow-hidden">
        {sectionRows.length === 0 ? (
          <div className="py-16 text-center text-sm text-muted-foreground">
            <FileText className="h-10 w-10 mx-auto text-muted-foreground/30 mb-2" />
            {drafts.length
              ? "No drafts match your current filters."
              : "No drafts yet. A linked quotation is saved here automatically as you work."}
            {drafts.length > 0 && (
              <div className="mt-3"><Button size="sm" variant="outline" onClick={clearFilters}>Clear Filters</Button></div>
            )}
          </div>
        ) : (
          <table className="w-full text-sm">
            <thead className="text-[11px] uppercase text-muted-foreground border-b bg-muted/30">
              <tr>
                <th className="text-left py-2.5 px-4">Draft Name</th>
                <th className="text-left py-2.5 px-2">Type</th>
                <th className="text-left py-2.5 px-2">Hotel Mode</th>
                <th className="text-left py-2.5 px-2">Program</th>
                <th className="text-left py-2.5 px-2">Query</th>
                <th className="text-left py-2.5 px-2">Last Step</th>
                <th className="text-left py-2.5 px-2">Modified</th>
                <th className="text-left py-2.5 px-2">Created / Edited By</th>
                <th className="text-right py-2.5 px-4">Actions</th>
              </tr>
            </thead>
            <tbody>
              {sectionRows.map((d) => {
                const labels = workspace === "brochure" ? BROCHURE_STEPS : STEP_LABELS;
                const stepLabel =
                  labels[Math.max(0, Math.min(labels.length - 1, d.last_step - 1))];
                const completion = Math.max(
                  0,
                  Math.min(100, Math.round(((d.last_step - 1) / (labels.length - 1)) * 100)),
                );
                const cloud = cloudDraftMetadata.get(d.id);
                const query = queries.find((item) => item.query_id === cloud?.query_id);
                const standaloneReview = standaloneReviews
                  .filter((review) => review.draft_id === d.id)
                  .sort((a, b) => b.requested_at.localeCompare(a.requested_at))[0];
                const activeReview =
                  query?.review_support?.query_reviews?.some(
                    (review) =>
                      review.source_type === "draft" &&
                      review.draft_id === d.id &&
                      !["Approved", "Returned", "Cancelled"].includes(review.status),
                  ) ||
                  Boolean(
                    standaloneReview &&
                    !["Approved", "Returned", "Cancelled"].includes(standaloneReview.status),
                  );
                const changedAfterReview = Boolean(
                  (cloud?.latest_review_snapshot_at &&
                    d.updated_at > cloud.latest_review_snapshot_at) ||
                  (standaloneReview?.draft_updated_at &&
                    d.updated_at > standaloneReview.draft_updated_at),
                );
                return (
                  <tr key={d.id} className="border-b last:border-0 hover:bg-muted/20">
                    <td className="py-2.5 px-4 font-medium">
                      {editingId === d.id ? (
                        <div className="flex items-center gap-1">
                          <Input
                            autoFocus
                            value={editName}
                            onChange={(e) => setEditName(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === "Enter") saveRename();
                              if (e.key === "Escape") setEditingId(null);
                            }}
                            className="h-7 text-sm"
                          />
                          <Button
                            size="icon"
                            variant="ghost"
                            className="h-7 w-7"
                            onClick={saveRename}
                          >
                            <Check className="h-3.5 w-3.5" />
                          </Button>
                          <Button
                            size="icon"
                            variant="ghost"
                            className="h-7 w-7"
                            onClick={() => setEditingId(null)}
                          >
                            <X className="h-3.5 w-3.5" />
                          </Button>
                        </div>
                      ) : (
                        <div className="flex flex-wrap items-center gap-2">
                          <span>{d.draft_name}</span>
                          {workspace === "brochure" && (
                            <Badge variant="outline">{sharedById.has(d.id) || syncStatuses[d.id] === "synced" ? "CRM Cloud" : "Local Only"}</Badge>
                          )}
                          {workspace === "brochure" && syncStatuses[d.id] === "failed" && <Badge variant="outline">Cloud Sync Failed</Badge>}
                          {workspace === "brochure" && syncStatuses[d.id] === "conflict" && <Badge variant="destructive">Cloud Conflict — Local Safe</Badge>}
                          {changedAfterReview && (
                            <Badge variant="outline" className="border-amber-300 text-amber-700">
                              Draft changed after review request
                            </Badge>
                          )}
                          <button
                            className="opacity-0 group-hover:opacity-100"
                            onClick={() => workspace === "brochure" ? void resume(d) : beginRename(d)}
                          >
                            <Pencil className="h-3 w-3 text-muted-foreground" />
                          </button>
                        </div>
                      )}
                    </td>
                    <td className="py-2.5 px-2">
                      {d.wizard_state.query_type && (
                        <Badge variant="secondary">{d.wizard_state.query_type}</Badge>
                      )}
                    </td>
                    <td className="py-2.5 px-2">
                      <Badge variant="outline">
                        {accommodationMode(d.wizard_state) === "dynamic" ? "Dynamic" : "Standard"}
                      </Badge>
                    </td>
                    <td className="py-2.5 px-2 text-muted-foreground">
                      {d.wizard_state.program_name || "—"}
                    </td>
                    <td className="py-2.5 px-2 text-xs">
                      {workspace !== "brochure" && d.wizard_state.linked_query_id ? (
                        <Link
                          to="/queries/$id"
                          params={{ id: d.wizard_state.linked_query_id }}
                          className="font-semibold text-primary hover:underline"
                        >
                          {d.wizard_state.linked_query_id}
                        </Link>
                      ) : (
                        <span className="text-muted-foreground">Not linked</span>
                      )}
                    </td>
                    <td className="py-2.5 px-2 text-xs">
                      <div className="flex items-center gap-2">
                        <span className="tabular-nums">
                          {d.last_step}/{labels.length}
                        </span>
                        <span className="text-muted-foreground">{stepLabel}</span>
                      </div>
                      <div className="mt-1.5 h-1 w-28 overflow-hidden rounded-full bg-muted">
                        <div
                          className="h-full rounded-full bg-primary"
                          style={{ width: `${completion}%` }}
                        />
                      </div>
                    </td>
                    <td className="py-2.5 px-2 text-muted-foreground text-xs">
                      {fmtDateShort(d.updated_at)}
                    </td>
                    <td className="py-2.5 px-2 text-xs">
                      {workspace === "brochure" && sharedById.has(d.id) ? (
                        <>
                          <div>{sharedById.get(d.id)?.created_by_name}</div>
                          <div className="text-muted-foreground">Last: {sharedById.get(d.id)?.last_edited_by_name} · CRM Cloud</div>
                        </>
                      ) : cloudDraftMetadata.has(d.id) ? (
                        <>
                          <div>{cloudDraftMetadata.get(d.id)?.created_by_name}</div>
                          <div className="text-muted-foreground">
                            Last: {cloudDraftMetadata.get(d.id)?.last_edited_by_name} ·{" "}
                            {cloudDraftMetadata.get(d.id)?.last_edited_by_role}
                          </div>
                        </>
                      ) : (
                        <span className="text-muted-foreground">Legacy local draft</span>
                      )}
                    </td>
                    <td className="py-2.5 px-4">
                      <div className="flex justify-end gap-1">
                        <Button size="sm" variant="outline" onClick={() => resume(d)}>
                          <Play className="h-3.5 w-3.5 mr-1" /> Resume
                        </Button>
                        {workspace !== "brochure" && (
                          <Button size="sm" variant="outline" onClick={() => duplicate(d)}>
                            <Copy className="h-3.5 w-3.5 mr-1" /> Duplicate Costing
                          </Button>
                        )}
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={Boolean(activeReview && !changedAfterReview)}
                          title={
                            activeReview && !changedAfterReview
                              ? "Review is pending for this exact snapshot."
                              : undefined
                          }
                          onClick={() => setReviewDraft(d)}
                        >
                          <Send className="mr-1 h-3.5 w-3.5" />
                          {activeReview && !changedAfterReview
                            ? "Review Pending"
                            : changedAfterReview
                              ? "Request Updated Review"
                              : "Request Review"}
                        </Button>
                        {workspace === "brochure" && brochureSection === "draft" && (
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={!sharedById.has(d.id) || Boolean(finalSaving) || ["saving", "failed", "conflict"].includes(syncStatuses[d.id] || "")}
                            title={!sharedById.has(d.id) ? "Import to CRM Cloud first" : "Move this saved brochure to Final Costings"}
                            onClick={() => setFinalCandidate(d)}
                          >
                            <Check className="h-3.5 w-3.5 mr-1" /> Final
                          </Button>
                        )}
                        <Button
                          size="icon"
                          variant="ghost"
                          title="Rename"
                          onClick={() => workspace === "brochure" ? void resume(d) : beginRename(d)}
                        >
                          <Pencil className="h-4 w-4" />
                        </Button>
                        <Button
                          size="icon"
                          variant="ghost"
                          title="Delete"
                          onClick={() => { void removeSelectedDraft(d); }}
                        >
                          <Trash2 className="h-4 w-4 text-destructive" />
                        </Button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </Card>
      <AlertDialog open={Boolean(finalCandidate)} onOpenChange={(open) => { if (!open && !finalSaving) setFinalCandidate(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{finalHasLocalConflict ? "Resolve browser changes before finalizing" : "Do you want to finalize this brochure?"}</AlertDialogTitle>
            <AlertDialogDescription>
              {finalHasLocalConflict ? (
                <>
                  Your browser and CRM Cloud contain different versions of <span className="font-medium">{finalCandidate?.draft_name}</span>.
                  Choose <strong>Back up &amp; Resolve Changes</strong> to open the existing safe reconciliation flow.
                  It preserves both copies and asks which version to use. Once the resolved draft is saved,
                  return here to finalize. No status or pricing is changed now.
                </>
              ) : (
                <>
                  <span className="font-medium">{finalCandidate?.draft_name}</span> will move from Draft Costings to Final Costings for all CRM users.
                  This updates its saved status only; it does not create a duplicate, publish a brochure, or generate a new final pricing version.
                </>
              )}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={finalSaving}>Cancel</AlertDialogCancel>
            {finalHasLocalConflict ? (
              <Button
                type="button"
                disabled={finalSaving}
                onClick={() => {
                  if (!finalCandidate) return;
                  const draft = finalCloudVersion ?? finalCandidate;
                  setFinalCandidate(null);
                  resume(draft);
                }}
              >
                Back up &amp; Resolve Changes
              </Button>
            ) : (
              <AlertDialogAction disabled={finalSaving} onClick={(event) => { event.preventDefault(); void confirmFinalBrochure(); }}>
                {finalSaving ? "Saving to CRM Cloud…" : "Yes, Finalize"}
              </AlertDialogAction>
            )}
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <QuotationReviewRequestDialog
        draft={reviewDraft}
        open={Boolean(reviewDraft)}
        onOpenChange={(next) => {
          if (!next) setReviewDraft(null);
        }}
      />
    </div>
  );
}
