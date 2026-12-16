import * as XLSX from "xlsx";
import { toast } from "sonner";
import { getMasterSyncState } from "@/lib/masters-remote";
import { supabase } from "@/integrations/supabase/client";
import { db, type DB } from "@/lib/mock-store";
import { tourCodeOf } from "@/lib/tour-master";

import { isVerifiedBulkMutationTarget } from "@/lib/bulk-mutation-gate";

export type MasterExcelModule = "destinations" | "entrances" | "guides" | "activities";
export type MasterExcelPreviewRow = {
  row: number;
  action: "Create" | "Skip" | "Invalid";
  values: Record<string, string>;
  message: string;
};
export type DestinationImportProgress = {
  processed: number;
  total: number;
  created: number;
  skipped: number;
  city: string;
  title: string;
};
export type DestinationImportResult = {
  created: number;
  skipped: number;
  newOrRestoredCities: string[];
};

const LIMIT = 1000;
const clean = (value: unknown) => String(value ?? "").trim();
const key = (value: string) => value.toLowerCase().replace(/[^a-z0-9]/g, "");
const identityKey = (value: string) => clean(value).replace(/\s+/g, " ").toLocaleLowerCase("en-IN");
const numberValue = (value: unknown) => {
  const text = clean(value);
  if (!text || /^(tbc|n\/?a|na|unavailable)$/i.test(text)) return undefined;
  const n = Number(text.replace(/[₹,\s]/g, ""));
  return Number.isFinite(n) && n >= 0 ? n : null;
};
const columns: Record<MasterExcelModule, string[]> = {
  destinations: ["Destination / City Name", "Tour Code", "Tour Title", "Complete Tour Description"],
  entrances: ["Destination", "Tour Code", "Tour Title", "Indian Tourist Entrance Fee", "Foreign Tourist Entrance Fee", "Student Entrance Fee", "Applicable Notes", "Status"],
  guides: ["Destination", "Tour Code", "Tour Title", "Guide Language", "Guide Rate 1 to 5 Pax", "Guide Rate 6 to 14 Pax", "Guide Rate 15 Plus Pax", "Status", "Notes"],
  activities: ["Destination", "Activity Name", "Activity Description", "Pricing Type", "Traveller Type", "Passenger Slab From", "Passenger Slab To", "Price", "Status", "Notes"],
};
const filenames: Record<MasterExcelModule, string> = {
  destinations: "CRM_Destinations_Tours.xlsx",
  entrances: "CRM_Entrance_Fees.xlsx",
  guides: "CRM_Guide_Rates.xlsx",
  activities: "CRM_Activities_Experiences.xlsx",
};

export function exportMasterExcel(module: MasterExcelModule, data: DB = db.get()) {
  if (module !== "destinations") return exportCostingMasterExcelV19(module, data);
  const cities = new Map(data.destination_cities.map((city) => [city.id, city.name]));
  const tours = data.destination_tours;
  const rows: Record<string, unknown>[] = module === "destinations"
    ? tours.map((tour) => ({ "Destination / City Name": cities.get(tour.city_id) || "", "Tour Code": tourCodeOf(tour), "Tour Title": tour.title, "Complete Tour Description": tour.description || "" }))
    : module === "entrances"
      ? data.entrance_sites.map((site) => { const tour = tours.find((item) => item.id === site.tour_id); return { Destination: cities.get(site.city_id) || "", "Tour Code": tour ? tourCodeOf(tour) : "", "Tour Title": tour?.title || site.site_name, "Indian Tourist Entrance Fee": site.indian_rate, "Foreign Tourist Entrance Fee": site.foreigner_rate, "Student Entrance Fee": site.student_rate ?? "", "Applicable Notes": site.notes || "", Status: site.is_active ? "Active" : "Inactive" }; })
      : module === "guides"
        ? data.guides.flatMap((guide) => { const tour = tours.find((item) => item.id === guide.tour_id); return Object.entries(guide.language_rates || {}).map(([language, rate]) => ({ Destination: guide.city || guide.destination || "", "Tour Code": tour ? tourCodeOf(tour) : "", "Tour Title": tour?.title || guide.tour_program || "", "Guide Language": language, "Guide Rate 1 to 5 Pax": rate.rate_1_to_5, "Guide Rate 6 to 14 Pax": rate.rate_6_to_14, "Guide Rate 15 Plus Pax": rate.rate_15_plus, Status: guide.is_active ? "Active" : "Inactive", Notes: guide.description || "" })); })
        : data.activities.flatMap((activity) => (activity.pricing_slabs?.length ? activity.pricing_slabs.map((slab) => ({ Destination: cities.get(activity.destination_id) || "", "Activity Name": activity.activity_name, "Activity Description": activity.description || "", "Pricing Type": activity.slab_pricing_type || "slab", "Traveller Type": slab.type || "indian", "Passenger Slab From": slab.from_pax, "Passenger Slab To": slab.to_pax, Price: slab.price, Status: activity.is_active ? "Active" : "Inactive", Notes: activity.unit_label || "" })) : [{ Destination: cities.get(activity.destination_id) || "", "Activity Name": activity.activity_name, "Activity Description": activity.description || "", "Pricing Type": activity.slab_pricing_type || "per_person", "Traveller Type": "indian", "Passenger Slab From": "", "Passenger Slab To": "", Price: activity.indian_price ?? activity.price, Status: activity.is_active ? "Active" : "Inactive", Notes: activity.unit_label || "" }]));
  writeWorkbook(rows, columns[module], filenames[module], module);
}

export function downloadMasterTemplate(module: MasterExcelModule) {
  if (module !== "destinations") return downloadCostingTemplateV19(module);
  // Upload template never asks operators to type Tour Codes; exports still include them.
  const headers = module === "destinations"
    ? columns.destinations.filter((header) => header !== "Tour Code")
    : columns[module];
  writeWorkbook([], headers, `CRM_${module}_Template.xlsx`, "Import Template");
}
function writeWorkbook(rows: Record<string, unknown>[], headers: string[], filename: string, sheet: string) {
  const ws = XLSX.utils.json_to_sheet(rows, { header: headers });
  ws["!cols"] = headers.map((header) => ({ wch: Math.max(16, Math.min(36, header.length + 4)) }));
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, sheet);
  XLSX.writeFile(wb, filename);
}

export async function previewMasterExcel(file: File, module: MasterExcelModule, data: DB = db.get()): Promise<MasterExcelPreviewRow[]> {
  if (!/\.(xlsx|xls)$/i.test(file.name)) throw new Error("Choose an .xlsx or .xls workbook.");
  if (file.size > 10 * 1024 * 1024) throw new Error("Workbook must be 10 MB or smaller.");
  const workbook = XLSX.read(await file.arrayBuffer(), { type: "array" });
  const acceptedHeaders = module === "destinations"
    ? ["destinationcityname", "destination", "city", "tourtitle"]
    : ["tourcode", "activityname", "destination"];
  const sheet = workbook.SheetNames.map((name) => ({ name, ws: workbook.Sheets[name] })).find(({ ws }) => {
    const first = XLSX.utils.sheet_to_json<Record<string, unknown>>(ws, { defval: "" })[0] || {};
    const headers = Object.keys(first).map(key);
    if (module === "destinations") {
      return headers.some((header) => ["destinationcityname", "destination", "city"].includes(header))
        && headers.some((header) => ["tourtitle", "title"].includes(header));
    }
    return headers.some((header) => acceptedHeaders.includes(header));
  });
  if (!sheet) throw new Error("No supported data worksheet was found.");
  // SheetJS preserves the true zero-based Excel position in the non-enumerable __rowNum__.
  // Blank section-separator rows are intentionally ignored.
  const rows = XLSX.utils.sheet_to_json<Record<string, unknown> & { __rowNum__?: number }>(sheet.ws, { defval: "", blankrows: false });
  if (rows.length > LIMIT) throw new Error(`Workbook exceeds the ${LIMIT}-row import limit.`);
  const seen = new Set<string>();
  const cityByName = new Map(data.destination_cities.map((city) => [identityKey(city.name), city]));
  const existingTours = new Set(data.destination_tours.map((tour) => {
    const city = data.destination_cities.find((item) => item.id === tour.city_id);
    return `${identityKey(city?.name ?? "")}|${identityKey(tour.title)}`;
  }));

  return rows.map((source, index): MasterExcelPreviewRow => {
    const get = (...names: string[]) => clean(source[Object.keys(source).find((header) => names.includes(key(header))) || ""]);
    const city = get("destinationcityname", "destination", "city");
    const code = get("tourcode", "citycode").toUpperCase();
    const title = get("tourtitle", "title");
    const description = get("completetourdescription", "tourdescription", "description");
    const activity = get("activityname");
    const row = typeof source.__rowNum__ === "number" ? source.__rowNum__ + 1 : index + 2;
    const values = { city, code, title, description, activity };
    if (module === "destinations") {
      if (!city || !title) return { row, action: "Invalid", values, message: "City Name and Tour Title are required. Tour Code is automatic." };
      if (city.length > 200 || title.length > 500 || description.length > 10000) return { row, action: "Invalid", values, message: "City, Title or Description exceeds the CRM field length limit." };
      const identity = `${identityKey(city)}|${identityKey(title)}`;
      if (seen.has(identity)) return { row, action: "Invalid", values, message: "Duplicate City + Tour Title inside workbook." };
      seen.add(identity);
      if (existingTours.has(identity)) return { row, action: "Skip", values, message: "Tour Title already exists for this City; will skip. Historical Tour Code preserved." };
      return { row, action: "Create", values, message: cityByName.has(identityKey(city))
        ? "Will create Tour; server assigns next never-reused Tour Code."
        : "City missing from active master: will create/reactivate City, then assign Tour Code." };
    }
    const identity = module === "activities" ? `${identityKey(city)}|${identityKey(activity)}` : identityKey(code);
    const rates = module === "entrances" ? [get("indiantouristentrancefee"), get("foreigntouristentrancefee"), get("studententrancefee")]
      : module === "guides" ? [get("guiderate1to5pax", "guiderate15pax"), get("guiderate6to14pax", "guiderate614pax"), get("guiderate15pluspax")]
        : module === "activities" ? [get("price")] : [];
    if (!city || (module !== "activities" && (!code || !title)) || (module === "activities" && !activity)) return { row, action: "Invalid", values, message: "Required fields are missing." };
    if (!cityByName.has(identityKey(city))) return { row, action: "Invalid", values, message: "Destination is not in the CRM master." };
    if (seen.has(identity)) return { row, action: "Invalid", values, message: "Duplicate row in workbook." };
    seen.add(identity);
    if (rates.some((rate) => numberValue(rate) === null)) return { row, action: "Invalid", values, message: "Rate must be a non-negative number; blank/TBC is not zero." };
    const exists = module === "activities"
      ? data.activities.some((item) => item.destination_id === cityByName.get(identityKey(city))!.id && identityKey(item.activity_name) === identityKey(activity))
      : data.destination_tours.some((tour) => identityKey(tourCodeOf(tour)) === identityKey(code));
    return { row, action: exists ? "Skip" : "Create", values, message: exists ? "Existing record: skipped by safe default." : "Validated new record; server-side import activation is required for this module." };
  });
}

/**
 * v16: one authenticated Postgres transaction for the entire workbook.
 * The backend checks City status/ID, performs audited City reactivation,
 * preserves duplicate City+Title rows and uses the audited v6.1 Tour allocator.
 * No intermediate browser-side City sync or 645 individual HTTP writes.
 * If SQL fails, the entire workbook operation rolls back (no partial commit).
 */
export async function importDestinationTours(
  preview: MasterExcelPreviewRow[],
  onProgress: (value: DestinationImportProgress) => void,
): Promise<DestinationImportResult> {
  if (!isVerifiedBulkMutationTarget()) {
    throw new Error("Import requires the verified live CRM API target.");
  }
  if (!preview.length || preview.length > LIMIT || preview.some((r) => r.action === "Invalid")) {
    throw new Error("Fix invalid workbook rows before importing; no changes were made.");
  }

  const payload = preview.map((row) => ({
    city: row.values.city,
    title: row.values.title,
    description: row.values.description || "",
  }));
  onProgress({
    processed: 0,
    total: preview.length,
    created: 0,
    skipped: 0,
    city: "Server transaction",
    title: "Validating and importing full workbook atomically",
  });

  // This new RPC is deployed as a verified, restricted Security Definer
  // function. The existing generated client types do not yet know its name.
  const rpc = supabase.rpc.bind(supabase) as unknown as (
    name: string,
    args: Record<string, unknown>,
  ) => Promise<{ data: unknown; error: { message: string; code?: string } | null }>;
  const { data, error } = await rpc("import_destination_tours_atomic_v16", {
    p_rows: payload,
  });
  if (error) {
    throw new Error(
      `Atomic Excel import did not complete: ${error.message}. ` +
      "No partial batch is committed when PostgreSQL rejects the transaction. " +
      "If the connection was lost, verify the server counts before retrying.",
    );
  }
  const result = data as {
    total?: number;
    created?: number;
    skipped?: number;
    new_or_restored_cities?: string[];
    audit_id?: number;
    server_tour_count?: number;
  } | null;
  if (!result || result.total !== payload.length ||
      typeof result.created !== "number" || typeof result.skipped !== "number" ||
      result.created + result.skipped !== payload.length ||
      !result.audit_id) {
    throw new Error(
      "Server import response was incomplete. Verify SQL Tour counts and the import audit before retrying."
    );
  }

  // The RPC publishes authoritative City + Tour state before returning. Adopt
  // the shared snapshot once; avoid a second SQL-to-browser-to-master write.
  const { pullMasters } = await import("@/lib/masters-remote");
  await pullMasters();

  onProgress({
    processed: result.total,
    total: result.total,
    created: result.created,
    skipped: result.skipped,
    city: "All Cities",
    title: "Server transaction committed and audited",
  });
  return {
    created: result.created,
    skipped: result.skipped,
    newOrRestoredCities: result.new_or_restored_cities ?? [],
  };
}

// CRM v19 — Guide, Entrance & Activity Excel round-trip.
// The visible Guide/Entrance grids are Tour-derived even when no rate row exists.
// Export must therefore include each active Tour, not only existing rate objects.
export type CostingImportResultV19 = {
  total: number;
  created: number;
  updated: number;
  skipped: number;
  auditId: number;
  refreshIssue?: string;
};

function safeExcelValueV19(value: unknown): string | number {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  const t = String(value ?? "");
  return /^[=+@\-\t\r]/.test(t) ? `'${t}` : t;
}
// CRM_GUIDE_WIDE_COLUMNS_V19_2: one Tour row, language prices in adjacent columns.
const GUIDE_LANGUAGES_WIDE_V19_2 = [
  "English", "Hindi", "French", "German", "Spanish", "Japanese",
  "Italian", "Russian", "Portuguese", "Language",
] as const;
const GUIDE_RATE_SUFFIXES_WIDE_V19_2 = [
  "Rate 1 to 5 Pax", "Rate 6 to 14 Pax", "Rate 15 Plus Pax",
] as const;
function guideWideLanguagesV19_2(data: DB): string[] {
  const present = new Set(data.guides.flatMap((guide) => Object.keys(guide.language_rates || {})));
  return [...GUIDE_LANGUAGES_WIDE_V19_2].filter((language) =>
    language === "English" || language === "Hindi" || present.has(language));
}
function guideWideHeadersV19_2(data: DB): string[] {
  return ["Destination", "Tour Code", "Tour Title",
    ...guideWideLanguagesV19_2(data).flatMap((language) =>
      GUIDE_RATE_SUFFIXES_WIDE_V19_2.map((suffix) => `${language} ${suffix}`)),
    "Status", "Notes"];
}

function writeCostingWorkbookV19(
  module: Exclude<MasterExcelModule, "destinations">,
  rows: Record<string, unknown>[],
  data: DB,
  template = false,
) {
  const headers = module === "guides" ? guideWideHeadersV19_2(data) : columns[module];
  const matrix = [headers, ...rows.map((row) => headers.map((header) => safeExcelValueV19(row[header])))];
  const ws = XLSX.utils.aoa_to_sheet(matrix);
  ws["!cols"] = headers.map((header) => ({ wch: Math.max(16, Math.min(39, header.length + 6)) }));
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, "Data");
  const cityNames = data.destination_cities.map((city) => city.name).sort();
  const ref = XLSX.utils.aoa_to_sheet([["Valid Destination Names"], ...cityNames.map((name) => [name])]);
  ref["!cols"] = [{ wch: 43 }];
  XLSX.utils.book_append_sheet(wb, ref, "City Reference");
  const guidance = module === "guides"
    ? "Guides: ONE ROW PER TOUR. English and Hindi rate columns sit side-by-side; additional saved languages use extra columns. Fill all three rates for a language, or leave all three blank. Blank = unconfigured, never zero. Existing other language rates are preserved."
    : module === "entrances"
      ? "Entrance rates: fill Indian and Foreign rates together; Student optional. Blank means not configured, not ₹0."
      : "Activities: one row per Indian/Foreign/Student price or passenger slab. Pricing Type = per_person or slab. For slabs fill From/To/Price.";
  const meta = XLSX.utils.aoa_to_sheet([
    ["CRM Costing Excel", module],
    ["Rows", rows.length],
    ["Note", guidance],
    ["Import", "Imports update/create Guide, Entrance or Activity pricing; Tour Codes and Tour descriptions remain unchanged."],
    ["Activity note", "An empty Activity Data sheet means no Activity records are configured yet; use City Reference to add rows."],
  ]);
  meta["!cols"] = [{ wch: 24 }, { wch: 100 }];
  XLSX.utils.book_append_sheet(wb, meta, "Instructions");
  XLSX.writeFile(wb, template ? `CRM_${module}_Prefilled_Template.xlsx` : filenames[module]);
}

function costingRowsV19(
  module: Exclude<MasterExcelModule, "destinations">,
  data: DB,
  blankTemplate = false,
): Record<string, unknown>[] {
  const cities = new Map(data.destination_cities.map((city) => [city.id, city.name]));
  const tours = data.destination_tours.filter((tour) => !tour.archived_at)
    .slice().sort((a, b) => (cities.get(a.city_id) || "").localeCompare(cities.get(b.city_id) || "")
      || tourCodeOf(a).localeCompare(tourCodeOf(b)));
  if (module === "guides") return tours.map((tour) => {
    const guide = !blankTemplate ? data.guides.find((item) => item.tour_id === tour.id) : undefined;
    type RateV19_2 = { rate_1_to_5: number; rate_6_to_14: number; rate_15_plus: number };
    const byLanguage = new Map<string, RateV19_2>();
    if (guide) {
      for (const [language, rate] of Object.entries(guide.language_rates || {})) {
        if (rate && Number.isFinite(rate.rate_1_to_5) && Number.isFinite(rate.rate_6_to_14) &&
            Number.isFinite(rate.rate_15_plus)) byLanguage.set(language, rate);
      }
      // Retain legacy scalar pricing only when no language-specific rates exist.
      if (byLanguage.size === 0 && Number.isFinite(guide.rate_1_to_5) &&
          Number.isFinite(guide.rate_6_to_14) && Number.isFinite(guide.rate_15_plus)) {
        byLanguage.set("English", { rate_1_to_5: guide.rate_1_to_5,
          rate_6_to_14: guide.rate_6_to_14, rate_15_plus: guide.rate_15_plus });
      }
    }
    const wideRates: Record<string, string | number> = {};
    for (const language of guideWideLanguagesV19_2(data)) {
      const rate = byLanguage.get(language);
      wideRates[`${language} Rate 1 to 5 Pax`] = rate?.rate_1_to_5 ?? "";
      wideRates[`${language} Rate 6 to 14 Pax`] = rate?.rate_6_to_14 ?? "";
      wideRates[`${language} Rate 15 Plus Pax`] = rate?.rate_15_plus ?? "";
    }
    return {
      Destination: cities.get(tour.city_id) || "", "Tour Code": tourCodeOf(tour),
      "Tour Title": tour.title, ...wideRates,
      Status: guide && byLanguage.size > 0 ? (guide.is_active ? "Active" : "Inactive") : "",
      Notes: guide?.description || "",
    };
  });
  if (module === "entrances") return tours.map((tour) => {
    const site = !blankTemplate ? data.entrance_sites.find((item) => item.tour_id === tour.id) : undefined;
    return {
      Destination: cities.get(tour.city_id) || "", "Tour Code": tourCodeOf(tour), "Tour Title": tour.title,
      "Indian Tourist Entrance Fee": site?.indian_rate ?? "",
      "Foreign Tourist Entrance Fee": site?.foreigner_rate ?? "",
      "Student Entrance Fee": site?.student_rate ?? "",
      "Applicable Notes": site?.notes || "",
      Status: site ? (site.is_active ? "Active" : "Inactive") : "",
    };
  });
  if (blankTemplate) return [];
  return data.activities.flatMap((activity) => {
    const base = {
      Destination: cities.get(activity.destination_id) || "",
      "Activity Name": activity.activity_name,
      "Activity Description": activity.description || "",
      "Pricing Type": activity.slab_pricing_type === "slab" ? "slab" : "per_person",
      Status: activity.is_active ? "Active" : "Inactive",
      Notes: activity.unit_label || "",
    };
    if (activity.slab_pricing_type === "slab" && activity.pricing_slabs?.length) {
      return activity.pricing_slabs.map((slab) => ({ ...base,
        "Traveller Type": slab.type || "indian", "Passenger Slab From": slab.from_pax,
        "Passenger Slab To": slab.to_pax, Price: slab.price,
      }));
    }
    const prices: Array<[string, number | undefined]> = [
      ["indian", activity.indian_price ?? activity.per_person_indian],
      ["foreign", activity.foreign_price ?? activity.per_person_inbound],
      ["student", activity.student_price],
    ];
    const present = prices.filter((p): p is [string, number] => typeof p[1] === "number");
    if (!present.length && typeof activity.price === "number" && activity.price !== 0) present.push(["indian", activity.price]);
    if (!present.length) return [{ ...base, "Traveller Type": "indian",
      "Passenger Slab From": "", "Passenger Slab To": "", Price: "" }];
    return present.map(([traveller, price]) => ({ ...base, "Traveller Type": traveller,
      "Passenger Slab From": "", "Passenger Slab To": "", Price: price }));
  });
}

export function exportCostingMasterExcelV19(module: Exclude<MasterExcelModule, "destinations">, data: DB = db.get()) {
  if (getMasterSyncState().status !== "ready") {
    toast.error("Shared costing master is not synchronized. Refresh and retry Export Excel; no blank file was downloaded.");
    return;
  }
  writeCostingWorkbookV19(module, costingRowsV19(module, data), data);
}
export function downloadCostingTemplateV19(module: Exclude<MasterExcelModule, "destinations">, data: DB = db.get()) {
  if (getMasterSyncState().status !== "ready") {
    toast.error("Shared costing master is not synchronized. Refresh before downloading the prefilled template.");
    return;
  }
  writeCostingWorkbookV19(module, costingRowsV19(module, data, true), data, true);
}

/** Strict rate semantics: blank/TBC is absent; explicit numeric 0 is a valid price. */
function costingRateV19(value: string): number | null | "invalid" {
  const raw = value.trim();
  if (!raw || /^(tbc|n\/?a|na|unavailable)$/i.test(raw)) return null;
  const parsed = Number(raw.replace(/[₹,\s]/g, ""));
  return Number.isFinite(parsed) && parsed >= 0 && parsed <= 100000000 ? parsed : "invalid";
}
function previewLookupV19(source: Record<string, unknown>, ...aliases: string[]) {
  const col = Object.keys(source).find((header) => aliases.includes(key(header)));
  return clean(col ? source[col] : "");
}
export async function previewCostingMasterExcelV19(
  file: File, module: Exclude<MasterExcelModule, "destinations">, data: DB = db.get(),
): Promise<MasterExcelPreviewRow[]> {
  if (!/\.(xlsx|xls)$/i.test(file.name) || file.size > 10*1024*1024) throw new Error("Choose an .xls/.xlsx workbook under 10 MB.");
  const wb = XLSX.read(await file.arrayBuffer(), { type: "array" });
  const ws = wb.Sheets.Data || wb.Sheets[wb.SheetNames[0]];
  if (!ws) throw new Error("Workbook has no Data worksheet.");
  let raw = XLSX.utils.sheet_to_json<Record<string, unknown> & { __rowNum__?: number }>(ws, { defval: "", blankrows: false });
  // CRM_GUIDE_WIDE_IMPORT_V19_2: translate each Tour row to the existing
  // audited per-language RPC payload. This does NOT duplicate the Excel rows.
  if (module === "guides" && raw.length) {
    const headers = Object.keys(raw[0]).filter((name) => name !== "__rowNum__");
    const headerKeys = new Set(headers.map(key));
    const hasOldLanguageColumns = headerKeys.has("guidelanguage") && headerKeys.has("guiderate1to5pax");
    const wideLanguages = GUIDE_LANGUAGES_WIDE_V19_2.filter((language) =>
      GUIDE_RATE_SUFFIXES_WIDE_V19_2.some((suffix) => headerKeys.has(key(`${language} ${suffix}`))));
    if (!hasOldLanguageColumns && wideLanguages.length) {
      if (!wideLanguages.includes("English") || !wideLanguages.includes("Hindi"))
        throw new Error("Guide wide Excel must contain English and Hindi pricing columns.");
      for (const language of wideLanguages) {
        for (const suffix of GUIDE_RATE_SUFFIXES_WIDE_V19_2) {
          if (!headerKeys.has(key(`${language} ${suffix}`)))
            throw new Error(`Missing ${language} ${suffix} column. All three rate columns per language are required.`);
        }
      }
      const expanded: typeof raw = [];
      for (const tourRow of raw) {
        const field = (label: string) => {
          const found = Object.keys(tourRow).find((header) => key(header) === key(label));
          return found ? tourRow[found] : "";
        };
        const groups = wideLanguages.map((language) => ({
          language,
          a: field(`${language} Rate 1 to 5 Pax`),
          b: field(`${language} Rate 6 to 14 Pax`),
          c: field(`${language} Rate 15 Plus Pax`),
        }));
        const isFilled = (v: unknown) => clean(v) !== "" && !/^(tbc|n\/?a|na|unavailable)$/i.test(clean(v));
        const firstConfiguredLanguage = groups.find((g) => isFilled(g.a) || isFilled(g.b) || isFilled(g.c))?.language;
        for (const group of groups) {
          // Status and Notes are applied once, only alongside a priced language.
          // Empty language-rate columns must never create phantom pricing.
          const isPrimaryUpdate = group.language === firstConfiguredLanguage;
          expanded.push({
            Destination: field("Destination"), "Tour Code": field("Tour Code"),
            "Tour Title": field("Tour Title"), "Guide Language": group.language,
            "Guide Rate 1 to 5 Pax": group.a, "Guide Rate 6 to 14 Pax": group.b,
            "Guide Rate 15 Plus Pax": group.c,
            Status: isPrimaryUpdate ? field("Status") : "",
            Notes: isPrimaryUpdate ? field("Notes") : "",
            __rowNum__: expanded.length + 1,
          });
        }
      }
      raw = expanded;
    } else if (!hasOldLanguageColumns) {
      throw new Error("Unrecognized Guides template. Download the current Guides Export Excel or provide the legacy Guide Language template.");
    }
  }
  const costingRowLimitV19_1 = module === "guides" ? 3000 : LIMIT;
  if (raw.length > costingRowLimitV19_1) throw new Error(`Workbook exceeds ${costingRowLimitV19_1} pricing rows.`);
  if (!raw.length) throw new Error("No data rows found. Populate the Data worksheet first.");
  const cities = new Map(data.destination_cities.map((c) => [identityKey(c.name), c]));
  const tourByCode = new Map(data.destination_tours.filter((t) => !t.archived_at).map((t) => [tourCodeOf(t).toUpperCase(), t]));
  const seen = new Set<string>();
  return raw.map((source, index): MasterExcelPreviewRow => {
    const cell = (...names: string[]) => previewLookupV19(source, ...names);
    const city = cell("destination","city","destinationcityname");
    const code = cell("tourcode").toUpperCase();
    const title = cell("tourtitle","title");
    const language = cell("guidelanguage") || "English";
    const name = cell("activityname");
    const description = cell("activitydescription");
    const pricing = cell("pricingtype") || "per_person";
    const traveller = (cell("travellertype","travelertype") || "indian").toLowerCase();
    const from = cell("passengerslabfrom");
    const to = cell("passengerslabto");
    const status = cell("status");
    const notes = module === "guides" ? cell("notes") : module === "entrances" ? cell("applicablenotes") : cell("notes");
    const r5 = cell("guiderate1to5pax");
    const r14 = cell("guiderate6to14pax");
    const r15 = cell("guiderate15pluspax");
    const indian = cell("indiantouristentrancefee");
    const foreign = cell("foreigntouristentrancefee");
    const student = cell("studententrancefee");
    const price = cell("price");
    const row = typeof source.__rowNum__ === "number" ? source.__rowNum__ + 1 : index + 2;
    const values = { city, code, title, language, name, description, pricing, traveller, from, to,
      status, notes, r5, r14, r15, indian, foreign, student, price };
    const invalid = (message: string): MasterExcelPreviewRow => ({ row, action: "Invalid", values, message });
    if (!city || !cities.has(identityKey(city))) return invalid("Destination not found in active CRM Cities.");
    if (status && status !== "Active" && status !== "Inactive") return invalid("Status must be Active or Inactive.");
    if (notes.length > 5000 || description.length > 10000) return invalid("Notes or Description too long.");
    if (module !== "activities") {
      const tour = tourByCode.get(code);
      if (!code || !tour || tour.city_id !== cities.get(identityKey(city))?.id || (title && identityKey(title) !== identityKey(tour.title))) {
        return invalid("Tour Code, Title or City does not match an active Destination Tour.");
      }
    }
    let unique = "";
    let shouldSkip = false;
    if (module === "guides") {
      unique = `${code}|${language}`;
      if (!["Hindi","English","French","German","Spanish","Japanese","Italian","Russian","Portuguese","Language"].includes(language)) return invalid("Guide Language not recognized.");
      const nums = [r5,r14,r15].map(costingRateV19);
      if (nums.some((n) => n === "invalid")) return invalid("Guide rate must be a valid non-negative number or blank/TBC.");
      if (nums.filter((n) => n !== null).length !== 0 && nums.filter((n) => n !== null).length !== 3)
        return invalid("Fill all three guide-rate columns together, or leave all blank.");
      shouldSkip = nums.every((n) => n === null) && !status && !notes;
    } else if (module === "entrances") {
      unique = code;
      const nums = [indian,foreign,student].map(costingRateV19);
      if (nums.some((n) => n === "invalid")) return invalid("Entrance rates must be non-negative numbers or blank/TBC.");
      if ((nums[0] === null) !== (nums[1] === null) || (nums[0] === null && nums[2] !== null)) return invalid("Fill Indian and Foreign fees together; Student fee alone is not enough.");
      shouldSkip = nums[0] === null && !status && !notes;
    } else {
      unique = `${identityKey(city)}|${identityKey(name)}|${traveller}|${pricing}|${from}|${to}`;
      if (!name || name.length > 300 || !["per_person","slab"].includes(pricing) || !["indian","foreign","student"].includes(traveller)) return invalid("Activity Name/Pricing Type/Traveller Type invalid.");
      const n = costingRateV19(price);
      if (n === "invalid") return invalid("Activity Price must be non-negative or blank/TBC.");
      if (pricing === "slab" && n !== null) {
        const a = Number(from), b = Number(to);
        if (!/^\d+$/.test(from) || !/^\d+$/.test(to) || a < 1 || b < a || b > 10000)
          return invalid("Valid Passenger Slab From/To required for slab pricing.");
      }
      shouldSkip = n === null;
    }
    if (seen.has(unique)) return invalid("Duplicate pricing row in workbook.");
    seen.add(unique);
    return { row, action: shouldSkip ? "Skip" : "Create", values,
      message: shouldSkip ? "Blank/unconfigured rates: safely skipped." : "Validated: server will create or update this pricing row atomically." };
  });
}

export async function importCostingMasterExcelV19(
  preview: MasterExcelPreviewRow[], module: Exclude<MasterExcelModule, "destinations">,
): Promise<CostingImportResultV19> {
  if (!isVerifiedBulkMutationTarget()) throw new Error("Costing import requires the verified live CRM target.");
  if (!preview.length || preview.some((row) => row.action === "Invalid")) throw new Error("Correct all invalid rows before importing.");
  const { getSharedMasterImportRevisionV19, pullMasters } = await import("@/lib/masters-remote");
  const rev = getSharedMasterImportRevisionV19();
  const asNumber = (value: string): number | null => {
    const n = costingRateV19(value);
    if (n === "invalid") throw new Error("Invalid numeric rate in preview.");
    return n;
  };
  const payload = preview.map(({ values: v }) => ({
    city: v.city, code: v.code, title: v.title,
    language: v.language, r5: asNumber(v.r5 || ""), r14: asNumber(v.r14 || ""), r15: asNumber(v.r15 || ""),
    indian: asNumber(v.indian || ""), foreign: asNumber(v.foreign || ""), student: asNumber(v.student || ""),
    name: v.name, description: v.description, pricing: v.pricing, traveller: v.traveller,
    from: v.from ? Number(v.from) : null, to: v.to ? Number(v.to) : null,
    price: asNumber(v.price || ""), status: v.status, notes: v.notes,
  }));
  const rpc = supabase.rpc.bind(supabase) as unknown as (
    name: string, args: Record<string, unknown>,
  ) => Promise<{ data: unknown; error: { message: string } | null }>;
  // >1000 language rows still use ONE server transaction: all batches roll back together.
  const useExpandedGuideImportV19_1 = module === "guides" && payload.length > LIMIT;
  const { data, error } = useExpandedGuideImportV19_1
    ? await rpc("import_guide_rates_excel_3000_v19_1", { p_rows: payload, p_expected_rev: rev })
    : await rpc("import_costing_master_excel_v19", {
        p_module: module, p_rows: payload, p_expected_rev: rev,
      });
  if (error) throw new Error(`Costing Excel import was rejected as a complete transaction: ${error.message}`);
  const result = data as { total?: number; created?: number; updated?: number; skipped?: number;
    audit_id?: number; audit_ids?: number[] } | null;
  const auditIds = result?.audit_ids;
  const auditId = result?.audit_id ?? (Array.isArray(auditIds) && auditIds.length > 0
    ? auditIds[auditIds.length - 1] : undefined);
  if (!result || result.total !== payload.length || typeof result.created !== "number" ||
      typeof result.updated !== "number" || typeof result.skipped !== "number" ||
      result.created + result.updated + result.skipped !== payload.length ||
      !Number.isInteger(auditId) || (auditId ?? 0) < 1) {
    throw new Error("Server result incomplete. Check import audit before re-submitting the workbook.");
  }
  let refreshIssue: string | undefined;
  try { await pullMasters(); if (getMasterSyncState().status !== "ready") refreshIssue = getMasterSyncState().message || "Master refresh was not confirmed"; }
  catch (e) { refreshIssue = String(e instanceof Error ? e.message : e); }
  return { total: result.total, created: result.created, updated: result.updated,
    skipped: result.skipped, auditId: auditId!, refreshIssue };
}
