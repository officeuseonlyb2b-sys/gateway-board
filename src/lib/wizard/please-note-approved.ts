/**
 * LOCAL-ONLY v26: approved BOS 'Please Note' wording projection.
 * Source: BOS - Please Note Pre Defined Text Content.docx (user supplied).
 * No database/API mutations. No PDF or saved quotation changes.
 */
import type { QuoteDraft } from "@/lib/wizard/types";
import type { DB } from "@/lib/mock-store";

export type BrochureAudience = "B2B" | "B2C";
export interface PleaseNoteBullet { label: string; text: string }
export interface PleaseNoteContent {
  kind: "B2B Quotation" | "B2C Quotation" | "B2B Brochure" | "B2C Brochure";
  bullets: PleaseNoteBullet[];
  review: string[];
}
type Narrative = { included: Array<{ label: string; bullets: string[] }>; optional: Array<{ label: string; bullets: string[] }> };
type Options = { brochureAudience?: BrochureAudience; commissionPercentage?: number | null };

const STANDARD_B2B: PleaseNoteBullet[] = [
  {
    "label": "Net Rates",
    "text": "All quoted rates are nett and non-commissionable."
  },
  {
    "label": "Currency & Pricing",
    "text": "All rates are quoted on a per-person basis in Indian Rupees (INR), unless otherwise specified."
  },
  {
    "label": "Validity",
    "text": "The quoted package rates are valid only for the specified travel dates and tour programme. This quotation remains valid for 48 hours from the time of issuance."
  },
  {
    "label": "Rate Variations",
    "text": "The quoted rates are subject to change depending on the travel dates and the availability of hotels and other services at the time of booking."
  },
  {
    "label": "Room Category",
    "text": "The quotation is based on the base room category at each of the proposed hotels, unless otherwise specified."
  },
  {
    "label": "Private Transportation",
    "text": "The chauffeur-driven private vehicle shall be for the exclusive use of your guests."
  },
  {
    "label": "Vehicle Usage",
    "text": "The vehicle shall be provided strictly in accordance with the specified tour itinerary, from morning until late evening."
  },
  {
    "label": "Hotel Confirmation",
    "text": "Room confirmations at the proposed hotels are subject to availability at the time of booking. Should the proposed hotel or room category be unavailable, an alternative hotel of a similar category or the next best available option shall be proposed. Any applicable supplement or reduction in the package cost shall be communicated accordingly."
  },
  {
    "label": "Tax Revision",
    "text": "Any subsequent revision in applicable government taxes or statutory levies shall be reflected in the package cost accordingly."
  }
];
const STANDARD_B2C: PleaseNoteBullet[] = [
  {
    "label": "Currency & Pricing",
    "text": "All rates are quoted on a per-person basis in Indian Rupees (INR), unless otherwise specified."
  },
  {
    "label": "Validity",
    "text": "The quoted package rates are valid only for the specified travel dates and tour programme. This quotation remains valid for 48 hours from the time of issuance."
  },
  {
    "label": "Rate Variations",
    "text": "The quoted rates are subject to change depending on the travel dates and the availability of hotels and other services at the time of booking."
  },
  {
    "label": "Room Category",
    "text": "The quotation is based on the base room category at each of the proposed hotels, unless otherwise specified."
  },
  {
    "label": "Private Transportation",
    "text": "The chauffeur-driven private vehicle shall be for your exclusive use."
  },
  {
    "label": "Vehicle Usage",
    "text": "The vehicle shall be provided strictly in accordance with the specified tour itinerary, from morning until late evening."
  },
  {
    "label": "Hotel Confirmation",
    "text": "Room confirmations at the proposed hotels are subject to availability at the time of booking. Should the proposed hotel or room category be unavailable, an alternative hotel of a similar category or the next best available option shall be proposed. Any applicable supplement or reduction in the package cost shall be communicated accordingly."
  },
  {
    "label": "Tax Revision",
    "text": "Any subsequent revision in applicable government taxes or statutory levies shall be reflected in the package cost accordingly."
  }
];
const BROCHURE_B2B: PleaseNoteBullet[] = [
  {
    "label": "Commission (greater than 0%)",
    "text": "The published package rates are commissionable to you at {{Commission Percentage}}%."
  },
  {
    "label": "Net Rates (0%)",
    "text": "All published package rates are nett and non-commissionable."
  },
  {
    "label": "Currency & Pricing",
    "text": "All rates are quoted on a per-person basis in Indian Rupees (INR), unless otherwise specified."
  },
  {
    "label": "Validity",
    "text": "The published package rates are valid for travel from {{Start Date}} to {{End Date}} and are applicable to the specified tour programme only."
  },
  {
    "label": "Rate Variations",
    "text": "The published package rates are indicative and may vary depending on the actual travel dates, seasonal fluctuations and availability of hotels and other services at the time of booking. Kindly reconfirm the applicable package rates before confirming the tour to your guests."
  },
  {
    "label": "Festive Periods",
    "text": "The published package rates are not applicable during Diwali, Christmas, New Year, other festive periods and blackout dates specified by the respective hotels. Kindly reconfirm the applicable package rates for travel during these periods."
  },
  {
    "label": "Festive Supplements",
    "text": "Mandatory festive supplements, including Christmas and New Year's Eve gala dinner charges, are subject to the respective hotel's policy and may be communicated closer to the travel dates. Any such charges, if applicable and not included in the published package rates, shall be payable additionally."
  },
  {
    "label": "Room Category",
    "text": "The quotation is based on the base room category at each of the proposed hotels, unless otherwise specified."
  },
  {
    "label": "Private Transportation",
    "text": "The chauffeur-driven private vehicle shall be for the exclusive use of your guests."
  },
  {
    "label": "Vehicle Usage",
    "text": "The vehicle shall be provided strictly in accordance with the specified tour itinerary, from morning until late evening."
  },
  {
    "label": "Hotel Confirmation",
    "text": "Room confirmations at the proposed hotels are subject to availability at the time of booking. Should the proposed hotel or room category be unavailable, an alternative hotel of a similar category or the next best available option shall be proposed. Any applicable supplement or reduction in the package cost shall be communicated accordingly."
  },
  {
    "label": "Tax Revision",
    "text": "Any subsequent revision in applicable government taxes or statutory levies shall be reflected in the package cost accordingly."
  }
];
const BROCHURE_B2C: PleaseNoteBullet[] = [
  {
    "label": "Currency & Pricing",
    "text": "All rates are quoted on a per-person basis in Indian Rupees (INR), unless otherwise specified."
  },
  {
    "label": "Validity",
    "text": "The published package rates are valid for travel from {{Start Date}} to {{End Date}} and are applicable to the specified tour programme only."
  },
  {
    "label": "Rate Variations",
    "text": "The published package rates are indicative and may vary depending on the actual travel dates, seasonal fluctuations and availability of hotels and other services at the time of booking. Kindly reconfirm the applicable package rates with us before making your booking."
  },
  {
    "label": "Festive Periods",
    "text": "The published package rates are not applicable during Diwali, Christmas, New Year, other festive periods and blackout dates specified by the respective hotels. Kindly check with us for the applicable package rates for travel during these periods."
  },
  {
    "label": "Festive Supplements",
    "text": "Mandatory festive supplements, including Christmas and New Year's Eve gala dinner charges, are subject to the respective hotel's policy and may be communicated closer to the travel dates. Any such charges, if applicable and not included in the published package rates, shall be payable additionally."
  },
  {
    "label": "Room Category",
    "text": "The quotation is based on the base room category at each of the proposed hotels, unless otherwise specified."
  },
  {
    "label": "Private Transportation",
    "text": "The chauffeur-driven private vehicle shall be for your exclusive use."
  },
  {
    "label": "Vehicle Usage",
    "text": "The vehicle shall be provided strictly in accordance with the specified tour itinerary, from morning until late evening."
  },
  {
    "label": "Hotel Confirmation",
    "text": "Room confirmations at the proposed hotels are subject to availability at the time of booking. Should the proposed hotel or room category be unavailable, an alternative hotel of a similar category or the next best available option shall be proposed. Any applicable supplement or reduction in the package cost shall be communicated accordingly."
  },
  {
    "label": "Tax Revision",
    "text": "Any subsequent revision in applicable government taxes or statutory levies shall be reflected in the package cost accordingly."
  }
];
const CONDITIONAL: Record<string, PleaseNoteBullet[]> = {
  "safari": [
    {
      "label": "Safari Confirmation",
      "text": "Jeep safaris in the preferred core zones are subject to permit availability at the time of booking. In case the preferred core zones are fully booked, the next best available zone (Core or Buffer) shall be proposed. Any applicable difference in cost shall be communicated accordingly."
    },
    {
      "label": "Safari Regulations",
      "text": "All safaris are conducted in accordance with the rules and regulations of the respective Forest Department. Safari timings, routes, zone allocation, vehicles and forest guide allocation are governed by the concerned forest authorities."
    },
    {
      "label": "Wildlife Sightings",
      "text": "Wildlife sightings, including tiger sightings, are subject to natural circumstances and cannot be guaranteed."
    },
    {
      "label": "Safari Operations",
      "text": "Safari operations are subject to weather conditions, forest closures, administrative restrictions and directives issued by the concerned forest authorities."
    }
  ],
  "transport": [
    {
      "label": "Vehicle Movement Restrictions",
      "text": "Vehicular movement at certain destinations, monuments, temples and heritage sites is subject to local traffic regulations and access restrictions, which may vary depending on the type and size of the vehicle. Wherever required, guests will have to use locally available transportation, such as auto-rickshaws, battery-operated rickshaws or smaller vehicles, from designated parking areas. Such additional transportation charges shall be payable directly by the guests, unless specifically mentioned under Inclusions."
    }
  ],
  "guideUnavailable": [
    {
      "label": "Guide Availability",
      "text": "Professional {{Language}}-speaking local guide services are not available in {{Destination(s)}}."
    }
  ],
  "darshan": [
    {
      "label": "Darshan & Religious Arrangements",
      "text": "Shighra Darshan tickets, special darshan arrangements and religious rituals are subject to availability, prevailing temple regulations, administrative restrictions and VIP protocols. In the event of any restrictions imposed by the concerned authorities, access and timings may be altered at short notice."
    }
  ],
  "festive": [
    {
      "label": "Festive Supplements",
      "text": "Any mandatory festive supplements, Christmas or New Year's Eve gala dinner charges levied by the hotels, unless already included in the quoted package cost, shall be payable additionally. Such charges are subject to the respective hotel's policy and shall be communicated upon confirmation."
    }
  ],
  "weather": [
    {
      "label": "Activities & Experiences",
      "text": "Activities and experiences are subject to favourable weather conditions, operational feasibility and applicable local regulations. In the event of unfavourable conditions, safety concerns or restrictions imposed by the concerned authorities, such activities may be rescheduled, modified or cancelled."
    }
  ],
  "entrances": [
    {
      "label": "Entrance Fees",
      "text": "Entrance tickets can be arranged by us only if guide services are opted for, as ticket management is the responsibility of the guide and not the driver. In the absence of guide services, guests are requested to purchase their entrance tickets directly."
    }
  ]
};


const clean = (value: string) => value.replace(/\s+/g, " ").trim();
const exactISO = (value?: string) => {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return undefined;
  const dt = new Date(`${value}T00:00:00Z`);
  return Number.isNaN(dt.getTime()) || dt.toISOString().slice(0, 10) !== value ? undefined : value;
};
const displayDate = (date: string) =>
  new Intl.DateTimeFormat("en-GB", {day:"2-digit",month:"short",year:"numeric",timeZone:"UTC"})
    .format(new Date(`${date}T00:00:00Z`));
const labelIn = (groupLabel: string, haystack: string) => groupLabel.toLowerCase().includes(haystack);

/**
 * A Brochure draft currently stores query_type="Brochure" without a mandatory
 * channel. Use the explicitly chosen preview channel first; otherwise use an
 * identifiable named B2C recipient, and default to the historically B2B workflow.
 */
export function inferBrochureAudience(draft: QuoteDraft): BrochureAudience {
  const hasAgent = Boolean(draft.agent?.agent_id || draft.agent?.agency?.trim());
  const hasGuest = Boolean(draft.guest?.name?.trim());
  return hasGuest && !hasAgent ? "B2C" : "B2B";
}

function isFestiveWindow(date?: string) {
  if (!date) return false;
  const iso = exactISO(date);
  if (!iso) return false;
  const month = Number(iso.slice(5,7));
  const day = Number(iso.slice(8,10));
  // Conservative: clearly seasonal Christmas/New Year period only.
  // Movable festival dates must not be guessed from the month.
  return (month === 12 && day >= 24) || (month === 1 && day <= 2);
}

export function buildApprovedPleaseNote(
  draft: QuoteDraft,
  narrative: Narrative,
  db: Pick<DB,"activities">,
  options: Options = {},
): PleaseNoteContent {
  const isBrochure = draft.query_type === "Brochure";
  const audience = isBrochure
    ? (options.brochureAudience ?? inferBrochureAudience(draft))
    : draft.query_type === "B2C" ? "B2C" : "B2B";
  const base = isBrochure
    ? audience === "B2C" ? BROCHURE_B2C : BROCHURE_B2B
    : audience === "B2C" ? STANDARD_B2C : STANDARD_B2B;
  const kind: PleaseNoteContent["kind"] = isBrochure
    ? audience === "B2C" ? "B2C Brochure" : "B2B Brochure"
    : audience === "B2C" ? "B2C Quotation" : "B2B Quotation";
  const review: string[] = [];
  const bullets: PleaseNoteBullet[] = [];
  const seen = new Set<string>();
  const append = (item: PleaseNoteBullet) => {
    const identity = clean(`${item.label}:${item.text}`).toLowerCase();
    if (!seen.has(identity)) { seen.add(identity); bullets.push(item); }
  };

  const includedGroups = narrative.included || [];
  const optionalGroups = narrative.optional || [];
  const allSelectedGroups = [...includedGroups, ...optionalGroups];
  const hasHotels = includedGroups.some((group) =>
    labelIn(group.label, "accommodation") && group.bullets.some((b) => /accommodation for|stay in /i.test(b)));
  const hasTransport = includedGroups.some((group) =>
    labelIn(group.label, "transport") && group.bullets.some((b) => /vehicle|transfers|surface travel|transportation/i.test(b)));
  const hasGuideIncluded = includedGroups.some((group) =>
    /guide/i.test(group.label) && group.bullets.some((b) => /guide|escort/i.test(b)));
  const hasEntrances = allSelectedGroups.some((group) =>
    /entrance/i.test(group.label) && group.bullets.length > 0);
  const allSelectedText = allSelectedGroups.flatMap((group) => group.bullets).join(" ");
  const selectedActivities = (draft.activities ?? [])
    .filter((a) => a.inclusion_status === "included" || a.inclusion_status === "optional" || !a.inclusion_status)
    .map((a) => db.activities.find((m) => m.id === a.activity_id)?.activity_name || a.custom_name || "");
  const actualActivities = selectedActivities.join(" ");
  const religious = /shighra|sheeghra|darshan|abhishek|religious ritual|special puja/i.test(
    allSelectedText + " " + actualActivities);
  const wildlifeSafari = selectedActivities.some((name) =>
      /safari/i.test(name) && !/motor\s*boat|motorboat|boat/i.test(name)) ||
    allSelectedGroups.some((group) => /activities/i.test(group.label) && group.bullets.some((t) =>
      /jeep safari|tiger safari|forest safari/i.test(t) && !/motor\s*boat|motorboat/i.test(t)));
  const weatherSensitive = selectedActivities.length > 0 &&
    selectedActivities.some((name) => /safari|boat|cruise|gypsy|wildlife|nature|outdoor|show|walk|trek|kayak/i.test(name));

  const validityFrom = exactISO(draft.brochure_validity_from || draft.brochure?.period_start);
  const validityTill = exactISO(draft.brochure_validity_till || draft.brochure?.period_end);
  for (const item of base) {
    if (isBrochure && (item.label === "Commission (greater than 0%)" || item.label === "Net Rates (0%)")) {
      if (audience === "B2B" && typeof options.commissionPercentage === "number" &&
          Number.isFinite(options.commissionPercentage) && options.commissionPercentage >= 0) {
        if (options.commissionPercentage > 0 && item.label.startsWith("Commission"))
          append({label:"Commission", text:item.text.replace("{{Commission Percentage}}", String(options.commissionPercentage))});
        else if (options.commissionPercentage === 0 && item.label.startsWith("Net Rates"))
          append({label:"Net Rates", text:item.text});
      }
      continue;
    }
    if (item.label === "Validity" && isBrochure) {
      if (!validityFrom || !validityTill || validityFrom > validityTill) {
        review.push("Brochure published travel validity (Start Date / End Date) is missing or invalid; approved validity note cannot be finalized.");
        continue;
      }
      append({label:item.label,text:item.text.replace("{{Start Date}}",displayDate(validityFrom)).replace("{{End Date}}",displayDate(validityTill))});
      continue;
    }
    // Approved standard wording is only applicable when a quoted service exists.
    if (!hasHotels && (item.label === "Room Category" || item.label === "Hotel Confirmation")) continue;
    if (!hasTransport && (item.label === "Private Transportation" || item.label === "Vehicle Usage")) continue;
    append(item);
  }
  if (isBrochure && audience === "B2B" &&
      (typeof options.commissionPercentage !== "number" || !Number.isFinite(options.commissionPercentage) || options.commissionPercentage < 0)) {
    review.push("B2B Brochure commission percentage is not available in the existing quote draft. Choose 0% (nett) or enter the approved percentage in preview before using that note.");
  }

  if (wildlifeSafari) CONDITIONAL.safari.forEach(append);
  if (hasTransport) CONDITIONAL.transport.forEach(append);
  // The Word master only allows the Guide Availability sentence when a guide
  // is known to be unavailable in the requested language. An Excluded guide
  // is not necessarily unavailable, so never invent that factual condition.
  if (religious) CONDITIONAL.darshan.forEach(append);
  if (weatherSensitive) CONDITIONAL.weather.forEach(append);
  if (hasEntrances && !hasGuideIncluded) CONDITIONAL.entrances.forEach(append);
  if (!isBrochure && hasHotels) {
    const dates = draft.routing.map((route) => route.date).filter(Boolean);
    if (dates.some(isFestiveWindow) || isFestiveWindow(draft.start_date))
      CONDITIONAL.festive.forEach(append);
  }

  return { kind, bullets, review: [...new Set(review)] };
}
