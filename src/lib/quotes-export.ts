// Excel export for saved quotes.
import * as XLSX from "xlsx";
import type { SavedQuote } from "./quotes-store";
import { getBranding } from "./branding";
import { inr } from "./format";
import { buildAddonGroups } from "./addon-breakdown";
import { ITINERARY_COSTING_UPLOAD_KIND } from "./itinerary-costing-upload";
import { isCompletedItineraryCosting } from "./itinerary-from-costing";


function safeName(s: string) { return (s || "").replace(/[^a-z0-9]+/gi, "_").slice(0, 60); }

function costSheetAOA(q: SavedQuote): (string | number)[][] {
  const b = getBranding();
  const rows: (string | number)[][] = [];
  rows.push([b.companyName]);
  rows.push([b.tagline]);
  rows.push([`Quote No: ${q.quote_number}`, "", "", `Saved By: ${q.saved_by}`, `Date: ${q.saved_at.slice(0, 10)}`]);
  rows.push([]);
  rows.push([`Tour: ${q.tour_title}`]);
  rows.push([`Duration: ${q.total_nights} Nights / ${q.total_nights + 1} Days`,
    "", "", `Dates: ${q.travel_start} → ${q.travel_end}`]);
  rows.push([]);
  rows.push(["Day", "Date", "City", "Hotel", "Category", "Room", "Meal", "SGL", "DBL", "TRP"]);
  q.itinerary.forEach((d) => {
    rows.push([d.day_number, d.date, d.city, d.hotel_name, d.hotel_category, d.room_category, d.meal_plan,
      d.rates.sgl_total, d.rates.dbl_total, d.rates.trp_total]);
  });
  rows.push([]);
  rows.push(["Net rate with GST", "", "", "", "", "", "",
    q.totals.room_net_sgl + q.totals.gst_rooms_sgl,
    q.totals.room_net_dbl + q.totals.gst_rooms_dbl,
    q.totals.room_net_trp + q.totals.gst_rooms_trp]);
  rows.push(["Add-Ons", "", "", "", "", "", "",
    q.totals.addons_total, q.totals.addons_total, q.totals.addons_total]);
  rows.push([`Mark Up ${q.markup_percent}%`, "", "", "", "", "", "",
    q.totals.markup_sgl, q.totals.markup_dbl, q.totals.markup_trp]);
  rows.push(["GST 5% (on Net + Add-Ons + Markup)", "", "", "", "", "", "",
    q.totals.gst_markup_sgl, q.totals.gst_markup_dbl, q.totals.gst_markup_trp]);
  rows.push(["GRAND TOTAL", "", "", "", "", "", "",
    q.totals.grand_sgl, q.totals.grand_dbl, q.totals.grand_trp]);

  const groups = buildAddonGroups(q.addons);
  if (groups.length) {
    rows.push([]);
    rows.push(["Add-Ons & Extras"]);
    rows.push(["Category", "Details", "Amount"]);
    groups.forEach((g) => {
      rows.push([g.label, "", g.total]);
      g.rows.forEach((r) => rows.push(["", r.detail, r.amount]));
    });
    rows.push(["", "Add-Ons Total", q.addons.addons_total]);
  }
  return rows;
}

function daywiseAOA(q: SavedQuote): (string | number)[][] {
  const header = ["Date", "City", "Hotel", "Category", "Room", "Meal",
    "SGL Net", "SGL GST%", "SGL GST Amt", "SGL Total",
    "DBL Net", "DBL GST%", "DBL GST Amt", "DBL Total",
    "TRP Net", "TRP GST%", "TRP GST Amt", "TRP Total"];
  const rows: (string | number)[][] = [header];
  q.itinerary.forEach((d) => {
    rows.push([d.date, d.city, d.hotel_name, d.hotel_category, d.room_category, d.meal_plan,
      d.rates.sgl_net, d.rates.sgl_gst_rate, d.rates.sgl_gst_amt, d.rates.sgl_total,
      d.rates.dbl_net, d.rates.dbl_gst_rate, d.rates.dbl_gst_amt, d.rates.dbl_total,
      d.rates.trp_net, d.rates.trp_gst_rate, d.rates.trp_gst_amt, d.rates.trp_total]);
  });
  return rows;
}

export function exportQuoteExcel(q: SavedQuote): void {
  const wb = XLSX.utils.book_new();
  const ws1 = XLSX.utils.aoa_to_sheet(costSheetAOA(q));
  ws1["!cols"] = [{ wch: 6 }, { wch: 12 }, { wch: 14 }, { wch: 22 }, { wch: 14 },
    { wch: 16 }, { wch: 8 }, { wch: 12 }, { wch: 12 }, { wch: 12 }];
  XLSX.utils.book_append_sheet(wb, ws1, "Cost Sheet");

  const ws2 = XLSX.utils.aoa_to_sheet(daywiseAOA(q));
  XLSX.utils.book_append_sheet(wb, ws2, "Day-wise Breakdown");

  // Self-contained import source for Itinerary Builder. Excel cells have a
  // 32,767-character limit: split full snapshot JSON into bounded chunks.
  if (isCompletedItineraryCosting(q)) {
    const envelope = JSON.stringify({ kind: ITINERARY_COSTING_UPLOAD_KIND, schemaVersion: 1, quote: q });
    const chunkSize = 16000;
    const chunks = Array.from({ length: Math.ceil(envelope.length / chunkSize) },
      (_, index) => envelope.slice(index * chunkSize, (index + 1) * chunkSize));
    const importSheet = XLSX.utils.aoa_to_sheet([
      ["CRM Completed Costing", ITINERARY_COSTING_UPLOAD_KIND],
      ["Schema Version", 1],
      ["Quote ID", q.id],
      ["Chunk", "JSON Data"],
      ...chunks.map((value, index) => [index + 1, value]),
    ]);
    importSheet["!cols"] = [{ wch: 18 }, { wch: 90 }];
    XLSX.utils.book_append_sheet(wb, importSheet, "Itinerary Builder Data");
  }

  const route = safeName(q.cities.join("-") || "Tour");
  const date = new Date().toISOString().slice(0, 10);
  XLSX.writeFile(wb, `Quote_${q.quote_number}_${route}_${date}.xlsx`);
}

/**
 * Internal-only, full-fidelity source for the Itinerary Builder upload.
 * Standard Cost Sheet Excel does not carry all descriptions/inclusions.
 * This private JSON retains the immutable costing snapshot, including its
 * commercial data; do not send the downloaded file to customers.
 */
export function exportCompletedCostingForItinerary(quote: SavedQuote): void {
  if (!isCompletedItineraryCosting(quote))
    throw new Error("Only a completed costing with saved routing can be exported for Itinerary Builder.");
  const envelope = { kind: ITINERARY_COSTING_UPLOAD_KIND, schemaVersion: 1, quote };
  const blob = new Blob([JSON.stringify(envelope)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const filename = safeName(quote.display_number || quote.quote_number || quote.id) || "completed-costing";
  const link = document.createElement("a");
  link.href = url;
  link.download = `CRM_Completed_Costing_${filename}.json`;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

export function exportAllQuotesExcel(list: SavedQuote[]): void {
  const wb = XLSX.utils.book_new();
  const summary = [
    ["Quote No", "Tour", "Nights", "Travel Start", "Travel End",
      "Grand SGL", "Grand DBL", "Grand TRP", "Saved By", "Saved At"],
    ...list.map((q) => [q.quote_number, q.tour_title, q.total_nights,
      q.travel_start, q.travel_end,
      q.totals.grand_sgl, q.totals.grand_dbl, q.totals.grand_trp,
      q.saved_by, q.saved_at.slice(0, 10)]),
  ];
  const wsSum = XLSX.utils.aoa_to_sheet(summary);
  wsSum["!cols"] = [{ wch: 14 }, { wch: 32 }, { wch: 8 }, { wch: 12 }, { wch: 12 },
    { wch: 12 }, { wch: 12 }, { wch: 12 }, { wch: 16 }, { wch: 12 }];
  XLSX.utils.book_append_sheet(wb, wsSum, "Summary");

  list.forEach((q) => {
    const ws = XLSX.utils.aoa_to_sheet(costSheetAOA(q));
    // Sheet names limited to 31 chars, no []/*?:\/
    const nm = safeName(q.quote_number).slice(0, 31) || "Quote";
    XLSX.utils.book_append_sheet(wb, ws, nm);
  });

  XLSX.writeFile(wb, `MP_Tourism_All_Quotes_${new Date().toISOString().slice(0, 10)}.xlsx`);
  void inr; // keep import
}
