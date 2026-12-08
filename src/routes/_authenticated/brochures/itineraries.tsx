import { createFileRoute } from "@tanstack/react-router";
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
import { enrichPdfItineraryFromTourMaster } from "@/lib/pdf-tour-master-enrichment";
import { exactSavedBrochuresForPdf, reviewedPdfProgramme } from "@/lib/pdf-routing-review";
import { createPdfBrochureReviewCandidate, preparePdfBrochurePricingReview } from "@/lib/pdf-brochure-pricing-review";
import { listCloudRoutings, syncRoutingToCloud, toCloudProgramme } from "@/lib/crm-routing-registry";
import type { SavedQuote } from "@/lib/quotes-store";
import { brochurePricingCoverage, lookupSavedBrochurePackagePrice, useBrochures, type PackagePriceResult, type RoomSharing, saveServerConfirmedPdfBrochureVersion } from "@/lib/brochures-store";
import { useDrafts } from "@/lib/drafts-store";
import { quotesFromQueries, useSavedQuotes } from "@/lib/quotes-store";
import { useAccessibleQueries } from "@/lib/crm/access";
import { isCompletedItineraryCosting, isPortalBrochureCostingLink, itineraryFromCompletedCosting, matchingCompletedCostingBrochureVersion, matchingCompletedCostingProgramme , isFinalizedBrochureRouting } from "@/lib/itinerary-from-costing";
import { useDB } from "@/lib/mock-store";
import { buildProgrammeRoutingRegistry, costedProgrammeChoices, type CostedProgrammeChoice } from "@/lib/brochure-routing-registry";
import { programmeRoutingFingerprint, quoteMatchesProgrammeRouting } from "@/lib/programme-routing-identity";
import {
  findImportDuplicate,
  hasCompleteSavedRouting,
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
import { getPrograms } from "@/lib/wizard/agents-store";
import { verifyPdfAgainstCloudProgrammes, findUnverifiedPdfProgrammeHints, findBrochureCostingSourceHints } from "@/lib/pdf-existing-programme-match";
import { listExplicitlySavedRoutingProgrammes } from "@/lib/itineraries-store";
import { createItineraryPdf, itineraryPdfFilename, type ItineraryPdfMode } from "@/lib/itinerary-pdf";
import { approvePortalBrochureSnapshot, getPortalBrochureSnapshot, listPortalBrochureApprovalQueue, publishItineraryToPortal, persistReviewedPdfBrochureVersion, submitPortalBrochureSnapshot, type PortalApprovalQueueItem, type PortalSnapshotStatus } from "@/lib/portal-publication";
import { publishedPortalDestination } from "@/lib/portal-destination";
import { portalPublishReadiness } from "@/lib/portal-push-readiness";
import { cloudVerifiedProgrammeForRecord, programmeCatalogueWithVerifiedPdf, type PdfVerifiedProgrammeSelection } from "@/lib/pdf-verified-programme-selector";

export const Route = createFileRoute("/_authenticated/brochures/itineraries")({
  head: () => ({ meta: [{ title: "Itinerary Builder — MP Tourism Hub" }] }),
  validateSearch: (search: Record<string, unknown>): { programmeId?: string; quoteId?: string; brochureVersionId?: string; itineraryId?: string } => ({
    programmeId: typeof search.programmeId === "string" ? search.programmeId : undefined,
    quoteId: typeof search.quoteId === "string" ? search.quoteId : undefined,
    brochureVersionId: typeof search.brochureVersionId === "string" ? search.brochureVersionId : undefined,
    itineraryId: typeof search.itineraryId === "string" ? search.itineraryId : undefined,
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
  const [programmes, setProgrammes] = useState<SavedProgram[]>([]);
  const costingDrafts = useDrafts();
  const localQuotes = useSavedQuotes();
  const crmQueries = useAccessibleQueries();
  const quotes = useMemo(() => {
    const merged = new Map(localQuotes.map((quote) => [quote.id, quote]));
    quotesFromQueries(crmQueries).forEach((quote) => merged.set(quote.id, quote));
    return [...merged.values()].sort((left, right) => right.saved_at.localeCompare(left.saved_at));
  }, [localQuotes, crmQueries]);
  const completedCostings = useMemo(() => quotes.filter(isFinalizedBrochureRouting), [quotes]);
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
  const [uploadedCosting, setUploadedCosting] = useState<SavedQuote | null>(null);
  const [pdfImportSummary, setPdfImportSummary] = useState<PdfCostingDraft | null>(null);
  const [pdfLoading, setPdfLoading] = useState(false);
  const [pdfProgrammeCode, setPdfProgrammeCode] = useState("");
  const [pdfProgrammeVerification, setPdfProgrammeVerification] = useState<{
    status: "matched" | "ambiguous" | "not-found" | "local-hint" | "brochure-source-hint" | "cloud-unavailable";
    explanation: string;
    programmeCode?: string;
    programmeName?: string;
    localProgrammeId?: string;
    candidateCodes?: string[];
  } | null>(null);
  const [pdfCloudVerifiedProgramme, setPdfCloudVerifiedProgramme] = useState<PdfVerifiedProgrammeSelection | null>(null);
  const [savingPdfRouting, setSavingPdfRouting] = useState(false);
  const [pdfSourceFile, setPdfSourceFile] = useState<File | null>(null);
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
  const [showPortalReadiness, setShowPortalReadiness] = useState(false);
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
  const editorRef = useRef<HTMLDivElement>(null);
  const appliedSearchRef = useRef("");
  // Reset temporary Programme Code when moving between PDF imports/itineraries.
  // Do not depend on the user's customized new-itinerary/open-record handlers.
  useEffect(() => {
    setPdfProgrammeCode("");
  }, [record.id, record.importIdentity]);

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
        if (items[0]) {
          setRecord(items[0]);
          setHasSelection(true);
        }
      })
      .catch((error: unknown) => toast.error(error instanceof Error ? error.message : "Could not load itinerary records."))
      .finally(() => mounted && setLoading(false));
    return () => { mounted = false; };
  }, []);

  useEffect(() => {
    if (!record.portalSnapshot?.id) return;
    let active = true;
    void getPortalBrochureSnapshot(record.portalSnapshot.id).then(async (server) => {
      if (!active) return;
      const refreshed = { ...record, portalSnapshot: { id: server.id, status: server.status, version: server.version, submittedAt: server.submittedAt, approvedAt: server.approvedAt } };
      await saveItinerary(refreshed); setRecord(refreshed); setRecords((items) => items.map((item) => item.id === refreshed.id ? refreshed : item));
    }).catch(() => undefined);
    return () => { active = false; };
  }, [record.id, record.portalSnapshot?.id]);

  useEffect(() => {
    let active = true;
    void listPortalBrochureApprovalQueue().then((items) => active && setApprovalQueue(items)).catch(() => active && setApprovalQueue([]));
    return () => { active = false; };
  }, [authLifecycle.employee?.auth_user_id]);

  // Only explicitly saved local Itinerary Master routings or Cloud Registry
  // routings are eligible. The broad analytics Programme cache is excluded.
  useEffect(() => {
    let active = true;
    const refresh = async () => {
      try {
        const local = await listExplicitlySavedRoutingProgrammes();
        const cloud = await listCloudRoutings().catch((error: unknown) => {
          console.warn("[Itinerary Builder] Cloud routing registry unavailable; only local saved routings displayed.", error);
          return [];
        });
        const merged = new Map(local.map((programme) => [programme.id, programme]));
        for (const row of cloud) {
          const programme = toCloudProgramme(row);
          for (const [id, item] of merged)
            if (item.code.trim().toUpperCase() === programme.code.trim().toUpperCase() && id !== programme.id) merged.delete(id);
          merged.set(programme.id, programme);
        }
        if (active) setProgrammes([...merged.values()].sort((left, right) => left.code.localeCompare(right.code)));
      } catch (error) {
        if (active) toast.error(error instanceof Error ? error.message : "Could not load saved Itinerary Master routings.");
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
  const cloudVerifiedSelection = cloudVerifiedProgrammeForRecord(record, pdfCloudVerifiedProgramme);
  const effectiveProgrammes = useMemo(
    () => programmeCatalogueWithVerifiedPdf(programmes, cloudVerifiedSelection),
    [programmes, cloudVerifiedSelection],
  );
  const selectedProgramme = effectiveProgrammes.find((programme) => programme.id === record.programmeId);
  const programmeRegistry = useMemo(
    () => buildProgrammeRoutingRegistry(effectiveProgrammes, quotes, brochures, costingDrafts, db.cities),
    [effectiveProgrammes, quotes, brochures, costingDrafts, db.cities],
  );
  const selectedRegistryEntry = programmeRegistry.find((entry) => entry.programme.id === record.programmeId);
  const programmeChoices = useMemo(
    () => costedProgrammeChoices(effectiveProgrammes, quotes, brochures, db.cities),
    [effectiveProgrammes, quotes, brochures, db.cities],
  );
  const programmeOptions = useMemo(
    () => searchProgrammes(effectiveProgrammes, programmeSearch),
    [effectiveProgrammes, programmeSearch],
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
  const pdfSavedBrochureMatches = useMemo(() => exactSavedBrochuresForPdf(record, selectedProgramme, quotes, brochures, db.cities), [record, selectedProgramme, quotes, brochures, db.cities]);
  const pdfPriceReview = useMemo(() => {
    try { return record.sourcePricing?.length && record.programmeId ? preparePdfBrochurePricingReview(record) : undefined; }
    catch { return undefined; }
  }, [record]);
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
  const validation = itineraryValidation(record, effectiveProgrammes);
  const publishReadiness = portalPublishReadiness({
    hasProgramme: Boolean(record.programmeId && selectedProgramme),
    itineraryValidation: validation,
    hasPricingVersion: Boolean(linkedPricingVersion),
    pricingStatus: linkedPricingVersion?.status,
    pricingValidationErrors: linkedPricingVersion?.validation_errors || [],
    pricingEligible: portalBrochureEligible,
    snapshotStatus: record.portalSnapshot?.status,
  });
  const linkedPricingCoverage = linkedPricingVersion ? brochurePricingCoverage(linkedPricingVersion) : undefined;
  const publishedPricingVersion = [...exactPublishedPricingVersions].sort((a, b) => b.version - a.version)[0];
  const autoCoverage = [
    Boolean(record.route),
    record.nights !== null && record.daysCount !== null,
    Boolean(record.startCity && record.endCity),
    record.days.length > 0,
  ].filter(Boolean).length;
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
    setRecord(newItinerary(undefined, actor));
    setHasSelection(false);
    setProgrammeSearch("");
    setCostingSearch("");
    setUploadedCosting(null);
    setPdfImportSummary(null);
    setPdfProgrammeVerification(null);
    setPdfCloudVerifiedProgramme(null);
    setPdfSourceFile(null);
    setPdfPricingReviewed(false);
    setPdfProgrammeCode("");
    setTab("plan");
    setPortalPreview(false);
  };
  const openRecord = (item: ItineraryRecord) => {
    setRecord(item);
    setHasSelection(true);
    setProgrammeSearch("");
    setCostingSearch("");
    setUploadedCosting(null);
    setPdfImportSummary(null);
    setPdfProgrammeVerification(null);
    setPdfCloudVerifiedProgramme(null);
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
  const navigateToPublishRequirement = (key: "programme" | "itinerary" | "pricing" | "approval") => {
    // Directly guide operators to the relevant edit step, not an inert button.
    if (key === "itinerary" && !record.banner && record.code.trim() &&
        record.overview.trim() && record.title.trim()) {
      bannerInput.current?.click();
      return;
    }
    const controls = {
      programme: () => document.querySelector<HTMLInputElement>('input[placeholder="e.g. EMPIND05"]') ||
        document.querySelector<HTMLSelectElement>('select[aria-label="Select canonical Programme"]'),
      itinerary: () => !record.code.trim()
        ? document.querySelector<HTMLInputElement>('input[placeholder="e.g. EXBHP03"]')
        : !record.overview.trim()
          ? document.querySelector<HTMLTextAreaElement>('textarea[placeholder^="Write the package introduction"]')
          : document.getElementById("portal-package-banner-panel"),
      pricing: () => Array.from(document.querySelectorAll<HTMLButtonElement>("button"))
        .find((button) => button.textContent?.includes("Save PDF Brochure Pricing for Independent Approval")),
      approval: () => Array.from(document.querySelectorAll<HTMLButtonElement>("button"))
        .find((button) => button.textContent?.includes("Submit Brochure Pricing for Approval")),
    };
    requestAnimationFrame(() => {
      const element = controls[key]() || editorRef.current;
      element?.scrollIntoView({ behavior: "smooth", block: "center" });
      if (element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement ||
          element instanceof HTMLSelectElement) element.focus({ preventScroll: true });
    });
  };
  const clickPushToPortal = () => {
    if (publishReadiness.canPublish) {
      void pushToPortal();
      return;
    }
    setShowPortalReadiness(true);
    toast.error(`Portal Push needs ${publishReadiness.blockedCount} pending step(s). See the checklist below.`);
  };
  const pushToPortal = async () => {
    if (!portalBrochureEligible) { toast.error("Only itineraries linked to a finalized Brochure Costing can be published to the Portal. B2B/B2C costings are internal only."); return; }
    if (validation.length) { toast.error("Resolve the publication validation issues first."); return; }
    if (!linkedPricingVersion || !["Published", "Ready for Review"].includes(linkedPricingVersion.status)) { toast.error("Link an exact saved Brochure pricing version before publishing."); return; }
    if (linkedPricingVersion.validation_errors.length) { toast.error("Resolve invalid Brochure pricing entries before publishing. Missing hotel/category prices may remain unavailable."); return; }
    if (record.portalSnapshot?.status !== "Approved") { toast.error(record.portalSnapshot ? `Portal approval is ${record.portalSnapshot.status}. A separately approved snapshot is required.` : "Submit this saved Brochure pricing snapshot for independent approval first."); return; }
    setPublishingPortal(true);
    try {
      const receipt = await publishItineraryToPortal(record, linkedPricingVersion, record.portalSnapshot.id);
      const published = { ...record, status: "Published" as const, portalPublication: { packageId: receipt.packageId, revision: receipt.version, url: receipt.url, status: receipt.status, publishedAt: new Date().toISOString() }, updatedAt: new Date().toISOString(), updatedBy: actor };
      await saveItinerary(published);
      setRecord(published); setRecords((current) => current.map((item) => item.id === published.id ? published : item));
      toast.success(`Published to Portal (v${receipt.version}): ${receipt.url}`);
      // Navigate only after the protected backend confirms a published package
      // and the local itinerary publication receipt is saved. Never follow an
      // arbitrary URL from the response or redirect an unapproved draft.
      const portalUrl = publishedPortalDestination(
        receipt,
        import.meta.env.VITE_PUBLIC_PORTAL_ORIGIN,
        window.location.origin,
      );
      if (portalUrl) {
        window.location.assign(portalUrl);
      } else {
        toast.info("Package published. Configure VITE_PUBLIC_PORTAL_ORIGIN to open the published package automatically.");
      }
    } catch (error) { toast.error(error instanceof Error ? error.message : "Portal publication failed; nothing was reported as published."); }
    finally { setPublishingPortal(false); }
  };
  const submitSnapshot = async () => {
    if (!portalBrochureEligible) return toast.error("Only a completed Brochure Costing can be submitted for Portal pricing approval.");
    if (!linkedPricingVersion || !["Published", "Ready for Review"].includes(linkedPricingVersion.status)) return toast.error("Select an exact saved Brochure version first.");
    if (linkedPricingVersion.validation_errors.length) return toast.error("Resolve invalid pricing entries first. Missing hotel-category prices can remain Price Not Available.");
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
  /**
   * Brochure PDF does not necessarily print the Programme code. Resolve the
   * source against an active saved CRM Cloud routing before filling identity.
   * A local Brochure Programme is a hint only, never a trusted Cloud link.
   */
  const autoVerifyPdfProgramme = async (imported: ItineraryRecord): Promise<ItineraryRecord> => {
    setPdfCloudVerifiedProgramme(null);
    let cloudIssue = "";
    try {
      const cloud = await listCloudRoutings();
      const result = verifyPdfAgainstCloudProgrammes(imported, cloud, quotes);
      if (result.status === "matched") {
        const row = result.routing;
        setPdfCloudVerifiedProgramme({
          itineraryId: imported.id,
          programme: result.programme,
          routingFingerprint: row.routing_fingerprint,
        });
        setProgrammes((items) => {
          const next = [...items.filter((item) =>
            item.id !== row.programme_id &&
            item.code.trim().toUpperCase() !== row.programme_code.trim().toUpperCase()), result.programme];
          return next.sort((a, b) => a.code.localeCompare(b.code));
        });
        setPdfProgrammeVerification({
          status: "matched", explanation: result.explanation,
          programmeCode: row.programme_code, programmeName: row.programme_name,
        });
        return {
          ...imported,
          code: row.programme_code,
          programmeId: row.programme_id,
          programmeCode: row.programme_code,
          programmeName: row.programme_name,
          routingFingerprint: row.routing_fingerprint,
          cloudSyncStatus: "Cloud Synced",
          cloudSyncedAt: row.updated_at,
          cloudActive: true,
          // Do not forge a local "manually saved Programme" action or
          // assume imported PDF monetary data is an approved costing.
          routingSnapshot: undefined,
          fieldSources: { ...imported.fieldSources, code: "Programme" },
        };
      }
      if (result.status === "ambiguous") {
        setPdfProgrammeVerification({
          status: "ambiguous", explanation: result.explanation,
          candidateCodes: result.candidates.map((item) => item.code),
        });
        return imported;
      }
      cloudIssue = result.explanation;
    } catch (error) {
      cloudIssue = "CRM Cloud lookup failed: " +
        (error instanceof Error ? error.message : "Unknown registry error") + ".";
    }
    // Recover the actual Programme Code/Name from the saved Brochure master,
    // or the matching Brochure Costing quotation/draft. This is information
    // retrieval, NOT an authoritative Programme link or price approval.
    const localHints = findUnverifiedPdfProgrammeHints(imported, getPrograms(), quotes);
    const brochureHints = findBrochureCostingSourceHints(imported, quotes, costingDrafts, db.cities);
    const codes = [...new Set([
      ...localHints.map((item) => item.code.toUpperCase()),
      ...brochureHints.map((item) => item.code.toUpperCase()),
    ])];
    if (codes.length === 1) {
      const code = codes[0];
      const local = localHints.find((item) => item.code.toUpperCase() === code);
      const brochure = brochureHints.find((item) => item.code.toUpperCase() === code);
      const name = local?.name || brochure?.name || imported.title;
      setPdfProgrammeVerification({
        status: local ? "local-hint" : "brochure-source-hint",
        explanation: (local
          ? "Verified against the existing local Programme Master and day-wise saved route. "
          : "Recovered from an exact matching " + (brochure?.origin || "Brochure Costing") + ". ") +
          "Code/name are filled from CRM source; the Programme is NOT Cloud verified yet. " +
          (local
            ? "Use Verify & Sync Existing Brochure Programme (authorised Super Admin only). "
            : "Save/sync the original Programme in Itinerary Master before publishing. ") +
          cloudIssue,
        programmeCode: code, programmeName: name,
        localProgrammeId: local?.id,
      });
      return {
        ...imported, code, programmeName: name, programmeCode: code,
        // No canonical programmeId or fingerprint without Cloud readback.
        programmeId: "", routingFingerprint: undefined, cloudSyncStatus: undefined,
        fieldSources: { ...imported.fieldSources, code: "Manual" },
      };
    }
    setPdfProgrammeVerification({
      status: codes.length > 1 ? "ambiguous" : cloudIssue.startsWith("CRM Cloud lookup failed:")
        ? "cloud-unavailable" : "not-found",
      explanation: codes.length > 1
        ? "Different saved Brochure Programme codes match the PDF routing. Review the original source; no code was selected automatically."
        : cloudIssue,
      candidateCodes: codes.length > 1 ? codes : undefined,
    });
    return imported;
  };
  const retryPdfProgrammeVerification = async () => {
    if (pdfLoading || !record.importIdentity?.startsWith("crm-pdf-review:")) return;
    setPdfLoading(true);
    try {
      const next = await autoVerifyPdfProgramme(record);
      if (next.programmeId) {
        setRecord(next);
        setProgrammeSearch("");
        toast.success("Saved CRM Programme linked automatically: " + next.programmeCode + " · " + next.programmeName + ". PDF prices still need independent approval.");
      }
    } finally {
      setPdfLoading(false);
    }
  };

  /**
   * Explicitly sync an ALREADY SAVED local Brochure Programme, retaining its
   * ID/code/routing. Never infer an approved rate from the source PDF.
   * Server permits this registry mutation only for an authorised Super Admin.
   */
  const syncSavedLocalBrochureProgramme = async () => {
    if (pdfLoading || pdfProgrammeVerification?.status !== "local-hint" ||
        !pdfProgrammeVerification.localProgrammeId) return;
    const saved = getPrograms().find((item) =>
      item.id === pdfProgrammeVerification.localProgrammeId &&
      item.status === "Active" &&
      item.code === pdfProgrammeVerification.programmeCode);
    if (!saved || !findUnverifiedPdfProgrammeHints(record, [saved], quotes)
        .some((item) => item.id === saved.id))
      return toast.error("The saved local Brochure Programme was changed. Recheck matching before syncing.");
    const fingerprint = programmeRoutingFingerprint(saved);
    if (!fingerprint) return toast.error("Original Brochure Programme routing is incomplete.");
    if (!window.confirm("Verify and sync the EXISTING saved Brochure Programme " +
        saved.code + " · " + saved.name + " to CRM Cloud? Its code and ID will be reused. " +
        "This does not approve or publish any PDF selling prices.")) return;
    setPdfLoading(true);
    try {
      const existing = await listCloudRoutings(true, true);
      if (existing.some((item) =>
        item.programme_id === saved.id ||
        item.programme_code.toUpperCase() === saved.code.toUpperCase())) {
        const verified = verifyPdfAgainstCloudProgrammes(record, existing, quotes);
        if (verified.status !== "matched")
          throw new Error("The Programme already has a Cloud identity with different routing/ownership. Reconcile the existing Programme instead of overwriting it.");
        const linked = await autoVerifyPdfProgramme(record);
        setRecord(linked);
        setProgrammeSearch("");
        toast.success("Existing CRM Cloud Programme verified and linked. No duplicate was created.");
        return;
      }
      const existingItinerary = records.find((item) =>
        item.id !== record.id &&
        (item.programmeId === saved.id ||
         (item.code?.trim().toUpperCase() === saved.code.toUpperCase() && item.routingSnapshot)));
      if (existingItinerary) {
        // This Programme already has a local Itinerary Master owner. Sync the
        // ORIGINAL saved routing instead of duplicating it on this PDF draft.
        if (!hasCompleteSavedRouting(existingItinerary) ||
            existingItinerary.programmeId !== saved.id ||
            existingItinerary.routingFingerprint !== fingerprint ||
            existingItinerary.programmeCode !== saved.code)
          throw new Error("A local Itinerary Master record uses this Programme identity but its stored route differs. Reconcile the original; no overwrite was made.");
        const cloudRow = await syncRoutingToCloud(existingItinerary);
        if (!cloudRow.active || cloudRow.deleted_at ||
            cloudRow.programme_id !== saved.id ||
            cloudRow.programme_code !== saved.code.toUpperCase() ||
            cloudRow.routing_fingerprint !== fingerprint)
          throw new Error("CRM Cloud did not confirm the original saved Programme identity.");
        const stored = {
          ...existingItinerary,
          cloudSyncStatus: "Cloud Synced" as const,
          cloudSyncedAt: cloudRow.updated_at,
          cloudActive: true,
        };
        await saveItinerary(stored, { replaceRoutingSnapshot: true });
        setRecords((items) => items.map((item) => item.id === stored.id ? stored : item));
        const verifiedDraft = await autoVerifyPdfProgramme(record);
        if (!verifiedDraft.programmeId)
          throw new Error("Original routing synced but this PDF requires manual Programme name/route verification.");
        setRecord(verifiedDraft);
        setProgrammeSearch("");
        toast.success("Original saved Itinerary Master Programme linked after verified Cloud sync. No duplicate Programme was created.");
        return;
      }
      const now = new Date().toISOString();
      const next: ItineraryRecord = {
        ...record,
        code: saved.code,
        programmeId: saved.id,
        programmeCode: saved.code,
        programmeName: saved.name,
        routingFingerprint: fingerprint,
        routingSnapshot: {
          programmeId: saved.id,
          programmeCode: saved.code,
          programmeName: saved.name,
          startCity: saved.departure_city || record.startCity,
          endCity: saved.ending_city || record.endCity,
          nights: saved.nights,
          daysCount: saved.days,
          routingSummary: saved.routing_summary || record.route,
          routingFingerprint: fingerprint,
          routing: saved.routing,
          sourceQuotationId: "",
          sourceType: "manual",
          savedAt: now,
        },
        status: "Routing Saved",
        cloudSyncStatus: "Local Saved",
        updatedAt: now, updatedBy: actor,
        fieldSources: { ...record.fieldSources, code: "Programme" },
      };
      const cloudRow = await syncRoutingToCloud(next);
      if (!cloudRow.active || cloudRow.deleted_at ||
          cloudRow.programme_id !== saved.id ||
          cloudRow.programme_code !== saved.code.toUpperCase() ||
          cloudRow.routing_fingerprint !== fingerprint)
        throw new Error("CRM Cloud did not confirm the exact existing Programme identity.");
      const confirmed: ItineraryRecord = {
        ...next, cloudSyncStatus: "Cloud Synced",
        cloudSyncedAt: cloudRow.updated_at, cloudActive: true,
      };
      await saveItinerary(confirmed, { replaceRoutingSnapshot: true });
      setRecord(confirmed);
      setRecords((items) => [confirmed, ...items.filter((item) => item.id !== confirmed.id)]);
      setProgrammes((items) => [...items.filter((item) => item.id !== saved.id), toCloudProgramme(cloudRow)]);
      setHasSelection(true);
      setProgrammeSearch("");
      setPdfProgrammeVerification({
        status: "matched",programmeCode: cloudRow.programme_code,
        programmeName: cloudRow.programme_name,
        explanation: "Existing saved Brochure Programme was explicitly verified and synced to CRM Cloud. Selling prices remain reference-only until independent approval.",
      });
      toast.success("Original saved Brochure Programme " + saved.code + " synced and linked. No new Programme was invented.");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not verify/sync the saved Brochure Programme. Nothing was claimed as published.");
    } finally {
      setPdfLoading(false);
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
      const creatingNew = hasSelection || record.status === "Published" || Boolean(record.routingSnapshot);
      const hasUnsavedWork = !creatingNew && Boolean(
        record.title || record.code || record.route || record.days.length ||
        record.overview || record.banner || record.inclusions.length || record.exclusions.length
      );
      if (hasUnsavedWork && !window.confirm("Replace the unsaved PDF-sourced details? Your manually entered Overview and Banner remain.")) return;
      if (creatingNew && !window.confirm("Import this PDF as a NEW itinerary draft? Your existing saved itinerary, Programme and Brochure Costing links remain unchanged.")) return;
      // PDF is untrusted content: never grant a canonical Programme link or Portal pricing approval.
      const base = creatingNew ? newItinerary(undefined, actor) : record;
      let populated: ItineraryRecord = {
        ...base, ...source, id: base.id,
        title: source.title || base.title,
        code: creatingNew ? "" : base.code,
        overview: creatingNew ? "" : base.overview,
        banner: creatingNew ? undefined : base.banner,
        programmeId: "", programmeCode: "", programmeName: source.title || "",
        costingQuoteId: undefined, costingVersion: undefined,
        brochureId: undefined, brochureVersionId: undefined,
        routingFingerprint: undefined, pricingValidity: undefined, pricingCoverage: undefined,
        routingSnapshot: undefined, portalSnapshot: undefined, portalPublication: undefined,
        status: "Draft",
        fieldSources: { ...source.fieldSources,
          ...(!creatingNew && base.overview ? { overview: "Manual" as const } : {}),
        },
      };
      populated = await autoVerifyPdfProgramme(populated);
      setRecord(populated);
      setHasSelection(false);
      setUploadedCosting(null);
      setProgrammeSearch("");
      setCostingSearch("");
      setPdfImportSummary(parsed);
      setPdfSourceFile(file);
      setPdfPricingReviewed(false);
      setPdfProgrammeCode("");
      setTab("plan");
      requestAnimationFrame(() => editorRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }));
      toast.success("Brochure PDF imported " + populated.days.length + " day(s)." +
        (populated.programmeId ? " Existing Programme " + populated.programmeCode + " verified and linked from CRM Cloud." : " Programme matching requires review.") +
        " Overview, Banner and Brochure pricing approval remain separate.", { duration: 9000 });
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Cannot read Brochure Costing PDF. Nothing was changed.");
    } finally {
      setPdfLoading(false);
    }
  };

  /** A verified PDF route may become a canonical routing only through an
   * explicit review and the protected CRM Cloud registry, never the PDF alone. */
  const saveReviewedPdfRouting = async () => {
    if (savingPdfRouting) return;
    setSavingPdfRouting(true);
    try {
      if (record.programmeId || record.routingSnapshot)
        throw new Error("This itinerary already has a Programme. Review that link rather than creating a duplicate.");
      const code = (pdfProgrammeCode || record.code).trim().toUpperCase();
      const draft = reviewedPdfProgramme(record, crypto.randomUUID(), code);
      const identity = draft.snapshot.routingFingerprint;
      // Cloud lookup is mandatory: browser-local programmes are not enough to
      // establish unique code ownership across employees.
      const cloudRoutings = await listCloudRoutings(true, true);
      const localCodeOwner = programmes.find((programme) => programme.code.trim().toUpperCase() === code);
      const cloudCodeOwner = cloudRoutings.find((programme) => programme.programme_code.trim().toUpperCase() === code);
      const sameCloudRoute = cloudRoutings.find((programme) => programme.active && !programme.deleted_at && programme.routing_fingerprint === identity);
      if (cloudCodeOwner && (!cloudCodeOwner.active || cloudCodeOwner.deleted_at))
        throw new Error("Programme Code " + code + " is reserved by an inactive/archived Cloud routing. Choose another code.");
      if (cloudCodeOwner && cloudCodeOwner.routing_fingerprint !== identity)
        throw new Error("Programme Code " + code + " already belongs to a different saved routing. No existing routing was changed.");
      if (localCodeOwner && programmeRoutingFingerprint(localCodeOwner) !== identity)
        throw new Error("Programme Code " + code + " belongs to a different local routing. Choose another code.");
      const existing = cloudCodeOwner || sameCloudRoute;
      if (existing) {
        if (!window.confirm("Exact saved Cloud Programme " + existing.programme_code + " matches these reviewed days. Link this existing Programme rather than creating a duplicate?")) return;
        const programme = toCloudProgramme(existing);
        if (existing.days !== draft.snapshot.daysCount || existing.nights !== draft.snapshot.nights ||
            existing.start_city.trim().toLowerCase() !== draft.snapshot.startCity.toLowerCase() ||
            existing.end_city.trim().toLowerCase() !== draft.snapshot.endCity.toLowerCase()) {
          throw new Error("An existing Cloud routing has the same day fingerprint but conflicting duration or start/end city. Review the original saved routing before linking.");
        }
        // Persist the verified existing Programme as an explicit local routing
        // reference. It remains visible after page reload without duplicating it.
        const next: ItineraryRecord = {
          ...record,
          code: record.code.trim() || programme.code,
          programmeId: programme.id,
          programmeCode: programme.code,
          programmeName: programme.name,
          routingFingerprint: existing.routing_fingerprint,
          routingSnapshot: {
            ...draft.snapshot,
            programmeId: programme.id,
            programmeCode: programme.code,
            programmeName: programme.name,
            routingFingerprint: existing.routing_fingerprint,
            routing: existing.routing,
            savedAt: existing.updated_at,
          },
          startCity: draft.snapshot.startCity,
          endCity: draft.snapshot.endCity,
          cloudSyncStatus: "Cloud Synced",
          cloudSyncedAt: existing.updated_at,
          cloudActive: true,
          status: "Routing Saved",
          updatedAt: new Date().toISOString(),
          updatedBy: actor,
        };
        await saveItinerary(next, { replaceRoutingSnapshot: true });
        setRecord(next);
        setHasSelection(true);
        setRecords((items) => [next, ...items.filter((item) => item.id !== next.id)]);
        setProgrammes((items) => items.some((item) => item.id === programme.id) ? items : [...items, programme]);
        setProgrammeSearch("");
        toast.success("Exact Cloud Programme linked. PDF price references remain unapproved until a saved Brochure version is matched.");
        return;
      }
      if (localCodeOwner || programmes.some((programme) => programmeRoutingFingerprint(programme) === identity))
        throw new Error("An identical local routing exists but is not confirmed by Cloud. Sync/reconcile it from Itinerary Master before creating another.");
      if (!window.confirm("Save the reviewed " + draft.snapshot.daysCount + "-day PDF routing as a NEW Programme " + code + " in Itinerary Master and sync it to CRM Cloud? This does not approve any PDF prices.")) return;
      const next: ItineraryRecord = {
        ...record,
        code: record.code.trim() || draft.programme.code,
        programmeId: draft.programme.id,
        programmeCode: draft.programme.code,
        programmeName: draft.programme.name,
        routingFingerprint: identity,
        routingSnapshot: draft.snapshot,
        startCity: draft.snapshot.startCity,
        endCity: draft.snapshot.endCity,
        status: "Routing Saved",
        cloudSyncStatus: "Local Saved",
        portalSnapshot: undefined,
        portalPublication: undefined,
        updatedAt: new Date().toISOString(),
        updatedBy: actor,
      };
      await saveItinerary(next, { replaceRoutingSnapshot: true });
      setRecord(next);
      setHasSelection(true);
      setRecords((items) => [next, ...items.filter((item) => item.id !== next.id)]);
      setProgrammes((items) => items.some((item) => item.id === draft.programme.id) ? items : [...items, draft.programme]);
      try {
        const synced = await syncRoutingToCloud(next, undefined, false);
        if (synced.programme_id !== draft.programme.id ||
            synced.programme_code !== draft.programme.code ||
            synced.routing_fingerprint !== identity ||
            !synced.active || synced.deleted_at)
          throw new Error("CRM Cloud response did not confirm the exact saved routing.");
        const confirmed: ItineraryRecord = {
          ...next, cloudSyncStatus: "Cloud Synced",
          cloudSyncedAt: synced.updated_at, cloudActive: true,
        };
        await saveItinerary(confirmed);
        setRecord(confirmed);
        setRecords((items) => [confirmed, ...items.filter((item) => item.id !== confirmed.id)]);
        toast.success("Reviewed Programme saved in Itinerary Master and confirmed in CRM Cloud. Brochure Pricing approval remains separate.");
      } catch (error) {
        const message = error instanceof Error ? error.message : "Cloud routing sync was not confirmed";
        const failed: ItineraryRecord = { ...next, cloudSyncStatus: "Sync Failed", cloudSyncError: message };
        await saveItinerary(failed).catch(() => {});
        setRecord(failed);
        toast.error("Routing saved locally but Cloud sync failed: " + message + ". Do not submit pricing until reconciled.");
      }
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not save the PDF Programme.");
    } finally {
      setSavingPdfRouting(false);
    }
  };

  /** Convert original PDF pricing into a server-authored Ready for Review
   * Brochure version. This never grants independent approval or publication. */
  const submitPdfBrochurePricing = async () => {
    if (pdfPricingSubmitting) return;
    if (!pdfSourceFile) {
      toast.error("Re-upload the original Brochure PDF in Step 1 before submitting its pricing for review.");
      return;
    }
    if (!pdfPricingReviewed) {
      toast.error("Please inspect the PDF prices and confirm review before creating a Brochure snapshot.");
      return;
    }
    setPdfPricingSubmitting(true);
    try {
      const bytes = await pdfSourceFile.arrayBuffer();
      const fresh = await parseBrochureCostingPdf(bytes.slice(0), pdfSourceFile.name);
      if (fresh.data.title?.trim() !== record.title.trim() ||
          fresh.data.nights !== record.nights ||
          fresh.data.daysCount !== record.daysCount ||
          fresh.data.days?.map((d) => d.route).join("|") !== record.days.map((d) => d.route).join("|"))
        throw new Error("The selected original PDF does not match this saved Programme routing and duration.");
      // A reviewed source document must contain the EXACT package prices that
      // were imported and shown to the operator. A different document, even
      // with the same programme name, must never authenticate these prices.
      const packagePriceIdentity = (rows: unknown[] = []) => rows
        .filter((raw): raw is {category:string;item:string;priceBasis:string;sellingPrice:number} =>
          !!raw && typeof raw === "object" && "category" in raw && (raw as {category:unknown}).category === "Package")
        .map((item) => [item.item, item.priceBasis, item.sellingPrice].join("|"))
        .sort().join("\n");
      if (packagePriceIdentity(fresh.data.sourcePricing || []) !== packagePriceIdentity(record.sourcePricing || []))
        throw new Error("Original PDF package prices differ from this imported review. Re-import the correct PDF and review all selling amounts.");
      const digest = await crypto.subtle.digest("SHA-256", bytes);
      const sha = [...new Uint8Array(digest)].map((v) => v.toString(16).padStart(2, "0")).join("");
      const brochure = createPdfBrochureReviewCandidate(record, sha, actor);
      const server = await persistReviewedPdfBrochureVersion(brochure, pdfSourceFile);
      await saveServerConfirmedPdfBrochureVersion(brochure);
      const next: ItineraryRecord = {
        ...record,
        code: record.code.trim() || record.programmeCode,
        costingQuoteId: brochure.source_quote_id,
        sourcePdfSha256: server.sourceSha256,
        brochureId: brochure.brochure_id,
        brochureVersionId: brochure.id,
        pricingValidity: { from: brochure.validity_from, till: brochure.validity_till },
        pricingCoverage: {
          readiness: brochurePricingCoverage(brochure).readiness,
          warnings: [...(brochure.coverage_warnings || [])],
        },
        portalSnapshot: undefined,
        portalPublication: undefined,
        updatedAt: new Date().toISOString(),
        updatedBy: actor,
      };
      await saveItinerary(next);
      setRecord(next);
      setHasSelection(true);
      setRecords((items) => [next, ...items.filter((item) => item.id !== next.id)]);
      toast.success("Original PDF and exact package prices saved for independent review. Submit the authoritative pricing snapshot next.");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "PDF Brochure pricing review could not be confirmed by the server.");
    } finally {
      setPdfPricingSubmitting(false);
    }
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
      // Uploaded JSON can populate the local editor, but it cannot masquerade
      // as a server-authorised, immutable pricing snapshot for publication.
      setUploadedCosting(quote);
      setRecord(populated);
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
    if (target?.status === "Published") {
      toast.error("Published itineraries are protected. Create a separate editable draft with a new package code.");
      return;
    }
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
      setRecord(linked);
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
              <p className="text-xs text-slate-500 sm:text-sm">Upload Brochure Costing PDF to auto-fill itinerary details; add Overview and Banner manually.</p>
            </div>
          </div>
          <div className="flex gap-2">
            <input ref={pdfCostingInput} type="file" className="hidden" accept=".pdf,application/pdf" onChange={(event) => { void handlePdfCosting(event.currentTarget.files?.[0]); event.currentTarget.value = ""; }} />
            <input ref={workbookInput} type="file" accept=".xlsx,.xls,.csv" className="hidden" onChange={(event) => { void handleWorkbook(event.currentTarget.files?.[0]); event.currentTarget.value = ""; }} />
            <Button variant="outline" className="h-9 bg-white text-xs" onClick={() => void exportPdf(true)}><FileText className="mr-2 h-4 w-4" />Preview PDF</Button>
            <Button variant="outline" className="h-9 bg-white text-xs" onClick={() => void exportPdf()}><FileDown className="mr-2 h-4 w-4" />Download PDF</Button>
            <Button variant="outline" className="h-9 bg-white text-xs" onClick={() => void exportPdf(false, "customer")}>Customer PDF</Button>
            <Button variant="outline" className="h-9 bg-white text-xs" onClick={() => void exportPdf(false, "itinerary")}>Itinerary Only</Button>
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
              <Field className="md:col-span-3" label={`Itinerary Title *${record.fieldSources?.title === "Programme" ? " · Programme" : " · Manual"}`}><Input className={inputClass} value={record.title} onChange={(event) => update("title", event.target.value)} placeholder="Enter itinerary title" /></Field>
              <Field className="md:col-span-3" label={`Code *${record.fieldSources?.code === "Programme" ? " · Programme" : " · Manual"}`}><Input className={inputClass} value={record.code} onChange={(event) => update("code", event.target.value)} placeholder="e.g. EXBHP03" /></Field>

              <div className="md:col-span-6 rounded-lg border border-indigo-200 bg-indigo-50/70 p-3">
                 <div className="flex flex-wrap items-center justify-between gap-3">
                   <div><h3 className="text-sm font-bold text-slate-900">Step 1 — Upload Brochure Costing PDF</h3>
                   <p className="mt-1 text-xs text-slate-600">Upload the CRM Final Quotation Review PDF. It will auto-fill the itinerary in this same Builder; Overview and Banner Image remain manual.</p></div>
                   <Button type="button" disabled={pdfLoading} onClick={() => pdfCostingInput.current?.click()}><Upload className="mr-2 h-4 w-4" />{pdfLoading ? "Reading PDF…" : "Upload PDF & Auto-fill"}</Button>
                 </div>
                 {pdfImportSummary && (
                   <div className="mt-3 rounded-md border border-emerald-300 bg-white p-3" role="status">
                 {pdfProgrammeVerification && (
                   <div className={pdfProgrammeVerification.status === "matched"
                       ? "mt-2 rounded-md border border-emerald-300 bg-emerald-50 p-2 text-xs text-emerald-900"
                       : "mt-2 rounded-md border border-amber-300 bg-amber-50 p-2 text-xs text-amber-950"} role="status">
                     <strong>{pdfProgrammeVerification.status === "matched"
                       ? "Existing Brochure Programme verified from CRM Cloud"
                       : pdfProgrammeVerification.status === "local-hint"
                         ? "Saved Brochure Programme found locally — Cloud verification needed"
                         : pdfProgrammeVerification.status === "brochure-source-hint"
                           ? "Programme Code recovered from Brochure Costing — verify Cloud source"
                           : "Brochure Programme requires verification"}</strong>
                     {pdfProgrammeVerification.programmeCode && (
                       <p className="mt-1 font-semibold">{pdfProgrammeVerification.programmeCode} · {pdfProgrammeVerification.programmeName}</p>
                     )}
                     <p className="mt-1">{pdfProgrammeVerification.explanation}</p>
                     {pdfProgrammeVerification.candidateCodes?.length ? (
                       <p className="mt-1">Matching codes: {pdfProgrammeVerification.candidateCodes.join(", ")}</p>
                     ) : null}
                     {pdfProgrammeVerification.status !== "matched" && (
                       <div className="mt-2 flex flex-wrap gap-2">
                         <Button type="button" variant="outline" className="h-7 bg-white text-xs"
                           disabled={pdfLoading} onClick={() => void retryPdfProgrammeVerification()}>
                           Recheck saved CRM Programme
                         </Button>
                         {pdfProgrammeVerification.status === "local-hint" && pdfProgrammeVerification.localProgrammeId && (
                           <Button type="button" className="h-7 text-xs"
                             disabled={pdfLoading} onClick={() => void syncSavedLocalBrochureProgramme()}>
                             Verify & Sync Existing Brochure Programme
                           </Button>
                         )}
                       </div>
                     )}
                   </div>
                 )}

                     <p className="text-xs font-bold text-emerald-800">PDF Imported: {pdfImportSummary.fileName} · {record.days.length} days · {record.inclusions.length} inclusions · {record.exclusions.length} exclusions · {record.notes.length} optional/note items</p>
                     <p className="mt-1 text-xs text-slate-600">Details are filled below as an unsaved draft. A PDF never imports an approved Brochure price or Portal approval.</p>
                     <p className="mt-1 text-xs text-slate-600">Day descriptions are filled only when the exact city and tour title match an active Destination &amp; Tours Master description. Unavailable descriptions remain blank for review.</p>
                     {Array.isArray(record.sourcePricing) && record.sourcePricing.some((item) => Boolean(item && typeof item === "object" && "sellingPrice" in item)) && (
                       <section className="mt-3 rounded-md border border-sky-200 bg-sky-50 p-2">
                         <p className="text-xs font-bold text-sky-950">Imported selling prices — PDF reference only</p>
                         <p className="mt-1 text-xs text-sky-900">Figures may include printed final per-person package prices; they are PDF reference values only, not verified or approved Portal rates. Complete independent Brochure pricing approval before publication.</p>
                         <div className="mt-2 max-h-[380px] overflow-auto">
                           <table className="w-full min-w-[480px] text-left text-xs">
                             <thead><tr className="border-b border-sky-200"><th className="py-1 pr-2">Service</th><th className="py-1 pr-2">Applicable basis</th><th className="py-1 text-right">Selling amount</th></tr></thead>
                             <tbody>
                               {record.sourcePricing.filter((item) => Boolean(item && typeof item === "object" && "sellingPrice" in item)).map((item, index) => {
                                 const price = item as { category?: string; item?: string; priceBasis?: string; sellingPrice?: number };
                                 return <tr key={index} className="border-b border-sky-100"><td className="py-1 pr-2">{price.category} · {price.item}</td><td className="py-1 pr-2">{price.priceBasis}</td><td className="py-1 text-right tabular-nums">{typeof price.sellingPrice === "number" ? "₹" + price.sellingPrice.toLocaleString("en-IN") : "—"}</td></tr>;
                               })}
                             </tbody>
                           </table>
                         </div>
                       </section>
                     )}
                     {pdfImportSummary.warnings.length > 0 && <details className="mt-2 rounded border border-amber-300 bg-amber-50 p-2" open><summary className="cursor-pointer text-xs font-bold text-amber-900">Review Required ({pdfImportSummary.warnings.length})</summary><ul className="mt-2 list-disc space-y-1 pl-4 text-xs text-amber-900">{pdfImportSummary.warnings.map((warning, index) => <li key={index}>{warning}</li>)}</ul></details>}
                   </div>
                 )}
               </div>
               <div className="md:col-span-6 text-xs font-semibold text-slate-600">Review the PDF-filled itinerary below. Before Portal publishing, verify the canonical Programme and a separately finalized Brochure Costing version.</div>
               {record.importIdentity?.startsWith("crm-pdf-review:") && !record.programmeId && (
                 <div className="md:col-span-6 rounded-lg border border-sky-200 bg-sky-50 p-3">
                   <h3 className="text-sm font-bold text-sky-950">Step 2 — Review & Save PDF Routing to Itinerary Master</h3>
                   <p className="mt-1 text-xs text-sky-900">The day-wise route is imported, but is not a saved CRM Programme yet. Confirm each day's route and overnight city using the pencil editor below, enter a unique Programme Code, then save and sync. Existing matching Cloud routing is reused, never overwritten.</p>
                   <div className="mt-2 space-y-1">
                     {record.days.map((day, index) => (
                       <div className="grid items-center gap-2 rounded border border-sky-100 bg-white p-2 text-xs sm:grid-cols-[60px_minmax(0,1fr)_180px]" key={day.day}>
                         <strong>Day {day.day}</strong>
                         <span>{day.route || "Route missing — use day editor below"}</span>
                         <label className="font-medium">Overnight {day.day === record.daysCount ? "(departure)" : "*"}
                           <Input className="mt-1 h-8" aria-label={`PDF Day ${day.day} overnight city`} placeholder={day.day === record.daysCount ? "Leave blank" : "Required overnight city"} value={day.overnightCity || ""} onChange={(event) => update("days", record.days.map((item, idx) => idx === index ? { ...item, overnightCity: event.target.value } : item))} />
                         </label>
                       </div>
                     ))}
                   </div>
                   <div className="mt-2 flex flex-wrap items-end gap-2">
                     <label className="min-w-52 grow text-xs font-medium text-slate-800">Programme Code (not printed in the PDF)
                       <Input className="mt-1 h-9 bg-white" value={pdfProgrammeCode || record.code} onChange={(event) => setPdfProgrammeCode(event.target.value.toUpperCase())} placeholder="e.g. EMPIND05" />
                     </label>
                     <Button disabled={savingPdfRouting || !(pdfProgrammeCode.trim() || record.code.trim())} onClick={() => void saveReviewedPdfRouting()}>{savingPdfRouting ? "Verifying CRM Cloud…" : "Review & Save Routing"}</Button>
                   </div>
                   <p className="mt-2 text-[11px] text-amber-900">This saves reviewed routing only. PDF guide, transport and meal figures remain reference-only. A genuine saved Brochure Costing version and independent pricing approval are still required before Portal push.</p>
                 </div>
               )}
              <Field className="md:col-span-3" label="Linked Programme"><Input className={inputClass} value={programmeSearch || (selectedProgramme ? `${selectedProgramme.code} · ${selectedProgramme.name}` : "")} onChange={(event) => setProgrammeSearch(event.target.value)} placeholder="Search saved routing name, code, city or route" /><select aria-label="Select canonical Programme" className="mt-1 h-8 w-full rounded-md border border-input bg-white px-2 text-xs" value={record.programmeId || ""} onChange={(event) => { const programme = programmes.find((item) => item.id === event.target.value); if (programme) selectProgramme(programme); }}><option value="">{programmeOptions.length ? "Select a saved routing…" : "No saved routings yet"}</option>{programmeOptions.map((programme) => { const entry = programmeRegistry.find((item) => item.programme.id === programme.id); const version = entry?.brochureVersion; return <option key={programme.id} value={programme.id}>{programme.code} · {programme.name} · {programme.duration_label} · {version ? `Costing V${version.version} · ${version.status}` : entry?.status || "No saved costing"}</option>; })}</select><span className="mt-1 block text-[10px] text-slate-500">Only routings explicitly saved to Itinerary Master are selectable. Pricing is optional for an editable itinerary draft.</span>{record.programmeId && !record.brochureVersionId && <span className="mt-1 block rounded bg-amber-50 px-2 py-1 text-[10px] text-amber-900">Programme linked · No matching saved Brochure Costing version. This itinerary draft remains editable and saveable.</span>}</Field>
              <Field className="md:col-span-3" label={`Duration · Nights ${record.fieldSources?.nights === "Programme" ? "Programme" : "Manual"} / Days ${record.fieldSources?.daysCount === "Programme" ? "Programme" : "Manual"}`}><div className="grid grid-cols-2 gap-2"><Input type="number" min="0" className={inputClass} aria-label="Duration nights" value={record.nights ?? ""} onChange={(event) => update("nights", event.target.value === "" ? null : Number(event.target.value))} placeholder="Nights" /><Input type="number" min="1" className={inputClass} aria-label="Duration days" value={record.daysCount ?? ""} onChange={(event) => update("daysCount", event.target.value === "" ? null : Number(event.target.value))} placeholder="Days" /></div><span className="mt-1 block text-[10px] text-slate-500">{record.programmeId ? "Auto-filled; editable when Programme data needs correction" : "Can be entered manually when not in Programme Master"}</span></Field>

              <Field className="md:col-span-3" label="Linked Brochure Costing *">
                <select aria-label="Select finalized Brochure Costing" className="h-9 w-full rounded-md border border-input bg-white px-2 text-xs" value={record.brochureVersionId || ""} disabled={!record.programmeId} onChange={(event) => {
                  const version = compatiblePricingVersions.find((item) => item.id === event.target.value);
                  setRecord((current) => version
                    ? { ...current, brochureId: version.brochure_id, brochureVersionId: version.id, costingQuoteId: version.source_quote_id, costingVersion: version.version, pricingValidity: { from: version.validity_from, till: version.validity_till }, pricingCoverage: { readiness: brochurePricingCoverage(version).readiness, warnings: [...version.validation_errors, ...(version.coverage_warnings || [])] } }
                    : { ...current, brochureId: undefined, brochureVersionId: undefined, costingQuoteId: undefined, costingVersion: undefined, pricingValidity: undefined, pricingCoverage: undefined });
                }}>
                  <option value="">{record.programmeId ? compatiblePricingVersions.length ? "Select finalized costing version…" : "No finalized Brochure Costing available" : "Select a Programme first"}</option>
                  {compatiblePricingVersions.map((version) => <option key={version.id} value={version.id}>{version.name} · V{version.version} · {version.validity_from} – {version.validity_till} · {brochurePricingCoverage(version).readiness}</option>)}
                </select>
                <span className="mt-1 block text-[10px] text-slate-500">{record.programmeId && !compatiblePricingVersions.length ? "No finalized Brochure Costing available for this Programme. Complete and save its Final Pricing Snapshot first." : "Select the exact immutable pricing version; pricing is never recalculated here."}</span>
              </Field>
              {record.importIdentity?.startsWith("crm-pdf-review:") && record.programmeId && !record.brochureVersionId && (
                <div className="md:col-span-6 rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs">
                  <strong className="text-amber-900">Step 3 — Match the saved Brochure Costing</strong>
                  {pdfSavedBrochureMatches.length ? (
                    <div className="mt-2 space-y-2">
                      <p>Only exact query, saved source-quote hash and canonical route matches are shown below. PDF service totals remain reference-only.</p>
                      {pdfSavedBrochureMatches.map(({ quote, version }) => (
                        <div key={version.id} className="flex flex-wrap items-center justify-between gap-2 rounded bg-white p-2">
                          <span>{quote.display_number || quote.quote_number} · Brochure V{version.version} · {brochurePricingCoverage(version).readiness}</span>
                          <Button size="sm" variant="outline" onClick={() => setRecord((current) => ({
                            ...current,
                            costingQuoteId: quote.id, costingVersion: quote.version,
                            brochureId: version.brochure_id, brochureVersionId: version.id,
                            pricingValidity: { from: version.validity_from, till: version.validity_till },
                            pricingCoverage: { readiness: brochurePricingCoverage(version).readiness, warnings: [...version.validation_errors, ...(version.coverage_warnings || [])] },
                            portalSnapshot: undefined, portalPublication: undefined,
                          }))}>Link verified saved Brochure</Button>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <div className="mt-2 space-y-2 rounded border border-amber-200 bg-white p-3">
                      <strong className="text-slate-900">Review PDF Package Pricing & Original Document</strong>
                      {pdfPriceReview ? (
                        <>
                          <p>{pdfPriceReview.scenarios.length} positive final per-person package prices identified · {pdfPriceReview.hotelCategories.length} hotel options · {pdfPriceReview.transportOptions.length} vehicle types · {pdfPriceReview.paxMin}–{pdfPriceReview.paxMax} pax · {pdfPriceReview.validityFrom} to {pdfPriceReview.validityTill}.</p>
                          {pdfPriceReview.warnings.length > 0 && (
                            <p className="text-amber-800">{pdfPriceReview.warnings.length} coverage/duplicate notices. Missing combinations stay Price Not Available; inspect the source PDF.</p>
                          )}
                          <label className="block text-xs font-semibold">Original CRM Brochure PDF (private evidence)
                            <input type="file" accept=".pdf,application/pdf" className="mt-1 block w-full text-xs"
                              onChange={(event) => { setPdfSourceFile(event.target.files?.[0] || null); setPdfPricingReviewed(false); }} />
                          </label>
                          <p className="text-slate-600">{pdfSourceFile ? "Selected: " + pdfSourceFile.name : "Re-select the exact PDF used for importing this itinerary. The source is hashed and retained privately for the independent approver."}</p>
                          <label className="flex items-start gap-2 text-xs font-medium text-slate-900">
                            <input type="checkbox" checked={pdfPricingReviewed}
                              onChange={(event) => setPdfPricingReviewed(event.target.checked)} />
                            I have reviewed the original PDF, selling-price matrix, hotel/vehicle/pax combinations, and validity. This submits a reviewable document, NOT an approved Portal rate.
                          </label>
                          <Button type="button" size="sm" disabled={pdfPricingSubmitting || !pdfSourceFile || !pdfPricingReviewed}
                            onClick={() => void submitPdfBrochurePricing()}>
                            {pdfPricingSubmitting ? "Saving private original & pricing review…" : "Save PDF Brochure Pricing for Independent Approval"}
                          </Button>
                        </>
                      ) : (
                        <p className="text-amber-800">The PDF prices are not yet structurally eligible. Confirm the Programme is Cloud Synced and every package option, validity period, pax and occupancy has valid data.</p>
                      )}
                      <p className="text-[11px] text-slate-600">An authentic saved CRM quotation can alternatively be matched above. PDF-origin pricing goes through private original-file review and a separate authorised approver; it cannot auto-publish.</p>
                    </div>
                  )}
                </div>
              )}
              <Field className="md:col-span-2" label={`Start City *${record.fieldSources?.startCity === "Programme" ? " · Programme" : " · Manual"}`}><Input className={inputClass} value={record.startCity} onChange={(event) => update("startCity", event.target.value)} /></Field>
              <Field className="md:col-span-2" label={`End City *${record.fieldSources?.endCity === "Programme" ? " · Programme" : " · Manual"}`}><Input className={inputClass} value={record.endCity} onChange={(event) => update("endCity", event.target.value)} /></Field>
              <Field className="md:col-span-1" label="Popular"><select className="h-9 w-full rounded-md border border-input bg-white px-2 text-xs" value={record.popular ? "yes" : "no"} onChange={(event) => update("popular", event.target.value === "yes")}><option value="yes">Yes</option><option value="no">No</option></select></Field>
              <Field className="md:col-span-1" label="Group only"><select className="h-9 w-full rounded-md border border-input bg-white px-2 text-xs" value={record.groupOnly ? "yes" : "no"} onChange={(event) => update("groupOnly", event.target.value === "yes")}><option value="yes">Yes</option><option value="no">No</option></select></Field>

              <Field className="md:col-span-6" label={`Route / Circuit *${record.fieldSources?.route === "Programme" ? " · Programme" : " · Manual"}`}><Input className={inputClass} value={record.route} onChange={(event) => update("route", event.target.value)} placeholder="City → Destination → City" /></Field>
              <Field className="md:col-span-6" label={`Overview * · ${record.fieldSources?.overview || "Manual"}`}><Textarea className="min-h-21.5 resize-y bg-white text-sm leading-5" value={record.overview} onChange={(event) => update("overview", event.target.value)} placeholder="Write the package introduction shown on the portal. This remains separate from Programme details." /></Field>

              <div id="portal-package-banner-panel" className="md:col-span-6">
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
            <div className="mt-3 rounded-lg border border-amber-200 bg-amber-50 p-3">
              <div className="flex items-center gap-2 text-xs font-semibold text-amber-900"><AlertCircle className="h-4 w-4" />Manual Fields</div>
              <p className="mt-1 pl-6 text-xs leading-5 text-amber-900">{manualCoverage}/4 complete: Overview, Banner Image, Highlights, Notes</p>
            </div>
            <section className="mt-3 rounded-lg border bg-white p-3">
              <h3 className="flex items-center gap-2 text-xs font-bold"><FileSpreadsheet className="h-4 w-4" />Linked Brochure Pricing</h3>
              {record.costingQuoteId && selectedQuote && linkedPricingVersion ? <>
                <dl className="mt-2 space-y-1 text-[10px]">
                  <InfoLine label="Programme / route" value={`${selectedProgramme?.code || record.programmeCode} · ${record.routingFingerprint || "Routing identity unavailable"}`} />
                  <InfoLine label="Costing snapshot" value={`${selectedQuote.display_number || selectedQuote.quote_number} · Costing V${selectedQuote.version}`} />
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
                <details className="mt-2 rounded border bg-slate-50 p-2 text-[10px]"><summary className="cursor-pointer font-semibold">Read saved commercial snapshot (no recalculation)</summary><pre className="mt-2 max-h-56 overflow-auto whitespace-pre-wrap">{JSON.stringify({ sourceQuoteId: selectedQuote.id, costingVersion: selectedQuote.version, rateSheetRows: selectedQuote.rate_sheet_rows || [], totals: selectedQuote.totals, inclusions: selectedQuote.inclusions, savedScenarios: selectedQuote.scenarios || [], hotelAndServiceSelections: { hotelOptions: selectedQuote.draft_snapshot?.hotel_options, transport: selectedQuote.draft_snapshot?.transport, meals: selectedQuote.draft_snapshot?.meal_selections, landServices: { guides: selectedQuote.draft_snapshot?.guides, entrances: selectedQuote.draft_snapshot?.entrances, activities: selectedQuote.draft_snapshot?.activities, miscellaneous: selectedQuote.draft_snapshot?.misc } } }, null, 2)}</pre></details>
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
              </> : <p className="mt-2 text-[10px] text-slate-500">{record.costingQuoteId ? "The linked costing snapshot/version is no longer available." : "Pricing is not linked. You can save the itinerary draft and link a matching costing when one becomes available."}</p>}
            </section>
            <section className="mt-3 rounded-lg border bg-white p-3">
              <h3 className="text-xs font-bold">Portal pricing approval</h3>
              <p className="mt-1 text-[10px] text-slate-500">Brochure finalization and independent Portal approval are separate controls.</p>
              {record.portalSnapshot ? <dl className="mt-2 space-y-1 text-[10px]"><InfoLine label="Server snapshot" value={record.portalSnapshot.id} /><InfoLine label="Brochure version" value={`V${record.portalSnapshot.version}`} /><InfoLine label="Portal approval" value={record.portalSnapshot.status} /><InfoLine label="Submitted" value={record.portalSnapshot.submittedAt || "Server timestamp unavailable"} /></dl> : <p className="mt-2 text-[10px] text-amber-700">No server-confirmed snapshot has been submitted.</p>}
              <Button variant="outline" className="mt-3 h-8 w-full text-xs" disabled={submittingSnapshot || !portalBrochureEligible || record.portalSnapshot?.status === "Approved"} onClick={() => void submitSnapshot()}>{submittingSnapshot ? "Submitting…" : record.portalSnapshot ? "Refresh / submit exact snapshot" : "Submit Brochure Pricing for Approval"}</Button>
              {approvalQueue.length > 0 && <div className="mt-3 space-y-2 border-t pt-3"><p className="text-[10px] font-semibold">Portal Pricing Approval Queue</p>{approvalQueue.map((item) => <Button key={item.id} variant="outline" className="h-auto w-full justify-start whitespace-normal p-2 text-left text-[10px]" onClick={() => void openQueueSnapshot(item.id)}>{item.programme_id} · V{item.version} · {item.snapshot_hash.slice(0, 12)}</Button>)}</div>}
              {queueSnapshot?.snapshot && <div className="mt-3 space-y-2 border-t pt-3"><p className="text-[10px] font-semibold">Authoritative server snapshot</p>{queueSnapshot.pdfSource && <div className="my-2 rounded border border-amber-200 bg-amber-50 p-2 text-xs">
                <strong>Original privately stored PDF</strong>
                <p>SHA-256: <code>{queueSnapshot.pdfSource.sha256}</code></p>
                <a className="text-blue-700 underline" href={queueSnapshot.pdfSource.downloadUrl} target="_blank" rel="noreferrer">Open original source PDF for independent price verification</a>
                <p>After inspecting it, include the first 12 SHA characters in the attestation reference.</p>
              </div>}<pre className="max-h-40 overflow-auto rounded bg-slate-950 p-2 text-[9px] text-slate-100">{JSON.stringify(queueSnapshot.snapshot, null, 2)}</pre><Input className="h-8 text-xs" placeholder="Verification method *" value={verificationMethod} onChange={(event) => setVerificationMethod(event.target.value)} /><Input className="h-8 text-xs" placeholder="Attestation reference *" value={attestationReference} onChange={(event) => setAttestationReference(event.target.value)} /><Textarea className="min-h-16 text-xs" placeholder="Reviewer remarks" value={reviewerRemarks} onChange={(event) => setReviewerRemarks(event.target.value)} /><Button className="h-8 w-full text-xs" disabled={!verificationMethod.trim() || !attestationReference.trim()} onClick={() => void approveQueueSnapshot()}>Approve authoritative snapshot</Button></div>}
              {authLifecycle.employee?.role === "Super Admin" && record.portalSnapshot?.status === "Pending" && <div className="mt-3 space-y-2 border-t pt-3"><p className="text-[10px] font-semibold">Independent Super Admin review</p><Input className="h-8 text-xs" placeholder="Verification method *" value={verificationMethod} onChange={(event) => setVerificationMethod(event.target.value)} /><Input className="h-8 text-xs" placeholder="Attestation reference *" value={attestationReference} onChange={(event) => setAttestationReference(event.target.value)} /><Textarea className="min-h-16 text-xs" placeholder="Reviewer remarks" value={reviewerRemarks} onChange={(event) => setReviewerRemarks(event.target.value)} /><Button className="h-8 w-full text-xs" disabled={!verificationMethod.trim() || !attestationReference.trim()} onClick={() => void approveSnapshot()}>Approve server snapshot</Button><p className="text-[10px] text-slate-500">The server rejects self-approval and revalidates the immutable price matrix.</p></div>}
              {record.portalPublication && <p className="mt-2 text-[10px] text-emerald-700">Portal package {record.portalPublication.packageId} · revision {record.portalPublication.revision} · {record.portalPublication.url}</p>}
            </section>
            <div className="mt-3 space-y-2">
              <div className="grid grid-cols-2 gap-2"><Button variant="outline" className="h-9 text-xs" onClick={() => void saveDraft()}>Save Draft</Button><Button className="h-9 text-xs" disabled={publishingPortal} title={publishReadiness.canPublish ? "Publish the approved package to Portal" : "Click to see missing Programme, content, Brochure pricing and approval requirements"} onClick={clickPushToPortal}><CloudUpload className="mr-1.5 h-3.5 w-3.5" />{publishingPortal ? "Publishing…" : "Push to Portal"}</Button></div>
              <p className="text-center text-[10px] text-slate-500">{portalBrochureEligible ? "Publishing is confirmed only after protected backend readback." : "Portal accepts Brochure Costing packages only. B2B/B2C costing itineraries are internal and cannot be published."}</p>
              {!publishReadiness.canPublish && (
                <p className="text-center text-[10px] font-medium text-amber-800" role="status">
                  {publishReadiness.blockedCount} required step(s) pending. Click Push to Portal to view what to complete.
                </p>
              )}
              {showPortalReadiness && (
                <div className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-xs" role="region" aria-label="Portal publishing requirements">
                  <p className="font-bold text-amber-950">
                    {publishReadiness.canPublish ? "Ready for Portal publishing" : "Not frozen — publication requirements are incomplete"}
                  </p>
                  <p className="mt-1 text-amber-900">PDF prices are imported for review, not automatically approved for public sale.</p>
                  <div className="mt-2 space-y-2">
                    {publishReadiness.stages.map((stage) => (
                      <div key={stage.key} className="rounded border border-amber-200 bg-white p-2">
                        <div className="flex items-start justify-between gap-2">
                          <strong className={stage.complete ? "text-emerald-700" : "text-amber-950"}>
                            {stage.complete ? "✓ " : "○ "}{stage.title}
                          </strong>
                          {!stage.complete && <button type="button" className="shrink-0 font-semibold text-primary underline"
                            onClick={() => navigateToPublishRequirement(stage.key)}>Go to step</button>}
                        </div>
                        <p className="mt-1 text-slate-600">{stage.explanation}</p>
                      </div>
                    ))}
                  </div>
                </div>
              )}
              {validation.length > 0 && <div className="rounded-md border border-amber-200 bg-amber-50 p-2 text-[10px] text-amber-900"><strong>Publish validation</strong><ul className="mt-1 list-disc pl-4">{validation.map((error) => <li key={error}>{error}</li>)}</ul></div>}
              <button type="button" onClick={() => setPortalPreview((value) => !value)} className="w-full text-[10px] text-primary underline">{portalPreview ? "Hide" : "Preview"} publishable package payload</button>
              {portalPreview && <pre className="max-h-64 overflow-auto rounded bg-slate-950 p-2 text-[9px] text-slate-100">{JSON.stringify(buildPayload(record), null, 2)}</pre>}
            </div>
          </Card>
        </div>
      </div>

      {importPreview && <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-3" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setImportPreview(null); }}><div role="dialog" aria-modal="true" aria-labelledby="import-preview-title" className="max-h-[90vh] w-full max-w-3xl overflow-auto rounded-xl bg-white p-5 shadow-2xl">
        <div className="flex items-start justify-between"><div><h2 id="import-preview-title" className="text-lg font-bold">Workbook Import Preview</h2><p className="text-xs text-slate-500">{importPreview.fileName} · Review mappings before creating a new draft.</p></div><button onClick={() => setImportPreview(null)} aria-label="Close import preview"><X className="h-5 w-5" /></button></div>
        <div className="mt-4 grid gap-3 sm:grid-cols-2"><div className="rounded-lg border p-3 text-xs"><strong>Package information</strong><dl className="mt-2 space-y-1"><InfoLine label="Title" value={importPreview.data.title || "Not mapped"} /><InfoLine label="Code" value={importPreview.data.code || "Not mapped"} /><InfoLine label="Duration" value={`${importPreview.data.nights ?? "—"} Nights / ${importPreview.data.daysCount ?? "—"} Days`} /><InfoLine label="Day rows" value={String(importPreview.data.days?.length || 0)} /></dl></div><div className="rounded-lg border p-3 text-xs"><strong>Mapped content</strong><p className="mt-2">Highlights {importPreview.data.highlights?.length || 0} · Included {importPreview.data.inclusions?.length || 0} · Excluded {importPreview.data.exclusions?.length || 0} · Facts {importPreview.data.facts?.length || 0} · Notes {importPreview.data.notes?.length || 0}</p><p className="mt-2">Pricing {importPreview.sourcePricing.length} rows · Hotel supplements {importPreview.sourceHotelSupplements.length} rows (source-only)</p></div></div>
        <div className="mt-3 grid gap-2 sm:grid-cols-2">{importPreview.sheets.map((sheet) => <div key={sheet.source} className="flex items-center justify-between rounded border px-3 py-2 text-xs"><span><strong>{sheet.source}</strong><span className="ml-2 text-slate-500">{sheet.mapping}</span></span><Badge variant={sheet.status === "mapped" ? "secondary" : "destructive"}>{sheet.status}</Badge></div>)}</div>
        {Boolean(importPreview.data.days?.length) && <div className="mt-3 rounded-lg border p-3"><h3 className="text-xs font-bold">Day-plan preview</h3><div className="mt-2 max-h-40 space-y-2 overflow-auto">{importPreview.data.days?.slice(0, 5).map((day) => <div key={day.day} className="border-l-2 border-primary/40 pl-2 text-xs"><strong>Day {day.day}: {day.title || "Untitled day"}</strong><p className="line-clamp-3 whitespace-pre-wrap text-slate-600">{day.description || "No description mapped"}</p></div>)}</div></div>}
        {importTarget && !importAction && <div className="mt-3 rounded-lg border border-amber-300 bg-amber-50 p-3 text-xs text-amber-950"><strong>Matching itinerary found: {importTarget.title || importTarget.code}</strong><p className="mt-1">{importTarget.status === "Published" ? "Published records are protected; create a new editable copy." : "The existing banner, Programme link, costing link, and non-empty manual content stay intact unless you select a field to replace."}</p><div className="mt-3 flex flex-wrap gap-2">{importTarget.status !== "Published" && <Button type="button" onClick={() => setImportAction("update")}>Update Existing Itinerary Draft</Button>}<Button type="button" variant="outline" onClick={() => setImportAction("copy")}>Create a Separate Copy</Button><Button type="button" variant="ghost" onClick={() => { setImportPreview(null); setImportTarget(null); }}>Cancel</Button></div></div>}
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
