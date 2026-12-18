import { createFileRoute, useNavigate, useRouterState } from "@tanstack/react-router";
import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  Calculator,
  Check,
  ChevronLeft,
  ChevronRight,
  ChevronDown,
  Save,
  Plus,
  Trash2,
  Building2,
  User,
  Users,
  FileText,
  Star,
  AlertCircle,
  X,
  Clock,
  MapPin,
  CheckCircle2,
  XCircle,
  Maximize2,
  Minimize2,
} from "lucide-react";
import { toast } from "sonner";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import { Badge } from "@/components/ui/badge";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Textarea } from "@/components/ui/textarea";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { cn } from "@/lib/utils";
import {
  inr,
  addDaysISO,
  fmtDateShort,
  reconcileTripDateEdit,
  synchronizeRoutingDates,
  hasReversedTravelBoundaryDates,
  hasCompleteTravelBoundaryDates,
} from "@/lib/format";
import {
  useDB,
  MEAL_PLANS,
  type MealPlan,
  guideRateForPax,
  activityRateForPax,
  GUIDE_LANGUAGES,
  guideConfiguredLanguages,
  miscRateForPax,
  type GuideLanguage,
} from "@/lib/mock-store";
import { useAuth } from "@/lib/auth-mock";
import { activeDestinationRoutingCities } from "@/lib/active-routing-cities";
import { tourCodeOf } from "@/lib/tour-master";
import {
  useDraft,
  writeDraft,
  clearDraft,
  initDraft,
  loadDraft,
  flushDraftPersistence,
} from "@/lib/wizard/store";
import {
  upsertDraft,
  getDraft,
  deleteDraft,
  migrateLegacyDraft,
  completedStepForScope,
  getDraftStorageNotice,
  type DraftRecord,
} from "@/lib/drafts-store";
import { addNotification } from "@/lib/notifications-store";
import type {
  QuoteDraft,
  QueryType,
  RoutingDay,
  OptionKey,
  HotelOption,
  PersonAllocation,
  PersonRoomType,
} from "@/lib/wizard/types";
import { accommodationNightsForOption, hotelSelectionForDay } from "@/lib/wizard/types";
import { emptyDraft } from "@/lib/wizard/types";
import {
  brochureDraftFromProgramme,
  prepareBrochureProgrammeSelection,
  routingFromProgramme,
} from "@/lib/wizard/brochure-program";
import {
  getPrograms,
  useAgents,
  usePrograms,
  type Agent,
  type ProgramRoutingRow,
} from "@/lib/wizard/agents-store";
import { listCloudRoutingProgrammes, listCloudRoutings, syncRoutingToCloud } from "@/lib/crm-routing-registry";
import {
  customizedRoutingSaveErrors,
  newProgrammeRoutingIdentity,
  resolveProgrammeForNewRouting,
  saveCustomizedRoutingToItineraryMaster,
} from "@/lib/wizard/customized-routing-save";
import { setItineraryCloudSyncStatus } from "@/lib/itineraries-store";
import {
  computeAddonsTotal,
  totalPax,
  effectivePaxForPricing,
  gstRateFor,
  transportLineTotal,
  computePersonTotals,
  optionUsesCustomAllocation,
  normalizeAllocations,
  defaultAllocations,
  presetAllSingle,
  presetAllDouble,
  presetOneSingleRestDouble,
  personRoomTypeLabel,
  lookupOptionNightlyRates,
  isGroupTour,
  autoDoubleMix,
  autoTripleMix,
  mixCoversPax,
  mixLabel,
  computeGroupOption,
  getQueryPricingPaxRange,
  deriveTourTypeFromPricingPax,
  type OptionTotals,
  type PersonOptionTotal,
  type GroupOptionTotals,
} from "@/lib/wizard/calc";
import { computeScenario } from "@/lib/wizard/scenario";
import { buildLandPart } from "@/lib/wizard/costsheet";
import { isRoutingReady, validateQuoteForFinalization } from "@/lib/wizard/validation";
import { withBrochureSaveStage, withVerifiedFinalPricing } from "@/lib/brochure-save-stage";
// EMP_BROCHURE_STAGE_AND_NO_DUPLICATE_V1
import { BROCHURE_GATEWAYS } from "@/lib/wizard/brochure-gateways";
import { brochureToday, brochureSeasonForRange, brochureSellingValidityError } from "@/lib/wizard/brochure-validation";

import { findRatePlan, availableMealPlans } from "@/lib/wizard/rate-lookup";
import { defaultsForCategory } from "@/lib/wizard/category-defaults";
import { getSavedQuote, saveBrochureQuote, saveQuote as persistQuote, type SavedQuote } from "@/lib/quotes-store";
import { persistAuthoritativeBrochureVersion } from "@/lib/portal-publication";
import { createBrochureFromQuote, savedBrochureCostingEligibility } from "@/lib/brochures-store";
import { buildCostingVersionSnapshot } from "@/lib/wizard/build-saved-quote";
import { getQueryQuotationDraft, upsertQueryQuotationDraft } from "@/lib/crm/store";
import { finalizeQuotationVersion } from "@/lib/crm/crm-remote";
import { useAccessProfile, useAccessibleQueries } from "@/lib/crm/access";
import type { CrmQuery } from "@/lib/crm/types";

import { setActiveWizard } from "@/lib/wizard/active-wizard";
import { QuoteViewerDialog } from "@/components/QuoteViewerDialog";
import { QuickAddHotelDialog } from "@/components/QuickAddHotelDialog";
import { AgentFormDialog } from "@/components/AgentFormDialog";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import { uid, CustomAdd, NumericStepper } from "@/components/quotation/shared";
import { Step10 } from "@/components/quotation/steps/StepTransport";
import { Step11 } from "@/components/quotation/steps/StepActivities";
import { Step12 } from "@/components/quotation/steps/StepEntrances";
import { Step13 } from "@/components/quotation/steps/StepGuide";
import { Step14 } from "@/components/quotation/steps/StepMisc";
import { Step15 } from "@/components/quotation/steps/StepHotels";
import { LandApprovedPreview } from "@/components/quotation/LandApprovedPreview";
import { Step16 } from "@/components/quotation/steps/StepCosting";
import { CustomerQuotationPreview } from "@/components/quotation/CustomerQuotationPreview";
import { DynamicAccommodationDiagnostic } from "@/components/quotation/DynamicAccommodationDiagnostic";
import { QuotationReviewRequestDialog } from "@/components/quotation/QuotationReviewRequestDialog";

import { StepMeals } from "@/components/quotation/steps/StepMeals";
import "@/components/quotation/brochure-layout.css";
import { MarkupGstSettings } from "@/components/quotation/MarkupGstSettings";
import {
  QUERY_FOR_OPTIONS,
  getQuotationScope,
  nextQuotationStep,
  normalizeQueryFor,
  previousQuotationStep,
  resolveQuotationStep,
  type QueryFor,
} from "@/lib/query-for";
import { mapQueryToQuotationTravellers } from "@/lib/wizard/query-quotation-map";

export const Route = createFileRoute("/_authenticated/costing")({
  head: () => ({ meta: [{ title: "New Quotation — MP Tourism Hub" }] }),
  validateSearch: (
    s: Record<string, unknown>,
  ): { id?: string; queryId?: string; programId?: string; step?: number } => ({
    id: typeof s.id === "string" ? s.id : undefined,
    queryId: typeof s.queryId === "string" ? s.queryId : undefined,
    programId: typeof s.programId === "string" ? s.programId : undefined,
    step: Number(s.step) === 5 ? 5 : undefined,
  }),
  component: () => <WizardPage workflowMode="quotation" />,
});

// ============================================================
// Step definitions — Room Allocation now lives inside Hotels → 15 steps
// ============================================================
const STEPS: { n: number; label: string; subs?: string[] }[] = [
  { n: 1, label: "Type" },
  { n: 2, label: "Who" },
  { n: 3, label: "Trip Basics" },
  { n: 4, label: "Program" },
  { n: 5, label: "Routing" },
  { n: 6, label: "Commercial Setup" },
  {
    n: 7,
    label: "Land Part",
    subs: ["Transport", "Miscellaneous", "Entrances", "Guides", "Activities / Experiences"],
  },
  { n: 8, label: "Accommodation Part", subs: ["Hotels", "Meals"] },
  { n: 9, label: "Costing" },
  { n: 10, label: "Preview & Save" },
];

const FLOW_GROUPS = [
  {
    label: "Quote Setup",
    description: "Quotation type and recipient",
    steps: [1, 2],
  },
  {
    label: "Trip Brief",
    description: "Travellers, dates and travel",
    steps: [3],
  },
  {
    label: "Program & Routing",
    description: "Programme selection and day plan",
    steps: [4, 5],
  },
  {
    label: "Services & Stay",
    description: "Land services, hotels and meals",
    steps: [6, 7, 8],
  },
  {
    label: "Review & Generate",
    description: "Internal costing and customer-facing preview",
    steps: [9, 10],
  },
] as const;

/** Brochure departure ex-points (Ex-City list) */
const BROCHURE_EX_CITIES = BROCHURE_GATEWAYS.map((city) => `Ex-${city}`);

const CATEGORY_TAGS = [
  "Wildlife",
  "Heritage",
  "Pilgrimage",
  "Adventure",
  "Beach",
  "Hill Station",
  "Cultural",
  "Corporate",
  "Honeymoon",
  "Family",
];
/** Major Indian cities available for "Guest Travelling From" */
const INDIAN_CITIES = [
  "Agra",
  "Ahmedabad",
  "Ajmer",
  "Amritsar",
  "Aurangabad",
  "Bengaluru",
  "Bhopal",
  "Bhubaneswar",
  "Chandigarh",
  "Chennai",
  "Coimbatore",
  "Dehradun",
  "Delhi",
  "Gangtok",
  "Goa",
  "Guwahati",
  "Gwalior",
  "Hyderabad",
  "Indore",
  "Jabalpur",
  "Jaipur",
  "Jaisalmer",
  "Jammu",
  "Jodhpur",
  "Kanpur",
  "Khajuraho",
  "Kochi",
  "Kolkata",
  "Leh",
  "Lucknow",
  "Ludhiana",
  "Madurai",
  "Mangalore",
  "Mumbai",
  "Mysuru",
  "Nagpur",
  "Nashik",
  "Patna",
  "Puducherry",
  "Pune",
  "Raipur",
  "Ranchi",
  "Rishikesh",
  "Shimla",
  "Siliguri",
  "Srinagar",
  "Surat",
  "Thiruvananthapuram",
  "Tiruchirappalli",
  "Udaipur",
  "Ujjain",
  "Vadodara",
  "Varanasi",
  "Vijayawada",
  "Visakhapatnam",
].sort();

const INTERNATIONAL_CITIES = [
  "Abu Dhabi",
  "Amsterdam",
  "Auckland",
  "Bangkok",
  "Barcelona",
  "Beijing",
  "Berlin",
  "Cape Town",
  "Colombo",
  "Dhaka",
  "Doha",
  "Dubai",
  "Frankfurt",
  "Hong Kong",
  "Istanbul",
  "Jakarta",
  "Johannesburg",
  "Kathmandu",
  "Kuala Lumpur",
  "Kuwait City",
  "London",
  "Los Angeles",
  "Male",
  "Manila",
  "Melbourne",
  "Moscow",
  "Muscat",
  "New York",
  "Paris",
  "Riyadh",
  "Rome",
  "San Francisco",
  "Seoul",
  "Shanghai",
  "Singapore",
  "Sydney",
  "Tokyo",
  "Toronto",
  "Vancouver",
  "Vienna",
  "Zurich",
].sort();

// ============================================================
// Root
// ============================================================
function syncLinkedQueryPaxRange(draft: QuoteDraft, linkedQuery?: CrmQuery): QuoteDraft {
  // Legacy Brochure drafts may retain a historic query link, but their
  // Programme/routing/range identity must never be hydrated from CRM.
  if (draft.query_type === "Brochure") return draft;
  if (!draft.linked_query_id) return draft;
  // A persisted explicit mode is authoritative; do not overwrite a user's
  // deliberate Exact selection from the linked Query during reload.
  if (draft.pax_mode === "exact") return draft;
  const validRangeBounds =
    draft.pax_mode === "range" &&
    Number.isInteger(draft.pax_min) &&
    Number.isInteger(draft.pax_max) &&
    (draft.pax_min ?? 0) >= 1 &&
    (draft.pax_max ?? 0) >= (draft.pax_min ?? 0);
  const existingRange = draft.pax_range && draft.pax_range !== "auto" ? draft.pax_range.trim() : "";
  const defaultBoundsPlaceholder = draft.pax_min === 1 && draft.pax_max === 40 && !existingRange;
  if (validRangeBounds && !defaultBoundsPlaceholder) return draft;
  if (!linkedQuery) return draft;
  const range = getQueryPricingPaxRange(linkedQuery);
  if (!range) return draft;

  if (existingRange) return draft;

  const nextRange = `${range.min}-${range.max}`;
  if (draft.pax_range === nextRange && draft.pax_min === range.min && draft.pax_max === range.max) {
    return draft;
  }

  return {
    ...draft,
    pax_mode: "range",
    pax_min: range.min,
    pax_max: range.max,
    pax_range: nextRange,
  };
}

function quotationOperationDiagnostic(operation: string, error: unknown) {
  const detail = error && typeof error === "object" ? (error as Record<string, unknown>) : {};
  const status = typeof detail.status === "number" ? detail.status : undefined;
  const code = typeof detail.code === "string" ? detail.code : undefined;
  const rawMessage = error instanceof Error ? error.message : "The request could not be completed.";
  const kind =
    status === 401 || status === 403 || code === "42501"
      ? "permission"
      : status === 400 || status === 409 || code === "23505"
        ? "validation"
        : status || code
          ? "service"
          : "frontend/runtime";
  const reference = [status ? `HTTP ${status}` : "", code ? `code ${code}` : ""]
    .filter(Boolean)
    .join(", ");
  return `Quotation Builder · ${operation} failed (${kind}${reference ? `, ${reference}` : ""}). ${rawMessage}`;
}

export function WizardPage({ workflowMode = "quotation" }: { workflowMode?: "quotation" | "brochure" }) {
  const draft = useDraft();
  const dbData = useDB();
  const user = useAuth();
  const access = useAccessProfile();
  const accessibleQueries = useAccessibleQueries();
  const search = useRouterState({
    select: (state) => state.location.search as { id?: string; queryId?: string; programId?: string; step?: number },
  });
  const navigate = useNavigate();

  const [showBanner, setShowBanner] = useState(false);
  const [initialized, setInitialized] = useState(false);
  const [currentDraftId, setCurrentDraftId] = useState<string | null>(null);
  const [savedQuote, setSavedQuote] = useState<SavedQuote | null>(null);
  const [isFinalizing, setIsFinalizing] = useState(false);
  const [isDraftSaving, setIsDraftSaving] = useState(false);
  const saveInFlightRef = useRef(false);
  const routingSaveInFlightRef = useRef(false);
  const [lastSavedDraftFingerprint, setLastSavedDraftFingerprint] = useState<string | null>(null);
  const [reviewDraft, setReviewDraft] = useState<DraftRecord | null>(null);
  const stageRef = useRef<HTMLElement>(null);
  const [isFocusMode, setIsFocusMode] = useState(false);
  const [sub, setSub] = useState(0);
  const startNewDraft = () => {
    if (workflowMode !== "brochure") {
      initDraft();
      return;
    }
    const next = emptyDraft();
    writeDraft({
      ...next,
      query_type: "Brochure",
      query_for: "Package",
      commercial_mode: "package",
      has_dates: false,
      tour_type: "Brochure",
      brochure: { ...next.brochure, tour_type: "Brochure" },
    });
  };
  const scope = useMemo(
    () => getQuotationScope(draft?.query_for, draft?.commercial_mode),
    [draft?.query_for, draft?.commercial_mode],
  );
  const workflowSteps = scope.workflowSteps;
  const workflowStepSet = new Set<number>(workflowSteps);
  const step = resolveQuotationStep(draft?.step ?? 1, workflowSteps);
  const visibleSteps = workflowSteps.map((stepNumber) =>
    stepNumber === 8 && scope.mealsPart && !scope.accommodationPart
      ? { n: 8, label: "Meals", subs: undefined }
      : workflowMode === "brochure" && stepNumber === 2
        ? { ...STEPS[stepNumber - 1], label: "Program" }
        : workflowMode === "brochure" && stepNumber === 4
          ? { ...STEPS[stepNumber - 1], label: "Program Review" }
      : STEPS[stepNumber - 1],
  );
  const currentStepLabel =
    visibleSteps.find((item) => item.n === step)?.label ?? STEPS[step - 1].label;
  const visibleFlowGroups = FLOW_GROUPS.map((group) => ({
    ...group,
    label: workflowMode === "brochure" && group.label === "Quote Setup" ? "Brochure setup" : !scope.program && group.label === "Program & Routing" ? "Routing" : group.label,
    description:
      workflowMode === "brochure" && group.label === "Quote Setup" ? "Choose a programme and category" :
      workflowMode === "brochure" && group.label === "Review & Generate" ? "Check rates and save pricing" :
      !scope.program && group.label === "Program & Routing"
        ? "Overnight cities and day-by-day itinerary"
        : group.description,
    steps: group.steps.filter((stepNumber) => workflowStepSet.has(stepNumber)),
  })).filter((group) => group.steps.length > 0);
  const stepPosition = workflowSteps.findIndex((candidate) => candidate === step) + 1;
  const lastSection = useRef("");
  useEffect(() => {
    if (!draft || workflowMode !== "brochure") return;
    const key = step + "/" + sub;
    if (lastSection.current && lastSection.current !== key) {
      stageRef.current?.focus({ preventScroll: true });
      stageRef.current?.scrollIntoView({ block: "start", behavior: "instant" });
      const rail = stageRef.current?.closest(".brochure-workspace")?.querySelector(".brochure-rail > div");
      const active = rail?.querySelector('[aria-current="step"]');
      if (rail && active) {
        rail.scrollLeft += active.getBoundingClientRect().left - rail.getBoundingClientRect().left
          - (rail.clientWidth - active.clientWidth) / 2;
      }
    }
    lastSection.current = key;
  }, [step, sub, workflowMode, Boolean(draft)]);
  const activeDraftRecord = currentDraftId ? getDraft(currentDraftId) : null;
  const reachedThroughStep = draft ? completedStepForScope(activeDraftRecord, draft) : step;
  const reachedPosition = workflowSteps.reduce(
    (lastReached, workflowStep, index) =>
      workflowStep <= reachedThroughStep ? index : lastReached,
    -1,
  );
  const persistedScopeChanged = Boolean(
    draft &&
    activeDraftRecord &&
    getQuotationScope(
      activeDraftRecord.wizard_state.query_for,
      activeDraftRecord.wizard_state.commercial_mode,
    ).queryFor !== scope.queryFor,
  );
  const finalizationReview = useMemo(
    () => (draft ? validateQuoteForFinalization(draft, dbData) : null),
    [draft, dbData],
  );
  const linkedQuery =
    draft?.query_type !== "Brochure" && draft?.linked_query_id
      ? accessibleQueries.find(
          (query) => query.query_id === draft.linked_query_id || query.id === draft.linked_query_id,
        )
      : undefined;
  const programmes = usePrograms();
  const duplicateProgramme =
    draft?.program_mode === "new" && draft.new_program_name?.trim()
      ? programmes.find(
          (program) =>
            program.name.trim().toLocaleLowerCase() ===
            draft.new_program_name?.trim().toLocaleLowerCase(),
        )
      : undefined;
  const draftFingerprint = (value: QuoteDraft) =>
    JSON.stringify({ ...value, updated_at: undefined, emp_brochure_save_stage: undefined, emp_final_pricing_snapshot: undefined });
  const currentDraftFingerprint = draft ? draftFingerprint(draft) : "";
  const lastPersistedDraftFingerprint = activeDraftRecord
    ? draftFingerprint(activeDraftRecord.wizard_state)
    : null;
  const hasUnsavedDraftChanges = Boolean(
    draft && (!activeDraftRecord || lastPersistedDraftFingerprint !== currentDraftFingerprint),
  );
  const latestSavedDraft = linkedQuery?.costing_versions
    ?.slice()
    .sort((left, right) => right.version - left.version)[0]?.quote.draft_snapshot;
  const unchangedFromSavedVersion = Boolean(
    draft &&
    (lastSavedDraftFingerprint === currentDraftFingerprint ||
      (latestSavedDraft && draftFingerprint(latestSavedDraft) === currentDraftFingerprint)),
  );
  const costingWarnings = [
    ...(finalizationReview?.blockers.map((item) => `${item.section}: ${item.message}`) ?? []),
    ...(duplicateProgramme
      ? [
          `Programme: “${duplicateProgramme.name}” already exists (${duplicateProgramme.code}). Select that Programme or enter a unique name; a duplicate will not be created.`,
        ]
      : []),
  ];
  const isBrochure = draft?.query_type === "Brochure";
  const brochureValidityError = draft ? brochureSellingValidityError(draft) : undefined;
  const finalizationBlockers = isBrochure
    ? [
        ...(!draft?.program_id
          ? ["Programme: Select a canonical Programme before saving a Brochure pricing snapshot."]
          : []),
        // V121: This exact Brochure draft may already have a LOCAL immutable
        // snapshot while the protected CRM Cloud receipt is still missing.
        // Let Step 10 retry: saveBrochureQuote and createBrochureFromQuote
        // reuse their exact source ID/content. The server still has to return
        // the matching Brochure ID and a valid SHA-256 before marking Final.
        // Never bypass review blockers or permit an unverified Portal Push.
        ...(brochureValidityError ? [brochureValidityError] : []),
        ...(finalizationReview?.blockers.map((item) => `${item.section}: ${item.message}`) ?? []),
      ]
    : [
        ...(!access.employee
          ? [
              "Permission: An active linked CRM employee is required to save an official costing version.",
            ]
          : []),
        ...(!draft?.linked_query_id
          ? ["Linked Query: Link this quotation to a CRM Query before saving a costing version."]
          : []),
        ...(draft?.linked_query_id && !linkedQuery
          ? [
              "Linked Query: The canonical CRM Query record could not be resolved. Refresh and try again.",
            ]
          : []),
        ...(unchangedFromSavedVersion
          ? [
              "Snapshot: This exact costing is already saved. Change the draft before creating the next version.",
            ]
          : []),
      ];
  const canFinalize = step === 10 && finalizationBlockers.length === 0;
  const nextOfficialVersion = linkedQuery
    ? Math.max(0, ...(linkedQuery.costing_versions ?? []).map((item) => item.version)) + 1
    : draft?.intended_version || 1;

  useEffect(() => {
    if (!draft) return;
    const firstUnreachedPosition = workflowSteps.findIndex(
      (workflowStep) => workflowStep > reachedThroughStep,
    );
    const rewindForNewScope =
      persistedScopeChanged &&
      firstUnreachedPosition >= 0 &&
      stepPosition - 1 > firstUnreachedPosition;
    const safeStep = rewindForNewScope ? workflowSteps[firstUnreachedPosition] : step;
    if (draft.step === safeStep) return;
    writeDraft({ ...draft, step: safeStep });
    setSub(0);
  }, [draft, step, stepPosition, workflowSteps, reachedThroughStep, persistedScopeChanged]);

  // Drafts created before the authoritative Trip Basics synchronization may
  // contain stale stored routing dates. Reconcile them once from day identity
  // without touching cities, services, hotel selections, or allocations.
  useEffect(() => {
    if (!draft) return;
    const synchronized = synchronizeRoutingDates(draft);
    if (synchronized !== draft) writeDraft(synchronized);
  }, [draft]);

  useEffect(() => {
    if (initialized) return;
    migrateLegacyDraft();
    if (search.programId && workflowMode === "brochure") {
      const programme = getPrograms().find((candidate) => candidate.id === search.programId);
      if (!programme) {
        toast.error("The selected Programme Master record is no longer available.");
      } else {
        const cityIdForName = (name: string | null | undefined) =>
          name
            ? dbData.cities.find(
                (city) => city.name.toLocaleLowerCase() === name.toLocaleLowerCase(),
              )?.id || ""
            : "";
        writeDraft(brochureDraftFromProgramme(programme, cityIdForName));
        setCurrentDraftId(null);
        setInitialized(true);
        return;
      }
    }
    if (search.queryId && workflowMode === "quotation") {
      const query = accessibleQueries.find(
        (candidate) => candidate.query_id === search.queryId || candidate.id === search.queryId,
      );
      if (query) {
        const next = emptyDraft();
        const start = query.travel_start ? new Date(query.travel_start) : null;
        const end = query.travel_end ? new Date(query.travel_end) : null;
        const nights =
          start && end && Number.isFinite(start.getTime()) && Number.isFinite(end.getTime())
            ? Math.max(1, Math.round((end.getTime() - start.getTime()) / 86_400_000))
            : next.nights;
        const isB2B = /b2b|partner|agent/i.test(`${query.lead_source} ${query.market}`);
        const isGroup = /git|group/i.test(`${query.enquiry_type} ${query.travel_type}`);
        const linkedRange = getQueryPricingPaxRange(query);
        const travellerBasics = mapQueryToQuotationTravellers(query);
        const nextDraft: QuoteDraft = {
          ...next,
          linked_query_id: query.query_id,
          linked_query_name: query.customer,
          query_for: normalizeQueryFor(query.requirement),
          commercial_mode:
            normalizeQueryFor(query.requirement) === "Accommodation Part"
              ? "accommodation_only"
              : normalizeQueryFor(query.requirement) === "Land Part"
                ? "transport_only"
                : "package",
          query_type: (isB2B ? "B2B" : "B2C") as QueryType,
          tour_type: isGroup ? "GIT" : "FIT",
          agent: isB2B
            ? {
                agent_id: query.agent_id,
                name: query.contact_person,
                agency: query.customer,
                phone: query.mobile,
                email: query.email,
              }
            : next.agent,
          guest: !isB2B
            ? {
                name: query.contact_person || query.customer,
                phone: query.mobile,
                email: query.email,
                city: "",
              }
            : next.guest,
          start_date: query.travel_start || next.start_date,
          nights,
          program_mode: query.program_id ? "existing" : "new",
          program_id: query.program_id,
          program_code: query.program_id,
          program_name: query.program_name || query.destination,
          ...travellerBasics,
          pax_min: linkedRange?.min ?? travellerBasics.pax_min,
          pax_max: linkedRange?.max ?? travellerBasics.pax_max,
          pax_range: linkedRange ? `${linkedRange.min}-${linkedRange.max}` : "auto",
          departure_city: query.tour_start_city || next.departure_city,
          tour_start_city: query.tour_start_city || next.tour_start_city,
          tour_end_city: query.tour_end_city || next.tour_end_city,
          pax_mode: linkedRange ? "range" : travellerBasics.pax_mode,
          traveler_type:
            query.traveler_type ?? (/inbound/i.test(query.market) ? "foreign" : "indian"),
        };
        writeDraft(nextDraft);
        setInitialized(true);
        return;
      }
    }
    if (search.id) {
      const rec = getDraft(search.id);
      if (rec) {
        if ((rec.wizard_state.query_type === "Brochure") !== (workflowMode === "brochure")) {
          toast.error(
            rec.wizard_state.query_type === "Brochure"
              ? "This is a Brochure draft. Open it from Draft Brochures."
              : "This is a quotation draft. Open it from Draft Quotations.",
          );
          navigate({ to: rec.wizard_state.query_type === "Brochure" ? "/brochures/drafts" : "/drafts" });
          setInitialized(true);
          return;
        }
        const synced = syncLinkedQueryPaxRange(
          rec.wizard_state,
          accessibleQueries.find(
            (query) =>
              query.query_id === rec.wizard_state.linked_query_id ||
              query.id === rec.wizard_state.linked_query_id,
          ),
        );
        writeDraft(search.step === 5 ? { ...synced, step: 5 } : synced);
        setCurrentDraftId(rec.id);
        setInitialized(true);
        return;
      }
      const cloudDraft = getQueryQuotationDraft(search.id);
      if (cloudDraft) {
        if (workflowMode === "brochure" || cloudDraft.draft_data.query_type === "Brochure") {
          toast.error("This draft belongs to the other costing workspace.");
          navigate({ to: cloudDraft.draft_data.query_type === "Brochure" ? "/brochures/drafts" : "/drafts" });
          setInitialized(true);
          return;
        }
        const synced = syncLinkedQueryPaxRange(
          cloudDraft.draft_data,
          accessibleQueries.find(
            (query) =>
              query.query_id === cloudDraft.draft_data.linked_query_id ||
              query.id === cloudDraft.draft_data.linked_query_id,
          ),
        );
        const resumed = search.step === 5 ? { ...synced, step: 5 } : synced;
        writeDraft(resumed);
        upsertDraft(resumed, cloudDraft.id, cloudDraft.draft_name);
        setCurrentDraftId(cloudDraft.id);
        setInitialized(true);
        return;
      }
    }
    const existing = draft || loadDraft();
    if (existing && (existing.query_type === "Brochure") === (workflowMode === "brochure")) {
      const hydrated = syncLinkedQueryPaxRange(
        existing,
        accessibleQueries.find(
          (query) =>
            query.query_id === existing.linked_query_id || query.id === existing.linked_query_id,
        ),
      );
      if (hydrated !== existing) writeDraft(hydrated);
      setShowBanner(true);
    } else {
      const next = emptyDraft();
      if (workflowMode === "brochure") {
        writeDraft({
          ...next,
          query_type: "Brochure",
          query_for: "Package",
          commercial_mode: "package",
          has_dates: false,
          tour_type: "Brochure",
          brochure: { ...next.brochure, tour_type: "Brochure" },
        });
      } else startNewDraft();
    }
    setInitialized(true);
  }, [
    initialized,
    search.id,
    search.queryId,
    search.programId,
    search.step,
    draft,
    accessibleQueries,
    workflowMode,
    dbData.cities,
    startNewDraft,
  ]);

  useEffect(() => {
    if (!draft) return;
    if (step <= 1) {
      setActiveWizard(null);
      return;
    }
    setActiveWizard({
      draftId: currentDraftId,
      workflowMode,
      programName:
        draft.program_name ||
        (draft.query_type === "B2B"
          ? draft.agent.name
          : draft.query_type === "B2C"
            ? draft.guest.name
            : draft.brochure.theme) ||
        "Untitled",
      step,
      savedAt: draft.updated_at,
    });
  }, [draft, currentDraftId, step, workflowMode]);

  // Keep a resumable named draft in sync after the recipient is known. The
  // generated quote is written separately and is never used as an editable draft.
  useEffect(() => {
    if (!initialized || !draft || (step < 2 && !currentDraftId) || (draft.query_type === "Brochure" && !draft.program_id && !currentDraftId)) return;
    const timer = window.setTimeout(() => {
      const state = draft.step === step ? draft : { ...draft, step };
      let id: string;
      try {
        id = upsertDraft(state, currentDraftId ?? undefined);
        if (!currentDraftId) setCurrentDraftId(id);
      } catch (error) {
        console.warn("Background draft save failed", error);
        return;
      }
      const employee = access.employee;
      if (state.query_type !== "Brochure" && state.linked_query_id && employee) {
        const existing = getQueryQuotationDraft(id);
        upsertQueryQuotationDraft(state.linked_query_id, {
          id,
          lineage_id: existing?.lineage_id,
          based_on_version_id: state.revision_of_quote_id,
          based_on_version_number: state.intended_version
            ? Math.max(1, state.intended_version - 1)
            : undefined,
          draft_name: existing?.draft_name || state.program_name || "Quotation draft",
          draft_data: state,
          created_by_employee_id: existing?.created_by_employee_id || employee.id,
          created_by_name: existing?.created_by_name || employee.name,
          created_by_role: existing?.created_by_role || employee.role,
          last_edited_by_employee_id: employee.id,
          last_edited_by_name: employee.name,
          last_edited_by_role: employee.role,
          created_at: existing?.created_at,
        });
      }
    }, 650);
    return () => window.clearTimeout(timer);
  }, [draft, initialized, currentDraftId, step, access.employee]);

  if (!draft) {
    return (
      <div className="p-8">
        <Button onClick={startNewDraft}>Start {workflowMode === "brochure" ? "Brochure Costing" : "Quotation"}</Button>
      </div>
    );
  }

  const set = (patch: Partial<QuoteDraft>) => {
    const current = loadDraft() ?? draft;
    const customizedRoutingFields: (keyof QuoteDraft)[] = [
      "new_program_name",
      "new_program_code",
      "program_name",
      "program_code",
      "program_id",
      "categories",
      "tour_start_city",
      "tour_end_city",
      "departure_city",
      "nights",
      "routing",
    ];
    const customizedRoutingChanged = Boolean(
      current.customized_routing_saved &&
        customizedRoutingFields.some(
          (key) => patch[key] !== undefined && JSON.stringify(patch[key]) !== JSON.stringify(current[key]),
        ),
    );
    const next = {
      ...current,
      ...patch,
      // Any actual brochure content edit moves a previously Final costing back to Draft.
      ...(current.query_type === "Brochure" &&
          (current as QuoteDraft & {emp_brochure_save_stage?: string}).emp_brochure_save_stage === "final" &&
          Object.keys(patch).some(key => key !== "step" && key !== "updated_at")
        ? {emp_brochure_save_stage: "draft" as const, emp_final_pricing_snapshot: undefined} : {}),
      ...(customizedRoutingChanged && patch.customized_routing_saved !== true
        ? {
            customized_routing_saved: false,
            customized_routing_itinerary_id: undefined,
            program_id: undefined,
          }
        : {}),
    };
    const tripDatesChanged =
      (patch.start_date !== undefined && patch.start_date !== current.start_date) ||
      (patch.nights !== undefined && patch.nights !== current.nights) ||
      (patch.has_dates !== undefined && patch.has_dates !== current.has_dates);
    writeDraft(tripDatesChanged ? synchronizeRoutingDates(next) : next);
  };

  const canProceed = validate(draft, step);
  const continueBlocker = step === 5 && !canProceed ? routingStepError(draft) : undefined;
  const canNavigateTo = (targetStep: number) => {
    const targetPosition = workflowSteps.findIndex((workflowStep) => workflowStep === targetStep);
    if (targetPosition < 0) return false;
    const currentPosition = stepPosition - 1;
    return (
      targetPosition === currentPosition ||
      targetPosition <= reachedPosition ||
      (targetPosition === currentPosition + 1 && canProceed)
    );
  };

  const persistToDrafts = (nextState: QuoteDraft, opts?: { silent?: boolean; name?: string; id?: string }) => {
    flushDraftPersistence();
    const id = upsertDraft(nextState, opts?.id ?? currentDraftId ?? undefined, opts?.name);
    if (!getDraft(id)) throw new Error("Draft could not be verified after saving.");
    if (!currentDraftId) setCurrentDraftId(id);
    const employee = access.employee;
    if (nextState.query_type !== "Brochure" && nextState.linked_query_id && employee) {
      const existing = getQueryQuotationDraft(id);
      upsertQueryQuotationDraft(nextState.linked_query_id, {
        id,
        lineage_id: existing?.lineage_id,
        based_on_version_id: nextState.revision_of_quote_id,
        based_on_version_number: nextState.intended_version
          ? Math.max(1, nextState.intended_version - 1)
          : undefined,
        draft_name:
          opts?.name || existing?.draft_name || nextState.program_name || "Quotation draft",
        draft_data: nextState,
        created_by_employee_id: existing?.created_by_employee_id || employee.id,
        created_by_name: existing?.created_by_name || employee.name,
        created_by_role: existing?.created_by_role || employee.role,
        last_edited_by_employee_id: employee.id,
        last_edited_by_name: employee.name,
        last_edited_by_role: employee.role,
        created_at: existing?.created_at,
      });
    }
    if (!opts?.silent) {
      addNotification({
        kind: "info",
        category: "draft_saved",
        title: "Draft saved",
        message: `"${opts?.name || nextState.program_name || "Draft"}" saved. Resume anytime from Drafts.`,
        href: "/drafts",
      });
    }
    const storageNotice = getDraftStorageNotice();
    if (storageNotice && !opts?.silent) toast.warning(storageNotice);
    return id;
  };

  const saveCustomizedRouting = async () => {
    if (routingSaveInFlightRef.current || workflowMode !== "quotation") return;
    const latest = loadDraft() ?? draft;
    const errors = customizedRoutingSaveErrors(latest, dbData.cities, programmes);
    if (errors.length) {
      toast.error(errors.join(" "));
      return;
    }
    routingSaveInFlightRef.current = true;
    try {
      const code = (latest.new_program_code || latest.program_code || "").trim().toUpperCase();
      const name = (latest.new_program_name || latest.program_name || "").trim();
      if (!code || !name) throw new Error("Programme Code and Programme Name are required before saving a routing.");
      const cloudRoutings = await listCloudRoutings(true);
      resolveProgrammeForNewRouting(latest, getPrograms(), cloudRoutings);
      if (!window.confirm(`Save a new routing for ${name} (${code}) to Itinerary Master? This does not publish anything; existing quotations and routing snapshots remain unchanged.`)) return;
      const programmeIdentity = newProgrammeRoutingIdentity(latest);
      flushDraftPersistence();
      let sourceQuotationId =
        currentDraftId || `routing-${globalThis.crypto?.randomUUID?.() || Date.now().toString(36)}`;
      try {
        sourceQuotationId = persistToDrafts(latest, { silent: true, id: currentDraftId || undefined });
      } catch (cacheError) {
        console.warn("Routing save continuing without an optional draft-cache write.", cacheError);
        toast.warning("Draft cache is full; saving the routing to Itinerary Master continues.");
      }
      const result = await saveCustomizedRoutingToItineraryMaster(
        latest,
        dbData.cities,
        access.employee?.name || user?.name || "Quotation author",
        sourceQuotationId,
        programmeIdentity,
      );
      await setItineraryCloudSyncStatus(result.itinerary.id, "Local Saved");
      try {
        writeDraft(result.draft);
        const persistedDraftId = persistToDrafts(result.draft, {
          silent: true,
          id: sourceQuotationId,
          name: result.program.name,
        });
        const persistedDraft = getDraft(persistedDraftId);
        if (
          persistedDraft?.wizard_state.customized_routing_saved !== true ||
          persistedDraft.wizard_state.program_id !== result.program.id
        ) {
          throw new Error("The quotation’s saved Programme association could not be verified.");
        }
      } catch (error) {
        const message = error instanceof Error ? error.message : "Local quotation linkage could not be verified.";
        throw new Error(`Local Saved · Quotation association failed; CRM Cloud sync was not attempted: ${message}`);
      }
      try {
        await syncRoutingToCloud(result.itinerary, undefined, true);
        await setItineraryCloudSyncStatus(result.itinerary.id, "Cloud Synced");
      } catch (error) {
        // Local routing remains saved, but cannot be represented as shared
        // until the authenticated CRM Cloud readback has succeeded.
        const message = error instanceof Error ? error.message : "CRM Cloud did not confirm the routing.";
        await setItineraryCloudSyncStatus(result.itinerary.id, "Sync Failed", message);
        const syncFailure = new Error(`Local Saved · Sync Failed: ${message}`) as Error & { status?: number };
        const status = error && typeof error === "object" ? (error as { status?: unknown }).status : undefined;
        if (typeof status === "number") syncFailure.status = status;
        throw syncFailure;
      }
      toast.success(`Routing saved to Itinerary Master: ${result.program.name} · ${result.program.code}.`);
    } catch (error) {
      const diagnostic = quotationOperationDiagnostic("Step 5 · save routing to Itinerary Master", error);
      console.error(diagnostic);
      toast.error(diagnostic);
    } finally {
      routingSaveInFlightRef.current = false;
    }
  };

  const exportDraftBackup = () => {
    const latest = loadDraft() ?? draft;
    const filenamePart =
      (latest.program_name || "brochure-draft")
        .trim()
        .replace(/[^a-z0-9_-]+/gi, "-")
        .replace(/^-+|-+$/g, "") || "brochure-draft";
    const blob = new Blob([JSON.stringify(latest, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `${filenamePart}-backup.json`;
    link.click();
    URL.revokeObjectURL(url);
    toast.success("Brochure draft backup downloaded.");
  };

  const finalizeQuote = async () => {
    if (saveInFlightRef.current) return;
    saveInFlightRef.current = true;
    flushDraftPersistence();
    let latest = loadDraft() ?? draft;
    const review = validateQuoteForFinalization(latest, dbData);
    setIsFinalizing(true);
    try {
      const employee = access.employee;
      if (latest.query_type === "Brochure") {
        const validityError = brochureSellingValidityError(latest);
        if (validityError) throw new Error(validityError);
        if (!latest.program_id)
          throw new Error(
            "Select a canonical Programme before saving a Brochure pricing snapshot.",
          );
        const savedRoutingProgrammes = await listCloudRoutingProgrammes();
        if (!savedRoutingProgrammes.some((programme) => programme.id === latest.program_id))
          throw new Error(
            "The selected saved routing is no longer available in Itinerary Master. Re-select it in Step 2.",
          );
        if (!review.canFinalize)
          throw new Error(
            `Resolve Brochure finalisation blockers: ${review.blockers.map((item) => item.message).join(" ")}`,
          );
        const actor = employee?.name || user?.name || "Brochure author";
        const quoteDraftSnapshot = buildCostingVersionSnapshot(
          latest,
          dbData,
          actor,
          employee
            ? {
                employeeId: employee.id,
                authUserId: employee.auth_user_id,
                name: employee.name,
                role: employee.role,
              }
            : { employeeId: "local-brochure", name: actor, role: "Brochure author" },
          // The validation gate above already rejected blockers. Warnings are
          // non-blocking and must not downgrade the immutable final snapshot
          // to an in-progress costing before library eligibility is checked.
          [],
        );
        const eligibility = savedBrochureCostingEligibility(quoteDraftSnapshot);
        if (!eligibility.eligible) throw new Error(eligibility.reasons.join(" · "));
        const quote = await saveBrochureQuote(quoteDraftSnapshot);
        const brochure = await createBrochureFromQuote(
          quote,
          actor,
          latest.program_name || undefined,
          dbData.cities,
        );
        let authoritativeConfirmed = false;
        let cloudPersistenceError = "";
        try {
          await persistAuthoritativeBrochureVersion(brochure, quote);
          authoritativeConfirmed = true;
        } catch (error) {
          cloudPersistenceError = error instanceof Error ? error.message : "unknown error";
          // A locally generated reference matrix is not a server-confirmed Final.
          // Never label the CRM Cloud source Final if the source hash and version
          // were not acknowledged by the protected pricing persistence endpoint.
          toast.warning(`Final pricing NOT confirmed by CRM Cloud: ${cloudPersistenceError}. Local quote and rate rows are preserved for review and retry.`);
        }
        let draftPersistenceWarning = "";
        let editableDraftSaved = false;
        try {
          // The Final tab and its saved prices must travel together to other
          // CRM Cloud sessions. Never attach unconfirmed numbers as authoritative.
          const finalDraft = authoritativeConfirmed
            ? withVerifiedFinalPricing(latest, quote, brochure)
            : withBrochureSaveStage(latest, "draft");
          persistToDrafts(finalDraft, { silent: true, name: latest.program_name || "Brochure draft" });
          writeDraft(finalDraft);
          editableDraftSaved = true;
        } catch (error) {
          draftPersistenceWarning = error instanceof Error ? error.message : "The editable draft could not be refreshed.";
        }
        if (editableDraftSaved) setLastSavedDraftFingerprint(draftFingerprint(latest));
        if (!authoritativeConfirmed) {
          toast.error(`Final pricing is NOT server-confirmed; Portal Push stays blocked. Resolve Cloud persistence, then use Final again to retry the same saved quote/version. ${cloudPersistenceError}${draftPersistenceWarning ? ` Editable draft warning: ${draftPersistenceWarning}` : ""}`, { duration: 12000 });
          return;
        }
        toast.success(
          `Server-confirmed Final Brochure pricing snapshot V${brochure.version} saved under ${brochure.programme_name}. Original price rows are preserved.${draftPersistenceWarning ? ` Editable draft warning: ${draftPersistenceWarning}` : ""}`,
        );
        return;
      }
      if (!employee)
        throw new Error("An active linked CRM employee is required to save a costing version.");
      if (!latest.linked_query_id || !linkedQuery)
        throw new Error("The linked Query is unavailable or you no longer have access to it.");
      const warnings = [
        ...review.blockers.map((item) => `${item.section}: ${item.message}`),
        ...(duplicateProgramme
          ? [`Programme: “${duplicateProgramme.name}” already exists (${duplicateProgramme.code}).`]
          : []),
      ];
      let quote = buildCostingVersionSnapshot(
        latest,
        dbData,
        employee.name,
        {
          employeeId: employee.id,
          authUserId: employee.auth_user_id,
          name: employee.name,
          role: employee.role,
        },
        warnings,
      );
      const requestDraftId = persistToDrafts(latest, { silent: true });
      const version = await finalizeQuotationVersion(latest.linked_query_id, quote, requestDraftId);
      quote = version.quote;
      if (!getSavedQuote(quote.id)) persistQuote(quote);
      setLastSavedDraftFingerprint(draftFingerprint(latest));
      // Rotate only the idempotency key after confirmation. The editable draft
      // data and every unsynced selection remain active and unchanged.
      const continuationDraftId = upsertDraft(latest, undefined, latest.program_name || undefined);
      setCurrentDraftId(continuationDraftId);
      if (requestDraftId !== continuationDraftId) deleteDraft(requestDraftId);
      upsertQueryQuotationDraft(latest.linked_query_id, {
        id: continuationDraftId,
        based_on_version_id: quote.id,
        based_on_version_number: quote.version,
        draft_name: latest.program_name || "Quotation draft",
        draft_data: latest,
        created_by_employee_id: employee.id,
        created_by_name: employee.name,
        created_by_role: employee.role,
        last_edited_by_employee_id: employee.id,
        last_edited_by_name: employee.name,
        last_edited_by_role: employee.role,
      });
      setSavedQuote(quote);
      addNotification({
        kind: "success",
        category: "quote_saved",
        title: `Costing V${quote.version} saved`,
        message: `${quote.tour_title} · ${quote.status}`,
        href: `/queries/${linkedQuery?.query_id || latest.linked_query_id}`,
      });
      toast.success(`Costing V${quote.version} saved and confirmed by Supabase.`);
    } catch (error) {
      const diagnostic = quotationOperationDiagnostic("Step 10 · save costing version", error);
      console.error(diagnostic);
      toast.error(diagnostic);
    } finally {
      saveInFlightRef.current = false;
      setIsFinalizing(false);
    }
  };

  const go = (n: number, subIndex = 0) => {
    const targetPosition = workflowSteps.findIndex((candidate) => candidate === n);
    if (targetPosition < 0) return;
    if (!canNavigateTo(n)) return;
    const current = loadDraft() ?? draft;
    const next = { ...current, step: n };
    writeDraft(next);
    setSub(subIndex);
    if (targetPosition > stepPosition - 1 && n >= 3) {
      persistToDrafts(next, { silent: true });
    }
  };

  const subCount =
    step === 8 && scope.mealsPart && !scope.accommodationPart
      ? 0
      : (STEPS[step - 1]?.subs?.length ?? 0);
  const goNext = () => {
    if (subCount > 0 && sub < subCount - 1) {
      setSub(sub + 1);
      if (workflowMode !== "brochure") window.scrollTo({ top: 0, behavior: "smooth" });
      return;
    }
    const nextStep = nextQuotationStep(step, workflowSteps);
    if (nextStep !== step) go(nextStep);
  };
  const goBack = () => {
    if (subCount > 0 && sub > 0) {
      setSub(sub - 1);
      if (workflowMode !== "brochure") window.scrollTo({ top: 0, behavior: "smooth" });
      return;
    }
    const previousStep = previousQuotationStep(step, workflowSteps);
    if (previousStep === step) return;
    const prevSubs = STEPS[previousStep - 1]?.subs?.length ?? 0;
    go(previousStep, prevSubs > 0 ? prevSubs - 1 : 0);
  };

  const customerLabel =
    draft.query_type === "B2B"
      ? draft.agent.agency || draft.agent.name
      : draft.query_type === "B2C"
        ? draft.guest.name
        : draft.brochure.theme;
  const endDate = addDaysISO(draft.start_date, draft.nights);
  const dateLabel =
    draft.query_type === "Brochure"
      ? draft.has_dates === false
        ? `${draft.nights}N / ${draft.nights + 1}D · departure to be selected`
        : `${fmtDateShort(draft.start_date)} – ${fmtDateShort(endDate)}`
      : draft.has_dates === false
        ? `${draft.nights}N / ${draft.nights + 1}D · dates flexible`
        : `${fmtDateShort(draft.start_date)} – ${fmtDateShort(endDate)}`;
  const activeFlowGroup = visibleFlowGroups.find((group) =>
    group.steps.some((stepNumber) => stepNumber === step),
  );

  return (
    <div className="min-h-full bg-muted/20">
      {showBanner && draft.step > 1 && (
        <div className="bg-accent/10 border-b border-accent/30 px-6 py-2 flex items-center justify-between text-sm">
          <span>Resuming draft from {new Date(draft.updated_at).toLocaleString("en-IN")}.</span>
          <div className="flex flex-col gap-2 sm:flex-row">
            <Button size="sm" variant="ghost" onClick={() => setShowBanner(false)}>
              Continue
            </Button>
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                clearDraft();
                startNewDraft();
                setCurrentDraftId(null);
                setShowBanner(false);
              }}
            >
              Discard & start new
            </Button>
          </div>
        </div>
      )}

      <div className={isBrochure ? "brochure-workspace" : "max-w-[1800px] mx-auto p-4 lg:p-6 xl:p-8"}>
        <DynamicAccommodationDiagnostic draft={draft} />
        {/* Header */}
        <div className="flex flex-col gap-4 rounded-t-xl border border-b-0 bg-background px-5 py-4 xl:flex-row xl:items-center xl:justify-between">
          <div className="flex items-center gap-3">
            <div className="h-11 w-11 rounded-xl bg-primary flex items-center justify-center shadow-sm">
              <Calculator className="h-5 w-5 text-primary-foreground" />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="text-xl font-bold tracking-tight">{isBrochure ? "New Brochure Costing" : "Quotation Builder"}</h1>
                <Badge variant="outline" className="border-primary/20 bg-primary/5 text-primary">
                  Draft
                </Badge>
                {draft.linked_query_id && (
                  <Badge className="bg-emerald-50 text-emerald-700 hover:bg-emerald-50">
                    Linked · {draft.linked_query_id}
                  </Badge>
                )}
              </div>
              <p className="mt-0.5 truncate text-sm text-muted-foreground">
                {isBrochure ? (draft.program_name || "Choose a programme to start pricing") : customerLabel ||
                  draft.linked_query_name ||
                  "Start by selecting the quotation type and recipient"}
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="mr-1 hidden items-center gap-1.5 text-xs text-muted-foreground md:flex">
              {hasUnsavedDraftChanges ? <span className="size-2 rounded-full bg-amber-500" /> : <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />}
              {hasUnsavedDraftChanges
                ? "Unsaved changes"
                : `Saved ${new Date(
                    activeDraftRecord?.updated_at ?? draft.updated_at,
                  ).toLocaleTimeString("en-IN", {
                    hour: "2-digit",
                    minute: "2-digit",
                  })}`}
            </div>
            <Button
              variant="outline"
              size="sm"
              disabled={isDraftSaving}
              onClick={() => {
                if (isDraftSaving) return;
                setIsDraftSaving(true);
                try {
                  const latest = loadDraft() ?? draft;
                  const name =
                    window.prompt("Name this draft (optional):", draft.program_name || "") ||
                    undefined;
                  const savedDraft = withBrochureSaveStage(latest, "draft");
                  persistToDrafts(savedDraft, { name });
                  if (latest.query_type === "Brochure") writeDraft(savedDraft);
                  toast.success("Draft saved and available in Drafts.");
                } catch (error) {
                  const diagnostic = quotationOperationDiagnostic("save draft", error);
                  console.error(diagnostic);
                  toast.error(diagnostic);
                } finally {
                  setIsDraftSaving(false);
                }
              }}
            >
              <Save className="h-3.5 w-3.5 mr-1.5" /> Save Draft
            </Button>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                const message = currentDraftId
                  ? hasUnsavedDraftChanges
                    ? "Discard unsaved changes and exit? Your last saved draft will remain available in Drafts."
                    : null
                  : "Exit this unsaved quotation? It has not yet been saved in Drafts.";
                if (message && !confirm(message)) return;
                clearDraft();
                setActiveWizard(null);
                navigate({ to: workflowMode === "brochure" ? "/brochures/drafts" : "/drafts" });
              }}
            >
              <X className="h-3.5 w-3.5 mr-1.5" /> Discard
            </Button>
          </div>
        </div>
        <div className="brochure-context grid gap-px overflow-hidden rounded-b-xl border bg-border/60 shadow-sm sm:grid-cols-2 lg:grid-cols-4">
          <QuoteContextItem
            label="Current step"
            value={`${stepPosition}. ${currentStepLabel}`}
          />
          <QuoteContextItem
            label={draft.query_type === "Brochure" ? "Specific departure" : "Travel"}
            value={dateLabel}
          />
          <QuoteContextItem
            label="Travellers"
            value={
              draft.query_type === "Brochure"
                ? `${draft.pax_min || 0}–${draft.pax_max || 0} Pax · ${draft.tour_type || "—"}`
                : draft.pax_mode === "range"
                  ? `${draft.pax_min || 0}–${draft.pax_max || 0} Pax · ${draft.tour_type || "—"}`
                  : `${totalPax(draft)} Pax · ${draft.tour_type || "—"}`
            }
          />
          <QuoteContextItem label="Programme" value={draft.program_name || "Not selected yet"} />
          {draft.query_type === "Brochure" && (
            <QuoteContextItem
              label="Brochure validity"
              value={
                draft.brochure_validity_from && draft.brochure_validity_till
                  ? `${fmtDateShort(draft.brochure_validity_from)} - ${fmtDateShort(draft.brochure_validity_till)}`
                  : "Not set"
              }
            />
          )}
        </div>

        <div className={isBrochure ? "brochure-rail" : "mt-4 rounded-xl border bg-background px-3 py-2 xl:hidden"} hidden={isBrochure && isFocusMode}>
          <ProgressBar
            step={step}
            steps={visibleSteps}
            reachedThroughStep={reachedThroughStep}
            canProceed={canProceed}
            onJump={go}
          />
        </div>

        <div
          className={cn(
            "mt-5 grid items-start gap-5",
            isBrochure ? (isFocusMode || step >= 9 ? "brochure-grid brochure-wide" : "brochure-grid") : isFocusMode ? "grid-cols-[minmax(0,1fr)]" : "xl:grid-cols-[230px_minmax(0,1fr)_280px]",
          )}
        >
          {!isFocusMode && !isBrochure && (
            <QuotationNavigator
              step={step}
              steps={visibleSteps}
              groups={visibleFlowGroups}
              reachedThroughStep={reachedThroughStep}
              canProceed={canProceed}
              onJump={go}
            />
          )}

          <main
            ref={stageRef}
            tabIndex={isBrochure ? -1 : undefined}
            aria-label={isBrochure ? currentStepLabel : undefined}
            className={cn("min-w-0", workflowMode === "brochure" && "brochure-builder")}
            onWheelCapture={workflowMode === "brochure" ? (event) => {
              const input = document.activeElement;
              if (input instanceof HTMLInputElement && input.type === "number" && event.currentTarget.contains(input)) {
                input.blur();
              }
            } : undefined}
            onFocusCapture={workflowMode === "brochure" ? ({ target }) => {
              if (target instanceof HTMLInputElement && target.type === "number" && target.value === "0") {
                target.select();
              }
            } : undefined}
          >
            <Card className="card-elevated overflow-hidden">
              <div className="flex flex-col gap-2 border-b bg-gradient-to-r from-primary/[0.06] via-background to-background px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <div className="mb-1 text-[10px] font-bold uppercase tracking-[0.18em] text-primary">
                    {activeFlowGroup?.label || "Quotation workspace"}
                  </div>
                  <div className="text-sm font-semibold text-foreground">
                    Step {stepPosition} of {workflowSteps.length} · {currentStepLabel}
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <div className="text-xs text-muted-foreground">
                    {isBrochure ? (isDraftSaving ? "Saving…" : hasUnsavedDraftChanges ? "Unsaved changes" : "Draft saved") : "All changes are saved to the active draft"}
                  </div>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="h-8 w-8 shrink-0"
                    title={isFocusMode ? "Restore side panels" : "Expand quotation builder"}
                    aria-label={isFocusMode ? "Restore side panels" : "Expand quotation builder"}
                    onClick={() => setIsFocusMode((current) => !current)}
                  >
                    {isFocusMode ? (
                      <Minimize2 className="h-4 w-4" />
                    ) : (
                      <Maximize2 className="h-4 w-4" />
                    )}
                  </Button>
                </div>
              </div>
              <div className="p-4 sm:p-6">
                {isBrochure && step >= 9 && (
                  <div role="status" className="brochure-check" data-ready={!finalizationBlockers.length}>
                    <strong>{finalizationBlockers.length ? "Before finalising" : "Pricing checks passed"}</strong>
                    <span>{finalizationBlockers[0] || "Check the selling prices and validity before locking this version."}</span>
                  </div>
                )}
                <StepContent
                  draft={draft}
                  set={set}
                  workflowMode={workflowMode}
                  step={step}
                  sub={sub}
                  setSub={setSub}
                  canFinalize={canFinalize}
                  finalizeBlockers={finalizationBlockers}
                  costingWarnings={costingWarnings}
                  nextOfficialVersion={nextOfficialVersion}
                  isFinalizing={isFinalizing}
                  onFinalize={finalizeQuote}
                  onSaveCustomizedRouting={saveCustomizedRouting}
                  onSaveDraft={() => {
                    try {
                      persistToDrafts(draft, { silent: false });
                      const storageNotice = getDraftStorageNotice();
                      toast.success(
                        storageNotice
                          ? "Brochure draft saved for this browser session."
                          : "Draft saved successfully.",
                      );
                    } catch (error) {
                      const diagnostic = quotationOperationDiagnostic("save draft", error);
                      console.error(diagnostic);
                      toast.error(diagnostic);
                    }
                  }}
                  onExportDraft={exportDraftBackup}
                  onRequestReview={() => {
                    const id = persistToDrafts(draft, { silent: true });
                    setReviewDraft(getDraft(id));
                  }}
                />
              </div>
            </Card>

            <div className="brochure-footer mt-4 flex items-center justify-between rounded-xl border bg-background p-3 shadow-sm">
              <Button variant="ghost" onClick={goBack} disabled={stepPosition === 1 && sub === 0}>
                <ChevronLeft className="h-4 w-4 mr-1" /> Back
              </Button>
              <div
                className={cn(
                  "hidden max-w-xl text-center text-xs sm:block",
                  continueBlocker ? "font-medium text-destructive" : "text-muted-foreground",
                )}
              >
                {continueBlocker ||
                  (subCount > 0
                    ? `${STEPS[step - 1].subs?.[sub] || currentStepLabel} · ${sub + 1} of ${subCount}`
                    : currentStepLabel)}
              </div>
              {stepPosition < workflowSteps.length || sub < subCount - 1 ? (
                <Button onClick={goNext} disabled={!canProceed}>
                  {isBrochure ? "Next · " + (STEPS[step - 1].subs?.[sub + 1] || visibleSteps[stepPosition]?.label || "Continue") : "Continue"} <ChevronRight className="h-4 w-4 ml-1" />
                </Button>
              ) : (
                <div className="text-xs font-medium text-emerald-700">
                  {isBrochure ? (canFinalize ? "Ready for review" : "Check pricing above") : "All sections available for review"}
                </div>
              )}
            </div>
          </main>

          {!isFocusMode && (
            <aside className={isBrochure ? "brochure-summary" : "hidden xl:block"}>
              <SummarySidebar draft={draft} />
            </aside>
          )}
        </div>
      </div>
      <QuoteViewerDialog
        quote={savedQuote}
        open={!!savedQuote}
        onClose={() => setSavedQuote(null)}
      />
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

function QuoteContextItem({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0 bg-background px-5 py-3">
      <div className="text-[10px] font-bold uppercase tracking-[0.14em] text-muted-foreground">
        {label}
      </div>
      <div className="mt-1 truncate text-sm font-semibold text-foreground" title={value}>
        {value}
      </div>
    </div>
  );
}

function QuotationNavigator({
  step,
  steps,
  groups,
  reachedThroughStep,
  canProceed,
  onJump,
}: {
  step: number;
  steps: { n: number; label: string; subs?: string[] }[];
  groups: { label: string; description: string; steps: readonly number[] }[];
  reachedThroughStep: number;
  canProceed: boolean;
  onJump: (n: number) => void;
}) {
  const activeIndex = steps.findIndex((item) => item.n === step);
  const stepPosition = activeIndex + 1;
  const reachedIndex = steps.reduce(
    (lastReached, item, index) => (item.n <= reachedThroughStep ? index : lastReached),
    -1,
  );
  return (
    <aside className="sticky top-4 hidden overflow-hidden rounded-xl border bg-background shadow-sm xl:block">
      <div className="border-b px-4 py-3">
        <div className="text-xs font-bold uppercase tracking-[0.14em] text-muted-foreground">
          Quotation flow
        </div>
        <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-muted">
          <div
            className="h-full rounded-full bg-primary transition-all"
            style={{ width: `${Math.max(4, (stepPosition / steps.length) * 100)}%` }}
          />
        </div>
        <div className="mt-1.5 text-[11px] text-muted-foreground">
          Step {stepPosition} of {steps.length}
        </div>
      </div>
      <nav className="space-y-1 p-2">
        {groups.map((group) => (
          <div key={group.label} className="rounded-lg px-1 py-1.5">
            <div className="px-2 pb-1">
              <div className="text-[11px] font-bold text-foreground">{group.label}</div>
              <div className="text-[9px] leading-4 text-muted-foreground">{group.description}</div>
            </div>
            <div className="space-y-0.5">
              {group.steps.map((stepNumber) => {
                const item = steps.find((candidate) => candidate.n === stepNumber)!;
                const itemIndex = steps.findIndex((candidate) => candidate.n === stepNumber);
                const done = itemIndex <= reachedIndex && itemIndex !== activeIndex;
                const active = step === stepNumber;
                const validNext = itemIndex === activeIndex + 1 && canProceed;
                const locked = !active && !done && !validNext;
                return (
                  <button
                    key={stepNumber}
                    type="button"
                    disabled={locked}
                    aria-current={active ? "step" : undefined}
                    onClick={() => {
                      if (locked) {
                        toast.info("Complete the current step before moving forward");
                        return;
                      }
                      if (active) {
                        window.scrollTo({ top: 0, behavior: "smooth" });
                        return;
                      }
                      onJump(stepNumber);
                    }}
                    className={cn(
                      "flex w-full items-center gap-2 rounded-md px-2 py-2 text-left transition",
                      active && "bg-primary text-primary-foreground shadow-sm",
                      done && "text-primary hover:bg-primary/5",
                      validNext && "cursor-pointer text-foreground hover:bg-muted/50",
                      locked && "cursor-not-allowed text-muted-foreground/55",
                    )}
                  >
                    <span
                      className={cn(
                        "flex h-5 w-5 shrink-0 items-center justify-center rounded-full border text-[10px] font-bold",
                        active && "border-primary-foreground/40 bg-primary-foreground/10",
                        done && "border-primary/30 bg-primary/5",
                        locked && "border-muted-foreground/20",
                      )}
                    >
                      {done ? <Check className="h-3 w-3" /> : itemIndex + 1}
                    </span>
                    <span className="min-w-0 flex-1 truncate text-xs font-medium">
                      {item.label}
                    </span>
                    {item.subs && <span className="text-[9px] opacity-70">{item.subs.length}</span>}
                  </button>
                );
              })}
            </div>
          </div>
        ))}
      </nav>
    </aside>
  );
}

// ============================================================
// Progress bar
// ============================================================
function ProgressBar({
  step,
  steps,
  reachedThroughStep,
  canProceed,
  onJump,
}: {
  step: number;
  steps: { n: number; label: string; subs?: string[] }[];
  reachedThroughStep: number;
  canProceed: boolean;
  onJump: (n: number) => void;
}) {
  const activeIndex = steps.findIndex((item) => item.n === step);
  const reachedIndex = steps.reduce(
    (lastReached, item, index) => (item.n <= reachedThroughStep ? index : lastReached),
    -1,
  );
  return (
    <div className="overflow-x-auto">
      <div className="flex items-start gap-0 min-w-max py-2">
        {steps.map((s, i) => {
          const done = i <= reachedIndex && i !== activeIndex;
          const active = step === s.n;
          const validNext = i === activeIndex + 1 && canProceed;
          const locked = !active && !done && !validNext;
          const handleClick = () => {
            if (locked) {
              toast.info("Complete previous steps first");
              return;
            }
            if (active) {
              window.scrollTo({ top: 0, behavior: "smooth" });
              return;
            }
            onJump(s.n);
          };
          return (
            <div key={s.n} className="flex items-start">
              <button
                type="button"
                disabled={locked}
                aria-current={active ? "step" : undefined}
                onClick={handleClick}
                className={cn(
                  "flex flex-col items-center gap-1 min-w-[68px] group",
                  locked ? "cursor-not-allowed" : "cursor-pointer",
                )}
              >
                <div
                  className={cn(
                    "h-8 w-8 rounded-full flex items-center justify-center text-xs font-semibold border-2 transition-colors",
                    done &&
                      "bg-primary border-primary text-primary-foreground group-hover:brightness-110",
                    active && "bg-accent border-accent text-accent-foreground",
                    !done &&
                      !active &&
                      "bg-background border-muted-foreground/30 text-muted-foreground",
                  )}
                >
                  {done ? <Check className="h-4 w-4" /> : i + 1}
                </div>
                <span
                  className={cn(
                    "text-[10px] font-medium leading-tight text-center",
                    active ? "text-accent" : done ? "text-primary" : "text-muted-foreground",
                  )}
                >
                  {s.label}
                </span>
              </button>
              {i < steps.length - 1 && (
                <div
                  className={cn("h-[2px] w-4 mt-4", done ? "bg-primary" : "bg-muted-foreground/20")}
                />
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

// ============================================================
// Validation — updated step numbers (step 5 = Routing, step 12 = Hotels)
// ============================================================
function validate(d: QuoteDraft, step: number): boolean {
  switch (step) {
    case 1:
      return d.query_type !== null;
    case 2:
      if (d.query_type === "B2B") return !!d.agent.agent_id;
      if (d.query_type === "B2C") return !!d.guest.name;
      if (d.query_type === "Brochure") return !!d.program_id;
      return false;
    case 3: {
      const paxOk =
        d.query_type === "Brochure" || d.pax_mode === "range"
          ? (d.pax_min ?? 0) >= 1 && (d.pax_max ?? 0) >= (d.pax_min ?? 0)
          : d.adults + d.ss + d.children.length >= 1 &&
            d.children.every(
              (child) => child.age !== undefined && child.age >= 0 && child.age <= 17,
            );
      if (!paxOk) return false;
      if (!d.tour_start_city && !d.departure_city) return false;
      if (!d.tour_end_city) return false;
      if (d.nights < 1) return false;
      // Selling validity controls final publication, not movement through an
      // unfinished brochure draft. No-departure-date brochures never need a
      // fabricated travel date to review their saved routing.
      if (d.query_type === "Brochure") return true;
      if (!d.query_for) return false;
      if (d.has_dates === false) return true;
      return !!d.start_date;
    }
    case 4:
      return d.query_type === "Brochure"
        ? !!d.program_id
        : d.program_mode === "existing"
          ? !!d.program_id
          : d.categories.length > 0;
    case 5: {
      // Routing
      return isRoutingReady(d);
    }
    case 8: {
      // Accommodation Part — Hotels
      const A = d.hotel_options.find((o) => o.key === "A");
      if (!A) return !d.routing.some((route) => route.overnight);
      const bookedNights = accommodationNightsForOption(d.routing, A);
      return bookedNights.every((day) => Boolean(hotelSelectionForDay(A, day, true)));
    }
    default:
      return true;
  }
}

function routingStepError(draft: QuoteDraft): string {
  const tourDays = draft.routing.filter((day) => !(day.is_day_zero || day.day === 0));
  if (tourDays.length !== draft.nights + 1)
    return `Routing needs ${draft.nights + 1} touring days; ${tourDays.length} are defined.`;
  const overnight = tourDays.filter((day) => day.overnight);
  if (overnight.length !== draft.nights)
    return `Routing needs ${draft.nights} overnight rows; ${overnight.length} are defined.`;
  const missingCity = overnight.find((day) => !day.city_id);
  if (missingCity) return `Day ${missingCity.day}: select the required overnight city.`;
  return "Complete the required routing fields before continuing.";
}

// ============================================================
// Step router — maps slot → component (renumbered)
// ============================================================
export function StepContent({
  draft,
  set,
  workflowMode,
  step,
  sub,
  setSub,
  canFinalize,
  finalizeBlockers,
  costingWarnings,
  nextOfficialVersion,
  isFinalizing,
  onFinalize,
  onSaveCustomizedRouting,
  onSaveDraft,
  onExportDraft,
  onRequestReview,
}: {
  draft: QuoteDraft;
  set: (p: Partial<QuoteDraft>) => void;
  workflowMode: "quotation" | "brochure";
  step: number;
  sub: number;
  setSub: (n: number) => void;
  canFinalize: boolean;
  finalizeBlockers: string[];
  costingWarnings: string[];
  nextOfficialVersion: number;
  isFinalizing: boolean;
  onFinalize: () => void | Promise<void>;
  onSaveCustomizedRouting: () => void | Promise<void>;
  onSaveDraft: () => void | Promise<void>;
  onExportDraft: () => void;
  onRequestReview: () => void;
}) {
  const scope = getQuotationScope(draft.query_for, draft.commercial_mode);
  const def = STEPS[step - 1];
  const subs = step === 8 && scope.mealsPart && !scope.accommodationPart ? undefined : def?.subs;

  const inner = (() => {
    switch (step) {
      case 1:
        return <Step1 draft={draft} set={set} workflowMode={workflowMode} />;
      case 2:
        return <Step2 draft={draft} set={set} workflowMode={workflowMode} />;
      case 3:
        return <StepTripBasics draft={draft} set={set} />;
      case 4:
        return workflowMode === "brochure" ? (
          <BrochureProgrammeReview draft={draft} />
        ) : (
          <Step4 draft={draft} set={set} />
        );
      case 5:
        return <CustomizedRoutingEditor draft={draft} set={set} onSaveCustomizedRouting={onSaveCustomizedRouting} />; // Routing
      case 6:
        return <MarkupGstSettings draft={draft} set={set} />;
      case 7: {
        // Land Part
        switch (sub) {
          case 0:
            return <Step10 draft={draft} set={set} />; // Transport
          case 1:
            return <Step14 draft={draft} set={set} />; // Miscellaneous
          case 2:
            return <Step12 draft={draft} set={set} />; // Entrances
          case 3:
            return <Step13 draft={draft} set={set} />; // Guides
          default:
            return <Step11 draft={draft} set={set} />; // Activities
        }
      }
      case 8: // Accommodation and/or independently selected meals
        return scope.mealsPart && !scope.accommodationPart ? (
          <StepMeals draft={draft} set={set} />
        ) : sub === 1 ? (
          <StepMeals draft={draft} set={set} />
        ) : (
          <Step15 draft={draft} set={set} />
        );
      case 9:
        return <Step16 draft={draft} set={set} />; // Costing
      case 10:
        return (
          <CustomerQuotationPreview
            draft={draft}
            isFinalizing={isFinalizing}
            canFinalize={canFinalize}
            finalizeBlockers={finalizeBlockers}
            costingWarnings={costingWarnings}
            version={nextOfficialVersion}
            onSaveDraft={onSaveDraft}
            onExportDraft={onExportDraft}
            onFinalize={onFinalize}
            onRequestReview={onRequestReview}
          />
        );
      default:
        return null;
    }
  })();

  if (!subs) return inner;

  const subCounts =
    step === 7
      ? [
          draft.transport.length,
          draft.misc.length,
          draft.entrances.length,
          draft.guides.length,
          draft.activities.length,
        ]
      : step === 8
        ? [
            draft.hotel_options.filter((option) => option.selections.length > 0).length,
            Object.keys(draft.meal_selections ?? {}).length,
          ]
        : [];

  return (
    <div className="space-y-5">
      <div className="rounded-xl border bg-muted/20 p-2">
        <div className="mb-2 px-2 text-[10px] font-bold uppercase tracking-[0.14em] text-muted-foreground">
          {step === 7 ? "Land service sections" : "Accommodation sections"}
        </div>
        <div className="grid gap-1.5 sm:grid-cols-2 lg:flex lg:flex-wrap">
          {subs.map((label, i) => {
            const active = i === Math.min(sub, subs.length - 1);
            return (
              <button
                key={label}
                type="button"
                onClick={() => setSub(i)}
                className={cn(
                  "flex min-h-10 items-center gap-2 rounded-lg border px-3 py-2 text-left transition lg:min-w-[128px]",
                  active
                    ? "border-primary bg-primary text-primary-foreground shadow-sm"
                    : "border-transparent bg-background text-muted-foreground hover:border-primary/20 hover:text-foreground",
                )}
              >
                <span
                  className={cn(
                    "flex h-6 w-6 shrink-0 items-center justify-center rounded-full border text-[11px] font-semibold",
                    active
                      ? "border-primary-foreground/35 bg-primary-foreground/10"
                      : "border-muted-foreground/20 bg-muted/40",
                  )}
                >
                  {i + 1}
                </span>
                <span className="min-w-0 flex-1 text-xs font-semibold">{label}</span>
                <Badge
                  variant="secondary"
                  className={cn(
                    "h-5 min-w-5 justify-center px-1.5 text-[10px]",
                    active && "bg-primary-foreground/15 text-primary-foreground",
                  )}
                >
                  {subCounts[i] || 0}
                </Badge>
              </button>
            );
          })}
        </div>
      </div>
      {inner}
      {step === 7 && <LandApprovedPreview draft={draft} />}
    </div>
  );
}

type StepProps = { draft: QuoteDraft; set: (p: Partial<QuoteDraft>) => void };

// ============================================================
// STEP 1 — Query Type
// ============================================================
function Step1({ draft, set, workflowMode = "quotation" }: StepProps & { workflowMode?: "quotation" | "brochure" }) {
  // Linkable Queries must obey the active employee's existing CRM scope.
  // The quotation workflow stays shared; only unauthorized Query records are
  // excluded from this selector.
  const queries = useAccessibleQueries();
  const opts: { key: QueryType; title: string; desc: string; icon: typeof Building2 }[] = [
    { key: "B2B", title: "B2B", desc: "Travel Agent Quotation", icon: Building2 },
    { key: "B2C", title: "B2C", desc: "Direct Guest Quotation", icon: User },
  ];
  const linkQuery = (queryId: string) => {
    const query = queries.find((item) => item.query_id === queryId);
    if (!query) return;
    const isB2B =
      query.customer_type === "B2B Agent" || /b2b|agent|partner/i.test(query.lead_source);
    const start = query.travel_start ? new Date(query.travel_start) : null;
    const end = query.travel_end ? new Date(query.travel_end) : null;
    const nights =
      start && end && Number.isFinite(start.getTime()) && Number.isFinite(end.getTime())
        ? Math.max(1, Math.round((end.getTime() - start.getTime()) / 86_400_000))
        : draft.nights;
    const travellerBasics = mapQueryToQuotationTravellers(query);
    set({
      linked_query_id: query.query_id,
      linked_query_name: query.customer,
      query_type: isB2B ? "B2B" : "B2C",
      agent: isB2B
        ? {
            agent_id: query.agent_id,
            name: query.contact_person,
            agency: query.customer,
            phone: query.mobile,
            email: query.email,
          }
        : draft.agent,
      guest: !isB2B
        ? {
            name: query.contact_person || query.customer,
            phone: query.mobile,
            email: query.email,
            city: query.query_base_city || "",
          }
        : draft.guest,
      home_city: query.query_base_city || draft.home_city,
      start_date: query.travel_start || draft.start_date,
      nights,
      ...travellerBasics,
      tour_start_city: query.tour_start_city || draft.tour_start_city,
      tour_end_city: query.tour_end_city || draft.tour_end_city,
      departure_city: query.tour_start_city || draft.departure_city,
      program_mode: query.program_id ? "existing" : draft.program_mode,
      query_for: normalizeQueryFor(query.requirement) || draft.query_for,
      commercial_mode:
        normalizeQueryFor(query.requirement) === "Accommodation Part"
          ? "accommodation_only"
          : normalizeQueryFor(query.requirement) === "Land Part"
            ? "transport_only"
            : "package",
      program_id: query.program_id || draft.program_id,
      program_code: query.program_id || draft.program_code,
      program_name: query.program_name || query.destination || draft.program_name,
      traveler_type: query.traveler_type || draft.traveler_type,
    });
  };

  if (workflowMode === "brochure") {
    return (
      <Card className="border-primary/20 bg-primary/[0.03] p-5">
        <Badge className="mb-2">Brochure costing</Badge>
        <h2 className="text-lg font-semibold">Programme-based package pricing</h2>
        <p className="mt-1 text-sm text-muted-foreground">
          Start with a saved programme. Set your passenger range and selling dates, then price the services you need.
        </p>
        <div className="brochure-intro">
          <div><b>01 · Plan</b>Programme, dates and routing</div>
          <div><b>02 · Price</b>Transport, hotels and meals</div>
          <div><b>03 · Review</b>Check totals and save a version</div>
        </div>
        <p className="mt-4 text-xs text-muted-foreground">
          No CRM query or recipient is required.
        </p>
      </Card>
    );
  }

  return (
    <div className="space-y-6">
      {draft.query_type !== "Brochure" && (
      <Card className="border-primary/20 bg-primary/[0.03] p-4">
        <div className="grid gap-3 md:grid-cols-[220px_minmax(0,1fr)] md:items-center">
          <div>
            <div className="text-sm font-semibold">
              Link an existing Query{" "}
              <span className="font-normal text-muted-foreground">(optional)</span>
            </div>
            <p className="mt-1 text-xs text-muted-foreground">
              Leave this blank for a standalone quotation. Linked Queries continue to auto-fill the
              quotation.
            </p>
          </div>
          <Select
            value={draft.linked_query_id || "__none__"}
            onValueChange={(value) =>
              value === "__none__"
                ? set({
                    linked_query_id: undefined,
                    linked_query_name: undefined,
                    query_for: undefined,
                  })
                : linkQuery(value)
            }
          >
            <SelectTrigger className="bg-background">
              <SelectValue placeholder="No Query linked" />
            </SelectTrigger>
            <SelectContent className="max-h-[360px]">
              <SelectItem value="__none__">No Query — standalone quotation</SelectItem>
              {queries.map((query) => (
                <SelectItem key={query.query_id} value={query.query_id}>
                  {query.query_id} · {query.customer} ·{" "}
                  {query.program_name || query.destination || "Programme pending"}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </Card>
      )}
      <div className="mb-6 flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <div className="mb-2 text-[10px] font-bold uppercase tracking-[0.16em] text-primary">
            Quotation audience
          </div>
          <h2 className="text-lg font-semibold">Select Query Type</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Choose who this quotation is being prepared for.
          </p>
        </div>
        <Badge variant="outline" className="w-fit">
          Required to continue
        </Badge>
      </div>
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        {opts.map((o) => {
          const Icon = o.icon;
          const active = draft.query_type === o.key;
          return (
            <button
              key={o.key}
              type="button"
              onClick={() =>
                set(
                  o.key === "Brochure"
                    ? {
                        query_type: o.key,
                        linked_query_id: undefined,
                        linked_query_name: undefined,
                        query_for: "Package",
                        commercial_mode: "package",
                        has_dates: false,
                        tour_type: "Brochure",
                        brochure: { ...draft.brochure, tour_type: "Brochure" },
                      }
                    : { query_type: o.key },
                )
              }
              className={cn(
                "group relative min-h-[190px] overflow-hidden rounded-xl border p-5 text-left transition-all hover:-translate-y-0.5 hover:shadow-md",
                active
                  ? "border-primary bg-primary/[0.06] shadow-sm ring-1 ring-primary/10"
                  : "border-border bg-background hover:border-primary/40",
              )}
            >
              <div className="flex items-start justify-between gap-3">
                <span
                  className={cn(
                    "flex h-11 w-11 items-center justify-center rounded-xl border",
                    active
                      ? "border-primary/20 bg-primary text-primary-foreground"
                      : "border-border bg-muted/40 text-primary group-hover:bg-primary/10",
                  )}
                >
                  <Icon className="h-5 w-5" />
                </span>
                <span
                  className={cn(
                    "flex h-6 w-6 items-center justify-center rounded-full border",
                    active
                      ? "border-primary bg-primary text-primary-foreground"
                      : "border-muted-foreground/30 bg-background",
                  )}
                >
                  {active && <CheckCircle2 className="h-4 w-4" />}
                </span>
              </div>
              <div className="mt-8 text-xl font-bold">{o.title}</div>
              <div className="mt-1 text-sm text-muted-foreground">{o.desc}</div>
              <div
                className={cn(
                  "mt-4 text-xs font-semibold",
                  active ? "text-primary" : "text-muted-foreground",
                )}
              >
                {active ? "Selected for this quotation" : `Select ${o.title}`}
              </div>
            </button>
          );
        })}
      </div>
    </div>
  );
}

// ============================================================
// STEP 2 — Identification
// ============================================================
function Step2({ draft, set, workflowMode = "quotation" }: StepProps & { workflowMode?: "quotation" | "brochure" }) {
  const agents = useAgents();
  const [pickerOpen, setPickerOpen] = useState(false);
  const [formOpen, setFormOpen] = useState(false);
  const [editMode, setEditMode] = useState(false);
  const [editingAgent, setEditingAgent] = useState<Agent | null>(null);

  useEffect(() => {
    const id = draft.agent.agent_id;
    if (!id) return;
    const a = agents.find((x) => x.id === id);
    if (!a) return;
    if (
      a.name !== draft.agent.name ||
      a.agency !== draft.agent.agency ||
      a.phone !== draft.agent.phone ||
      a.email !== draft.agent.email
    ) {
      set({
        agent: { agent_id: a.id, name: a.name, agency: a.agency, phone: a.phone, email: a.email },
      });
    }
  }, [agents]);

  const applyAgent = (a: Agent) => {
    set({
      agent: { agent_id: a.id, name: a.name, agency: a.agency, phone: a.phone, email: a.email },
    });
    setEditMode(false);
  };

  if (draft.query_type === "B2B") {
    const selected = draft.agent.agent_id
      ? agents.find((a) => a.id === draft.agent.agent_id)
      : undefined;
    return (
      <div className="space-y-4">
        <h2 className="text-lg font-semibold">Agent Details</h2>
        <div>
          <Label>Select Agent</Label>
          <div className="flex flex-col gap-2 sm:flex-row">
            <Popover open={pickerOpen} onOpenChange={setPickerOpen}>
              <PopoverTrigger asChild>
                <Button
                  variant="outline"
                  role="combobox"
                  className="flex-1 justify-between font-normal"
                >
                  {selected
                    ? `${selected.name} — ${selected.agency}`
                    : draft.agent.name
                      ? `${draft.agent.name}${draft.agent.agency ? " — " + draft.agent.agency : ""}`
                      : "Search agent by name, agency, mobile, email…"}
                  <ChevronRight className="h-4 w-4 opacity-50 rotate-90" />
                </Button>
              </PopoverTrigger>
              <PopoverContent className="p-0 w-[--radix-popover-trigger-width]" align="start">
                <Command
                  filter={(value, search) => {
                    const a = agents.find((x) => x.id === value);
                    if (!a) return 0;
                    const hay = [a.name, a.agency, a.phone, a.email, a.city]
                      .filter(Boolean)
                      .join(" ")
                      .toLowerCase();
                    return hay.includes(search.toLowerCase()) ? 1 : 0;
                  }}
                >
                  <CommandInput placeholder="Search agents…" />
                  <CommandList>
                    <CommandEmpty>No agents found.</CommandEmpty>
                    <CommandGroup>
                      {agents.map((a) => (
                        <CommandItem
                          key={a.id}
                          value={a.id}
                          onSelect={() => {
                            applyAgent(a);
                            setPickerOpen(false);
                          }}
                        >
                          <div className="flex flex-col">
                            <span className="font-medium">
                              {a.name}{" "}
                              <span className="text-muted-foreground font-normal">
                                — {a.agency}
                              </span>
                            </span>
                            <span className="text-xs text-muted-foreground">
                              {[a.phone, a.email, a.city].filter(Boolean).join(" · ")}
                            </span>
                          </div>
                        </CommandItem>
                      ))}
                    </CommandGroup>
                  </CommandList>
                </Command>
              </PopoverContent>
            </Popover>
            <Button
              type="button"
              variant="outline"
              className="shrink-0"
              onClick={() => {
                setEditingAgent(null);
                setFormOpen(true);
              }}
            >
              <Plus className="mr-2 h-4 w-4" />
              Register New Agent
            </Button>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <Label>Agent Name</Label>
            <Input
              readOnly={!!selected && !editMode}
              value={draft.agent.name}
              onChange={(e) => set({ agent: { ...draft.agent, name: e.target.value } })}
            />
          </div>
          <div>
            <Label>Agency Name</Label>
            <Input
              readOnly={!!selected && !editMode}
              value={draft.agent.agency}
              onChange={(e) => set({ agent: { ...draft.agent, agency: e.target.value } })}
            />
          </div>
          <div>
            <Label>Phone</Label>
            <Input
              readOnly={!!selected && !editMode}
              value={draft.agent.phone}
              onChange={(e) => set({ agent: { ...draft.agent, phone: e.target.value } })}
            />
          </div>
          <div>
            <Label>Email</Label>
            <Input
              readOnly={!!selected && !editMode}
              value={draft.agent.email}
              onChange={(e) => set({ agent: { ...draft.agent, email: e.target.value } })}
            />
          </div>
        </div>

        {selected && (
          <div className="flex items-center gap-2 text-xs text-muted-foreground">
            <span>Fields auto-filled from master.</span>
            {!editMode ? (
              <Button
                size="sm"
                variant="ghost"
                className="h-6 px-2 text-xs"
                onClick={() => setEditMode(true)}
              >
                Override for this quote
              </Button>
            ) : (
              <Button
                size="sm"
                variant="ghost"
                className="h-6 px-2 text-xs"
                onClick={() => {
                  if (selected) applyAgent(selected);
                }}
              >
                Reset to master
              </Button>
            )}
          </div>
        )}

        <AgentFormDialog
          open={formOpen}
          onOpenChange={setFormOpen}
          agent={editingAgent}
          onSaved={(a) => {
            applyAgent(a);
          }}
        />
      </div>
    );
  }
  if (draft.query_type === "B2C") {
    return (
      <div className="space-y-4">
        <h2 className="text-lg font-semibold">Guest Details</h2>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <Label>Guest Name</Label>
            <Input
              value={draft.guest.name}
              onChange={(e) => set({ guest: { ...draft.guest, name: e.target.value } })}
            />
          </div>
          <div>
            <Label>Phone</Label>
            <Input
              value={draft.guest.phone}
              onChange={(e) => set({ guest: { ...draft.guest, phone: e.target.value } })}
            />
          </div>
          <div>
            <Label>Email</Label>
            <Input
              value={draft.guest.email}
              onChange={(e) => set({ guest: { ...draft.guest, email: e.target.value } })}
            />
          </div>
          <div>
            <Label>City (travelling from)</Label>
            <Input
              value={draft.guest.city}
              onChange={(e) => set({ guest: { ...draft.guest, city: e.target.value } })}
            />
          </div>
        </div>
      </div>
    );
  }
  if (workflowMode === "brochure") {
    return <BrochureProgrammeSelector draft={draft} set={set} />;
  }
  // Legacy Brochure state opened outside the dedicated workspace.
  return (
    <div className="space-y-4">
      <h2 className="text-lg font-semibold">Brochure / Group Tour Details</h2>
      <div className="grid grid-cols-2 gap-3">
        <div>
          <Label>Tour Type</Label>
          <Select
            value={draft.brochure.tour_type}
            onValueChange={(v) => set({ brochure: { ...draft.brochure, tour_type: v } })}
          >
            <SelectTrigger>
              <SelectValue placeholder="Select…" />
            </SelectTrigger>
            <SelectContent>
              {["Leisure", "Pilgrimage", "Adventure", "Corporate", "Wedding", "Event"].map((t) => (
                <SelectItem key={t} value={t}>
                  {t}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div>
          <Label>Purpose / Theme</Label>
          <Input
            value={draft.brochure.theme}
            onChange={(e) => set({ brochure: { ...draft.brochure, theme: e.target.value } })}
          />
        </div>
        <div>
          <Label>Event / Season</Label>
          <Input
            placeholder="e.g. Diwali Special"
            value={draft.brochure.event}
            onChange={(e) => set({ brochure: { ...draft.brochure, event: e.target.value } })}
          />
        </div>
        <div className="grid grid-cols-2 gap-2">
          <div>
            <Label>Period From</Label>
            <Input
              type="date"
              value={draft.brochure.period_start}
              onChange={(e) =>
                set({ brochure: { ...draft.brochure, period_start: e.target.value } })
              }
            />
          </div>
          <div>
            <Label>Period To</Label>
            <Input
              type="date"
              value={draft.brochure.period_end}
              onChange={(e) => set({ brochure: { ...draft.brochure, period_end: e.target.value } })}
            />
          </div>
        </div>
      </div>
    </div>
  );
}

function BrochureProgrammeSelector({ draft, set }: StepProps) {
  const [programmes, setProgrammes] = useState<Awaited<ReturnType<typeof listCloudRoutingProgrammes>>>([]);
  const db = useDB();
  const [open, setOpen] = useState(false);
  const refreshProgrammes = () =>
    listCloudRoutingProgrammes()
      .then(setProgrammes)
      .catch(() => setProgrammes([]));
  useEffect(() => {
    void refreshProgrammes();
  }, []);
  const selected = programmes.find((programme) => programme.id === draft.program_id);
  const cityIdForName = (name: string | null | undefined) =>
    name
      ? db.cities.find((city) => city.name.toLocaleLowerCase() === name.toLocaleLowerCase())?.id || ""
      : "";
  const selectProgramme = (programme: (typeof programmes)[number]) => {
    let result = prepareBrochureProgrammeSelection(draft, programme, cityIdForName);
    if (result.status === "unchanged") {
      setOpen(false);
      return;
    }
    if (result.status === "confirmation_required") {
      const confirmed = confirm(
        "Changing the Programme replaces routing, day-wise services, hotel selections and dependent costing values. Your Pax range and Brochure selling validity will be preserved. Continue?",
      );
      result = prepareBrochureProgrammeSelection(draft, programme, cityIdForName, confirmed);
    }
    if (result.status !== "changed") return;
    set(result.nextDraft);
    setOpen(false);
  };

  return (
    <div className="space-y-5">
      <div>
        <h2 className="text-lg font-semibold">Program</h2>
        <p className="mt-1 text-sm text-muted-foreground">
          Choose a canonical Programme from Routing & Programs. Its saved circuit and duration are copied into this editable Brochure draft.
        </p>
      </div>
      <div>
        <Label>Canonical Programme</Label>
        <Popover
          open={open}
          onOpenChange={(nextOpen) => {
            setOpen(nextOpen);
            if (nextOpen) void refreshProgrammes();
          }}
        >
          <PopoverTrigger asChild>
            <Button variant="outline" role="combobox" className="mt-1 w-full justify-between font-normal">
              {selected ? `${selected.code} — ${selected.name}` : "Search programme name, code, route or destination…"}
              <ChevronRight className="h-4 w-4 rotate-90 opacity-50" />
            </Button>
          </PopoverTrigger>
          <PopoverContent className="w-[min(720px,var(--radix-popover-content-available-width))] p-0" align="start">
            <Command
              filter={(value, search) => {
                const programme = programmes.find((item) => item.id === value);
                if (!programme) return 0;
                const haystack = [programme.code, programme.name, programme.routing_summary, programme.departure_city, ...programme.cities]
                  .filter(Boolean).join(" ").toLowerCase();
                return haystack.includes(search.toLowerCase()) ? 1 : 0;
              }}
            >
              <CommandInput placeholder="Search name, code, route or destination…" />
              <CommandList>
                <CommandEmpty>No canonical Programme found.</CommandEmpty>
                <CommandGroup>
                  {programmes.filter((programme) => programme.status === "Active").map((programme) => (
                    <CommandItem key={programme.id} value={programme.id} onSelect={() => selectProgramme(programme)}>
                      <div className="min-w-0">
                        <div className="font-medium">{programme.code} — {programme.name} — {programme.nights}N/{programme.days}D</div>
                        <div className="text-xs text-muted-foreground">{programme.routing_summary || programme.cities.join(" → ")}</div>
                      </div>
                    </CommandItem>
                  ))}
                </CommandGroup>
              </CommandList>
            </Command>
          </PopoverContent>
        </Popover>
      </div>
      {selected && <BrochureProgrammeDetails programme={selected} />}
      <div className="rounded-lg border p-4 space-y-3" data-emp-feature="v116-brochure-program-categories">
        <div>
          <Label>Program Category</Label>
          <p className="text-xs text-muted-foreground mt-1">Select one or more tags for this brochure. Tags are saved with this brochure costing draft.</p>
        </div>
        <div className="flex flex-wrap gap-2" role="group" aria-label="Program Category">
          {CATEGORY_TAGS.map((tag) => {
            const selected = draft.categories.includes(tag);
            return (
              <button
                key={tag}
                type="button"
                aria-pressed={selected}
                onClick={() => set({ categories: selected ? draft.categories.filter((item) => item !== tag) : [...draft.categories, tag] })}
                className={cn(
                  "px-4 py-2 rounded-full border-2 text-sm font-medium transition-colors",
                  selected ? "bg-accent text-accent-foreground border-accent" : "bg-background border-border hover:border-primary/40",
                )}
              >
                {tag}
              </button>
            );
          })}
        </div>
        <p className="text-xs text-muted-foreground">Selected for brochure: {draft.categories.length ? draft.categories.join(", ") : "None"}</p>
      </div>
    </div>
  );
}

function BrochureProgrammeDetails({ programme }: { programme: ReturnType<typeof usePrograms>[number] }) {
  return (
    <Card className="bg-muted/20 p-4">
      <div className="mb-3 flex flex-wrap items-center gap-2"><Badge>Canonical Programme</Badge><span className="font-semibold">{programme.name}</span><span className="text-sm text-muted-foreground">{programme.code} · {programme.nights}N / {programme.days}D</span></div>
      <div className="grid gap-2 text-sm md:grid-cols-2">
        <div><span className="text-muted-foreground">Starting city / Ex-point:</span> {programme.departure_city || "Not stored"}</div>
        <div><span className="text-muted-foreground">Circuit:</span> {programme.routing_summary || programme.cities.join(" → ") || "Not stored"}</div>
        <div><span className="text-muted-foreground">Programme categories:</span> {programme.categories?.join(", ") || "Not stored"}</div>
        <div><span className="text-muted-foreground">Travel modes:</span> {programme.travel_modes?.join(", ") || "Not stored"}</div>
        <div><span className="text-muted-foreground">Inclusions:</span> {programme.inclusions?.join(", ") || "Not stored"}</div>
        <div><span className="text-muted-foreground">Exclusions:</span> {programme.exclusions?.join(", ") || "Not stored"}</div>
      </div>
      <div className="mt-3 space-y-1 text-sm">
        {programme.routing.map((day) => <div key={day.day}>Day {day.day}: {day.from_city || "—"} → {day.destination_city || day.overnight_city || "—"}{day.overnight_city ? ` · Overnight ${day.overnight_city}` : ""}{day.program_text ? ` · ${day.program_text}` : ""}</div>)}
      </div>
    </Card>
  );
}

function BrochureProgrammeReview({ draft }: { draft: QuoteDraft }) {
  const [programme, setProgramme] = useState<Awaited<ReturnType<typeof listCloudRoutingProgrammes>>[number]>();
  useEffect(() => {
    let active = true;
    void listCloudRoutingProgrammes()
      .then((items) => active && setProgramme(items.find((item) => item.id === draft.program_id)))
      .catch(() => active && setProgramme(undefined));
    return () => { active = false; };
  }, [draft.program_id]);
  return (
    <div className="space-y-4">
      <div><h2 className="text-lg font-semibold">Program Review</h2><p className="text-sm text-muted-foreground">The Programme was selected in Step 2. Go back to change it.</p></div>
      {programme ? <BrochureProgrammeDetails programme={programme} /> : <Card className="p-4 text-sm text-amber-700">This legacy draft has no resolvable canonical Programme. Return to Step 2 to select one.</Card>}
    </div>
  );
}

// ============================================================
// STEP 4 — Program (updated with Program Name & Category)
// ============================================================
// STEP 4 — Program (updated with Program Name & Category and Beautiful Preview)
// ============================================================
function Step4({ draft, set }: StepProps) {
  const [programs, setPrograms] = useState<Awaited<ReturnType<typeof listCloudRoutingProgrammes>>>([]);
  const db = useDB();
  const [programSearch, setProgramSearch] = useState("");
  const [durationFilter, setDurationFilter] = useState(String(draft.nights));
  useEffect(() => {
    let active = true;
    listCloudRoutingProgrammes()
      .then((items) => active && setPrograms(items))
      .catch(() => active && setPrograms([]));
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (!draft.program_id) setDurationFilter(String(draft.nights));
  }, [draft.nights, draft.program_id]);

  const visiblePrograms = useMemo(() => {
    const term = programSearch.trim().toLowerCase();
    return programs.filter((program) => {
      if (program.status === "Archived") return false;
      if (durationFilter !== "all" && program.nights !== Number(durationFilter)) return false;
      if (!term) return true;
      return [program.code, program.name, program.routing_summary, ...program.cities]
        .join(" ")
        .toLowerCase()
        .includes(term);
    });
  }, [durationFilter, programSearch, programs]);

  // Find the currently selected program for the preview
  const selectedProgram = programs.find((p) => p.id === draft.program_id);

  const applyProgram = (id: string) => {
    if (id === "__no_program__") {
      set({
        program_id: undefined,
        program_code: "",
        program_name: "",
        program_mode: "existing",
        save_program_as_new: false,
          customized_routing_saved: false,
          customized_routing_itinerary_id: undefined,
        new_program_code: "",
        new_program_name: "",
      });
      return;
    }
    const p = programs.find((x) => x.id === id);
    if (!p) return;
    const nameToId = (name: string | null) => {
      if (!name) return "";
      return db.cities.find((c) => c.name.toLowerCase() === name.toLowerCase())?.id || "";
    };
    const sourceRouting = p.routing;
    const routing: RoutingDay[] = sourceRouting.map((r, i) => ({
      day: r.day,
      is_day_zero: r.day === 0 || undefined,
      date: addDaysISO(draft.start_date, r.day === 0 ? -1 : r.day - 1),
      city_id: nameToId(r.overnight_city),
      to_city_id: nameToId(r.destination_city || r.overnight_city),
      to_city_ids: (r.to_cities?.length ? r.to_cities : [r.destination_city || r.overnight_city || ""])
        .map(nameToId)
        .filter(Boolean),
      from_city: r.from_city || (r.day === 1 || i === 0 ? p.departure_city || draft.tour_start_city : undefined),
      to_city: r.destination_city || r.overnight_city || "",
      tour_title: r.tour_titles?.[0],
      tours_selected_by_city: r.tour_titles_by_city
        ? Object.fromEntries(
            Object.entries(r.tour_titles_by_city)
              .map(([name, titles]) => [nameToId(name), [...titles]] as [string, string[]])
              .filter(([cityId]) => Boolean(cityId)),
          )
        : undefined,
      day_name: r.program_text || undefined,
      program: r.program_text,
      program_mode: "text",
      overnight: !!r.overnight_city,
      travel_by: r.travel_mode as RoutingDay["travel_by"],
    }));
    const lastTouringRow = [...sourceRouting].filter((row) => row.day > 0).at(-1);
    writeDraft({
      ...draft,
      program_id: p.id,
      program_code: p.code,
      program_name: p.name,
      program_mode: "existing",
      save_program_as_new: false,
      customized_routing_saved: false,
      customized_routing_itinerary_id: undefined,
      new_program_code: "",
      new_program_name: "",
      nights: p.nights,
      categories: p.categories?.length ? p.categories : draft.categories,
      departure_city: p.departure_city || draft.departure_city,
      tour_start_city: p.departure_city || draft.tour_start_city || draft.departure_city,
      tour_end_city: p.ending_city || lastTouringRow?.destination_city || draft.tour_end_city,
      travel_modes: p.travel_modes?.length ? p.travel_modes : draft.travel_modes,
      routing,
      inclusions: p.inclusions?.length ? p.inclusions : draft.inclusions,
      exclusions: p.exclusions?.length ? p.exclusions : draft.exclusions,
    });
    toast.success(`Loaded "${p.name}" — all fields remain editable.`);
  };

  const toggleCategory = (tag: string) => {
    const has = draft.categories.includes(tag);
    set({
      categories: has ? draft.categories.filter((x) => x !== tag) : [...draft.categories, tag],
    });
  };

  return (
    <div className="space-y-4">
      <h2 className="text-lg font-semibold">Program Selection</h2>

      <RadioGroup
        value={draft.program_mode}
        onValueChange={(v) => {
          if (v === "new") {
            set({
              program_mode: "new",
              program_id: undefined,
              program_code: "",
              program_name: "",
              save_program_as_new: true,
              customized_routing_saved: false,
              customized_routing_itinerary_id: undefined,
            });
          } else {
            set({ program_mode: "existing", save_program_as_new: false });
          }
        }}
      >
        {/* ---- Existing Program ---- */}
        <div className="flex items-start gap-3 p-4 border rounded-lg relative">
          <RadioGroupItem value="existing" id="pm-e" className="mt-1" />
          <div className="flex-1">
            <label htmlFor="pm-e" className="font-medium cursor-pointer">
              {draft.query_type === "Brochure" && !draft.program_id && draft.routing.length > 0
                ? "Link Existing Programme"
                : "Pre-Select Existing Program"}
            </label>
            {draft.program_mode === "existing" && (
              <div className="mt-2 space-y-4">
                <div className="grid gap-2 md:grid-cols-[1fr_220px]">
                  <Input
                    value={programSearch}
                    onChange={(event) => setProgramSearch(event.target.value)}
                    placeholder="Search name, code, routing or city…"
                  />
                  <Select value={durationFilter} onValueChange={setDurationFilter}>
                    <SelectTrigger>
                      <SelectValue placeholder="All durations" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="all">All durations</SelectItem>
                      {Array.from(new Set(programs.map((program) => program.nights)))
                        .sort((a, b) => a - b)
                        .map((nights) => (
                          <SelectItem key={nights} value={String(nights)}>
                            {nights} Nights / {nights + 1} Days
                          </SelectItem>
                        ))}
                    </SelectContent>
                  </Select>
                </div>
                <Select value={draft.program_id || ""} onValueChange={applyProgram}>
                  <SelectTrigger className="w-full">
                    <SelectValue placeholder="Choose program…" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="__no_program__">
                      No Program / Continue Without Existing Program
                    </SelectItem>
                    {visiblePrograms.map((p) => (
                      <SelectItem key={p.id} value={p.id}>
                        {p.code} · {p.name} · {p.nights}N/{p.days}D ·{" "}
                        {p.routing_summary || "Routing to be completed"}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <p className="text-xs text-muted-foreground">
                  {visiblePrograms.length
                    ? `${visiblePrograms.length} matching saved routing${visiblePrograms.length === 1 ? "" : "s"}. Search accepts route abbreviations and full city names.`
                    : "No saved Itinerary Master routing available."}
                </p>
                {draft.program_id && !selectedProgram && (
                  <p role="alert" className="text-xs text-amber-700">
                    This draft references a legacy Programme that is not an eligible saved Itinerary Master routing. The draft was preserved; select a saved routing or continue with a new customized routing.
                  </p>
                )}
                {/* 🔥 ATTRACTIVE & BEAUTIFUL PROGRAM PREVIEW */}
                {selectedProgram && (
                  <Card className="border-accent/20 shadow-md overflow-hidden mt-4 animate-in fade-in slide-in-from-top-2 duration-300">
                    <div className="p-4 border-b bg-muted/5 flex flex-wrap items-center justify-between gap-3">
                      <div>
                        <div className="font-bold text-lg text-accent-foreground">
                          {selectedProgram.name}
                        </div>
                        <div className="text-xs text-muted-foreground flex items-center gap-2 mt-0.5">
                          <span className="font-mono font-medium">{selectedProgram.code}</span>
                          <span className="flex items-center gap-1">
                            <Clock className="h-3 w-3" /> {selectedProgram.nights} Nights
                          </span>
                          {selectedProgram.departure_city && (
                            <span className="flex items-center gap-1">
                              <MapPin className="h-3 w-3" /> Ex-{selectedProgram.departure_city}
                            </span>
                          )}
                        </div>
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {selectedProgram.categories?.map((cat) => (
                          <Badge
                            key={cat}
                            variant="secondary"
                            className="text-[10px] bg-accent/10 text-accent border-accent/20"
                          >
                            {cat}
                          </Badge>
                        ))}
                        {selectedProgram.travel_modes?.map((mode) => (
                          <Badge
                            key={mode}
                            variant="outline"
                            className="text-[10px] capitalize bg-background"
                          >
                            {mode === "flight"
                              ? "✈ Flight"
                              : mode === "train"
                                ? "🚂 Train"
                                : mode === "car"
                                  ? "🚗 Car"
                                  : mode}
                          </Badge>
                        ))}
                      </div>
                    </div>

                    {selectedProgram.routing_summary && (
                      <div className="border-b bg-primary/5 px-4 py-3 text-sm">
                        <span className="font-medium">Routing:</span>{" "}
                        {selectedProgram.routing_summary}
                      </div>
                    )}

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-6 p-4">
                      {/* Itinerary */}
                      <div className="space-y-2">
                        <div className="text-[11px] uppercase tracking-wider font-medium text-muted-foreground mb-1 flex items-center gap-2">
                          <FileText className="h-3.5 w-3.5" /> Day-by-Day Itinerary
                        </div>
                        <div className="space-y-1.5 max-h-48 overflow-y-auto pr-2 custom-scrollbar">
                          {selectedProgram.routing?.map((r, idx) => (
                            <div
                              key={idx}
                              className="flex items-start gap-3 text-xs pb-1.5 border-b border-muted/30 last:border-0"
                            >
                              <div className="font-mono font-bold text-muted-foreground w-12 shrink-0 pt-0.5">
                                Day {r.day}
                              </div>
                              <div className="flex-1">
                                <div className="font-medium text-foreground truncate">
                                  {r.overnight_city || "Travel / Transfer"}
                                </div>
                                <div className="text-[10px] text-muted-foreground line-clamp-1">
                                  {r.program_text || "—"}
                                </div>
                              </div>
                            </div>
                          ))}
                        </div>
                      </div>

                      {/* Inclusions & Exclusions */}
                      <div className="space-y-3">
                        <div>
                          <div className="text-[11px] uppercase tracking-wider font-medium text-muted-foreground mb-1 flex items-center gap-2">
                            <CheckCircle2 className="h-3.5 w-3.5 text-emerald-500" /> Inclusions
                          </div>
                          <ul className="text-xs text-muted-foreground space-y-0.5 list-none pl-0">
                            {(selectedProgram.inclusions?.length ?? 0) > 0 ? (
                              selectedProgram.inclusions?.map((inc, i) => (
                                <li key={i} className="flex items-start gap-2">
                                  <CheckCircle2 className="h-3 w-3 mt-0.5 shrink-0 text-emerald-500" />
                                  <span>{inc}</span>
                                </li>
                              ))
                            ) : (
                              <li className="italic">No specific inclusions listed.</li>
                            )}
                          </ul>
                        </div>
                        <div>
                          <div className="text-[11px] uppercase tracking-wider font-medium text-muted-foreground mb-1 flex items-center gap-2">
                            <XCircle className="h-3.5 w-3.5 text-destructive" /> Exclusions
                          </div>
                          <ul className="text-xs text-muted-foreground space-y-0.5 list-none pl-0">
                            {(selectedProgram.exclusions?.length ?? 0) > 0 ? (
                              selectedProgram.exclusions?.map((exc, i) => (
                                <li key={i} className="flex items-start gap-2">
                                  <XCircle className="h-3 w-3 mt-0.5 shrink-0 text-destructive" />
                                  <span>{exc}</span>
                                </li>
                              ))
                            ) : (
                              <li className="italic">No specific exclusions listed.</li>
                            )}
                          </ul>
                        </div>
                      </div>
                    </div>
                  </Card>
                )}
              </div>
            )}
          </div>
        </div>

        {/* ---- New Custom Program ---- */}
        {draft.query_type !== "Brochure" && (
        <div className="flex items-start gap-3 p-4 border rounded-lg">
          <RadioGroupItem value="new" id="pm-n" className="mt-1" />
          <div className="flex-1">
            <label htmlFor="pm-n" className="font-medium cursor-pointer">
              New Routing / Customized
            </label>
            {draft.program_mode === "new" && (
              <div className="mt-2 space-y-4">
                <div className="grid gap-3 md:grid-cols-2">
                  <div>
                    <Label htmlFor="new-program-name">Program Name *</Label>
                    <Input
                      id="new-program-name"
                      className="mt-1"
                      value={draft.new_program_name || ""}
                      placeholder="Enter a unique Programme name"
                      onChange={(event) => set({
                        new_program_name: event.target.value,
                        program_name: event.target.value,
                        save_program_as_new: true,
                      })}
                    />
                  </div>
                  <div>
                    <Label htmlFor="new-program-code">Programme Code</Label>
                    <Input
                      id="new-program-code"
                      className="mt-1"
                      value={draft.new_program_code || ""}
                      placeholder="Generated automatically if blank"
                      onChange={(event) => set({
                        new_program_code: event.target.value.toUpperCase(),
                        program_code: event.target.value.toUpperCase(),
                      })}
                    />
                  </div>
                  <label className="flex items-center gap-2 text-sm md:col-span-2">
                    <Checkbox
                      checked={draft.save_program_as_new === true}
                      onCheckedChange={(checked) => set({ save_program_as_new: checked === true })}
                    />
                    Save this finalized customized routing as a new Programme
                  </label>
                  <p className="text-xs text-muted-foreground md:col-span-2">
                    This checkbox records your intent only. Continue saves the routing to this quotation draft; use “Save Routing to Itinerary Master” in Step 5 to explicitly create or link shared records.
                  </p>
                </div>
                <div>
                  <Label>Program Category</Label>
                  <div className="flex flex-wrap gap-2 mt-1">
                    {CATEGORY_TAGS.map((tag) => {
                      const on = draft.categories.includes(tag);
                      return (
                        <button
                          key={tag}
                          type="button"
                          onClick={() => toggleCategory(tag)}
                          className={cn(
                            "px-4 py-2 rounded-full border-2 text-sm font-medium transition-colors",
                            on
                              ? "bg-accent text-accent-foreground border-accent"
                              : "bg-background border-border hover:border-primary/40",
                          )}
                        >
                          {tag}
                        </button>
                      );
                    })}
                  </div>
                  <p className="text-xs text-muted-foreground mt-1">
                    Select one or more categories that best describe the tour.
                  </p>
                </div>
              </div>
            )}
          </div>
        </div>
        )}
      </RadioGroup>
    </div>
  );
}

// ============================================================
// STEP 5 — Routing (was Step9) – unchanged, but included here
// ============================================================
export function CustomizedRoutingEditor({
  draft,
  set,
  onSaveCustomizedRouting,
}: StepProps & { onSaveCustomizedRouting: () => void | Promise<void> }) {
  const d = useDB();
  const programmes = usePrograms();
  const activeRoutingCities = useMemo(
    () => activeDestinationRoutingCities(d.cities, d.destination_cities),
    [d.cities, d.destination_cities],
  );
  const routingSaveErrors = customizedRoutingSaveErrors(draft, d.cities, programmes);
  const routingAlreadySaved = draft.customized_routing_saved === true;
  const cityName = (id: string) => d.cities.find((c) => c.id === id)?.name || "";
  const routingDate = (offset: number) =>
    draft.has_dates === false ? "" : addDaysISO(draft.start_date, offset);
  const normalizeTourRows = (rows: RoutingDay[]) =>
    rows.map((row, index) => ({
      ...row,
      is_day_zero: false,
      day: index + 1,
      date: routingDate(index),
      overnight: index < rows.length - 1,
      from_city:
        index > 0 && rows[index - 1]?.city_id ? cityName(rows[index - 1].city_id) : row.from_city,
    }));
  useEffect(() => {
    const need = draft.nights + 1;
    const dayZero = draft.routing.find((row) => row.is_day_zero || row.day === 0);
    const tourRows = draft.routing.filter((row) => !(row.is_day_zero || row.day === 0));
    if (
      tourRows.length !== need ||
      draft.routing.some(
        (row, index) => !row.is_day_zero && row.day !== index + 1 - (dayZero ? 1 : 0),
      )
    ) {
      const rows: RoutingDay[] = [];
      for (let i = 0; i < need; i++) {
        const existing = tourRows[i];
        rows.push(
          existing || {
            day: i + 1,
            date: routingDate(i),
            city_id: "",
            program: "",
            program_mode: "text",
            overnight: i < need - 1,
          },
        );
        rows[i].day = i + 1;
        rows[i].date = routingDate(i);
        rows[i].overnight = i < need - 1;
      }
      if (rows[0] && !rows[0].from_city) {
        rows[0].from_city = draft.tour_start_city || draft.departure_city;
      }
      const last = rows[rows.length - 1];
      if (last && draft.tour_end_city && !last.to_city) {
        const ending = d.cities.find(
          (city) => city.name.toLowerCase() === draft.tour_end_city?.toLowerCase(),
        );
        last.to_city = draft.tour_end_city;
        if (ending) {
          last.to_city_id = ending.id;
          last.to_city_ids = [ending.id];
          last.city_id = ending.id;
        }
      }
      const normalized = normalizeTourRows(rows);
      set({
        routing: dayZero
          ? [
              {
                ...dayZero,
                day: 0,
                is_day_zero: true,
                date: routingDate(-1),
                overnight: false,
              },
              ...normalized,
            ]
          : normalized,
      });
    }
  }, [draft.nights, draft.start_date, draft.tour_start_city, draft.tour_end_city]);

  // The final routing destination is the Trip Basics ending city. Keep it last
  // while retaining any editable intermediate destinations already on that day.
  useEffect(() => {
    if (!draft.tour_end_city) return;
    const ending = d.cities.find(
      (city) => city.name.toLowerCase() === draft.tour_end_city?.toLowerCase(),
    );
    const tourIndices = draft.routing
      .map((row, index) => ({ row, index }))
      .filter(({ row }) => !(row.is_day_zero || row.day === 0));
    const lastEntry = tourIndices[tourIndices.length - 1];
    if (!lastEntry) return;
    const { row: last, index } = lastEntry;
    const existing = last.to_city_ids?.length
      ? last.to_city_ids
      : last.to_city_id
        ? [last.to_city_id]
        : [];
    const finalId = ending?.id;
    const nextIds = finalId ? [...existing.filter((id) => id !== finalId), finalId] : existing;
    const changed =
      last.to_city !== draft.tour_end_city ||
      (finalId &&
        (last.to_city_id !== finalId ||
          last.city_id !== finalId ||
          nextIds.length !== existing.length ||
          nextIds.some((id, itemIndex) => id !== existing[itemIndex])));
    if (!changed) return;
    const routing = [...draft.routing];
    routing[index] = {
      ...last,
      to_city: draft.tour_end_city,
      ...(finalId ? { to_city_id: finalId, to_city_ids: nextIds, city_id: finalId } : {}),
    };
    set({ routing });
  }, [draft.routing, draft.tour_end_city, d.cities, set]);

  const updateRow = (i: number, patch: Partial<RoutingDay>) => {
    const next = [...draft.routing];
    next[i] = { ...next[i], ...patch };
    if (patch.city_id !== undefined) {
      // The last itinerary row is a departure day. Its destination is still
      // needed by land services, but it must never become an accommodation night.
      next[i].overnight =
        next[i].is_day_zero || next[i].day === 0
          ? Boolean(patch.city_id) && Boolean(patch.overnight ?? next[i].overnight)
          : i < next.length - 1 && Boolean(patch.city_id);
      if (i + 1 < next.length && patch.city_id) {
        next[i + 1] = { ...next[i + 1], from_city: cityName(patch.city_id) };
      }
    } else if (patch.overnight !== undefined) {
      next[i].overnight = Boolean(next[i].city_id) && patch.overnight;
    }
    set({ routing: next });
  };

  const insertDay = (tourIndex: number) => {
    const dayZero = draft.routing.find((row) => row.is_day_zero || row.day === 0);
    const tourRows = draft.routing.filter((row) => !(row.is_day_zero || row.day === 0));
    const before = tourRows[tourIndex - 1];
    const next = [...tourRows];
    next.splice(tourIndex, 0, {
      day: 0,
      date: routingDate(tourIndex),
      city_id: "",
      from_city: before ? cityName(before.city_id) || before.to_city || "" : "",
      to_city: "",
      to_city_ids: [],
      program: "",
      program_mode: "text",
      overnight: tourIndex < next.length - 1,
    });
    const normalized = normalizeTourRows(next);
    set({
      routing: dayZero
        ? [
            {
              ...dayZero,
              day: 0,
              is_day_zero: true,
              date: routingDate(-1),
              overnight: false,
            },
            ...normalized,
          ]
        : normalized,
      nights: Math.max(1, normalized.length - 1),
    });
  };

  const addDayZero = () => {
    if (draft.routing.some((row) => row.is_day_zero || row.day === 0)) return;
    set({
      routing: [
        {
          day: 0,
          is_day_zero: true,
          date: routingDate(-1),
          city_id: "",
          to_city_ids: [],
          program: "",
          program_mode: "text",
          overnight: false,
        },
        ...draft.routing,
      ],
      ...(hasCompleteTravelBoundaryDates(draft)
        ? {
            trip_date_review:
              "Day 0 is a separately designated pre-tour day. Existing arrival/departure dates were preserved; review the tour boundaries and itinerary dates before continuing.",
          }
        : {}),
    });
  };

  const deleteDay = (index: number) => {
    const row = draft.routing[index];
    const populated = Boolean(
      row.city_id || row.to_city || row.from_city || row.program || row.travel_by || row.day_name,
    );
    if (populated && !window.confirm(`Delete Day ${row.day}?`)) return;
    if (row.is_day_zero || row.day === 0) {
      set({
        routing: draft.routing.filter((_, itemIndex) => itemIndex !== index),
        transport: draft.transport.map((line) => ({ ...line, per_route_day_rates: undefined })),
      });
      return;
    }
    const dayZero = draft.routing.find((item) => item.is_day_zero || item.day === 0);
    const remaining = draft.routing.filter(
      (item, itemIndex) => itemIndex !== index && !(item.is_day_zero || item.day === 0),
    );
    const normalized = normalizeTourRows(remaining);
    set({
      routing: dayZero
        ? [
            {
              ...dayZero,
              day: 0,
              is_day_zero: true,
              date: routingDate(-1),
              overnight: false,
            },
            ...normalized,
          ]
        : normalized,
      nights: Math.max(1, normalized.length - 1),
    });
  };

  const OVERNIGHT_NONE = "__none__";

  return (
    <div className="space-y-4">
      <h2 className="text-lg font-semibold">Day-by-Day Routing</h2>
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={addDayZero}
          disabled={draft.routing.some((row) => row.is_day_zero || row.day === 0)}
        >
          <Plus className="mr-1 h-4 w-4" /> Add Day 0
        </Button>
        <Button type="button" variant="outline" size="sm" onClick={() => insertDay(0)}>
          <Plus className="mr-1 h-4 w-4" /> Insert before Day 1
        </Button>
      </div>
      <div className={cn("border border-[#E5E7EB] rounded-lg overflow-x-auto", draft.query_type === "Brochure" && "brochure-routing")}>
        <table className="w-full text-sm min-w-[900px] border-collapse">
          <thead className="bg-[#F3F4F6] text-[11px] uppercase text-muted-foreground tracking-wide">
            <tr className="border-b border-[#E5E7EB]">
              <th className="text-left p-2 w-[50px]">Day</th>
              <th className="text-left p-2 w-[65px]">Day Name</th>
              <th className="text-left p-2 w-[90px]">Date</th>
              <th className="text-left p-2 w-[80px]">From</th>
              <th className="text-left p-2 w-[200px]">To</th>
              <th className="text-left p-2 w-[120px]">Overnight</th>
              <th className="text-left p-2 w-[110px]">Travel By</th>
              <th className="text-left p-2 w-[200px]">Tour Title</th>
              <th className="text-right p-2 w-[82px]">Actions</th>
            </tr>
          </thead>
          <tbody>
            {draft.routing.map((r, i) => {
              const isLast = i === draft.routing.length - 1;
              const fromDefault =
                i === 0
                  ? draft.tour_start_city || draft.departure_city
                  : cityName(draft.routing[i - 1]?.city_id || "") ||
                    draft.routing[i - 1]?.to_city ||
                    "";
              const weekday =
                draft.has_dates !== false && r.date
                  ? new Date(r.date).toLocaleDateString("en-US", { weekday: "long" })
                  : `Day ${r.day}`;
              return (
                <React.Fragment key={i}>
                  <tr
                    className="bg-white border-b border-[#E5E7EB] align-middle"
                    style={{ minHeight: 56 }}
                  >
                    <td data-field="Day" className="p-2 font-semibold align-middle">Day {r.day}</td>
                    <td data-field="Day Name" className="p-2 align-middle">
                      <Input
                        className="h-8 text-xs"
                        value={r.day_name || weekday}
                        onChange={(e) => updateRow(i, { day_name: e.target.value })}
                      />
                    </td>
                    <td data-field="Date" className="p-2 text-xs align-middle">
                      {draft.has_dates === false ? (
                        <span className="text-muted-foreground">—</span>
                      ) : (
                        fmtDateShort(r.date)
                      )}
                    </td>
                    <td data-field="From" className="p-2 text-xs align-middle">
                      {(() => {
                        const currentName = r.from_city ?? fromDefault;
                        const currentId = d.cities.find((c) => c.name === currentName)?.id || "";
                        return (
                          <Select
                            value={currentId || "__custom__"}
                            onValueChange={(v) => {
                              if (v === "__custom__") return;
                              const nm = d.cities.find((c) => c.id === v)?.name || "";
                              updateRow(i, { from_city: nm });
                            }}
                          >
                            <SelectTrigger className="h-8 text-xs">
                              <SelectValue placeholder={currentName || "From city…"}>
                                {currentName || "Select"}
                              </SelectValue>
                            </SelectTrigger>
                            <SelectContent>
                              {[...activeRoutingCities]
                                .sort((a, b) =>
                                  a.name.localeCompare(b.name, undefined, { sensitivity: "base" }),
                                )
                                .map((c) => (
                                  <SelectItem key={c.id} value={c.id}>
                                    {c.name}
                                  </SelectItem>
                                ))}
                            </SelectContent>
                          </Select>
                        );
                      })()}
                    </td>

                    <td data-field="To" className="p-2 align-middle w-[200px]">
                      {(() => {
                        const selected =
                          r.to_city_ids && r.to_city_ids.length > 0
                            ? r.to_city_ids
                            : r.to_city_id
                              ? [r.to_city_id]
                              : [];
                        const finalCity = isLast
                          ? d.cities.find(
                              (city) =>
                                city.name.toLowerCase() === draft.tour_end_city?.toLowerCase(),
                            )
                          : undefined;
                        const finalCityId = finalCity?.id;
                        const available = activeRoutingCities
                          .filter((c) => !selected.includes(c.id))
                          .sort((a, b) =>
                            a.name.localeCompare(b.name, undefined, { sensitivity: "base" }),
                          );
                        const addCity = (v: string) => {
                          const next =
                            isLast && finalCityId
                              ? [
                                  ...selected.filter((id) => id !== finalCityId && id !== v),
                                  v,
                                  finalCityId,
                                ]
                              : Array.from(new Set([...selected, v]));
                          const primary = isLast && finalCityId ? finalCityId : next[0];
                          const shouldMirror =
                            !r.city_id || r.city_id === r.to_city_id || selected.length === 0;
                          updateRow(i, {
                            to_city_ids: next,
                            to_city_id: primary,
                            to_city:
                              isLast && draft.tour_end_city
                                ? draft.tour_end_city
                                : cityName(primary),
                            ...(isLast
                              ? { city_id: primary }
                              : shouldMirror
                                ? { city_id: primary }
                                : {}),
                          });
                        };
                        const removeCity = (id: string) => {
                          if (isLast && id === finalCityId) return;
                          const next = selected.filter((x) => x !== id);
                          const primary = isLast && finalCityId ? finalCityId : next[0] || "";
                          updateRow(i, {
                            to_city_ids: next,
                            to_city_id: primary,
                            to_city:
                              isLast && draft.tour_end_city
                                ? draft.tour_end_city
                                : cityName(primary),
                            ...(isLast ? { city_id: primary } : {}),
                          });
                        };
                        return (
                          <>
                            {selected.length > 0 && (
                              <div className="flex flex-wrap gap-1 mb-1">
                                {selected.map((id) => (
                                  <span
                                    key={id}
                                    className="inline-flex items-center gap-1 text-[11px] px-2 py-0.5 rounded-full bg-accent/15 text-accent border border-accent/30"
                                  >
                                    {cityName(id) || id}
                                    {!(isLast && id === finalCityId) && (
                                      <button
                                        type="button"
                                        onClick={() => removeCity(id)}
                                        className="hover:text-destructive"
                                        title="Remove"
                                      >
                                        <X className="h-3 w-3" />
                                      </button>
                                    )}
                                  </span>
                                ))}
                              </div>
                            )}
                            <Select value="" onValueChange={addCity}>
                              <SelectTrigger className="h-8">
                                <SelectValue
                                  placeholder={
                                    selected.length === 0
                                      ? isLast
                                        ? "Departure city…"
                                        : "Add destination…"
                                      : "+ Add another destination"
                                  }
                                />
                              </SelectTrigger>
                              <SelectContent>
                                {available.map((c) => (
                                  <SelectItem key={c.id} value={c.id}>
                                    {c.name}
                                  </SelectItem>
                                ))}
                              </SelectContent>
                            </Select>
                            {isLast && selected.length === 0 && !draft.tour_end_city && (
                              <Input
                                className="h-7 text-[11px] mt-1"
                                placeholder="or type departure city"
                                value={r.to_city && !r.to_city_id ? r.to_city : ""}
                                onChange={(e) => updateRow(i, { to_city: e.target.value })}
                              />
                            )}
                          </>
                        );
                      })()}
                    </td>

                    <td data-field="Overnight" className="p-2 align-middle w-[120px]">
                      {isLast ? (
                        <span className="text-[11px] text-muted-foreground italic">Departure</span>
                      ) : r.is_day_zero || r.day === 0 ? (
                        <div className="space-y-2">
                          <Select
                            value={r.city_id || OVERNIGHT_NONE}
                            onValueChange={(v) =>
                              updateRow(i, { city_id: v === OVERNIGHT_NONE ? "" : v })
                            }
                          >
                            <SelectTrigger className="h-8">
                              <SelectValue placeholder="Arrival city…" />
                            </SelectTrigger>
                            <SelectContent>
                              <SelectItem value={OVERNIGHT_NONE}>— None —</SelectItem>
                              {[...activeRoutingCities]
                                .sort((a, b) =>
                                  a.name.localeCompare(b.name, undefined, { sensitivity: "base" }),
                                )
                                .map((c) => (
                                  <SelectItem key={c.id} value={c.id}>
                                    {c.name}
                                  </SelectItem>
                                ))}
                            </SelectContent>
                          </Select>
                          <label className="flex items-center gap-1 text-[10px] text-muted-foreground">
                            <Checkbox
                              checked={!!r.overnight}
                              disabled={!r.city_id}
                              onCheckedChange={(checked) =>
                                updateRow(i, { overnight: checked === true })
                              }
                            />
                            Overnight stay
                          </label>
                        </div>
                      ) : (
                        <Select
                          value={r.city_id || OVERNIGHT_NONE}
                          onValueChange={(v) =>
                            updateRow(i, { city_id: v === OVERNIGHT_NONE ? "" : v })
                          }
                        >
                          <SelectTrigger className="h-8">
                            <SelectValue placeholder="Stay city…" />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value={OVERNIGHT_NONE}>— None —</SelectItem>
                            {[...activeRoutingCities]
                              .sort((a, b) =>
                                a.name.localeCompare(b.name, undefined, { sensitivity: "base" }),
                              )
                              .map((c) => (
                                <SelectItem key={c.id} value={c.id}>
                                  {c.name}
                                </SelectItem>
                              ))}
                          </SelectContent>
                        </Select>
                      )}
                    </td>
                    <td data-field="Travel By" className="p-2 align-middle w-[110px]">
                      <div className="flex gap-1">
                        <Select
                          value={r.travel_by || ""}
                          onValueChange={(v) =>
                            updateRow(i, {
                              travel_by: v === "__none__" ? undefined : v as RoutingDay["travel_by"],
                              ...(v === "__none__" ? { travel_by_detail: undefined } : {}),
                              // A mode owns its own details: never reinterpret hidden train data as a flight/bus value.
                              transport_details: {},
                              transport_expanded: v !== "__none__",
                            })
                          }
                        >
                          <SelectTrigger className="h-8 text-xs">
                            <SelectValue placeholder="Mode" />
                          </SelectTrigger>
                          <SelectContent>
                            {draft.query_type === "Brochure" && <SelectItem value="__none__">— No travel mode —</SelectItem>}
                            <SelectItem value="Road">Road</SelectItem>
                            <SelectItem value="Train">Train</SelectItem>
                            <SelectItem value="Flight">Flight</SelectItem>
                            <SelectItem value="Bus">Bus</SelectItem>
                            <SelectItem value="Self Drive">Self Drive</SelectItem>
                          </SelectContent>
                        </Select>
                        {r.travel_by && (
                          <button
                            type="button"
                            title={r.transport_expanded ? "Hide details" : "Show details"}
                            onClick={() =>
                              updateRow(i, { transport_expanded: !r.transport_expanded })
                            }
                            className="h-8 w-8 shrink-0 flex items-center justify-center rounded-md border hover:bg-muted"
                          >
                            {r.transport_expanded ? (
                              <ChevronDown className="h-3.5 w-3.5" />
                            ) : (
                              <ChevronRight className="h-3.5 w-3.5" />
                            )}
                          </button>
                        )}
                      </div>
                    </td>
                    <td data-field="Tour Title" className="p-2 align-middle w-[240px]">
                      {(() => {
                        const toIds =
                          r.to_city_ids && r.to_city_ids.length > 0
                            ? r.to_city_ids
                            : r.to_city_id
                              ? [r.to_city_id]
                              : [];
                        const fromName = r.from_city ?? fromDefault;
                        const fromId = d.cities.find((c) => c.name === fromName)?.id || "";
                        const allIds: string[] = [];
                        if (fromId) allIds.push(fromId);
                        toIds.forEach((id) => {
                          if (id && !allIds.includes(id)) allIds.push(id);
                        });
                        if (r.city_id && !allIds.includes(r.city_id)) allIds.push(r.city_id);
                        const getTourOptionsForCity = (routingCityId: string) => {
                          if (!routingCityId) return [] as Array<{ id: string; title: string }>;
                          const cityNameRaw =
                            d.cities.find((c) => c.id === routingCityId)?.name ?? "";
                          const normalized = cityNameRaw.trim().toLowerCase();
                          if (!normalized) return [] as Array<{ id: string; title: string }>;
                          const destCity = d.destination_cities.find(
                            (c) => c.name.trim().toLowerCase() === normalized,
                          );
                          if (!destCity) return [] as Array<{ id: string; title: string }>;
                          return [...d.destination_tours]
                            .filter((tour) => tour.city_id === destCity.id && !tour.archived_at)
                            .sort((a, b) => tourCodeOf(a).localeCompare(tourCodeOf(b)));
                        };
                        const selectedMap = r.tours_selected_by_city || {};
                        const selectedIdMap = r.tour_ids_by_city || {};
                        const selectedCodeMap = r.tour_codes_by_city || {};
                        const toggle = (cid: string, tour: { id: string; title: string; tour_code?: string }) => {
                          const list = selectedMap[cid] || [];
                          const idList = selectedIdMap[cid] || [];
                          const codeList = selectedCodeMap[cid] || [];
                          const code = tourCodeOf(tour);
                          const isSelected = list.includes(tour.title) || idList.includes(tour.id);
                          const next = isSelected
                            ? list.filter((title) => title !== tour.title)
                            : [...list, tour.title];
                          const nextIds = isSelected
                            ? idList.filter((id) => id !== tour.id)
                            : [...idList, tour.id];
                          const nextCodes = isSelected
                            ? codeList.filter((value) => value !== code)
                            : [...codeList, code];
                          updateRow(i, {
                            tours_selected_by_city: { ...selectedMap, [cid]: next },
                            tour_ids_by_city: { ...selectedIdMap, [cid]: nextIds },
                            tour_codes_by_city: { ...selectedCodeMap, [cid]: nextCodes },
                          });
                        };
                        if (allIds.length === 0) {
                          return (
                            <span className="text-[11px] text-muted-foreground italic">
                              Set FROM/TO first
                            </span>
                          );
                        }
                        return (
                          <div className="flex flex-col gap-1">
                            {allIds.map((cid) => {
                              const cityTours = getTourOptionsForCity(cid);
                              const selected = selectedMap[cid] || [];
                              const nm = cityName(cid) || cid;
                              return (
                                <Popover key={cid}>
                                  <PopoverTrigger asChild>
                                    <button
                                      type="button"
                                      className="h-7 w-full flex items-center gap-1.5 text-[11px] px-2 border rounded hover:bg-muted text-left"
                                    >
                                      <span
                                        className="text-muted-foreground truncate w-[64px]"
                                        title={nm}
                                      >
                                        {nm}
                                      </span>
                                      <span className="flex-1 truncate">
                                        {selected.length === 0
                                          ? cityTours.length
                                            ? "Select tours…"
                                            : "No tours"
                                          : `${selected.length} tour${selected.length === 1 ? "" : "s"}`}
                                      </span>
                                      <ChevronDown className="h-3 w-3 shrink-0" />
                                    </button>
                                  </PopoverTrigger>
                                  <PopoverContent
                                    align="start"
                                    className="w-72 p-2 max-h-72 overflow-auto"
                                  >
                                    {cityTours.length === 0 ? (
                                      <div className="text-xs text-muted-foreground p-2">
                                        No tours defined for {nm}.
                                      </div>
                                    ) : (
                                      cityTours.map((tour) => (
                                        <label
                                          key={tour.id}
                                          className="flex items-start gap-2 py-1 px-1 rounded hover:bg-muted cursor-pointer text-xs"
                                        >
                                          <Checkbox
                                            checked={
                                              selected.includes(tour.title) ||
                                              (selectedIdMap[cid] || []).includes(tour.id)
                                            }
                                            onCheckedChange={() => toggle(cid, tour)}
                                            className="mt-0.5"
                                          />
                                          <span className="flex-1">{tour.title}</span>
                                        </label>
                                      ))
                                    )}
                                  </PopoverContent>
                                </Popover>
                              );
                            })}
                          </div>
                        );
                      })()}
                    </td>
                    <td data-field="Actions" className="p-2 align-middle">
                      <div className="flex justify-end gap-1">
                        {!r.is_day_zero && (
                          <button
                            type="button"
                            title={`Add day after Day ${r.day}`}
                            onClick={() =>
                              insertDay(
                                draft.routing
                                  .filter((row) => !(row.is_day_zero || row.day === 0))
                                  .findIndex((row) => row === r) + 1,
                              )
                            }
                            className="h-8 w-8 inline-flex items-center justify-center rounded-md border hover:bg-muted"
                          >
                            <Plus className="h-3.5 w-3.5" />
                          </button>
                        )}
                        <button
                          type="button"
                          title={`Delete Day ${r.day}`}
                          onClick={() => deleteDay(i)}
                          className="h-8 w-8 inline-flex items-center justify-center rounded-md border hover:bg-destructive/10 hover:text-destructive"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>

                  {r.travel_by && r.transport_expanded && (
                    <tr key={`${i}-details`} className="border-b border-[#E5E7EB] bg-muted/20">
                      <td colSpan={9} className="p-3">
                        <DayTransportPanel
                          mode={r.travel_by}
                          details={r.transport_details || {}}
                          onChange={(patch) =>
                            updateRow(i, {
                              transport_details: { ...(r.transport_details || {}), ...patch },
                            })
                          }
                          defaultFrom={r.from_city ?? fromDefault}
                          defaultTo={cityName(r.to_city_id || r.city_id) || r.to_city || ""}
                          defaultDate={r.date}
                        />
                      </td>
                    </tr>
                  )}
                </React.Fragment>
              );
            })}
            <tr>
              <td colSpan={9} className="p-0 text-center">
                <button
                  type="button"
                  className="w-full py-1 text-xs text-primary hover:bg-primary/5"
                  onClick={() =>
                    insertDay(
                      draft.routing.filter((row) => !(row.is_day_zero || row.day === 0)).length,
                    )
                  }
                >
                  + Add day after final day
                </button>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      {draft.query_type !== "Brochure" && draft.program_mode === "new" && <Card className="border-dashed border-primary/30 bg-primary/[0.03] p-4">
        <label className="flex cursor-pointer items-start gap-3">
          <Checkbox
            checked={!!draft.save_program_as_new}
            onCheckedChange={(checked) =>
              set({
                save_program_as_new: checked === true,
                new_program_name:
                  checked === true
                    ? draft.new_program_name || draft.program_name || ""
                    : draft.new_program_name,
              })
            }
            className="mt-0.5"
          />
          <span>
            <span className="block text-sm font-semibold">
              Save this finalized customized routing as a new Programme
            </span>
            <span className="block text-xs text-muted-foreground">
              This checkbox only records intent. It does not save a Programme or Itinerary Master record.
            </span>
          </span>
        </label>
        {draft.save_program_as_new && (
          <div className="mt-4 grid gap-3 md:grid-cols-[1fr_220px]">
            <div>
              <Label>Program Name</Label>
              <Input
                value={draft.new_program_name || ""}
                onChange={(event) => set({
                  new_program_name: event.target.value,
                  program_name: event.target.value,
                })}
                placeholder="Name the customized program"
              />
            </div>
            <div>
              <Label>Program Code</Label>
              <Input
                value={draft.new_program_code || ""}
                onChange={(event) => set({
                  new_program_code: event.target.value.toUpperCase(),
                  program_code: event.target.value.toUpperCase(),
                })}
                placeholder="Auto-generated"
                className="font-mono"
              />
            </div>
          </div>
        )}
        {draft.save_program_as_new && !routingAlreadySaved && routingSaveErrors.length > 0 && (
          <p role="alert" className="mt-3 text-xs text-amber-800">
            Save requirements: {routingSaveErrors.join(" ")}
          </p>
        )}
        <div className="mt-4 flex flex-wrap items-center gap-3">
          <Button
            type="button"
            onClick={() => void onSaveCustomizedRouting()}
            disabled={!draft.save_program_as_new || routingAlreadySaved || routingSaveErrors.length > 0}
          >
            <Save className="mr-2 h-4 w-4" /> Save Routing to Itinerary Master
          </Button>
          {routingAlreadySaved && (
            <Badge className="bg-emerald-100 text-emerald-800 hover:bg-emerald-100">
              Routing Saved · Draft
            </Badge>
          )}
        </div>
        <p className="mt-2 text-xs text-muted-foreground">
          Continue only saves this routing inside the current quotation. It never creates a shared Programme or Itinerary; saving here does not complete Brochure Costing or publish to the Portal.
        </p>
      </Card>}
    </div>
  );
}

// Stable component identity keeps focus while the routing draft is updated.
const DayTransportField = ({ label, children }: { label: string; children: React.ReactNode }) => (
    <div className="space-y-1">
      <label className="text-[11px] uppercase tracking-wide text-muted-foreground">{label}</label>
      {children}
    </div>
  );

function DayTransportPanel({
  mode,
  details,
  onChange,
  defaultFrom,
  defaultTo,
  defaultDate,
}: {
  mode: NonNullable<RoutingDay["travel_by"]>;
  details: NonNullable<RoutingDay["transport_details"]>;
  onChange: (patch: Partial<NonNullable<RoutingDay["transport_details"]>>) => void;
  defaultFrom?: string;
  defaultTo?: string;
  defaultDate?: string;
}) {
  const cls = "h-8 text-xs";

  if (mode === "Flight") {
    return (
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <DayTransportField label="Airline">
          <Input
            className={cls}
            value={details.airline || ""}
            onChange={(e) => onChange({ airline: e.target.value })}
            placeholder="IndiGo"
          />
        </DayTransportField>
        <DayTransportField label="Flight Number">
          <Input
            className={cls}
            value={details.flight_number || ""}
            onChange={(e) => onChange({ flight_number: e.target.value })}
            placeholder="6E-214"
          />
        </DayTransportField>
        <DayTransportField label="From City">
          <Input
            className={cls}
            value={details.from_city ?? defaultFrom ?? ""}
            onChange={(e) => onChange({ from_city: e.target.value })}
          />
        </DayTransportField>
        <DayTransportField label="To City">
          <Input
            className={cls}
            value={details.to_city ?? defaultTo ?? ""}
            onChange={(e) => onChange({ to_city: e.target.value })}
          />
        </DayTransportField>
        <DayTransportField label="Departure Time">
          <Input
            type="time"
            className={cls}
            value={details.departure_time || ""}
            onChange={(e) => onChange({ departure_time: e.target.value })}
          />
        </DayTransportField>
        <DayTransportField label="Arrival Time">
          <Input
            type="time"
            className={cls}
            value={details.arrival_time || ""}
            onChange={(e) => onChange({ arrival_time: e.target.value })}
          />
        </DayTransportField>
        <DayTransportField label="Flight Type">
          <div className="flex h-8 items-center gap-2">
            <Switch
              checked={!!details.is_overnight}
              onCheckedChange={(checked) => onChange({ is_overnight: checked })}
            />
            <span className="text-xs text-muted-foreground">
              {details.is_overnight ? "Overnight Flight" : "Same Day Flight"}
            </span>
          </div>
        </DayTransportField>
      </div>
    );
  }

  if (mode === "Train") {
    return (
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <DayTransportField label="Train Name">
          <Input
            className={cls}
            value={details.train_name || ""}
            onChange={(e) => onChange({ train_name: e.target.value })}
            placeholder="Vande Bharat"
          />
        </DayTransportField>
        <DayTransportField label="Train Number">
          <Input
            className={cls}
            value={details.train_number || ""}
            onChange={(e) => onChange({ train_number: e.target.value })}
            placeholder="20171"
          />
        </DayTransportField>
        <DayTransportField label="Boarding Station">
          <Input
            className={cls}
            value={details.boarding_station ?? defaultFrom ?? ""}
            onChange={(e) => onChange({ boarding_station: e.target.value })}
          />
        </DayTransportField>
        <DayTransportField label="Destination Station">
          <Input
            className={cls}
            value={details.destination_station ?? defaultTo ?? ""}
            onChange={(e) => onChange({ destination_station: e.target.value })}
          />
        </DayTransportField>
        <DayTransportField label="Departure Time">
          <Input
            type="time"
            className={cls}
            value={details.departure_time || ""}
            onChange={(e) => onChange({ departure_time: e.target.value })}
          />
        </DayTransportField>
        <DayTransportField label="Arrival Time">
          <Input
            type="time"
            className={cls}
            value={details.arrival_time || ""}
            onChange={(e) => onChange({ arrival_time: e.target.value })}
          />
        </DayTransportField>
        <DayTransportField label="Overnight Train">
          <div className="flex h-8 items-center gap-2">
            <Switch
              checked={!!details.is_overnight}
              onCheckedChange={(checked) => onChange({ is_overnight: checked })}
            />
            <span className="text-xs text-muted-foreground">
              {details.is_overnight ? "Arrives next day" : "Same-day journey"}
            </span>
          </div>
        </DayTransportField>
      </div>
    );
  }

  if (mode === "Bus") {
    return (
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <DayTransportField label="Bus Number">
          <Input
            className={cls}
            value={details.bus_number || ""}
            onChange={(e) => onChange({ bus_number: e.target.value })}
          />
        </DayTransportField>
        <DayTransportField label="From">
          <Input
            className={cls}
            value={details.from_city ?? defaultFrom ?? ""}
            onChange={(e) => onChange({ from_city: e.target.value })}
          />
        </DayTransportField>
        <DayTransportField label="To">
          <Input
            className={cls}
            value={details.to_city ?? defaultTo ?? ""}
            onChange={(e) => onChange({ to_city: e.target.value })}
          />
        </DayTransportField>
        <DayTransportField label="Departure Time">
          <Input
            type="time"
            className={cls}
            value={details.departure_time || ""}
            onChange={(e) => onChange({ departure_time: e.target.value })}
          />
        </DayTransportField>
        <DayTransportField label="Arrival Time">
          <Input
            type="time"
            className={cls}
            value={details.arrival_time || ""}
            onChange={(e) => onChange({ arrival_time: e.target.value })}
          />
        </DayTransportField>
        <DayTransportField label="Overnight Bus">
          <div className="flex h-8 items-center gap-2">
            <Switch
              checked={!!details.is_overnight}
              onCheckedChange={(checked) => onChange({ is_overnight: checked })}
            />
            <span className="text-xs text-muted-foreground">
              {details.is_overnight ? "Arrives next day" : "Same-day journey"}
            </span>
          </div>
        </DayTransportField>
      </div>
    );
  }

  if (mode === "Road") {
    return (
      <div className="grid grid-cols-2 md:grid-cols-3 gap-3">
        <DayTransportField label="Distance (km)">
          <Input
            type="number"
            min={0}
            className={cls}
            value={details.distance_km || ""}
            onChange={(e) => onChange({ distance_km: Number(e.target.value) || 0 })}
          />
        </DayTransportField>
        <DayTransportField label="Estimated Travel Time">
          <Input
            className={cls}
            value={details.travel_time || ""}
            onChange={(e) => onChange({ travel_time: e.target.value })}
            placeholder="e.g. 3 hr 30 min"
          />
        </DayTransportField>
        <DayTransportField label="Remarks">
          <Input
            className={cls}
            value={details.remarks || ""}
            onChange={(e) => onChange({ remarks: e.target.value })}
          />
        </DayTransportField>
      </div>
    );
  }

  if (mode === "Self Drive") {
    return (
      <div className="grid grid-cols-2 md:grid-cols-3 gap-3">
        <DayTransportField label="Distance (km)">
          <Input
            type="number"
            min={0}
            className={cls}
            value={details.distance_km || ""}
            onChange={(e) => onChange({ distance_km: Number(e.target.value) || 0 })}
          />
        </DayTransportField>
        <DayTransportField label="Estimated Travel Time">
          <Input
            className={cls}
            value={details.travel_time || ""}
            onChange={(e) => onChange({ travel_time: e.target.value })}
            placeholder="e.g. 3 hr 30 min"
          />
        </DayTransportField>
        <DayTransportField label="Remarks">
          <Input
            className={cls}
            value={details.remarks || ""}
            onChange={(e) => onChange({ remarks: e.target.value })}
          />
        </DayTransportField>
      </div>
    );
  }

  // Helicopter / Boat / Walk / Custom
  return (
    <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
      <DayTransportField label="From">
        <Input
          className={cls}
          value={details.from_city ?? defaultFrom ?? ""}
          onChange={(e) => onChange({ from_city: e.target.value })}
        />
      </DayTransportField>
      <DayTransportField label="To">
        <Input
          className={cls}
          value={details.to_city ?? defaultTo ?? ""}
          onChange={(e) => onChange({ to_city: e.target.value })}
        />
      </DayTransportField>
      <DayTransportField label="Departure Time">
        <Input
          type="time"
          className={cls}
          value={details.departure_time || ""}
          onChange={(e) => onChange({ departure_time: e.target.value })}
        />
      </DayTransportField>
      <DayTransportField label="Arrival Time">
        <Input
          type="time"
          className={cls}
          value={details.arrival_time || ""}
          onChange={(e) => onChange({ arrival_time: e.target.value })}
        />
      </DayTransportField>
      <div className="md:col-span-4">
        <DayTransportField label="Remarks">
          <Input
            className={cls}
            value={details.remarks || ""}
            onChange={(e) => onChange({ remarks: e.target.value })}
          />
        </DayTransportField>
      </div>
    </div>
  );
}

// ============================================================
// STEP 6–15 are imported from separate files; we include them here
// (already imported as Step10, Step11, etc.)
// ============================================================

// ============================================================
// STEP 18 — Optional supplements
// ============================================================
function Step18({ draft, set }: StepProps) {
  const d = useDB();
  const land = buildLandPart(draft, d);
  const pricingPax = Math.max(1, effectivePaxForPricing(draft));

  const routingCities = new Set(
    draft.routing
      .map((r) => d.cities.find((c) => c.id === (r.to_city_id || r.city_id))?.name)
      .filter(Boolean) as string[],
  );
  const suggActs = d.activities.filter((a) => {
    if (!a.is_active) return false;
    if (draft.activities.some((x) => x.activity_id === a.id)) return false;
    const dest = d.activity_destinations.find((x) => x.id === a.destination_id)?.name;
    return dest && routingCities.has(dest);
  });
  const activitySupplements = Array.from(
    land.rows.reduce((map, row) => {
      row.activity_opts
        .filter((item) => !item.checked)
        .forEach((item) => {
          const current = map.get(item.id) ?? { id: item.id, name: item.label, rate: 0 };
          current.rate += item.amount;
          map.set(item.id, current);
        });
      return map;
    }, new Map<string, { id: string; name: string; rate: number }>()),
  ).map(([, item]) => item);
  const miscSupplements = Array.from(
    land.rows.reduce((map, row) => {
      row.misc_opts
        .filter((item) => !item.checked)
        .forEach((item) => {
          const current = map.get(item.id) ?? { id: item.id, name: item.label, rate: 0 };
          current.rate += item.amount;
          map.set(item.id, current);
        });
      return map;
    }, new Map<string, { id: string; name: string; rate: number }>()),
  ).map(([, item]) => item);
  // Guide alternatives are consolidated by language/service, never shown as a
  // tour-by-tour dump. This also avoids adding English + Hindi + Language as
  // one misleading combined price.
  const guideSupplements = Array.from(
    land.rows.reduce((map, row) => {
      row.guide_opts
        .filter((item) => !item.checked)
        .forEach((item) => {
          const current = map.get(item.label) ?? { name: `${item.label} guide charges`, rate: 0 };
          current.rate += item.amount;
          map.set(item.label, current);
        });
      return map;
    }, new Map<string, { name: string; rate: number }>()),
  ).map(([, item]) => item);
  const entranceTotal = land.rows.reduce(
    (sum, row) =>
      sum +
      row.entrance_opts
        .filter((item) => !item.checked)
        .reduce((itemSum, item) => itemSum + item.amount, 0),
    0,
  );
  const calculatedSupplements = [
    ...guideSupplements.map((item) => ({
      ...item,
      note: "Combined across the applicable itinerary days",
    })),
    ...(entranceTotal > 0
      ? [
          {
            name: "Monument entrance charges",
            rate: entranceTotal,
            note: "Combined entrance total for the selected traveller category",
          },
        ]
      : []),
  ];
  const hasOptional = (name: string, activityId?: string) =>
    draft.optionals.some(
      (line) =>
        (activityId && line.activity_id === activityId) ||
        line.custom_name?.toLowerCase() === name.toLowerCase(),
    );
  const addOptional = (name: string, rate: number, activityId?: string) => {
    if (!rate || hasOptional(name, activityId)) return;
    set({
      optionals: [
        ...draft.optionals,
        { id: uid(), custom_name: name, activity_id: activityId, qty: 1, rate },
      ],
    });
  };

  return (
    <div className="space-y-6">
      <h2 className="text-lg font-semibold">Optional Add-Ons</h2>
      <p className="text-sm text-muted-foreground">
        Choose only the supplements that should appear outside the package price.
      </p>

      <Card className="p-4">
        <div className="section-label mb-2">Activities excluded from the package</div>
        {activitySupplements.length === 0 ? (
          <p className="text-xs text-muted-foreground">
            No selected activity was excluded in Step 8.
          </p>
        ) : (
          <ul className="space-y-2">
            {activitySupplements.map((item) => {
              const source = draft.activities.find((line) => line.id === item.id);
              return (
                <li key={item.id} className="flex justify-between items-center gap-3 text-sm">
                  <span>
                    {item.name} · {inr(item.rate)}
                  </span>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={hasOptional(item.name, source?.activity_id)}
                    onClick={() => addOptional(item.name, item.rate, source?.activity_id)}
                  >
                    {hasOptional(item.name, source?.activity_id) ? "Selected" : "Add optional"}
                  </Button>
                </li>
              );
            })}
          </ul>
        )}
      </Card>

      {(miscSupplements.length > 0 || suggActs.length > 0) && (
        <Card className="p-4 space-y-4">
          {miscSupplements.length > 0 && (
            <div>
              <div className="section-label mb-2">
                Miscellaneous services excluded from the package
              </div>
              <ul className="space-y-2">
                {miscSupplements.map((item) => (
                  <li key={item.id} className="flex items-center justify-between gap-3 text-sm">
                    <span>
                      {item.name} · {inr(item.rate)}
                    </span>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={hasOptional(item.name)}
                      onClick={() => addOptional(item.name, item.rate)}
                    >
                      {hasOptional(item.name) ? "Selected" : "Add optional"}
                    </Button>
                  </li>
                ))}
              </ul>
            </div>
          )}
          {suggActs.length > 0 && (
            <div>
              <div className="section-label mb-2">Other itinerary activity suggestions</div>
              <ul className="space-y-2">
                {suggActs.map((activity) => {
                  const rate = activityRateForPax(activity, pricingPax);
                  return (
                    <li
                      key={activity.id}
                      className="flex items-center justify-between gap-3 text-sm"
                    >
                      <span>
                        {activity.activity_name} · {inr(rate)}
                      </span>
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={hasOptional(activity.activity_name, activity.id)}
                        onClick={() => addOptional(activity.activity_name, rate, activity.id)}
                      >
                        {hasOptional(activity.activity_name, activity.id)
                          ? "Selected"
                          : "Add optional"}
                      </Button>
                    </li>
                  );
                })}
              </ul>
            </div>
          )}
        </Card>
      )}

      <Card className="p-4">
        <div className="section-label mb-3">Calculated Service Supplements</div>
        {calculatedSupplements.length === 0 ? (
          <p className="text-xs text-muted-foreground">
            All calculated guide and entrance services are already included in the package.
          </p>
        ) : (
          <div className="grid gap-3 md:grid-cols-2">
            {calculatedSupplements.map((item) => (
              <div
                key={item.name}
                className="flex items-center justify-between gap-3 rounded-lg border p-3"
              >
                <div>
                  <div className="text-sm font-medium">{item.name}</div>
                  <div className="text-xs text-muted-foreground">{item.note}</div>
                  <div className="mt-1 text-sm font-semibold">{inr(item.rate)}</div>
                </div>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={!item.rate || hasOptional(item.name)}
                  onClick={() => addOptional(item.name, item.rate)}
                >
                  {hasOptional(item.name) ? "Selected" : "Add optional"}
                </Button>
              </div>
            ))}
          </div>
        )}
      </Card>

      <CustomAdd
        label="Quick optional — airfare, train, bus or other service"
        onAdd={(name, rate) =>
          set({
            optionals: [...draft.optionals, { id: uid(), custom_name: name, qty: 1, rate }],
          })
        }
      />
      {draft.optionals.map((x) => {
        const name =
          x.custom_name || d.activities.find((a) => a.id === x.activity_id)?.activity_name || "—";
        return (
          <div key={x.id} className="text-xs flex justify-between p-2 bg-muted/30 rounded">
            <span>Optional: {name}</span>
            <span>
              {inr(x.qty * x.rate)}
              <button
                className="ml-2 text-destructive"
                onClick={() => set({ optionals: draft.optionals.filter((y) => y.id !== x.id) })}
              >
                ×
              </button>
            </span>
          </div>
        );
      })}

      <div className="rounded-xl border border-blue-200 bg-blue-50/60 p-4 text-sm text-blue-900">
        Only selected supplements will appear in the quotation's optional section. They are kept
        outside the package cost, markup and GST calculations.
      </div>
    </div>
  );
}

function FinalizationPanel({
  draft,
  db,
  isFinalizing,
  onFinalize,
}: {
  draft: QuoteDraft;
  db: ReturnType<typeof useDB>;
  isFinalizing: boolean;
  onFinalize: () => void | Promise<void>;
}) {
  const review = validateQuoteForFinalization(draft, db);
  const version = draft.intended_version || 1;

  return (
    <Card className="mt-6 overflow-hidden border-primary/25">
      <div className="flex flex-col gap-3 border-b bg-primary/[0.04] p-5 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="text-base font-semibold">Generation control</div>
          <p className="mt-1 text-sm text-muted-foreground">
            {draft.revision_of_quote_id
              ? `This will create revision V${version}; the previous version remains unchanged.`
              : "This will create V1 and permanently lock the generated quotation."}
          </p>
        </div>
        <Badge
          variant="outline"
          className={cn(
            "w-fit",
            review.canFinalize
              ? "border-emerald-200 bg-emerald-50 text-emerald-700"
              : "border-red-200 bg-red-50 text-red-700",
          )}
        >
          {review.canFinalize ? "Ready to generate" : `${review.blockers.length} blocker(s)`}
        </Badge>
      </div>

      <div className="grid gap-5 p-5 lg:grid-cols-[1fr_280px]">
        <div className="space-y-3">
          {review.blockers.length > 0 && (
            <div className="rounded-lg border border-red-200 bg-red-50/70 p-4">
              <div className="mb-2 flex items-center gap-2 text-sm font-semibold text-red-800">
                <XCircle className="h-4 w-4" /> Resolve before generation
              </div>
              <ul className="space-y-1.5 text-sm text-red-800">
                {review.blockers.map((item) => (
                  <li key={item.code}>
                    <span className="font-medium">{item.section}:</span> {item.message}
                  </li>
                ))}
              </ul>
            </div>
          )}
          {review.warnings.length > 0 && (
            <div className="rounded-lg border border-amber-200 bg-amber-50/70 p-4">
              <div className="mb-2 flex items-center gap-2 text-sm font-semibold text-amber-900">
                <AlertCircle className="h-4 w-4" /> Review warnings
              </div>
              <ul className="space-y-1.5 text-sm text-amber-900">
                {review.warnings.map((item) => (
                  <li key={item.code}>
                    <span className="font-medium">{item.section}:</span> {item.message}
                  </li>
                ))}
              </ul>
            </div>
          )}
          {review.canFinalize && review.warnings.length === 0 && (
            <div className="flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50/70 p-4 text-sm text-emerald-800">
              <CheckCircle2 className="h-4 w-4" /> All mandatory data and calculation checks passed.
            </div>
          )}
        </div>

        <div className="rounded-lg border bg-muted/20 p-4">
          <div className="text-xs font-bold uppercase tracking-[0.14em] text-muted-foreground">
            Audit promise
          </div>
          <ul className="mt-3 space-y-2 text-xs text-muted-foreground">
            <li>• Linked Query: {draft.linked_query_id || "Not linked"}</li>
            <li>• {review.scenarios.length} costing variation(s) checked</li>
            <li>• Generated version cannot be edited or deleted</li>
            <li>• Any change starts a new revision with a reason</li>
          </ul>
          <Button
            className="mt-4 w-full"
            disabled={!review.canFinalize || isFinalizing}
            onClick={onFinalize}
          >
            <FileText className="mr-2 h-4 w-4" />
            {isFinalizing ? "Generating…" : `Generate & Lock V${version}`}
          </Button>
        </div>
      </div>
    </Card>
  );
}

// ============================================================
// Summary sidebar
// ============================================================
function SummarySidebar({ draft }: { draft: QuoteDraft }) {
  const d = useDB();
  const scope = getQuotationScope(draft.query_for, draft.commercial_mode);
  const routingNames = draft.routing
    .filter((r) => r.overnight)
    .map((r) => d.cities.find((c) => c.id === r.city_id)?.name)
    .filter(Boolean)
    .join(" → ");
  const running = useMemo(() => {
    const definition = draft.scenarios?.[0];
    const scenario = definition ? computeScenario(draft, definition, d) : null;
    return scenario?.grand_total ?? computeAddonsTotal(draft, d);
  }, [draft, d]);
  const endDate = addDaysISO(draft.start_date, draft.nights);
  const customer =
    draft.query_type === "B2B"
      ? draft.agent.agency || draft.agent.name
      : draft.query_type === "B2C"
        ? draft.guest.name
        : draft.program_name;
  const recipient =
    draft.query_type === "B2B"
      ? draft.agent.name
      : draft.query_type === "B2C"
        ? draft.guest.email || draft.guest.phone
        : draft.brochure.tour_type;
  const serviceTotal = scope.landPart
    ? draft.transport.length +
      draft.activities.length +
      draft.entrances.length +
      draft.guides.length +
      draft.misc.length
    : 0;
  const hotelOptions = scope.accommodationPart
    ? draft.hotel_options.filter((option) => option.selections.length > 0).length
    : 0;
  const readiness = [
    ...(draft.query_type === "Brochure" ? [] : [{ label: "Recipient", ready: !!customer }]),
    {
      label: "Trip brief",
      ready: draft.nights > 0 && (draft.query_type === "Brochure" || totalPax(draft) > 0),
    },
    ...(scope.program ? [{ label: "Programme", ready: !!draft.program_name }] : []),
    ...(scope.routing ? [{ label: "Routing", ready: isRoutingReady(draft) }] : []),
    ...(scope.accommodationPart
      ? [{ label: "Accommodation", ready: isRoutingReady(draft) && hotelOptions > 0 }]
      : []),
  ];
  const readyCount = readiness.filter((item) => item.ready).length;

  return (
    <div className="sticky top-4 space-y-3">
      <Card className="overflow-hidden shadow-sm">
        <div className="border-b bg-primary px-4 py-3 text-primary-foreground">
          <div className="text-[10px] font-bold uppercase tracking-[0.16em] opacity-75">
            {draft.query_type === "Brochure" ? "Brochure summary" : "Live quotation snapshot"}
          </div>
          <div className="mt-1 truncate text-sm font-bold">
            {customer || (draft.query_type === "Brochure" ? "Programme pending" : "Recipient not selected")}
          </div>
          {recipient && <div className="mt-0.5 truncate text-xs opacity-80">{recipient}</div>}
        </div>
        <div className="space-y-4 p-4 text-sm">
          <div className="flex items-center gap-2">
            {draft.query_type ? (
              <Badge>{draft.query_type}</Badge>
            ) : (
              <Badge variant="outline">Type pending</Badge>
            )}
            {draft.tour_type && draft.query_type !== "Brochure" && <Badge variant="secondary">{draft.tour_type}</Badge>}
          </div>

          {scope.program && (
            <SummaryField label="Programme" value={draft.program_name || "Not selected"} />
          )}
          <SummaryField
            label={draft.query_type === "Brochure" ? "Brochure validity" : "Travel"}
            value={
              draft.query_type === "Brochure"
                ? draft.brochure_validity_from && draft.brochure_validity_till
                  ? `${fmtDateShort(draft.brochure_validity_from)} – ${fmtDateShort(draft.brochure_validity_till)}`
                  : "Brochure validity"
                : draft.has_dates === false
                  ? "Day 1 → Day " + (draft.nights + 1)
                  : `${fmtDateShort(draft.start_date)} → ${fmtDateShort(endDate)}`
            }
            detail={`${draft.nights}N / ${draft.nights + 1}D`}
          />
          {draft.query_type === "Brochure" && (
            <SummaryField
              label="Specific departure"
              value={
                draft.has_dates === false
                  ? "Not selected - Day-number itinerary"
                  : `${fmtDateShort(draft.start_date)} → ${fmtDateShort(endDate)}`
              }
            />
          )}
          <SummaryField
            label="Travellers"
            value={
              draft.query_type === "Brochure"
                ? `${draft.pax_min || 0}–${draft.pax_max || 0} Pax`
                : draft.pax_mode === "range"
                  ? `${draft.pax_min || 0}–${draft.pax_max || 0} Pax`
                  : `${totalPax(draft)} Pax`
            }
            detail={
              draft.query_type === "Brochure"
                ? undefined
                : `${draft.adults}A · ${draft.ss}SS · ${draft.children.length}C`
            }
          />
          {scope.routing && <SummaryField label="Routing" value={routingNames || "Not prepared"} />}

          <div className="grid grid-cols-2 gap-2 border-t pt-3">
            <div className="rounded-lg bg-muted/50 p-2.5">
              <div className="text-[10px] uppercase text-muted-foreground">Services</div>
              <div className="mt-0.5 text-lg font-bold">{serviceTotal}</div>
            </div>
            <div className="rounded-lg bg-muted/50 p-2.5">
              <div className="text-[10px] uppercase text-muted-foreground">Hotel options</div>
              <div className="mt-0.5 text-lg font-bold">{hotelOptions}</div>
            </div>
          </div>
        </div>
      </Card>

      <Card className="p-4 shadow-sm">
        <div className="mb-3 flex items-center justify-between">
          <div className="text-xs font-bold uppercase tracking-[0.12em] text-muted-foreground">
            Readiness
          </div>
          <span className="text-xs font-semibold text-primary">
            {readyCount}/{readiness.length}
          </span>
        </div>
        <div className="space-y-2">
          {readiness.map((item) => (
            <div key={item.label} className="flex items-center justify-between text-xs">
              <span className={item.ready ? "text-foreground" : "text-muted-foreground"}>
                {item.label}
              </span>
              {item.ready ? (
                <CheckCircle2 className="h-4 w-4 text-emerald-600" />
              ) : (
                <Clock className="h-4 w-4 text-amber-500" />
              )}
            </div>
          ))}
        </div>
      </Card>

      <Card className="border-primary/15 bg-primary/[0.04] p-4 shadow-sm">
        <div className="text-[10px] font-bold uppercase tracking-[0.12em] text-muted-foreground">
          Selected package estimate
        </div>
        <div className="mt-1 text-xl font-bold text-primary">{inr(running)}</div>
        <div className="mt-1 text-[10px] leading-4 text-muted-foreground">
          Uses the same selected-component calculation as Final Review.
        </div>
      </Card>
    </div>
  );
}

function SummaryField({ label, value, detail }: { label: string; value: string; detail?: string }) {
  return (
    <div>
      <div className="text-[10px] font-bold uppercase tracking-[0.1em] text-muted-foreground">
        {label}
      </div>
      <div className="mt-0.5 text-sm font-semibold leading-5">{value}</div>
      {detail && <div className="text-[11px] text-muted-foreground">{detail}</div>}
    </div>
  );
}

// ============================================================
// NEW STEP 3 — Pax + Tour Type (StepTripBasics and sub-steps)
// ============================================================
function dateReviewPatch(draft: QuoteDraft): Partial<QuoteDraft> {
  const configured =
    draft.routing.some(
      (day) =>
        day.city_id ||
        day.to_city ||
        day.tour_ids_by_city ||
        day.tours_selected_by_city ||
        day.tour_title,
    ) ||
    draft.hotel_options.some(
      (option) =>
        option.selections.length > 0 || Object.keys(option.dynamic_allocations ?? {}).length > 0,
    );
  return configured
    ? {
        trip_date_review:
          "Trip dates changed. Review routing dates and hotel rate validity; existing selections and room allocations have been retained.",
      }
    : {};
}

function StepTripBasics({ draft, set }: StepProps) {
  return (
    <div className="space-y-8">
      {draft.trip_date_review && (
        <Card className="border-amber-300 bg-amber-50 p-3 text-sm text-amber-950">
          <div className="flex items-start gap-2">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
            <div className="flex-1">{draft.trip_date_review}</div>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="h-6 px-2 text-amber-950"
              onClick={() => set({ trip_date_review: undefined })}
            >
              Dismiss
            </Button>
          </div>
        </Card>
      )}
      {draft.query_type !== "Brochure" && (
      <Card className="border-primary/20 bg-primary/[0.03] p-4">
        <Label>Query For</Label>
        <p className="mt-1 text-xs text-muted-foreground">
          Linked Queries are pre-filled; standalone quotations choose the commercial bucket here.
        </p>
        <Select
          value={draft.query_for || ""}
          onValueChange={(value) =>
            set({
              query_for: value as QueryFor,
              commercial_mode:
                value === "Accommodation Part"
                  ? "accommodation_only"
                  : value === "Land Part"
                    ? "transport_only"
                    : "package",
              ...(value === "Package" ? { land_gst_percent: 5, hotel_gst_percent: 5 } : {}),
            })
          }
        >
          <SelectTrigger className="mt-2 max-w-sm">
            <SelectValue placeholder="Select Query For" />
          </SelectTrigger>
          <SelectContent>
            {QUERY_FOR_OPTIONS.map((value) => (
              <SelectItem key={value} value={value}>
                {value}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Card>
      )}
      <StepPaxType draft={draft} set={set} />
      <div className="border-t pt-6">
        <StepDeparture draft={draft} set={set} />
      </div>
      <div className="border-t pt-6">
        <StepTravel draft={draft} set={set} />
      </div>
      <div className="border-t pt-6">
        <StepDuration draft={draft} set={set} />
      </div>
    </div>
  );
}

// Fixed StepPaxType with local state for min/max and mutual exclusivity
function StepPaxType({ draft, set }: StepProps) {
  const isBrochure = draft.query_type === "Brochure";
  const totPax = draft.adults + draft.ss + draft.children.length;
  const pricingPax = effectivePaxForPricing(draft);
  const autoTourType: "FIT" | "GIT" | "Brochure" = isBrochure
    ? "Brochure"
    : deriveTourTypeFromPricingPax(pricingPax);
  const selectedTourType =
    draft.tour_type === "FIT" || draft.tour_type === "GIT" ? draft.tour_type : autoTourType;

  useEffect(() => {
    if (!draft.tour_type) set({ tour_type: autoTourType });
  }, [autoTourType, draft.tour_type, set]);

  if (isBrochure) {
    return (
      <div className="space-y-6">
        <h2 className="text-lg font-semibold">Pax Range & Tour Type</h2>
        <div className="p-3 rounded-lg bg-primary/5 flex items-center gap-2">
          <Badge className="bg-primary text-primary-foreground">Brochure</Badge>
          <span className="text-sm">Fixed brochure pricing across a pax range.</span>
        </div>
        <div className="grid grid-cols-2 gap-3 max-w-md">
          <div>
            <Label>Min Pax</Label>
            <NumericStepper
              ariaLabel="Minimum Pax"
              min={1}
              value={draft.pax_min ?? 1}
              onChange={(pax_min) =>
                set({
                  pax_mode: "range",
                  pax_min,
                  pax_max: Math.max(pax_min, draft.pax_max ?? pax_min),
                  pax_range: `${pax_min}-${Math.max(pax_min, draft.pax_max ?? pax_min)}`,
                })
              }
            />
          </div>
          <div>
            <Label>Max Pax</Label>
            <NumericStepper
              ariaLabel="Maximum Pax"
              min={draft.pax_min ?? 1}
              value={draft.pax_max ?? 1}
              onChange={(pax_max) => {
                const pax_min = Math.max(1, draft.pax_min ?? 1);
                const max = Math.max(pax_min, pax_max);
                set({ pax_mode: "range", pax_min, pax_max: max, pax_range: `${pax_min}-${max}` });
              }}
            />
          </div>
        </div>
        <p className="text-xs text-muted-foreground max-w-md">
          Costs for Activities / Guides / Miscellaneous can be entered with per-range prices in
          later steps.
        </p>
      </div>
    );
  }

  // B2B / B2C – custom range override with local state
  const isRangeActive = draft.pax_mode === "range";

  const handleAdultsChange = (v: number) => {
    set({
      adults: v,
      pax_mode: "exact",
      pax_min: undefined,
      pax_max: undefined,
      pax_range: "auto",
    });
  };
  const handleSSChange = (v: number) => {
    set({ ss: v, pax_mode: "exact", pax_min: undefined, pax_max: undefined, pax_range: "auto" });
  };
  const handleChildrenChange = (v: number) => {
    const cur = draft.children.length;
    let newChildren;
    if (v > cur) {
      newChildren = [...draft.children, ...Array(v - cur).fill({ age: 5 })];
    } else {
      newChildren = draft.children.slice(0, Math.max(0, v));
    }
    set({
      children: newChildren,
      pax_mode: "exact",
      pax_min: undefined,
      pax_max: undefined,
      pax_range: "auto",
    });
  };

  const selectExactMode = () =>
    set({ pax_mode: "exact", pax_min: undefined, pax_max: undefined, pax_range: "auto" });
  const selectRangeMode = () => {
    const min =
      isRangeActive && Number.isInteger(draft.pax_min) && (draft.pax_min ?? 0) >= 1
        ? draft.pax_min!
        : Math.max(1, totPax);
    const max =
      isRangeActive && Number.isInteger(draft.pax_max) && (draft.pax_max ?? 0) >= min
        ? draft.pax_max!
        : min;
    set({ pax_mode: "range", pax_min: min, pax_max: max, pax_range: `${min}-${max}` });
  };

  const updateRangeMin = (value: string) => {
    const min = parseInt(value, 10);
    if (!Number.isInteger(min) || min < 1) return;
    const max =
      Number.isInteger(draft.pax_max) && (draft.pax_max ?? 0) >= min ? draft.pax_max! : min;
    set({ pax_mode: "range", pax_min: min, pax_max: max, pax_range: `${min}-${max}` });
  };

  const updateRangeMax = (value: string) => {
    const max = parseInt(value, 10);
    const min = Number.isInteger(draft.pax_min) && (draft.pax_min ?? 0) >= 1 ? draft.pax_min! : 1;
    if (!Number.isInteger(max) || max < min) return;
    set({ pax_mode: "range", pax_min: min, pax_max: max, pax_range: `${min}-${max}` });
  };

  return (
    <div className="space-y-6">
      <h2 className="text-lg font-semibold">Pax & Tour Type</h2>
      <div className="flex flex-wrap items-center gap-2">
        {(["FIT", "GIT"] as const).map((tourType) => (
          <Button
            key={tourType}
            type="button"
            size="sm"
            variant={selectedTourType === tourType ? "default" : "outline"}
            onClick={() => set({ tour_type: tourType })}
          >
            {tourType}
          </Button>
        ))}
        <span className="text-sm text-muted-foreground">
          Quotation type is retained independently from the Pax count.
        </span>
      </div>
      <Card className="p-4 space-y-3 max-w-lg">
        <div className="text-sm font-semibold">Pax</div>
        <PaxRow
          label="Adults"
          value={draft.adults}
          onChange={handleAdultsChange}
          disabled={isRangeActive}
        />
        <PaxRow
          label="SS (Senior/Special)"
          value={draft.ss}
          onChange={handleSSChange}
          disabled={isRangeActive}
        />
        <PaxRow
          label="Children"
          value={draft.children.length}
          onChange={handleChildrenChange}
          disabled={isRangeActive}
        />
        {draft.children.map((c, i) => (
          <div key={i} className="pl-8 flex items-center gap-3">
            <span className="text-sm">Child {i + 1}: Age</span>
            <Input
              type="number"
              min={0}
              max={17}
              value={c.age}
              className="w-20"
              disabled={isRangeActive}
              onChange={(e) => {
                const next = [...draft.children];
                next[i] = { age: e.target.value === "" ? undefined : parseInt(e.target.value) };
                set({
                  children: next,
                  pax_mode: "exact",
                  pax_min: undefined,
                  pax_max: undefined,
                  pax_range: "auto",
                });
              }}
            />
            <span className="text-xs text-muted-foreground">years</span>
          </div>
        ))}
        <div className="pt-2 border-t text-sm font-semibold">Total Pax: {totPax}</div>

        <div className="pt-2 border-t space-y-2">
          <div className="text-sm font-semibold">
            Traveler Type <span className="text-destructive">*</span>
          </div>
          <Select
            value={draft.traveler_type ?? "indian"}
            onValueChange={(v) => set({ traveler_type: v as "indian" | "foreign" | "student" })}
          >
            <SelectTrigger className="w-56">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="indian">Indian</SelectItem>
              <SelectItem value="foreign">Foreign</SelectItem>
              <SelectItem value="student">Student</SelectItem>
            </SelectContent>
          </Select>
          <p className="text-xs text-muted-foreground">
            Activities and entrance fees are priced using this category.
          </p>
        </div>

        <div className="pt-2 border-t space-y-3">
          <Label className="text-xs">Traveller input mode</Label>
          <div className="flex items-center gap-3">
            <Button
              variant={!isRangeActive ? "default" : "outline"}
              size="sm"
              className="h-8 text-xs"
              onClick={selectExactMode}
            >
              Exact Travellers
            </Button>
            <Button
              variant={isRangeActive ? "default" : "outline"}
              size="sm"
              className="h-8 text-xs"
              onClick={selectRangeMode}
            >
              Pax Range
            </Button>
          </div>
          {isRangeActive && (
            <div className="flex items-center gap-3">
              <div className="flex items-center gap-1">
                <Label className="text-xs">Min</Label>
                <NumericStepper
                  ariaLabel="Minimum Pax"
                  min={1}
                  value={draft.pax_min ?? 1}
                  onChange={(value) => updateRangeMin(String(value))}
                  className="w-37.5"
                  inputClassName="w-14 px-1"
                />
              </div>
              <span className="text-muted-foreground">–</span>
              <div className="flex items-center gap-1">
                <Label className="text-xs">Max</Label>
                <NumericStepper
                  ariaLabel="Maximum Pax"
                  min={draft.pax_min ?? 1}
                  value={draft.pax_max ?? draft.pax_min ?? 1}
                  onChange={(value) => updateRangeMax(String(value))}
                  className="w-37.5"
                  inputClassName="w-14 px-1"
                />
              </div>
            </div>
          )}
          <div className="text-[10px] text-muted-foreground">
            Pricing Pax: {pricingPax}.
            {isRangeActive && (
              <span>
                {" "}
                Costing Range:{" "}
                <strong>
                  {draft.pax_min}–{draft.pax_max} Pax
                </strong>
                .
              </span>
            )}
            {!isRangeActive && <span> Using exact traveller total ({totPax} Pax).</span>}
            {isRangeActive
              ? " Pricing Pax supports FIT/GIT and active slab pricing; costing matrices use the full range."
              : " Costing matrices use the exact traveller total."}
          </div>
        </div>
      </Card>
    </div>
  );
}

// ============================================================
// StepDeparture (Brochure restricted list)
// ============================================================
function StepDeparture({ draft, set }: StepProps) {
  if (draft.query_type === "Brochure") {
    const brochureStartOptions = Array.from(
      new Set([...BROCHURE_EX_CITIES, draft.tour_start_city || draft.departure_city].filter(Boolean)),
    );
    return (
      <div className="space-y-4 max-w-2xl">
        <h2 className="text-lg font-semibold">Brochure Circuit</h2>
        <Select
          value={draft.tour_start_city || draft.departure_city}
          onValueChange={(v) => set({ departure_city: v, tour_start_city: v })}
        >
          <SelectTrigger>
            <SelectValue placeholder="Choose Ex point…" />
          </SelectTrigger>
          <SelectContent>
            {brochureStartOptions.map((c) => (
              <SelectItem key={c} value={c}>
                {c}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <div className="space-y-2">
          <Label>Tour Ending Point / Circuit End City *</Label>
          <CityCombobox
            value={draft.tour_end_city || ""}
            onChange={(v) => set({ tour_end_city: v })}
          />
          <p className="text-xs text-muted-foreground">
            Used for the final departure-day routing destination.
          </p>
        </div>
        <p className="text-xs text-muted-foreground">
          Brochure ex-points are limited to standard MP gateways.
        </p>
      </div>
    );
  }
  return (
    <div className="space-y-4">
      <div>
        <h2 className="text-lg font-semibold">Journey Gateways</h2>
        <p className="mt-1 text-sm text-muted-foreground">
          Keep the guest's home city separate from where the MP tour actually starts and ends.
        </p>
      </div>
      <div className="grid gap-4 md:grid-cols-3">
        <div className="space-y-1.5">
          <Label>Guest travelling from</Label>
          <CityCombobox
            value={draft.home_city || draft.guest.city || ""}
            onChange={(v) =>
              set({ home_city: v, guest: { ...draft.guest, city: draft.guest.city || v } })
            }
          />
          <p className="text-[11px] text-muted-foreground">
            Home/origin city; not used as Day 1 routing.
          </p>
        </div>
        <div className="space-y-1.5">
          <Label>Tour starting city *</Label>
          <CityCombobox
            value={draft.tour_start_city || draft.departure_city}
            onChange={(v) => set({ tour_start_city: v, departure_city: v })}
          />
          <p className="text-[11px] text-muted-foreground">Becomes the starting point of Day 1.</p>
        </div>
        <div className="space-y-1.5">
          <Label>Tour ending city *</Label>
          <CityCombobox
            value={draft.tour_end_city || ""}
            onChange={(v) => set({ tour_end_city: v })}
          />
          <p className="text-[11px] text-muted-foreground">
            Becomes the final routing destination.
          </p>
        </div>
      </div>
    </div>
  );
}

function CityCombobox({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const d = useDB();
  const [open, setOpen] = useState(false);

  const indian = useMemo(() => {
    const set = new Map<string, string>();
    [...INDIAN_CITIES, ...d.cities.map((c) => c.name)].forEach((n) => {
      if (n) set.set(n.toLowerCase(), n);
    });
    return Array.from(set.values()).sort((a, b) => a.localeCompare(b));
  }, [d.cities]);

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          variant="outline"
          role="combobox"
          aria-expanded={open}
          className="w-full justify-between font-normal"
        >
          {value || <span className="text-muted-foreground">Search city…</span>}
          <ChevronRight className="h-4 w-4 opacity-50 rotate-90" />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="p-0 w-[--radix-popover-trigger-width]" align="start">
        <Command>
          <CommandInput placeholder="Type to search city…" />
          <CommandList>
            <CommandEmpty>No city found.</CommandEmpty>
            <CommandGroup heading="Indian Cities">
              {indian.map((c) => (
                <CommandItem
                  key={`in-${c}`}
                  value={c}
                  onSelect={() => {
                    onChange(c);
                    setOpen(false);
                  }}
                >
                  <Check
                    className={cn("mr-2 h-4 w-4", value === c ? "opacity-100" : "opacity-0")}
                  />
                  {c}
                </CommandItem>
              ))}
            </CommandGroup>
            <CommandGroup heading="Other Countries">
              {INTERNATIONAL_CITIES.map((c) => (
                <CommandItem
                  key={`int-${c}`}
                  value={c}
                  onSelect={() => {
                    onChange(c);
                    setOpen(false);
                  }}
                >
                  <Check
                    className={cn("mr-2 h-4 w-4", value === c ? "opacity-100" : "opacity-0")}
                  />
                  {c}
                </CommandItem>
              ))}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}

// ============================================================
// StepTravel – Mode of Travel
// ============================================================
function StepTravel({ draft, set }: StepProps) {
  const setBoundaryDate = (side: "arrival" | "departure", value: string) => {
    const mode = side === "arrival" ? draft.arrival_mode : draft.departure_mode;
    const field =
      side === "arrival"
        ? mode === "flight"
          ? "arrival_flight"
          : mode === "train"
            ? "arrival_train"
            : "arrival_other"
        : mode === "flight"
          ? "departure_flight"
          : mode === "train"
            ? "departure_train"
            : "departure_other";
    const current = draft[field] || {};
    const nextDetail = { ...current, date: value };
    const candidate = { ...draft, [field]: nextDetail };
    const result = reconcileTripDateEdit(candidate, { source: side, value });
    const boundaryNotice = result.boundaryConflict
      ? "Arrival and departure dates were saved, but Day 0 is a separately designated pre-tour day. Tour boundaries were not shifted; review Day 0 and trip dates explicitly."
      : undefined;
    set({
      [field]: nextDetail,
      ...result.patch,
      ...dateReviewPatch(draft),
      ...(boundaryNotice ? { trip_date_review: boundaryNotice } : {}),
    } as Partial<QuoteDraft>);
  };
  const setJourneyMode = (side: "arrival" | "departure", value: string) => {
    const arrival = side === "arrival" ? value : draft.arrival_mode;
    const departure = side === "departure" ? value : draft.departure_mode;
    set({
      [side === "arrival" ? "arrival_mode" : "departure_mode"]: value,
      travel_modes: Array.from(new Set([arrival, departure].filter(Boolean))) as string[],
    });
  };
  if (draft.query_type === "Brochure") {
    return (
      <div className="space-y-3 max-w-md">
        <h2 className="text-lg font-semibold">Mode of Travel</h2>
        <div className="p-4 rounded-lg bg-muted/40 text-sm">
          Not applicable for Brochure quotations — the packaged program handles internal transport.
        </div>
      </div>
    );
  }
  return (
    <div className="space-y-4">
      <div>
        <h2 className="text-lg font-semibold">Arrival &amp; Departure</h2>
        <p className="mt-1 text-sm text-muted-foreground">
          Arrival and departure may use different transport modes. Travel class is intentionally not
          required.
        </p>
      </div>
      <div className="grid gap-4 md:grid-cols-2">
        {(["arrival", "departure"] as const).map((side) => (
          <div key={side} className="space-y-1.5">
            <Label className="capitalize">{side} mode</Label>
            <Select
              value={side === "arrival" ? draft.arrival_mode || "" : draft.departure_mode || ""}
              onValueChange={(value) => setJourneyMode(side, value)}
            >
              <SelectTrigger>
                <SelectValue placeholder={`Select ${side} mode`} />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="flight">Flight</SelectItem>
                <SelectItem value="train">Train</SelectItem>
                <SelectItem value="bus">Bus</SelectItem>
                <SelectItem value="road">By Road</SelectItem>
                <SelectItem value="self">Self Drive</SelectItem>
              </SelectContent>
            </Select>
          </div>
        ))}
      </div>

      {(draft.arrival_mode === "flight" || draft.departure_mode === "flight") && (
        <Card className="p-4 space-y-3">
          <div className="font-semibold text-sm flex items-center gap-2">✈ Flight Details</div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {draft.arrival_mode === "flight" && (
              <div className="space-y-2">
                <div className="text-xs uppercase text-muted-foreground">Arrival Flight</div>
                <div className="grid grid-cols-2 gap-2">
                  <Input
                    placeholder="Flight No"
                    value={draft.arrival_flight?.flight_no || ""}
                    onChange={(e) =>
                      set({
                        arrival_flight: {
                          ...(draft.arrival_flight || {}),
                          flight_no: e.target.value,
                        },
                      })
                    }
                  />
                  <Input
                    placeholder="From City"
                    value={draft.arrival_flight?.from_city || ""}
                    onChange={(e) =>
                      set({
                        arrival_flight: {
                          ...(draft.arrival_flight || {}),
                          from_city: e.target.value,
                        },
                      })
                    }
                  />
                  <Input
                    type="date"
                    value={draft.arrival_flight?.date || ""}
                    onChange={(e) => setBoundaryDate("arrival", e.target.value)}
                  />
                  <Input
                    type="time"
                    value={draft.arrival_flight?.time || ""}
                    onChange={(e) =>
                      set({
                        arrival_flight: { ...(draft.arrival_flight || {}), time: e.target.value },
                      })
                    }
                  />
                </div>
              </div>
            )}
            {draft.departure_mode === "flight" && (
              <div className="space-y-2">
                <div className="text-xs uppercase text-muted-foreground">Departure Flight</div>
                <div className="grid grid-cols-2 gap-2">
                  <Input
                    placeholder="Flight No"
                    value={draft.departure_flight?.flight_no || ""}
                    onChange={(e) =>
                      set({
                        departure_flight: {
                          ...(draft.departure_flight || {}),
                          flight_no: e.target.value,
                        },
                      })
                    }
                  />
                  <Input
                    placeholder="To City"
                    value={draft.departure_flight?.to_city || ""}
                    onChange={(e) =>
                      set({
                        departure_flight: {
                          ...(draft.departure_flight || {}),
                          to_city: e.target.value,
                        },
                      })
                    }
                  />
                  <Input
                    type="date"
                    value={draft.departure_flight?.date || ""}
                    onChange={(e) => setBoundaryDate("departure", e.target.value)}
                  />
                  <Input
                    type="time"
                    value={draft.departure_flight?.time || ""}
                    onChange={(e) =>
                      set({
                        departure_flight: {
                          ...(draft.departure_flight || {}),
                          time: e.target.value,
                        },
                      })
                    }
                  />
                </div>
              </div>
            )}
          </div>
        </Card>
      )}

      {(draft.arrival_mode === "train" || draft.departure_mode === "train") && (
        <Card className="p-4 space-y-3">
          <div className="font-semibold text-sm flex items-center gap-2">🚂 Train Details</div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {draft.arrival_mode === "train" && (
              <div className="space-y-2">
                <div className="text-xs uppercase text-muted-foreground">Arrival Train</div>
                <div className="grid grid-cols-2 gap-2">
                  <Input
                    placeholder="Train Name / No"
                    value={draft.arrival_train?.train_name || ""}
                    onChange={(e) =>
                      set({
                        arrival_train: {
                          ...(draft.arrival_train || {}),
                          train_name: e.target.value,
                        },
                      })
                    }
                  />
                  <Input
                    placeholder="From City"
                    value={draft.arrival_train?.from_city || ""}
                    onChange={(e) =>
                      set({
                        arrival_train: {
                          ...(draft.arrival_train || {}),
                          from_city: e.target.value,
                        },
                      })
                    }
                  />
                  <Input
                    type="date"
                    value={draft.arrival_train?.date || ""}
                    onChange={(e) => setBoundaryDate("arrival", e.target.value)}
                  />
                  <Input
                    type="time"
                    value={draft.arrival_train?.time || ""}
                    onChange={(e) =>
                      set({
                        arrival_train: { ...(draft.arrival_train || {}), time: e.target.value },
                      })
                    }
                  />
                  <Input
                    placeholder="PNR"
                    value={draft.arrival_train?.pnr || ""}
                    onChange={(e) =>
                      set({
                        arrival_train: { ...(draft.arrival_train || {}), pnr: e.target.value },
                      })
                    }
                  />
                </div>
              </div>
            )}
            {draft.departure_mode === "train" && (
              <div className="space-y-2">
                <div className="text-xs uppercase text-muted-foreground">Departure Train</div>
                <div className="grid grid-cols-2 gap-2">
                  <Input
                    placeholder="Train Name / No"
                    value={draft.departure_train?.train_name || ""}
                    onChange={(e) =>
                      set({
                        departure_train: {
                          ...(draft.departure_train || {}),
                          train_name: e.target.value,
                        },
                      })
                    }
                  />
                  <Input
                    placeholder="To City"
                    value={draft.departure_train?.to_city || ""}
                    onChange={(e) =>
                      set({
                        departure_train: {
                          ...(draft.departure_train || {}),
                          to_city: e.target.value,
                        },
                      })
                    }
                  />
                  <Input
                    type="date"
                    value={draft.departure_train?.date || ""}
                    onChange={(e) => setBoundaryDate("departure", e.target.value)}
                  />
                  <Input
                    type="time"
                    value={draft.departure_train?.time || ""}
                    onChange={(e) =>
                      set({
                        departure_train: { ...(draft.departure_train || {}), time: e.target.value },
                      })
                    }
                  />
                  <Input
                    placeholder="PNR"
                    value={draft.departure_train?.pnr || ""}
                    onChange={(e) =>
                      set({
                        departure_train: { ...(draft.departure_train || {}), pnr: e.target.value },
                      })
                    }
                  />
                </div>
              </div>
            )}
          </div>
        </Card>
      )}

      {hasReversedTravelBoundaryDates(draft) && (
        <p className="text-sm text-destructive">
          Departure date is earlier than arrival date. Correct the transport dates before using them
          as tour boundaries.
        </p>
      )}

      {[draft.arrival_mode, draft.departure_mode].some(
        (mode) => mode === "bus" || mode === "road" || mode === "self",
      ) && (
        <Card className="p-4">
          <div className="grid gap-4 md:grid-cols-2">
            {(["arrival", "departure"] as const).map((side) => {
              const mode = side === "arrival" ? draft.arrival_mode : draft.departure_mode;
              if (!mode || !["bus", "road", "self"].includes(mode)) return null;
              const detail =
                side === "arrival" ? draft.arrival_other || {} : draft.departure_other || {};
              const patch = (value: Partial<typeof detail>) =>
                set(
                  side === "arrival"
                    ? { arrival_other: { ...detail, ...value } }
                    : { departure_other: { ...detail, ...value } },
                );
              return (
                <div key={side} className="space-y-2 rounded-lg border p-3">
                  <div className="text-xs font-semibold uppercase text-muted-foreground">
                    {side} · {mode}
                  </div>
                  <Input
                    placeholder="Service / bus name"
                    value={detail.service_name || ""}
                    onChange={(event) => patch({ service_name: event.target.value })}
                  />
                  <Input
                    placeholder="Number (if applicable)"
                    value={detail.service_number || ""}
                    onChange={(event) => patch({ service_number: event.target.value })}
                  />
                  <div className="grid grid-cols-2 gap-2">
                    <Input
                      placeholder="From"
                      value={detail.from_city || ""}
                      onChange={(event) => patch({ from_city: event.target.value })}
                    />
                    <Input
                      placeholder="To"
                      value={detail.to_city || ""}
                      onChange={(event) => patch({ to_city: event.target.value })}
                    />
                  </div>
                  <Input
                    type="date"
                    value={detail.date || ""}
                    onChange={(event) => setBoundaryDate(side, event.target.value)}
                    aria-label={`${side} travel date`}
                  />
                  <Input
                    placeholder="Timing / distance / remarks"
                    value={detail.remarks || ""}
                    onChange={(event) => patch({ remarks: event.target.value })}
                  />
                </div>
              );
            })}
          </div>
        </Card>
      )}
    </div>
  );
}

// ============================================================
// StepDuration – Duration
// ============================================================
function StepDuration({ draft, set }: StepProps) {
  const [dateError, setDateError] = useState("");
  const isBrochure = draft.query_type === "Brochure";
  const hasDates = draft.has_dates !== false;
  const endDate = addDaysISO(draft.start_date, draft.nights);
  const applyDateEdit = (source: "start" | "end", value: string) => {
    const result = reconcileTripDateEdit(draft, { source, value });
    setDateError(result.valid ? "" : "Tour ending date must be on or after the starting date.");
    if (!result.valid) return;
    set({ ...result.patch, ...dateReviewPatch(draft) });
  };

  return (
    <div className="space-y-6 max-w-2xl">
      <h2 className="text-lg font-semibold">Duration</h2>
      <div className="grid grid-cols-2 gap-3 max-w-md">
        <div>
          <Label>Nights</Label>
          <NumericStepper
            ariaLabel="Nights"
            min={1}
            value={draft.nights}
            onChange={(nights) =>
              set({
                ...reconcileTripDateEdit(draft, { source: "duration", value: nights }).patch,
                ...dateReviewPatch(draft),
                ...(isBrochure ? { programme_days: nights + 1 } : {}),
              })
            }
            className="max-w-55"
          />
        </div>
        <div>
          <Label>Days</Label>
          <Input
            value={isBrochure ? draft.programme_days ?? draft.nights + 1 : draft.nights + 1}
            readOnly
            className="bg-muted"
          />
        </div>
      </div>

      {isBrochure ? (
        <Card className="p-4 space-y-3">
          <div className="text-sm font-semibold">Brochure Validity Period</div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <Label>Valid From</Label>
              <Input
                type="date"
                min={brochureToday()}
                value={draft.brochure_validity_from || ""}
                onChange={(e) => {
                  const from = e.target.value;
                  if (from && from < brochureToday()) return;
                  set({ brochure_validity_from: from, ...(draft.brochure_validity_till && draft.brochure_validity_till < from ? { brochure_validity_till: "" } : {}) });
                }}
              />
            </div>
            <div>
              <Label>Valid Till</Label>
              <Input
                type="date"
                min={draft.brochure_validity_from && draft.brochure_validity_from > brochureToday() ? draft.brochure_validity_from : brochureToday()}
                value={draft.brochure_validity_till || ""}
                onChange={(e) => {
                  const till = e.target.value;
                  if (till && (till < brochureToday() || till < (draft.brochure_validity_from || ""))) return;
                  set({ brochure_validity_till: till });
                }}
              />
            </div>
          </div>
          <p className="text-xs text-muted-foreground">
            {draft.brochure_validity_from && draft.brochure_validity_till && (
              <span className="block font-medium text-foreground">
                Standard: {brochureSeasonForRange(draft.brochure_validity_from, draft.brochure_validity_till) ?? "Multiple seasons"} · Wildlife: {brochureSeasonForRange(draft.brochure_validity_from, draft.brochure_validity_till, true) ?? "Outside wildlife season / multiple periods"}
              </span>
            )}
            Programs use Day 1, Day 2… labels instead of calendar dates.
          </p>
          <RadioGroup
            value={hasDates ? "yes" : "no"}
            onValueChange={(v) => set({ has_dates: v === "yes" })}
            className="pt-2"
          >
            <div className="flex items-center gap-2">
              <RadioGroupItem value="no" id="brochure-dates-no" />
              <label htmlFor="brochure-dates-no" className="text-sm font-medium cursor-pointer">
                No specific departure dates
              </label>
            </div>
            <div className="flex items-center gap-2">
              <RadioGroupItem value="yes" id="brochure-dates-yes" />
              <label htmlFor="brochure-dates-yes" className="text-sm font-medium cursor-pointer">
                Cost a specific departure date
              </label>
            </div>
          </RadioGroup>
          {hasDates && (
            <div className="max-w-xs pt-1">
              <Label>Departure Date</Label>
              <Input
                type="date"
                value={draft.start_date}
                onChange={(e) => applyDateEdit("start", e.target.value)}
              />
            </div>
          )}
        </Card>
      ) : (
        <Card className="p-4 space-y-3">
          <RadioGroup
            value={hasDates ? "yes" : "no"}
            onValueChange={(v) => set({ has_dates: v === "yes" })}
          >
            <div className="flex items-center gap-2">
              <RadioGroupItem value="yes" id="hd-yes" />
              <label htmlFor="hd-yes" className="text-sm font-medium cursor-pointer">
                With Dates
              </label>
            </div>
            <div className="flex items-center gap-2">
              <RadioGroupItem value="no" id="hd-no" />
              <label htmlFor="hd-no" className="text-sm font-medium cursor-pointer">
                Without Dates (Day 1, Day 2…)
              </label>
            </div>
          </RadioGroup>
          {hasDates && (
            <div className="grid grid-cols-2 gap-3 pt-2">
              <div>
                <Label>Tour Starting Date</Label>
                <Input
                  type="date"
                  value={draft.start_date}
                  onChange={(e) => applyDateEdit("start", e.target.value)}
                />
              </div>
              <div>
                <Label>Tour Ending Date</Label>
                <Input
                  type="date"
                  min={draft.start_date}
                  value={endDate}
                  onChange={(e) => applyDateEdit("end", e.target.value)}
                  aria-label="Tour Ending Date"
                />
              </div>
            </div>
          )}
          {dateError && <p className="text-xs text-destructive">{dateError}</p>}
        </Card>
      )}

      <div className="p-4 bg-primary/5 rounded-lg text-center">
        <div className="text-2xl font-bold text-primary">
          {draft.nights} Nights / {draft.nights + 1} Days
        </div>
      </div>
    </div>
  );
}

// ============================================================
// Helper: PaxRow with disabled prop
// ============================================================
function PaxRow({
  label,
  value,
  onChange,
  disabled = false,
}: {
  label: string;
  value: number;
  onChange: (v: number) => void;
  disabled?: boolean;
}) {
  return (
    <div className="flex items-center justify-between">
      <span className="text-sm">{label}</span>
      <NumericStepper
        ariaLabel={label}
        value={value}
        min={0}
        disabled={disabled}
        onChange={onChange}
        className="w-37.5"
        inputClassName="px-1"
      />
    </div>
  );
}

// ============================================================
// Note: Step10, Step11, Step12, Step13, Step14, Step15, Step16, Step17
// are imported from separate files and used in StepContent.
// ============================================================
