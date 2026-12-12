import { useRef, useState } from "react";
import { FileDown, Printer, Save, Send, ShieldCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import type { QuoteDraft } from "@/lib/wizard/types";
import { ConsolidatedNotesPreview } from "./ConsolidatedNotesPreview";
import { FinalCostingWorkspace } from "./FinalCostingWorkspace";

interface Props {
  draft: QuoteDraft;
  isFinalizing: boolean;
  canFinalize: boolean;
  finalizeBlockers: string[];
  costingWarnings: string[];
  version: number;
  onSaveDraft: () => void | Promise<void>;
  onExportDraft: () => void;
  onFinalize: () => void | Promise<void>;
  onRequestReview: () => void;
}

function printPreview(target: HTMLDivElement | null) {
  if (!target) return;

  document.body.classList.add("quote-viewer-open");
  target.classList.add("quote-print-target-active");
  const ancestors: HTMLElement[] = [];
  const hiddenSiblings: HTMLElement[] = [];
  let branch: HTMLElement = target;
  while (branch.parentElement && branch.parentElement !== document.body) {
    const parent = branch.parentElement;
    for (const sibling of Array.from(parent.children)) {
      if (sibling !== branch && sibling instanceof HTMLElement) {
        sibling.classList.add("quote-print-hidden-sibling");
        hiddenSiblings.push(sibling);
      }
    }
    parent.classList.add("quote-print-ancestor");
    ancestors.push(parent);
    branch = parent;
  }
  for (const sibling of Array.from(document.body.children)) {
    if (sibling !== branch && sibling instanceof HTMLElement) {
      sibling.classList.add("quote-print-hidden-sibling");
      hiddenSiblings.push(sibling);
    }
  }

  let cleaned = false;
  const cleanup = () => {
    if (cleaned) return;
    cleaned = true;
    document.body.classList.remove("quote-viewer-open");
    target.classList.remove("quote-print-target-active");
    ancestors.forEach((ancestor) => ancestor.classList.remove("quote-print-ancestor"));
    hiddenSiblings.forEach((sibling) => sibling.classList.remove("quote-print-hidden-sibling"));
    window.removeEventListener("afterprint", cleanup);
    window.removeEventListener("pagehide", cleanup);
  };
  window.addEventListener("afterprint", cleanup, { once: true });
  window.addEventListener("pagehide", cleanup, { once: true });
  try {
    target.getBoundingClientRect();
    window.print();
  } catch (error) {
    cleanup();
    throw error;
  }
}

/** Step 10 renders the Step 9 sheet from the same draft snapshot. */
export function CustomerQuotationPreview({
  draft,
  isFinalizing,
  canFinalize,
  finalizeBlockers,
  costingWarnings,
  version,
  onSaveDraft,
  onExportDraft,
  onFinalize,
  onRequestReview,
}: Props) {
  const printTargetRef = useRef<HTMLDivElement>(null);
  const [confirmFinal, setConfirmFinal] = useState(false);

  return (
    <div className="space-y-5">
      <div className="no-print flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="text-lg font-semibold">Preview &amp; Save</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Read-only Final Quotation Review using the exact selections from Step 9.
          </p>
          {draft.query_type === "Brochure" && (
            <p className="mt-1 text-sm text-muted-foreground">
              Save Brochure Draft keeps editable work locally and never needs a CRM Query. Final
              pricing snapshots are separate and require a canonical Programme plus fully priced
              rows.
            </p>
          )}
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" onClick={() => printPreview(printTargetRef.current)}>
            <Printer className="mr-2 h-4 w-4" /> Print
          </Button>
          <Button
            variant="outline"
            onClick={() => printPreview(printTargetRef.current)}
            title="Choose Save as PDF in the print dialog"
          >
            <FileDown className="mr-2 h-4 w-4" /> Export PDF
          </Button>
          <Button variant="outline" onClick={onRequestReview}>
            <Send className="mr-2 h-4 w-4" /> Request Review
          </Button>
          {draft.query_type === "Brochure" && (
            <Button
              disabled={!canFinalize || isFinalizing}
              onClick={() => setConfirmFinal(true)}
              title={finalizeBlockers.join(" ") || "Confirm and save the final Brochure costing."}
            >
              <ShieldCheck className="mr-2 h-4 w-4" />
              {isFinalizing ? "Finalizing…" : "Final"}
            </Button>
          )}
          <Button variant="outline" onClick={onSaveDraft}>
            <Save className="mr-2 h-4 w-4" />
            {draft.query_type === "Brochure" ? "Save Brochure Draft" : "Save Draft"}
          </Button>
          {draft.query_type === "Brochure" && (
            <Button variant="outline" onClick={onExportDraft}>
              <FileDown className="mr-2 h-4 w-4" /> Download Draft Backup
            </Button>
          )}
          {draft.query_type !== "Brochure" && (
            <Button
              disabled={!canFinalize || isFinalizing}
              onClick={onFinalize}
              title={
                isFinalizing
                  ? "The official costing version is being saved."
                  : finalizeBlockers.join(" ") || "Save this immutable official costing version."
              }
            >
              <ShieldCheck className="mr-2 h-4 w-4" />
              {isFinalizing ? "Saving…" : `Save Costing · V${version}`}
            </Button>
          )}
        </div>
      </div>

      {draft.query_type === "Brochure" && (
        <AlertDialog open={confirmFinal} onOpenChange={setConfirmFinal}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>Finalize this brochure?</AlertDialogTitle>
              <AlertDialogDescription>
                Do you want to finalize this brochure? Confirming saves the completed costing
                as its official immutable final pricing snapshot. It does not publish the
                brochure to the Portal or bypass independent pricing approval.
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel disabled={isFinalizing}>Cancel</AlertDialogCancel>
              <AlertDialogAction
                disabled={!canFinalize || isFinalizing}
                onClick={() => { void onFinalize(); }}
              >
                Yes, Finalize
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      )}

      {!isFinalizing && finalizeBlockers.length > 0 && (
        <div className="no-print rounded-lg border border-red-200 bg-red-50/70 p-4 text-sm text-red-800">
          <div className="font-semibold">
            {draft.query_type === "Brochure"
              ? "Final pricing snapshot cannot be saved:"
              : `Costing V${version} cannot be saved:`}
          </div>
          <ul className="mt-2 list-disc space-y-1 pl-5">
            {finalizeBlockers.map((reason) => (
              <li key={reason}>{reason}</li>
            ))}
          </ul>
        </div>
      )}

      {!isFinalizing && costingWarnings.length > 0 && (
        <div className="no-print rounded-lg border border-amber-200 bg-amber-50/70 p-4 text-sm text-amber-900">
          <div className="font-semibold">
            Costing V{version} will be saved as In Progress with these warnings:
          </div>
          <ul className="mt-2 list-disc space-y-1 pl-5">
            {costingWarnings.map((warning) => (
              <li key={warning}>{warning}</li>
            ))}
          </ul>
        </div>
      )}

      <div ref={printTargetRef} className="quote-print-target bg-white">
        <FinalCostingWorkspace draft={draft} set={() => undefined} readOnly />
        <ConsolidatedNotesPreview draft={draft} />
      </div>
    </div>
  );
}
