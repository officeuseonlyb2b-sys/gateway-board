/**
 * LOCAL PROTOTYPE v24 — Step 7 Land Part approved copy (DISPLAY ONLY).
 * No network requests, database writes, or saved quotation mutations.
 * Approved master: BOS – Price Sheet Pre Defined Text Content, Sections 02.4, 03.3–03.8, 04.
 * An uncertain selection is sent to Review Required instead of claimed as included.
 */
import type { DB } from "@/lib/mock-store";
import type { QuoteDraft } from "@/lib/wizard/types";
import { eligibleEntrancesForDay, isSelectedLandServiceValid, landDayContext } from "@/lib/wizard/land-eligibility";
import { effectivePaxForPricing, parsePaxRange } from "@/lib/wizard/calc";
import { catPicked, entranceRateSelected, entranceTourSelected, isPicked } from "@/lib/wizard/costsheet";

type Section = "Transport" | "Miscellaneous" | "Miscellaneous Services" | "Entrances" | "Guides & Escorts" | "Activities / Experiences" | "Taxes";
export interface LandCopyItem {
  section: Section;
  text: string;
  context?: string;
}
export interface LandApprovedCopy {
  included: LandCopyItem[];
  optional: LandCopyItem[];
  exclusions: string[];
  review: string[];
  sourceStatus: string;
}

const nonEmpty = (s?: string) => (s || "").trim();
const unique = (list: string[]) => [...new Set(list.filter(Boolean))];
const plain = (s: string) => s.replace(/\s+/g, " ").trim();
const uniqueCities = (values: string[]) => {
  const seen = new Set<string>();
  return values.filter((value) => {
    const key = value.trim().toLocaleLowerCase();
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
};
const joinCities = (values: string[]) => values.length < 2
  ? values[0] ?? ""
  : values.length === 2
    ? `${values[0]} and ${values[1]}`
    : `${values.slice(0, -1).join(", ")} and ${values[values.length - 1]}`;

function activityApprovedText(name: string, location: string, dayNumber?: number): string | undefined {
  const n = name.toLowerCase();
  const city = location.toLowerCase();
  const day = dayNumber !== undefined ? ` (Day ${dayNumber}).` : ".";
  if (/sound\s*(?:&|and|n)\s*light|s\s*&\s*l|light show/i.test(name)) {
    const record: Record<string, string> = {
      gwalior: "Experience the captivating Sound & Light Show at Gwalior Fort, bringing its glorious history to life",
      mandu: "Experience the captivating Sound & Light Show at Mandu, bringing the fascinating history and legends of this medieval citadel to life",
      chanderi: "Experience the captivating Sound & Light Show at Chanderi, showcasing its rich history and cultural heritage",
      orchha: "Experience the captivating Sound & Light Show at Orchha, narrating the glorious legacy of the Bundela rulers",
      khajuraho: "Experience the captivating Sound & Light Show at Khajuraho, showcasing its rich history, architectural brilliance and cultural heritage",
      sanchi: "Experience the captivating Sound & Light Show at Sanchi, showcasing its rich Buddhist heritage and historical significance",
    };
    const key = Object.keys(record).find((k) => city.includes(k) || n.includes(k));
    return key ? record[key] + day : undefined;
  }
  if (/boat\s*ride|sunset\s*cruise/.test(n)) {
    if (city.includes("jabalpur") || n.includes("bhedaghat") || n.includes("marble"))
      return "Enjoy a scenic boat ride through the towering white Marble Rocks of Bhedaghat, Jabalpur" + day;
    if (city.includes("maheshwar") || n.includes("maheshwar"))
      return "Experience a sunset boat ride on the sacred Narmada River, overlooking the intricately carved fort and historic ghats of Maheshwar" + day;
    if (city.includes("orchha") || n.includes("betwa"))
      return "Enjoy a scenic sunset boat ride on the Betwa River in Orchha" + day;
    if (city.includes("chitrakoot") || n.includes("mandakini"))
      return "Experience a scenic boat ride on the sacred Mandakini River in Chitrakoot" + day;
  }
  if ((city.includes("satpura") || n.includes("satpura")) && (/motor\s*boat|motorboat/.test(n))) {
    if (/45\s*(?:minutes|min)/.test(n))
      return "Experience a 45-minute private motorboat safari through the scenic backwaters of the Denwa River in Satpura Tiger Reserve, accompanied by a naturalist" + day;
    if (/2\s*\.\s*5\s*(?:hours|hrs)|tawa.*madai.*tawa/.test(n))
      return "Experience a 2.5-hour private motorboat safari through the scenic backwaters of the Denwa River in Satpura Tiger Reserve, from Tawa to Madai and back, accompanied by a naturalist, with a brief stopover of approximately 15–20 minutes at Madai" + day;
  }
  if (/janki\s*vallabh/.test(n))
    return "Visit the 350-year-old Janki Vallabh Temple, followed by the distribution of prasadam among the local community" + day;
  if (/maharaj\s*bada|heritage\s*walk/.test(n) && (city.includes("gwalior") || n.includes("gwalior") || n.includes("maharaj")))
    return "Experience an evening heritage walk through Maharaj Bada, a vibrant bazaar set amidst the magnificent architectural heritage of Gwalior" + day;
  if (/batik/.test(n) && (city.includes("ujjain") || n.includes("ujjain")))
    return "Discover the traditional art of Batik printing through a curated experience in Ujjain" + day;
  if (/abhishek/.test(n) && (city.includes("omkareshwar") || n.includes("omkareshwar")))
    return "Experience the divine resonance of sacred mantras while performing Abhishekam at Omkareshwar Jyotirlinga Temple" + day;
  if (/malwa|picnic\s*lunch/.test(n) && (city.includes("mandu") || n.includes("mandu")))
    return "Enjoy a traditional Malwa village-style outdoor picnic lunch featuring authentic regional delicacies amidst the scenic surroundings of Mandu" + day;
  if (/mitaoli|mitawali/.test(n) && /meditat/.test(n))
    return "Experience a 20-minute early morning meditation session at the historic Chausath Yogini Temple in Mitaoli" + day;
  if (/pachmarhi/.test(city + " " + n) && /fdct|full.?day|gypsy|forest sightseeing/.test(n)) {
    if (/non.?forest only|only non.?forest/.test(n))
      return "Experience full-day sightseeing in Pachmarhi by an open Gypsy, accompanied by a guide, covering non-forest sightseeing points only" + day;
    if (/forest.*non.?forest|non.?forest.*forest/.test(n))
      return "Experience full-day sightseeing in Pachmarhi by an open Gypsy, accompanied by a guide, covering forest and non-forest sightseeing points" + day;
  }
  return undefined;
}

function miscApprovedText(name: string, dayNumber?: number, city?: string): string | undefined {
  const n = name.toLowerCase();
  if (/arrival.*departure.*assist|meeting.*assist/.test(n))
    return "Meeting and assistance upon arrival and departure by our representative or driver.";
  if (/water/.test(n) && /bottle|packaged/.test(n)) {
    // Approved predefined copy specifies exactly 2 × 250 ml bottles and onboard amenities;
    // do not claim that specification without a matching service configuration.
    if (/2\s*(?:bottles?|x)\s*(?:of\s*)?(?:250\s*ml)|250\s*ml\s*(?:each|x\s*2)/.test(n))
      return "2 bottles of packaged drinking water (250 ml each) per person per day, along with tissues, hand sanitizers and masks in the vehicle during the tour, for the comfort of our guests.";
    return undefined;
  }
  if (/e.?rickshaw|battery.?operated.*rickshaw/.test(n) && city)
    return `Battery-operated rickshaw services for accessing the restricted vehicular zone in ${city}${dayNumber !== undefined ? ` (Day ${dayNumber})` : ""}.`;
  if (/child/.test(n) && /below\s*5|under\s*5/.test(n) && /complimentary|free|foc/.test(n))
    return "Child below 5 years of age on a complimentary basis, sharing the parents' bed without an extra bed.";
  return undefined;
}

export function buildLandApprovedContent(draft: QuoteDraft, db: DB): LandApprovedCopy {
  const included: LandCopyItem[] = [];
  const optional: LandCopyItem[] = [];
  const exclusions: string[] = [
    "Accommodation, meals and transportation services other than those specifically mentioned under Inclusions.",
    "Entrance fees, admission tickets, permits, guide and escort services, activities and experiences other than those specifically mentioned under Inclusions.",
  ];
  const review: string[] = [];
  const add = (list: LandCopyItem[], section: Section, text: string, context?: string) => {
    if (!list.some((item) => item.section === section && item.text === text && item.context === context))
      list.push({ section, text, context });
  };
  const dayName = (day: number | undefined) => {
    const r = draft.routing.find((x) => x.day === day);
    if (!r) return undefined;
    return db.cities.find((city) => city.id === (r.city_id || r.to_city_id))?.name || r.to_city;
  };
  const category = draft.entrance_traveller_category ?? draft.traveler_type ?? "indian";
  const entranceCategory: "indian" | "foreign" | "student" = category === "foreign" || category === "student" ? category : "indian";

  // Transport options are alternative costings, not cumulative vehicles.
  if (draft.transport.length > 0) {
    add(included, "Transport", "Arrival and departure transfers, sightseeing, excursions and all surface travel as per the tour programme by air-conditioned vehicle.");
    if ((draft.transport_options?.length ?? 0) > 1)
      review.push(`${draft.transport_options?.length} transport variations are configured. The narrative is common; the final selected vehicle/price must follow the quotation's chosen variation.`);
  }

  // Entrance claims use only currently applicable, explicitly selected prices.
  // Tour titles and day numbers are deliberately kept out of client-facing copy.
  const applicableEntrances = draft.routing.flatMap((route) =>
    eligibleEntrancesForDay(draft, route, db).map((site) => ({ route, site })),
  );
  for (const line of draft.entrances) {
    const master = db.entrance_sites.find((site) => site.id === line.site_id);
    if (!master || !master.is_active) {
      review.push(`Entrance ${line.custom_name || line.site_id || line.id}: master missing/inactive; not included.`);
    }
  }
  const selectedEntrances: typeof applicableEntrances = [];
  const optionalEntrances: typeof applicableEntrances = [];
  const forestEntrances: typeof applicableEntrances = [];
  const monumentEntrances: typeof applicableEntrances = [];
  const ujjainShighra: typeof applicableEntrances = [];
  const omkareshwarShighra: typeof applicableEntrances = [];
  const forestPattern = /forest|permit|jungle|tiger reserve|national park|sanctuary/i;
  const wildlifeCityPattern = /pachmarhi|kanha|bandhavgarh|pench|satpura|panna|tadoba|sanjay/i;
  const shighraPattern = /shighra\s*darshan/i;

  for (const { route, site } of applicableEntrances) {
    const line = draft.entrances.find((item) => item.site_id === site.id &&
      (!item.from_routing_days?.length || item.from_routing_days.includes(route.day)));
    const parentSelected = entranceTourSelected(draft, route.day, site.id, Boolean(line));
    if (!parentSelected || !isSelectedLandServiceValid("entrance", site.id, route.day, draft, db)) continue;

    const explicit = draft.entrance_rate_selection_by_day?.[route.day]?.[entranceCategory];
    const legacy = draft.costing_selection?.entrances?.[route.day];
    const cats = draft.costing_selection?.entrance_cats?.[route.day];
    const picked = line !== undefined && (explicit !== undefined
      ? entranceRateSelected(draft, route.day, line.id, entranceCategory, false)
      : isPicked(draft, "entrances", route.day, line.id) &&
        (legacy === undefined || legacy.includes(line.id)) &&
        (cats === undefined ? catPicked(draft, route.day, entranceCategory) : cats.includes(entranceCategory)));
    const rate = entranceCategory === "foreign" ? site.foreigner_rate
      : entranceCategory === "student" ? (site.student_rate ?? 0) : site.indian_rate;
    const selected = picked && rate > 0;
    const city = db.destination_cities.find((item) => item.id === site.city_id)?.name
      || db.cities.find((item) => item.id === site.city_id)?.name
      || route.to_city
      || route.city_id;
    const tourContext = landDayContext(draft, route, db);
    const isForest = forestPattern.test(`${site.site_name} ${city} ${tourContext.tourTitles.join(" ")}`)
      || wildlifeCityPattern.test(city);
    const isShighra = shighraPattern.test(`${site.site_name} ${line?.custom_name || ""}`);
    if (selected) {
      selectedEntrances.push({ route, site });
      if (isShighra && /ujjain/i.test(city)) ujjainShighra.push({ route, site });
      else if (isShighra && /omkareshwar/i.test(city)) omkareshwarShighra.push({ route, site });
      else if (isForest) forestEntrances.push({ route, site });
      else monumentEntrances.push({ route, site });
    } else {
      optionalEntrances.push({ route, site });
      if (rate <= 0) review.push(`${site.site_name} in ${city} has no configured ${entranceCategory} rate; do not present a ₹0 inclusion.`);
    }
  }

  const forestApplicable = applicableEntrances.filter(({ route, site }) => {
    const city = db.destination_cities.find((item) => item.id === site.city_id)?.name
      || db.cities.find((item) => item.id === site.city_id)?.name || route.to_city || "";
    return forestPattern.test(`${site.site_name} ${city} ${landDayContext(draft, route, db).tourTitles.join(" ")}`)
      || wildlifeCityPattern.test(city);
  });
  const standardApplicable = applicableEntrances.filter(({ route, site }) => {
    const city = db.destination_cities.find((item) => item.id === site.city_id)?.name
      || db.cities.find((item) => item.id === site.city_id)?.name || route.to_city || "";
    const isSpecial = shighraPattern.test(site.site_name) && /ujjain|omkareshwar/i.test(city);
    const isForest = forestPattern.test(`${site.site_name} ${city} ${landDayContext(draft, route, db).tourTitles.join(" ")}`)
      || wildlifeCityPattern.test(city);
    return !isSpecial && !isForest;
  });
  const selectedSiteKeys = new Set(selectedEntrances.map(({ route, site }) => `${route.day}|${site.id}`));
  const allStandardIncluded = standardApplicable.length > 0 && standardApplicable.every(
    ({ route, site }) => selectedSiteKeys.has(`${route.day}|${site.id}`),
  );
  const allForestIncluded = forestApplicable.length > 0 && forestApplicable.every(
    ({ route, site }) => selectedSiteKeys.has(`${route.day}|${site.id}`),
  );

  if (allStandardIncluded) {
    add(included, "Entrances", "All monument entrance fees as per the tour programme.");
  } else {
    const cities = uniqueCities(monumentEntrances.map(({ site, route }) =>
      db.destination_cities.find((item) => item.id === site.city_id)?.name
        || db.cities.find((item) => item.id === site.city_id)?.name || route.to_city || "",
    ));
    if (cities.length) add(included, "Entrances", `Entrance fees for selected monuments in ${joinCities(cities)} as per the tour programme.`);
  }
  if (allForestIncluded) add(included, "Entrances", "All forest entry fees and permits as per the tour programme.");
  if (ujjainShighra.length) {
    add(included, "Entrances", "One-time Shighra Darshan tickets at Mahakaleshwar Jyotirlinga and Kaal Bhairav temples in Ujjain, subject to availability and applicable temple protocols.");
  }
  if (omkareshwarShighra.length) {
    add(included, "Entrances", "One-time Shighra Darshan tickets at Omkareshwar Jyotirlinga Temple in Omkareshwar, subject to availability and applicable temple protocols.");
  }
  if (!allForestIncluded) {
    const cities = uniqueCities(forestEntrances.map(({ site, route }) =>
      db.destination_cities.find((item) => item.id === site.city_id)?.name
        || db.cities.find((item) => item.id === site.city_id)?.name || route.to_city || "",
    ));
    if (cities.length) add(included, "Entrances", `Selected forest entry fees and permits in ${joinCities(cities)} as per the tour programme.`);
  }
  const optionalCities = uniqueCities(optionalEntrances.map(({ site, route }) =>
    db.destination_cities.find((item) => item.id === site.city_id)?.name
      || db.cities.find((item) => item.id === site.city_id)?.name || route.to_city || "",
  ));
  if (optionalCities.length) {
    add(optional, "Entrances", `Optional entrance fees in ${joinCities(optionalCities)} — separate supplement / pricing verification required.`);
  }

  // LOCAL FIX v24.1 — project the exact Guide UI statuses, rather than skipping every
  // day with Pax-slab selections. Removed/Exclude is an exclusion, never an optional.
  // The approved Guide sentence is reused in all three sections; explicit exclusions
  // receive a "Not included" prefix so the client cannot mistake them for inclusions.
  type GuideStatus = "included" | "optional" | "removed";
  type GuideSlab = "1-5" | "6-14" | "15+";
  type GuideCandidate = {
    day: number;
    guideId: string;
    serviceKey: string;
    language: string;
    line?: QuoteDraft["guides"][number];
  };
  const guideCandidates = new Map<string, GuideCandidate>();
  const allGuideDays = new Set(draft.routing.map((route) => route.day));
  const slabs: Array<{ key: GuideSlab; min: number; max: number; label: string }> = [
    { key: "1-5", min: 1, max: 5, label: "1–5 Pax" },
    { key: "6-14", min: 6, max: 14, label: "6–14 Pax" },
    { key: "15+", min: 15, max: Number.POSITIVE_INFINITY, label: "15+ Pax" },
  ];
  const guideRange = parsePaxRange(draft);
  const pricingPax = effectivePaxForPricing(draft);
  const relevantGuideSlabs = guideRange
    ? slabs.filter((slab) => guideRange.min <= slab.max && guideRange.max >= slab.min)
    : slabs.filter((slab) => pricingPax >= slab.min && pricingPax <= slab.max);
  const availableGuideIds = new Set(db.guides.filter((item) => item.is_active).map((item) => item.id));
  type NarrativeStatus = "included" | "optional" | "excluded";
  const localGuideNarratives = new Map<string, { status: NarrativeStatus; language: string; cities: string[] }>();
  const escortNarratives = new Map<string, { status: NarrativeStatus; language: string; cities: string[] }>();
  const addLocalGuideNarrative = (status: NarrativeStatus, language: string, city: string) => {
    const key = `${status}|${language.trim().toLowerCase()}`;
    const existing = localGuideNarratives.get(key) ?? { status, language, cities: [] };
    existing.cities = uniqueCities([...existing.cities, city]);
    localGuideNarratives.set(key, existing);
  };
  const addEscortNarrative = (status: NarrativeStatus, language: string, city: string) => {
    const key = `${status}|${language.trim().toLowerCase()}`;
    const existing = escortNarratives.get(key) ?? { status, language, cities: [] };
    existing.cities = uniqueCities([...existing.cities, city]);
    escortNarratives.set(key, existing);
  };

  const addCandidate = (candidate: GuideCandidate) => {
    const identity = `${candidate.day}||${candidate.guideId}||${candidate.language}`;
    const existing = guideCandidates.get(identity);
    // Explicit source keys from the Guide UI override any older line-derived key.
    if (!existing || (existing.serviceKey.startsWith("__legacy__") && !candidate.serviceKey.startsWith("__legacy__"))) {
      guideCandidates.set(identity, { ...existing, ...candidate, line: candidate.line ?? existing?.line });
    } else if (existing && candidate.line && !existing.line) {
      guideCandidates.set(identity, { ...existing, line: candidate.line });
    }
  };
  // Legacy Guide selections still need a narrative even when no slab map exists.
  for (const line of draft.guides) {
    if (line.is_escort) continue;
    const master = db.guides.find((guide) => guide.id === line.guide_id);
    if (!master || !master.is_active) {
      review.push(`Guide ${line.guide_id}: master not available/active; not claimed as included.`);
      continue;
    }
    const days = line.from_routing_days?.length ? line.from_routing_days : [...allGuideDays];
    for (const day of days) {
      if (!allGuideDays.has(day)) continue;
      const language = plain(line.language || draft.guide_language || "") || "specified language";
      const serviceKey = `${master.city ?? master.destination ?? ""}||${master.tour_program ?? master.name ?? ""}`;
      addCandidate({ day, guideId: master.id, language, serviceKey: `__legacy__${serviceKey}`, line });
    }
  }
  // Guide UI stores per-day/per-guide/per-language statuses separately.  A
  // removed service may have NO GuideLine, so the slab map must be scanned too.
  for (const [dayString, dayStatusMap] of Object.entries(draft.guide_slab_selection_by_day ?? {})) {
    const day = Number(dayString);
    if (!allGuideDays.has(day)) continue;
    for (const key of Object.keys(dayStatusMap ?? {})) {
      // Format: <City||Tour>::<Guide Master ID>::<Language>::<1-5|6-14|15+>
      const matched = key.match(/^(.*)::([^:]+)::([^:]+)::(1-5|6-14|15\+)$/);
      if (!matched) continue;
      const [, serviceKey, guideId, language] = matched;
      if (!availableGuideIds.has(guideId)) {
        review.push(`Guide selection ${guideId} on Day ${day}: master unavailable; cannot classify safely.`);
        continue;
      }
      addCandidate({ day, guideId, language, serviceKey });
    }
  }

  for (const candidate of guideCandidates.values()) {
    const master = db.guides.find((guide) => guide.id === candidate.guideId);
    if (!master) continue;
    if (!isSelectedLandServiceValid("guide", master.id, candidate.day, draft, db)) {
      review.push(`Guide ${master.name} on Day ${candidate.day}: not applicable to current routing; review instead of displaying an outdated selection.`);
      continue;
    }
    const dest = plain(master.city || master.destination || "") || "selected destinations";
    const language = candidate.language;
    const keyPrefix = candidate.serviceKey.replace(/^__legacy__/, "");
    const statusesForDay = draft.guide_slab_selection_by_day?.[candidate.day] ?? {};
    const explicitForLanguage = Object.keys(statusesForDay).some((key) =>
      key.startsWith(`${keyPrefix}::${candidate.guideId}::${language}::`),
    );
    const disabledTour = (draft.guide_tour_disabled_by_day?.[candidate.day] ?? []).includes(keyPrefix);
    const selectedTours = draft.guide_tour_selected_by_day?.[candidate.day];
    const parentRemoved = disabledTour || (selectedTours !== undefined && !selectedTours.includes(keyPrefix));
    const legacyLine = candidate.line;
    const legacyGuidePicks = draft.costing_selection?.guide?.[candidate.day];
    const linePicked = legacyGuidePicks === undefined ||
      (legacyLine !== undefined && legacyGuidePicks.includes(`${legacyLine.id}::${language}`));
    const legacyStatus: GuideStatus = legacyLine?.inclusion_status === "optional"
      ? "optional" // legacy optional lines intentionally lack an included-cost token
      : !linePicked ? "removed"
      : legacyLine ? "included" : "removed";

    // Every Guide service has one status per applicable Pax slab.  The UI
    // normally updates all three together, but older drafts can differ.
    // Never silently merge conflicting statuses into an overall Inclusion.
    const groups = new Map<GuideStatus, string[]>();
    for (const slab of relevantGuideSlabs) {
      const exactKey = `${keyPrefix}::${candidate.guideId}::${language}::${slab.key}`;
      const selected = explicitForLanguage
        ? (statusesForDay[exactKey] ?? "removed")
        : legacyStatus;
      const status: GuideStatus = parentRemoved ? "removed" : selected;
      groups.set(status, [...(groups.get(status) ?? []), slab.label]);
    }
    for (const status of groups.keys()) {
      addLocalGuideNarrative(status === "removed" ? "excluded" : status, language, dest);
    }
  }

  for (const item of localGuideNarratives.values()) {
    const description = `Services of professional ${item.language}-speaking local guides in ${joinCities(item.cities)} as per the tour programme.`;
    if (item.status === "included") add(included, "Guides & Escorts", description);
    else if (item.status === "optional") add(optional, "Guides & Escorts", `Optional ${description}`);
    else exclusions.push(`Not included: ${description}`);
  }

  // Accompanying escort uses its own per-day Included/Optional state.
  for (const line of draft.guides.filter((item) => item.is_escort)) {
    const days = line.from_routing_days?.length ? line.from_routing_days : [...allGuideDays];
    const language = plain(line.language || draft.guide_language || "") || "specified language";
    for (const day of days) {
      if (!allGuideDays.has(day)) continue;
      const status = draft.escort_day_inclusion?.[day] ?? line.inclusion_status ?? "included";
      const city = dayName(day) || "selected destinations";
      addEscortNarrative(status === "optional" ? "optional" : status === "included" ? "included" : "excluded", language, city);
    }
  }
  for (const item of escortNarratives.values()) {
    const locations = item.cities.filter((city) => city !== "selected destinations");
    const where = locations.length ? ` in ${joinCities(locations)}` : "";
    const description = `Services of a professional ${item.language}-speaking accompanying guide-cum-tour escort${where} as per the tour programme.`;
    if (item.status === "included") add(included, "Guides & Escorts", description);
    else if (item.status === "optional") add(optional, "Guides & Escorts", `Optional ${description}`);
    else exclusions.push(`Not included: ${description}`);
  }

  // Activities: only render exact approved wording for recognised services.
  // Optional status does not contribute to package inclusions.
  for (const line of draft.activities) {
    const master = db.activities.find((activity) => activity.id === line.activity_id);
    if (!master || !master.is_active) { review.push(`Activity ${line.custom_name || line.activity_id || line.id}: master missing/inactive; not included.`); continue; }
    const location = db.activity_destinations.find((dest) => dest.id === master.destination_id)?.name || "";
    const days = line.from_routing_days?.length ? line.from_routing_days : [undefined];
    for (const day of days) {
      if (day !== undefined && !isSelectedLandServiceValid("activity", line.activity_id, day, draft, db)) continue;
      const approved = activityApprovedText(master.activity_name, location, day);
      if (!approved) {
        review.push(`${master.activity_name}${day !== undefined ? ` (Day ${day})` : ""}: no exact approved narrative match; review manually. Wildlife safari requires safari count/basis/type.`);
        continue;
      }
      const group = line.inclusion_status === "optional" ? optional : included;
      add(group, "Activities / Experiences", approved, `${location || "Destination pending"}${day !== undefined ? ` · Day ${day}` : ""}${group === optional ? " · supplement priced separately" : ""}`);
    }
  }

  // Miscellaneous wording always comes from the selected active master description
  // (or an approved predefined equivalent).  Its saved selection state controls
  // which notes section receives it; unselected/missing masters are never claimed.
  for (const line of draft.misc) {
    const master = db.miscellaneous_items.find((misc) => misc.id === line.item_id);
    if (line.item_id && (!master || !master.is_active)) { review.push(`${line.custom_name || line.item_id}: miscellaneous master missing/inactive; not included.`); continue; }
    const name = line.custom_name || master?.name || "";
    const city = line.from_routing_days?.length ? dayName(line.from_routing_days[0]) : undefined;
    const approved = plain(master?.description || "") || miscApprovedText(name, line.from_routing_days?.[0], city);
    const status = line.inclusion_status ?? "included";
    if (approved && status === "included") add(included, "Miscellaneous Services", approved);
    else if (approved && status === "optional") add(optional, "Miscellaneous Services", `Optional ${approved}`);
    else if (approved && (status === "excluded" || status === "removed")) exclusions.push(`Not included: ${approved}`);
    else if (name) review.push(`${name}: selected miscellaneous item needs an approved service-specific wording/quantity check.`);
  }

  if ((draft.land_gst_percent ?? 5) > 0) add(included, "Taxes", "All presently applicable taxes.");
  else exclusions.push("GST as applicable on the quoted package cost.");

  // Travel mode is not evidence that tickets were purchased or included.
  const ticketNames = draft.misc.map((line) => nonEmpty(line.custom_name || db.miscellaneous_items.find((x) => x.id === line.item_id)?.name).toLowerCase());
  const flight = ticketNames.some((name) => /airfare|flight tickets?/.test(name));
  const train = ticketNames.some((name) => /train fare|train tickets?/.test(name));
  if (flight || train) {
    review.push("Flight/train tickets are selected in miscellaneous costing, but sector, travel class and baggage details must be verified before approved inclusion wording can be generated.");
    exclusions.push("Airfare and train fare other than those specifically mentioned under Inclusions.");
  } else exclusions.push("Airfare and train fare.");
  exclusions.push("Expenses of a personal nature, such as laundry, telephone calls, room service, minibar consumption and beverages.");
  exclusions.push("Tips and gratuities to drivers, guides, hotel staff and other service providers.");
  exclusions.push("Travel and medical insurance.");
  exclusions.push("Any services not specifically mentioned under Inclusions.");
  return {
    included,
    optional,
    exclusions: unique(exclusions),
    review: unique(review),
    sourceStatus: "Live-updating local preview · selected Land Part services only · no database save",
  };
}
