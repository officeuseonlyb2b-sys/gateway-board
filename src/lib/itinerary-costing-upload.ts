import * as XLSX from "xlsx";
import { isCompletedItineraryCosting } from "@/lib/itinerary-from-costing";
import type { SavedQuote } from "@/lib/quotes-store";

export const ITINERARY_COSTING_UPLOAD_KIND = "CRM_COMPLETED_COSTING_V1";

export type CompletedCostingUpload = {
  quote: SavedQuote;
  source: "Full costing JSON" | "Embedded CRM costing Excel" | "Matched CRM costing Excel";
};

/**
 * Current CRM Excel costing exports embed the complete, immutable costing
 * snapshot. Older Excel files are resolved to their exact saved snapshot in
 * this session; we never guess missing narratives from pricing rows.
 */
export function parseCompletedCostingUpload(
  contents: ArrayBuffer,
  filename: string,
  availableQuotes: readonly SavedQuote[],
): CompletedCostingUpload {
  const lower = filename.toLocaleLowerCase();
  if (contents.byteLength === 0 || contents.byteLength > 30 * 1024 * 1024)
    throw new Error("Costing file is empty or exceeds the 30 MB upload limit.");

  if (lower.endsWith(".json")) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(new TextDecoder().decode(contents));
    } catch {
      throw new Error("This costing JSON is invalid. Download a fresh file using 'Download for Itinerary Builder'.");
    }
    const payload = parsed as { kind?: unknown; schemaVersion?: unknown; quote?: SavedQuote } | null;
    if (payload?.kind !== ITINERARY_COSTING_UPLOAD_KIND || payload.schemaVersion !== 1)
      throw new Error("This is not a CRM Completed Costing export. Use 'Download for Itinerary Builder' from the completed costing.");
    const quote = payload.quote;
    if (!quote || typeof quote !== "object" || !isCompletedItineraryCosting(quote) ||
        !quote.id || !quote.quote_number || !quote.draft_snapshot ||
        !Array.isArray(quote.itinerary) || !quote.inclusions || !quote.addons)
      throw new Error("This file does not contain a verified-format completed costing with day-by-day routing.");
    return { quote, source: "Full costing JSON" };
  }

  if (lower.endsWith(".xlsx") || lower.endsWith(".xls")) {
    let workbook: XLSX.WorkBook;
    try {
      workbook = XLSX.read(contents, { type: "array", cellDates: false, raw: false });
    } catch {
      throw new Error("Costing Excel could not be read. Please upload a valid CRM costing workbook.");
    }
    const embeddedSheetName = workbook.SheetNames.find((name) => name.trim().toLowerCase() === "itinerary builder data");
    if (embeddedSheetName) {
      const encoded = XLSX.utils.sheet_to_json<unknown[]>(workbook.Sheets[embeddedSheetName], {
        header: 1, defval: "", raw: false, blankrows: false,
      });
      if (encoded[0]?.[1] !== ITINERARY_COSTING_UPLOAD_KIND || Number(encoded[1]?.[1]) !== 1)
        throw new Error("CRM costing workbook has an unsupported embedded itinerary format.");
      const chunks = encoded.slice(4);
      if (!chunks.length || chunks.some((row, index) => Number(row[0]) !== index + 1 || typeof row[1] !== "string"))
        throw new Error("CRM costing workbook has incomplete embedded itinerary data.");
      let payload: { kind?: string; schemaVersion?: number; quote?: SavedQuote };
      try { payload = JSON.parse(chunks.map((row) => row[1]).join("")); }
      catch { throw new Error("CRM costing workbook contains unreadable itinerary data."); }
      if (payload.kind !== ITINERARY_COSTING_UPLOAD_KIND || payload.schemaVersion !== 1 ||
          !payload.quote || !isCompletedItineraryCosting(payload.quote) ||
          !payload.quote.id || !payload.quote.quote_number ||
          !payload.quote.draft_snapshot || !Array.isArray(payload.quote.itinerary) ||
          !payload.quote.inclusions || !payload.quote.addons)
        throw new Error("CRM costing workbook is missing its completed costing snapshot.");
      return { quote: payload.quote, source: "Embedded CRM costing Excel" };
    }

    const sheetName = workbook.SheetNames.find((name) => name.trim().toLowerCase() === "cost sheet");
    if (!sheetName)
      throw new Error("This is not a CRM Cost Sheet export. For itinerary workbooks use 'Import Excel / CSV', or download the completed costing for Itinerary Builder.");
    const rows = XLSX.utils.sheet_to_json<unknown[]>(workbook.Sheets[sheetName], {
      header: 1, defval: "", raw: false, blankrows: false,
    });
    const firstCells = rows.slice(0, 20).map((row) => String(row[0] ?? "").trim());
    const quoteNumber = firstCells.find((value) => /^quote no\s*:/i.test(value))?.replace(/^quote no\s*:\s*/i, "").trim();
    if (!quoteNumber) throw new Error("CRM Cost Sheet is missing its Quote No.; cannot safely identify the source costing.");
    const title = firstCells.find((value) => /^tour\s*:/i.test(value))?.replace(/^tour\s*:\s*/i, "").trim();
    const nightsRaw = firstCells.find((value) => /^duration\s*:/i.test(value))?.match(/(\d+)\s*nights?/i)?.[1];
    const candidates = availableQuotes.filter((quote) =>
      quote.quote_number.trim() === quoteNumber && isCompletedItineraryCosting(quote));
    if (candidates.length !== 1) {
      if (candidates.length > 1)
        throw new Error("More than one completed costing shares this Quote No. Upload its full 'Download for Itinerary Builder' file to select the exact version.");
      throw new Error("CRM costing Excel has only hotel/pricing rows. The matching completed costing is not available in this browser; download its full 'Download for Itinerary Builder' file instead.");
    }
    const quote = candidates[0];
    if ((title && quote.tour_title.trim().toLocaleLowerCase() !== title.toLocaleLowerCase()) ||
        (nightsRaw && quote.total_nights !== Number(nightsRaw)))
      throw new Error("The Excel title or duration does not match its saved costing. No itinerary information was imported.");
    return { quote, source: "Matched CRM costing Excel" };
  }

  throw new Error("Upload a CRM completed costing .xlsx/.xls or 'Download for Itinerary Builder' .json file.");
}
