import { createFileRoute, Link, Outlet, useRouterState } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";
import { Archive, BookOpenCheck, CopyPlus, Eye, FileDown, FileText, Pencil, Search, Send, TableProperties } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { getItineraryBanner, listItineraries, type ItineraryRecord } from "@/lib/itineraries-store";
import { createItineraryPdf } from "@/lib/itinerary-pdf";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { getBrochureSnapshotStorageError, useSavedQuotes, type SavedQuote } from "@/lib/quotes-store";
import { useAuth } from "@/lib/auth-mock";
import { useAccessProfile } from "@/lib/crm/access";
import { fmtDateShort, inr } from "@/lib/format";
import {
  brochurePricingCoverage,
  createBrochureFromQuote,
  duplicateBrochureVersion,
  savedBrochureCostingEligibility,
  setBrochureStatus,
  useBrochures,
  type BrochureStatus,
  type BrochureVersion,
} from "@/lib/brochures-store";
import { useDrafts } from "@/lib/drafts-store";

export const Route = createFileRoute("/_authenticated/brochures")({
  head: () => ({ meta: [{ title: "Programme-wise Brochures — MP Tourism Hub" }] }),
  component: BrochuresRoute,
});

/** The library owns only /brochures; child routes render through Outlet. */
function BrochuresRoute() {
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  return pathname === "/brochures" ? <BrochuresPage /> : <Outlet />;
}

function BrochuresPage() {
  const brochures = useBrochures();
  const drafts = useDrafts();
  const quotes = useSavedQuotes();
  const snapshotStorageError = getBrochureSnapshotStorageError();
  const user = useAuth();
  const access = useAccessProfile();
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState<"all" | BrochureStatus>("all");
  const [sourceId, setSourceId] = useState("");
  const [duration, setDuration] = useState("all");
  const [matrix, setMatrix] = useState<BrochureVersion | null>(null);
  const [savedPackages, setSavedPackages] = useState<ItineraryRecord[]>([]);
  const [previewPackage, setPreviewPackage] = useState<ItineraryRecord | null>(null);
  const [previewBanner, setPreviewBanner] = useState("");

  // Package identity is the saved Itinerary ID, never a new Brochure pricing copy.
  // Keep edited-but-not-republished content visible while the live Portal revision exists.
  useEffect(() => {
    let active = true;
    const refresh = () => {
      void listItineraries()
        .then((items) => {
          if (active) setSavedPackages(items.filter((item) => item.portalPublication?.status === "published" || item.status === "Published"));
        })
        .catch((error: unknown) => {
          if (active) toast.error(error instanceof Error ? error.message : "Could not read saved itinerary brochures.");
        });
    };
    refresh();
    window.addEventListener("focus", refresh);
    return () => { active = false; window.removeEventListener("focus", refresh); };
  }, []);

  useEffect(() => {
    let active = true;
    let url = "";
    setPreviewBanner("");
    if (previewPackage?.banner?.assetKey) {
      void getItineraryBanner(previewPackage.banner.assetKey).then((blob) => {
        if (!active || !blob) return;
        url = URL.createObjectURL(blob);
        setPreviewBanner(url);
      }).catch(() => undefined);
    }
    return () => { active = false; if (url) URL.revokeObjectURL(url); };
  }, [previewPackage?.id, previewPackage?.banner?.assetKey]);

  const visiblePackages = useMemo(() => {
    const needle = search.trim().toLocaleLowerCase();
    return savedPackages
      .filter((item) => !needle || [item.title, item.code, item.programmeName, item.programmeCode, item.route].join(" ").toLocaleLowerCase().includes(needle))
      .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt));
  }, [savedPackages, search]);

  const previewPackagePdf = async (item: ItineraryRecord) => {
    // Open while the click gesture is active, to avoid asynchronous popup blocking.
    const preview = window.open("about:blank", "_blank");
    if (!preview) return toast.error("Allow a new tab to preview the brochure PDF.");
    try {
      const banner = item.banner ? await getItineraryBanner(item.banner.assetKey) : undefined;
      const brochure = brochures.find((version) => version.id === item.brochureVersionId);
      const quote = quotes.find((saved) => saved.id === item.costingQuoteId);
      const blob = await createItineraryPdf(item, banner, { mode: "customer", brochure, quote });
      const url = URL.createObjectURL(blob);
      preview.location.href = url;
      window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch (error) {
      preview.close();
      toast.error(error instanceof Error ? error.message : "Could not preview brochure PDF.");
    }
  };
  const savedCostings = useMemo(() => quotes.filter((quote) => Boolean(quote.brochure_source) || quote.draft_snapshot?.query_type === "Brochure").map((quote) => ({ quote, eligibility: savedBrochureCostingEligibility(quote) })), [quotes]);
  const eligible = useMemo(() => savedCostings.filter((item) => item.eligibility.eligible).map((item) => item.quote), [savedCostings]);
  const finalized = useMemo(() => brochures.filter((item) => item.status !== "Draft"), [brochures]);
  const durations = useMemo(
    () => [...new Set(finalized.map((item) => item.days_nights.split("D")[0]).filter(Boolean))]
      .sort((left, right) => Number(left) - Number(right)),
    [finalized],
  );
  const filtered = useMemo(
    () =>
      finalized.filter((item) => {
        const needle = search.trim().toLowerCase();
        return (
          (!needle ||
            [item.name, item.programme_name, item.programme_code, item.status]
              .filter(Boolean)
              .join(" ")
              .toLowerCase()
              .includes(needle)) &&
          (status === "all" || item.status === status) &&
          (duration === "all" || item.days_nights.startsWith(`${duration}D`))
        );
      }),
    [finalized, search, status, duration],
  );
  const actor = user?.name || "Unknown";
  const publishable = access.canManageCostingMasters;
  const inProgressBrochures = useMemo(() => drafts.filter((record) => record.wizard_state.query_type === "Brochure").sort((left, right) => right.updated_at.localeCompare(left.updated_at)), [drafts]);
  const create = async () => {
    const quote = eligible.find((item) => item.id === sourceId);
    if (!quote) return toast.error("Choose a saved Brochure costing snapshot.");
    try { await createBrochureFromQuote(quote, actor); setSourceId(""); toast.success("Brochure library draft created from the immutable costing snapshot."); }
    catch (error) { toast.error(error instanceof Error ? error.message : "Could not create brochure."); }
  };
  const transition = async (item: BrochureVersion, next: BrochureStatus) => {
    if ((next === "Published" || next === "Archived") && !publishable) return toast.error("Only an authorised pricing administrator can publish or archive brochure prices.");
    try { await setBrochureStatus(item.id, next); toast.success(`Brochure marked ${next}.`); }
    catch (error) { toast.error(error instanceof Error ? error.message : "Status update failed."); }
  };
  return (
    <div className="mx-auto max-w-[1600px] p-6 lg:p-8">
      {snapshotStorageError && (
        <Card role="alert" className="mb-4 border-amber-300 bg-amber-50 p-4 text-sm text-amber-950">
          Browser-local Brochure snapshots could not be loaded. Existing snapshots were not cleared. {snapshotStorageError}
        </Card>
      )}
      <div className="mb-6 flex flex-wrap items-start justify-between gap-4">
        <div className="flex gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-primary/10">
            <BookOpenCheck className="h-5 w-5 text-primary" />
          </div>
          <div>
            <h1 className="text-2xl font-bold">Programme-wise Brochures</h1>
            <p className="text-sm text-muted-foreground">
              Reusable, versioned package prices from saved Brochure costings. Published prices are
              immutable snapshots.
            </p>
            <p className="mt-1 text-xs text-amber-700">
              Large Brochure snapshots and library versions are stored in this browser&apos;s IndexedDB; they are not synced to cloud storage.
            </p>
          </div>
        </div>
        <Link to="/brochures/new">
          <Button variant="outline">New Brochure Costing</Button>
        </Link>
      </div>
      {false && <>
      <Card className="mb-4 p-4">
        <div className="grid gap-3 md:grid-cols-[1fr_280px_auto]">
          <Select value={sourceId} onValueChange={setSourceId}>
            <SelectTrigger>
              <SelectValue placeholder="Create from saved Brochure costing…" />
            </SelectTrigger>
            <SelectContent>
              {eligible.map((quote: SavedQuote) => (
                <SelectItem key={quote.id} value={quote.id}>
                  {quote.brochure_source?.programme_name} ·{" "}
                  {quote.display_number || quote.quote_number} · {quote.brochure_source?.pax_min}–
                  {quote.brochure_source?.pax_max} Pax
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <div className="text-xs text-muted-foreground self-center">
            Only a canonical Programme-linked, saved Brochure costing can seed a library.
          </div>
          <Button onClick={() => void create()} disabled={!sourceId}>
            Create library draft
          </Button>
        </div>
        {eligible.length === 0 && (
          <p className="mt-3 text-sm text-amber-700">
            No eligible saved Brochure costings yet. Cost a Brochure against a canonical Programme,
            save its immutable snapshot, then return here.
          </p>
        )}
      </Card>
      {inProgressBrochures.length > 0 && (
        <Card className="mb-4 p-4">
          <div className="mb-3 flex items-center justify-between gap-3">
            <div>
              <h2 className="font-semibold">In-progress Brochure drafts</h2>
              <p className="text-sm text-muted-foreground">
                Editable drafts are separate from final pricing snapshots and may be incomplete.
              </p>
            </div>
            <Badge variant="secondary">{inProgressBrochures.length} editable</Badge>
          </div>
          <div className="space-y-2">
            {inProgressBrochures.map((record) => {
              const state = record.wizard_state;
              return (
                <div
                  key={record.id}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-md border p-3 text-sm"
                >
                  <div>
                    <div className="font-medium">
                      {state.program_name || record.draft_name || "Programme unresolved"}
                    </div>
                    <div className="text-xs text-muted-foreground">
                      {state.program_id ? "Canonical Programme linked" : "Programme not yet linked"}{" "}
                      · Step {record.last_step} · Updated {fmtDateShort(record.updated_at)}
                    </div>
                  </div>
                  <Link to="/brochures/new" search={{ id: record.id } as never}>
                    <Button size="sm" variant="outline">
                      Resume / Edit
                    </Button>
                  </Link>
                </div>
              );
            })}
          </div>
        </Card>
      )}
      </>}
      <Card className="mb-4 p-4">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="font-semibold">Published Itinerary Brochures</h2>
            <p className="text-xs text-muted-foreground">Open the complete saved package, preview its customer PDF, or edit its content in Itinerary Builder. Updates reuse the same package identity.</p>
          </div>
          <Badge variant="secondary">{visiblePackages.length} package(s)</Badge>
        </div>
        {visiblePackages.length ? (
          <div className="space-y-2">
            {visiblePackages.map((item) => (
              <div key={item.id} className="flex flex-wrap items-center justify-between gap-3 rounded-lg border p-3 text-sm">
                <div className="min-w-0 flex-1">
                  <div className="font-semibold">{item.title || item.programmeName || "Untitled package"}</div>
                  <div className="text-xs text-muted-foreground">
                    {item.code || item.programmeCode || "Code pending"} · {item.daysCount ?? item.days.length} Days / {item.nights ?? "?"} Nights · {item.programmeName}
                  </div>
                  <div className="mt-1 text-xs">
                    {item.status === "Published" ? "Portal live" : "Portal live · Local edits saved as draft, not republished"}
                    {item.portalPublication ? " · Revision " + item.portalPublication.revision : ""}
                  </div>
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button size="sm" variant="outline" onClick={() => setPreviewPackage(item)}><Eye className="mr-1 h-4 w-4" />Details</Button>
                  <Button size="sm" variant="outline" onClick={() => void previewPackagePdf(item)}><FileText className="mr-1 h-4 w-4" />Preview PDF</Button>
                  <Link to="/brochures/itineraries" search={{ itineraryId: item.id, view: "plan" } as never}>
                    <Button size="sm"><Pencil className="mr-1 h-4 w-4" />Edit</Button>
                  </Link>
                </div>
              </div>
            ))}
          </div>
        ) : (
          <p className="rounded-lg border border-dashed p-5 text-sm text-muted-foreground">No published itinerary brochures are saved in this browser yet. Finalize the Brochure costing, link it in Itinerary Builder, obtain independent pricing approval, and Push to Portal.</p>
        )}
        <p className="mt-3 text-[11px] text-muted-foreground">This list reads the current browser's saved itinerary records. Portal publishing uses the protected server and is not performed by viewing or editing here.</p>
      </Card>

            <Card className="mb-4 p-4">
        <div className="flex flex-wrap gap-3">
          <div className="relative min-w-64 flex-1">
            <Search className="absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              className="pl-8"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Search programme, code, brochure…"
            />
          </div>
          <Select
            value={status}
            onValueChange={(value) => setStatus(value as "all" | BrochureStatus)}
          >
            <SelectTrigger className="w-48">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All statuses</SelectItem>
              <SelectItem value="Draft">Draft</SelectItem>
              <SelectItem value="Ready for Review">Final · Pending Approval</SelectItem>
              <SelectItem value="Published">Published</SelectItem>
              <SelectItem value="Archived">Archived</SelectItem>
            </SelectContent>
          </Select>
          <Select value={duration} onValueChange={setDuration}>
            <SelectTrigger className="w-40"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All Days</SelectItem>
              {durations.map((value) => <SelectItem key={value} value={value}>{value} Days</SelectItem>)}
            </SelectContent>
          </Select>
        </div>
      </Card>
      <h2 className="mb-2 text-sm font-semibold">Final Pricing Versions</h2>
      <Card className="overflow-hidden p-0">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[1150px] text-sm">
            <thead className="border-b bg-muted/30 text-left text-[11px] uppercase text-muted-foreground">
              <tr>
                <th className="p-3">Programme / Brochure</th>
                <th className="p-3">Programme Code</th>
                <th className="p-3">Duration</th>
                <th className="p-3">Pax</th>
                <th className="p-3">Hotel / Transport options</th>
                <th className="p-3">Validity</th>
                <th className="p-3">Pricing Version</th>
                <th className="p-3">Finalized / Updated</th>
                <th className="p-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((item) => (
                <BrochureRow
                  key={item.id}
                  item={item}
                  canPublish={publishable}
                  onMatrix={() => setMatrix(item)}
                  onTransition={transition}
                  actor={actor}
                />
              ))}
            </tbody>
          </table>
        </div>
        {!filtered.length && (
          <div className="p-12 text-center text-sm text-muted-foreground">
            No brochure library entries match the current filters.
          </div>
        )}
      </Card>
      <Dialog open={Boolean(previewPackage)} onOpenChange={(open) => { if (!open) setPreviewPackage(null); }}>
        <DialogContent className="max-h-[90vh] w-[95vw] max-w-4xl overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{previewPackage?.title || "Saved itinerary brochure"}</DialogTitle>
            <DialogDescription>{previewPackage?.code || previewPackage?.programmeCode} · Complete saved itinerary content</DialogDescription>
          </DialogHeader>
          {previewPackage && (
            <div className="space-y-4 text-sm">
              {previewBanner && <img alt={previewPackage.title + " banner"} src={previewBanner} className="max-h-64 w-full rounded-lg object-cover" />}
              <div className="grid gap-2 rounded-lg bg-muted/40 p-3 sm:grid-cols-2">
                <p><strong>Programme:</strong> {previewPackage.programmeName}</p>
                <p><strong>Duration:</strong> {previewPackage.daysCount ?? previewPackage.days.length} Days / {previewPackage.nights ?? "?"} Nights</p>
                <p><strong>Route:</strong> {previewPackage.route || "Not entered"}</p>
                <p><strong>Linked costing:</strong> {previewPackage.brochureVersionId ? "Brochure version linked" : "Not linked"}</p>
                <p><strong>Portal:</strong> {previewPackage.portalPublication ? "Published, revision " + previewPackage.portalPublication.revision : "Not yet published"}</p>
              </div>
              <section><h3 className="font-semibold">Overview</h3><p className="whitespace-pre-wrap">{previewPackage.overview || "Not added"}</p></section>
              <section>
                <h3 className="font-semibold">Day-wise itinerary</h3>
                {previewPackage.days.map((day) => (
                  <div key={day.day} className="mt-2 rounded-lg border p-3">
                    <h4 className="font-semibold">Day {day.day} · {day.title || day.route}</h4>
                    {day.route && <p className="mt-1 text-xs text-muted-foreground">{day.route}</p>}
                    {day.description && <p className="mt-2 whitespace-pre-wrap">{day.description}</p>}
                    {day.sightseeing && <p className="mt-1 whitespace-pre-wrap"><strong>Sightseeing:</strong> {day.sightseeing}</p>}
                    {day.activities && <p className="mt-1 whitespace-pre-wrap"><strong>Activities:</strong> {day.activities}</p>}
                    {day.hotelNotes && <p className="mt-1 whitespace-pre-wrap"><strong>Stay:</strong> {day.hotelNotes}</p>}
                    {day.meals && <p className="mt-1 text-xs">Meals: {day.meals}</p>}
                  </div>
                ))}
              </section>
              {(["highlights", "inclusions", "exclusions", "facts", "notes"] as const).map((key) => (
                previewPackage[key].length > 0 && (
                  <section key={key}>
                    <h3 className="font-semibold capitalize">{key}</h3>
                    <ul className="mt-1 list-disc space-y-1 pl-5">
                      {previewPackage[key].map((line, index) => <li key={index} className="whitespace-pre-wrap">{line}</li>)}
                    </ul>
                  </section>
                )
              ))}
              <div className="flex flex-wrap justify-end gap-2 border-t pt-3">
                <Button variant="outline" onClick={() => void previewPackagePdf(previewPackage)}>Preview customer PDF</Button>
                <Link to="/brochures/itineraries" search={{ itineraryId: previewPackage.id, view: "plan" } as never}>
                  <Button onClick={() => setPreviewPackage(null)}>Edit title, overview, banner & itinerary</Button>
                </Link>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>
      {matrix && <PricingMatrix brochure={matrix} close={() => setMatrix(null)} />}
    </div>
  );
}

function BrochureRow({
  item,
  canPublish,
  onMatrix,
  onTransition,
  actor,
}: {
  item: BrochureVersion;
  canPublish: boolean;
  onMatrix: () => void;
  onTransition: (item: BrochureVersion, status: BrochureStatus) => void;
  actor: string;
}) {
  const coverage = brochurePricingCoverage(item);
  return (
    <tr className="border-b last:border-0 hover:bg-muted/20">
      <td className="p-3">
        <div className="font-semibold">{item.programme_name}</div>
        <div className="text-xs text-muted-foreground">
          {item.programme_code || "No code"} · {item.name}
        </div>
      </td>
      <td className="p-3">{item.programme_code || "—"}</td>
      <td className="p-3">{item.days_nights}</td>
      <td className="p-3">{coverage.configured_pax_range}</td>
      <td className="p-3 text-xs">
        <div>
          {coverage.hotel_options} hotel option{coverage.hotel_options === 1 ? "" : "s"} ·{" "}
          {coverage.transport_variations} transport variation
          {coverage.transport_variations === 1 ? "" : "s"}
        </div>
        <div className="text-muted-foreground">
          {coverage.occupancy_combinations} sharing basis · {coverage.valid_scenarios} valid
          scenario{coverage.valid_scenarios === 1 ? "" : "s"}
          {coverage.missing_or_invalid_scenarios
            ? ` · ${coverage.missing_or_invalid_scenarios} issue(s)`
            : ""}
        </div>
        <div className={coverage.readiness === "Ready" ? "text-emerald-700" : "text-amber-700"}>
          Coverage: {coverage.readiness}
        </div>
        {item.coverage_warnings?.length ? (
          <div className="mt-1 max-w-[360px] text-[10px] text-amber-800">
            {item.coverage_warnings.join(" ")}
          </div>
        ) : null}
      </td>
      <td className="p-3 text-xs">
        {fmtDateShort(item.validity_from)} – {fmtDateShort(item.validity_till)}
      </td>
      <td className="p-3">
        <Badge variant={item.status === "Published" ? "default" : "secondary"}>{item.status === "Ready for Review" ? "Final · Pending Approval" : item.status}</Badge>
        <div className="mt-1 text-xs text-muted-foreground">V{item.version}</div>
      </td>
      <td className="p-3 text-xs">
        <div>{fmtDateShort(item.updated_at)}</div>
        <div className="text-muted-foreground">{item.created_by}</div>
      </td>
      <td className="p-3">
        <div className="flex justify-end gap-1">
          {item.source_kind !== "Reviewed PDF" && item.status !== "Archived" && item.source_quote_id && (
            <Link to="/brochures/itineraries" search={{ programmeId: item.programme_id, quoteId: item.source_quote_id, brochureVersionId: item.id } as never}>
              <Button size="sm" variant="outline">Link to Builder</Button>
            </Link>
          )}
          <Button size="icon" variant="ghost" title="View pricing matrix" onClick={onMatrix}>
            <TableProperties className="h-4 w-4" />
          </Button>
          <Button
            size="icon"
            variant="ghost"
            title="Create new version"
            onClick={() => {
              void duplicateBrochureVersion(item.id, actor)
                .then(() => toast.success("New editable brochure version created in this browser."))
                .catch((error) => toast.error(error instanceof Error ? error.message : "Could not duplicate brochure version."));
            }}
          >
            <CopyPlus className="h-4 w-4" />
          </Button>
          {item.status === "Draft" && (
            <Button
              size="sm"
              variant="outline"
              onClick={() => onTransition(item, "Ready for Review")}
            >
              Review
            </Button>
          )}
          {item.status === "Ready for Review" && (
            <Button
              size="sm"
              disabled={!canPublish}
              onClick={() => onTransition(item, "Published")}
            >
              <Send className="mr-1 h-3.5 w-3.5" />
              Publish
            </Button>
          )}
          {item.status === "Published" && (
            <Button
              size="icon"
              variant="ghost"
              disabled={!canPublish}
              title="Archive"
              onClick={() => onTransition(item, "Archived")}
            >
              <Archive className="h-4 w-4" />
            </Button>
          )}
        </div>
      </td>
    </tr>
  );
}

function PricingMatrix({ brochure, close }: { brochure: BrochureVersion; close: () => void }) {
  const [pax, setPax] = useState("all");
  const [hotel, setHotel] = useState("all");
  const [transport, setTransport] = useState("all");
  const rows = brochure.scenarios.filter(
    (item) =>
      (pax === "all" || item.pax === Number(pax)) &&
      (hotel === "all" || item.hotel_category === hotel) &&
      (transport === "all" || item.transport === transport),
  );
  const hotels = [...new Set(brochure.scenarios.map((item) => item.hotel_category))];
  const transports = [...new Set(brochure.scenarios.map((item) => item.transport))];
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
      <Card className="max-h-[90vh] w-full max-w-6xl overflow-hidden">
        <div className="flex items-center justify-between border-b p-4">
          <div>
            <h2 className="font-bold">
              Pricing Matrix · {brochure.programme_name} · V{brochure.version}
            </h2>
            <p className="text-xs text-muted-foreground">
              Saved final package prices only; no recalculation occurs here.
            </p>
          </div>
          <Button variant="ghost" onClick={close}>
            Close
          </Button>
        </div>
        <div className="flex flex-wrap gap-2 p-4">
          <Select value={pax} onValueChange={setPax}>
            <SelectTrigger className="w-28">
              <SelectValue placeholder="Pax" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All Pax</SelectItem>
              {[...new Set(brochure.scenarios.map((item) => item.pax))]
                .sort((a, b) => a - b)
                .map((value) => (
                  <SelectItem key={value} value={String(value)}>
                    {value} Pax
                  </SelectItem>
                ))}
            </SelectContent>
          </Select>
          <Select value={hotel} onValueChange={setHotel}>
            <SelectTrigger className="w-44">
              <SelectValue placeholder="Hotel" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All Hotels</SelectItem>
              {hotels.map((value) => (
                <SelectItem key={value} value={value}>
                  {value}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Select value={transport} onValueChange={setTransport}>
            <SelectTrigger className="w-44">
              <SelectValue placeholder="Transport" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All Transport</SelectItem>
              {transports.map((value) => (
                <SelectItem key={value} value={value}>
                  {value}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Button size="sm" variant="outline" onClick={() => window.print()}>
            <FileDown className="mr-1 h-3.5 w-3.5" />
            Print / Export
          </Button>
        </div>
        <div className="max-h-[60vh] overflow-auto border-t">
          <table className="w-full min-w-[760px] text-sm">
            <thead className="sticky top-0 bg-muted text-left text-xs">
              <tr>
                <th className="p-3">Pax</th>
                <th className="p-3">Hotel category</th>
                <th className="p-3">Transport</th>
                <th className="p-3">Sharing</th>
                <th className="p-3 text-right">Price / pax</th>
                <th className="p-3 text-right">Group total</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((item) => (
                <tr key={item.id} className="border-b">
                  <td className="p-3">{item.pax}</td>
                  <td className="p-3">{item.hotel_category}</td>
                  <td className="p-3">{item.transport}</td>
                  <td className="p-3">{item.occupancy}</td>
                  <td className="p-3 text-right font-medium">{inr(item.price_per_person)}</td>
                  <td className="p-3 text-right">{inr(item.group_total)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
}
