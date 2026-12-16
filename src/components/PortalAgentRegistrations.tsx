/** CRM B2B Agent Master: live Portal registrations (Supabase/RLS, no localStorage writes).
 * New Portal agents are reviewable here; legacy CRM 121 agent records remain untouched.
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { supabase } from "@/integrations/supabase/client";
import { useAccessProfile } from "@/lib/crm/access";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import {
  Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import { CheckCircle2, Clock3, Eye, RefreshCw, ShieldCheck, XCircle } from "lucide-react";

type PortalRegistration = {
  id: string;
  auth_user_id: string;
  email: string;
  agency_name: string;
  address: string;
  country: string;
  city: string;
  zip_code: string;
  office_number: string;
  website: string;
  gst_status: string;
  first_name: string;
  last_name: string;
  designation: string;
  phone: string;
  email_verified: boolean;
  approval_status: "Pending" | "Approved" | "Rejected";
  created_at: string;
  reviewed_at: string | null;
};

const client = supabase as unknown as SupabaseClient;
const selectedColumns = [
  "id", "auth_user_id", "email", "agency_name", "address", "country", "city",
  "zip_code", "office_number", "website", "gst_status", "first_name", "last_name",
  "designation", "phone", "email_verified", "approval_status", "created_at", "reviewed_at",
].join(",");

function Info({ label, value }: { label: string; value?: string | boolean | null }) {
  const shown = typeof value === "boolean" ? (value ? "Yes" : "No") : value || "—";
  return (
    <div className="min-w-0">
      <div className="text-[11px] uppercase tracking-wide text-muted-foreground">{label}</div>
      <div className="break-words text-sm font-medium">{shown}</div>
    </div>
  );
}

export function PortalAgentRegistrations() {
  const { role } = useAccessProfile();
  const canApprove = role === "Super Admin";
  const [rows, setRows] = useState<PortalRegistration[]>([]);
  const [busy, setBusy] = useState(false);
  const [reviewing, setReviewing] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [feedback, setFeedback] = useState("");
  const [search, setSearch] = useState("");
  const [selected, setSelected] = useState<PortalRegistration | null>(null);

  const load = useCallback(async (quiet = false) => {
    if (!quiet) setBusy(true);
    try {
      const { data: { session }, error: sessionError } = await client.auth.getSession();
      if (sessionError || !session?.access_token) throw new Error("CRM employee login is required.");
      const { data, error: readError } = await client
        .from("portal_agent_registrations")
        .select(selectedColumns)
        .order("created_at", { ascending: false })
        .limit(500);
      if (readError) throw new Error(`Cannot read Portal registrations: ${readError.message}`);
      setRows((data ?? []) as unknown as PortalRegistration[]);
      setError("");
    } catch (cause) {
      // Do not clear existing visible data on a temporary network failure.
      setError(cause instanceof Error ? cause.message : "Portal registrations unavailable.");
    } finally {
      if (!quiet) setBusy(false);
    }
  }, []);

  useEffect(() => {
    void load();
    const interval = window.setInterval(() => void load(true), 30_000);
    return () => window.clearInterval(interval);
  }, [load]);

  const visible = useMemo(() => {
    const term = search.trim().toLowerCase();
    if (!term) return rows;
    return rows.filter((r) => [
      r.agency_name, r.first_name, r.last_name, r.email, r.phone,
      r.office_number, r.city, r.country, r.gst_status,
    ].some((value) => String(value || "").toLowerCase().includes(term)));
  }, [rows, search]);
  const pending = rows.filter((r) => r.approval_status === "Pending").length;

  const review = async (r: PortalRegistration, action: "Approve" | "Reject") => {
    if (!canApprove) return;
    const name = r.agency_name || r.email;
    if (!window.confirm(`${action} Portal access for ${name}? Check the existing CRM Master for duplicate agency/email/phone before proceeding. This changes confidential B2B pricing permission.`)) return;
    setReviewing(r.id);
    setError("");
    setFeedback("");
    try {
      const { data, error: rpcError } = await client.rpc("emp_review_portal_agent_registration", {
        p_registration_id: r.id, p_action: action,
      });
      if (rpcError) throw new Error(rpcError.message);
      setFeedback(`${name}: ${String(data ?? (action === "Approve" ? "Approved" : "Rejected"))}.`);
      setSelected(null);
      await load(true);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Approval update failed.");
    } finally { setReviewing(null); }
  };

  return (
    <Card className="space-y-4 border-emerald-200/70 bg-emerald-50/25 p-4 sm:p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-lg font-semibold text-slate-900">Portal Agent Registrations</h2>
            <Badge variant="secondary">{rows.length} received</Badge>
            {pending > 0 && <Badge variant="secondary">{pending} pending approval</Badge>}
          </div>
          <p className="mt-1 text-xs text-muted-foreground">
            Auto-synced from Portal signup. Existing CRM Agent Master records and queries remain unchanged.
            Only verified, administrator-approved agents receive private price access.
          </p>
        </div>
        <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => void load()}>
          <RefreshCw className="mr-1.5 h-4 w-4" /> Refresh
        </Button>
      </div>
      {error && <div role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-700">{error}</div>}
      {feedback && <div role="status" className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-800">{feedback}</div>}
      <Input aria-label="Search Portal agent registrations" placeholder="Search registered agencies, contacts, email or city" value={search} onChange={(e) => setSearch(e.target.value)} />
      <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
        <table className="min-w-[850px] w-full border-collapse text-left text-sm">
          <thead className="bg-slate-50 text-[11px] uppercase text-slate-600">
            <tr>
              <th className="p-3">Agency / contact</th><th className="p-3">Email / phone</th>
              <th className="p-3">City</th><th className="p-3">Registered</th>
              <th className="p-3">Verification</th><th className="p-3">Portal approval</th>
              <th className="p-3 text-right">Details / actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {visible.length === 0 && (
              <tr><td colSpan={7} className="p-5 text-center text-muted-foreground">
                {busy ? "Loading..." : "No Portal registrations found."}
              </td></tr>
            )}
            {visible.map((r) => (
              <tr key={r.id}>
                <td className="p-3"><strong>{r.agency_name || "Unnamed agency"}</strong>
                  <div className="text-xs text-muted-foreground">{[r.first_name, r.last_name].filter(Boolean).join(" ") || "—"}</div>
                </td>
                <td className="p-3"><span className="block break-all">{r.email}</span>
                  <span className="text-xs text-muted-foreground">{r.phone || "—"}</span></td>
                <td className="p-3">{r.city || "—"}</td>
                <td className="p-3 text-xs">{r.created_at ? new Date(r.created_at).toLocaleDateString("en-IN") : "—"}</td>
                <td className="p-3">{r.email_verified ? <span className="inline-flex items-center gap-1 text-emerald-700"><CheckCircle2 size={14} /> Verified</span> : <span className="inline-flex items-center gap-1 text-amber-700"><Clock3 size={14} /> Pending</span>}</td>
                <td className="p-3">{r.approval_status === "Approved" ? <span className="inline-flex items-center gap-1 text-emerald-700"><ShieldCheck size={14} /> Approved</span> : r.approval_status === "Rejected" ? <span className="inline-flex items-center gap-1 text-red-700"><XCircle size={14} /> Rejected</span> : <span className="text-amber-700">Pending Approval</span>}</td>
                <td className="p-3 text-right"><div className="inline-flex items-center gap-2">
                  <Button type="button" size="sm" variant="outline" onClick={() => setSelected(r)}><Eye className="mr-1 h-4 w-4" /> View</Button>
                  {canApprove && r.approval_status !== "Approved" && <Button type="button" size="sm" disabled={!r.email_verified || reviewing === r.id} onClick={() => void review(r, "Approve")}>Approve</Button>}
                  {canApprove && r.approval_status !== "Rejected" && <Button type="button" size="sm" variant="outline" disabled={reviewing === r.id} onClick={() => void review(r, "Reject")}>Reject</Button>}
                </div></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <Dialog open={Boolean(selected)} onOpenChange={(open) => { if (!open) setSelected(null); }}>
        <DialogContent className="max-h-[85vh] max-w-2xl overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{selected?.agency_name || "Portal Agent Registration"}</DialogTitle>
            <DialogDescription>Complete self-submitted registration details. Passwords are never stored in CRM.</DialogDescription>
          </DialogHeader>
          {selected && <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Info label="Agency name" value={selected.agency_name} />
            <Info label="First name" value={selected.first_name} />
            <Info label="Last name" value={selected.last_name} />
            <Info label="Designation" value={selected.designation} />
            <Info label="Email" value={selected.email} />
            <Info label="Mobile" value={selected.phone} />
            <Info label="Office telephone" value={selected.office_number} />
            <Info label="Website" value={selected.website} />
            <Info label="Address" value={selected.address} />
            <Info label="City" value={selected.city} />
            <Info label="Country" value={selected.country} />
            <Info label="ZIP / PIN" value={selected.zip_code} />
            <Info label="GST status" value={selected.gst_status.replace(/_/g, " ")} />
            <Info label="Email verified" value={selected.email_verified} />
            <Info label="Review status" value={selected.approval_status} />
            <Info label="Registered on" value={selected.created_at ? new Date(selected.created_at).toLocaleString("en-IN") : ""} />
            <Info label="Review date" value={selected.reviewed_at ? new Date(selected.reviewed_at).toLocaleString("en-IN") : ""} />
          </div>}
        </DialogContent>
      </Dialog>
    </Card>
  );
}
