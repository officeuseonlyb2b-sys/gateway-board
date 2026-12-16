export type PortalQueryForm = {
  marketRegion?: unknown;
  queryType?: unknown;
  queryFor?: unknown;
  queryBaseCity?: unknown;
  sourceType?: unknown;
  contactPerson?: unknown;
  contactNumber?: unknown;
  emailId?: unknown;
  conversationMedium?: unknown;
  tourStartDate?: unknown;
  tourEndDate?: unknown;
  costingBasis?: unknown;
  tourStartCity?: unknown;
  tourEndCity?: unknown;
  paxMode?: unknown;
  adults?: unknown;
  children?: unknown;
  singleSharing?: unknown;
  childAges?: unknown;
  minPax?: unknown;
  maxPax?: unknown;
  hotelFrom?: unknown;
  hotelTo?: unknown;
  bottomLineRate?: unknown;
  topLineRate?: unknown;
  destination?: unknown;
  programmeSlug?: unknown;
  notes?: unknown;
};

export type NormalizedPortalQueryForm = {
  marketRegion: string;
  queryType: string;
  queryFor: string;
  queryBaseCity: string;
  sourceType: string;
  contactPerson: string;
  contactNumber: string;
  emailId: string;
  conversationMedium: string;
  tourStartDate: string;
  tourEndDate: string;
  costingBasis: string;
  tourStartCity: string;
  tourEndCity: string;
  paxMode: "exact" | "range";
  adults: number;
  children: number;
  singleSharing: number;
  childAges: number[];
  minPax: number;
  maxPax: number;
  hotelFrom: string;
  hotelTo: string;
  bottomLineRate: number;
  topLineRate: number;
  destination: string;
  programmeSlug: string;
  notes: string;
};

export type PortalAgentProfile = {
  name: string;
  agency: string;
  email: string;
  phone: string;
  city: string;
};

type AuthUserLike = {
  email?: string | null;
  user_metadata?: unknown;
};

const UUID_V4_OR_V7 = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function text(value: unknown, max = 500): string | undefined {
  if (typeof value !== "string") return undefined;
  const normalized = value.trim();
  return normalized.length <= max ? normalized : undefined;
}

function integer(value: unknown, min: number, max: number): number | undefined {
  const numberValue = typeof value === "number" ? value : typeof value === "string" && value.trim() ? Number(value) : Number.NaN;
  return Number.isInteger(numberValue) && numberValue >= min && numberValue <= max ? numberValue : undefined;
}

function date(value: unknown): string | undefined {
  const normalized = text(value, 10);
  if (!normalized || !/^\d{4}-\d{2}-\d{2}$/.test(normalized)) return undefined;
  const parsed = new Date(`${normalized}T00:00:00.000Z`);
  return Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== normalized ? undefined : normalized;
}

function validOptionalDate(value: unknown): string | undefined {
  if (value === "" || value === undefined || value === null) return "";
  return date(value);
}

function requiredOrDefault(value: unknown, fallback: string, max = 500): string | undefined {
  if (value === "" || value === undefined || value === null) return fallback;
  return text(value, max);
}

/** Browser-generated IDs are accepted only as retry/idempotency keys. */
export const isPortalSubmissionId = (value: unknown): value is string =>
  typeof value === "string" && UUID_V4_OR_V7.test(value);

/** Maps public auth metadata to display-only profile fields. No authorization depends on these fields. */
export function portalAgentProfile(user: AuthUserLike): PortalAgentProfile {
  const metadata = user.user_metadata && typeof user.user_metadata === "object" && !Array.isArray(user.user_metadata)
    ? user.user_metadata as Record<string, unknown>
    : {};
  const firstName = text(metadata.first_name, 100) || "";
  const lastName = text(metadata.last_name, 100) || "";
  return {
    name: [firstName, lastName].filter(Boolean).join(" "),
    agency: text(metadata.agency_name, 200) || "",
    email: text(user.email, 254) || "",
    phone: text(metadata.phone, 50) || "",
    city: text(metadata.city, 120) || "",
  };
}

/** Validates and normalizes the Portal form before it reaches the CRM data store. */
export function normalizePortalQueryForm(value: unknown): { form?: NormalizedPortalQueryForm; error?: string } {
  if (!value || typeof value !== "object" || Array.isArray(value)) return { error: "Query details are required." };
  const raw = value as PortalQueryForm;
  const marketRegion = requiredOrDefault(raw.marketRegion, "B2B Portal", 120);
  const queryType = requiredOrDefault(raw.queryType, "Customized", 120);
  const queryFor = requiredOrDefault(raw.queryFor, "Package", 120);
  const queryBaseCity = requiredOrDefault(raw.queryBaseCity, "", 120);
  const sourceType = requiredOrDefault(raw.sourceType, "Agent", 60);
  const contactPerson = requiredOrDefault(raw.contactPerson, "", 160);
  const contactNumber = requiredOrDefault(raw.contactNumber, "", 50);
  const emailId = requiredOrDefault(raw.emailId, "", 254);
  const conversationMedium = requiredOrDefault(raw.conversationMedium, "Email", 40);
  const tourStartDate = validOptionalDate(raw.tourStartDate);
  const tourEndDate = validOptionalDate(raw.tourEndDate);
  const costingBasis = requiredOrDefault(raw.costingBasis, "FIT", 80);
  const tourStartCity = requiredOrDefault(raw.tourStartCity, "", 120);
  const tourEndCity = requiredOrDefault(raw.tourEndCity, "", 120);
  const hotelFrom = requiredOrDefault(raw.hotelFrom, "", 120);
  const hotelTo = requiredOrDefault(raw.hotelTo, "", 120);
  const destination = requiredOrDefault(raw.destination, "", 150);
  const programmeSlug = requiredOrDefault(raw.programmeSlug, "", 150);
  const notes = requiredOrDefault(raw.notes, "", 4_000);
  const paxMode = raw.paxMode === "range" ? "range" : raw.paxMode === "exact" ? "exact" : undefined;
  const adults = integer(raw.adults, 0, 10_000);
  const children = integer(raw.children, 0, 10_000);
  const singleSharing = integer(raw.singleSharing, 0, 10_000);
  const minPax = integer(raw.minPax, 1, 100_000);
  const maxPax = integer(raw.maxPax, 1, 100_000);
  const bottomLineRate = raw.bottomLineRate === "" || raw.bottomLineRate === undefined ? 0 : integer(raw.bottomLineRate, 0, 100_000_000);
  const topLineRate = raw.topLineRate === "" || raw.topLineRate === undefined ? 0 : integer(raw.topLineRate, 0, 100_000_000);
  const childAges = Array.isArray(raw.childAges) ? raw.childAges.map((age) => integer(age, 0, 17)) : undefined;

  if ([marketRegion, queryType, queryFor, queryBaseCity, sourceType, contactPerson, contactNumber, emailId, conversationMedium, tourStartDate, tourEndDate, costingBasis, tourStartCity, tourEndCity, hotelFrom, hotelTo, destination, programmeSlug, notes].some((item) => item === undefined))
    return { error: "One or more Query fields are invalid." };
  if (!paxMode || adults === undefined || children === undefined || singleSharing === undefined || bottomLineRate === undefined || topLineRate === undefined)
    return { error: "Traveller or commercial values are invalid." };
  if (tourStartDate && tourEndDate && tourEndDate < tourStartDate) return { error: "Tour end date cannot be earlier than the start date." };
  if (!destination && !programmeSlug && !notes && !tourStartCity) return { error: "Add a destination, programme, tour starting city or requirement note." };
  if (paxMode === "exact") {
    if (!childAges || childAges.some((age) => age === undefined) || childAges.length !== children || adults + children + singleSharing < 1)
      return { error: "Exact traveller details are incomplete." };
  } else if (minPax === undefined || maxPax === undefined || maxPax < minPax) {
    return { error: "Enter a valid minimum and maximum traveller count." };
  }

  return {
    form: {
      marketRegion, queryType, queryFor, queryBaseCity, sourceType, contactPerson, contactNumber, emailId,
      conversationMedium, tourStartDate, tourEndDate, costingBasis, tourStartCity, tourEndCity, paxMode,
      adults, children, singleSharing, childAges: (childAges || []) as number[], minPax: minPax || 0, maxPax: maxPax || 0,
      hotelFrom, hotelTo, bottomLineRate, topLineRate, destination, programmeSlug, notes,
    },
  };
}

export function portalQueryRow(args: {
  recordId: string;
  queryId: string;
  agentId: string;
  authUserId: string;
  submittedAt: string;
  profile: PortalAgentProfile;
  form: NormalizedPortalQueryForm;
}) {
  const { recordId, queryId, agentId, authUserId, submittedAt, profile, form } = args;
  const pax = form.paxMode === "exact" ? form.adults + form.children + form.singleSharing : form.maxPax;
  const contactPerson = form.contactPerson || profile.name || profile.email || "Portal Agent";
  const customer = profile.agency || contactPerson;
  const requirement = form.notes || [form.programmeSlug, form.destination, form.tourStartCity].filter(Boolean).join(" Â· ") || "B2B Portal enquiry";
  const data = {
    id: recordId,
    query_id: queryId,
    lead_id: `LD-${queryId}`,
    created_at: submittedAt,
    assigned_on: "",
    created_by: "B2B Portal",
    assignment_status: "Awaiting Assignment",
    assignment_history: [],
    work_status: "Open",
    primary_unit: "Madhya Pradesh",
    participating_units: ["Madhya Pradesh"],
    last_updated_by: "B2B Portal",
    last_activity_at: submittedAt,
    lead_source: "B2B Portal",
    customer,
    contact_person: contactPerson,
    mobile: form.contactNumber || profile.phone,
    email: form.emailId || profile.email,
    market: form.marketRegion,
    priority: "Normal",
    requirement,
    customer_type: "B2B Agent",
    agent_id: agentId,
    enquiry_type: form.queryType,
    travel_type: form.queryFor,
    destination: form.destination || form.programmeSlug || "To be confirmed",
    travel_start: form.tourStartDate,
    travel_end: form.tourEndDate,
    pax,
    adults: form.adults,
    children: form.children,
    ss: form.singleSharing,
    child_ages: form.childAges,
    pax_mode: form.paxMode,
    min_pax: form.paxMode === "range" ? form.minPax : undefined,
    max_pax: form.paxMode === "range" ? form.maxPax : undefined,
    costing_basis: form.costingBasis,
    hotel_category_from: form.hotelFrom,
    hotel_category_to: form.hotelTo,
    program_name: form.programmeSlug,
    tour_start_city: form.tourStartCity,
    tour_end_city: form.tourEndCity,
    special_requirements: form.notes,
    stage: "New",
    stage_changed_at: submittedAt,
    owner: "",
    value: 0,
    next_action: "Review Requirement",
    followup_due: "",
    lifecycle: [{ label: "New", at: submittedAt }],
    activities: [{ id: "portal-submission", title: "Query submitted by approved B2B Portal Agent", at: submittedAt, by: "B2B Portal" }],
    commercials: {
      cost_price: form.bottomLineRate,
      selling_price: form.topLineRate,
      commission_pct: 10,
      bottom_line: form.bottomLineRate,
      top_line: form.topLineRate,
    },
    query_market_source: form.marketRegion,
    query_base_city: form.queryBaseCity,
    query_source_type: form.sourceType,
    conversation_medium: form.conversationMedium,
    portal_submission_id: recordId,
    portal_auth_user_id: authUserId,
  };
  return { id: recordId, query_id: queryId, owner: "", owner_user_id: null, stage: "New", data };
}

