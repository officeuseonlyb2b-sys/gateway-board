import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { Plus, Pencil, Trash2, MapPin, Route as RouteIcon, Download, Upload } from "lucide-react";
import { toast } from "sonner";
import { db, useDB, type DestinationCity, type DestinationTour } from "@/lib/mock-store";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { notify } from "@/lib/notify";
import { destinationsRemote } from "@/lib/destinations-remote";
import { setDestinationToursArchived, getMasterSyncState, subscribeMasterSync } from "@/lib/masters-remote";
import { getBulkMutationTargetFailureReason, isVerifiedBulkMutationTarget } from "@/lib/bulk-mutation-gate";
import { useAccessProfile } from "@/lib/crm/access";
import { matchesTourSearch, normalizeTourCode, tourCodeOf, tourMasterLabel } from "@/lib/tour-master";
import { MasterExcelDialog } from "@/components/MasterExcelDialog";
import { downloadMasterTemplate, exportMasterExcel } from "@/lib/master-excel-transfer";
import { useVisibleSelection } from "@/lib/use-visible-selection";
import { BulkActionsToolbar } from "@/components/BulkActionsToolbar";
import { Checkbox } from "@/components/ui/checkbox";

export const Route = createFileRoute("/_authenticated/destinations")({
  head: () => ({ meta: [{ title: "Destinations — MP Tourism Hub" }] }),
  component: DestinationsPage,
});

function DestinationsPage() {
  const access = useAccessProfile();
  const readOnly = !access.canManageCostingMasters;
  const data = useDB();
  const cities = useMemo(
    () => data.destination_cities
      .filter((city) => !(city as DestinationCity & { retired_at?: string | null }).retired_at)
      .sort((a, b) => a.name.localeCompare(b.name)),
    [data.destination_cities],
  );
  const [selectedId, setSelectedId] = useState<string>("");
  const [tourSearch, setTourSearch] = useState("");
  // Archived Tours remain in the audit/history database, not in the normal master UI.
  const [showArchivedTours, setShowArchivedTours] = useState(false);
  const [excelOpen, setExcelOpen] = useState(false);

  useEffect(() => {
    if (!selectedId && cities.length) setSelectedId(cities[0].id);
    if (selectedId && !cities.find((c) => c.id === selectedId)) setSelectedId(cities[0]?.id ?? "");
  }, [cities, selectedId]);

  const tours = useMemo(
    () =>
      data.destination_tours
        .filter((t) => t.city_id === selectedId && (!!t.archived_at === showArchivedTours))
        .filter((t) => matchesTourSearch(t, tourSearch))
        .sort((a, b) => tourCodeOf(a).localeCompare(tourCodeOf(b))),
    [data.destination_tours, selectedId, tourSearch, showArchivedTours],
  );

  const [cityOpen, setCityOpen] = useState(false);
  const [editingCity, setEditingCity] = useState<DestinationCity | null>(null);
  const [tourOpen, setTourOpen] = useState(false);
  const [editingTour, setEditingTour] = useState<DestinationTour | null>(null);
  const selection = useVisibleSelection(tours.map((tour) => tour.id));
  const [bulkEditOpen, setBulkEditOpen] = useState(false);
  const [bulkSelectedTours, setBulkSelectedTours] = useState<DestinationTour[]>([]);
  const [bulkChangeTitle, setBulkChangeTitle] = useState(false);
  const [bulkChangeDescription, setBulkChangeDescription] = useState(false);
  const [bulkTitle, setBulkTitle] = useState("");
  const [bulkDescription, setBulkDescription] = useState("");
  const [bulkSaving, setBulkSaving] = useState(false);
  const [bulkResults, setBulkResults] = useState<DestinationTour[] | null>(null);
  const bulkEditEnabled = import.meta.env.VITE_ENABLE_DESTINATION_BULK_EDIT === "true";
  const selectedTours = tours.filter((tour) => selection.selected.has(tour.id));
  const allCityTours = data.destination_tours.filter((tour) => tour.city_id === selectedId && !tour.archived_at);
  const archivedCityTours = data.destination_tours.filter((tour) => tour.city_id === selectedId && !!tour.archived_at);
  const [archiveDialogOpen, setArchiveDialogOpen] = useState(false);
  const [archiveTargets, setArchiveTargets] = useState<DestinationTour[]>([]);
  const [archiveRestore, setArchiveRestore] = useState(false);
  const [archiveReason, setArchiveReason] = useState("");
  const [archiveConfirmation, setArchiveConfirmation] = useState("");
  const [archiveBusy, setArchiveBusy] = useState(false);
  const masterSync = useSyncExternalStore(subscribeMasterSync, getMasterSyncState, getMasterSyncState);
  const archiveEnabled = !readOnly && import.meta.env.VITE_ENABLE_DESTINATION_ARCHIVE === "true" && isVerifiedBulkMutationTarget() && masterSync.status === "ready";
  const bulkWriteEnvironmentReady = isVerifiedBulkMutationTarget() && masterSync.status === "ready";
  const bulkEditSaveEnabled = !readOnly && bulkEditEnabled && bulkWriteEnvironmentReady;
  const deleteDisabledReason = readOnly ? "Only an active linked Super Admin can remove Tours." : import.meta.env.VITE_ENABLE_DESTINATION_ARCHIVE !== "true" ? "History-safe Tour Delete is not enabled in this build. An approved database migration and API target are required." : !isVerifiedBulkMutationTarget() ? (getBulkMutationTargetFailureReason() ?? "The API target is not approved.") : masterSync.status !== "ready" ? `Master synchronization is ${masterSync.status}: ${masterSync.message || "Refresh and retry."}` : "Tour timestamps are missing; refresh and retry.";

  const tourCount = (cityId: string) =>
    data.destination_tours.filter((t) => t.city_id === cityId && !t.archived_at).length;

  async function deleteCity(c: DestinationCity) {
    if (readOnly) {
      toast.error("Only an active linked Super Admin can remove destinations.");
      return;
    }
    if (import.meta.env.VITE_ENABLE_DESTINATION_BULK_DELETE !== "true" ||
        import.meta.env.VITE_ENABLE_DESTINATION_ARCHIVE !== "true" ||
        !isVerifiedBulkMutationTarget()) {
      toast.error(getBulkMutationTargetFailureReason() ?? "Destination deletion is not approved in this build.");
      return;
    }
    if (masterSync.status !== "ready") {
      toast.error(`Master synchronization is ${masterSync.status}. Refresh before deleting a city.`);
      return;
    }
    const linked = data.destination_tours.filter((tour) => tour.city_id === c.id);
    const active = linked.filter((tour) => !tour.archived_at);
    if (active.length) {
      toast.error(`First remove the ${active.length} active Tour(s) from ${c.name}, then delete the City.`, { duration: 9000 });
      return;
    }
    const confirmation = `DELETE CITY ${c.name} AND ${linked.length} ARCHIVED TOURS`;
    try {
      const result = await destinationsRemote.deleteCity(c.id, confirmation);
      toast.success(`${c.name} removed from active CRM. ${result.deletedTours} historical Tour(s) and their Codes preserved. Audit #${result.cityAuditId}.`, { duration: 9000 });
    } catch (error) {
      toast.error((error as Error).message, { duration: 12000 });
    }
  }
  function deleteTour(t: DestinationTour) {
    // Remove from active masters with an audited reversible status change.
    // Never issue a direct REST DELETE that breaks Tour Code history.
    openArchiveDialog([t], false);
  }

  function openBulkEditor() {
    const selected = tours.filter((tour) => selection.selected.has(tour.id));
    setBulkSelectedTours(selected);
    setBulkChangeTitle(false);
    setBulkChangeDescription(false);
    setBulkTitle("");
    setBulkDescription("");
    setBulkResults(null);
    setBulkEditOpen(true);
  }

  async function submitBulkEdit() {
    if (!bulkChangeTitle && !bulkChangeDescription) {
      toast.error("Select Title and/or Description to change.");
      return;
    }
    if (bulkChangeTitle && !bulkTitle.trim()) {
      toast.error("Tour Title cannot be blank.");
      return;
    }
    if (bulkSelectedTours.length > 200) {
      toast.error("Select no more than 200 tours per bulk edit.");
      return;
    }
    if (bulkSelectedTours.some((tour) => !tour.updated_at)) {
      toast.error("Authoritative timestamps are missing. Refresh the destination records and retry.");
      return;
    }

    setBulkSaving(true);
    try {
      const updated = await destinationsRemote.bulkEditTours({
        tourIds: bulkSelectedTours.map((tour) => tour.id),
        changeTitle: bulkChangeTitle,
        title: bulkChangeTitle ? bulkTitle.trim() : null,
        changeDescription: bulkChangeDescription,
        description: bulkChangeDescription ? bulkDescription.trim() || null : null,
        expectedUpdatedAt: Object.fromEntries(
          bulkSelectedTours.map((tour) => [tour.id, tour.updated_at!]),
        ),
      });
      if (updated.length !== bulkSelectedTours.length) {
        throw new Error(`The database returned ${updated.length} row(s) for ${bulkSelectedTours.length} selected tour(s).`);
      }
      setBulkResults(updated);
      selection.clear();
      toast.success(`Bulk edit completed for ${updated.length} tour(s).`);
    } catch (error) {
      toast.error((error as Error).message);
    } finally {
      setBulkSaving(false);
    }
  }

  function openArchiveDialog(targets: DestinationTour[], restore: boolean) {
    if (!targets.length) return;
    if (targets.length > 200) {
      toast.error("Select no more than 200 tours per Delete operation.");
      return;
    }
    setArchiveTargets(targets);
    setArchiveRestore(restore);
    setArchiveReason("");
    setArchiveConfirmation("");
    setArchiveDialogOpen(true);
  }

  async function submitArchive() {
    const confirmation = archiveRestore ? "RESTORE TOURS" : "DELETE TOURS";
    if (archiveConfirmation !== confirmation) {
      toast.error("Type the exact confirmation to continue.");
      return;
    }
    if (!archiveRestore && !archiveReason.trim()) {
      toast.error("A Delete reason is required.");
      return;
    }
    setArchiveBusy(true);
    try {
      const result = await setDestinationToursArchived({
        tourIds: archiveTargets.map((tour) => tour.id),
        scopeDestinationId: selectedId,
        expectedUpdatedAt: Object.fromEntries(archiveTargets.map((tour) => [tour.id, tour.updated_at ?? ""])),
        reason: archiveRestore ? "" : archiveReason.trim(),
        restore: archiveRestore,
      });
      toast.success(`${result.updatedCount} Tour(s) ${archiveRestore ? "restored" : "removed from active lists"}. Historical records retained. Audit #${result.auditId}`);
      setArchiveDialogOpen(false);
      selection.clear();
    } catch (error) {
      toast.error((error as Error).message);
    } finally {
      setArchiveBusy(false);
    }
  }

  const selectedCity = cities.find((c) => c.id === selectedId);

  return (
    <div className="p-6 lg:p-8 space-y-6 max-w-[1600px] mx-auto">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
        <h1 className="text-2xl font-bold tracking-tight">Destinations</h1>
        <p className="text-sm text-muted-foreground mt-1">
          Master data for immutable Tour Codes and tour titles. Used by Entrances and Guide modules.
        </p>
        </div><div className="flex gap-2"><Button variant="outline" size="sm" onClick={() => setExcelOpen(true)}><Upload className="mr-1 h-4 w-4" />Import Excel</Button><Button variant="outline" size="sm" onClick={() => downloadMasterTemplate("destinations")}>Template</Button><Button size="sm" onClick={() => exportMasterExcel("destinations")}><Download className="mr-1 h-4 w-4" />Export Excel</Button></div></div>

      <div className="grid grid-cols-1 lg:grid-cols-4 gap-6">
        {/* City panel */}
        <Card className="p-4 lg:col-span-1 h-fit">
          <div className="flex items-center justify-between mb-3">
            <h3 className="font-semibold text-sm">Cities</h3>
            {!readOnly && (
              <Button
                size="sm"
                variant="outline"
                onClick={() => {
                  setEditingCity(null);
                  setCityOpen(true);
                }}
              >
                <Plus className="h-3.5 w-3.5 mr-1" /> Add City
              </Button>
            )}
          </div>
          {cities.length === 0 ? (
            <div className="text-center py-8 text-sm text-muted-foreground">
              <MapPin className="h-8 w-8 mx-auto text-muted-foreground/30 mb-2" />
              No cities yet.
            </div>
          ) : (
            <ul className="space-y-1">
              {cities.map((c) => {
                const active = c.id === selectedId;
                return (
                  <li key={c.id}>
                    <button
                      onClick={() => setSelectedId(c.id)}
                      className={cn(
                        "w-full flex items-center gap-2 px-3 py-2 rounded-md text-sm transition-colors group",
                        active ? "bg-primary text-primary-foreground" : "hover:bg-muted",
                      )}
                    >
                      <MapPin className="h-3.5 w-3.5" />
                      <span className="flex-1 text-left truncate">{c.name}</span>
                      <Badge
                        variant="secondary"
                        className={cn(
                          "text-[10px]",
                          active && "bg-primary-foreground/20 text-primary-foreground",
                        )}
                      >
                        {tourCount(c.id)}
                      </Badge>
                      {!readOnly && (
                        <span
                          className="opacity-0 group-hover:opacity-100 flex gap-0.5"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <span
                            role="button"
                            className={cn(
                              "p-0.5 rounded hover:bg-black/10",
                              active && "hover:bg-white/20",
                            )}
                            onClick={() => {
                              setEditingCity(c);
                              setCityOpen(true);
                            }}
                          >
                            <Pencil className="h-3 w-3" />
                          </span>
                          <span
                            role="button"
                            className={cn(
                              "p-0.5 rounded hover:bg-black/10",
                              active && "hover:bg-white/20",
                            )}
                            onClick={() => deleteCity(c)}
                          >
                            <Trash2 className="h-3 w-3" />
                          </span>
                        </span>
                      )}
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </Card>

        {/* Tours panel */}
        <Card className="p-0 lg:col-span-3 overflow-hidden">
          {!selectedCity ? (
            <div className="p-12 text-center">
              <RouteIcon className="h-10 w-10 mx-auto text-muted-foreground/30 mb-3" />
              <div className="font-medium">Select or add a city to manage tours.</div>
            </div>
          ) : (
            <>
              <div className="flex flex-wrap items-center gap-3 px-5 py-3 border-b">
                <div>
                  <div className="font-semibold">Tours in {selectedCity.name}</div>
                  <div className="text-xs text-muted-foreground">{allCityTours.length} active / {archivedCityTours.length} archived</div>
                </div>
                <Button
                  size="sm"
                  variant={showArchivedTours ? "default" : "outline"}
                  onClick={() => { setShowArchivedTours(!showArchivedTours); setTourSearch(""); selection.clear(); }}
                >
                  {showArchivedTours ? "Show Active Tours" : `Archived Tours (${archivedCityTours.length})`}
                </Button>
                <Input
                  value={tourSearch}
                  onChange={(event) => setTourSearch(event.target.value)}
                  placeholder="Search Tour Code or Title…"
                  className="h-9 w-56"
                />
                {!readOnly && !showArchivedTours && (
                  <Button
                    size="sm"
                    onClick={() => {
                      setEditingTour(null);
                      setTourOpen(true);
                    }}
                  >
                    <Plus className="h-4 w-4 mr-1.5" /> Add Tour
                  </Button>
                )}
                {!readOnly && !showArchivedTours && (
                  <Button size="sm" variant="outline" onClick={() => openArchiveDialog(allCityTours, false)} disabled={allCityTours.length === 0}>
                    Delete All Tours in {selectedCity.name}
                  </Button>
                )}
                {!readOnly && showArchivedTours && (
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={!archiveEnabled || archivedCityTours.length === 0 || archivedCityTours.length > 200}
                    onClick={() => openArchiveDialog(archivedCityTours, true)}
                  >
                    Restore All Archived Tours in {selectedCity.name}
                  </Button>
                )}
              </div>
              {tours.length === 0 ? (
                <div className="p-12 text-center">
                  <div className="text-sm text-muted-foreground mb-3">
                    {showArchivedTours ? "No archived tours in this destination." : "No active tours for this city yet."}
                  </div>
                  {!readOnly && !showArchivedTours && (
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => {
                        setEditingTour(null);
                        setTourOpen(true);
                      }}
                    >
                      <Plus className="h-4 w-4 mr-1.5" /> Add First Tour
                    </Button>
                  )}
                </div>
              ) : (
                <>
                {!showArchivedTours && <div className="px-5 pt-3">
                  <BulkActionsToolbar count={selection.count} onClear={selection.clear} onEdit={openBulkEditor} onDelete={() => openArchiveDialog(selectedTours, false)} editDisabled={readOnly} editDisabledReason="Your role cannot edit destination masters" />

                </div>}
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead className="w-10">{!showArchivedTours && <Checkbox aria-label="Select all visible tours" checked={selection.all} onCheckedChange={selection.toggleAll} />}</TableHead>
                      <TableHead>Tour Code</TableHead>
                      <TableHead>Tour Title</TableHead>
                      <TableHead>Description</TableHead>
                      <TableHead className="w-24 text-right">Actions</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {tours.map((t) => (
                      <TableRow key={t.id}>
                        <TableCell>{!showArchivedTours && <Checkbox aria-label={`Select ${t.title}`} checked={selection.selected.has(t.id)} onCheckedChange={() => selection.toggle(t.id)} />}</TableCell>
                        <TableCell className="font-mono text-xs font-semibold">{tourCodeOf(t)}</TableCell>
                        <TableCell className="font-medium">{t.title}</TableCell>
                        <TableCell className="text-muted-foreground text-xs max-w-xl whitespace-pre-wrap break-words leading-relaxed">
                          {t.description || "—"}
                        </TableCell>
                        <TableCell className="text-right">
                          {showArchivedTours ? (
                            <Button size="sm" variant="outline" disabled={!archiveEnabled} onClick={() => openArchiveDialog([t], true)}>Restore</Button>
                          ) : !readOnly && (
                            <>
                              <Button
                                variant="ghost"
                                size="icon"
                                onClick={() => {
                                  setEditingTour(t);
                                  setTourOpen(true);
                                }}
                              >
                                <Pencil className="h-4 w-4" />
                              </Button>
                              <Button variant="ghost" size="icon" onClick={() => deleteTour(t)}>
                                <Trash2 className="h-4 w-4 text-destructive" />
                              </Button>
                            </>
                          )}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
                </>
              )}
            </>
          )}
        </Card>
      </div>

      <Dialog
        open={bulkEditOpen}
        onOpenChange={(open) => {
          setBulkEditOpen(open);
          if (!open) {
            setBulkResults(null);
            setBulkSelectedTours([]);
          }
        }}
      >
        <DialogContent className="max-h-[90vh] max-w-4xl overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Bulk Edit Tours</DialogTitle>
            <DialogDescription>
              Review the selected tours, choose which fields to change, and confirm the preview.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4">
            <div className="rounded-md border bg-muted/30 px-3 py-2 text-sm font-medium">
              {bulkSelectedTours.length} tour(s) selected
              {bulkSelectedTours.length > 200 && (
                <span className="ml-2 text-destructive">The RPC limit is 200 tours per request.</span>
              )}
            </div>

            {bulkResults ? (
              <section className="space-y-2" aria-live="polite">
                <h3 className="font-semibold">Database results: {bulkResults.length} tour(s) updated</h3>
                <div className="max-h-80 overflow-auto rounded-md border">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Tour Code</TableHead>
                        <TableHead>Tour Title</TableHead>
                        <TableHead>Description</TableHead>
                        <TableHead>Database updated_at</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {bulkResults.map((tour) => (
                        <TableRow key={tour.id}>
                          <TableCell className="font-mono text-xs">{tourCodeOf(tour)}</TableCell>
                          <TableCell>{tour.title}</TableCell>
                          <TableCell className="max-w-xs truncate">{tour.description || "—"}</TableCell>
                          <TableCell className="font-mono text-xs">{tour.updated_at}</TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
                <p className="text-xs text-muted-foreground">Destination records were refreshed from the database after the RPC completed.</p>
              </section>
            ) : (
              <>
                <div className="space-y-3 rounded-md border p-4">
                  <div className="flex items-center gap-2">
                    <Checkbox
                      id="bulk-change-title"
                      checked={bulkChangeTitle}
                      onCheckedChange={(checked) => setBulkChangeTitle(checked === true)}
                    />
                    <Label htmlFor="bulk-change-title">Change Tour Title for all selected tours</Label>
                  </div>
                  <Input
                    value={bulkTitle}
                    onChange={(event) => setBulkTitle(event.target.value)}
                    placeholder="Enter the new shared title"
                    disabled={!bulkChangeTitle || bulkSaving}
                  />
                  <div className="flex items-center gap-2">
                    <Checkbox
                      id="bulk-change-description"
                      checked={bulkChangeDescription}
                      onCheckedChange={(checked) => setBulkChangeDescription(checked === true)}
                    />
                    <Label htmlFor="bulk-change-description">Change Description for all selected tours</Label>
                  </div>
                  <Textarea
                    value={bulkDescription}
                    onChange={(event) => setBulkDescription(event.target.value)}
                    placeholder="Enter a shared description; leave blank to clear it"
                    rows={3}
                    disabled={!bulkChangeDescription || bulkSaving}
                  />
                </div>

                <section className="space-y-2">
                  <h3 className="font-semibold">Before / after preview</h3>
                  <div className="max-h-80 overflow-auto rounded-md border">
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>Tour Code</TableHead>
                          <TableHead>Title: before → after</TableHead>
                          <TableHead>Description: before → after</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {bulkSelectedTours.map((tour) => (
                          <TableRow key={tour.id}>
                            <TableCell className="font-mono text-xs">{tourCodeOf(tour)}</TableCell>
                            <TableCell className="min-w-56">
                              <span className="text-muted-foreground">{tour.title}</span>
                              <span aria-hidden="true"> → </span>
                              <span className="font-medium">{bulkChangeTitle ? bulkTitle.trim() || "(required)" : tour.title}</span>
                            </TableCell>
                            <TableCell className="min-w-64">
                              <span className="text-muted-foreground">{tour.description || "—"}</span>
                              <span aria-hidden="true"> → </span>
                              <span className="font-medium">
                                {bulkChangeDescription ? bulkDescription.trim() || "(clear)" : tour.description || "—"}
                              </span>
                            </TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </div>
                </section>

                {bulkSelectedTours.some((tour) => !tour.updated_at) && (
                  <p role="alert" className="rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2 text-sm text-destructive">
                    Authoritative database timestamps are missing for one or more tours. Refresh the destination records before editing.
                  </p>
                )}
                {!bulkEditSaveEnabled && (
                  <p className="rounded-md border border-amber-500/40 bg-amber-500/5 px-3 py-2 text-sm">
                    Preview only: saving requires an active Super Admin, ready destination sync, both explicit local-isolated-target and feature flags, and a current database timestamp.
                  </p>
                )}
              </>
            )}
          </div>

          <DialogFooter>
            {bulkResults ? (
              <Button onClick={() => setBulkEditOpen(false)}>Done</Button>
            ) : (
              <>
                <Button variant="outline" onClick={() => setBulkEditOpen(false)} disabled={bulkSaving}>
                  Cancel
                </Button>
                <Button
                  onClick={submitBulkEdit}
                  disabled={
                    bulkSaving ||
                    !bulkEditSaveEnabled ||
                    (!bulkChangeTitle && !bulkChangeDescription) ||
                    (bulkChangeTitle && !bulkTitle.trim()) ||
                    bulkSelectedTours.length === 0 ||
                    bulkSelectedTours.length > 200 ||
                    bulkSelectedTours.some((tour) => !tour.updated_at)
                  }
                  title={!bulkEditSaveEnabled ? "Writes require a verified isolated target or approved staging build, Super Admin access and synchronized data" : undefined}
                >
                  {bulkSaving ? "Applying…" : bulkEditSaveEnabled ? "Confirm & Apply" : "Confirm (writes disabled)"}
                </Button>
              </>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={archiveDialogOpen} onOpenChange={(open) => { if (!archiveBusy) setArchiveDialogOpen(open); }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{archiveRestore ? "Restore" : "Delete"} {archiveTargets.length} Tour(s)</DialogTitle>
            <DialogDescription>
              {archiveRestore
                ? "Restore these Tours to the active catalogue. Historical Tour Codes and linked records are preserved."
                : "Delete removes Tours from active Destinations, Entrance Fees and Guides. Historical Tour Codes, quotations, and related records remain stored. This is not permanent erasure."}
            </DialogDescription>
          </DialogHeader>
          {!archiveEnabled && <p role="alert" className="text-sm text-destructive">{deleteDisabledReason}</p>}
          <div className="space-y-3">
            <div className="text-sm max-h-32 overflow-auto border rounded p-2">
              {archiveTargets.map((tour) => <div key={tour.id}>{tourCodeOf(tour)} — {tour.title}</div>)}
            </div>
            {!archiveRestore && <div className="space-y-1"><Label>Delete reason (required)</Label><Textarea value={archiveReason} maxLength={500} onChange={(event) => setArchiveReason(event.target.value)} placeholder="Reason for removing from active master" /></div>}
            <div className="space-y-1"><Label>Type {archiveRestore ? "RESTORE TOURS" : "DELETE TOURS"} to confirm</Label><Input value={archiveConfirmation} onChange={(event) => setArchiveConfirmation(event.target.value)} /></div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setArchiveDialogOpen(false)} disabled={archiveBusy}>Cancel</Button>
            <Button onClick={submitArchive} disabled={!archiveEnabled || archiveBusy || archiveTargets.length===0 || archiveTargets.some((tour)=>!tour.updated_at) || archiveConfirmation !== (archiveRestore ? "RESTORE TOURS" : "DELETE TOURS") || (!archiveRestore && !archiveReason.trim())}>
              {archiveBusy ? "Saving…" : archiveRestore ? "Confirm Restore" : "Confirm Delete"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <CityDialog
        open={cityOpen}
        onOpenChange={setCityOpen}
        editing={editingCity}
        onSaved={(id) => setSelectedId(id)}
      />
      <TourDialog
        open={tourOpen}
        onOpenChange={setTourOpen}
        editing={editingTour}
        cityId={selectedId}
      />
      <MasterExcelDialog module="destinations" open={excelOpen} onOpenChange={setExcelOpen} />
    </div>
  );
}

function CityDialog({
  open,
  onOpenChange,
  editing,
  onSaved,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  editing: DestinationCity | null;
  onSaved: (id: string) => void;
}) {
  const [name, setName] = useState("");
  useEffect(() => {
    if (open) setName(editing?.name ?? "");
  }, [open, editing]);

  const [saving, setSaving] = useState(false);

  async function save() {
    const n = name.trim();
    if (!n) return toast.error("City name is required.");
    setSaving(true);
    try {
      if (editing) {
        await destinationsRemote.renameCity(editing.id, n);
        toast.success("City updated.");
        notify.info("Destination Updated", `${n} updated.`);
        onSaved(editing.id);
      } else {
        const id = await destinationsRemote.addCity(n);
        toast.success("City added.");
        notify.success("Destination Added", `${n} has been added.`);
        onSaved(id);
      }
      onOpenChange(false);
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{editing ? "Edit City" : "Add City"}</DialogTitle>
          <DialogDescription className="sr-only">
            {editing
              ? "Rename this destination city."
              : "Add a destination city to the master list."}
          </DialogDescription>
        </DialogHeader>
        <div>
          <Label>City Name</Label>
          <Input
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="e.g. Gwalior"
          />
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button onClick={save} disabled={saving}>
            {saving ? "Saving…" : "Save"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function TourDialog({
  open,
  onOpenChange,
  editing,
  cityId,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  editing: DestinationTour | null;
  cityId: string;
}) {
  // Off until the allocator migration and API authorization pass controlled staging verification.
  const automaticTourCodes = true; // CRM v6.1 allocator: newly added Tour Codes are always generated by database
  const [tourCode, setTourCode] = useState("");
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  useEffect(() => {
    if (open) {
      setTourCode(editing ? tourCodeOf(editing) : "");
      setTitle(editing?.title ?? "");
      setDescription(editing?.description ?? "");
    }
  }, [open, editing]);

  const [saving, setSaving] = useState(false);

  async function save() {
    if (!cityId) return toast.error("Select a city first.");
    const t = title.trim();
    const code = normalizeTourCode(tourCode);
    if (!t) return toast.error("Tour title is required.");
    if (!automaticTourCodes && !code) return toast.error("Tour Code is required.");
    if (!automaticTourCodes && !/^[A-Z0-9][A-Z0-9_-]{0,63}$/.test(code)) {
      return toast.error("Tour Code may contain only letters, numbers, hyphens, and underscores (maximum 64 characters).");
    }
    setSaving(true);
    try {
      if (editing) {
        const exists = db.get().destination_tours.some(
          (x) => x.id !== editing.id && tourCodeOf(x).toLowerCase() === code.toLowerCase(),
        );
        if (exists) {
          setSaving(false);
          return toast.error("Tour Code already exists. Choose a different code.");
        }
        await destinationsRemote.updateTour(editing.id, { tour_code: code, title: t, description });
        toast.success("Tour updated.");
        notify.info("Tour Updated", `${t} updated across Entrances & Guide.`);
      } else {
        if (automaticTourCodes) {
          const created = await destinationsRemote.addTourWithGeneratedCode({ city_id: cityId, title: t, description });
          toast.success(`Tour added with code ${created.tour_code}.`);
          notify.success("Tour Added", `${created.tour_code} is now available in Entrances & Guide.`);
          onOpenChange(false);
          return;
        }
        const exists = db
          .get()
          .destination_tours.some(
            (x) => tourCodeOf(x).toLowerCase() === code.toLowerCase(),
          );
        if (exists) {
          setSaving(false);
          return toast.error("Tour Code already exists. Codes are unique across the tour master.");
        }
        await destinationsRemote.addTour({ city_id: cityId, tour_code: code, title: t, description });
        toast.success("Tour added.");
        notify.success("Tour Added", `${t} is now available in Entrances & Guide.`);
      }
      onOpenChange(false);
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{editing ? "Edit Tour" : "Add Tour"}</DialogTitle>
          <DialogDescription className="sr-only">
            {editing
              ? "Update this tour title or description."
              : "Add a tour title for the selected city."}
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <div>
            <Label>Tour Code *</Label>
            <Input
              value={automaticTourCodes && !editing ? "Automatically Generated" : tourCode}
              onChange={(e) => setTourCode(e.target.value.toUpperCase())}
              placeholder="e.g. AM-HDCT"
              disabled={automaticTourCodes}
            />
            {editing && <p className="mt-1 text-xs text-muted-foreground">Changing a code preserves the Tour UUID and relationships. The former code remains reserved for historical lookup.</p>}
          </div>
          <div>
            <Label>Tour Title *</Label>
            <Input
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="e.g. AM HDCT, FDCT, PM Fort"
            />
          </div>
          <div>
            <Label>Description (optional)</Label>
            <Textarea
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              rows={3}
            />
          </div>
          <div className="text-xs text-muted-foreground bg-muted/50 rounded px-3 py-2">
            This tour will automatically appear inside <strong>Entrances</strong> and{" "}
            <strong>Guide</strong> for the selected city.
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button onClick={save} disabled={saving}>
            {saving ? "Saving…" : "Save"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
