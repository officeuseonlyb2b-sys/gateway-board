import * as XLSX from "xlsx";
import { db, type DB } from "@/lib/mock-store";
import { tourCodeOf } from "@/lib/tour-master";

export type MasterExcelModule = "destinations" | "entrances" | "guides" | "activities";
export type MasterExcelPreviewRow = { row: number; action: "Create" | "Skip" | "Invalid"; values: Record<string, string>; message: string };
const LIMIT = 1000;
const clean = (value: unknown) => String(value ?? "").trim();
const key = (value: string) => value.toLowerCase().replace(/[^a-z0-9]/g, "");
const numberValue = (value: unknown) => {
  const text = clean(value); if (!text || /^(tbc|n\/?a|na|unavailable)$/i.test(text)) return undefined;
  const n = Number(text.replace(/[₹,\s]/g, "")); return Number.isFinite(n) && n >= 0 ? n : null;
};
const columns: Record<MasterExcelModule, string[]> = {
  destinations: ["Destination / City Name", "Tour Code", "Tour Title", "Complete Tour Description"],
  entrances: ["Destination", "Tour Code", "Tour Title", "Indian Tourist Entrance Fee", "Foreign Tourist Entrance Fee", "Student Entrance Fee", "Applicable Notes", "Status"],
  guides: ["Destination", "Tour Code", "Tour Title", "Guide Language", "Guide Rate 1 to 5 Pax", "Guide Rate 6 to 14 Pax", "Guide Rate 15 Plus Pax", "Status", "Notes"],
  activities: ["Destination", "Activity Name", "Activity Description", "Pricing Type", "Traveller Type", "Passenger Slab From", "Passenger Slab To", "Price", "Status", "Notes"],
};
const filenames: Record<MasterExcelModule, string> = { destinations: "CRM_Destinations_Tours.xlsx", entrances: "CRM_Entrance_Fees.xlsx", guides: "CRM_Guide_Rates.xlsx", activities: "CRM_Activities_Experiences.xlsx" };
export function exportMasterExcel(module: MasterExcelModule, data: DB = db.get()) {
  const cities = new Map(data.destination_cities.map((city) => [city.id, city.name]));
  const tours = data.destination_tours;
  const rows: Record<string, unknown>[] = module === "destinations" ? tours.map((tour) => ({ "Destination / City Name": cities.get(tour.city_id) || "", "Tour Code": tourCodeOf(tour), "Tour Title": tour.title, "Complete Tour Description": tour.description || "" }))
    : module === "entrances" ? data.entrance_sites.map((site) => { const tour = tours.find((item) => item.id === site.tour_id); return { Destination: cities.get(site.city_id) || "", "Tour Code": tour ? tourCodeOf(tour) : "", "Tour Title": tour?.title || site.site_name, "Indian Tourist Entrance Fee": site.indian_rate, "Foreign Tourist Entrance Fee": site.foreigner_rate, "Student Entrance Fee": site.student_rate ?? "", "Applicable Notes": site.notes || "", Status: site.is_active ? "Active" : "Inactive" }; })
    : module === "guides" ? data.guides.flatMap((guide) => { const tour = tours.find((item) => item.id === guide.tour_id); return Object.entries(guide.language_rates || {}).map(([language, rate]) => ({ Destination: guide.city || guide.destination || "", "Tour Code": tour ? tourCodeOf(tour) : "", "Tour Title": tour?.title || guide.tour_program || "", "Guide Language": language, "Guide Rate 1 to 5 Pax": rate.rate_1_to_5, "Guide Rate 6 to 14 Pax": rate.rate_6_to_14, "Guide Rate 15 Plus Pax": rate.rate_15_plus, Status: guide.is_active ? "Active" : "Inactive", Notes: guide.description || "" })); })
    : data.activities.flatMap((activity) => (activity.pricing_slabs?.length ? activity.pricing_slabs.map((slab) => ({ Destination: cities.get(activity.destination_id) || "", "Activity Name": activity.activity_name, "Activity Description": activity.description || "", "Pricing Type": activity.slab_pricing_type || "slab", "Traveller Type": slab.type || "indian", "Passenger Slab From": slab.from_pax, "Passenger Slab To": slab.to_pax, Price: slab.price, Status: activity.is_active ? "Active" : "Inactive", Notes: activity.unit_label || "" })) : [{ Destination: cities.get(activity.destination_id) || "", "Activity Name": activity.activity_name, "Activity Description": activity.description || "", "Pricing Type": activity.slab_pricing_type || "per_person", "Traveller Type": "indian", "Passenger Slab From": "", "Passenger Slab To": "", Price: activity.indian_price ?? activity.price, Status: activity.is_active ? "Active" : "Inactive", Notes: activity.unit_label || "" }]));
  writeWorkbook(rows, columns[module], filenames[module], module);
}
export function downloadMasterTemplate(module: MasterExcelModule) { writeWorkbook([], columns[module], `CRM_${module}_Template.xlsx`, "Import Template"); }
function writeWorkbook(rows: Record<string, unknown>[], headers: string[], filename: string, sheet: string) { const ws = XLSX.utils.json_to_sheet(rows, { header: headers }); ws["!cols"] = headers.map((header) => ({ wch: Math.max(16, Math.min(36, header.length + 4)) })); const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, ws, sheet); XLSX.writeFile(wb, filename); }
export async function previewMasterExcel(file: File, module: MasterExcelModule, data: DB = db.get()): Promise<MasterExcelPreviewRow[]> {
  if (!/\.(xlsx|xls)$/i.test(file.name)) throw new Error("Choose an .xlsx or .xls workbook."); if (file.size > 10 * 1024 * 1024) throw new Error("Workbook must be 10 MB or smaller.");
  const wb = XLSX.read(await file.arrayBuffer(), { type: "array" }); const sheet = wb.SheetNames.map((name) => ({ name, ws: wb.Sheets[name] })).find(({ ws }) => Object.keys(XLSX.utils.sheet_to_json<Record<string, unknown>>(ws, { defval: "" })[0] || {}).some((header) => ["tourcode", "activityname", "destination"].includes(key(header))));
  if (!sheet) throw new Error("No supported data worksheet was found."); const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet.ws, { defval: "" }); if (rows.length > LIMIT) throw new Error(`Workbook exceeds the ${LIMIT}-row import limit.`);
  const seen = new Set<string>(); const cityByName = new Map(data.destination_cities.map((city) => [city.name.toLowerCase(), city]));
  return rows.map((source, index) => { const get = (...names: string[]) => clean(source[Object.keys(source).find((header) => names.includes(key(header))) || ""]); const city = get("destinationcityname", "destination", "city"); const code = get("tourcode", "citycode").toUpperCase(); const title = get("tourtitle", "title"); const activity = get("activityname"); const identity = module === "activities" ? `${city}|${activity}`.toLowerCase() : code.toLowerCase(); const rates = module === "entrances" ? [get("indiantouristentrancefee"), get("foreigntouristentrancefee"), get("studententrancefee")] : module === "guides" ? [get("guiderate1to5pax", "guiderate15pax"), get("guiderate6to14pax", "guiderate614pax"), get("guiderate15pluspax")] : module === "activities" ? [get("price")] : [];
    if (!city || (module !== "activities" && (!code || !title)) || (module === "activities" && !activity)) return { row: index + 2, action: "Invalid", values: { city, code, title, activity }, message: "Required fields are missing." };
    if (!cityByName.has(city.toLowerCase())) return { row: index + 2, action: "Invalid", values: { city, code, title, activity }, message: "Destination is not in the CRM master." };
    if (seen.has(identity)) return { row: index + 2, action: "Invalid", values: { city, code, title, activity }, message: "Duplicate row in workbook." }; seen.add(identity);
    if (rates.some((rate) => numberValue(rate) === null)) return { row: index + 2, action: "Invalid", values: { city, code, title, activity }, message: "Rate must be a non-negative number; blank/TBC is not zero." };
    const exists = module === "activities" ? data.activities.some((item) => item.destination_id === cityByName.get(city.toLowerCase())!.id && item.activity_name.toLowerCase() === activity.toLowerCase()) : data.destination_tours.some((tour) => tourCodeOf(tour).toLowerCase() === code.toLowerCase());
    return { row: index + 2, action: exists ? "Skip" : "Create", values: { city, code, title, activity }, message: exists ? "Existing record: skipped by safe default." : "Validated new record; server-side import activation is required." };
  });
}
