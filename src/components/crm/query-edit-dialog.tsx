import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { refreshCrmQuery, saveCrmQueryNow } from "@/lib/crm/crm-remote";
import { updateCrmQuery } from "@/lib/crm/store";
import type { CrmQuery } from "@/lib/crm/types";

type EditableQuery = Pick<
  CrmQuery,
  | "customer"
  | "contact_person"
  | "mobile"
  | "email"
  | "market"
  | "lead_source"
  | "enquiry_type"
  | "travel_type"
  | "destination"
  | "travel_start"
  | "travel_end"
  | "pax"
  | "adults"
  | "children"
  | "ss"
  | "child_ages"
  | "requirement"
  | "special_requirements"
  | "tour_start_city"
  | "tour_end_city"
  | "routing"
>;

const fields: Array<{ key: keyof EditableQuery; label: string; type?: string }> = [
  { key: "customer", label: "Customer / partner" },
  { key: "contact_person", label: "Contact person" },
  { key: "mobile", label: "Mobile" },
  { key: "email", label: "Email", type: "email" },
  { key: "market", label: "Market" },
  { key: "lead_source", label: "Lead source" },
  { key: "enquiry_type", label: "Query type" },
  { key: "travel_type", label: "Travel type" },
  { key: "destination", label: "Destination" },
  { key: "travel_start", label: "Travel start", type: "date" },
  { key: "travel_end", label: "Travel end", type: "date" },
  { key: "tour_start_city", label: "Tour starting city" },
  { key: "tour_end_city", label: "Tour ending city" },
  { key: "routing", label: "Routing / destinations" },
];

function editable(query: CrmQuery): EditableQuery {
  return {
    customer: query.customer || "",
    contact_person: query.contact_person || "",
    mobile: query.mobile || "",
    email: query.email || "",
    market: query.market || "",
    lead_source: query.lead_source || "",
    enquiry_type: query.enquiry_type || "",
    travel_type: query.travel_type || "",
    destination: query.destination || "",
    travel_start: query.travel_start || "",
    travel_end: query.travel_end || "",
    pax: query.pax || 0,
    adults: query.adults || 0,
    children: query.children || 0,
    ss: query.ss || 0,
    child_ages: query.child_ages || [],
    requirement: query.requirement || "",
    special_requirements: query.special_requirements || "",
    tour_start_city: query.tour_start_city || "",
    tour_end_city: query.tour_end_city || "",
    routing: query.routing || "",
  };
}

export function QueryEditDialog({
  query,
  open,
  onOpenChange,
  actor,
}: {
  query: CrmQuery;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  actor: string;
}) {
  const [form, setForm] = useState<EditableQuery>(() => editable(query));
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (open) setForm(editable(query));
  }, [open, query]);

  const setText = (key: keyof EditableQuery, value: string) =>
    setForm((current) => ({ ...current, [key]: value }) as EditableQuery);
  const setNumber = (key: "pax" | "adults" | "children" | "ss", value: string) =>
    setForm((current) => ({ ...current, [key]: Math.max(0, Number(value) || 0) }));

  const save = async () => {
    if (!form.customer.trim() || !form.contact_person.trim()) {
      toast.error("Customer and contact person are required.");
      return;
    }
    if (form.travel_start && form.travel_end && form.travel_end < form.travel_start) {
      toast.error("Travel end date cannot be before travel start date.");
      return;
    }
    setSaving(true);
    const updated = updateCrmQuery(query.id, form, actor);
    if (!updated) {
      setSaving(false);
      toast.error("This Query is no longer available.");
      return;
    }
    const result = await saveCrmQueryNow(query.id);
    if (!result.ok) {
      await refreshCrmQuery(query.id).catch(() => undefined);
      setSaving(false);
      toast.error("The Query could not be saved. Your changes were restored from the server.");
      return;
    }
    setSaving(false);
    onOpenChange(false);
    toast.success("Query updated.");
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] max-w-4xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Edit Query {query.query_id}</DialogTitle>
        </DialogHeader>
        <div className="grid gap-4 py-2 sm:grid-cols-2">
          {fields.map(({ key, label, type }) => (
            <div className="space-y-1.5" key={key}>
              <Label htmlFor={`query-edit-${key}`}>{label}</Label>
              <Input
                id={`query-edit-${key}`}
                type={type}
                value={String(form[key] ?? "")}
                onChange={(event) => setText(key, event.target.value)}
              />
            </div>
          ))}
          {(["pax", "adults", "children", "ss"] as const).map((key) => (
            <div className="space-y-1.5" key={key}>
              <Label htmlFor={`query-edit-${key}`}>
                {key === "ss" ? "Senior citizens" : key[0].toUpperCase() + key.slice(1)}
              </Label>
              <Input
                id={`query-edit-${key}`}
                type="number"
                min="0"
                value={form[key]}
                onChange={(event) => setNumber(key, event.target.value)}
              />
            </div>
          ))}
          <div className="space-y-1.5 sm:col-span-2">
            <Label htmlFor="query-edit-child-ages">Child ages</Label>
            <Input
              id="query-edit-child-ages"
              inputMode="numeric"
              placeholder="For example: 4, 8"
              value={form.child_ages?.join(", ") ?? ""}
              onChange={(event) => {
                const child_ages = event.target.value
                  .split(",")
                  .map((age) => Number(age.trim()))
                  .filter((age) => Number.isFinite(age) && age >= 0);
                setForm((current) => ({ ...current, child_ages }));
              }}
            />
          </div>
          <div className="space-y-1.5 sm:col-span-2">
            <Label htmlFor="query-edit-requirement">Requirements</Label>
            <Textarea
              id="query-edit-requirement"
              value={form.requirement}
              onChange={(event) => setText("requirement", event.target.value)}
              rows={3}
            />
          </div>
          <div className="space-y-1.5 sm:col-span-2">
            <Label htmlFor="query-edit-special">Special requirements</Label>
            <Textarea
              id="query-edit-special"
              value={form.special_requirements}
              onChange={(event) => setText("special_requirements", event.target.value)}
              rows={3}
            />
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={saving}>
            Cancel
          </Button>
          <Button onClick={() => void save()} disabled={saving}>
            {saving ? "Saving…" : "Save changes"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
