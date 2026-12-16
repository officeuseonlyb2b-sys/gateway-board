/** V89 Agent Master - genuine CRM legacy directory, not demo data.
 * New-login and credential actions intentionally fail closed until the
 * separate verified Auth Admin provisioning gateway is deployed.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { supabase } from "@/integrations/supabase/client";
import { useAccessProfile } from "@/lib/crm/access";
import { Ban, CheckCircle2, Eye, KeyRound, Layers3, LockKeyhole, RefreshCw, Search, ShieldAlert } from "lucide-react";

type LegacyRow = {
  legacy_id: string; agency: string; first_name: string; last_name: string;
  email: string; phone: string; designation: string; address: string;
  city: string; country: string; pincode: string; office_phone: string;
  website: string; gst_number: string; gst_status: string; approved: boolean;
  blocked: boolean; login_state: string; legacy_created_at: string | null;
};
const PER_PAGE = 12;
const text = (value: unknown) => typeof value === "string" && value.trim() ? value.trim() : "—";
function Field({ label, value }: { label: string; value: unknown }) {
  return <div className="min-w-0"><div className="text-[11px] uppercase tracking-wider text-muted-foreground">{label}</div><div className="break-words text-sm font-medium">{text(value)}</div></div>;
}
function Pill({ children, tone }: { children: React.ReactNode; tone: "good" | "bad" | "warn" | "neutral" }) {
  const styles = { good: "bg-emerald-50 text-emerald-700 border-emerald-200", bad: "bg-rose-50 text-rose-700 border-rose-200", warn: "bg-amber-50 text-amber-800 border-amber-200", neutral: "bg-slate-50 text-slate-600 border-slate-200" };
  return <span className={`inline-flex max-w-full items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] font-semibold ${styles[tone]}`}>{children}</span>;
}
export function LegacyPortalAgents({ onCount }: { onCount?: (count: number) => void }) {
  const { role, accountReady } = useAccessProfile();
  const allowed = accountReady && role === "Super Admin";
  const [rows, setRows] = useState<LegacyRow[]>([]);
  const initialFetchAttempted = useRef(false);
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [loginFilter, setLoginFilter] = useState("all");
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState<LegacyRow | null>(null);
  const [loginHelp, setLoginHelp] = useState<LegacyRow | null>(null);
  const [loginStatus, setLoginStatus] = useState<{linked?:boolean; state?:string; eligible?:boolean; requiresReview?:boolean} | null>(null);
  const [loginPassword, setLoginPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [loginWorking, setLoginWorking] = useState(false);
  const [loginError, setLoginError] = useState("");
  const [loginSuccess, setLoginSuccess] = useState("");

  const invokeLogin = async (legacyId: string, action: string, password?: string) => {
    const { data, error } = await supabase.functions.invoke('portal-manage-agent-login', {
      body: { legacyId, action, ...(password ? { password } : {}) },
    });
    if (error) throw new Error(error.message);
    if (data?.error) throw new Error(String(data.error));
    return data as {linked?:boolean;state?:string;eligible?:boolean;requiresReview?:boolean;ok?:boolean;message?:string};
  };
  const openLogin = async (agent: LegacyRow) => {
    setLoginHelp(agent);setLoginStatus(null);setLoginError("");setLoginSuccess("");setLoginPassword("");setConfirmPassword("");
    setLoginWorking(true);
    try { setLoginStatus(await invokeLogin(agent.legacy_id,'status')); }
    catch (cause) { setLoginError(cause instanceof Error ? cause.message : 'Login service unavailable'); }
    finally { setLoginWorking(false); }
  };
  const performLogin = async (action: 'create_password'|'reset_password'|'block'|'unblock') => {
    if (!loginHelp || loginWorking) return;
    if (['create_password','reset_password'].includes(action)) {
      if (loginPassword.length < 12 || loginPassword.length > 128 || loginPassword !== confirmPassword) {
        setLoginError('Password must be 12–128 characters and match confirmation.');return;
      }
    }
    if (action === 'block' && !window.confirm(`Block New Portal login for ${loginHelp.agency}?`)) return;
    if (action === 'unblock' && !window.confirm(`Restore New Portal login for ${loginHelp.agency}?`)) return;
    setLoginWorking(true);setLoginError("");setLoginSuccess("");
    try {
      const result = await invokeLogin(loginHelp.legacy_id,action,['create_password','reset_password'].includes(action)?loginPassword:undefined);
      if (!result.ok) throw new Error('Operation not confirmed by the gateway');
      setLoginSuccess(result.message || (action === 'block' ? 'Login blocked' : action === 'unblock' ? 'Login enabled' : 'Password updated'));
      setLoginPassword("");setConfirmPassword("");
      setLoginStatus(await invokeLogin(loginHelp.legacy_id,'status'));
    } catch (cause) {setLoginError(cause instanceof Error ? cause.message : 'Login operation failed');}
    finally {setLoginWorking(false);}
  };

  const load = useCallback(async () => {
    if (!allowed) return;
    setBusy(true); setError("");
    try {
      const { data: { session }, error: authError } = await supabase.auth.getSession();
      if (authError || !session?.access_token) throw new Error("An authenticated CRM employee session is required.");
      const { data, error: rpcError } = await supabase.rpc("emp_list_legacy_agent_master" as never);
      if (rpcError) throw new Error(rpcError.message);
      if (!Array.isArray(data) || data.length !== 203) throw new Error("Expected 203 legacy profiles. Source count changed; listing not replaced.");
      const parsed = data as unknown as LegacyRow[];
      if (parsed.some(r => !r.legacy_id || typeof r.approved !== "boolean" || typeof r.blocked !== "boolean")) {
        throw new Error("Legacy directory response is incomplete; listing not replaced.");
      }
      setRows(parsed); setLoaded(true); onCount?.(parsed.length);
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Cannot load legacy directory."); }
    finally { setBusy(false); }
  }, [allowed, onCount]);

  useEffect(() => { if (allowed && !initialFetchAttempted.current) { initialFetchAttempted.current = true; void load(); } }, [allowed, load]);

  const counts = useMemo(() => ({
    approved: rows.filter(r => r.approved && !r.blocked).length,
    blocked: rows.filter(r => r.blocked).length,
    pending: rows.filter(r => !r.approved && !r.blocked).length,
  }), [rows]);
  const matching = useMemo(() => rows.filter(r => {
    if (statusFilter === "approved" && !(r.approved && !r.blocked)) return false;
    if (statusFilter === "blocked" && !r.blocked) return false;
    if (statusFilter === "pending" && (r.approved || r.blocked)) return false;
    if (loginFilter === "inactive" && !(r.login_state || "").toLowerCase().includes("not activated")) return false;
    if (loginFilter === "review" && !(r.login_state || "").toLowerCase().includes("review")) return false;
    const q = search.trim().toLowerCase();
    return !q || [r.agency,r.first_name,r.last_name,r.email,r.phone,r.city,r.gst_number,r.legacy_id]
      .some(v => String(v ?? "").toLowerCase().includes(q));
  }), [rows, search, statusFilter, loginFilter]);
  const pages = Math.max(1, Math.ceil(matching.length / PER_PAGE));
  const current = Math.min(page, pages);
  if (!allowed) return null;
  return <Card className="overflow-hidden border-indigo-200/70 bg-white shadow-sm" data-emp-feature="legacy-agent-directory-v89">
    <div className="border-b bg-gradient-to-r from-indigo-50/70 via-white to-white p-4 sm:p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2"><Layers3 className="h-5 w-5 text-indigo-600"/><h2 className="text-xl font-bold text-slate-900">Old Portal Agents</h2><Badge className="bg-indigo-100 text-indigo-800 hover:bg-indigo-100">{loaded ? rows.length : "Loading"}</Badge><Pill tone="neutral">Imported legacy directory</Pill></div>
          <p className="max-w-3xl text-xs text-muted-foreground">Original agents imported from Old EMP Portal. View business/contact details and login readiness here; current CRM relationships remain unchanged.</p>
          {loaded && <div className="flex flex-wrap gap-x-4 gap-y-1 pt-1 text-xs"><span className="text-emerald-700"><strong>{counts.approved}</strong> Approved</span><span className="text-rose-700"><strong>{counts.blocked}</strong> Blocked</span><span className="text-amber-700"><strong>{counts.pending}</strong> Pending</span></div>}
        </div>
        <Button variant="outline" size="sm" type="button" disabled={busy} onClick={() => void load()}><RefreshCw className={`mr-2 h-4 w-4 ${busy ? "animate-spin" : ""}`} />Refresh agents</Button>
      </div>
    </div>
    <div className="space-y-4 p-4 sm:p-5">
      {error && <div role="alert" className="rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-800">{error}</div>}
      <div className="grid grid-cols-1 gap-2 md:grid-cols-[minmax(200px,1fr)_170px_180px]">
        <div className="relative"><Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-muted-foreground"/><Input aria-label="Search legacy agents" className="pl-9" placeholder="Search agency, contact, email, city or GST…" value={search} onChange={e => {setSearch(e.target.value); setPage(1);}}/></div>
        <select aria-label="Portal status" className="h-10 rounded-md border bg-white px-3 text-sm" value={statusFilter} onChange={e => {setStatusFilter(e.target.value);setPage(1);}}><option value="all">Portal status: All</option><option value="approved">Approved</option><option value="blocked">Blocked</option><option value="pending">Pending</option></select>
        <select aria-label="New Portal login status" className="h-10 rounded-md border bg-white px-3 text-sm" value={loginFilter} onChange={e=>{setLoginFilter(e.target.value);setPage(1);}}><option value="all">Login: All states</option><option value="inactive">Not activated</option><option value="review">Ownership review</option></select>
      </div>
      <div className="overflow-x-auto rounded-xl border border-slate-200"><table className="w-full min-w-[940px] text-left text-sm"><thead className="bg-slate-50 text-[11px] uppercase tracking-wider text-slate-600"><tr><th className="p-3">Agency / contact</th><th className="p-3">Email / phone</th><th className="p-3">City</th><th className="p-3">Portal status</th><th className="p-3">New login</th><th className="p-3 text-right">Actions</th></tr></thead><tbody className="divide-y divide-slate-100">{matching.slice((current-1)*PER_PAGE,current*PER_PAGE).map(r => <tr key={r.legacy_id} className="hover:bg-slate-50/70"><td className="p-3"><strong className="text-slate-900">{text(r.agency)}</strong><div className="text-xs text-muted-foreground">{[r.first_name,r.last_name].filter(Boolean).join(" ")||"—"}</div></td><td className="p-3"><div className="break-all">{text(r.email)}</div><div className="text-xs text-muted-foreground">{text(r.phone)}</div></td><td className="p-3">{text(r.city)}</td><td className="p-3">{r.blocked?<Pill tone="bad"><Ban className="h-3 w-3"/> Blocked</Pill>:r.approved?<Pill tone="good"><CheckCircle2 className="h-3 w-3"/> Approved</Pill>:<Pill tone="warn"><ShieldAlert className="h-3 w-3"/> Pending</Pill>}</td><td className="p-3"><Pill tone={r.blocked ? "bad" : "warn"}>{r.blocked?<LockKeyhole className="h-3 w-3"/>:<KeyRound className="h-3 w-3"/>}{text(r.login_state)}</Pill></td><td className="p-3 text-right"><div className="inline-flex gap-1"><Button size="sm" type="button" variant="outline" onClick={()=>setSelected(r)}><Eye className="mr-1 h-3.5 w-3.5"/> View</Button><Button size="sm" type="button" variant="outline" onClick={()=>void openLogin(r)}><KeyRound className="mr-1 h-3.5 w-3.5"/> Manage login</Button></div></td></tr>)}{matching.length===0 && <tr><td colSpan={6} className="p-8 text-center text-muted-foreground">{busy?"Loading…":"No matching agents found"}</td></tr>}</tbody></table></div>
      <div className="flex items-center justify-between gap-3 text-xs text-muted-foreground"><span>{matching.length} matching · Page {current} of {pages}</span><div className="flex gap-2"><Button size="sm" variant="outline" disabled={current<=1} onClick={()=>setPage(current-1)}>Previous</Button><Button size="sm" variant="outline" disabled={current>=pages} onClick={()=>setPage(current+1)}>Next</Button></div></div>
    </div>
    <Dialog open={Boolean(selected)} onOpenChange={o=>{if(!o)setSelected(null);}}><DialogContent className="max-h-[85vh] max-w-2xl overflow-y-auto"><DialogHeader><DialogTitle>{selected?.agency||"Legacy Agent"}</DialogTitle><DialogDescription>Imported profile (read-only). The original legacy identity remains preserved.</DialogDescription></DialogHeader>{selected && <div className="grid grid-cols-1 gap-4 sm:grid-cols-2"><Field label="Legacy Agent ID" value={selected.legacy_id}/><Field label="Contact" value={[selected.first_name,selected.last_name].filter(Boolean).join(" ")}/><Field label="Email" value={selected.email}/><Field label="Phone" value={selected.phone}/><Field label="Designation" value={selected.designation}/><Field label="Agency" value={selected.agency}/><Field label="Office phone" value={selected.office_phone}/><Field label="Address" value={selected.address}/><Field label="City" value={selected.city}/><Field label="Country" value={selected.country}/><Field label="PIN code" value={selected.pincode}/><Field label="Website" value={selected.website}/><Field label="GST number" value={selected.gst_number}/><Field label="GST status" value={selected.gst_status}/><Field label="Portal login" value={selected.login_state}/></div>}</DialogContent></Dialog>
    <Dialog open={Boolean(loginHelp)} onOpenChange={o=>{if(!o && !loginWorking){setLoginHelp(null);setLoginPassword("");setConfirmPassword("");}}}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>Manage Portal login — {loginHelp?.agency}</DialogTitle>
          <DialogDescription>Securely create credentials and control New Portal access. Only Super Admin can perform these actions.</DialogDescription>
        </DialogHeader>
        <div className="space-y-4 text-sm">
          <div className="rounded-lg border bg-slate-50 p-3">
            <div>Account: <strong>{loginWorking && !loginStatus ? 'Checking…' : loginStatus?.state || 'Unavailable'}</strong></div>
            <div className="mt-1 text-xs text-muted-foreground">{loginHelp?.email}</div>
          </div>
          {loginStatus?.requiresReview && <div className="rounded-md border border-amber-200 bg-amber-50 p-3 text-amber-900">Identity ownership or original legacy approval must be reviewed. Automated provisioning is disabled for this profile.</div>}
          {loginError && <div role="alert" className="rounded-md border border-red-200 bg-red-50 p-3 text-red-800">{loginError}</div>}
          {loginSuccess && <div role="status" className="rounded-md border border-emerald-200 bg-emerald-50 p-3 text-emerald-900">{loginSuccess}</div>}
          {loginStatus && (loginStatus.state === 'not_provisioned' || loginStatus.linked) && <div className="space-y-2">
            <label className="block text-xs font-semibold">{loginStatus.linked ? 'New password' : 'Create password'}</label>
            <Input type="password" autoComplete="new-password" placeholder="Minimum 12 characters" value={loginPassword} onChange={e=>setLoginPassword(e.target.value)}/>
            <Input type="password" autoComplete="new-password" placeholder="Confirm password" value={confirmPassword} onChange={e=>setConfirmPassword(e.target.value)}/>
          </div>}
          <div className="flex flex-wrap gap-2">
            {!loginStatus?.linked && <Button type="button" disabled={loginWorking || !loginStatus?.eligible || loginStatus?.state !== 'not_provisioned'} onClick={()=>void performLogin('create_password')}><KeyRound className="mr-2 h-4 w-4"/>Create Password</Button>}
            {loginStatus?.linked && <Button type="button" disabled={loginWorking} onClick={()=>void performLogin('reset_password')} variant="outline"><KeyRound className="mr-2 h-4 w-4"/>Reset Password</Button>}
            {loginStatus?.linked && loginStatus.state !== 'blocked' && <Button type="button" disabled={loginWorking} variant="destructive" onClick={()=>void performLogin('block')}><LockKeyhole className="mr-2 h-4 w-4"/>Block login</Button>}
            {loginStatus?.linked && loginStatus.state === 'blocked' && <Button type="button" disabled={loginWorking || !loginStatus.eligible} onClick={()=>void performLogin('unblock')}><CheckCircle2 className="mr-2 h-4 w-4"/>Unblock login</Button>}
            <Button variant="outline" type="button" disabled={loginWorking || !loginHelp} onClick={()=>loginHelp && void openLogin(loginHelp)}><RefreshCw className="mr-2 h-4 w-4"/>Refresh</Button>
          </div>
          <p className="text-xs text-muted-foreground">Passwords are sent only to the authenticated Auth gateway, never saved in CRM tables. Existing sessions must pass server-side Portal access checks.</p>
        </div>
      </DialogContent>
    </Dialog>
  </Card>;
}
