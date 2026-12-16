import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import {
  AlertCircle,
  ArrowDown,
  ArrowUp,
  BookOpen,
  Check,
  CheckCircle2,
  CircleHelp,
  CloudUpload,
  FileSpreadsheet,
  FileDown,
  FileText,
  ImagePlus,
  Link2,
  Map as MapIcon,
  Pencil,
  Plus,
  Save,
  Search,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { useAuth, useAuthLifecycle } from "@/lib/auth-mock";
import { parseItineraryWorkbook, type ItineraryImportPreview } from "@/lib/itinerary-import";
import { parseCompletedCostingUpload } from "@/lib/itinerary-costing-upload";
import { parseBrochureCostingPdf, type PdfCostingDraft } from "@/lib/itinerary-costing-pdf";
import { uploadReviewedBrochurePdf } from "@/lib/reviewed-brochure-pdf-upload";
import { enrichPdfItineraryFromTourMaster } from "@/lib/pdf-tour-master-enrichment";
import { itineraryFromSavedBrochureDraft } from "@/lib/itinerary-from-saved-brochure-draft";
import { listCloudRoutings, listCloudRoutingProgrammes } from "@/lib/crm-routing-registry";
import { createReviewedPdfProgramme, linkVerifiedPdfProgramme } from "@/lib/pdf-programme-connection";
import { createPdfBrochureReviewCandidate } from "@/lib/pdf-brochure-pricing-review";
import { cacheOriginalReviewPdf, loadOriginalReviewPdf, removeOriginalReviewPdf } from "@/lib/pdf-original-evidence-cache";
import { assertOriginalPdfFile, assertOriginalReviewMatchesItinerary } from "@/lib/pdf-original-evidence-verify";
import { persistReviewedPdfBrochureVersion } from "@/lib/portal-publication";
import { importExactFinalBrochureVersion, saveServerConfirmedPdfBrochureVersion } from "@/lib/brochures-store";
import type { ReviewedPdfPrice } from "@/lib/pdf-reviewed-commercial-prices";
import type { SavedQuote } from "@/lib/quotes-store";
import { brochurePricingCoverage, createBrochureFromQuote, lookupSavedBrochurePackagePrice, savedBrochureCostingEligibility, useBrochures, type PackagePriceResult, type RoomSharing } from "@/lib/brochures-store";
import { useDrafts } from "@/lib/drafts-store";
import { fetchSharedBrochureDrafts, saveSharedBrochureDraftNow, type CloudDraftRecord } from "@/lib/shared-brochure-cloud";
import { brochureSaveStage, withVerifiedFinalPricing } from "@/lib/brochure-save-stage";
import { resolveCloudFinalPricing, verifyFinalBrochureSource, type VerifiedFinalPricing } from "@/lib/verified-final-brochure-source";
import { readProvisionalReferencePricingPdf } from "@/lib/pdf-reference-package-prices";
import { ProvisionalSourcePricing } from "@/components/brochures/ProvisionalSourcePricing";
import { brochureLinkPreflight } from "@/lib/brochure-link-preflight";
import { nextPortalPushStep } from "@/lib/portal-push-intent";
import { previewSavedBrochureCostingPrices, sourcePricesFromSavedRateRows } from "@/lib/saved-brochure-costing-preview";
import { buildCostingVersionSnapshot } from "@/lib/wizard/build-saved-quote";
import { validateQuoteForFinalization } from "@/lib/wizard/validation";
import { draftRoutingFingerprint } from "@/lib/programme-routing-identity";
import { getSavedQuoteSnapshot, listBrochureQuoteSnapshots, quotesFromQueries, saveBrochureQuote, useSavedQuotes } from "@/lib/quotes-store";
import { useAccessibleQueries } from "@/lib/crm/access";
import { isCompletedItineraryCosting, isPortalBrochureCostingLink, itineraryFromCompletedCosting, matchingCompletedCostingBrochureVersion, matchingCompletedCostingProgramme } from "@/lib/itinerary-from-costing";
import { useDB } from "@/lib/mock-store";
import { buildProgrammeRoutingRegistry, costedProgrammeChoices, type CostedProgrammeChoice } from "@/lib/brochure-routing-registry";
import { programmeRoutingFingerprint, quoteMatchesProgrammeRouting } from "@/lib/programme-routing-identity";
import {
  findImportDuplicate,
  bannerFileValidation,
  getItineraryBanner,
  hydrateItineraryFromProgramme,
  itineraryValidation,
  listItineraries,
  newItinerary,
  removeItineraryBanner,
  saveItinerary,
  saveItineraryBanner,
  searchProgrammes,
  toPortalPackagePayload,
  type ItineraryDay,
  type ItineraryRecord,
  type ManualSectionKey,
} from "@/lib/itineraries-store";
import type { SavedProgram } from "@/lib/wizard/agents-store";
import { listExplicitlySavedRoutingProgrammes } from "@/lib/itineraries-store";
import { createItineraryPdf, itineraryPdfFilename, type ItineraryPdfMode } from "@/lib/itinerary-pdf";
import { approvePortalBrochureSnapshot, getPortalBrochureSnapshot, listPortalBrochureApprovalQueue, persistAuthoritativeBrochureVersion, publishItineraryToPortal, submitPortalBrochureSnapshot, type PortalApprovalQueueItem, type PortalSnapshotStatus } from "@/lib/portal-publication";

export const Route = createFileRoute("/_authenticated/brochures/itineraries")({
  head: () => ({ meta: [{ title: "Itinerary Builder — MP Tourism Hub" }] }),
  validateSearch: (search: Record<string, unknown>): { programmeId?: string; quoteId?: string; brochureVersionId?: string; itineraryId?: string; view?: "plan" | "content" } => ({
    programmeId: typeof search.programmeId === "string" ? search.programmeId : undefined,
    quoteId: typeof search.quoteId === "string" ? search.quoteId : undefined,
    brochureVersionId: typeof search.brochureVersionId === "string" ? search.brochureVersionId : undefined,
    itineraryId: typeof search.itineraryId === "string" ? search.itineraryId : undefined,
    view: search.view === "plan" || search.view === "content" ? search.view : undefined,
  }),
  component: ItineraryMasterPage,
});

const inputClass = "h-9 bg-white text-sm";
const labelClass = "mb-1.5 block text-xs font-semibold text-slate-700";
const sectionTitles: Record<ManualSectionKey, string> = {
  highlights: "Highlights",
  inclusions: "Included Items",
  exclusions: "Excluded Items",
  facts: "Facts / Travel Information",
  notes: "Important Notes / Please Note",
};
const importContentFields = ["overview", "highlights", "inclusions", "exclusions", "facts", "notes", "days"] as const;
type ImportContentField = (typeof importContentFields)[number];
const importContentLabels: Record<ImportContentField, string> = {
  overview: "Overview",
  highlights: "Highlights",
  inclusions: "Inclusions",
  exclusions: "Exclusions",
  facts: "Facts",
  notes: "Notes",
  days: "Day-wise descriptions",
};

function ItineraryMasterPage() {
  const searchParams = Route.useSearch();
  const navigate = useNavigate();
  const [programmes, setProgrammes] = useState<SavedProgram[]>([]);
  const costingDrafts = useDrafts();
  const [cloudCostingDrafts, setCloudCostingDrafts] = useState<CloudDraftRecord[]>([]);
  const [cloudDraftError, setCloudDraftError] = useState("");
  const [cloudRefreshing, setCloudRefreshing] = useState(false);
  const localQuotes = useSavedQuotes();
  const crmQueries = useAccessibleQueries();
  const quotes = useMemo(() => {
    const merged = new Map(localQuotes.map((quote) => [quote.id, quote]));
    quotesFromQueries(crmQueries).forEach((quote) => merged.set(quote.id, quote));
    return [...merged.values()].sort((left, right) => right.saved_at.localeCompare(left.saved_at));
  }, [localQuotes, crmQueries]);
  const completedCostings = useMemo(() => quotes.filter(isCompletedItineraryCosting), [quotes]);
  const brochures = useBrochures();
  const db = useDB();
  const user = useAuth();
  const authLifecycle = useAuthLifecycle();
  const actor = user?.name || "Unknown";
  const [records, setRecords] = useState<ItineraryRecord[]>([]);
  const [record, setRecord] = useState<ItineraryRecord>(() => newItinerary());
  const [hasSelection, setHasSelection] = useState(false);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [programmeFilter, setProgrammeFilter] = useState("all");
  const [statusFilter, setStatusFilter] = useState("all");
  const [durationFilter, setDurationFilter] = useState("all");
  const [sort, setSort] = useState("updated");
  const [programmeSearch, setProgrammeSearch] = useState("");
  const [costingSearch, setCostingSearch] = useState("");
  const [selectedBrochureSource, setSelectedBrochureSource] = useState("");
  const [showBrochureLink, setShowBrochureLink] = useState(false);
  const [showAdvancedMapping, setShowAdvancedMapping] = useState(false);
  const [linkCheckOpen, setLinkCheckOpen] = useState(false);
  const [refreshingLink, setRefreshingLink] = useState(false);
  const [relinkAfterReturn, setRelinkAfterReturn] = useState(false);
  const [cloudLinkDiagnostic, setCloudLinkDiagnostic] = useState("");
  const [sellingValidFrom, setSellingValidFrom] = useState("");
  const [sellingValidTill, setSellingValidTill] = useState("");
  const [sellingPricesConfirmed, setSellingPricesConfirmed] = useState(false);
  const [finalLinkSaving, setFinalLinkSaving] = useState(false);
  // EMP_DIRECT_SAVED_FINAL_LINK_V5 — selectors are NOT gated by Programme selection.
  const finalBrochureCostings = useMemo(() => completedCostings.filter((item) =>
    item.draft_snapshot?.query_type === "Brochure" && item.status !== "Void" && item.status !== "Superseded"
  ), [completedCostings]);
  // Cloud is authoritative for the four shared Final Costings on the user's other
  // laptop; browser-only useDrafts() is not a valid cross-device source.
  const savedBrochureDrafts = useMemo(() => {
    const byId = new Map(costingDrafts.map(item => [item.id, item]));
    for (const remote of cloudCostingDrafts) byId.set(remote.id, remote);
    return [...byId.values()].filter(item => item.wizard_state.query_type === "Brochure" &&
      Array.isArray(item.wizard_state.routing) && item.wizard_state.routing.some(day => day.day > 0 && !day.is_day_zero))
      .sort((a, b) => b.updated_at.localeCompare(a.updated_at));
  }, [costingDrafts, cloudCostingDrafts]);
  const cloudFinalCostings = useMemo(() => savedBrochureDrafts.filter(item =>
    brochureSaveStage(item) === "final"), [savedBrochureDrafts]);
  // This is the SAME CRM Cloud source record selected in the link picker.
  // Never select by display name: copies can have the same brochure title.
  const selectedCloudFinal = selectedBrochureSource.startsWith("cloud:")
    ? cloudCostingDrafts.find(item => item.id === selectedBrochureSource.slice(6))
    : undefined;
  useEffect(() => {
    const source = selectedBrochureSource.startsWith("cloud:")
      ? savedBrochureDrafts.find(item => item.id === selectedBrochureSource.slice(6))
      : undefined;
    setSellingValidFrom(source?.wizard_state.brochure_validity_from || "");
    setSellingValidTill(source?.wizard_state.brochure_validity_till || "");
    setSellingPricesConfirmed(false);
  }, [selectedBrochureSource]);
  const reviewedWindowPrices = useMemo(() => {
    if (!selectedCloudFinal || !sellingValidFrom || !sellingValidTill || sellingValidFrom > sellingValidTill)
      return { prices: null as ReturnType<typeof previewSavedBrochureCostingPrices>["prices"] | null, error: "" };
    try {
      const review = previewSavedBrochureCostingPrices({
        ...selectedCloudFinal.wizard_state,
        brochure_validity_from: sellingValidFrom,
        brochure_validity_till: sellingValidTill,
      }, db);
      return { prices: review.prices, error: review.warnings.join(" ") };
    } catch (error) {
      return { prices: null, error: error instanceof Error ? error.message : "Price preview unavailable." };
    }
  }, [selectedCloudFinal, sellingValidFrom, sellingValidTill, db]);
  const [uploadedCosting, setUploadedCosting] = useState<SavedQuote | null>(null);
  const [pdfImportSummary, setPdfImportSummary] = useState<PdfCostingDraft | null>(null);
  const [pdfLoading, setPdfLoading] = useState(false);
  const [referencePriceLoading, setReferencePriceLoading] = useState(false);
  const [pdfSourceFile, setPdfSourceFile] = useState<File | null>(null);
  const [pdfEvidenceLoading, setPdfEvidenceLoading] = useState(false);

  const [pdfPricingReviewed, setPdfPricingReviewed] = useState(false);
  const [pdfPricingSubmitting, setPdfPricingSubmitting] = useState(false);
  const [tab, setTab] = useState<"plan" | "content">("plan");
  const [bannerUrl, setBannerUrl] = useState("");
  const [importPreview, setImportPreview] = useState<ItineraryImportPreview | null>(null);
  const [importTarget, setImportTarget] = useState<ItineraryRecord | null>(null);
  const [importAction, setImportAction] = useState<"update" | "copy" | null>(null);
  const [replaceImportFields, setReplaceImportFields] = useState<ImportContentField[]>([]);
  const [copyCode, setCopyCode] = useState("");
  const [portalPreview, setPortalPreview] = useState(false);
  const [publishingPortal, setPublishingPortal] = useState(false);
  const [submittingSnapshot, setSubmittingSnapshot] = useState(false);
  const [verificationMethod, setVerificationMethod] = useState("");
  const [attestationReference, setAttestationReference] = useState("");
  const [reviewerRemarks, setReviewerRemarks] = useState("");
  const [approvalQueue, setApprovalQueue] = useState<PortalApprovalQueueItem[]>([]);
  const [queueSnapshot, setQueueSnapshot] = useState<PortalSnapshotStatus | null>(null);
  const [pricePax, setPricePax] = useState("");
  const [priceHotel, setPriceHotel] = useState("");
  const [priceTransport, setPriceTransport] = useState("");
  const [priceOccupancy, setPriceOccupancy] = useState<RoomSharing | "">("");
  const [priceDate, setPriceDate] = useState("");
  const bannerInput = useRef<HTMLInputElement>(null);
  const workbookInput = useRef<HTMLInputElement>(null);
  const completedCostingInput = useRef<HTMLInputElement>(null);
  const pdfCostingInput = useRef<HTMLInputElement>(null);
  const referencePriceInput = useRef<HTMLInputElement>(null);
  const pdfEvidenceInput = useRef<HTMLInputElement>(null);

  const editorRef = useRef<HTMLDivElement>(null);
  const appliedSearchRef = useRef("");
  const returnFromCostingKey = "emp_itinerary_return_from_brochure_costing_v13";
  const exportPdf = async (preview = false, mode: ItineraryPdfMode = "internal") => {
    try {
      const banner = record.banner?.assetKey ? await getItineraryBanner(record.banner.assetKey) : undefined;
      const blob = await createItineraryPdf(record, banner, { mode, brochure: linkedPricingVersion, quote: selectedQuote });
      const url = URL.createObjectURL(blob);
      if (preview) window.open(url, "_blank", "noopener,noreferrer");
      else { const link = document.createElement("a"); link.href = url; link.download = `${mode}_${itineraryPdfFilename(record)}`; link.click(); }
      window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch (error) { toast.error(error instanceof Error ? error.message : "Could not generate itinerary PDF."); }
  };

  useEffect(() => {
    let mounted = true;
    listItineraries()
      .then((items) => {
        if (!mounted) return;
        setRecords(items);
        // Restore the SAME saved itinerary after correcting its original costing.
        // Only IDs are kept in sessionStorage; no commercial rows or secrets.
        try {
          const raw = sessionStorage.getItem(returnFromCostingKey);
          if (raw) {
            sessionStorage.removeItem(returnFromCostingKey);
            const next = JSON.parse(raw) as { itineraryId?: string; source?: string };
            const returning = items.find(item => item.id === next.itineraryId);
            if (returning && next.source?.startsWith("cloud:") &&
                returning.importIdentity === `saved-brochure-draft:${next.source.slice(6)}`) {
              setRecord(returning);
              setHasSelection(true);
              setProgrammeSearch(returning.programmeCode ? `${returning.programmeCode} · ${returning.programmeName}` : "");
              setSelectedBrochureSource(next.source);
              setRelinkAfterReturn(true);
            }
          }
        } catch { /* A corrupt return marker must not prevent normal Builder loading. */ }
        // Open the Builder on a clean form by default. Saved packages remain
        // available through Programme-wise Brochures / explicit itinerary links.
        // Never silently re-open yesterday's published package on a new visit.
      })
      .catch((error: unknown) => toast.error(error instanceof Error ? error.message : "Could not load itinerary records."))
      .finally(() => mounted && setLoading(false));
    return () => { mounted = false; };
  }, []);

  // Read Final Costings from the SAME authenticated CRM Cloud table as Draft Brochures.
  // Never mark an old stage-only Final record as authoritative pricing.
  useEffect(() => {
    let active = true;
    const refresh = () => {
      setCloudRefreshing(true);
      void fetchSharedBrochureDrafts().then(items => {
        if (!active) return;
        setCloudCostingDrafts(items);
        setCloudDraftError("");
      }).catch(error => {
        if (active) setCloudDraftError(error instanceof Error ? error.message : "CRM Cloud Final Costings could not be loaded.");
      }).finally(() => { if (active) setCloudRefreshing(false); });
    };
    refresh();
    window.addEventListener("focus", refresh);
    return () => { active = false; window.removeEventListener("focus", refresh); };
  }, [authLifecycle.employee?.auth_user_id]);

  // Recover the original reviewed file after a browser refresh. The cache is
  // not a trusted source: reparse and match its actual rates to this itinerary.
  useEffect(() => {
    if (!record.importIdentity?.startsWith("crm-pdf-review:") || record.brochureVersionId) return;
    let active = true;
    void loadOriginalReviewPdf(record.importIdentity, user?.id).then(async (file) => {
      if (!active || !file) return;
      assertOriginalPdfFile(file);
      const parsed = await parseBrochureCostingPdf(await file.arrayBuffer(), file.name);
      assertOriginalReviewMatchesItinerary(parsed.data, record);
      if (active) setPdfSourceFile(file);
    }).catch((error) => {
      console.warn("Original PDF cannot be restored or differs from this itinerary", error);
    });
    return () => { active = false; };
  }, [record.id, record.importIdentity, record.brochureVersionId, user?.id]);

  // Reviewer approval polling retired: direct publishing is server-authorized.
  useEffect(() => {}, [record.id, record.portalSnapshot?.id]);

  // No independent approval queue in the direct-publish UI.
  useEffect(() => {}, [authLifecycle.employee?.auth_user_id]);

  // Itinerary Builder links only the canonical records explicitly persisted by
  // Itinerary Master; the analytics catalogue must never masquerade as a
  // saved routing source.
  useEffect(() => {
    let active = true;
    const refresh = async () => {
      try {
        const local = await listExplicitlySavedRoutingProgrammes();
        // A PDF-created Programme is already canonical in CRM Cloud but can
        // disappear from the local-only dropdown after browser reload.
        // Include verified active Cloud routings without altering them.
        let remote: SavedProgram[] = [];
        try { remote = await listCloudRoutingProgrammes(); }
        catch (error) {
          console.warn("Could not refresh CRM Cloud Programme catalogue", error);
        }
        if (!active) return;
        const byId = new Map(local.map((item) => [item.id, item]));
        remote.filter((item) => item.status === "Active").forEach((item) => byId.set(item.id, item));
        setProgrammes([...byId.values()].sort((a, b) => a.code.localeCompare(b.code)));
      } catch (error) {
        if (active) toast.error(error instanceof Error ? error.message : "Could not load saved Programme routings.");
      }
    };
    void refresh();
    window.addEventListener("focus", refresh);
    return () => { active = false; window.removeEventListener("focus", refresh); };
  }, []);

  useEffect(() => {
    let active = true;
    let objectUrl = "";
    setBannerUrl("");
    if (record.banner?.assetKey) {
      getItineraryBanner(record.banner.assetKey)
        .then((blob) => {
          if (!active || !blob) return;
          objectUrl = URL.createObjectURL(blob);
          setBannerUrl(objectUrl);
        })
        .catch(() => active && setBannerUrl(""));
    } else setBannerUrl("");
    return () => {
      active = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [record.id, record.banner?.assetKey]);

  const filtered = useMemo(() => {
    const needle = search.trim().toLocaleLowerCase();
    return [...records]
      .filter((item) => (!needle || [item.title, item.code, item.route, item.programmeName, item.programmeCode].join(" ").toLocaleLowerCase().includes(needle)))
      .filter((item) => programmeFilter === "all" || item.programmeId === programmeFilter)
      .filter((item) => statusFilter === "all" || item.status === statusFilter)
      .filter((item) => durationFilter === "all" || String(item.daysCount || "") === durationFilter)
      .sort((left, right) => sort === "title" ? left.title.localeCompare(right.title) : right.updatedAt.localeCompare(left.updatedAt));
  }, [records, search, programmeFilter, statusFilter, durationFilter, sort]);
  const selectedProgramme = programmes.find((programme) => programme.id === record.programmeId);
  const programmeRegistry = useMemo(
    () => buildProgrammeRoutingRegistry(programmes, quotes, brochures, costingDrafts, db.cities),
    [programmes, quotes, brochures, costingDrafts, db.cities],
  );
  const selectedRegistryEntry = programmeRegistry.find((entry) => entry.programme.id === record.programmeId);
  const programmeChoices = useMemo(
    () => costedProgrammeChoices(programmes, quotes, brochures, db.cities),
    [programmes, quotes, brochures, db.cities],
  );
  const programmeOptions = useMemo(
    () => searchProgrammes(programmes, programmeSearch),
    [programmes, programmeSearch],
  );
  const directlyLinkedVersion = brochures.find(
    (version) => version.id === record.brochureVersionId && version.programme_id === record.programmeId &&
      (!record.routingFingerprint || !version.route_fingerprint || version.route_fingerprint === record.routingFingerprint),
  );
  const compatiblePricingVersions = brochures.filter(
    (version) =>
      version.status !== "Draft" && version.status !== "Archived" &&
      version.programme_id === record.programmeId &&
      // A legacy snapshot without a fingerprint is accepted only where its
      // canonical Programme identity is exact. A mismatched fingerprint never
      // becomes linkable merely because its display name is similar.
      (!record.routingFingerprint || !version.route_fingerprint || version.route_fingerprint === record.routingFingerprint),
  ).sort((left, right) => right.version - left.version || right.updated_at.localeCompare(left.updated_at));
  const registryVersionMatches = Boolean(
    selectedRegistryEntry &&
      (!record.routingFingerprint || selectedRegistryEntry.routeFingerprint === record.routingFingerprint),
  );
  const linkedPricingVersion = directlyLinkedVersion ||
    (registryVersionMatches ? selectedRegistryEntry?.brochureVersion : undefined);
  const selectedQuote = quotes.find((quote) => quote.id === record.costingQuoteId) ||
    (linkedPricingVersion ? quotes.find((quote) => quote.id === linkedPricingVersion.source_quote_id) : undefined);
  const portalBrochureEligible = isPortalBrochureCostingLink(record, selectedQuote, linkedPricingVersion);
  const publishedPricingVersions = brochures.filter(
    (version) => version.status !== "Draft" && version.programme_id === record.programmeId &&
      (!record.routingFingerprint || !version.route_fingerprint || version.route_fingerprint === record.routingFingerprint),
  );
  const exactPublishedPricingVersions = publishedPricingVersions.flatMap((version) => {
    if (!record.routingFingerprint) return [];
    if (version.route_fingerprint === record.routingFingerprint) return [version];
    if (version.route_fingerprint || !selectedProgramme) return [];
    const sourceQuote = quotes.find((quote) => quote.id === version.source_quote_id);
    return sourceQuote && quoteMatchesProgrammeRouting(sourceQuote, selectedProgramme, db.cities)
      ? [{ ...version, route_fingerprint: record.routingFingerprint }]
      : [];
  });
  const linkedScenarios = linkedPricingVersion?.scenarios || [];
  const requestedTransport = linkedScenarios.find((scenario) => (scenario.transport_variation_id || scenario.transport) === priceTransport);
  const priceResult: PackagePriceResult = record.programmeId && record.routingFingerprint && pricePax && priceHotel && priceTransport && priceOccupancy && priceDate
    && linkedPricingVersion
    ? lookupSavedBrochurePackagePrice(linkedPricingVersion, {
        programme_id: record.programmeId,
        route_fingerprint: record.routingFingerprint,
        pax: Number(pricePax),
        hotel_category: priceHotel,
        transport_variation_id: requestedTransport?.transport_variation_id,
        transport: requestedTransport?.transport,
        occupancy: priceOccupancy,
        departure_date: priceDate,
      })
    : { available: false, reason: "PRICE_ON_REQUEST" };
  const latestImport = records.filter((item) => item.importIdentity && item.importedAt).sort((a, b) => (b.importedAt || "").localeCompare(a.importedAt || ""))[0];
  const validation = itineraryValidation(record, programmes);
  const activeSourceIsCloud = selectedBrochureSource.startsWith("cloud:");
  const isUploadedPdfReview = Boolean(record.importIdentity?.startsWith("crm-pdf-review:"));
  const linkedOriginalSource = isUploadedPdfReview
    ? Boolean(record.days.length && record.pdfSource)
    : activeSourceIsCloud
    ? record.importIdentity === `saved-brochure-draft:${selectedBrochureSource.slice(6)}`
    : selectedBrochureSource.startsWith("final:")
      ? record.costingQuoteId === selectedBrochureSource.slice(6)
      : Boolean(record.brochureVersionId && record.costingQuoteId);
  const sourceStage = activeSourceIsCloud
    ? (savedBrochureDrafts.some(item => item.id === selectedBrochureSource.slice(6) && brochureSaveStage(item) === "final") ? "final" : "draft")
    : "final";
  const linkReadiness = brochureLinkPreflight({
    hasSource: Boolean(selectedBrochureSource || record.costingQuoteId || isUploadedPdfReview),
    sourceLinked: linkedOriginalSource,
    hasProgramme: Boolean(record.programmeId && record.routingFingerprint && selectedProgramme),
    hasItinerary: record.days.length > 0 && record.days.every(day => Boolean(day.route.trim())),
    hasFinalQuote: Boolean(record.costingQuoteId && record.brochureVersionId && portalBrochureEligible),
    hasPriceScenarios: (linkedPricingVersion?.scenarios.length || 0) > 0,
    sourceIsDraft: Boolean((activeSourceIsCloud && sourceStage !== "final" && !portalBrochureEligible) ||
      (isUploadedPdfReview && !record.brochureVersionId)),
    validSellingDates: Boolean(linkedPricingVersion?.validity_from && linkedPricingVersion.validity_till &&
      linkedPricingVersion.validity_from <= linkedPricingVersion.validity_till),
    sourceHasValidity: Boolean(!activeSourceIsCloud || (selectedCloudFinal?.wizard_state.brochure_validity_from &&
      selectedCloudFinal?.wizard_state.brochure_validity_till &&
      selectedCloudFinal.wizard_state.brochure_validity_from <= selectedCloudFinal.wizard_state.brochure_validity_till)),
    pricingProblems: linkedPricingVersion?.validation_errors || [],
    contentProblems: validation,
    approvalStatus: record.portalSnapshot?.status,
  });
  const linkedPricingCoverage = linkedPricingVersion ? brochurePricingCoverage(linkedPricingVersion) : undefined;
  const publishedPricingVersion = [...exactPublishedPricingVersions].sort((a, b) => b.version - a.version)[0];
  const autoCoverage = [
    Boolean(record.route),
    record.nights !== null && record.daysCount !== null,
    Boolean(record.startCity && record.endCity),
    record.days.length > 0,
  ].filter(Boolean).length;
  const pdfPriceRows = (record.sourcePricing || []).filter((row): row is ReviewedPdfPrice =>
    !!row && typeof row === "object" && "category" in row && row.category === "Package" &&
    "sellingPrice" in row && typeof row.sellingPrice === "number" && row.sellingPrice > 0);
  const manualCoverage = [
    Boolean(record.overview.trim()),
    Boolean(record.banner),
    record.highlights.length > 0,
    record.notes.length > 0,
  ].filter(Boolean).length;

  const update = <K extends keyof ItineraryRecord>(key: K, value: ItineraryRecord[K]) => {
    setRecord((current) => {
      const sourceKeys = ["title", "code", "nights", "daysCount", "startCity", "endCity", "route", "overview", "days", "highlights", "inclusions", "exclusions", "facts", "notes"] as const;
      const fieldSources = sourceKeys.includes(key as (typeof sourceKeys)[number])
        ? { ...current.fieldSources, [key]: "Manual" as const }
        : current.fieldSources;
      return { ...current, [key]: value, fieldSources };
    });
  };
  const startNew = () => {
    setSelectedBrochureSource("");
    setShowBrochureLink(false);
    setLinkCheckOpen(false);
    setCloudLinkDiagnostic("");
    // Clear an explicit Edit link after creating a new draft. Otherwise a
    // refresh could silently reopen the previously published itinerary.
    appliedSearchRef.current = "";
    void navigate({ to: "/brochures/itineraries", search: {}, replace: true });
    setRecord(newItinerary(undefined, actor));
    setHasSelection(false);
    setProgrammeSearch("");
    setCostingSearch("");
    setUploadedCosting(null);
    setPdfImportSummary(null);
    setPdfSourceFile(null);
    setPdfPricingReviewed(false);
    setTab("plan");
    setPortalPreview(false);
  };
  const openRecord = (item: ItineraryRecord) => {
    setRecord(item);
    setHasSelection(true);
    setProgrammeSearch(item.programmeCode ? item.programmeCode + " · " + item.programmeName : "");
    setCostingSearch("");
    setUploadedCosting(null);
    setPdfImportSummary(null);
    setPdfSourceFile(null);
    setPdfPricingReviewed(false);
    setPortalPreview(false);
  };
  const focusRecord = (item: ItineraryRecord, nextTab: "plan" | "content", preview = false) => {
    openRecord(item);
    setTab(nextTab);
    setPortalPreview(preview);
    requestAnimationFrame(() => editorRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }));
  };
  const saveDraft = async (item = record) => {
    const duplicate = records.find((existing) => existing.id !== item.id && item.code.trim() && existing.code.trim().toLocaleLowerCase() === item.code.trim().toLocaleLowerCase());
    if (duplicate) {
      toast.error(`Code ${item.code} is already used by “${duplicate.title || "Untitled itinerary"}”. Choose a unique code.`);
      return false;
    }
    const previousRecord = records.find((existing) => existing.id === item.id);
    if (previousRecord?.status === "Published" && !window.confirm("Save changes to this published brochure as a draft? The live Portal package remains unchanged until Update Live Package. Its package ID and URL stay the same.")) return false;
    // An already-live itinerary keeps its code and Programme identity forever.
    // Content edits create a revision of that package, not another package.
    if (previousRecord?.portalPublication?.status === "published" &&
        (previousRecord.programmeId !== item.programmeId ||
         previousRecord.code.trim().toLowerCase() !== item.code.trim().toLowerCase())) {
      toast.error("Keep the live package code and Programme unchanged. Edit Overview, banner, days and notes on this existing itinerary.");
      return false;
    }
    const saved: ItineraryRecord = {
      ...item,
      contentVersion: previousRecord ? Math.max(1, previousRecord.contentVersion || 1) + 1 : Math.max(1, item.contentVersion || 1),
      updatedAt: new Date().toISOString(),
      updatedBy: actor,
      status: "Draft",
    };
    try {
      await saveItinerary(saved);
      const previousBanner = previousRecord?.banner?.assetKey;
      if (previousBanner && previousBanner !== item.banner?.assetKey) await removeItineraryBanner(previousBanner);
      setRecord(saved);
      setHasSelection(true);
      setRecords((current) => [saved, ...current.filter((entry) => entry.id !== saved.id)].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)));
      toast.success("Itinerary draft saved.");
      return true;
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not save itinerary draft.");
      return false;
    }
  };
  const pushToPortal = async (publishRecord: ItineraryRecord = record) => {
    const existingLive = records.find((item) =>
      item.id !== publishRecord.id &&
      item.portalPublication?.status === "published" &&
      item.programmeId === publishRecord.programmeId &&
      item.code.trim().toLowerCase() === publishRecord.code.trim().toLowerCase(),
    );
    if (existingLive) {
      toast.error("This package is already live. Open Edit Live Package and update the SAME saved itinerary. A duplicate will not be published.");
      focusRecord(existingLive, "content");
      return;
    }
    if (!portalBrochureEligible) { toast.error("Only itineraries linked to a finalized Brochure Costing can be published to the Portal. B2B/B2C costings are internal only."); return; }
    if (validation.length) { toast.error("Resolve the publication validation issues first."); return; }
    if (!linkedPricingVersion || !["Published", "Ready for Review"].includes(linkedPricingVersion.status)) { toast.error("Link an exact saved Brochure pricing version before publishing."); return; }
    if (linkedPricingVersion.validation_errors.length || linkedPricingCoverage?.readiness === "Incomplete") { toast.error("A valid verified selling-price scenario and no pricing validation errors are required. Unavailable rate combinations will remain Price Not Available."); return; }
    if (publishRecord.portalPublication && !window.confirm(`Update the EXISTING live package "${publishRecord.title}" at ${publishRecord.portalPublication.url}? The same programme and itinerary identity will be reused, without a duplicate package.`)) return;
    setPublishingPortal(true);
    try {
      const receipt = await publishItineraryToPortal(publishRecord, linkedPricingVersion);
      const published = { ...publishRecord, status: "Published" as const, portalPublication: { packageId: receipt.packageId, revision: receipt.version, url: receipt.url, status: receipt.status, publishedAt: new Date().toISOString() }, updatedAt: new Date().toISOString(), updatedBy: actor };
      await saveItinerary(published);
      setRecords((current) => [published, ...current.filter((item) => item.id !== published.id)].sort((a,b) => b.updatedAt.localeCompare(a.updatedAt)));
      // Clear only the editor AFTER the protected publisher confirms receipt
      // and the exact published content has been saved in IndexedDB.
      // No Brochure version, original PDF, banner, or approval is deleted.
      startNew();
      toast.success(`Published to Portal (v${receipt.version}): ${receipt.url}. A fresh itinerary is ready; open the published brochure from Programme-wise Brochures to edit content.`);
    } catch (error) { toast.error(error instanceof Error ? error.message : "Portal publication failed; nothing was reported as published."); }
    finally { setPublishingPortal(false); }
  };
  const submitSnapshot = async () => {
    if (!portalBrochureEligible) return toast.error("Only a completed Brochure Costing can be submitted for Portal pricing approval.");
    if (!linkedPricingVersion || !["Published", "Ready for Review"].includes(linkedPricingVersion.status)) return toast.error("Select an exact saved Brochure version first.");
    if (linkedPricingVersion.validation_errors.length || linkedPricingCoverage?.readiness === "Incomplete") return toast.error("Link at least one verified selling-price scenario with no validation errors. Missing combinations may remain Price Not Available.");
    setSubmittingSnapshot(true);
    try { const server = await submitPortalBrochureSnapshot(linkedPricingVersion); const updated = { ...record, portalSnapshot: { id: server.id, status: server.status, version: server.version, submittedAt: server.submittedAt, approvedAt: server.approvedAt } }; await saveItinerary(updated); setRecord(updated); setRecords((items) => items.map((item) => item.id === updated.id ? updated : item)); toast.success(`Snapshot ${server.id} confirmed as ${server.status}.`); } catch (error) { toast.error(error instanceof Error ? error.message : "Snapshot submission failed."); } finally { setSubmittingSnapshot(false); }
  };
  const approveSnapshot = async () => {
    if (!record.portalSnapshot?.id) return;
    try { const server = await approvePortalBrochureSnapshot(record.portalSnapshot.id, verificationMethod, attestationReference, reviewerRemarks); const updated = { ...record, portalSnapshot: { ...record.portalSnapshot, status: server.status, version: server.version, approvedAt: server.approvedAt } }; await saveItinerary(updated); setRecord(updated); setRecords((items) => items.map((item) => item.id === updated.id ? updated : item)); toast.success("Snapshot independently approved."); } catch (error) { toast.error(error instanceof Error ? error.message : "Snapshot approval failed."); }
  };
  const openQueueSnapshot = async (snapshotId: string) => {
    try { setQueueSnapshot(await getPortalBrochureSnapshot(snapshotId)); }
    catch (error) { toast.error(error instanceof Error ? error.message : "Could not open the authoritative snapshot."); }
  };
  const approveQueueSnapshot = async () => {
    if (!queueSnapshot?.id) return;
    try { await approvePortalBrochureSnapshot(queueSnapshot.id, verificationMethod, attestationReference, reviewerRemarks); setApprovalQueue((items) => items.filter((item) => item.id !== queueSnapshot.id)); setQueueSnapshot(null); toast.success("Authoritative snapshot independently approved."); }
    catch (error) { toast.error(error instanceof Error ? error.message : "Snapshot approval failed."); }
  };
  /** One entry point for the existing saved Brochure → protected Portal workflow.
   * A user never needs to re-enter rate rows or upload a second PDF.
   * Pricing finalisation and independent server approval remain non-bypassable.
   */
  const continueSavedBrochureToPortal = async () => {
    // An uploaded CRM PDF is a real source, not a missing saved-costing selector.
    // Link an exact CRM Cloud Programme before pricing review. Existing helper
    // de-duplicates matching routings and never invents approved price rows.
    if (isUploadedPdfReview && !record.programmeId) {
      await savePdfProgrammeFromReview();
      return;
    }
    // A saved Programme is the authority for the code; no second entry needed.
    if (isUploadedPdfReview && record.programmeId && !record.code.trim()) {
      const programmeCode = record.programmeCode.trim() ||
        programmes.find(item => item.id === record.programmeId)?.code?.trim() || "";
      if (programmeCode) {
        const coded: ItineraryRecord = { ...record, code: programmeCode };
        await saveItinerary(coded);
        setRecord(coded);
        setRecords(items => [coded, ...items.filter(item => item.id !== coded.id)]);
        toast.success("Verified Programme code filled automatically: " + programmeCode);
        return;
      }
    }
    if (isUploadedPdfReview && !record.brochureVersionId) {
      // The PDF may have a draft/provisional rate table. Never offer to
      // auto-publish it as approved selling prices.
      setLinkCheckOpen(true);
      return;
    }
    // Source resolution must happen BEFORE validation. Previously the missing
    // items preflight returned early and made automatic price locking unreachable.
    const originalSourceLinked = linkedOriginalSource && Boolean(record.days.length && record.programmeId);
    const currentCloudSource = Boolean(selectedCloudFinal &&
      record.importIdentity === `saved-brochure-draft:${selectedCloudFinal.id}`);
    const lockReady = currentCloudSource && !resolveCloudFinalPricing(selectedCloudFinal!.wizard_state).ok &&
      Boolean(sellingValidFrom && sellingValidTill && sellingValidFrom <= sellingValidTill && sellingPricesConfirmed);
    const next = nextPortalPushStep({
      sourcePresent: Boolean(selectedBrochureSource || record.costingQuoteId),
      sourceLinked: originalSourceLinked,
      verifiedFinalPricing: portalBrochureEligible,
      canLockSavedPricing: lockReady,
      contentComplete: validation.length === 0,
      snapshotStatus: record.portalSnapshot?.status,
    });
    if (next === "choose-source") {
      setShowBrochureLink(true);
      setLinkCheckOpen(true);
      return;
    }
    if (next === "link-source") {
      if (selectedBrochureSource) await importSelectedBrochureSource();
      else { setShowBrochureLink(true); setLinkCheckOpen(true); }
      return;
    }
    if (next === "lock-pricing") {
      await lockSavedCloudPricingAndRequestApproval();
      return;
    }
    if (next === "confirm-pricing") {
      setShowBrochureLink(true);
      setLinkCheckOpen(true);
      return;
    }
    if (next === "complete-content") {
      setLinkCheckOpen(true);
      editorRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
      return;
    }
    // Direct-publish policy: the protected server verifies the exact immutable
    // saved Final Brochure on every request. No reviewer snapshot required.
    if (next === "submit-approval" || next === "check-approval") {
      await pushToPortal(record);
      return;
    }
    await pushToPortal(record);
  };

  const uploadBanner = async (file?: File) => {
    if (!file) return;
    const invalidBanner = bannerFileValidation(file);
    if (invalidBanner) return toast.error(invalidBanner);
    const assetKey = `${record.id}:banner:${crypto.randomUUID?.() || Date.now()}`;
    try {
      await saveItineraryBanner(assetKey, file);
      update("banner", { assetKey, name: file.name, type: file.type, size: file.size });
      const url = URL.createObjectURL(file);
      setBannerUrl((previous) => { if (previous) URL.revokeObjectURL(previous); return url; });
      toast.success("Package banner uploaded.");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not store banner image.");
    }
  };
  const clearBanner = async () => {
    update("banner", undefined);
    setBannerUrl("");
  };
  // Selecting the original PDF HERE does not import or replace any itinerary,
  // Programme code, Overview, Banner, or day-wise details.
  const attachOriginalPdfForPricing = async (file?: File) => {
    if (!file) return;
    if (!record.importIdentity?.startsWith("crm-pdf-review:"))
      return toast.error("Open an imported CRM Brochure quotation itinerary first.");
    setPdfEvidenceLoading(true);
    try {
      assertOriginalPdfFile(file);
      const parsed = await parseBrochureCostingPdf(await file.arrayBuffer(), file.name);
      assertOriginalReviewMatchesItinerary(parsed.data, record);
      await cacheOriginalReviewPdf(record.importIdentity, file, user?.id);
      setPdfSourceFile(file);
      toast.success("Original PDF matched this itinerary and all saved package rates. Ready for server verification; no itinerary content was replaced.");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Original PDF could not be verified for this itinerary.");
    } finally {
      setPdfEvidenceLoading(false);
    }
  };

  const handlePdfCosting = async (file?: File) => {
    if (!file) return;
    setPdfLoading(true);
    try {
      const parsed = await parseBrochureCostingPdf(await file.arrayBuffer(), file.name);
      const master = db;
      const enrichment = enrichPdfItineraryFromTourMaster(
        parsed.data.days || [],
        master.destination_cities || [],
        master.destination_tours || [],
      );
      const source = { ...parsed.data, days: enrichment.days };
      if (enrichment.unavailable.length) {
        parsed.warnings.push(enrichment.unavailable.length +
          " city-specific Tour Titles have no matching active description in local Destination & Tours Master. Their description is left blank; connect authorized CRM master data to complete them.");
      }
      if (!source.days?.length || !source.title || !source.daysCount) {
        toast.error("PDF is missing essential Programme or routing details. Nothing was changed.");
        return;
      }
      // Re-importing the EXACT same unfinished PDF itinerary is an update,
      // not another new itinerary that loses Overview, Banner and its code.
      const sameSavedPdf = hasSelection && record.status !== "Published" &&
        !record.brochureVersionId && !record.portalSnapshot &&
        Boolean(record.importIdentity && record.importIdentity === source.importIdentity);
      const creatingNew = (!sameSavedPdf && hasSelection) ||
        record.status === "Published" || (Boolean(record.routingSnapshot) && !sameSavedPdf);
      const hasUnsavedWork = !creatingNew && Boolean(
        record.title || record.code || record.route || record.days.length ||
        record.overview || record.banner || record.inclusions.length || record.exclusions.length
      );
      if (hasUnsavedWork && !window.confirm("Replace the unsaved PDF-sourced details? Your manually entered Overview and Banner remain.")) return;
      if (creatingNew && !window.confirm("Import this PDF as a NEW itinerary draft? Your existing saved itinerary, Programme and Brochure Costing links remain unchanged.")) return;
      // PDF is untrusted content: never grant a canonical Programme link or Portal pricing approval.
      const pdfSource = await uploadReviewedBrochurePdf(file);
      const base = creatingNew ? newItinerary(undefined, actor) : record;
      let populated: ItineraryRecord = {
        ...base, ...source, id: base.id,
        pdfSource,
        title: source.title || base.title,
        code: creatingNew ? "" : base.code,
        overview: creatingNew ? "" : base.overview,
        banner: creatingNew ? undefined : base.banner,
        programmeId: sameSavedPdf ? base.programmeId : "",
        programmeCode: sameSavedPdf ? base.programmeCode : "",
        programmeName: sameSavedPdf ? base.programmeName : source.title || "",
        costingQuoteId: undefined, costingVersion: undefined,
        brochureId: undefined, brochureVersionId: undefined,
        routingFingerprint: sameSavedPdf ? base.routingFingerprint : undefined,
        pricingValidity: undefined, pricingCoverage: undefined,
        routingSnapshot: sameSavedPdf ? base.routingSnapshot : undefined,
        portalSnapshot: undefined, portalPublication: undefined,
        status: "Draft",
        fieldSources: { ...source.fieldSources,
          ...(!creatingNew && base.overview ? { overview: "Manual" as const } : {}),
        },
      };
      // Auto-link only an exact and independently saved CRM Cloud Programme.
      let cloudLinked = false;
      try {
        const cloud = await listCloudRoutings();
        const match = linkVerifiedPdfProgramme(populated, cloud, quotes, brochures, db.cities);
        if (match) {
          populated = { ...match.record, code: match.record.code.trim() || match.programme.code };
          cloudLinked = true;
          setProgrammes((items) => items.some((item) => item.id === match.programme.id)
            ? items : [...items, match.programme].sort((a, b) => a.code.localeCompare(b.code)));
          toast.success(match.message, { duration: 9000 });
        }
      } catch (error) {
        parsed.warnings.push("CRM Cloud Programme lookup failed: " +
          (error instanceof Error ? error.message : "Unknown error") +
          ". No unverified Programme link was assigned.");
      }
      if (sameSavedPdf) {
        // Keep the existing saved ID and manual content through a second import.
        await saveItinerary({ ...populated, updatedAt: new Date().toISOString(), updatedBy: actor });
      }
      setRecord(populated);
      setHasSelection(sameSavedPdf);
      setUploadedCosting(null);
      setProgrammeSearch(populated.programmeId ? `${populated.programmeCode} · ${populated.programmeName}` : "");
      setCostingSearch("");
      setPdfImportSummary(parsed);
      if (source.importIdentity?.startsWith("crm-pdf-review:")) {
        try {
          await cacheOriginalReviewPdf(source.importIdentity, file, user?.id);
        } catch (error) {
          // Browser storage can be disabled. In-memory submission remains safe.
          console.warn("Original PDF local recovery cache unavailable", error);
          toast.warning("Original PDF is ready for this session, but your browser could not retain it through refresh.");
        }
      }
      setPdfSourceFile(file);
      setPdfPricingReviewed(false);
      setTab("plan");
      requestAnimationFrame(() => editorRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }));
      toast.success("Brochure PDF auto-filled " + populated.days.length + " day(s) in Itinerary Builder. Review missing details, Overview and Banner.", { duration: 9000 });
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Cannot read Brochure Costing PDF. Nothing was changed.");
    } finally {
      setPdfLoading(false);
    }
  };

  const savePdfProgrammeFromReview = async () => {
    if (!record.importIdentity?.startsWith("crm-pdf-review:") || record.programmeId) return;
    setPdfLoading(true);
    try {
      const cloud = await listCloudRoutings(true, true);
      // Prefer reconnecting the already existing canonical routing. The
      // current saved itinerary may simply have lost its local link on reload.
      // Creating a duplicate Programme must be the last resort.
      // Repair a partially imported 11-page costing PDF BEFORE attempting
      // Cloud Programme save. The Meals table spans pages and can show only
      // Days 1–2 even when the PDF's Land Services explicitly lists Days 1–3.
      const orderedDays = (days: ItineraryDay[], count: number) =>
        days.length === count && days.every((day, index) =>
          day.day === index + 1 && Boolean(day.route?.trim()));
      let reviewedRecord = record;
      if (record.daysCount && !orderedDays(record.days, record.daysCount)) {
        const originalPdf = pdfSourceFile ||
          await loadOriginalReviewPdf(record.importIdentity, user?.id);
        if (!originalPdf) throw new Error(
          "The original PDF is not available in this browser. Upload the same CRM Brochure PDF again to recover all touring days; current edits are not deleted.");
        const rechecked = await parseBrochureCostingPdf(
          await originalPdf.arrayBuffer(), originalPdf.name);
        const sourceDays = rechecked.data.days || [];
        if (!orderedDays(sourceDays, record.daysCount)) throw new Error(
          `Original PDF has ${record.daysCount} touring days, but only ${sourceDays.length} reliable day routes were readable. Review the source PDF; no empty day was inserted.`);
        const enriched = enrichPdfItineraryFromTourMaster(
          sourceDays, db.destination_cities || [], db.destination_tours || []);
        const mergedDays = enriched.days.map((day) => {
          const existing = record.days.find((item) => item.day === day.day);
          const matchesRoute = existing?.route?.replace(/\s+/g, " ").trim() ===
            day.route.replace(/\s+/g, " ").trim();
          return matchesRoute && existing ? {
            ...day,
            description: existing.description || day.description,
            meals: existing.meals || day.meals,
            hotelNotes: existing.hotelNotes || day.hotelNotes,
            activities: existing.activities || day.activities,
          } : day;
        });
        reviewedRecord = {
          ...record,
          days: mergedDays,
          startCity: mergedDays[0]?.cities[0] || record.startCity,
          endCity: mergedDays.at(-1)?.cities.at(-1) || record.endCity,
          route: mergedDays.map((day) => day.route).join(" | "),
        };
        setRecord(reviewedRecord);
        toast.info(`${mergedDays.length} PDF touring days restored from the original Land Services table. Verifying CRM Programme link…`);
      }
      const confirmed = linkVerifiedPdfProgramme(reviewedRecord, cloud, quotes, brochures, db.cities)
        || await createReviewedPdfProgramme(reviewedRecord, cloud);
      const saved: ItineraryRecord = {
        ...confirmed.record, code: confirmed.record.code.trim() || confirmed.programme.code,
        updatedBy: actor,
      };
      await saveItinerary(saved, { replaceRoutingSnapshot: true });
      setRecord(saved);
      setHasSelection(true);
      setRecords((items) => [saved, ...items.filter((item) => item.id !== saved.id)]);
      setProgrammes((items) => items.some((item) => item.id === confirmed.programme.id)
        ? items : [...items, confirmed.programme].sort((a, b) => a.code.localeCompare(b.code)));
      setProgrammeSearch(confirmed.programme.code + " ┬╖ " + confirmed.programme.name);
      toast.success(confirmed.message, { duration: 9000 });
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not confirm PDF Programme in CRM Cloud.");
    } finally { setPdfLoading(false); }
  };
  /** The source PDF is independently retained and price-approved by the server. */
  const submitPdfBrochurePricing = async () => {
    if (pdfPricingSubmitting) return;
    if (!record.importIdentity?.startsWith("crm-pdf-review:")) return;
    if (!pdfPricingReviewed) return toast.error("Review the PDF rate table and confirm your pricing review first.");
    if (!record.programmeId || record.cloudSyncStatus !== "Cloud Synced")
      return toast.error("Save & link the matching CRM Cloud Programme before submitting its pricing.");
    setPdfPricingSubmitting(true);
    try {
      const original = pdfSourceFile || await loadOriginalReviewPdf(record.importIdentity, user?.id);
      if (!original) throw new Error("Attach the original CRM PDF using the button below; it will NOT re-import or reset this itinerary.");
      assertOriginalPdfFile(original);
      const bytes = await original.arrayBuffer();
      const fresh = await parseBrochureCostingPdf(bytes.slice(0), original.name);
      assertOriginalReviewMatchesItinerary(fresh.data, record);
      const digest = await crypto.subtle.digest("SHA-256", bytes);
      const hash = [...new Uint8Array(digest)].map(v => v.toString(16).padStart(2, "0")).join("");
      const brochure = createPdfBrochureReviewCandidate(record, hash, actor);
      const server = await persistReviewedPdfBrochureVersion(brochure, original);
      await saveServerConfirmedPdfBrochureVersion(brochure);
      const next: ItineraryRecord = {
        ...record,
        code: record.code.trim() || record.programmeCode,
        costingQuoteId: brochure.source_quote_id,
        sourcePdfSha256: server.sourceSha256,
        brochureId: brochure.brochure_id,
        brochureVersionId: brochure.id,
        costingVersion: brochure.version,
        pricingValidity: { from: brochure.validity_from, till: brochure.validity_till },
        pricingCoverage: {
          readiness: brochurePricingCoverage(brochure).readiness,
          warnings: [...(brochure.coverage_warnings || [])],
        },
        portalSnapshot: undefined, portalPublication: undefined,
        updatedAt: new Date().toISOString(), updatedBy: actor,
      };
      await saveItinerary(next);
      setRecord(next);
      setHasSelection(true);
      setRecords(items => [next, ...items.filter(item => item.id !== next.id)]);
      // Private server evidence is now retained, so remove local PDF bytes.
      setPdfSourceFile(null);
      void removeOriginalReviewPdf(record.importIdentity, user?.id).catch((error) => {
        console.warn("Could not purge local PDF evidence cache after server confirmation", error);
      });
      toast.success("Original PDF and " + brochure.scenarios.length + " exact package rates saved as Brochure Costing — Ready for Review. Independent approval still required.", { duration: 9000 });
    } catch(error) {
      toast.error(error instanceof Error ? error.message : "PDF Brochure pricing review was not confirmed by the server.");
    } finally { setPdfPricingSubmitting(false); }
  };

  const uploadCompletedCosting = async (file?: File) => {
    if (!file) return;
    if (record.status === "Published") {
      toast.error("Published itineraries cannot be replaced. Start a new itinerary first.");
      return;
    }
    try {
      const imported = parseCompletedCostingUpload(await file.arrayBuffer(), file.name, completedCostings);
      const quote = imported.quote;
      if (record.routingSnapshot && record.routingSnapshot.programmeId !== quote.brochure_source?.programme_id &&
          record.routingSnapshot.programmeId !== quote.draft_snapshot?.program_id) {
        toast.error("The current itinerary belongs to another saved routing. Start a new itinerary before importing this costing.");
        return;
      }
      if ((record.costingQuoteId && record.costingQuoteId !== quote.id) ||
          (!record.costingQuoteId && Boolean(record.days.length || record.overview || record.banner))) {
        if (!window.confirm("Upload completed costing and auto-fill this itinerary? Existing manually authored overview and banner will be preserved. Day descriptions and sourced inclusions/exclusions may change.")) return;
      }
      const programme = matchingCompletedCostingProgramme(quote, programmes, db.cities);
      const brochureVersion = matchingCompletedCostingBrochureVersion(quote, programme, brochures);
      const populated = itineraryFromCompletedCosting(record, quote, db.cities, programme, brochureVersion);
      const masterEnrichment = enrichPdfItineraryFromTourMaster(populated.days, db.destination_cities || [], db.destination_tours || []);
      // Uploaded JSON can populate the local editor, but it cannot masquerade
      // as a server-authorised, immutable pricing snapshot for publication.
      setUploadedCosting(quote);
      setRecord({ ...populated, days: masterEnrichment.days });
      setProgrammeSearch(programme ? `${programme.code} · ${programme.name}` : "");
      setCostingSearch("");
      setTab("plan");
      toast.success("Completed costing uploaded and itinerary auto-filled from " + imported.source + ". Review the day plan, then add Overview and Banner.", { duration: 8500 });
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not upload this completed costing.");
    }
  };

  const handleWorkbook = async (file?: File) => {
    if (!file) return;
    try {
      setImportPreview(parseItineraryWorkbook(await file.arrayBuffer(), file.name));
      setImportTarget(null);
      setImportAction(null);
      setReplaceImportFields([]);
      setCopyCode("");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not read this workbook.");
    }
  };
  const confirmImport = async () => {
    if (!importPreview) return;
    const sourceCode = importPreview.data.code || "";
    const identity = importPreview.data.importIdentity || "";
    const duplicate = findImportDuplicate(records, identity, sourceCode);
    if (duplicate && !importAction) {
      setImportTarget(duplicate);
      return;
    }
    const target = importAction === "update" ? importTarget || undefined : undefined;
    if (target?.status === "Published" && !window.confirm(
      "Edit this existing LIVE itinerary? The saved package ID and URL remain unchanged. Pricing approval remains separate; Portal changes occur only after an approved Update Live Package."
    )) return;
    const requestedCode = target ? target.code : (copyCode.trim() || sourceCode);
    if (importAction === "copy") {
      if (!copyCode.trim()) { toast.error("Enter a new unique package code for the separate copy."); return; }
      const codeTaken = records.some((item) => item.code.trim().toLocaleLowerCase() === copyCode.trim().toLocaleLowerCase());
      if (codeTaken) { toast.error(`Code ${copyCode.trim()} is already in use. Choose a unique code.`); return; }
    }
    const hasUnsavedContent = Boolean(record.title || record.overview || record.route || record.days.length || record.highlights.length || record.inclusions.length || record.exclusions.length || record.facts.length || record.notes.length || record.banner);
    if (!hasSelection && hasUnsavedContent && !window.confirm("Load this workbook into the current unsaved itinerary? Its unsaved edits will be replaced; saved itinerary records are never overwritten.")) return;
    const blank = newItinerary(undefined, actor);
    const base = target || blank;
    const useImported = <K extends ImportContentField>(key: K) => replaceImportFields.includes(key) || !base[key] || (Array.isArray(base[key]) && base[key].length === 0);
    const imported: ItineraryRecord = {
      ...base,
      ...(target ? {} : importPreview.data),
      id: target ? target.id : (!hasSelection ? record.id : blank.id),
      code: requestedCode,
      title: target && base.title ? base.title : (importPreview.data.title || base.title),
      nights: target && base.nights !== null ? base.nights : (importPreview.data.nights ?? base.nights),
      daysCount: target && base.daysCount !== null ? base.daysCount : (importPreview.data.daysCount ?? base.daysCount),
      startCity: target && base.startCity ? base.startCity : (importPreview.data.startCity || base.startCity),
      endCity: target && base.endCity ? base.endCity : (importPreview.data.endCity || base.endCity),
      route: target && base.route ? base.route : (importPreview.data.route || base.route),
      overview: useImported("overview") ? (importPreview.data.overview || "") : base.overview,
      highlights: useImported("highlights") ? (importPreview.data.highlights || []) : base.highlights,
      inclusions: useImported("inclusions") ? (importPreview.data.inclusions || []) : base.inclusions,
      exclusions: useImported("exclusions") ? (importPreview.data.exclusions || []) : base.exclusions,
      facts: useImported("facts") ? (importPreview.data.facts || []) : base.facts,
      notes: useImported("notes") ? (importPreview.data.notes || []) : base.notes,
      days: useImported("days") ? (importPreview.data.days || []) : base.days,
      status: "Draft",
      createdAt: target?.createdAt || blank.createdAt,
      createdBy: target?.createdBy || actor,
      updatedAt: new Date().toISOString(),
      updatedBy: actor,
      importedAt: new Date().toISOString(),
      sourcePricing: importPreview.sourcePricing,
      sourceHotelSupplements: importPreview.sourceHotelSupplements,
    };
    setRecord(imported);
    setHasSelection(Boolean(target));
    setProgrammeSearch("");
    setImportPreview(null);
    setImportTarget(null);
    setImportAction(null);
    setTab("plan");
    const saved = await saveDraft(imported);
    if (!saved) return;
    const reopened = (await listItineraries()).find((item) => item.id === imported.id);
    const importedDescriptions = importPreview.data.days?.filter((day) => day.description).length || 0;
    const persistedDescriptions = reopened?.days.filter((day) => day.description).length || 0;
    if (importedDescriptions && persistedDescriptions < importedDescriptions && useImported("days")) {
      toast.error("The draft was saved, but imported day descriptions could not be verified after reopening.");
      return;
    }
    toast.success(target ? "Existing itinerary draft updated and reopened successfully." : "Itinerary draft imported and reopened successfully.");
  };
  const editDay = (index: number, patch: Partial<ItineraryDay>) => update("days", record.days.map((day, currentIndex) => currentIndex === index ? { ...day, ...patch } : day));
  const updateList = (key: ManualSectionKey, index: number, value: string) => update(key, record[key].map((item, current) => current === index ? value : item));
  const addListItem = (key: ManualSectionKey) => update(key, [...record[key], ""]);
  const removeListItem = (key: ManualSectionKey, index: number) => update(key, record[key].filter((_, current) => current !== index));
  const lastImportLabel = latestImport?.importedAt ? new Date(latestImport.importedAt).toLocaleString() : "No imports yet";
  const selectCompletedCosting = (quoteId: string) => {
    const selected = completedCostings.find((item) => item.id === quoteId);
    if (!selected) { toast.error("This saved costing is no longer available."); return; }
    if (record.status === "Published") {
      toast.error("Published itineraries are protected. Create a new itinerary to link another costing.");
      return;
    }
    if (record.costingQuoteId && record.costingQuoteId !== selected.id &&
      !window.confirm("Link a different completed costing? The sourced itinerary, days and costing reference will update. Your manual overview and banner image will remain unchanged.")) return;
    const programme = matchingCompletedCostingProgramme(selected, programmes, db.cities);
    const brochureVersion = matchingCompletedCostingBrochureVersion(selected, programme, brochures);
    if (record.routingSnapshot && record.routingSnapshot.programmeId !== programme?.id) {
      toast.error("This itinerary is tied to a different saved routing. Start a new itinerary to link this costing.");
      return;
    }
    try {
      const linked = itineraryFromCompletedCosting(record, selected, db.cities, programme, brochureVersion);
      const masterEnrichment = enrichPdfItineraryFromTourMaster(linked.days, db.destination_cities || [], db.destination_tours || []);
      setRecord({ ...linked, days: masterEnrichment.days });
      setProgrammeSearch(programme ? `${programme.code} · ${programme.name}` : "");
      setCostingSearch("");
      setUploadedCosting(selected);
      setTab("plan");
      const needsProgramme = !programme ? " A matching saved routing is unavailable; review the Programme link before portal publication." : "";
      toast.success("Completed costing linked. Itinerary details populated; Overview and Banner remain editable." + needsProgramme, { duration: 9000 });
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not link the selected costing.");
    }
  };

  /** Optional cross-check: reference rates from the original printable review.
   * This never invents a Final version, authorises a price or changes routing.
   */
  const attachProvisionalReferencePdf = async (file?: File) => {
    if (!file) return;
    if (!record.title || !record.days.length || !record.importIdentity?.startsWith("saved-brochure-draft:"))
      return toast.error("First choose and link a CRM Cloud Saved/Final Brochure. Pricing belongs to that source only.");
    setReferencePriceLoading(true);
    try {
      const printed = await readProvisionalReferencePricingPdf(file);
      if (!printed.prices.length) throw new Error(printed.warnings.join(" ") || "No readable provisional package selling rates in this quotation PDF.");
      const normalized = (value:string) => value.toLocaleLowerCase().replace(/[^a-z0-9]/g, "");
      if (normalized(printed.sourceProgramme) !== normalized(record.title) &&
          normalized(printed.sourceProgramme) !== normalized(record.programmeName))
        throw new Error("Programme mismatch: PDF belongs to " + printed.sourceProgramme + ", but selected itinerary is " + record.title + ". Prices were NOT linked.");
      if (printed.nights !== record.nights || printed.days !== record.daysCount)
        throw new Error("Duration mismatch between the PDF and linked itinerary. Prices were NOT linked.");
      setRecord(current => ({...current,
        sourcePricing: printed.prices,
        importWarnings: [...new Set([...(current.importWarnings || []), ...printed.warnings])],
      }));
      toast.success(printed.prices.length + " printed package selling rates copied as unapproved reference data. Save Itinerary to persist; Portal approval remains blocked.", {duration:9000});
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not read matching package selling prices.");
    } finally { setReferencePriceLoading(false); }
  };

  const importSelectedBrochureSource = async (options?: { refresh?: boolean; freshDraft?: CloudDraftRecord }) => {
    if (!selectedBrochureSource) return;
    if (record.status === "Published" || record.portalPublication) return toast.error("This package is already live. Choose New Itinerary before importing a different source.");
    if (record.routingSnapshot && !(options?.refresh && record.importIdentity === `saved-brochure-draft:${selectedBrochureSource.slice(6)}`))
      return toast.error("This itinerary has a saved authoritative routing. Choose New Itinerary rather than replacing its routing.");
    if (!options?.refresh && (record.days.length || record.overview.trim() || record.banner || record.costingQuoteId) &&
        !window.confirm("Replace this itinerary's sourced days and costing link with the selected Brochure? Your manual Overview and Banner will be retained.")) return;
    try {
      if (selectedBrochureSource.startsWith("final:")) {
        const quote = finalBrochureCostings.find(item => item.id === selectedBrochureSource.slice(6));
        if (!quote) throw new Error("Immutable Final Brochure source is unavailable in this browser.");
        selectCompletedCosting(quote.id);
        setPdfImportSummary(null);
        setLinkCheckOpen(true);
        return;
      }
      if (!selectedBrochureSource.startsWith("cloud:")) throw new Error("Invalid Brochure selection.");
      const draft = options?.freshDraft || savedBrochureDrafts.find(item => item.id === selectedBrochureSource.slice(6));
      if (!draft) throw new Error("Selected saved Brochure no longer exists in CRM Cloud or browser storage.");
      if (brochureSaveStage(draft) !== "final") throw new Error("Only Final Brochure Costings can be linked. Finalise this costing in Draft Brochures first.");
      const state = draft.wizard_state;
      let pricing: VerifiedFinalPricing | undefined;
      let diagnostic = "";
      if (brochureSaveStage(draft) === "final") {
        const embedded = resolveCloudFinalPricing(state);
        if (embedded.ok) pricing = embedded.source;
        else diagnostic = embedded.reason;
        // Legacy Final rows may still have the ORIGINAL verified local quote in
        // IndexedDB. Recover only an exact, content-identical version, never a
        // matching name or newly recalculated figure.
        if (!pricing) {
          const savedQuotes = await listBrochureQuoteSnapshots();
          const candidate = savedQuotes.find(item =>
            item.draft_snapshot?.query_type === "Brochure" && item.brochure_source?.programme_id === state.program_id &&
            brochures.some(version => version.source_quote_id === item.id &&
              verifyFinalBrochureSource(state, { quote: item, brochure: version }).ok));
          const version = candidate && brochures.find(item => item.source_quote_id === candidate.id);
          if (candidate && version) {
            const verified = verifyFinalBrochureSource(state, { quote: candidate, brochure: version });
            if (verified.ok) { pricing = verified.source; diagnostic = ""; }
          }
        }
      }

      // The cloud's programme reference is not itself a verified routing. Use
      // exact ID and fingerprint, and refresh the saved CRM Cloud catalog.
      let catalog = programmes;
      try {
        const remote = await listCloudRoutingProgrammes();
        catalog = [...new Map([...programmes, ...remote].map(item => [item.id, item])).values()];
        setProgrammes(catalog);
      } catch (error) {
        console.warn("CRM Cloud routing catalog could not be refreshed", error);
      }
      const candidateProgramme = catalog.find(item => item.id === state.program_id);
      const candidateFingerprint = candidateProgramme && programmeRoutingFingerprint(candidateProgramme);
      const draftFingerprint = draftRoutingFingerprint(state, db.cities);
      const exactProgramme = candidateProgramme && candidateFingerprint && draftFingerprint === candidateFingerprint
        ? candidateProgramme : undefined;
      if (!exactProgramme && state.program_id)
        diagnostic += (diagnostic ? " " : "") + "Original Programme is missing from the verified CRM Cloud routing registry, or its day-wise routing has changed.";

      let populated: ItineraryRecord;
      if (pricing) {
        // Import the SAME saved quote and version IDs; no pricing recalculation,
        // new version, or silent re-finalisation is permitted.
        const previous = await getSavedQuoteSnapshot(pricing.quote.id);
        if (previous && previous.content_hash !== pricing.quote.content_hash)
          throw new Error("A local quote has the same ID but different immutable pricing. Nothing was imported.");
        if (!previous) await saveBrochureQuote(pricing.quote);
        await importExactFinalBrochureVersion(pricing.brochure, pricing.quote);
        const verifiedProgramme = matchingCompletedCostingProgramme(pricing.quote, catalog, db.cities);
        populated = itineraryFromCompletedCosting(record, pricing.quote, db.cities, verifiedProgramme, pricing.brochure);
        if (!verifiedProgramme) {
          // Do not falsely turn price data into a publishable canonical route.
          populated = { ...populated, programmeId: "", routingFingerprint: undefined };
          diagnostic += (diagnostic ? " " : "") + "Final prices imported, but the canonical Programme routing still needs exact verification.";
        }
        setUploadedCosting(pricing.quote);
      } else {
        populated = itineraryFromSavedBrochureDraft(record, state, draft.id, db.cities);
        if (exactProgramme) {
          populated = {
            ...populated,
            programmeId: exactProgramme.id,
            programmeName: exactProgramme.name,
            programmeCode: exactProgramme.code,
            routingFingerprint: candidateFingerprint,
          };
        }
        setUploadedCosting(null);
      }
      const enriched = enrichPdfItineraryFromTourMaster(populated.days, db.destination_cities || [], db.destination_tours || []);
      const oldSourceIsSame = record.importIdentity === `saved-brochure-draft:${draft.id}`;
      // Auto-populate the SAME current selling matrix already visible in the
      // saved Brochure Costing. Never require a second PDF upload.
      // If the old source lacks an immutable Final, this is reference-only;
      // Portal publication is still blocked by the unchanged approval checks.
      let currentCostingPrices = [] as NonNullable<ItineraryRecord["sourcePricing"]>;
      if (!pricing) {
        try {
          const reviewPrices = previewSavedBrochureCostingPrices(state, db);
          if (reviewPrices.sourceProgrammeId && reviewPrices.sourceProgrammeId !== state.program_id)
            throw new Error("Saved costing Programme ID changed during pricing preview.");
          if (reviewPrices.sourceRoutingDays !== populated.days.length)
            throw new Error("Saved costing day count differs from linked itinerary.");
          currentCostingPrices = reviewPrices.prices;
          diagnostic += (diagnostic ? " " : "") + reviewPrices.warnings.join(" ");
        } catch (error) {
          diagnostic += (diagnostic ? " " : "") + "Could not display saved costing pricing: " + (error instanceof Error ? error.message : "unknown error");
        }
      }
      setRecord({ ...populated,
        importIdentity: `saved-brochure-draft:${draft.id}`,
        importedAt: new Date().toISOString(),
        sourcePricing: pricing ? undefined : currentCostingPrices.length ? currentCostingPrices : (oldSourceIsSame ? record.sourcePricing : undefined),
        days: enriched.days,
      });
      setHasSelection(false);
      setProgrammeSearch(populated.programmeId ? `${populated.programmeCode} · ${populated.programmeName}` : "");
      setCostingSearch("");
      setPdfImportSummary(null);
      setTab("plan");
      setCloudLinkDiagnostic(diagnostic || (pricing ? "Exact Final selling prices and Brochure version linked; verified Final pricing is required." : "Brochure content loaded; this is not an approved Final Pricing snapshot."));
      setShowBrochureLink(false);
      setLinkCheckOpen(true);
      toast[pricing && populated.programmeId ? "success" : "warning"](pricing && populated.programmeId
        ? "Original Programme, itinerary and exact saved Final selling prices linked."
        : "Itinerary content loaded. " + (diagnostic || "Final pricing has not been verified."), { duration: 10000 });
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not link saved Brochure. No prices were invented.");
      setLinkCheckOpen(true);
    }
  };

  /** Re-read the same Cloud source ID after corrections; no name-based matching.
   * Manual Overview, Banner, highlights and notes remain on this itinerary.
   */
  const refreshLinkedCosting = async () => {
    if (!selectedBrochureSource) return toast.error("Choose a saved Brochure first.");
    if (refreshingLink) return;
    setRefreshingLink(true);
    try {
      if (selectedBrochureSource.startsWith("cloud:")) {
        const fresh = await fetchSharedBrochureDrafts();
        setCloudCostingDrafts(fresh);
        setCloudDraftError("");
        const exact = fresh.find(item => item.id === selectedBrochureSource.slice(6));
        if (!exact) throw new Error("Original Brochure record was not found in CRM Cloud. No alternate package was linked.");
        await importSelectedBrochureSource({ refresh: true, freshDraft: exact });
      } else {
        await importSelectedBrochureSource({ refresh: true });
      }
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not refresh the original saved Brochure.");
      setLinkCheckOpen(true);
    } finally { setRefreshingLink(false); }
  };
  const refreshServerApproval = async () => {
    if (!record.portalSnapshot?.id) return toast.error("Submit Final Brochure pricing for independent approval first.");
    try {
      const verified = await getPortalBrochureSnapshot(record.portalSnapshot.id);
      const updated: ItineraryRecord = {
        ...record, portalSnapshot: {
          id: verified.id, status: verified.status, version: verified.version,
          submittedAt: verified.submittedAt || record.portalSnapshot.submittedAt,
          approvedAt: verified.approvedAt,
        },
      };
      await saveItinerary(updated);
      setRecord(updated);
      setRecords(items => [updated, ...items.filter(item => item.id !== updated.id)]);
      if (verified.status === "Approved") toast.success("Server confirms pricing approval. Review and Push to Portal.");
      else toast.message(`Pricing approval: ${verified.status}.`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not check approval status.");
    }
  };
  /** Save Builder content and return to the SAME original costing for corrections.
   * Returning to this page restores the saved itinerary ID and refreshes Cloud.
   */
  const editOriginalBrochureCosting = async () => {
    if (!selectedBrochureSource.startsWith("cloud:")) {
      toast.error("Original Cloud Brochure record is unavailable for editing. Select its saved source first.");
      return;
    }
    const id = selectedBrochureSource.slice(6);
    if (!savedBrochureDrafts.some(item => item.id === id)) {
      toast.error("Original costing was not found. Refresh the Brochure list.");
      return;
    }
    if (!await saveDraft()) return;
    sessionStorage.setItem(returnFromCostingKey, JSON.stringify({ source: selectedBrochureSource, itineraryId: record.id }));
    setLinkCheckOpen(false);
    void navigate({ to: "/brochures/new", search: { id } as never });
  };
  // When returning from original Costing, Cloud is fetched again and the
  // exact source is automatically re-linked. Updated prices are never assumed.
  useEffect(() => {
    if (!relinkAfterReturn || cloudRefreshing || !selectedBrochureSource.startsWith("cloud:")) return;
    if (!selectedCloudFinal || record.importIdentity !== `saved-brochure-draft:${selectedCloudFinal.id}`) return;
    setRelinkAfterReturn(false);
    void refreshLinkedCosting();
  }, [relinkAfterReturn, cloudRefreshing, selectedCloudFinal?.id, selectedCloudFinal?.revision, record.importIdentity]);

  /** Direct finishing path for a selected CRM Cloud Brochure.
   * The Preview row values are only a reference until this writes an immutable
   * server-confirmed quote/version and submits that version for separate approval.
   * There is no rate re-entry, hidden date default, approval override, or duplicate publication.
   */
  const lockSavedCloudPricingAndRequestApproval = async () => {
    if (finalLinkSaving) return;
    if (!selectedCloudFinal || !selectedBrochureSource.startsWith("cloud:")) {
      toast.error("Choose the exact CRM Cloud brochure first."); return;
    }
    if (record.portalPublication) {
      toast.error("Published package cannot be replaced. Open the existing live package to edit."); return;
    }
    const state = selectedCloudFinal.wizard_state;
    if (state.query_type !== "Brochure" || !state.program_id || !state.routing?.length) {
      toast.error("Saved Brochure has no authoritative Programme or routing."); return;
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(sellingValidFrom) ||
        !/^\d{4}-\d{2}-\d{2}$/.test(sellingValidTill) ||
        sellingValidFrom > sellingValidTill) {
      toast.error("Enter valid Brochure Selling Validity Start and End dates. Trip dates are not a replacement."); return;
    }
    if (!sellingPricesConfirmed) {
      toast.error("Review the displayed 1–15 pax pricing and confirm the original costing before locking any prices."); return;
    }
    if (record.importIdentity !== `saved-brochure-draft:${selectedCloudFinal.id}` ||
        record.programmeId !== state.program_id) {
      toast.error("First click Link & Auto-fill on THIS CRM Cloud Brochure; it must have the exact verified Programme ID."); return;
    }
    // Do not allow a new preview to replace an existing, already-final source.
    if (resolveCloudFinalPricing(state).ok) {
      toast.error("An immutable Final price version already exists. Re-select this source to link the original version."); return;
    }
    const linkedProgramme = programmes.find(item => item.id === state.program_id);
    if (!linkedProgramme || draftRoutingFingerprint(state, db.cities) !== programmeRoutingFingerprint(linkedProgramme)) {
      toast.error("The original saved Programme routing does not match CRM Cloud. No Final pricing was written."); return;
    }
    const confirmedState = { ...state, brochure_validity_from: sellingValidFrom, brochure_validity_till: sellingValidTill };
    const review = validateQuoteForFinalization(confirmedState, db);
    if (!review.canFinalize) {
      toast.error(`Final Costing has ${review.blockers.length} blocker(s): ${review.blockers.slice(0, 5).map(item => item.message).join(" | ")}`, { duration: 13000 });
      return;
    }
    const originalPreview = previewSavedBrochureCostingPrices(confirmedState, db).prices;
    if (!originalPreview.length) {
      toast.error("No positive package selling-price rows remain. Complete original costing first."); return;
    }
    const priceIdentity = (items: typeof originalPreview) => items
      .map(price => [price.option, price.pax, price.vehicle, price.transportVariationId || "", price.occupancy, price.sellingPrice].join("|"))
      .sort().join("\n");
    const savedSourcePreview = (record.sourcePricing || []).filter((row): row is typeof originalPreview[number] =>
      Boolean(row && typeof row === "object" && "sellingPrice" in row && typeof row.sellingPrice === "number" && "option" in row && "pax" in row));
    if (savedSourcePreview.length && priceIdentity(savedSourcePreview) !== priceIdentity(originalPreview)) {
      toast.error("Selected selling-validity dates changed the prices compared with the original saved-costing preview. No rates were overwritten. Review the new dates and rates in Original Costing before creating a new Final.", {duration:13000}); return;
    }
    if (!window.confirm(`Lock the CURRENT saved Brochure Costing rates for ${state.program_name} (${state.pax_min}–${state.pax_max} pax) with Selling Validity ${sellingValidFrom} to ${sellingValidTill}? This creates a verified immutable price version for direct Portal publication. It does not silently reuse old prices.`)) return;
    setFinalLinkSaving(true);
    try {
      const finalQuote = buildCostingVersionSnapshot(confirmedState, db, actor, {
        employeeId: authLifecycle.employee?.id || "crm-employee",
        authUserId: authLifecycle.employee?.auth_user_id,
        name: actor,
        role: authLifecycle.employee?.role || "Brochure author",
      }, []);
      const eligibility = savedBrochureCostingEligibility(finalQuote);
      if (!eligibility.eligible) throw new Error(`Cannot lock this costing: ${eligibility.reasons.join("; ")}`);
      // Same current rate-sheet parser used by Final Quotation Review. The
      // user-confirmed source preview and immutable quote must match exactly.
      const frozenRows = sourcePricesFromSavedRateRows(finalQuote.rate_sheet_rows || []);
      const canonical = (items: typeof originalPreview) => items
        .map(price => [price.option, price.pax, price.vehicle, price.transportVariationId || "", price.occupancy, price.sellingPrice].join("|"))
        .sort().join("\n");
      if (canonical(originalPreview) !== canonical(frozenRows))
        throw new Error("Costing prices changed between review and Final snapshot. No price was approved or published. Reload the original costing and review again.");
      const savedQuote = await saveBrochureQuote(finalQuote);
      const immutableVersion = await createBrochureFromQuote(savedQuote, actor, confirmedState.program_name, db.cities);
      if (!immutableVersion.scenarios.length || immutableVersion.validation_errors.length)
        throw new Error("Saved Brochure version has missing/invalid selling prices; cannot submit it.");
      // IMPORTANT: This protected endpoint must acknowledge the SAME version
      // and source hash before the Cloud Final badge can carry priced evidence.
      await persistAuthoritativeBrochureVersion(immutableVersion, savedQuote);
      const exactProgramme = matchingCompletedCostingProgramme(savedQuote, programmes, db.cities);
      if (!exactProgramme) throw new Error("Server saved Final pricing but the original Programme routing could not be re-verified. The prices were not linked to a different Programme.");
      const populated = itineraryFromCompletedCosting(record, savedQuote, db.cities, exactProgramme, immutableVersion);
      const descriptions = enrichPdfItineraryFromTourMaster(populated.days, db.destination_cities || [], db.destination_tours || []);
      const finalRecord = { ...populated, days: descriptions.days, sourcePricing: undefined };
      // Persist linkage BEFORE starting an approval request; reloading the
      // browser must not discard the source IDs or approved snapshot identity.
      await saveItinerary(finalRecord);
      setRecord(finalRecord);
      setRecords(items => [finalRecord, ...items.filter(item => item.id !== finalRecord.id)]);
      setHasSelection(true);
      setUploadedCosting(savedQuote);
      setProgrammeSearch(`${exactProgramme.code} · ${exactProgramme.name}`);
      let cloudStatus = "";
      try {
        const cloudPayload = {
          ...selectedCloudFinal,
          wizard_state: withVerifiedFinalPricing(confirmedState, savedQuote, immutableVersion),
          updated_at: new Date().toISOString(),
        };
        const revision = await saveSharedBrochureDraftNow(cloudPayload, selectedCloudFinal.revision);
        setCloudCostingDrafts(items => items.map(item => item.id === selectedCloudFinal.id
          ? { ...cloudPayload, revision } : item));
      } catch (error) {
        cloudStatus = " CRM Cloud source could not sync the new Final evidence: " + (error instanceof Error ? error.message : "unknown error") + ". The priced version remains saved on the protected server.";
      }
      setCloudLinkDiagnostic(
        `Verified Final Brochure V${immutableVersion.version} saved; direct Portal Push is available after content checks.${cloudStatus}`
      );
      toast.success(
        `Exact source price matrix saved as immutable V${immutableVersion.version}. Use Push to Portal.${cloudStatus}`,
        { duration: 9000 },
      );
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not finalize original Brochure pricing. No Portal publication occurred.", {duration:13000});
    } finally {
      setFinalLinkSaving(false);
    }
  };

  const selectProgramme = (
    programme: (typeof programmes)[number],
    preferredChoice?: CostedProgrammeChoice,
    baseRecord: ItineraryRecord = record,
  ) => {
    if (baseRecord.routingSnapshot && programme.id !== baseRecord.routingSnapshot.programmeId) {
      toast.error("This Builder record is linked to a saved routing. Create a separate itinerary to use a different Programme.");
      return;
    }
    const routingFingerprint = preferredChoice?.routeFingerprint || programmeRoutingFingerprint(programme);
    const registryEntry = programmeRegistry.find((entry) => entry.programme.id === programme.id);
    const candidateVersion = preferredChoice?.brochureVersion;
    const candidateQuote = preferredChoice?.quote || (candidateVersion
      ? quotes.find((quote) => quote.id === candidateVersion.source_quote_id)
      : registryEntry?.costingQuote);
    const versionMatches = Boolean(candidateVersion && candidateVersion.programme_id === programme.id &&
      (!candidateVersion.route_fingerprint || candidateVersion.route_fingerprint === routingFingerprint));
    const quoteMatches = Boolean(candidateQuote && quoteMatchesProgrammeRouting(candidateQuote, programme, db.cities));
    const linkedVersion = versionMatches && (candidateVersion?.route_fingerprint || quoteMatches) ? candidateVersion : undefined;
    const linkedQuote = linkedVersion && quoteMatches ? candidateQuote : undefined;
    const routingChanged = Boolean(baseRecord.programmeId && baseRecord.routingFingerprint && baseRecord.routingFingerprint !== routingFingerprint);
    const hasPublicEdits = Boolean(baseRecord.overview || baseRecord.banner || baseRecord.highlights.length || baseRecord.inclusions.length || baseRecord.exclusions.length || baseRecord.facts.length || baseRecord.notes.length || baseRecord.days.some((day) => day.description || day.sightseeing || day.activities || day.hotelNotes));
    if ((routingChanged || (baseRecord.programmeId && hasPublicEdits && baseRecord.programmeId !== programme.id)) && !window.confirm("This Programme/routing has a different saved snapshot. Existing manual/Excel content will be preserved; only Programme-derived routing fields are refreshed. Continue?")) return;

    const hydrated = hydrateItineraryFromProgramme(baseRecord, programme);
    const preserveTitle = Boolean(baseRecord.title && baseRecord.fieldSources?.title !== "Programme");
    const preserveCode = Boolean(baseRecord.code && baseRecord.fieldSources?.code !== "Programme");
    const preserveRoute = Boolean(baseRecord.route && (baseRecord.fieldSources?.route === "Excel" || baseRecord.fieldSources?.route === "Manual"));
    const preserveNights = baseRecord.fieldSources?.nights === "Excel" || baseRecord.fieldSources?.nights === "Manual";
    const preserveDaysCount = baseRecord.fieldSources?.daysCount === "Excel" || baseRecord.fieldSources?.daysCount === "Manual";
    const preserveStartCity = baseRecord.fieldSources?.startCity === "Excel" || baseRecord.fieldSources?.startCity === "Manual";
    const preserveEndCity = baseRecord.fieldSources?.endCity === "Excel" || baseRecord.fieldSources?.endCity === "Manual";
    const preserveDayRoutes = baseRecord.fieldSources?.days === "Excel" || baseRecord.fieldSources?.days === "Manual";
    const dayCount = Math.max(hydrated.days.length, preserveDayRoutes ? baseRecord.days.length : 0);
    const mergedDays = Array.from({ length: dayCount }, (_, index) => {
      const masterDay = hydrated.days[index];
      const currentDay = baseRecord.days.find((day) => day.day === index + 1) || (preserveDayRoutes ? baseRecord.days[index] : undefined);
      if (!masterDay) return currentDay || baseRecord.days[index]!;
      if (!currentDay) return masterDay;
      return {
        ...masterDay,
        title: currentDay.title || masterDay.title,
        route: preserveDayRoutes && currentDay.route ? currentDay.route : masterDay.route,
        cities: preserveDayRoutes && currentDay.cities.length ? currentDay.cities : masterDay.cities,
        overnightCity: preserveDayRoutes && currentDay.overnightCity ? currentDay.overnightCity : masterDay.overnightCity,
        meals: currentDay.meals || masterDay.meals,
        description: currentDay.description || masterDay.description,
        sightseeing: currentDay.sightseeing || masterDay.sightseeing,
        activities: currentDay.activities || masterDay.activities,
        hotelNotes: currentDay.hotelNotes || masterDay.hotelNotes,
      };
    });
    setRecord({
      ...hydrated,
      title: preserveTitle ? baseRecord.title : programme.name,
      code: preserveCode ? baseRecord.code : programme.code,
      nights: preserveNights ? baseRecord.nights : hydrated.nights,
      daysCount: preserveDaysCount ? baseRecord.daysCount : hydrated.daysCount,
      startCity: preserveStartCity ? baseRecord.startCity : hydrated.startCity,
      endCity: preserveEndCity ? baseRecord.endCity : hydrated.endCity,
      route: preserveRoute ? baseRecord.route : hydrated.route,
      overview: baseRecord.overview,
      banner: baseRecord.banner,
      days: mergedDays,
      highlights: baseRecord.highlights,
      inclusions: baseRecord.inclusions.length ? baseRecord.inclusions : [...(programme.inclusions || [])],
      exclusions: baseRecord.exclusions.length ? baseRecord.exclusions : [...(programme.exclusions || [])],
      facts: baseRecord.facts,
      notes: baseRecord.notes,
      costingQuoteId: linkedQuote?.id,
      brochureId: linkedVersion?.brochure_id,
      brochureVersionId: linkedVersion?.id,
      costingVersion: linkedQuote?.version ?? linkedVersion?.version,
      routingFingerprint,
      fieldSources: {
        ...hydrated.fieldSources,
        title: preserveTitle ? baseRecord.fieldSources?.title || "Manual" : "Programme",
        code: preserveCode ? baseRecord.fieldSources?.code || "Manual" : "Programme",
        route: preserveRoute ? baseRecord.fieldSources?.route : "Programme",
        overview: baseRecord.overview ? baseRecord.fieldSources?.overview || "Manual" : undefined,
        days: baseRecord.days.length ? baseRecord.fieldSources?.days || "Manual" : "Programme",
        highlights: baseRecord.highlights.length ? baseRecord.fieldSources?.highlights || "Excel" : undefined,
        inclusions: baseRecord.inclusions.length ? baseRecord.fieldSources?.inclusions || "Excel" : programme.inclusions?.length ? "Programme" : undefined,
        exclusions: baseRecord.exclusions.length ? baseRecord.fieldSources?.exclusions || "Excel" : programme.exclusions?.length ? "Programme" : undefined,
        facts: baseRecord.facts.length ? baseRecord.fieldSources?.facts || "Excel" : undefined,
        notes: baseRecord.notes.length ? baseRecord.fieldSources?.notes || "Excel" : undefined,
        startCity: preserveStartCity ? baseRecord.fieldSources?.startCity || "Manual" : "Programme",
        endCity: preserveEndCity ? baseRecord.fieldSources?.endCity || "Manual" : "Programme",
        nights: preserveNights ? baseRecord.fieldSources?.nights || "Manual" : "Programme",
        daysCount: preserveDaysCount ? baseRecord.fieldSources?.daysCount || "Manual" : "Programme",
      },
    });
    setProgrammeSearch(`${programme.code} · ${programme.name}${linkedVersion ? ` · Costing V${linkedVersion.version}` : ""}`);
  };

  useEffect(() => {
    if (loading) return;
    const key = [searchParams.itineraryId, searchParams.programmeId, searchParams.quoteId, searchParams.brochureVersionId].join("|");
    if (!key.replaceAll("|", "") || appliedSearchRef.current === key) return;
    appliedSearchRef.current = key;
    if (searchParams.itineraryId) {
      const saved = records.find((item) => item.id === searchParams.itineraryId);
      if (saved) {
        setRecord(saved);
        setHasSelection(true);
        setTab(searchParams.view || "content");
      }
      return;
    }
    if (searchParams.programmeId) {
      const programme = programmes.find((item) => item.id === searchParams.programmeId);
      if (!programme) {
        toast.error("This canonical Programme is no longer available.");
        return;
      }
      const choice = searchParams.quoteId
        ? programmeChoices.find((item) => item.programme.id === programme.id && item.quote.id === searchParams.quoteId && (!searchParams.brochureVersionId || item.brochureVersion.id === searchParams.brochureVersionId))
        : undefined;
      const blank = newItinerary(undefined, actor);
      setRecord(blank);
      setHasSelection(false);
      selectProgramme(programme, choice, blank);
      setTab("plan");
    }
  }, [loading, searchParams, records, programmeChoices, programmeRegistry, programmes, actor]);

  return (
    <div className="min-h-full bg-slate-100/70 p-3 sm:p-5 lg:p-6">
      <div className="mx-auto max-w-[1700px]">
        <header className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl border bg-white text-slate-800 shadow-sm"><MapIcon className="h-5 w-5" /></div>
            <div>
              <h1 className="text-xl font-bold tracking-tight text-slate-900">Itinerary Builder</h1>
              <p className="text-xs text-slate-500 sm:text-sm">Link or upload a Brochure to fill all available itinerary and costing details automatically.</p>
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            <input ref={pdfCostingInput} type="file" className="hidden" accept=".pdf,application/pdf" onChange={(event) => { void handlePdfCosting(event.currentTarget.files?.[0]); event.currentTarget.value = ""; }} />
            <input ref={pdfEvidenceInput} type="file" className="hidden" accept=".pdf,application/pdf" onChange={(event) => { void attachOriginalPdfForPricing(event.currentTarget.files?.[0]); event.currentTarget.value = ""; }} />
            <input ref={workbookInput} type="file" accept=".xlsx,.xls,.csv" className="hidden" onChange={(event) => { void handleWorkbook(event.currentTarget.files?.[0]); event.currentTarget.value = ""; }} />
            <Button variant="outline" className="h-9 bg-white text-xs" onClick={() => void exportPdf(true)}><FileText className="mr-2 h-4 w-4" />Preview PDF</Button>
            <Button variant="outline" className="h-9 bg-white text-xs" onClick={() => void exportPdf()}><FileDown className="mr-2 h-4 w-4" />Download PDF</Button>
            <Button variant="outline" className="h-9 bg-white text-xs" onClick={() => void exportPdf(false, "customer")}>Customer PDF</Button>
            <Button variant="outline" className="h-9 bg-white text-xs" onClick={() => void exportPdf(false, "itinerary")}>Itinerary Only</Button>
            <Button type="button" variant={showBrochureLink ? "default" : "outline"} aria-expanded={showBrochureLink} aria-controls="emp-link-brochure-panel" className="h-9 text-xs font-bold" onClick={() => setShowBrochureLink((open) => !open)}><Link2 className="mr-2 h-4 w-4" />Link Brochure</Button>
            <Button type="button" variant="outline" className="h-9 border-indigo-300 bg-indigo-50 text-xs font-bold text-indigo-900" disabled={pdfLoading} onClick={() => pdfCostingInput.current?.click()}><Upload className="mr-2 h-4 w-4" />{pdfLoading ? "Reading PDF…" : "Upload Brochure PDF"}</Button>
            <Button variant="outline" className="h-9 bg-white text-xs" onClick={() => workbookInput.current?.click()}><Upload className="mr-2 h-4 w-4" />Import Excel / CSV</Button>
            <Button className="h-9 text-xs" onClick={startNew}><Plus className="mr-2 h-4 w-4" />New Itinerary</Button>
          </div>
        </header>

        {false && <>
        <section className="mb-3 grid grid-cols-2 gap-2 xl:grid-cols-4">
          <SummaryCard icon={<BookOpen className="h-4 w-4" />} label="Total Itineraries" value={String(records.length)} />
          <SummaryCard icon={<Link2 className="h-4 w-4" />} label="Linked Programmes" value={String(new Set(records.map((item) => item.programmeId).filter(Boolean)).size)} />
          <SummaryCard icon={<FileText className="h-4 w-4" />} label="Drafts" value={String(records.filter((item) => item.status !== "Published").length)} />
          <SummaryCard icon={<CloudUpload className="h-4 w-4" />} label="Last Import" value={lastImportLabel} small />
        </section>

        <Card className="mb-3 p-2">
          <div className="grid gap-2 md:grid-cols-[minmax(210px,1.5fr)_repeat(4,minmax(130px,1fr))]">
            <div className="relative"><Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" /><Input className={`${inputClass} pl-9`} placeholder="Search itineraries by title, code or route..." value={search} onChange={(event) => setSearch(event.target.value)} /></div>
            <select className="h-9 rounded-md border border-input bg-white px-3 text-xs" value={programmeFilter} onChange={(event) => setProgrammeFilter(event.target.value)}><option value="all">All Programmes</option>{programmes.map((program) => <option key={program.id} value={program.id}>{program.name} · {program.code}</option>)}</select>
            <select className="h-9 rounded-md border border-input bg-white px-3 text-xs" value={statusFilter} onChange={(event) => setStatusFilter(event.target.value)}><option value="all">All Statuses</option><option value="Routing Saved">Routing Saved</option><option value="Draft">Draft</option><option value="Published">Published</option></select>
            <select className="h-9 rounded-md border border-input bg-white px-3 text-xs" value={durationFilter} onChange={(event) => setDurationFilter(event.target.value)}><option value="all">All Durations</option>{Array.from(new Set(records.map((item) => item.daysCount).filter((value): value is number => value !== null))).sort((a, b) => a - b).map((days) => <option key={days} value={days}>{days} Days</option>)}</select>
            <select className="h-9 rounded-md border border-input bg-white px-3 text-xs" value={sort} onChange={(event) => setSort(event.target.value)}><option value="updated">Sort by: Last Updated</option><option value="title">Sort by: Title</option></select>
          </div>
        </Card>

        <Card className="mb-3 overflow-hidden p-0">
          <div className="overflow-x-auto">
            <table className="w-full min-w-180 text-left text-xs">
              <thead className="bg-slate-100 text-[10px] uppercase text-slate-600">
                <tr>
                  <th className="p-2">Itinerary / Package Name</th>
                  <th className="p-2">Linked Programme</th>
                  <th className="p-2">Content Status</th>
                  <th className="p-2">Last Edited</th>
                  <th className="p-2">Actions</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((item) => {
                  const linkedProgramme = programmes.find((programme) => programme.id === item.programmeId);
                  const itineraryStatus = item.status === "Published"
                    ? "Published"
                    : item.status === "Routing Saved"
                      ? "Routing Saved / Draft"
                    : itineraryValidation(item, programmes).length
                      ? "Draft"
                      : "Ready";
                  return (
                    <tr key={item.id} className={`border-t align-top ${record.id === item.id && hasSelection ? "bg-blue-50/60" : "hover:bg-slate-50"}`}>
                      <td className="min-w-48 p-2 font-semibold">{item.title || item.code || "Untitled itinerary"}<div className="text-[10px] font-normal text-slate-500">{item.code || "No package code"}</div></td>
                      <td className="p-2">{linkedProgramme?.name || item.programmeName || "Not linked"}<div className="text-[10px] text-slate-500">{linkedProgramme?.code || item.programmeCode || "—"}</div></td>
                      <td className="p-2"><Badge variant={itineraryStatus === "Published" || itineraryStatus === "Ready" ? "default" : "secondary"}>{itineraryStatus}</Badge></td>
                      <td className="whitespace-nowrap p-2 text-slate-500">{new Date(item.updatedAt).toLocaleString()}</td>
                      <td className="p-2"><div className="flex flex-wrap gap-1">
                        <Button size="sm" variant="outline" className="h-7 px-2 text-[10px]" onClick={() => focusRecord(item, "content")}>View</Button>
                        <Button size="sm" variant="outline" className="h-7 px-2 text-[10px]" onClick={() => focusRecord(item, "plan")}>Edit</Button>
                        <Button size="sm" variant="outline" className="h-7 px-2 text-[10px]" onClick={() => focusRecord(item, "content", true)}>Preview</Button>
                      </div></td>
                    </tr>
                  );
                })}
                {loading && <tr><td colSpan={5} className="p-6 text-center text-slate-500">Loading saved itinerary content…</td></tr>}
                {!loading && !filtered.length && <tr><td colSpan={5} className="p-8 text-center text-slate-500">No matching saved itinerary content. Create a new itinerary or import a workbook to begin.</td></tr>}
              </tbody>
            </table>
          </div>
          <p className="border-t px-3 py-2 text-[10px] text-slate-500">This Builder list contains saved package content and drafts only. Routing Master records are managed in Itinerary Master.</p>
        </Card>
        </>}

        <section className="mb-4 grid grid-cols-4 rounded-lg border bg-white p-3 text-center text-[11px] shadow-sm">
          {[Boolean(record.programmeId), Boolean(record.brochureVersionId), Boolean(record.overview && record.days.length), false].map((done, index) => <div key={index} className={`relative px-1 ${index ? "border-l" : ""}`}><div className={`mx-auto mb-1 flex h-6 w-6 items-center justify-center rounded-full font-bold ${done ? "bg-emerald-500 text-white" : index === [Boolean(record.programmeId), Boolean(record.brochureVersionId), Boolean(record.overview && record.days.length), false].findIndex(Boolean) ? "bg-blue-600 text-white" : "bg-slate-200 text-slate-600"}`}>{done ? "✓" : index + 1}</div><div className="font-semibold">{["Link Programme", "Link Brochure Costing", "Add / Edit Content", "Push to Portal"][index]}</div></div>)}
        </section>
        <div ref={editorRef} className="grid items-start gap-3 xl:grid-cols-[minmax(0,2.25fr)_minmax(290px,0.9fr)]">
          <Card className="overflow-hidden p-3 sm:p-4">
            <div className="mb-3 flex items-center justify-between gap-2 border-b pb-3">
              <h2 className="flex items-center gap-2 text-sm font-bold text-slate-900"><MapIcon className="h-4 w-4" />{hasSelection && record.title ? `Edit Itinerary: ${record.title}` : "Create New Itinerary"}</h2>
              <Badge variant={record.status === "Published" ? "default" : "secondary"}>{record.status}</Badge>
            </div>

            <div className="grid gap-x-4 gap-y-3 md:grid-cols-6">
              {showBrochureLink && <div id="emp-link-brochure-panel" className="md:col-span-6 rounded-lg border border-sky-300 bg-sky-50/70 p-3" data-brochure-source-picker="v12">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-sm font-bold text-slate-900">Link saved Brochure Costing</h3>
                  <Button type="button" variant="ghost" size="sm" onClick={() => setShowBrochureLink(false)}><X className="mr-1 h-3.5 w-3.5" />Close</Button>
                </div>
                <p className="mt-1 text-xs text-slate-600">Choose a CRM Cloud or saved brochure. Programme and available itinerary/pricing data will load into this Builder.</p>
                <div className="mt-3 flex flex-col gap-2 sm:flex-row">
                  <select aria-label="Choose CRM Cloud Final or Saved Brochure" className="h-10 min-w-0 flex-1 rounded-md border border-sky-300 bg-white px-2 text-xs" value={selectedBrochureSource} onChange={event => { setSelectedBrochureSource(event.target.value); setCloudLinkDiagnostic(""); }}>
                    <option value="">Choose a CRM Cloud Final Costing or Saved Brochure…</option>
                    <optgroup label={`CRM Cloud / Saved Final Costings (${cloudFinalCostings.length})`}>
                      {cloudFinalCostings.map(item => {
                        const match = resolveCloudFinalPricing(item.wizard_state);
                        return <option key={item.id} value={`cloud:${item.id}`}>
                          {item.wizard_state.program_name || item.draft_name} · {match.ok ? "Final selling prices available" : "Final status · pricing sync needed"} · {item.wizard_state.nights}N/{(item.wizard_state.routing || []).filter(day => day.day > 0 && !day.is_day_zero).length}D
                        </option>;
                      })}
                    </optgroup>

                    {/* EMP_FINAL_SOURCES_ONLY_V23: Draft Costings remain in
                        Draft Brochures and are never selectable for Portal linking. */}
                  </select>
                  <Button type="button" disabled={!selectedBrochureSource || cloudRefreshing} onClick={() => void importSelectedBrochureSource()}>{cloudRefreshing ? "Loading…" : "Link & Auto-fill"}</Button>
                </div>
                <p className="mt-2 text-[11px] text-slate-600">{cloudFinalCostings.length} Final Brochure Costings available from CRM Cloud. Drafts are never selectable. Only exact available positive saved rates are publishable.</p>
                {cloudDraftError && <p className="mt-1 text-[11px] text-amber-900" role="alert">CRM Cloud could not refresh: {cloudDraftError}. Browser records remain available.</p>}
                {cloudLinkDiagnostic && <p className={`mt-2 rounded-md p-2 text-[11px] ${record.brochureVersionId && record.programmeId ? "bg-emerald-100 text-emerald-950" : "bg-amber-100 text-amber-950"}`} role="status">{cloudLinkDiagnostic}</p>}
                {selectedCloudFinal && record.importIdentity === `saved-brochure-draft:${selectedCloudFinal.id}` &&
                  !record.brochureVersionId && !resolveCloudFinalPricing(selectedCloudFinal.wizard_state).ok && (
                  <div className="mt-3 rounded-md border border-blue-300 bg-blue-50 p-3 text-xs text-blue-950" data-emp-finalize-in-builder="v10">
                    <p className="font-semibold">Verify saved Final selling prices</p>
                    <p className="mt-1">Original saved Programme, routing, hotels and selling-rate rows are reused. No rates need to be retyped. Enter the missing <strong>selling validity</strong> and confirm the displayed rates. The protected server must save an immutable version; a different authorised reviewer then approves it.</p>
                    <div className="mt-2 grid grid-cols-2 gap-2">
                      <label className="block">Selling Valid From
                        <Input type="date" aria-label="Brochure selling validity from" className="mt-1 h-8 bg-white text-xs" value={sellingValidFrom} onChange={event => {setSellingValidFrom(event.target.value); setSellingPricesConfirmed(false);}} />
                      </label>
                      <label className="block">Selling Valid Till
                        <Input type="date" aria-label="Brochure selling validity till" className="mt-1 h-8 bg-white text-xs" value={sellingValidTill} onChange={event => {setSellingValidTill(event.target.value); setSellingPricesConfirmed(false);}} />
                      </label>
                    </div>
                    <div className="mt-2 rounded bg-white p-2">
                      <strong>Current selected-date pricing: {reviewedWindowPrices.prices?.length ?? 0} available selling rates</strong>
                      {reviewedWindowPrices.error && <p className="mt-1 text-amber-800">{reviewedWindowPrices.error}</p>}
                      <p className="mt-1">The price matrix above updates for the chosen Selling Validity. Confirm only after checking those displayed rates.</p>
                    </div>
                    <label className="mt-3 flex items-start gap-2">
                      <input type="checkbox" className="mt-0.5" checked={sellingPricesConfirmed} onChange={event => setSellingPricesConfirmed(event.target.checked)} />
                      <span>I have reviewed the existing Brochure Costing price matrix for the listed pax, hotel and transport options. Lock these current rates as a new immutable version.</span>
                    </label>
                    <Button type="button" className="mt-3 h-9" disabled={finalLinkSaving || !sellingPricesConfirmed || !sellingValidFrom || !sellingValidTill}
                      onClick={() => void lockSavedCloudPricingAndRequestApproval()}>
                      {finalLinkSaving ? "Locking pricing on server…" : "Save Verified Final Pricing"}
                    </Button>
                    <p className="mt-2 text-[10px]">Verified Final pricing may be pushed directly by an active CRM employee.</p>
                  </div>
                )}
                {record.importIdentity?.startsWith("saved-brochure-draft:") && !record.brochureVersionId && !cloudLinkDiagnostic && <p className="mt-2 rounded-md bg-amber-100 p-2 text-[11px] text-amber-950">Saved content loaded, but no verified Final Pricing is linked. The Final tab badge alone cannot authorize Portal prices.</p>}
              </div>}

              {(selectedBrochureSource || record.sourcePricing?.length || record.brochureVersionId) && <details className="md:col-span-6 rounded-lg border border-slate-200 bg-white p-3" data-emp-costing-prices="v12">
                <summary className="cursor-pointer text-xs font-bold text-slate-900">View linked Brochure pricing {record.sourcePricing?.length ? `(${record.sourcePricing.length} rate rows)` : ""}</summary>
                <p className="mt-1 text-[11px] text-slate-600">Choose a saved Brochure above and click Link &amp; Auto-fill: the existing CRM costing engine reads its saved hotel, transport, pax and occupancy selections and displays its price matrix here automatically. No PDF upload required. Verified Final pricing is required before direct Portal publication.</p>
                <input ref={referencePriceInput} type="file" accept=".pdf,application/pdf" className="hidden" onChange={event => {void attachProvisionalReferencePdf(event.currentTarget.files?.[0]);event.currentTarget.value="";}} />
                <Button type="button" className="mt-2 h-8 text-xs" variant="outline" disabled={referencePriceLoading || !record.importIdentity?.startsWith("saved-brochure-draft:")} onClick={()=>referencePriceInput.current?.click()}>{referencePriceLoading ? "Reading source prices…" : "Compare Original PDF (optional)"}</Button>
                <ProvisionalSourcePricing prices={record.sourcePricing} />
              </details>}

              <Field className="md:col-span-3" label={`Itinerary Title *${record.fieldSources?.title === "Programme" ? " · Programme" : " · Manual"}`}><Input className={inputClass} value={record.title} onChange={(event) => update("title", event.target.value)} placeholder="Enter itinerary title" /></Field>
              <Field className="md:col-span-3" label={`Code *${record.fieldSources?.code === "Programme" ? " · Programme" : " · Manual"}`}><Input className={inputClass} value={record.code} onChange={(event) => update("code", event.target.value)} placeholder="e.g. EXBHP03" /></Field>

              {pdfImportSummary && <div className="md:col-span-6 rounded-lg border border-indigo-200 bg-indigo-50/70 p-3">
                 <h3 className="text-sm font-bold text-slate-900">Uploaded Brochure PDF</h3>
                 {pdfImportSummary && (
                   <div className="mt-3 rounded-md border border-emerald-300 bg-white p-3" role="status">
                     <p className="text-xs font-bold text-emerald-800">PDF Imported: {pdfImportSummary.fileName} · {record.days.length} days · {record.inclusions.length} inclusions · {record.exclusions.length} exclusions · {record.notes.length} optional/note items</p>
                     <p className="mt-1 text-xs text-slate-600">Details are filled below as an unsaved draft. A PDF never imports an approved Brochure price or Portal approval.</p>
                     <p className="mt-1 text-xs text-slate-600">Day descriptions are filled only when the exact city and tour title match an active Destination &amp; Tours Master description. Unavailable descriptions remain blank for review.</p>
                     {pdfImportSummary.warnings.length > 0 && <details className="mt-2 rounded border border-amber-300 bg-amber-50 p-2" open><summary className="cursor-pointer text-xs font-bold text-amber-900">Review Required ({pdfImportSummary.warnings.length})</summary><ul className="mt-2 list-disc space-y-1 pl-4 text-xs text-amber-900">{pdfImportSummary.warnings.map((warning, index) => <li key={index}>{warning}</li>)}</ul></details>}
                      {!record.programmeId && record.importIdentity?.startsWith("crm-pdf-review:") && (
                        <div className="mt-3 rounded border border-sky-200 bg-sky-50 p-2">
                          <p className="text-xs text-sky-900">No exact saved Programme matched. Save this reviewed PDF route as a CRM Cloud Programme. Draft pricing remains unapproved.</p>
                          <Button type="button" className="mt-2" disabled={pdfLoading} onClick={() => void savePdfProgrammeFromReview()}>
                            <CloudUpload className="mr-2 h-4 w-4" />{pdfLoading ? "Saving Programme..." : "Save & Link PDF Programme"}
                          </Button>
                        </div>
                      )}
                      {record.programmeId && <p className="mt-2 text-xs font-semibold text-emerald-800">CRM Cloud Programme linked: {record.programmeCode}. {record.brochureVersionId ? "Finalized Brochure Costing linked." : "Finalize the matching Brochure Costing separately before Portal approval."}</p>}
                   </div>
                 )}
               </div>}
                {record.importIdentity?.startsWith("crm-pdf-review:") && (
                  <section className="md:col-span-6 space-y-3 rounded-lg border border-sky-200 bg-sky-50 p-3">
                    <h3 className="text-sm font-bold text-slate-900">PDF Brochure Costing — Price Review</h3>
                    <p className="text-xs text-slate-700">
                      {pdfPriceRows.length} exact package selling rates extracted from the PDF ·
                      {new Set(pdfPriceRows.map(row => row.priceBasis.split(" · ")[0])).size} vehicles ·
                      {new Set(pdfPriceRows.map(row => row.item.split(" · ").slice(0, 2).join(" · "))).size} hotel options.
                      Source prices are Draft until the protected server confirms the original file and a different reviewer approves the pricing snapshot.
                    </p>
                    <details className="rounded border bg-white p-2">
                      <summary className="cursor-pointer text-xs font-semibold">View PDF selling rates (vehicle, pax, hotel, sharing)</summary>
                      <div className="mt-2 max-h-80 overflow-auto">
                        <table className="w-full border-collapse text-left text-[11px]">
                          <thead className="sticky top-0 bg-slate-100"><tr><th className="p-2">Vehicle / Pax / Validity</th><th className="p-2">Hotel / Occupancy</th><th className="p-2 text-right">Package ₹ / person</th></tr></thead>
                          <tbody>{pdfPriceRows.map((price, index) => (
                            <tr key={index} className="border-t">
                              <td className="p-1.5">{price.priceBasis}</td><td className="p-1.5">{price.item}</td>
                              <td className="p-1.5 text-right font-semibold">₹{price.sellingPrice.toLocaleString("en-IN")}</td>
                            </tr>
                          ))}</tbody>
                        </table>
                      </div>
                    </details>
                    {!record.programmeId && <Button type="button" disabled={pdfLoading} onClick={() => void savePdfProgrammeFromReview()}>
                      {pdfLoading ? "Saving…" : "Save & Link PDF Programme"}
                    </Button>}
                    {record.programmeId && !record.brochureVersionId && (
                      <div className="space-y-2">
                        <p className="text-xs font-semibold">Programme: {record.programmeCode} · {record.programmeName}</p>
                        <label className="flex items-start gap-2 text-xs text-slate-700">
                          <input type="checkbox" className="mt-0.5" checked={pdfPricingReviewed} onChange={event => setPdfPricingReviewed(event.target.checked)} />
                          I have checked the original PDF and its imported package prices. This review is not Portal approval.
                        </label>
                        <Button type="button" disabled={pdfPricingSubmitting || !pdfPricingReviewed || !pdfPriceRows.length || record.cloudSyncStatus !== "Cloud Synced"}
                          onClick={() => void submitPdfBrochurePricing()}>
                          {pdfPricingSubmitting ? "Saving pricing review…" : "Save & Link PDF Brochure Pricing (Ready for Review)"}
                        </Button>
                        {pdfSourceFile
                          ? <p className="text-xs font-medium text-emerald-700">Original PDF attached and locally matched. The protected server will independently verify its checksum.</p>
                          : <div className="space-y-2 rounded-md border border-amber-200 bg-amber-50 p-2">
                              <p className="text-xs text-amber-800">Original PDF is not in this browser session. Attach the SAME PDF to save these 276 prices; your linked Programme, Overview, Banner and itinerary will stay unchanged.</p>
                              <Button type="button" variant="outline" disabled={pdfEvidenceLoading || pdfPricingSubmitting} onClick={() => pdfEvidenceInput.current?.click()}>
                                {pdfEvidenceLoading ? "Verifying original PDF…" : "Attach Original PDF — Keep Existing Itinerary"}
                              </Button>
                            </div>}
                      </div>
                    )}
                    {record.brochureVersionId && <p className="text-xs font-semibold text-emerald-800">Brochure Costing linked: {record.brochureVersionId} · Direct Portal Push is available with verified Final pricing.</p>}
                  </section>
                )}
               <div className="md:col-span-6 text-xs font-semibold text-slate-600">Review imported details below. Pricing and Programme are linked from the original source wherever verified; only missing content needs editing.</div>
              <div className="md:col-span-6 flex flex-wrap items-center justify-between gap-2 rounded-md border bg-slate-50 p-2 text-xs">
                <div>
                  <strong>Brochure source:</strong> {record.importIdentity || record.costingQuoteId ? (record.programmeCode || record.code || "Imported brochure") : "Use Link Brochure or Upload Brochure PDF above"}
                  {record.programmeName && <span className="ml-1 text-slate-600">· {record.programmeName}</span>}
                  <span className="ml-2 text-slate-500">· {record.days.length} day(s)</span>
                  {record.brochureVersionId && <span className="ml-2 font-medium text-emerald-700">· Verified saved pricing version linked</span>}
                </div>
                <Button type="button" variant="ghost" size="sm" className="h-7 text-xs" onClick={() => setShowAdvancedMapping(value => !value)}>{showAdvancedMapping ? "Hide manual mapping" : "Manual source mapping (optional)"}</Button>
              </div>
              {showAdvancedMapping && (
              <Field className="md:col-span-3" label="Linked Programme"><Input className={inputClass} value={programmeSearch || (selectedProgramme ? `${selectedProgramme.code} · ${selectedProgramme.name}` : "")} onChange={(event) => setProgrammeSearch(event.target.value)} placeholder="Search saved routing name, code, city or route" /><select aria-label="Select canonical Programme" className="mt-1 h-8 w-full rounded-md border border-input bg-white px-2 text-xs" value={record.programmeId || ""} onChange={(event) => { const programme = programmes.find((item) => item.id === event.target.value); if (programme) selectProgramme(programme); }}><option value="">{programmeOptions.length ? "Select a saved routing…" : "No saved routings yet"}</option>{programmeOptions.map((programme) => { const entry = programmeRegistry.find((item) => item.programme.id === programme.id); const version = entry?.brochureVersion; return <option key={programme.id} value={programme.id}>{programme.code} · {programme.name} · {programme.duration_label} · {version ? `Costing V${version.version} · ${version.status}` : entry?.status || "No saved costing"}</option>; })}</select><span className="mt-1 block text-[10px] text-slate-500">Only routings explicitly saved to Itinerary Master are selectable. Pricing is optional for an editable itinerary draft.</span>{record.programmeId && !record.brochureVersionId && <span className="mt-1 block rounded bg-amber-50 px-2 py-1 text-[10px] text-amber-900">Programme linked · No matching saved Brochure Costing version. This itinerary draft remains editable and saveable.</span>}</Field>
              )}
              <Field className="md:col-span-3" label={`Duration · Nights ${record.fieldSources?.nights === "Programme" ? "Programme" : "Manual"} / Days ${record.fieldSources?.daysCount === "Programme" ? "Programme" : "Manual"}`}><div className="grid grid-cols-2 gap-2"><Input type="number" min="0" className={inputClass} aria-label="Duration nights" value={record.nights ?? ""} onChange={(event) => update("nights", event.target.value === "" ? null : Number(event.target.value))} placeholder="Nights" /><Input type="number" min="1" className={inputClass} aria-label="Duration days" value={record.daysCount ?? ""} onChange={(event) => update("daysCount", event.target.value === "" ? null : Number(event.target.value))} placeholder="Days" /></div><span className="mt-1 block text-[10px] text-slate-500">{record.programmeId ? "Auto-filled; editable when Programme data needs correction" : "Can be entered manually when not in Programme Master"}</span></Field>

              {showAdvancedMapping && (
              <Field className="md:col-span-3" label="Linked Final Brochure Costing *">
                <select aria-label="Select finalized Brochure Costing" className="h-9 w-full rounded-md border border-input bg-white px-2 text-xs" value={record.brochureVersionId || ""} disabled={!record.programmeId} onChange={(event) => {
                  const version = compatiblePricingVersions.find((item) => item.id === event.target.value);
                  setRecord((current) => version
                    ? { ...current, brochureId: version.brochure_id, brochureVersionId: version.id, costingQuoteId: version.source_quote_id, costingVersion: version.version, pricingValidity: { from: version.validity_from, till: version.validity_till }, pricingCoverage: { readiness: brochurePricingCoverage(version).readiness, warnings: [...version.validation_errors, ...(version.coverage_warnings || [])] } }
                    : { ...current, brochureId: undefined, brochureVersionId: undefined, costingQuoteId: undefined, costingVersion: undefined, pricingValidity: undefined, pricingCoverage: undefined });
                }}>
                  <option value="">{record.programmeId ? compatiblePricingVersions.length ? "Select finalized costing version…" : "No finalized Brochure Costing available" : "First choose a Saved / Final Brochure above"}</option>
                  {compatiblePricingVersions.map((version) => <option key={version.id} value={version.id}>{version.name} · V{version.version} · {version.validity_from} – {version.validity_till} · {brochurePricingCoverage(version).readiness}</option>)}
                </select>
                <span className="mt-1 block text-[10px] text-slate-500">{record.programmeId && !compatiblePricingVersions.length ? "No finalized Brochure Costing available for this Programme. Complete and save its Final Pricing Snapshot first." : "Select the exact immutable pricing version; pricing is never recalculated here."}</span>
              </Field>
              )}
              <Field className="md:col-span-2" label={`Start City *${record.fieldSources?.startCity === "Programme" ? " · Programme" : " · Manual"}`}><Input className={inputClass} value={record.startCity} onChange={(event) => update("startCity", event.target.value)} /></Field>
              <Field className="md:col-span-2" label={`End City *${record.fieldSources?.endCity === "Programme" ? " · Programme" : " · Manual"}`}><Input className={inputClass} value={record.endCity} onChange={(event) => update("endCity", event.target.value)} /></Field>
              <Field className="md:col-span-1" label="Popular"><select className="h-9 w-full rounded-md border border-input bg-white px-2 text-xs" value={record.popular ? "yes" : "no"} onChange={(event) => update("popular", event.target.value === "yes")}><option value="yes">Yes</option><option value="no">No</option></select></Field>
              <Field className="md:col-span-1" label="Group only"><select className="h-9 w-full rounded-md border border-input bg-white px-2 text-xs" value={record.groupOnly ? "yes" : "no"} onChange={(event) => update("groupOnly", event.target.value === "yes")}><option value="yes">Yes</option><option value="no">No</option></select></Field>

              <Field className="md:col-span-6" label={`Route / Circuit *${record.fieldSources?.route === "Programme" ? " · Programme" : " · Manual"}`}><Input className={inputClass} value={record.route} onChange={(event) => update("route", event.target.value)} placeholder="City → Destination → City" /></Field>
              <Field className="md:col-span-6" label={`Overview * · ${record.fieldSources?.overview || "Manual"}`}><Textarea className="min-h-21.5 resize-y bg-white text-sm leading-5" value={record.overview} onChange={(event) => update("overview", event.target.value)} placeholder="Write the package introduction shown on the portal. This remains separate from Programme details." /></Field>

              <div className="md:col-span-6">
                <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2"><label className={labelClass + " mb-0"}>Package Banner Image *</label><span className="text-[10px] text-slate-500">One primary banner · JPG, PNG or WebP · Max 5 MB · Recommended 1920 × 600</span></div>
                <div className="grid gap-3 rounded-lg border bg-slate-50 p-2 sm:grid-cols-[minmax(0,1fr)_170px] sm:p-3">
                  <div className="flex min-h-28 items-center justify-center overflow-hidden rounded-md border bg-white sm:aspect-16/5 sm:max-h-47.5">{bannerUrl ? <img src={bannerUrl} alt="Package banner preview" className="h-full max-h-47.5 w-full object-cover" /> : <div className="text-center text-slate-400"><ImagePlus className="mx-auto mb-2 h-7 w-7" /><p className="text-xs">Upload one landscape package banner</p></div>}</div>
                  <div className="flex flex-row flex-wrap items-center gap-2 sm:flex-col sm:items-stretch sm:justify-center">
                    <input ref={bannerInput} type="file" accept="image/jpeg,image/png,image/webp" className="hidden" onChange={(event) => { void uploadBanner(event.currentTarget.files?.[0]); event.currentTarget.value = ""; }} />
                    <Button type="button" variant="outline" className="h-8 bg-white text-xs" onClick={() => bannerInput.current?.click()}><Upload className="mr-2 h-3.5 w-3.5" />{record.banner ? "Replace" : "Upload Image"}</Button>
                    {record.banner && <Button type="button" variant="ghost" className="h-8 text-xs text-red-700" onClick={() => void clearBanner()}><Trash2 className="mr-2 h-3.5 w-3.5" />Remove</Button>}
                    <span className="text-[10px] leading-4 text-slate-500">Stored as a separate IndexedDB asset; only its reference and metadata are saved with this itinerary.</span>
                  </div>
                </div>
              </div>
            </div>

            <div className="mt-4 flex border-b">
              <button type="button" onClick={() => setTab("plan")} className={`flex items-center gap-2 border-b-2 px-3 py-2 text-xs font-semibold ${tab === "plan" ? "border-primary text-primary" : "border-transparent text-slate-500"}`}><CalendarIcon />Itinerary Plan ({record.daysCount ?? record.days.length} Days)</button>
              <button type="button" onClick={() => setTab("content")} className={`flex items-center gap-2 border-b-2 px-3 py-2 text-xs font-semibold ${tab === "content" ? "border-primary text-primary" : "border-transparent text-slate-500"}`}><FileText className="h-3.5 w-3.5" />Manual Content</button>
            </div>
            {tab === "plan" ? <div className="mt-2 overflow-x-auto rounded-md border">
              <table className="w-full min-w-195 text-left text-[11px]">
                <thead className="bg-slate-100 text-slate-600"><tr><th className="p-2">DAY</th><th className="p-2">TITLE / PLAN</th><th className="p-2">ROUTE / CITY</th><th className="p-2">MEALS</th><th className="p-2 text-right">ACTIONS</th></tr></thead>
                <tbody>{record.days.map((day, index) => <tr key={`${record.id}-day-${day.day}`} className="border-t align-top"><td className="p-2"><span className="whitespace-nowrap rounded-full bg-slate-100 px-2 py-1 font-semibold">Day {day.day}</span></td><td className="max-w-65 p-2"><div className="font-medium text-slate-800">{day.title || "Itinerary details to be completed"}</div>
                  {day.tourSelections?.length ? <div className="mt-1 space-y-1">{day.tourSelections.map((service, serviceIndex) => <p key={serviceIndex} className="text-[10px] text-slate-700"><strong>{service.city || "City to verify"}:</strong> {service.title}{service.description ? " · Master description linked" : " · Description awaiting verified master"}</p>)}</div> : null}
                  {day.description ? <details className="mt-2" open><summary className="cursor-pointer text-[10px] font-semibold text-emerald-800">Day-wise description</summary><p className="mt-1 whitespace-pre-wrap text-[11px] leading-5 text-slate-700">{day.description}</p></details> : <p className="mt-1 text-[10px] font-semibold text-amber-700">Day-wise description pending verified Destination &amp; Tours Master content.</p>}</td><td className="max-w-55 p-2 text-slate-700">{day.route || day.cities.join(" → ") || "—"}{day.overnightCity && <div className="text-[10px] text-slate-500">Overnight: {day.overnightCity}</div>}</td><td className="p-2">{day.meals || "—"}</td><td className="p-2 text-right"><details className="relative inline-block text-left"><summary className="flex h-7 w-7 cursor-pointer list-none items-center justify-center rounded border bg-white hover:bg-slate-50" aria-label={`Edit day ${day.day}`}><Pencil className="h-3.5 w-3.5" /></summary><div className="absolute right-0 z-20 mt-1 grid w-[min(90vw,420px)] gap-2 rounded-lg border bg-white p-3 text-left shadow-xl">
                  <strong className="text-xs">Edit Day {day.day}</strong>
                  <Input className="h-8 text-xs" aria-label="Day title" placeholder="Day title / plan" value={day.title} onChange={(event) => editDay(index, { title: event.target.value })} />
                  <Input className="h-8 text-xs" aria-label="Day route" placeholder="Route / cities" value={day.route} onChange={(event) => editDay(index, { route: event.target.value, cities: event.target.value.split(/\s*(?:→|->|,|;)\s*/).filter(Boolean) })} />
                  <Input className="h-8 text-xs" aria-label="Overnight city" placeholder="Overnight city" value={day.overnightCity} onChange={(event) => editDay(index, { overnightCity: event.target.value })} />
                  <Input className="h-8 text-xs" aria-label="Meals" placeholder="Meals" value={day.meals} onChange={(event) => editDay(index, { meals: event.target.value })} />
                  <Textarea className="min-h-22.5 text-xs" aria-label="Detailed day description" placeholder="Full description (multiline text is retained)" value={day.description} onChange={(event) => editDay(index, { description: event.target.value })} />
                  <Textarea className="min-h-15 text-xs" aria-label="Sightseeing" placeholder="Sightseeing details" value={day.sightseeing} onChange={(event) => editDay(index, { sightseeing: event.target.value })} />
                  <Textarea className="min-h-15 text-xs" aria-label="Activities" placeholder="Activities" value={day.activities} onChange={(event) => editDay(index, { activities: event.target.value })} />
                  <Textarea className="min-h-15 text-xs" aria-label="Hotel and stay notes" placeholder="Hotel / stay notes" value={day.hotelNotes} onChange={(event) => editDay(index, { hotelNotes: event.target.value })} />
                </div></details></td></tr>)}
                  {!record.days.length && <tr><td colSpan={5} className="p-5 text-center text-xs text-slate-500">Select a canonical Programme to load its actual day routing, or link a Programme before adding itinerary content.</td></tr>}
                </tbody>
              </table>
            </div> : <div className="mt-3 grid gap-3 md:grid-cols-2">
              {(Object.keys(sectionTitles) as ManualSectionKey[]).map((key) => <ManualList key={key} section={`${sectionTitles[key]} · ${record.fieldSources?.[key] || "Manual"}`} values={record[key]} onAdd={() => addListItem(key)} onChange={(index, value) => updateList(key, index, value)} onRemove={(index) => removeListItem(key, index)} onMove={(index, direction) => { const next = [...record[key]]; const target = index + direction; if (target < 0 || target >= next.length) return; [next[index], next[target]] = [next[target], next[index]]; update(key, next); }} />)}
              <section className="rounded-lg border bg-white p-3"><h3 className="text-xs font-bold">Hotel Supplements · Brochure Costing / Excel</h3><p className="mt-1 text-[10px] text-slate-500">Read-only source data; no supplement or meal prices are recalculated here.</p><details className="mt-2 rounded border bg-slate-50 p-2 text-[10px]"><summary className="cursor-pointer font-semibold">View linked and workbook supplement records</summary><pre className="mt-2 max-h-56 overflow-auto whitespace-pre-wrap">{JSON.stringify({ savedBrochureCosting: selectedQuote?.addons, selectedHotelOptions: selectedQuote?.draft_snapshot?.hotel_options, excelHotelSupplements: record.sourceHotelSupplements || [] }, null, 2)}</pre></details></section>
              {(record.sourcePricing?.length || record.sourceHotelSupplements?.length) ? <div className="rounded-md border bg-amber-50 p-3 text-xs text-amber-900 md:col-span-2"><strong>Imported source pricing kept separately</strong><p className="mt-1">{record.sourcePricing?.length || 0} Pricing rows (including any Main Info amount) and {record.sourceHotelSupplements?.length || 0} Hotel Supplements rows remain source-only. The legacy workbook dimensions are not silently mapped into Brochure Costing.</p><details className="mt-2 rounded border border-amber-200 p-2"><summary className="cursor-pointer font-semibold">View imported source values</summary><pre className="mt-2 max-h-56 overflow-auto whitespace-pre-wrap">{JSON.stringify({ pricing: record.sourcePricing, hotelSupplements: record.sourceHotelSupplements }, null, 2)}</pre></details></div> : null}
            </div>}

            <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t pt-3">
              <Button variant="outline" className="h-8 text-xs" onClick={() => window.history.back()}>← Back</Button>
              <div className="flex flex-wrap gap-2"><Button variant="outline" className="h-8 text-xs" onClick={() => void exportPdf(true)}>Preview PDF</Button><Button variant="outline" className="h-8 text-xs" onClick={() => void exportPdf()}><FileDown className="mr-1 h-3.5 w-3.5" />Download PDF</Button><Button variant="outline" className="h-8 text-xs" onClick={() => void saveDraft()}><Save className="mr-2 h-3.5 w-3.5" />Save Draft</Button><Button className="h-8 text-xs" onClick={() => void saveDraft()}><Check className="mr-2 h-3.5 w-3.5" />Save Itinerary</Button></div>
            </div>
          </Card>

          <Card className="p-3 sm:p-4">
            <h2 className="mb-3 flex items-center gap-2 border-b pb-3 text-sm font-bold"><CircleHelp className="h-4 w-4" />Itinerary Preview &amp; Status</h2>
            <div className="rounded-lg border bg-slate-50 p-3">
              <div className="flex items-center justify-between gap-2"><div className="flex items-center gap-2 text-xs font-semibold"><Link2 className="h-4 w-4" />Linked Programme</div><Badge className={selectedProgramme ? "bg-emerald-100 text-emerald-800 hover:bg-emerald-100" : "bg-slate-200 text-slate-600"}>{selectedProgramme ? "✓ Connected" : "Not Connected"}</Badge></div>
              <p className="mt-1 pl-6 text-xs text-slate-500">{selectedProgramme ? `${selectedProgramme.name} · ${selectedProgramme.code} · ID ${selectedProgramme.id}` : "Select a canonical Programme to link this itinerary."}</p>
            </div>
            <div className="mt-3 rounded-lg border border-emerald-100 bg-emerald-50 p-3">
              <div className="flex items-center gap-2 text-xs font-semibold text-emerald-900"><CheckCircle2 className="h-4 w-4" />Auto-fill Coverage</div>
              <p className="mt-1 pl-6 text-xs leading-5 text-emerald-800">{autoCoverage}/4 available: Route, Duration, Start/End City, Day Plan</p>
            </div>
            {Boolean(record.importIdentity || selectedBrochureSource || record.days.length) && <div className="mt-3 rounded-lg border bg-white p-3">
              <div className="flex items-center gap-2 text-xs font-semibold text-slate-700"><AlertCircle className="h-4 w-4" />Package finishing details</div>
              <p className="mt-1 pl-6 text-xs leading-5 text-slate-600">{[Boolean(record.overview.trim()), Boolean(record.banner)].filter(Boolean).length}/2 present: Overview and Banner. Extra Highlights and Notes are optional.</p>
            </div>}
            {(Boolean(record.importIdentity || selectedBrochureSource || record.costingQuoteId)) && <section className="mt-3 rounded-lg border bg-white p-3">
              <h3 className="flex items-center gap-2 text-xs font-bold"><FileSpreadsheet className="h-4 w-4" />Linked Brochure Pricing</h3>
              {record.costingQuoteId && linkedPricingVersion ? <>
                <dl className="mt-2 space-y-1 text-[10px]">
                  <InfoLine label="Programme / route" value={`${selectedProgramme?.code || record.programmeCode} · ${record.routingFingerprint || "Routing identity unavailable"}`} />
                  <InfoLine label="Costing snapshot" value={selectedQuote ? `${selectedQuote.display_number || selectedQuote.quote_number} · Costing V${selectedQuote.version}` : `Verified PDF · ${(record.sourcePdfSha256 || "").slice(0, 12)}…`} />
                  <InfoLine label="Brochure version" value={`V${linkedPricingVersion.version} · ${linkedPricingVersion.status}`} />
                  <InfoLine label="Published version" value={publishedPricingVersion ? `V${publishedPricingVersion.version}` : "No published version"} />
                  <InfoLine label="Pax range" value={`${linkedPricingVersion.pax_min}–${linkedPricingVersion.pax_max}`} />
                  <InfoLine label="Coverage" value={linkedPricingCoverage?.readiness || "Unavailable"} />
                  <InfoLine label="Saved scenarios" value={String(linkedPricingVersion.scenarios.length)} />
                  <InfoLine label="Missing / warnings" value={String(linkedPricingVersion.validation_errors.length + (linkedPricingVersion.coverage_warnings?.length || 0))} />
                  <InfoLine label="Hotel options" value={Array.from(new Set(linkedPricingVersion.scenarios.map((scenario) => scenario.hotel_category))).join(", ") || "None"} />
                  <InfoLine label="Transport variations" value={Array.from(new Set(linkedPricingVersion.scenarios.map((scenario) => scenario.transport))).join(", ") || "None"} />
                  <InfoLine label="Occupancies" value={Array.from(new Set(linkedPricingVersion.scenarios.map((scenario) => scenario.occupancy))).join(", ") || "None"} />
                  <InfoLine label="Validity" value={`${linkedPricingVersion.validity_from || "—"} → ${linkedPricingVersion.validity_till || "—"}`} />
                </dl>
                {selectedQuote && <details className="mt-2 rounded border bg-slate-50 p-2 text-[10px]"><summary className="cursor-pointer font-semibold">Read saved commercial snapshot (no recalculation)</summary><pre className="mt-2 max-h-56 overflow-auto whitespace-pre-wrap">{JSON.stringify({ sourceQuoteId: selectedQuote.id, costingVersion: selectedQuote.version, rateSheetRows: selectedQuote.rate_sheet_rows || [], totals: selectedQuote.totals, inclusions: selectedQuote.inclusions, savedScenarios: selectedQuote.scenarios || [], hotelAndServiceSelections: { hotelOptions: selectedQuote.draft_snapshot?.hotel_options, transport: selectedQuote.draft_snapshot?.transport, meals: selectedQuote.draft_snapshot?.meal_selections, landServices: { guides: selectedQuote.draft_snapshot?.guides, entrances: selectedQuote.draft_snapshot?.entrances, activities: selectedQuote.draft_snapshot?.activities, miscellaneous: selectedQuote.draft_snapshot?.misc } } }, null, 2)}</pre></details>}
                <div className="mt-3 border-t pt-2">
                  <p className="text-[10px] font-semibold">Exact published-price preview</p>
                  <div className="mt-2 grid grid-cols-2 gap-1.5">
                    <Input className="h-7 text-[10px]" type="number" min="1" placeholder="Pax" aria-label="Price lookup Pax" value={pricePax} onChange={(event) => setPricePax(event.target.value)} />
                    <select className="h-7 rounded border bg-white px-1 text-[10px]" aria-label="Price lookup hotel option" value={priceHotel} onChange={(event) => setPriceHotel(event.target.value)}><option value="">Hotel option</option>{Array.from(new Set(linkedScenarios.map((scenario) => scenario.hotel_category))).map((hotel) => <option key={hotel} value={hotel}>{hotel}</option>)}</select>
                    <select className="h-7 rounded border bg-white px-1 text-[10px]" aria-label="Price lookup transport variation" value={priceTransport} onChange={(event) => setPriceTransport(event.target.value)}><option value="">Transport</option>{Array.from(new Map(linkedScenarios.map((scenario) => [scenario.transport_variation_id || scenario.transport, scenario])).entries()).map(([key, scenario]) => <option key={key} value={key}>{scenario.transport}</option>)}</select>
                    <select className="h-7 rounded border bg-white px-1 text-[10px]" aria-label="Price lookup occupancy" value={priceOccupancy} onChange={(event) => setPriceOccupancy(event.target.value as RoomSharing | "")}><option value="">Occupancy</option>{Array.from(new Set(linkedScenarios.map((scenario) => scenario.occupancy))).map((occupancy) => <option key={occupancy} value={occupancy}>{occupancy}</option>)}</select>
                    <Input className="col-span-2 h-7 text-[10px]" type="date" aria-label="Price lookup departure date" value={priceDate} onChange={(event) => setPriceDate(event.target.value)} />
                  </div>
                  <p className={`mt-2 rounded p-2 text-[10px] font-semibold ${priceResult.available ? "bg-emerald-50 text-emerald-800" : "bg-slate-100 text-slate-600"}`}>
                    {priceResult.available ? `Exact published match: ₹${priceResult.price_per_person.toLocaleString("en-IN")} per person · ${priceResult.brochure_version_id} · V${priceResult.version}` : "Price not available for this combination."}
                  </p>
                </div>
              </> : <div className="mt-2 text-[10px] text-slate-600">
                {record.sourcePricing?.length ? <>
                  <p className="font-semibold text-amber-800">{record.sourcePricing.filter((row) => row && typeof row === "object" && "sellingPrice" in row && typeof row.sellingPrice === "number").length} Brochure package reference prices available.</p>
                  <p>See the package price matrix in the left editor. These are the saved costing preview rates, not an approved immutable Brochure version; An immutable verified Final Brochure is required for Portal Push.</p>
                </> : <p>{record.costingQuoteId ? "The linked costing snapshot/version is no longer available." : "No selling-price matrix is linked yet. Choose the saved Brochure at the top and click Link & Auto-fill."}</p>}
              </div>}
            </section>}
            {false && <section className="mt-3 rounded-lg border bg-white p-3">
              <h3 className="text-xs font-bold">Portal pricing approval</h3>
              <p className="mt-1 text-[10px] text-slate-500">Brochure finalization and independent Portal approval are separate controls.</p>
              {!portalBrochureEligible && Boolean(record.importIdentity || selectedBrochureSource || record.costingQuoteId) && (
                <p className="mt-2 rounded-md bg-slate-50 p-2 text-[11px] text-slate-700">Source details loaded. Press <strong>Push to Portal</strong> to check any remaining pricing or approval requirements in one popup.</p>
              )}
              {portalBrochureEligible && record.portalSnapshot?.status !== "Approved" && (
                <p className="mt-2 rounded bg-amber-50 p-2 text-[10px] text-amber-950">Final prices are linked. Submit the exact saved version for server approval; an independent authorised reviewer must approve it before Push to Portal.</p>
              )}
              {record.portalSnapshot ? <dl className="mt-2 space-y-1 text-[10px]"><InfoLine label="Server snapshot" value={record.portalSnapshot.id} /><InfoLine label="Brochure version" value={`V${record.portalSnapshot.version}`} /><InfoLine label="Portal approval" value={record.portalSnapshot.status} /><InfoLine label="Submitted" value={record.portalSnapshot.submittedAt || "Server timestamp unavailable"} /></dl> : null}
              <Button variant="outline" className="mt-3 h-8 w-full text-xs" disabled={submittingSnapshot || !portalBrochureEligible || record.portalSnapshot?.status === "Approved"} onClick={() => void submitSnapshot()}>{submittingSnapshot ? "Submitting…" : record.portalSnapshot ? "Refresh / submit exact snapshot" : "Submit Brochure Pricing for Approval"}</Button>
              {approvalQueue.length > 0 && <div className="mt-3 space-y-2 border-t pt-3"><p className="text-[10px] font-semibold">Portal Pricing Approval Queue</p>{approvalQueue.map((item) => <Button key={item.id} variant="outline" className="h-auto w-full justify-start whitespace-normal p-2 text-left text-[10px]" onClick={() => void openQueueSnapshot(item.id)}>{item.programme_id} · V{item.version} · {item.snapshot_hash.slice(0, 12)}</Button>)}</div>}
              {queueSnapshot?.snapshot && <div className="mt-3 space-y-2 border-t pt-3"><p className="text-[10px] font-semibold">Authoritative server snapshot</p><pre className="max-h-40 overflow-auto rounded bg-slate-950 p-2 text-[9px] text-slate-100">{JSON.stringify(queueSnapshot.snapshot, null, 2)}</pre><Input className="h-8 text-xs" placeholder="Verification method *" value={verificationMethod} onChange={(event) => setVerificationMethod(event.target.value)} /><Input className="h-8 text-xs" placeholder="Attestation reference *" value={attestationReference} onChange={(event) => setAttestationReference(event.target.value)} /><Textarea className="min-h-16 text-xs" placeholder="Reviewer remarks" value={reviewerRemarks} onChange={(event) => setReviewerRemarks(event.target.value)} /><Button className="h-8 w-full text-xs" disabled={!verificationMethod.trim() || !attestationReference.trim()} onClick={() => void approveQueueSnapshot()}>Approve authoritative snapshot</Button></div>}
              {authLifecycle.employee?.role === "Super Admin" && record.portalSnapshot?.status === "Pending" && <div className="mt-3 space-y-2 border-t pt-3"><p className="text-[10px] font-semibold">Independent Super Admin review</p><Input className="h-8 text-xs" placeholder="Verification method *" value={verificationMethod} onChange={(event) => setVerificationMethod(event.target.value)} /><Input className="h-8 text-xs" placeholder="Attestation reference *" value={attestationReference} onChange={(event) => setAttestationReference(event.target.value)} /><Textarea className="min-h-16 text-xs" placeholder="Reviewer remarks" value={reviewerRemarks} onChange={(event) => setReviewerRemarks(event.target.value)} /><Button className="h-8 w-full text-xs" disabled={!verificationMethod.trim() || !attestationReference.trim()} onClick={() => void approveSnapshot()}>Approve server snapshot</Button><p className="text-[10px] text-slate-500">The server rejects self-approval and revalidates the immutable price matrix.</p></div>}
              {record.portalPublication && <p className="mt-2 text-[10px] text-emerald-700">Portal package {record.portalPublication.packageId} · revision {record.portalPublication.revision} · {record.portalPublication.url}</p>}
            </section>}
            <div className="mt-3 space-y-2">
              <div className="grid grid-cols-2 gap-2"><Button variant="outline" className="h-9 text-xs" onClick={() => void saveDraft()}>Save Draft</Button><Button className="h-9 text-xs" disabled={publishingPortal || finalLinkSaving || submittingSnapshot} data-emp-direct-portal="v20" title="Publish the exact verified Final Brochure directly as an active CRM employee." onClick={() => void continueSavedBrochureToPortal()}><CloudUpload className="mr-1.5 h-3.5 w-3.5" />{publishingPortal ? "Publishing…" : finalLinkSaving ? "Verifying saved prices…" : submittingSnapshot ? "Submitting approval…" : record.portalPublication?.status === "published" ? "Update Live Package" : "Push to Portal"}</Button></div>
              <p className="text-center text-[10px] text-slate-500">Push uses the exact Final Brochure rates, routing and package content. Missing source data is shown together; no provisional prices are published.</p>
              {validation.length > 0 && <details className="rounded-md border p-2 text-[10px] text-slate-600"><summary className="cursor-pointer">View remaining content checks ({validation.length})</summary><ul className="mt-2 list-disc pl-4">{validation.map((error) => <li key={error}>{error}</li>)}</ul></details>}
              <button type="button" onClick={() => setPortalPreview((value) => !value)} className="w-full text-[10px] text-primary underline">{portalPreview ? "Hide" : "Preview"} publishable package payload</button>
              {portalPreview && <pre className="max-h-64 overflow-auto rounded bg-slate-950 p-2 text-[9px] text-slate-100">{JSON.stringify(buildPayload(record), null, 2)}</pre>}
            </div>
          </Card>
        </div>
      </div>

      {linkCheckOpen && <div className="fixed inset-0 z-60 flex items-center justify-center bg-slate-950/60 p-3" role="presentation">
        <div role="dialog" aria-modal="true" aria-labelledby="brochure-check-title" className="max-h-[88vh] w-full max-w-xl overflow-y-auto rounded-xl bg-white p-5 shadow-2xl">
          <div className="flex items-start justify-between gap-3">
            <div><h2 id="brochure-check-title" className="text-base font-bold text-slate-900">{linkReadiness.issues.length ? `Brochure check — ${linkReadiness.issues.length} item(s) to resolve` : "Brochure verified — ready for Portal"}</h2>
              <p className="mt-1 text-xs text-slate-600">{record.code || "Saved Brochure"} · {record.title || record.programmeName || "Itinerary"}</p>
            </div>
            <Button type="button" size="sm" variant="ghost" aria-label="Close Brochure check" onClick={() => setLinkCheckOpen(false)}><X className="h-4 w-4" /></Button>
          </div>
          {linkReadiness.issues.length > 0 ? <>
            <p className="mt-4 text-sm text-slate-700">{isUploadedPdfReview
              ? "Uploaded PDF and itinerary details are retained. Link the verified Programme, then review source PDF selling validity and rates. This does not automatically approve provisional prices."
              : "Existing data remains saved. Correct the items below, then refresh this exact costing link. Rates are never silently replaced or approved."}</p>
            <ul className="mt-3 space-y-2">
              {linkReadiness.issues.map(issue => <li key={issue.id} className="rounded-lg border p-3 text-xs">
                <span className="font-semibold text-slate-900">{issue.kind === "costing" ? "Costing" : issue.kind === "content" ? "Itinerary" : "Approval"}</span>
                <p className="mt-1 text-slate-700">{issue.message}</p>
              </li>)}
            </ul>
          </> : <p className="mt-4 rounded-md border border-emerald-300 bg-emerald-50 p-3 text-sm text-emerald-950">Verified Final prices, Programme and required itinerary content are complete. An active CRM employee may publish directly.</p>}
          <div className="mt-4 flex flex-wrap justify-end gap-2 border-t pt-3">
            {isUploadedPdfReview && !record.programmeId &&
              <Button type="button" size="sm" disabled={pdfLoading} onClick={() => {setLinkCheckOpen(false); void savePdfProgrammeFromReview();}}>
                {pdfLoading ? "Linking Programme…" : "Save & Link PDF Programme"}
              </Button>}
            <Button type="button" size="sm" variant="outline" onClick={() => { setLinkCheckOpen(false); editorRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }); }}>Edit Itinerary</Button>
            {selectedBrochureSource.startsWith("cloud:") && <Button type="button" size="sm" variant="outline" onClick={() => void editOriginalBrochureCosting()}>Open Original Costing</Button>}
            {selectedBrochureSource && <Button type="button" size="sm" variant="outline" disabled={refreshingLink} onClick={() => void refreshLinkedCosting()}>{refreshingLink ? "Refreshing…" : "Refresh Linked Costing"}</Button>}
            {linkReadiness.issues.length === 0 && <Button type="button" size="sm" disabled={publishingPortal} onClick={() => { setLinkCheckOpen(false); void continueSavedBrochureToPortal(); }}>Push to Portal</Button>}
          </div>
        </div>
      </div>}

      {importPreview && <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-3" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setImportPreview(null); }}><div role="dialog" aria-modal="true" aria-labelledby="import-preview-title" className="max-h-[90vh] w-full max-w-3xl overflow-auto rounded-xl bg-white p-5 shadow-2xl">
        <div className="flex items-start justify-between"><div><h2 id="import-preview-title" className="text-lg font-bold">Workbook Import Preview</h2><p className="text-xs text-slate-500">{importPreview.fileName} · Review mappings before creating a new draft.</p></div><button onClick={() => setImportPreview(null)} aria-label="Close import preview"><X className="h-5 w-5" /></button></div>
        <div className="mt-4 grid gap-3 sm:grid-cols-2"><div className="rounded-lg border p-3 text-xs"><strong>Package information</strong><dl className="mt-2 space-y-1"><InfoLine label="Title" value={importPreview.data.title || "Not mapped"} /><InfoLine label="Code" value={importPreview.data.code || "Not mapped"} /><InfoLine label="Duration" value={`${importPreview.data.nights ?? "—"} Nights / ${importPreview.data.daysCount ?? "—"} Days`} /><InfoLine label="Day rows" value={String(importPreview.data.days?.length || 0)} /></dl></div><div className="rounded-lg border p-3 text-xs"><strong>Mapped content</strong><p className="mt-2">Highlights {importPreview.data.highlights?.length || 0} · Included {importPreview.data.inclusions?.length || 0} · Excluded {importPreview.data.exclusions?.length || 0} · Facts {importPreview.data.facts?.length || 0} · Notes {importPreview.data.notes?.length || 0}</p><p className="mt-2">Pricing {importPreview.sourcePricing.length} rows · Hotel supplements {importPreview.sourceHotelSupplements.length} rows (source-only)</p></div></div>
        <div className="mt-3 grid gap-2 sm:grid-cols-2">{importPreview.sheets.map((sheet) => <div key={sheet.source} className="flex items-center justify-between rounded border px-3 py-2 text-xs"><span><strong>{sheet.source}</strong><span className="ml-2 text-slate-500">{sheet.mapping}</span></span><Badge variant={sheet.status === "mapped" ? "secondary" : "destructive"}>{sheet.status}</Badge></div>)}</div>
        {Boolean(importPreview.data.days?.length) && <div className="mt-3 rounded-lg border p-3"><h3 className="text-xs font-bold">Day-plan preview</h3><div className="mt-2 max-h-40 space-y-2 overflow-auto">{importPreview.data.days?.slice(0, 5).map((day) => <div key={day.day} className="border-l-2 border-primary/40 pl-2 text-xs"><strong>Day {day.day}: {day.title || "Untitled day"}</strong><p className="line-clamp-3 whitespace-pre-wrap text-slate-600">{day.description || "No description mapped"}</p></div>)}</div></div>}
        {importTarget && !importAction && <div className="mt-3 rounded-lg border border-amber-300 bg-amber-50 p-3 text-xs text-amber-950"><strong>Matching itinerary found: {importTarget.title || importTarget.code}</strong><p className="mt-1">{importTarget.status === "Published" ? "Edit the same live package safely: original identity, banner and approved pricing link are kept until you explicitly replace content and republish." : "The existing banner, Programme link, costing link, and non-empty manual content stay intact unless you select a field to replace."}</p><div className="mt-3 flex flex-wrap gap-2"><Button type="button" onClick={() => setImportAction("update")}>{importTarget.status === "Published" ? "Edit Live Package" : "Update Existing Itinerary Draft"}</Button><Button type="button" variant="outline" onClick={() => setImportAction("copy")}>Create a Separate Copy</Button><Button type="button" variant="ghost" onClick={() => { setImportPreview(null); setImportTarget(null); }}>Cancel</Button></div></div>}
        {importAction === "copy" && <div className="mt-3 rounded-lg border p-3 text-xs"><label className={labelClass}>New unique package code *</label><Input className={inputClass} value={copyCode} onChange={(event) => setCopyCode(event.target.value)} placeholder="Enter a unique package code" /><p className="mt-1 text-slate-500">The original itinerary and its canonical Programme identity will not be changed.</p></div>}
        {importAction === "update" && importTarget && <div className="mt-3 rounded-lg border p-3 text-xs"><strong>Field-level merge</strong><p className="mt-1 text-slate-500">Empty fields will be populated. Select only the content you explicitly want to replace; pricing and hotel supplements remain source-only references.</p><div className="mt-2 grid gap-2 sm:grid-cols-2">{importContentFields.map((field) => <label key={field} className="flex items-center gap-2 rounded border px-2 py-1.5"><input type="checkbox" checked={replaceImportFields.includes(field)} onChange={(event) => setReplaceImportFields((current) => event.target.checked ? [...current, field] : current.filter((item) => item !== field))} />Replace {importContentLabels[field]}</label>)}</div></div>}
        {importPreview.warnings.length > 0 && <div className="mt-3 rounded-md border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900"><strong>Review warnings</strong><ul className="mt-1 list-disc pl-5">{importPreview.warnings.map((warning) => <li key={warning}>{warning}</li>)}</ul></div>}
        <div className="mt-4 flex justify-end gap-2"><Button variant="outline" onClick={() => { setImportPreview(null); setImportTarget(null); setImportAction(null); }}>Cancel</Button>{(!importTarget || importAction) && <Button onClick={() => void confirmImport()}><FileSpreadsheet className="mr-2 h-4 w-4" />{importAction === "update" ? "Update Draft" : importAction === "copy" ? "Create Copy as Draft" : "Confirm Import as Draft"}</Button>}</div>
      </div></div>}
    </div>
  );
}

function SummaryCard({ icon, label, value, small = false }: { icon: React.ReactNode; label: string; value: string; small?: boolean }) {
  return <Card className="flex min-w-0 items-center gap-3 p-3"><div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-slate-100 text-slate-700">{icon}</div><div className="min-w-0"><div className="text-[10px] font-medium text-slate-500">{label}</div><div className={`${small ? "truncate text-xs" : "text-lg"} font-bold text-slate-900`}>{value}</div></div></Card>;
}
function Field({ label, className = "", children }: { label: string; className?: string; children: React.ReactNode }) {
  return <div className={className}><label className={labelClass}>{label}</label>{children}</div>;
}
function ManualList({ section, values, onAdd, onChange, onRemove, onMove }: { section: string; values: string[]; onAdd: () => void; onChange: (index: number, value: string) => void; onRemove: (index: number) => void; onMove: (index: number, direction: number) => void }) {
  return <section className="rounded-lg border bg-white p-3"><div className="mb-2 flex items-center justify-between"><h3 className="text-xs font-bold">{section}</h3><Button type="button" variant="outline" className="h-7 px-2 text-[10px]" onClick={onAdd}><Plus className="mr-1 h-3 w-3" />Add item</Button></div><div className="space-y-2">{values.map((value, index) => <div key={`${section}-${index}`} className="flex items-start gap-1"><Textarea className="min-h-13.5 text-xs" aria-label={`${section} item ${index + 1}`} value={value} onChange={(event) => onChange(index, event.target.value)} placeholder={`${section} item`} /><div className="flex flex-col"><Button type="button" variant="ghost" className="h-6 w-7 p-0" aria-label={`Move ${section} item up`} disabled={index === 0} onClick={() => onMove(index, -1)}><ArrowUp className="h-3 w-3" /></Button><Button type="button" variant="ghost" className="h-6 w-7 p-0" aria-label={`Move ${section} item down`} disabled={index === values.length - 1} onClick={() => onMove(index, 1)}><ArrowDown className="h-3 w-3" /></Button><Button type="button" variant="ghost" className="h-6 w-7 p-0 text-red-600" aria-label={`Remove ${section} item ${index + 1}`} onClick={() => onRemove(index)}><Trash2 className="h-3 w-3" /></Button></div></div>)}{!values.length && <p className="text-[10px] text-slate-500">No items added.</p>}</div></section>;
}
function CalendarIcon() { return <FileSpreadsheet className="h-3.5 w-3.5" />; }
function InfoLine({ label, value }: { label: string; value: string }) { return <div className="flex justify-between gap-2"><dt className="text-slate-500">{label}</dt><dd className="text-right font-medium">{value}</dd></div>; }
function buildPayload(record: ItineraryRecord) {
  return toPortalPackagePayload(record);
}
