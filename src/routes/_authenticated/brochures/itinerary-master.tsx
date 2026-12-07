import { createFileRoute, Link } from "@tanstack/react-router";
import { Fragment, useCallback, useEffect, useMemo, useState } from "react";
import { BookOpen, Eye, Pencil, Plus, Search, Trash2, RotateCcw, X } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { brochurePricingCoverage, useBrochures } from "@/lib/brochures-store";
import { useDrafts } from "@/lib/drafts-store";
import { useSavedQuotes } from "@/lib/quotes-store";
import { useDB } from "@/lib/mock-store";
import { useAuth } from "@/lib/auth-mock";
import { useAccessProfile } from "@/lib/crm/access";
import { buildProgrammeRoutingRegistry } from "@/lib/brochure-routing-registry";
import { programmeRoutingFingerprint } from "@/lib/programme-routing-identity";
import {
  explicitlySavedRoutingItineraries,
  listItineraries,
  newItinerary,
  setItineraryCloudSyncStatus,
  saveItinerary,
  type ItineraryRecord,
  type ItineraryRoutingSnapshot,
} from "@/lib/itineraries-store";
import { getPrograms, usePrograms } from "@/lib/wizard/agents-store";
import { emptyDraft, type QuoteDraft, type RoutingDay } from "@/lib/wizard/types";
import { newProgrammeRoutingIdentity, resolveProgrammeForNewRouting, saveManualRoutingToItineraryMaster, prepareManualRoutingCloudRevision } from "@/lib/wizard/customized-routing-save";
import { listCloudRoutings, setCloudRoutingActive, deleteCloudRouting, restoreCloudRouting, syncRoutingToCloud, toCloudProgramme, type CloudRouting } from "@/lib/crm-routing-registry";
import { CustomizedRoutingEditor } from "@/routes/_authenticated/costing";
import { activeDestinationRoutingCities } from "@/lib/active-routing-cities";
import { toast } from "sonner";

export const Route = createFileRoute("/_authenticated/brochures/itinerary-master")({
  head: () => ({ meta: [{ title: "Itinerary Master — MP Tourism Hub" }] }),
  component: ItineraryMasterPage,
});

function explicitRoutingSnapshot(
  item: ItineraryRecord,
  programmes: ReturnType<typeof usePrograms>,
): ItineraryRoutingSnapshot | undefined {
  if (item.routingSnapshot) return item.routingSnapshot;
  if (!item.sourceQuotationId && item.status !== "Routing Saved") return undefined;
  const programme = programmes.find((candidate) => candidate.id === item.programmeId);
  return {
    programmeId: item.programmeId,
    programmeName: item.programmeName || programme?.name || item.title,
    programmeCode: item.programmeCode || programme?.code || item.code,
    startCity: item.startCity || programme?.departure_city || "",
    endCity: item.endCity || programme?.ending_city || "",
    nights: item.nights ?? programme?.nights ?? 0,
    daysCount: item.daysCount ?? programme?.days ?? 0,
    routingSummary: item.route || programme?.routing_summary || "",
    routingFingerprint: item.routingFingerprint || (programme ? programmeRoutingFingerprint(programme) : "") || "",
    routing: programme?.routing || [],
    sourceQuotationId: item.sourceQuotationId || "",
    savedAt: item.updatedAt,
  };
}

function cloudRecord(row: CloudRouting): ItineraryRecord {
  const programme = toCloudProgramme(row);
  return { ...newItinerary(programme, "CRM Cloud"), id: row.itinerary_id, title: row.programme_name, code: row.programme_code, programmeId: row.programme_id, programmeName: row.programme_name, programmeCode: row.programme_code, nights: row.nights, daysCount: row.days, startCity: row.start_city, endCity: row.end_city, route: programme.routing_summary, status: "Routing Saved", routingFingerprint: row.routing_fingerprint, sourceQuotationId: "cloud", cloudSyncStatus: "Cloud Synced", cloudSyncedAt: row.updated_at, cloudActive: row.active, cloudDeletedAt: row.deleted_at ?? null, routingSnapshot: { programmeId: row.programme_id, programmeName: row.programme_name, programmeCode: row.programme_code, startCity: row.start_city, endCity: row.end_city, nights: row.nights, daysCount: row.days, routingSummary: programme.routing_summary, routingFingerprint: row.routing_fingerprint, routing: row.routing, sourceQuotationId: "cloud", savedAt: row.updated_at } };
}

function ManualRoutingForm({ draft, set, cities, editing, saving, onSave, onCancel }: {
  draft: QuoteDraft;
  set: (patch: Partial<QuoteDraft>) => void;
  cities: { id: string; name: string }[];
  editing: boolean;
  saving: boolean;
  onSave: () => void;
  onCancel: () => void;
}) {
  const selectCity = (value: string, onChange: (name: string) => void, placeholder: string) => (
    <select className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm" value={value} onChange={(event) => onChange(event.target.value)}>
      <option value="">{placeholder}</option>
      {value && !cities.some((city) => city.name.trim().toLocaleLowerCase() === value.trim().toLocaleLowerCase()) && (
        <option value={value} disabled>{value} (historical city)</option>
      )}
      {cities.map((city) => <option key={city.id} value={city.name}>{city.name}</option>)}
    </select>
  );
  return <Card className="mb-4 border-primary/30 p-4 shadow-sm">
    <div className="mb-4 flex flex-wrap items-start justify-between gap-2">
      <div><h2 className="font-semibold">{editing ? "Edit Manual Routing" : "Create Manual Routing"}</h2><p className="text-xs text-muted-foreground">Programme Codes already present in the cloud registry remain reserved. Choose a different code for a new routing.</p></div>
      <Button type="button" variant="ghost" size="sm" onClick={onCancel}><X className="mr-1 h-4 w-4" />Cancel</Button>
    </div>
    <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-5">
      <label className="space-y-1 text-xs font-medium">Programme / Package Name<Input value={draft.new_program_name || ""} onChange={(event) => set({ new_program_name: event.target.value, program_name: event.target.value })} placeholder="Programme name" /></label>
      <label className="space-y-1 text-xs font-medium">Programme Code<Input disabled={editing} value={draft.new_program_code || ""} onChange={(event) => set({ new_program_code: event.target.value.toUpperCase(), program_code: event.target.value.toUpperCase() })} placeholder="Auto-generated if blank" /></label>
      <label className="space-y-1 text-xs font-medium">Starting City{selectCity(draft.tour_start_city || "", (value) => set({ tour_start_city: value, departure_city: value }), "Select city")}</label>
      <label className="space-y-1 text-xs font-medium">Ending City{selectCity(draft.tour_end_city || "", (value) => set({ tour_end_city: value }), "Select city")}</label>
      <label className="space-y-1 text-xs font-medium">Nights<Input type="number" min={1} value={draft.nights} onChange={(event) => set({ nights: Math.max(1, Number(event.target.value) || 1) })} /><span className="block font-normal text-muted-foreground">{draft.nights + 1} days</span></label>
    </div>
    <div className="mt-4 border-t pt-4">
      <CustomizedRoutingEditor draft={draft} set={set} onSaveCustomizedRouting={onSave} />
    </div>
    {saving && <p className="mt-2 text-xs text-muted-foreground">Saving and verifying routing storageâ€¦</p>}
  </Card>;
}

function ItineraryMasterPage() {
  const programmes = usePrograms();
  const quotes = useSavedQuotes();
  const brochures = useBrochures();
  const costingDrafts = useDrafts();
  const db = useDB();
  const manualRoutingCities = useMemo(
    () => activeDestinationRoutingCities(db.cities, db.destination_cities),
    [db.cities, db.destination_cities],
  );
  const user = useAuth();
  const access = useAccessProfile();
  const [records, setRecords] = useState<ItineraryRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [expandedId, setExpandedId] = useState("");
  const [manualDraft, setManualDraft] = useState<QuoteDraft | null>(null);
  const [editingManualId, setEditingManualId] = useState<string>();
  const [savingManual, setSavingManual] = useState(false);
  const [syncingExisting, setSyncingExisting] = useState(false);
  const [showDeleted, setShowDeleted] = useState(false);
  const [cloudMutationId, setCloudMutationId] = useState("");
  const refreshCloud = useCallback(async () => {
    const cloud = await listCloudRoutings(true, showDeleted);
    setRecords(cloud.map(cloudRecord));
  }, [showDeleted]);

  const newManualDraft = useCallback((): QuoteDraft => ({
    ...emptyDraft(), query_type: "B2C", has_dates: false, program_mode: "new", save_program_as_new: true,
    nights: 1, new_program_name: "", new_program_code: "", program_name: "", program_code: "",
    tour_start_city: "", tour_end_city: "", departure_city: "", routing: [],
  }), []);
  const startManualRouting = useCallback((record?: ItineraryRecord) => {
    if (!record?.routingSnapshot) { setEditingManualId(undefined); setManualDraft(newManualDraft()); return; }
    const snapshot = record.routingSnapshot;
    const cityId = (name: string | null | undefined) => db.cities.find((city) => city.name.toLocaleLowerCase() === (name || "").toLocaleLowerCase())?.id || "";
    const routing: RoutingDay[] = snapshot.routing.map((row, index) => ({
      day: row.day, is_day_zero: row.day === 0, date: "", city_id: cityId(row.overnight_city || row.destination_city),
      to_city_id: cityId(row.destination_city), to_city_ids: (row.to_cities || []).map(cityId).filter(Boolean),
      from_city: row.from_city || "", to_city: row.destination_city || "", travel_by: row.travel_mode as RoutingDay["travel_by"],
      program: row.program_text || "", program_mode: "text", overnight: Boolean(row.overnight_city),
      tours_selected_by_city: Object.fromEntries(Object.entries(row.tour_titles_by_city || {}).map(([name, titles]) => [cityId(name), titles]).filter(([id]) => Boolean(id))),
      tour_title: row.tour_titles?.[0] || "",
    }));
    setEditingManualId(record.id);
    setManualDraft({ ...newManualDraft(), nights: snapshot.nights, new_program_name: snapshot.programmeName, new_program_code: snapshot.programmeCode, program_name: snapshot.programmeName, program_code: snapshot.programmeCode, tour_start_city: snapshot.startCity, departure_city: snapshot.startCity, tour_end_city: snapshot.endCity, routing });
  }, [db.cities, newManualDraft]);
  const updateManualDraft = useCallback((patch: Partial<QuoteDraft>) => setManualDraft((current) => current ? { ...current, ...patch } : current), []);
  const saveManualRouting = useCallback(async () => {
    if (!manualDraft || savingManual) return;
    setSavingManual(true);
    try {
      const newCode = (manualDraft.new_program_code || manualDraft.program_code || "").trim().toUpperCase(); const newName = (manualDraft.new_program_name || manualDraft.program_name || "").trim();
      if (!editingManualId && (!newCode || !newName)) throw new Error("Programme Code and Programme Name are required before saving a routing.");
      const cloudRoutings = await listCloudRoutings(true);
      const editingRecord = editingManualId ? records.find((record) => record.id === editingManualId) : undefined;
      const editingCloudRoute = editingRecord ? cloudRoutings.find((row) => row.programme_id === editingRecord.programmeId) : undefined;
      if (editingManualId && (!editingCloudRoute || !editingCloudRoute.active)) throw new Error("This Manual Routing is no longer active in CRM Cloud. Refresh the Itinerary Master before editing.");
      if (editingManualId) {
        if (access.role !== "Super Admin" || !editingRecord || !editingCloudRoute) throw new Error("Only a Super Admin may edit an active cloud routing.");
        if (editingCloudRoute.updated_at !== editingRecord.cloudSyncedAt) throw new Error("This routing changed in CRM Cloud. Refresh before editing.");
        const revision = prepareManualRoutingCloudRevision(manualDraft, db.cities, user?.name || "Routing editor", editingRecord);
        if (!window.confirm(`Save changes to ${revision.programmeName} (${revision.programmeCode})? The cloud routing will be updated; existing quotations and finalized brochure pricing snapshots will remain unchanged and may need review.`)) return;
        // Cloud-first: a failed/conflicting server update must NEVER overwrite local route snapshots.
        const synced = await syncRoutingToCloud(revision, editingCloudRoute.updated_at, true);
        try {
          const local = (await listItineraries()).find((item) => item.id === revision.id);
          if (!local || (local.status !== "Published" && !local.portalPublication)) {
            const next = local
              ? { ...local, title: revision.title, code: revision.code, programmeId: revision.programmeId,
                  programmeName: revision.programmeName, programmeCode: revision.programmeCode,
                  nights: revision.nights, daysCount: revision.daysCount, startCity: revision.startCity,
                  endCity: revision.endCity, route: revision.route, days: revision.days,
                  routingFingerprint: revision.routingFingerprint, routingSnapshot: revision.routingSnapshot,
                  status: "Routing Saved" as const, sourceQuotationId: "",
                  cloudSyncStatus: "Cloud Synced" as const, cloudSyncedAt: synced.updated_at,
                  cloudActive: true, updatedBy: user?.name || "Routing editor", updatedAt: new Date().toISOString(),
                  costingQuoteId: undefined, brochureId: undefined, brochureVersionId: undefined,
                  costingVersion: undefined, pricingValidity: undefined, pricingCoverage: undefined }
              : { ...revision, cloudSyncStatus: "Cloud Synced" as const, cloudSyncedAt: synced.updated_at };
            await saveItinerary(next, { replaceRoutingSnapshot: true });
          }
        } catch (localError) {
          toast.warning("Routing updated in CRM Cloud; local draft cache could not be updated. Refresh before continuing.");
        }
        await refreshCloud();
        setExpandedId(revision.id);
        setManualDraft(null);
        setEditingManualId(undefined);
        toast.success("Routing changes saved to CRM Cloud. Earlier quotation snapshots were preserved.");
        return;
      }
      resolveProgrammeForNewRouting(manualDraft, getPrograms(), cloudRoutings);
      if (!window.confirm(`Save a new routing for ${newName} (${newCode}) to Itinerary Master? Existing quotations and browser-saved routing snapshots will remain unchanged.`)) return;
      const programmeIdentity = newProgrammeRoutingIdentity(manualDraft);
      const result = await saveManualRoutingToItineraryMaster(manualDraft, db.cities, user?.name || "Manual routing author", undefined, programmeIdentity);
      await setItineraryCloudSyncStatus(result.itinerary.id, "Local Saved");
      try { await syncRoutingToCloud(result.itinerary, editingManualId ? records.find((record) => record.id === editingManualId)?.cloudSyncedAt : undefined, true); await setItineraryCloudSyncStatus(result.itinerary.id, "Cloud Synced"); }
      catch (error) { const message = error instanceof Error ? error.message : "CRM Cloud did not confirm the routing."; await setItineraryCloudSyncStatus(result.itinerary.id, "Sync Failed", message); throw new Error(`Local Saved · Sync Failed: ${message}`); }
      await refreshCloud(); setExpandedId(result.itinerary.id); setManualDraft(null); setEditingManualId(undefined);
      toast.success(editingManualId ? "Local Saved · Cloud Synced." : "Local Saved · Cloud Synced.");
    } catch (error) { toast.error(error instanceof Error ? error.message : "Manual routing could not be saved."); }
    finally { setSavingManual(false); }
  }, [access.role, db.cities, editingManualId, manualDraft, records, refreshCloud, savingManual, user?.name]);
  const syncExisting = useCallback(async () => {
    setSyncingExisting(true);
    try {
      const local = explicitlySavedRoutingItineraries(await listItineraries()).filter((record) => record.cloudSyncStatus !== "Cloud Synced");
      if (!local.length) { toast.message("No explicitly saved local routings are available to sync."); return; }
      for (const record of local) { if (!window.confirm(`Reuse registered Programme “${record.programmeName}” (${record.programmeCode}) and sync this routing?`)) continue; await setItineraryCloudSyncStatus(record.id, "Local Saved"); try { await syncRoutingToCloud(record, undefined, true); await setItineraryCloudSyncStatus(record.id, "Cloud Synced"); } catch (error) { await setItineraryCloudSyncStatus(record.id, "Sync Failed", error instanceof Error ? error.message : "Cloud sync failed."); throw error; } }
      await refreshCloud();
      toast.success(`${local.length} local routing${local.length === 1 ? "" : "s"} verified and Cloud Synced.`);
    } catch (error) { toast.error(`Sync Failed: ${error instanceof Error ? error.message : "CRM Cloud did not confirm the routing."}`); }
    finally { setSyncingExisting(false); }
  }, [refreshCloud]);
  const changeCloudStatus = useCallback(async (record: ItineraryRecord, active: boolean) => {
    if (!record.cloudSyncedAt) return;
    try {
      await setCloudRoutingActive(record.programmeId, active, record.cloudSyncedAt);
      await refreshCloud();
      toast.success(active ? "Programme reactivated in CRM Cloud." : "Programme deactivated in CRM Cloud.");
    } catch (error) { toast.error(error instanceof Error ? error.message : "Programme status could not be changed."); }
  }, [refreshCloud]);

  const deleteRouting = useCallback(async (record: ItineraryRecord) => {
    if (access.role !== "Super Admin" || !record.cloudSyncedAt || record.cloudDeletedAt || cloudMutationId) return;
    const requiredCode = record.programmeCode;
    const entered = window.prompt(`DELETE routing ${record.programmeName} (${requiredCode}) from the active Itinerary Master? It will be hidden from Costing but its Programme Code and historical quotations remain preserved. Type the exact Programme Code to confirm:`);
    if (entered === null) return;
    if (entered.trim().toUpperCase() !== requiredCode.trim().toUpperCase()) {
      toast.error("Programme Code did not match. Nothing was deleted.");
      return;
    }
    setCloudMutationId(record.id);
    try {
      await deleteCloudRouting(record.programmeId, requiredCode, record.cloudSyncedAt);
      if (editingManualId === record.id) { setManualDraft(null); setEditingManualId(undefined); }
      setExpandedId("");
      await refreshCloud();
      toast.success("Routing removed from active Itinerary Master. Historical records and reserved Programme Code preserved.");
    } catch (error) { toast.error(error instanceof Error ? error.message : "Routing could not be removed."); }
    finally { setCloudMutationId(""); }
  }, [access.role, cloudMutationId, editingManualId, refreshCloud]);
  const restoreRouting = useCallback(async (record: ItineraryRecord) => {
    if (access.role !== "Super Admin" || !record.cloudSyncedAt || !record.cloudDeletedAt || cloudMutationId) return;
    if (!window.confirm(`Restore ${record.programmeName} (${record.programmeCode}) as an active routing?`)) return;
    setCloudMutationId(record.id);
    try {
      await restoreCloudRouting(record.programmeId, record.cloudSyncedAt);
      await refreshCloud();
      toast.success("Routing restored to the active Itinerary Master.");
    } catch (error) { toast.error(error instanceof Error ? error.message : "Routing could not be restored."); }
    finally { setCloudMutationId(""); }
  }, [access.role, cloudMutationId, refreshCloud]);

  useEffect(() => {
    let mounted = true;
    refreshCloud()
      .catch(() => mounted && setRecords([]))
      .finally(() => mounted && setLoading(false));
    return () => { mounted = false; };
  }, [refreshCloud]);

  const programmeRegistry = useMemo(
    () => buildProgrammeRoutingRegistry(programmes, quotes, brochures, costingDrafts, db.cities),
    [programmes, quotes, brochures, costingDrafts, db.cities],
  );
  const rows = useMemo(() => explicitlySavedRoutingItineraries(records).flatMap((record) => {
    const routing = explicitRoutingSnapshot(record, programmes);
    if (!routing) return [];
    const term = search.trim().toLocaleLowerCase();
    const searchable = [
      routing.programmeName,
      routing.programmeCode,
      routing.startCity,
      routing.endCity,
      routing.routingSummary,
    ].join(" ").toLocaleLowerCase();
    return !term || searchable.includes(term) ? [{ record, routing }] : [];
  }).sort((left, right) => right.routing.savedAt.localeCompare(left.routing.savedAt)), [records, programmes, search]);

  return (
    <div className="min-h-full bg-slate-100/70 p-4 sm:p-6">
      <div className="mx-auto max-w-[1700px]">
        <header className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl border bg-white text-slate-800 shadow-sm"><BookOpen className="h-5 w-5" /></div>
            <div>
              <h1 className="text-xl font-bold tracking-tight text-slate-900">Itinerary Master</h1>
              <p className="text-xs text-slate-500 sm:text-sm">Explicitly saved customized routings, linked to their canonical Programme and editable itinerary content.</p>
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            {access.role === "Super Admin" && <Button variant="outline" className="h-9 text-xs" onClick={() => setShowDeleted((value) => !value)}>{showDeleted ? "Hide Deleted" : "Show Deleted"}</Button>}
            <Button variant="outline" className="h-9 text-xs" disabled={syncingExisting} onClick={() => void syncExisting()}>{syncingExisting ? "Syncing…" : "Sync Existing Saved Routings to CRM Cloud"}</Button>
            <Button className="h-9 text-xs" onClick={() => startManualRouting()}><Plus className="mr-2 h-4 w-4" />Create Manual Routing</Button>
            <Link to="/brochures/itineraries"><Button variant="outline" className="h-9 text-xs"><BookOpen className="mr-2 h-4 w-4" />Open Itinerary Builder</Button></Link>
          </div>
        </header>

        {manualDraft && <ManualRoutingForm draft={manualDraft} set={updateManualDraft} cities={manualRoutingCities} editing={Boolean(editingManualId)} saving={savingManual} onSave={() => void saveManualRouting()} onCancel={() => { setManualDraft(null); setEditingManualId(undefined); }} />}

        <Card className="mb-3 p-3">
          <div className="relative max-w-xl">
            <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <Input className="h-9 bg-white pl-9 text-xs" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search Programme, code, city or route…" />
          </div>
          <p className="mt-2 text-[10px] text-slate-500">Only routings explicitly saved from Quotation Builder or Create Manual Routing are listed. Programme Master records without an explicit routing save are not imported here.</p>
        </Card>

        <Card className="overflow-hidden p-0">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[1450px] text-left text-xs">
              <thead className="bg-slate-100 text-[10px] uppercase text-slate-600">
                <tr>
                  <th className="p-2">Itinerary / Package Name</th>
                  <th className="p-2">Linked Programme</th>
                  <th className="p-2">Duration</th>
                  <th className="p-2">Routing Summary</th>
                  <th className="p-2">Starting / Ending City</th>
                  <th className="p-2">Brochure Costing Status</th>
                  <th className="p-2">Pricing Version / Coverage</th>
                  <th className="p-2">Itinerary Status</th>
                  <th className="p-2">Actions</th>
                </tr>
              </thead>
              <tbody>
                {rows.map(({ record, routing }) => {
                  // Persisted Brochure snapshots are authoritative; a saved
                  // Ready-for-Review snapshot must not depend on a legacy quote
                  // cache before it can be shown against this routing.
                  const pricingVersion = brochures
                    .filter((version) => version.status !== "Draft" && version.status !== "Archived")
                    .filter((version) => version.programme_id === routing.programmeId)
                    .filter((version) => !routing.routingFingerprint || !version.route_fingerprint || version.route_fingerprint === routing.routingFingerprint)
                    .sort((left, right) => right.version - left.version || right.updated_at.localeCompare(left.updated_at))[0];
                  const costingComplete = Boolean(pricingVersion);
                  const costingLabel = pricingVersion?.status === "Published" ? "Published" : pricingVersion ? "Costing Saved" : "Costing Pending";
                  const coverage = pricingVersion ? brochurePricingCoverage(pricingVersion) : undefined;
                  const itineraryStatus = record.cloudDeletedAt ? "Deleted" : record.status === "Published"
                    ? "Published"
                    : record.status === "Routing Saved"
                      ? "Routing Saved / Draft"
                      : "Draft";
                  const expanded = expandedId === record.id;
                  return (
                    <Fragment key={record.id}>
                      <tr className="border-t align-top hover:bg-slate-50">
                        <td className="min-w-48 p-2 font-semibold">{record.title || routing.programmeName}<div className="text-[10px] font-normal text-slate-500">{record.code || routing.programmeCode}</div></td>
                        <td className="p-2">{routing.programmeName}<div className="text-[10px] text-slate-500">{routing.programmeCode} · ID {routing.programmeId}</div></td>
                        <td className="whitespace-nowrap p-2">{routing.nights}N / {routing.daysCount}D</td>
                        <td className="max-w-80 p-2 text-slate-600">{routing.routingSummary || "Routing details unavailable"}</td>
                        <td className="p-2">{routing.startCity || "—"} → {routing.endCity || "—"}</td>
                        <td className="p-2"><Badge variant={costingComplete ? "default" : "secondary"}>{costingLabel}</Badge></td>
                        <td className="p-2">{pricingVersion ? `V${pricingVersion.version} · ${coverage?.configured_pax_range || "Pax range unavailable"}` : "—"}<div className="text-[10px] text-slate-500">{coverage ? `${coverage.readiness} · ${coverage.valid_scenarios} scenarios` : "No finalized pricing snapshot"}</div></td>
                        <td className="p-2"><Badge variant={itineraryStatus === "Published" ? "default" : "secondary"}>{itineraryStatus}</Badge></td>
                        <td className="p-2"><div className="flex flex-wrap gap-1">
                          <Button size="sm" variant="outline" className="h-7 px-2 text-[10px]" onClick={() => setExpandedId(expanded ? "" : record.id)}><Eye className="mr-1 h-3 w-3" />{expanded ? "Hide Routing" : "View Routing"}</Button>
                          {access.role === "Super Admin" && !record.cloudDeletedAt && <Button size="sm" variant="outline" className="h-7 px-2 text-[10px]" disabled={Boolean(cloudMutationId)} onClick={() => void changeCloudStatus(record, !record.cloudActive)}>{record.cloudActive ? "Deactivate" : "Reactivate"}</Button>}
                          <Button size="sm" variant="outline" className="h-7 px-2 text-[10px]" disabled={access.role !== "Super Admin" || !record.cloudActive || Boolean(record.cloudDeletedAt) || Boolean(cloudMutationId)} title={access.role !== "Super Admin" ? "Super Admin permission required." : !record.cloudActive ? "Reactivate before editing." : "Edit this saved cloud routing in Itinerary Master."} onClick={() => { startManualRouting(record); window.scrollTo({ top: 0, behavior: "smooth" }); }}><Pencil className="mr-1 h-3 w-3" />Edit Routing</Button>
                          {access.role === "Super Admin" && (record.cloudDeletedAt
                            ? <Button size="sm" variant="outline" className="h-7 px-2 text-[10px]" disabled={Boolean(cloudMutationId)} onClick={() => void restoreRouting(record)}><RotateCcw className="mr-1 h-3 w-3" />Restore</Button>
                            : <Button size="sm" variant="destructive" className="h-7 px-2 text-[10px]" disabled={Boolean(cloudMutationId)} onClick={() => void deleteRouting(record)}><Trash2 className="mr-1 h-3 w-3" />Delete</Button>)}
                          {!record.cloudDeletedAt && <Link to="/brochures/itineraries" search={{ itineraryId: record.id }}><Button size="sm" className="h-7 px-2 text-[10px]">Complete Itinerary</Button></Link>}
                        </div></td>
                      </tr>
                      {expanded && <tr key={`${record.id}-routing`} className="border-t bg-slate-50"><td colSpan={9} className="p-3"><div className="space-y-2">{routing.routing.map((day) => <div key={`${record.id}-${day.day}`} className="grid gap-1 rounded border bg-white p-2 text-[10px] md:grid-cols-[70px_1fr_1.5fr_1fr_90px]"><strong>{day.day === 0 ? "Day 0" : `Day ${day.day}`}</strong><span>{day.from_city || routing.startCity || "—"}</span><span>{(day.to_cities?.length ? day.to_cities : [...(day.intermediate_cities || []), day.destination_city || ""].filter(Boolean)).join(" → ") || "—"}</span><span>{day.tour_titles?.join(" · ") || Object.values(day.tour_titles_by_city || {}).flat().join(" · ") || day.program_text || "—"}</span><span>{day.overnight_city ? `Overnight: ${day.overnight_city}` : day.travel_mode || "Departure"}</span></div>)}</div></td></tr>}
                    </Fragment>
                  );
                })}
                {loading && <tr><td colSpan={9} className="p-6 text-center text-slate-500">Loading explicitly saved routing records…</td></tr>}
                {!loading && !rows.length && <tr><td colSpan={9} className="p-8 text-center text-slate-500">No explicitly saved routing records yet. Continue in Quotation Builder does not save to this master.</td></tr>}
              </tbody>
            </table>
          </div>
          <p className="border-t px-3 py-2 text-[10px] text-slate-500">Pricing is shown only when a finalized eligible snapshot matches this canonical Programme and routing identity. No prices are inferred or recalculated here.</p>
        </Card>
      </div>
    </div>
  );
}
