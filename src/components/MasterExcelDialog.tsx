import { useRef, useState, useSyncExternalStore } from "react";
import { FileDown, Upload } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { db } from "@/lib/mock-store";
import { useAccessProfile } from "@/lib/crm/access";
import { isVerifiedBulkMutationTarget } from "@/lib/bulk-mutation-gate";
import { getMasterSyncState, subscribeMasterSync } from "@/lib/masters-remote";
import {
  importDestinationTours,
  previewMasterExcel,
  importCostingMasterExcelV19,
  previewCostingMasterExcelV19,
  type CostingImportResultV19,
  type DestinationImportProgress,
  type DestinationImportResult,
  type MasterExcelModule,
  type MasterExcelPreviewRow,
} from "@/lib/master-excel-transfer";
import { toast } from "sonner";

const normalizeCity = (city: string) => city.trim().replace(/\s+/g, " ").toLocaleLowerCase("en-IN");

export function MasterExcelDialog({ module, open, onOpenChange }: { module: MasterExcelModule; open: boolean; onOpenChange: (open: boolean) => void }) {
  const input = useRef<HTMLInputElement>(null);
  const running = useRef(false);
  const [filename, setFilename] = useState("");
  const [rows, setRows] = useState<MasterExcelPreviewRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [reviewedCities, setReviewedCities] = useState(false);
  const [progress, setProgress] = useState<DestinationImportProgress | null>(null);
  const [result, setResult] = useState<DestinationImportResult | null>(null);
  const [costingResult, setCostingResult] = useState<CostingImportResultV19 | null>(null);
  const access = useAccessProfile();
  const masterSync = useSyncExternalStore(subscribeMasterSync, getMasterSyncState, getMasterSyncState);
  const allowImport = access.canManageCostingMasters && isVerifiedBulkMutationTarget() && masterSync.status === "ready";
  const newRows = rows.filter((row) => row.action === "Create");
  const validRows = rows.filter((row) => row.action !== "Invalid");
  const skipped = rows.filter((row) => row.action === "Skip").length;
  const invalid = rows.filter((row) => row.action === "Invalid");
  const activeCities = new Set(db.get().destination_cities.map((city) => normalizeCity(city.name)));
  const missingCityNames = [...new Map(validRows.filter((row) => !activeCities.has(normalizeCity(row.values.city)))
    .map((row) => [normalizeCity(row.values.city), row.values.city] as const)).values()];
  const hasCityTypo = missingCityNames.some((name) => /banhavgarh/i.test(name));

  async function choose(file?: File) {
    if (!file || running.current) return;
    setLoading(true);
    setRows([]);
    setFilename(file.name);
    setReviewedCities(false);
    setProgress(null);
    setResult(null);
    setCostingResult(null);
    try {
      setRows(module === "destinations"
        ? await previewMasterExcel(file, module)
        : await previewCostingMasterExcelV19(file, module));
    } catch (error) {
      toast.error((error as Error).message);
      setRows([]);
    } finally {
      setLoading(false);
    }
  }

  async function confirmImport() {
    if (running.current || !allowImport || invalid.length || !validRows.length || (missingCityNames.length > 0 && !reviewedCities)) return;
    running.current = true;
    setBusy(true);
    if (module === "destinations") setProgress({ processed: 0, total: validRows.length, created: 0, skipped: 0, city: "", title: "" });
    try {
      if (module === "destinations") {
        const response = await importDestinationTours(rows, (next) => setProgress(next));
        setResult(response);
        toast.success(`${response.created} Tour(s) imported with server-generated codes; ${response.skipped} skipped.`);
      } else {
        const response = await importCostingMasterExcelV19(rows, module);
        setCostingResult(response);
        toast.success(`${response.created} created, ${response.updated} updated, ${response.skipped} blank rows skipped. Audit #${response.auditId}.`);
        if (response.refreshIssue) toast.error(`Server saved the import, but page refresh needs attention: ${response.refreshIssue}`);
      }
    } catch (error) {
      toast.error((error as Error).message, { duration: 12000 });
    } finally {
      running.current = false;
      setBusy(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!running.current) onOpenChange(next); }}>
      <DialogContent className="max-w-3xl">
        <DialogHeader><DialogTitle>Import Excel</DialogTitle></DialogHeader>
        <input ref={input} className="hidden" type="file" accept=".xlsx,.xls"
          onChange={(event) => { void choose(event.target.files?.[0]); event.currentTarget.value = ""; }} />
        <Button variant="outline" onClick={() => input.current?.click()} disabled={loading || busy}>
          <Upload className="mr-2 h-4 w-4" />{loading ? "Reading workbook…" : filename || "Choose Excel file"}
        </Button>
        {rows.length > 0 && (
          <div className="max-h-72 overflow-auto rounded border text-sm">
            <div className="p-2 text-xs text-muted-foreground">
              {rows.length} rows: {newRows.length} {module === "destinations" ? "create" : "create/update"}, {skipped} skip, {invalid.length} invalid.
              {module === "destinations" && " Tour Code is optional in Excel; the server allocates it automatically."}
            </div>
            {module === "destinations" && missingCityNames.length > 0 && (
              <div className="border-t bg-amber-50 p-3 text-amber-900">
                <strong>{missingCityNames.length} new/previously removed City name(s):</strong> {missingCityNames.join(", ")}
                <p className="mt-1 text-xs">These will be created or reactivated. Review spellings before import.</p>
                {hasCityTypo && <p className="mt-1 text-xs font-bold">Check “Banhavgarh National Park” spelling in Excel (possibly “Bandhavgarh”). This import never silently renames Cities.</p>}
                <label className="mt-2 flex items-start gap-2 text-sm">
                  <input type="checkbox" checked={reviewedCities} disabled={busy} onChange={(event) => setReviewedCities(event.target.checked)} />
                  I reviewed these City names and approve creating/reactivating them.
                </label>
              </div>
            )}
            {invalid.slice(0, 40).map((row) => (
              <div key={row.row} className="border-t p-2 text-red-700"><b>Row {row.row}: Invalid</b> — {row.message}</div>
            ))}
            {invalid.length === 0 && module === "destinations" && (
              <div className="border-t p-2 text-muted-foreground">
                Preview passed. Existing City + Tour Title records (including archived ones) will be skipped on import; issued Tour Codes never change.
              </div>
            )}
            {module !== "destinations" && rows.slice(0, 40).map((row) => (
              <div key={row.row} className="border-t p-2"><b>Row {row.row}: {row.action}</b> — {row.message}</div>
            ))}
          </div>
        )}
        {module === "destinations" && progress && (
          <div className="rounded border p-3 text-sm" aria-live="polite">
            Processed {progress.processed} / {progress.total} new Tour(s); created {progress.created}, skipped {progress.skipped}.
            {busy && progress.city && <div className="text-xs text-muted-foreground">{progress.city}: {progress.title}</div>}
          </div>
        )}
        {result && (
          <div className="rounded border p-3 text-sm text-green-700">
            Import complete: {result.created} Tour(s) created, {result.skipped} skipped. Use Export Excel to download their assigned Tour Codes.
          </div>
        )}
        {costingResult && (
          <div className="rounded border p-3 text-sm text-green-700" role="status">
            Import complete: {costingResult.created} created, {costingResult.updated} updated, {costingResult.skipped} blank rows skipped. Audit #{costingResult.auditId}.
            {costingResult.refreshIssue && " The server committed, but the page must be refreshed."}
          </div>
        )}
        {!allowImport && (
          <p className="text-xs text-muted-foreground">Import requires an active linked Super Admin, a verified CRM API target and healthy master synchronization.</p>
        )}
        <DialogFooter>
          <Button variant="outline" disabled={busy} onClick={() => onOpenChange(false)}>{result || costingResult ? "Close" : "Cancel"}</Button>
          {module === "destinations" ? (
            <Button onClick={() => void confirmImport()} disabled={!allowImport || busy || loading || !!result || !!costingResult || invalid.length > 0 || validRows.length === 0 || (missingCityNames.length > 0 && !reviewedCities)}>
              <FileDown className="mr-2 h-4 w-4" />{busy ? "Importing…" : `Confirm Import (${validRows.length} rows)`}
            </Button>
          ) : (
            <Button onClick={() => void confirmImport()} disabled={!allowImport || busy || loading || !!costingResult || invalid.length > 0 || validRows.length === 0}>
              <FileDown className="mr-2 h-4 w-4" />{busy ? "Importing…" : `Import / Update Pricing (${validRows.length} rows)`}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
