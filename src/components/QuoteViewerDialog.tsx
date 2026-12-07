import { useEffect } from "react";
import { Printer, FileDown, FileSpreadsheet, FileJson, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { QuoteDocument } from "./QuoteDocument";
import { FinalCostingWorkspace } from "./quotation/FinalCostingWorkspace";
import { exportQuoteExcel, exportCompletedCostingForItinerary } from "@/lib/quotes-export";
import { isCompletedItineraryCosting } from "@/lib/itinerary-from-costing";
import { toast } from "sonner";
import type { SavedQuote } from "@/lib/quotes-store";

// Full-screen quote preview with Print / PDF / Excel / Close actions.
export function QuoteViewerDialog({
  quote, open, onClose,
}: { quote: SavedQuote | null; open: boolean; onClose: () => void }) {
  useEffect(() => {
    if (!open) return;
    document.body.classList.add("quote-viewer-open");
    document.body.style.overflow = "hidden";
    return () => {
      document.body.classList.remove("quote-viewer-open");
      document.body.style.overflow = "";
    };
  }, [open]);

  if (!open || !quote) return null;

  return (
    <div className="quote-viewer-overlay fixed inset-0 z-[9999] bg-black/60 flex flex-col items-center overflow-auto">
      {/* Action bar (hidden in print) */}
      <div className="quote-viewer-actions w-full bg-white border-b border-border shadow-sm sticky top-0 z-10">
        <div className="max-w-[1100px] mx-auto flex flex-wrap items-center justify-between gap-2 px-4 py-3">
          <div className="text-sm font-semibold">
            Quote Preview · <span className="text-primary">{quote.quote_number}</span>
          </div>
          <div className="flex gap-2">
            <Button size="sm" variant="outline" onClick={() => window.print()}>
              <Printer className="h-3.5 w-3.5 mr-1.5" /> Print
            </Button>
            <Button size="sm" variant="outline" onClick={() => window.print()}
              title="Uses browser Print → Save as PDF">
              <FileDown className="h-3.5 w-3.5 mr-1.5" /> Download PDF
            </Button>
            <Button size="sm" variant="outline" onClick={() => exportQuoteExcel(quote)}>
              <FileSpreadsheet className="h-3.5 w-3.5 mr-1.5" /> Download Excel
            </Button>
            {isCompletedItineraryCosting(quote) && <Button size="sm" variant="outline" onClick={() => {
              try { exportCompletedCostingForItinerary(quote); }
              catch (error) { toast.error(error instanceof Error ? error.message : "Could not export completed costing."); }
            }} title="Internal full-fidelity costing file for direct upload in Itinerary Builder; contains commercial details. Do not send to customers.">
              <FileJson className="h-3.5 w-3.5 mr-1.5" /> For Itinerary Builder
            </Button>}
            <Button size="sm" variant="ghost" onClick={onClose}>
              <X className="h-3.5 w-3.5 mr-1.5" /> Close
            </Button>
          </div>
        </div>
      </div>

      {/* Document */}
      <div className="my-6 shadow-2xl">
        {quote.draft_snapshot && ["In Progress", "Saved"].includes(quote.status) ? (
          <div className="quote-print-target bg-white">
            <div className="border-b-2 border-amber-400 bg-amber-50 px-6 py-3 text-center text-sm font-bold uppercase text-amber-900">
              Costing V{quote.version} · {quote.status === "In Progress" ? "Incomplete / In Progress" : "Saved Costing Snapshot"}
            </div>
            <FinalCostingWorkspace draft={quote.draft_snapshot} set={() => undefined} readOnly />
          </div>
        ) : (
          <QuoteDocument quote={quote} />
        )}
      </div>
    </div>
  );
}
