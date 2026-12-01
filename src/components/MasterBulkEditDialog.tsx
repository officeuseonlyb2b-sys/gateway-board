import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Textarea } from "@/components/ui/textarea";

export type MasterBulkEditRow = {
  id: string;
  label: string;
  values: Record<string, unknown>;
};

export type MasterBulkEditField = {
  key: string;
  label: string;
  type: "text" | "textarea" | "number" | "boolean" | "select";
  initialValue?: string | number | boolean;
  context?: boolean;
  options?: { label: string; value: string }[];
  getCurrentValue?: (row: MasterBulkEditRow, values: Record<string, string | number | boolean>) => unknown;
};

export type MasterBulkEditResult = {
  updatedCount: number;
  updatedRows?: unknown[];
};

function display(value: unknown): string {
  if (typeof value === "boolean") return value ? "Active" : "Inactive";
  if (value == null || value === "") return "—";
  return String(value);
}

export function MasterBulkEditDialog({
  open,
  onOpenChange,
  title,
  description,
  rows,
  fields,
  saveEnabled,
  saveDisabledReason,
  getSaveBlockReason,
  onApply,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description: string;
  rows: MasterBulkEditRow[];
  fields: MasterBulkEditField[];
  saveEnabled: boolean;
  saveDisabledReason: string;
  getSaveBlockReason?: (selectedFields: string[], values: Record<string, string | number | boolean>) => string | undefined;
  onApply: (ids: string[], patch: Record<string, unknown>) => Promise<MasterBulkEditResult>;
}) {
  const rowKey = useMemo(() => rows.map((row) => row.id).join("\u0001"), [rows]);
  const [values, setValues] = useState<Record<string, string | number | boolean>>({});
  const [selectedFields, setSelectedFields] = useState<Set<string>>(new Set());
  const [saving, setSaving] = useState(false);
  const [result, setResult] = useState<MasterBulkEditResult | null>(null);

  useEffect(() => {
    if (!open) return;
    setValues(Object.fromEntries(fields.map((field) => [field.key, field.initialValue ?? (field.type === "boolean" ? true : "")] )));
    setSelectedFields(new Set());
    setResult(null);
  }, [open, rowKey, fields]);

  const selected = [...selectedFields];
  const blockedReason = getSaveBlockReason?.(selected, values);
  const canApply = selected.length > 0 && rows.length > 0 && saveEnabled && !blockedReason && !saving;

  function updateValue(key: string, value: string | number | boolean) {
    setValues((current) => ({ ...current, [key]: value }));
  }

  async function apply() {
    if (!selected.length) return toast.error("Choose at least one field to change.");
    if (!saveEnabled) return toast.error(saveDisabledReason);
    if (blockedReason) return toast.error(blockedReason);

    const patch: Record<string, unknown> = {};
    for (const field of fields) {
      if (!field.context && !selectedFields.has(field.key)) continue;
      const value = values[field.key];
      if (field.type === "number") {
        const number = Number(value);
        if (value === "" || !Number.isFinite(number) || number < 0) {
          return toast.error(`${field.label} must be a non-negative number.`);
        }
        patch[field.key] = number;
      } else if (field.type === "boolean") {
        patch[field.key] = value === true || value === "true";
      } else {
        patch[field.key] = value;
      }
    }

    setSaving(true);
    try {
      setResult(await onApply(rows.map((row) => row.id), patch));
    } catch (error) {
      toast.error((error as Error).message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={(nextOpen) => {
      if (!saving) onOpenChange(nextOpen);
    }}>
      <DialogContent className="max-h-[90vh] max-w-4xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          <div className="rounded-md border bg-muted/30 px-3 py-2 text-sm font-medium">
            {rows.length} selected record(s)
          </div>

          {result ? (
            <div className="rounded-md border border-green-600/30 bg-green-600/5 p-4" role="status">
              <p className="font-semibold">Database confirmed {result.updatedCount} updated record(s).</p>
              <p className="mt-1 text-sm text-muted-foreground">The shared master cache was refreshed from the RPC response.</p>
            </div>
          ) : (
            <>
              <div className="space-y-3 rounded-md border p-4">
                {fields.map((field) => {
                  const id = `bulk-edit-${field.key}`;
                  const value = values[field.key] ?? "";
                  return (
                    <div key={field.key} className="space-y-2">
                      <div className="flex items-center gap-2">
                        {!field.context && (
                          <Checkbox
                            id={`${id}-apply`}
                            checked={selectedFields.has(field.key)}
                            onCheckedChange={(checked) => setSelectedFields((current) => {
                              const next = new Set(current);
                              if (checked === true) next.add(field.key);
                              else next.delete(field.key);
                              return next;
                            })}
                          />
                        )}
                        <Label htmlFor={field.context ? id : `${id}-apply`} className={field.context ? "font-medium" : ""}>
                          {field.label}{field.context ? " (for rate edits)" : ""}
                        </Label>
                      </div>
                      {field.type === "textarea" ? (
                        <Textarea id={id} value={String(value)} onChange={(event) => updateValue(field.key, event.target.value)} rows={2} disabled={saving} />
                      ) : field.type === "boolean" || field.type === "select" ? (
                        <select
                          id={id}
                          className="h-9 w-full rounded-md border bg-background px-3 text-sm"
                          value={String(value)}
                          onChange={(event) => updateValue(field.key, field.type === "boolean" ? event.target.value === "true" : event.target.value)}
                          disabled={saving}
                        >
                          {field.type === "boolean" ? <>
                            <option value="true">Active</option>
                            <option value="false">Inactive</option>
                          </> : field.options?.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
                        </select>
                      ) : (
                        <Input
                          id={id}
                          type={field.type === "number" ? "number" : "text"}
                          min={field.type === "number" ? 0 : undefined}
                          step={field.type === "number" ? "any" : undefined}
                          value={String(value)}
                          onChange={(event) => updateValue(field.key, field.type === "number" ? event.target.value : event.target.value)}
                          disabled={saving}
                        />
                      )}
                    </div>
                  );
                })}
              </div>

              <section className="space-y-2">
                <h3 className="font-semibold">Before / after preview</h3>
                {selected.length ? (
                  <div className="max-h-72 overflow-auto rounded-md border">
                    <Table>
                      <TableHeader><TableRow><TableHead>Record</TableHead>{fields.filter((field) => selectedFields.has(field.key)).map((field) => <TableHead key={field.key}>{field.label}: before → after</TableHead>)}</TableRow></TableHeader>
                      <TableBody>
                        {rows.map((row) => (
                          <TableRow key={row.id}>
                            <TableCell className="min-w-40 font-medium">{row.label}</TableCell>
                            {fields.filter((field) => selectedFields.has(field.key)).map((field) => (
                              <TableCell key={field.key} className="min-w-48">
                                <span className="text-muted-foreground">{display(field.getCurrentValue ? field.getCurrentValue(row, values) : row.values[field.key])}</span>
                                <span aria-hidden="true"> → </span>
                                <span className="font-medium">{display(values[field.key])}</span>
                              </TableCell>
                            ))}
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </div>
                ) : <p className="text-sm text-muted-foreground">Select one or more fields to preview changes.</p>}
              </section>

              {!saveEnabled && (
                <p className="rounded-md border border-amber-500/40 bg-amber-500/5 px-3 py-2 text-sm">
                  Preview only: {saveDisabledReason}
                </p>
              )}
              {blockedReason && <p role="alert" className="rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2 text-sm text-destructive">{blockedReason}</p>}
            </>
          )}
        </div>

        <DialogFooter>
          {result ? <Button onClick={() => onOpenChange(false)}>Done</Button> : <>
            <Button variant="outline" onClick={() => onOpenChange(false)} disabled={saving}>Cancel</Button>
            <Button onClick={apply} disabled={!canApply} title={blockedReason || (!saveEnabled ? saveDisabledReason : undefined)}>
              {saving ? "Saving…" : saveEnabled ? "Confirm & Apply" : "Apply (writes disabled)"}
            </Button>
          </>}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
