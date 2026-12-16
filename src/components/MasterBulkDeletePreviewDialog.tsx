import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";

export type MasterBulkDeleteResult = { deletedCount: number; backupAuditId: number };

export function MasterBulkDeletePreviewDialog({
  open,
  onOpenChange,
  title,
  records,
  dependencyPreview,
  isDeleteAll = false,
  confirmationText = "",
  deleteEnabled = false,
  deleteDisabledReason = "Deletion is disabled until the Super Admin-only RPC and target environment are verified.",
  onConfirm,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  records: { id: string; label: string }[];
  dependencyPreview: string[];
  isDeleteAll?: boolean;
  confirmationText?: string;
  deleteEnabled?: boolean;
  deleteDisabledReason?: string;
  onConfirm?: () => Promise<MasterBulkDeleteResult>;
}) {
  const [typedConfirmation, setTypedConfirmation] = useState("");
  const [deleting, setDeleting] = useState(false);
  const [result, setResult] = useState<MasterBulkDeleteResult | null>(null);

  useEffect(() => {
    if (open) {
      setTypedConfirmation("");
      setResult(null);
    }
  }, [open, confirmationText]);

  async function confirmDelete() {
    if (!deleteEnabled || !onConfirm) return toast.error(deleteDisabledReason);
    if (isDeleteAll && typedConfirmation !== confirmationText) return toast.error("Typed confirmation does not match the selected module and destination.");
    setDeleting(true);
    try {
      const deleteResult = await onConfirm();
      setResult(deleteResult);
      toast.success(`${deleteResult.deletedCount} record(s) deleted. Backup audit #${deleteResult.backupAuditId} was recorded.`);
    } catch (error) {
      toast.error((error as Error).message);
    } finally {
      setDeleting(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={(nextOpen) => { if (!deleting) onOpenChange(nextOpen); }}>
      <DialogContent className="max-h-[85vh] max-w-2xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{result ? "Deletion complete" : isDeleteAll ? "Confirm Delete All in Scope" : "Confirm Delete Selected"}</DialogTitle>
          <DialogDescription>{title}: review the selected records and dependency preview before any delete.</DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          {result ? (
            <div className="rounded-md border border-green-600/30 bg-green-600/5 p-4" role="status">
              <p className="font-semibold">Database confirmed {result.deletedCount} deleted record(s).</p>
              <p className="mt-1 text-sm text-muted-foreground">Pre-delete backup is retained in audit record #{result.backupAuditId}.</p>
            </div>
          ) : <>
          <div className="rounded-md border bg-muted/30 px-3 py-2 text-sm font-medium">{records.length} record(s) in this confirmation scope</div>
          <section className="space-y-2">
            <h3 className="font-semibold">{isDeleteAll ? "Records in destination/module scope" : "Selected records"}</h3>
            <ul className="max-h-44 space-y-1 overflow-auto rounded-md border p-3 text-sm">
              {records.map((record) => <li key={record.id} className="break-words">{record.label}</li>)}
            </ul>
          </section>
          <section className="space-y-2">
            <h3 className="font-semibold">Dependency preview</h3>
            <ul className="space-y-1 rounded-md border p-3 text-sm">
              {dependencyPreview.map((line) => <li key={line}>• {line}</li>)}
            </ul>
          </section>
          <p role="alert" className="rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2 text-sm">
            The database rechecks Super Admin authorization and quotation, itinerary, routing, and Portal references atomically. It writes a full pre-delete backup to the audit table before removing records.
          </p>
          {isDeleteAll && (
            <div className="space-y-2">
              <label htmlFor="bulk-delete-confirmation" className="text-sm font-medium">Type <code>{confirmationText}</code> to confirm this scoped Delete All.</label>
              <Input id="bulk-delete-confirmation" value={typedConfirmation} onChange={(event) => setTypedConfirmation(event.target.value)} autoComplete="off" disabled={deleting} />
            </div>
          )}
          {!deleteEnabled && <p className="rounded-md border border-amber-500/40 bg-amber-500/5 px-3 py-2 text-sm">{deleteDisabledReason}</p>}
          </>}
        </div>
        <DialogFooter>
          {result ? <Button onClick={() => onOpenChange(false)}>Done</Button> : <>
            <Button variant="outline" onClick={() => onOpenChange(false)} disabled={deleting}>Cancel</Button>
            <Button
              variant="destructive"
              onClick={confirmDelete}
              disabled={!deleteEnabled || !onConfirm || deleting || records.length===0 || (isDeleteAll && typedConfirmation!==confirmationText)}
              title={!deleteEnabled ? deleteDisabledReason : undefined}
            >
              {deleting ? "Deleting…" : isDeleteAll ? "Delete All in Scope" : "Delete Selected"}
            </Button>
          </>}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
