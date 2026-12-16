import { useCallback, useEffect, useMemo, useState } from "react";
import { Link, useNavigate, useParams } from "@tanstack/react-router";
import {
  ArrowLeft,
  CalendarClock,
  CheckCircle2,
  Circle,
  Download,
  FileDown,
  FileText,
  Mail,
  MessageCircle,
  Phone,
  Pencil,
  Plus,
  Printer,
  Sparkles,
  Trash2,
  UserRoundCheck,
} from "lucide-react";
import { toast } from "sonner";

import { NewTaskDialog, ReassignQuery, useActor } from "@/components/crm/assign";
import { QueryEditDialog } from "@/components/crm/query-edit-dialog";
import { QuoteViewerDialog } from "@/components/QuoteViewerDialog";
import { inr, paxRangeLabel } from "@/components/crm/ui";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { isSalesRole, useAccessibleQueries, useAccessProfile } from "@/lib/crm/access";
import { durationLabel, queryClock } from "@/lib/crm/insights";
import {
  assignmentHistory,
  logLeadActivity,
  scheduleFollowup,
  assignQueryAssistance,
  addAssistanceContribution,
  requestQueryReview,
  requestQuotationReview,
  setAssistanceStatus,
  setReviewStatus,
  updateReviewChecklist,
  setQueryStage,
  useCrmEvents,
  useEmployees,
  useCrmTasks,
  useCrmQueries,
  useCrmHydrationStatus,
} from "@/lib/crm/store";
import { LIFECYCLE, STAGES, type CrmEventType, type Stage } from "@/lib/crm/types";
import { usePrograms } from "@/lib/wizard/agents-store";
import { quoteToRevisionDraft, type SavedQuote } from "@/lib/quotes-store";
import { refreshCrmQuery, softDeleteCrmQueryNow } from "@/lib/crm/crm-remote";
import { upsertDraft, useDrafts } from "@/lib/drafts-store";
import { writeDraft } from "@/lib/wizard/store";

const TABS = [
  "Overview",
  "Program Info",
  "Commercials",
  "Itinerary & Costings",
  "Lifecycle Progress",
  "Latest Activity",
  "Follow-ups / Next Steps",
] as const;
type Tab = (typeof TABS)[number];
const LOST_REASONS = [
  "Budget mismatch",
  "No response",
  "Travel cancelled",
  "Competitor selected",
  "Dates unavailable",
  "Duplicate query",
  "Other",
];
const fmt = (value?: string) =>
  value
    ? new Date(value).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" })
    : "—";
const dateOnly = (value?: string) =>
  value ? new Date(value).toLocaleDateString("en-GB", { dateStyle: "medium" }) : "—";

function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="rounded-lg border border-slate-100 bg-slate-50 p-3">
      <p className="text-[10px] font-bold uppercase tracking-wide text-slate-500">{label}</p>
      <div className="mt-1 text-sm font-semibold text-slate-900">{children || "—"}</div>
    </div>
  );
}

export default function QueryWorkspace() {
  const { id } = useParams({ strict: false }) as { id: string };
  const navigate = useNavigate();
  const actor = useActor();
  const access = useAccessProfile();
  const query = useAccessibleQueries().find((item) => item.id === id || item.query_id === id);
  const existingQuery = useCrmQueries().find((item) => item.id === id || item.query_id === id);
  const crmHydrationStatus = useCrmHydrationStatus();
  const allEvents = useCrmEvents();
  const employees = useEmployees();
  const tasks = useCrmTasks().filter((task) => task.query_id === query?.query_id);
  const programs = usePrograms();
  const allDrafts = useDrafts();
  const [tab, setTab] = useState<Tab>("Overview");
  const [activityOpen, setActivityOpen] = useState(false);
  const [statusOpen, setStatusOpen] = useState(false);
  const [celebrate, setCelebrate] = useState(false);
  const [medium, setMedium] = useState("Phone");
  const [activityNote, setActivityNote] = useState("");
  const [nextDue, setNextDue] = useState("");
  const [newStage, setNewStage] = useState<Stage | "">("");
  const [lostReason, setLostReason] = useState("");
  const [closureNote, setClosureNote] = useState("");
  const [reviewerId, setReviewerId] = useState("");
  const [assistantId, setAssistantId] = useState("");
  const [supportDue, setSupportDue] = useState("");
  const [supportNote, setSupportNote] = useState("");
  const [supportPriority, setSupportPriority] = useState<"Normal" | "High" | "Urgent">("Normal");
  const [assistanceArea, setAssistanceArea] = useState("Costing");
  const [versionsLoading, setVersionsLoading] = useState(false);
  const [versionsError, setVersionsError] = useState<string | null>(null);
  const [viewingQuote, setViewingQuote] = useState<SavedQuote | null>(null);
  const [editing, setEditing] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const refreshVersions = useCallback(() => {
    const target = existingQuery?.id || query?.id || id;
    if (!target) return;
    let active = true;
    setVersionsLoading(true);
    setVersionsError(null);
    void refreshCrmQuery(target)
      .catch((error) => {
        console.error("[crm] costing version refresh failed", error);
        if (active)
          setVersionsError(
            error instanceof Error ? error.message : "Could not load costing versions.",
          );
      })
      .finally(() => {
        if (active) setVersionsLoading(false);
      });
    return () => {
      active = false;
    };
  }, [existingQuery?.id, query?.id, id]);
  useEffect(() => refreshVersions(), [existingQuery?.id, query?.id, id]);
  const events = useMemo(
    () =>
      allEvents
        .filter((event) => event.query_id === query?.query_id)
        .sort((a, b) => b.at.localeCompare(a.at)),
    [allEvents, query?.query_id],
  );
  const program = programs.find(
    (item) => item.id === query?.program_id || item.name === query?.program_name,
  );
  const versions = [...(query?.costing_versions || [])].sort((a, b) => b.version - a.version);
  const versionsPending = versionsLoading;
  const linkedDrafts = useMemo(() => {
    const merged = new Map(
      allDrafts
        .filter((draft) => draft.wizard_state.linked_query_id === query?.query_id)
        .map((draft) => [draft.id, draft]),
    );
    for (const cloud of query?.quotation_drafts ?? []) {
      merged.set(cloud.id, {
        id: cloud.id,
        draft_name: cloud.draft_name,
        created_at: cloud.created_at,
        updated_at: cloud.updated_at,
        last_step: cloud.draft_data.step,
        wizard_state: cloud.draft_data,
      });
    }
    return [...merged.values()].sort((a, b) => b.updated_at.localeCompare(a.updated_at));
  }, [allDrafts, query?.query_id, query?.quotation_drafts]);
  const ownsQuery = Boolean(
    access.employee &&
    ([query?.owner].includes(access.employee.id) || [query?.owner].includes(access.employee.name)),
  );
  const queryOwnerEmployee = employees.find(
    (employee) => employee.id === query?.owner || employee.name === query?.owner,
  );
  const queryOwnerName = queryOwnerEmployee?.name || query?.owner || "Awaiting Assignment";
  const canRequestSupport =
    ownsQuery ||
    (access.role === "Sales Manager" &&
      queryOwnerEmployee?.department === "Sales" &&
      queryOwnerEmployee.unit === access.unit);
  const canEditQuery = Boolean(
    access.role === "Super Admin" ||
      (access.employee &&
        [query?.owner, query?.created_by].some(
          (value) => value === access.employee?.id || value === access.employee?.name,
        )),
  );
  if (!query && crmHydrationStatus === "loading")
    return (
      <div className="p-8">
        <Card>
          <CardContent className="p-10 text-center text-slate-500">Loading Query...</CardContent>
        </Card>
      </div>
    );
  if (!query)
    return (
      <div className="p-8">
        <Card>
          <CardContent className="p-10 text-center">
            <h1 className="text-xl font-bold">
              {existingQuery ? "Access denied" : "Query not found"}
            </h1>
            <p className="mt-2 text-sm text-slate-500">
              {existingQuery
                ? "You do not have permission to open this Query."
                : "This Query could not be found."}
            </p>
            <Button className="mt-4" onClick={() => navigate({ to: "/queries/query-tracker" })}>
              <ArrowLeft className="mr-2 h-4 w-4" />
              Back
            </Button>
          </CardContent>
        </Card>
      </div>
    );

  const confirmDelete = async () => {
    setDeleteBusy(true);
    try {
      await softDeleteCrmQueryNow(query.id);
      toast.success(`${query.query_id} was moved out of active Query views.`);
      navigate({ to: "/queries/query-tracker" });
    } catch (error) {
      console.error("[crm] query soft delete failed", error);
      toast.error("The Query could not be deleted. Only a linked Super Admin may delete it.");
    } finally {
      setDeleteBusy(false);
    }
  };

  const submitActivity = () => {
    if (!activityNote.trim()) return toast.error("Add an outcome or note.");
    const type: CrmEventType =
      medium === "Email" ? "email_sent" : medium === "WhatsApp" ? "whatsapp_sent" : "call_made";
    logLeadActivity(query.query_id, type, {
      by: actor,
      title: `${medium} activity logged`,
      detail: activityNote.trim(),
    });
    if (nextDue)
      scheduleFollowup(
        query.query_id,
        new Date(`${nextDue}T10:00:00`).toISOString(),
        activityNote.trim(),
        actor,
      );
    setActivityNote("");
    setNextDue("");
    setActivityOpen(false);
    toast.success("Activity logged");
  };

  const submitStatus = () => {
    if (!newStage) return;
    if (newStage === "Lost" && !lostReason) return toast.error("Select a Lost reason.");
    try {
      setQueryStage(query.query_id, newStage, actor, { reason: lostReason, notes: closureNote });
      if (newStage === "Won") setCelebrate(true);
      setStatusOpen(false);
      setNewStage("");
      setLostReason("");
      setClosureNote("");
      toast.success(`Query moved to ${newStage}`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Status could not be changed.");
    }
  };

  const bottom = query.commercials.bottom_line ?? query.commercials.cost_price;
  const top = query.commercials.top_line ?? query.commercials.selling_price ?? query.value;
  const routeText =
    query.routing ||
    program?.routing
      .map((row) => row.overnight_city)
      .filter(Boolean)
      .join(" → ") ||
    query.destination;
  const lifecycleAt = (label: string) => query.lifecycle.find((step) => step.label === label)?.at;
  const clock = queryClock(query);
  const seniorReviewers = employees.filter((employee) => {
    if (
      employee.id === access.employee?.id ||
      employee.active === false ||
      employee.account_status !== "Active" ||
      employee.employee_status === "Exited" ||
      employee.department !== "Sales" ||
      employee.unit !== access.unit
    )
      return false;
    if (access.role === "Sales Executive")
      return ["Senior Sales Executive", "Sales Manager"].includes(employee.role);
    if (access.role === "Senior Sales Executive") return employee.role === "Sales Manager";
    return ["Senior Sales Executive", "Sales Manager"].includes(employee.role);
  });
  const requestReview = () => {
    if (!reviewerId || !supportNote.trim())
      return toast.error("Reviewer and instructions are required.");
    requestQueryReview(query.query_id, {
      reviewerEmployeeId: reviewerId,
      requestedByEmployeeId: access.employee?.id || actor,
      dueAt: supportDue ? new Date(supportDue).toISOString() : undefined,
      instructions: supportNote.trim(),
      priority: supportPriority,
    });
    setReviewerId("");
    setSupportDue("");
    setSupportNote("");
    toast.success("Query review assigned.");
  };
  const assignAssistance = () => {
    if (!assistantId || !supportNote.trim())
      return toast.error("Assistant and reason are required.");
    assignQueryAssistance(query.query_id, {
      assistantEmployeeId: assistantId,
      assignedByEmployeeId: access.employee?.id || actor,
      dueAt: supportDue ? new Date(supportDue).toISOString() : undefined,
      reason: supportNote.trim(),
      areas: [assistanceArea],
      priority: supportPriority,
    });
    setAssistantId("");
    setSupportDue("");
    setSupportNote("");
    toast.success("Assistance assigned.");
  };

  const LifecycleClock = () => (
    <Card>
      <CardHeader>
        <CardTitle>Lifecycle Clock</CardTitle>
        <p className="text-xs text-slate-500">
          Operational elapsed time from recorded Query events
        </p>
      </CardHeader>
      <CardContent className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {[
          [
            "Assignment wait",
            durationLabel(clock.assignmentWait),
            query.assigned_at ? "Recorded" : "Still waiting",
          ],
          [
            "First response",
            clock.firstResponse === null ? "Pending" : durationLabel(clock.firstResponse),
            "After assignment",
          ],
          [
            "Quotation TAT",
            clock.quotationTat === null ? "Pending" : durationLabel(clock.quotationTat),
            "From Query receipt",
          ],
          ["Current stage age", durationLabel(clock.stageAge), query.stage],
          ["Total Query age", durationLabel(clock.queryAge), query.work_status || "Open"],
          [
            "Sales cycle",
            clock.salesCycle === null ? "In progress" : durationLabel(clock.salesCycle),
            "Receipt to closure",
          ],
        ].map(([label, value, helper]) => (
          <div key={label} className="rounded-xl border bg-slate-50 p-4">
            <p className="text-xs font-bold uppercase text-slate-500">{label}</p>
            <p className="mt-1 text-xl font-bold text-slate-950">{value}</p>
            <p className="text-xs text-slate-500">{helper}</p>
          </div>
        ))}
      </CardContent>
    </Card>
  );

  const ProgramCard = () => (
    <Card>
      <CardHeader>
        <CardTitle>Program Snapshot</CardTitle>
        <p className="text-xs text-slate-500">Selected programme and routing</p>
      </CardHeader>
      <CardContent>
        <div className="rounded-xl border border-teal-200 bg-gradient-to-r from-teal-50 to-emerald-50 p-5">
          <p className="text-xs font-bold uppercase tracking-wider text-teal-700">
            {program?.id || query.program_id || "Program pending"}
          </p>
          <h3 className="mt-2 text-xl font-bold">
            {program?.name || query.program_name || query.destination || "Not selected"}
          </h3>
          <p className="mt-2 text-sm text-slate-600">
            {routeText || "Routing is not yet defined."}
          </p>
          <div className="mt-4 flex flex-wrap gap-2">
            {(program?.categories || []).map((category) => (
              <Badge key={category} variant="outline" className="bg-white">
                {category}
              </Badge>
            ))}
            <Badge className="bg-teal-700">MP Unit</Badge>
          </div>
        </div>
      </CardContent>
    </Card>
  );

  const ActivityCard = ({ limit }: { limit?: number }) => (
    <Card>
      <CardHeader>
        <CardTitle>Latest Activity</CardTitle>
        <p className="text-xs text-slate-500">Actual Query audit history</p>
      </CardHeader>
      <CardContent className="space-y-4">
        {events.length === 0 && <p className="text-sm text-slate-500">No activity recorded.</p>}
        {events.slice(0, limit).map((event) => (
          <div key={event.id} className="flex gap-3 border-b pb-3 last:border-0">
            <span className="mt-1 h-2.5 w-2.5 rounded-full bg-teal-500" />
            <div className="min-w-0 flex-1">
              <p className="text-sm font-semibold">{event.title}</p>
              <p className="text-xs text-slate-500">{event.detail}</p>
            </div>
            <p className="whitespace-nowrap text-xs text-slate-400">{fmt(event.at)}</p>
          </div>
        ))}
      </CardContent>
    </Card>
  );

  const LifecycleCard = () => (
    <Card>
      <CardHeader>
        <CardTitle>Lifecycle Progress</CardTitle>
        <p className="text-xs text-slate-500">Only recorded milestones are dated</p>
      </CardHeader>
      <CardContent className="space-y-0">
        {LIFECYCLE.map((label, index) => {
          const at = lifecycleAt(label);
          const reached =
            Boolean(at) || (label === "Won / Lost" && ["Won", "Lost"].includes(query.stage));
          return (
            <div key={label} className="flex gap-3">
              <div className="flex flex-col items-center">
                <span
                  className={`flex h-7 w-7 items-center justify-center rounded-full ${reached ? "bg-teal-600 text-white" : "bg-slate-100 text-slate-400"}`}
                >
                  {reached ? <CheckCircle2 className="h-4 w-4" /> : <Circle className="h-4 w-4" />}
                </span>
                {index < LIFECYCLE.length - 1 && (
                  <span className={`h-10 w-px ${reached ? "bg-teal-500" : "bg-slate-200"}`} />
                )}
              </div>
              <div>
                <p className="text-sm font-semibold">{label}</p>
                <p className="text-xs text-slate-500">
                  {at
                    ? fmt(at)
                    : label === "Won / Lost" && query.closed_at
                      ? fmt(query.closed_at)
                      : "Pending"}
                </p>
              </div>
            </div>
          );
        })}
      </CardContent>
    </Card>
  );

  return (
    <div className="min-h-screen bg-slate-50 p-6 lg:p-8">
      <div className="mx-auto max-w-[1600px] space-y-6">
        <div className="rounded-2xl bg-gradient-to-r from-[#043b3a] via-[#0a5c59] to-[#098f8b] p-6 text-white shadow-lg">
          <div className="flex flex-col justify-between gap-4 lg:flex-row">
            <div>
              <div className="flex items-center gap-2">
                <span className="font-bold text-teal-100">{query.query_id}</span>
                <Badge className="bg-white text-slate-900">{query.stage}</Badge>
                <Badge variant="outline" className="border-white/40 text-white">
                  {query.assignment_status}
                </Badge>
              </div>
              <h1 className="mt-2 text-3xl font-bold">{query.customer}</h1>
              <p className="mt-1 text-sm text-teal-100">
                Received {fmt(query.created_at)} ·{" "}
                {query.owner ? `Owned by ${query.owner}` : "Awaiting manager assignment"} ·{" "}
                {query.primary_unit} Unit
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              {canEditQuery && access.employee && (
                <Button
                  variant="outline"
                  className="border-white/40 bg-transparent text-white"
                  onClick={() => setEditing(true)}
                >
                  <Pencil className="mr-2 h-4 w-4" />
                  Edit Query
                </Button>
              )}
              {access.role === "Super Admin" && (
                <Button
                  variant="outline"
                  className="border-white/40 bg-transparent text-white"
                  onClick={() => setDeleteOpen(true)}
                >
                  <Trash2 className="mr-2 h-4 w-4" />
                  Delete Query
                </Button>
              )}
              {ownsQuery && (
                <Button className="bg-white text-teal-800" onClick={() => setActivityOpen(true)}>
                  <Plus className="mr-2 h-4 w-4" />
                  Add Action
                </Button>
              )}
              {ownsQuery && (
                <NewTaskDialog
                  queryId={query.query_id}
                  trigger={
                    <Button variant="outline" className="border-white/40 bg-transparent text-white">
                      Add Task
                    </Button>
                  }
                />
              )}
              {ownsQuery && (
                <Button
                  variant="outline"
                  className="border-white/40 bg-transparent text-white"
                  onClick={() => setStatusOpen(true)}
                >
                  Update Stage
                </Button>
              )}
              <Button
                variant="ghost"
                size="icon"
                onClick={() => navigate({ to: "/queries/query-tracker" })}
              >
                <ArrowLeft />
              </Button>
            </div>
          </div>
        </div>

        {access.employee && (
          <QueryEditDialog
            query={query}
            open={editing}
            onOpenChange={setEditing}
            actor={access.employee.id}
          />
        )}
        <AlertDialog
          open={deleteOpen}
          onOpenChange={(open) => !deleteBusy && setDeleteOpen(open)}
        >
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>Delete Query?</AlertDialogTitle>
              <AlertDialogDescription>
                {query.query_id} will be soft-deleted and removed from active views. Quotations,
                tasks, and activity history are retained.
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel disabled={deleteBusy}>Cancel</AlertDialogCancel>
              <AlertDialogAction
                className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
                disabled={deleteBusy}
                onClick={(event) => {
                  event.preventDefault();
                  void confirmDelete();
                }}
              >
                {deleteBusy ? "Deleting…" : "Delete Query"}
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>

        <div className="grid gap-3 rounded-xl border bg-white p-4 md:grid-cols-5">
          <Fact label="Travellers">{paxRangeLabel(query)}</Fact>
          <Fact label="Destination">{query.destination}</Fact>
          <Fact label="Travel dates">
            {dateOnly(query.travel_start)} – {dateOnly(query.travel_end)}
          </Fact>
          <Fact label="Costing basis">{query.costing_basis || query.travel_type}</Fact>
          <Fact label="Owner">
            {access.canAssign && ownsQuery ? (
              <ReassignQuery queryId={query.query_id} owner={query.owner} />
            ) : (
              queryOwnerName
            )}
          </Fact>
        </div>
        {isSalesRole(access.role) && canRequestSupport && (
          <Card>
            <CardContent className="grid gap-4 p-4 md:grid-cols-[1fr_220px_220px_220px] md:items-end">
              <div>
                <p className="font-semibold">Review & Support</p>
                <p className="text-xs text-slate-500">
                  Explicit access only. This does not give a Senior Executive blanket team
                  visibility.
                </p>
              </div>
              <div>
                <Label>Request Query Review</Label>
                <Select value={reviewerId} onValueChange={setReviewerId}>
                  <SelectTrigger>
                    <SelectValue placeholder="Assign reviewer" />
                  </SelectTrigger>
                  <SelectContent>
                    {seniorReviewers.map((employee) => (
                      <SelectItem key={employee.id} value={employee.id}>
                        {employee.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <Button className="mt-2 w-full" size="sm" onClick={requestReview}>
                  Request Query Review
                </Button>
              </div>
              <div>
                <Label>Assign Assistance</Label>
                <Select value={assistantId} onValueChange={setAssistantId}>
                  <SelectTrigger>
                    <SelectValue placeholder="Assign Senior" />
                  </SelectTrigger>
                  <SelectContent>
                    {seniorReviewers.map((employee) => (
                      <SelectItem key={employee.id} value={employee.id}>
                        {employee.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <Button
                  className="mt-2 w-full"
                  size="sm"
                  variant="outline"
                  onClick={assignAssistance}
                >
                  Assign Assistance
                </Button>
              </div>
              <div className="space-y-2">
                <Label>Priority, due date &amp; instructions</Label>
                <Select
                  value={supportPriority}
                  onValueChange={(value) => setSupportPriority(value as typeof supportPriority)}
                >
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {["Normal", "High", "Urgent"].map((value) => (
                      <SelectItem key={value} value={value}>
                        {value}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <Select value={assistanceArea} onValueChange={setAssistanceArea}>
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {[
                      "Routing",
                      "Programme",
                      "Costing",
                      "Hotels",
                      "Transport",
                      "Guide/Entrance/Activities",
                      "Client handling",
                      "Other",
                    ].map((value) => (
                      <SelectItem key={value} value={value}>
                        {value}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <Input
                  type="datetime-local"
                  value={supportDue}
                  onChange={(event) => setSupportDue(event.target.value)}
                />
                <Textarea
                  value={supportNote}
                  onChange={(event) => setSupportNote(event.target.value)}
                  placeholder="Reason / instructions"
                />
              </div>
            </CardContent>
          </Card>
        )}
        {[
          ...(query.review_support?.query_reviews || []).map((assignment) => ({
            kind: "query" as const,
            assignment,
          })),
          ...(query.review_support?.quotation_reviews || []).map((assignment) => ({
            kind: "quotation" as const,
            assignment,
          })),
        ]
          .filter(({ assignment }) => assignment.reviewer_employee_id === access.employee?.id)
          .map(({ kind, assignment }) => (
            <Card key={assignment.id} className="border-teal-200 bg-teal-50/40">
              <CardContent className="flex flex-col justify-between gap-3 p-4 md:flex-row md:items-center">
                <div className="space-y-2">
                  <p className="font-semibold">
                    REVIEW MODE ·{" "}
                    {kind === "query"
                      ? "Query"
                      : `Quotation V${"quotation_version" in assignment ? assignment.quotation_version : ""}`}
                  </p>
                  <p className="text-sm text-slate-600">
                    {assignment.instructions || "No instructions"} · {assignment.status}
                  </p>
                  {assignment.checklist.length > 0 && (
                    <div className="grid gap-1 sm:grid-cols-2">
                      {assignment.checklist.map((item, index) => (
                        <label
                          key={item.label}
                          className="flex items-center justify-between gap-2 text-xs"
                        >
                          <span>{item.label}</span>
                          <select
                            className="rounded border bg-white px-1 py-0.5"
                            value={item.status}
                            disabled={assignment.status !== "In Review"}
                            onChange={(event) =>
                              updateReviewChecklist(
                                query.query_id,
                                kind,
                                assignment.id,
                                assignment.checklist.map((entry, itemIndex) =>
                                  itemIndex === index
                                    ? {
                                        ...entry,
                                        status: event.target.value as typeof entry.status,
                                      }
                                    : entry,
                                ),
                                access.employee?.id || actor,
                              )
                            }
                          >
                            {["Pending", "Pass", "Issue", "Not Applicable"].map((status) => (
                              <option key={status}>{status}</option>
                            ))}
                          </select>
                        </label>
                      ))}
                    </div>
                  )}
                </div>
                {!["Approved", "Returned", "Cancelled"].includes(assignment.status) && (
                  <div className="flex flex-wrap gap-2">
                    {assignment.status !== "In Review" ? (
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() =>
                          setReviewStatus(
                            query.query_id,
                            kind,
                            assignment.id,
                            "In Review",
                            access.employee?.id || actor,
                          )
                        }
                      >
                        Start Review
                      </Button>
                    ) : (
                      <>
                        <Button
                          size="sm"
                          onClick={() =>
                            setReviewStatus(
                              query.query_id,
                              kind,
                              assignment.id,
                              "Approved",
                              access.employee?.id || actor,
                            )
                          }
                        >
                          Approve
                        </Button>
                        <Button
                          size="sm"
                          variant="destructive"
                          onClick={() => {
                            const note = window.prompt("Correction instructions:");
                            if (note?.trim())
                              setReviewStatus(
                                query.query_id,
                                kind,
                                assignment.id,
                                "Returned",
                                access.employee?.id || actor,
                                note,
                              );
                          }}
                        >
                          Return for Correction
                        </Button>
                      </>
                    )}
                  </div>
                )}
              </CardContent>
            </Card>
          ))}
        {(query.review_support?.assistance || [])
          .filter((assignment) => assignment.assistant_employee_id === access.employee?.id)
          .map((assignment) => (
            <Card key={assignment.id} className="border-blue-200 bg-blue-50/40">
              <CardContent className="flex flex-col justify-between gap-3 p-4 md:flex-row md:items-center">
                <div>
                  <p className="font-semibold">ASSISTANCE MODE</p>
                  <p className="text-sm text-slate-600">
                    Owner: {query.owner} · Requested help: {assignment.areas.join(", ")} ·{" "}
                    {assignment.status}
                  </p>
                  {assignment.contributions.map((item) => (
                    <p key={item.id} className="text-xs text-slate-500">
                      {item.employee_name}: {item.note}
                    </p>
                  ))}
                </div>
                {!["Completed", "Cancelled"].includes(assignment.status) && (
                  <div className="flex flex-wrap gap-2">
                    {assignment.status === "Requested" ? (
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() =>
                          setAssistanceStatus(
                            query.query_id,
                            assignment.id,
                            "Assigned",
                            access.employee?.id || actor,
                          )
                        }
                      >
                        Accept Assistance
                      </Button>
                    ) : assignment.status === "Assigned" ? (
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() =>
                          setAssistanceStatus(
                            query.query_id,
                            assignment.id,
                            "In Progress",
                            access.employee?.id || actor,
                          )
                        }
                      >
                        Start Assistance
                      </Button>
                    ) : (
                      <>
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => {
                            const note = window.prompt("Contribution / update:");
                            if (note?.trim())
                              addAssistanceContribution(query.query_id, assignment.id, {
                                id: crypto.randomUUID(),
                                at: new Date().toISOString(),
                                employee_id: access.employee?.id || actor,
                                employee_name: access.employee?.name || actor,
                                area: assignment.areas[0],
                                note,
                              });
                          }}
                        >
                          Add Update
                        </Button>
                        <Button
                          size="sm"
                          onClick={() => {
                            const summary = window.prompt("What was done?");
                            if (summary?.trim())
                              setAssistanceStatus(
                                query.query_id,
                                assignment.id,
                                "Completed",
                                access.employee?.id || actor,
                                summary,
                              );
                          }}
                        >
                          Complete
                        </Button>
                      </>
                    )}
                  </div>
                )}
              </CardContent>
            </Card>
          ))}
        <div className="flex gap-1 overflow-x-auto rounded-xl border bg-white px-3 pt-2">
          {TABS.map((item) => (
            <button
              key={item}
              onClick={() => setTab(item)}
              className={`whitespace-nowrap border-b-2 px-3 py-3 text-sm font-semibold ${tab === item ? "border-teal-600 text-teal-700" : "border-transparent text-slate-500"}`}
            >
              {item}
            </button>
          ))}
        </div>

        {tab === "Overview" && (
          <div className="grid gap-6 xl:grid-cols-3">
            <div className="space-y-6 xl:col-span-2">
              <Card>
                <CardHeader>
                  <CardTitle>Query Overview</CardTitle>
                </CardHeader>
                <CardContent className="grid gap-3 md:grid-cols-2">
                  <Fact label="Partner / Client">
                    {query.agent_id ? (
                      <Link
                        to="/agents/$id"
                        params={{ id: query.agent_id }}
                        className="font-semibold text-teal-700 hover:underline"
                      >
                        {query.customer}
                      </Link>
                    ) : query.client_id ? (
                      <Link
                        to="/clients/$id"
                        params={{ id: query.client_id }}
                        className="font-semibold text-teal-700 hover:underline"
                      >
                        {query.customer}
                      </Link>
                    ) : (
                      query.customer
                    )}{" "}
                    · {query.customer_type}
                  </Fact>
                  <Fact label="Contact">
                    {query.agent_contact_id ? (
                      <Link
                        to="/agent-contacts/$id"
                        params={{ id: query.agent_contact_id }}
                        className="font-semibold text-teal-700 hover:underline"
                      >
                        {query.contact_person}
                      </Link>
                    ) : (
                      query.contact_person
                    )}
                    <br />
                    {query.mobile} · {query.email}
                  </Fact>
                  <Fact label="Query nature">
                    {query.enquiry_type} · {query.requirement}
                  </Fact>
                  <Fact label="Source / market">
                    {query.query_market_source || query.customer_type} ·{" "}
                    {query.query_source_type || query.lead_source} · {query.market || "—"}
                  </Fact>
                  <Fact label="Base city / conversation">
                    {query.query_base_city || "—"} · {query.conversation_medium || "—"}
                  </Fact>
                  <Fact label="Tour route">
                    {query.tour_start_city || "—"} → {query.tour_end_city || "—"}
                  </Fact>
                  <Fact label="Commercial opportunity">
                    {inr(bottom)} → {inr(top)}
                  </Fact>
                  <Fact label="Next action">
                    {query.next_action || "Not set"} · {fmt(query.followup_due)}
                  </Fact>
                  <Fact label="Assignment">
                    Created by {query.created_by || "—"}
                    <br />
                    Assigned by {query.assigned_by || "—"} · Owner {query.owner || "Pending"}
                  </Fact>
                  <Fact label="Commercial ownership">
                    Costing: {query.last_costing_prepared_by || "Not recorded"}
                    <br />
                    Quotation: {query.last_quotation_prepared_by || "Not recorded"}
                  </Fact>
                  <Fact label="Latest action ownership">
                    Follow-up: {query.last_followup_by || "Not recorded"}
                    <br />
                    Stage change: {query.last_status_changed_by || "Not recorded"}
                  </Fact>
                </CardContent>
              </Card>
              <LifecycleClock />
              <ProgramCard />
              <ActivityCard limit={5} />
            </div>
            <div className="space-y-6">
              <LifecycleCard />
              <Card>
                <CardHeader>
                  <CardTitle>Commercial Snapshot</CardTitle>
                </CardHeader>
                <CardContent>
                  <div className="flex items-center justify-between">
                    <div>
                      <p className="text-xs text-slate-500">BOTTOM LINE</p>
                      <p className="text-2xl font-bold text-teal-700">{inr(bottom)}</p>
                      <p className="text-xs text-slate-500">
                        {query.min_pax || query.pax
                          ? `${query.min_pax || query.pax} pax`
                          : "Pax pending"}{" "}
                        · {query.hotel_category_from || "category pending"}
                      </p>
                    </div>
                    <span className="text-2xl text-teal-600">→</span>
                    <div className="text-right">
                      <p className="text-xs text-slate-500">TOP LINE</p>
                      <p className="text-2xl font-bold">{inr(top)}</p>
                      <p className="text-xs text-slate-500">
                        {query.max_pax || query.pax
                          ? `${query.max_pax || query.pax} pax`
                          : "Pax pending"}{" "}
                        · {query.hotel_category_to || "category pending"}
                      </p>
                    </div>
                  </div>
                </CardContent>
              </Card>
              <Card>
                <CardHeader>
                  <CardTitle>Follow-ups / Next Step</CardTitle>
                </CardHeader>
                <CardContent>
                  <p
                    className={`text-lg font-bold ${query.followup_due && new Date(query.followup_due) < new Date() ? "text-red-600" : "text-slate-900"}`}
                  >
                    {query.followup_due ? fmt(query.followup_due) : "Not scheduled"}
                  </p>
                  <p className="mt-1 text-sm text-slate-500">
                    {query.followup_note || query.next_action}
                  </p>
                  {ownsQuery && (
                    <Button className="mt-4" onClick={() => setActivityOpen(true)}>
                      Log & schedule
                    </Button>
                  )}
                </CardContent>
              </Card>
            </div>
          </div>
        )}

        {tab === "Program Info" && (
          <div className="space-y-6">
            <ProgramCard />
            <Card>
              <CardHeader>
                <CardTitle>Program Details</CardTitle>
              </CardHeader>
              <CardContent className="grid gap-3 md:grid-cols-3">
                <Fact label="Program code">{program?.id || query.program_id}</Fact>
                <Fact label="Program name">{program?.name || query.program_name}</Fact>
                <Fact label="Region">
                  {query.program_region || query.destination} · {query.primary_unit}
                </Fact>
                <Fact label="Program type">{query.program_type || "—"}</Fact>
                <Fact label="Duration">{program ? `${program.nights} nights` : "—"}</Fact>
                <Fact label="Starting city">
                  {program?.departure_city || query.tour_start_city || "—"}
                </Fact>
                <Fact label="Ending city">{query.tour_end_city || "—"}</Fact>
                <Fact label="Travel period">{query.travel_period || "—"}</Fact>
                <Fact label="Travel modes">{program?.travel_modes?.join(", ")}</Fact>
                <div className="md:col-span-3">
                  <Fact label="Routing">{routeText}</Fact>
                </div>
              </CardContent>
            </Card>
          </div>
        )}
        {tab === "Commercials" && (
          <div className="grid gap-6 lg:grid-cols-2">
            <Card>
              <CardHeader>
                <CardTitle>Opportunity Range</CardTitle>
              </CardHeader>
              <CardContent className="grid gap-3 md:grid-cols-2">
                <Fact label="Bottom line">{inr(bottom)}</Fact>
                <Fact label="Top line">{inr(top)}</Fact>
                <Fact label="Per person package">{inr(query.per_person_package_cost || 0)}</Fact>
                <Fact label="Hotel categories">
                  {query.hotel_category_from || "—"} → {query.hotel_category_to || "—"}
                </Fact>
                <Fact label="Costing basis">{query.costing_basis || query.travel_type}</Fact>
              </CardContent>
            </Card>
            <Card>
              <CardHeader>
                <CardTitle>Latest Final Commercial</CardTitle>
              </CardHeader>
              <CardContent className="grid gap-3 md:grid-cols-2">
                <Fact label="Final cost">
                  {inr(query.commercials.final_cost || query.commercials.cost_price)}
                </Fact>
                <Fact label="Final selling">
                  {inr(query.commercials.final_selling || query.commercials.selling_price)}
                </Fact>
                <Fact label="Margin">{inr(query.commercials.margin_value || 0)}</Fact>
                <Fact label="Margin %">{(query.commercials.margin_pct || 0).toFixed(1)}%</Fact>
              </CardContent>
            </Card>
          </div>
        )}
        {tab === "Itinerary & Costings" && (
          <div className="space-y-5">
            <div className="flex justify-between">
              <div>
                <h2 className="text-2xl font-bold">Itinerary & Costing Versions</h2>
                <p className="text-sm text-slate-500">
                  Every saved linked Costing is retained as a Query version.
                </p>
              </div>
              {ownsQuery && (
                <Button
                  onClick={() => navigate({ to: "/costing", search: { queryId: query.query_id } })}
                >
                  <Plus className="mr-2 h-4 w-4" />
                  Create linked costing
                </Button>
              )}
            </div>
            {ownsQuery && linkedDrafts.length > 0 && (
              <Card className="border-amber-200 bg-amber-50/40">
                <CardHeader>
                  <CardTitle className="text-base">Quotation drafts in progress</CardTitle>
                </CardHeader>
                <CardContent className="space-y-2">
                  {linkedDrafts.map((draftRecord) => (
                    <div
                      key={draftRecord.id}
                      className="flex flex-col justify-between gap-3 rounded-lg border bg-white p-3 sm:flex-row sm:items-center"
                    >
                      <div>
                        <p className="font-semibold">{draftRecord.draft_name}</p>
                        <p className="text-xs text-slate-500">
                          Step {draftRecord.last_step}/10 · Updated {fmt(draftRecord.updated_at)}
                        </p>
                      </div>
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => navigate({ to: "/costing", search: { id: draftRecord.id } })}
                      >
                        Resume draft
                      </Button>
                    </div>
                  ))}
                </CardContent>
              </Card>
            )}
            {versionsPending && (
              <Card>
                <CardContent className="p-10 text-center text-slate-500">
                  Loading costing versions...
                </CardContent>
              </Card>
            )}
            {!versionsPending && versionsError && (
              <Card className="border-amber-200">
                <CardContent className="flex flex-col items-center gap-3 p-10 text-center text-amber-800">
                  <span>{versionsError}</span>
                  <Button variant="outline" size="sm" onClick={refreshVersions}>
                    Retry
                  </Button>
                </CardContent>
              </Card>
            )}
            {!versionsPending && !versionsError && versions.length === 0 && (
              <Card>
                <CardContent className="p-10 text-center text-slate-500">
                  No linked costing version yet.
                </CardContent>
              </Card>
            )}
            {versions.map((version, index) => {
              const review = [...(query.review_support?.quotation_reviews || [])]
                .filter(
                  (assignment) =>
                    assignment.quotation_id === version.quote.id ||
                    assignment.quotation_snapshot?.quote.id === version.quote.id,
                )
                .sort((a, b) => b.requested_at.localeCompare(a.requested_at))[0];
              return (
                <Card key={version.quote.id}>
                  <CardContent className="flex flex-col justify-between gap-4 p-5 md:flex-row md:items-center">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="font-bold">
                          Costing V{version.version} · {version.quote.quote_number}
                        </p>
                        {index === 0 && <Badge variant="secondary">Current latest</Badge>}
                        <Badge
                          className={
                            version.quote.status === "In Progress"
                              ? "border-amber-200 bg-amber-50 text-amber-800"
                              : "border-emerald-200 bg-emerald-50 text-emerald-700"
                          }
                          variant="outline"
                        >
                          {version.quote.status === "In Progress" ? "Incomplete / In Progress" : "Saved"}
                        </Badge>
                        {review && <Badge variant="outline">Review: {review.status}</Badge>}
                      </div>
                      <p className="text-sm text-slate-500">
                        Saved {fmt(version.saved_at)} by{" "}
                        {version.prepared_by_name || version.saved_by}
                        {version.prepared_by_role ? ` · ${version.prepared_by_role}` : ""}
                      </p>
                    </div>
                    <div className="flex gap-2">
                      <Button variant="outline" onClick={() => setViewingQuote(version.quote)}>
                        View V{version.version}
                      </Button>
                      <Button
                        variant="outline"
                        onClick={() => {
                          setViewingQuote(version.quote);
                          window.setTimeout(() => window.print(), 0);
                        }}
                      >
                        <Printer className="mr-2 h-4 w-4" />
                        Print
                      </Button>
                      <Button
                        variant="outline"
                        title="Choose Save as PDF in the print dialog"
                        onClick={() => {
                          setViewingQuote(version.quote);
                          window.setTimeout(() => window.print(), 0);
                        }}
                      >
                        <FileDown className="mr-2 h-4 w-4" />
                        Export PDF
                      </Button>
                      {canRequestSupport && (
                        <>
                          <Button
                            variant="outline"
                            disabled={!reviewerId || !supportNote.trim()}
                            onClick={() => {
                              try {
                                requestQuotationReview(query.query_id, {
                                  quotationId: version.quote.id,
                                  quotationVersion: version.version,
                                  reviewerEmployeeId: reviewerId,
                                  requestedByEmployeeId: access.employee?.id || actor,
                                  dueAt: supportDue
                                    ? new Date(supportDue).toISOString()
                                    : undefined,
                                  instructions: supportNote.trim(),
                                  priority: supportPriority,
                                });
                                toast.success(`Quotation V${version.version} sent for review.`);
                              } catch (error) {
                                toast.error(
                                  error instanceof Error
                                    ? error.message
                                    : "Could not request review.",
                                );
                              }
                            }}
                          >
                            Request Review
                          </Button>
                          <Button
                            variant="outline"
                            onClick={() => {
                              const blob = new Blob([JSON.stringify(version.quote, null, 2)], {
                                type: "application/json",
                              });
                              const url = URL.createObjectURL(blob);
                              const a = document.createElement("a");
                              a.href = url;
                              a.download = `${query.query_id}-costing-v${version.version}.json`;
                              a.click();
                              URL.revokeObjectURL(url);
                            }}
                          >
                            <Download className="mr-2 h-4 w-4" />
                            Download
                          </Button>
                          <Button
                            onClick={() => {
                              const reason = window.prompt(
                                `Reason for revising ${version.quote.display_number || version.quote.quote_number}:`,
                              );
                              if (!reason?.trim()) return;
                              try {
                                const revision = quoteToRevisionDraft(version.quote, reason);
                                const draftId = upsertDraft(
                                  revision,
                                  undefined,
                                  `${version.quote.quote_number} · Revision V${revision.intended_version}`,
                                );
                                writeDraft(revision);
                                navigate({ to: "/costing", search: { id: draftId } });
                              } catch (error) {
                                toast.error(
                                  error instanceof Error
                                    ? error.message
                                    : "Could not create revision",
                                );
                              }
                            }}
                          >
                            <FileText className="mr-2 h-4 w-4" />
                            Create revision
                          </Button>
                        </>
                      )}
                    </div>
                  </CardContent>
                </Card>
              );
            })}
          </div>
        )}
        {tab === "Lifecycle Progress" && (
          <div className="space-y-6">
            <LifecycleClock />
            <div className="grid gap-6 lg:grid-cols-2">
              <LifecycleCard />
              <Card>
                <CardHeader>
                  <CardTitle>Assignment History</CardTitle>
                </CardHeader>
                <CardContent className="space-y-3">
                  {assignmentHistory(query.query_id).map((event) => (
                    <div key={event.id} className="rounded-lg border p-3">
                      <p className="font-semibold">
                        {event.assigned_from ? `${event.assigned_from} → ` : ""}
                        {event.assigned_to}
                      </p>
                      <p className="text-xs text-slate-500">
                        {fmt(event.at)} · by {event.by}
                        {event.assign_reason ? ` · ${event.assign_reason}` : ""}
                      </p>
                    </div>
                  ))}
                  {!assignmentHistory(query.query_id).length && (
                    <p className="text-sm text-slate-500">Awaiting first assignment.</p>
                  )}
                </CardContent>
              </Card>
            </div>
          </div>
        )}
        {tab === "Latest Activity" && <ActivityCard />}
        {tab === "Follow-ups / Next Steps" && (
          <div className="grid gap-6 lg:grid-cols-2">
            <Card>
              <CardHeader>
                <CardTitle>Next accountable action</CardTitle>
              </CardHeader>
              <CardContent>
                <p className="text-2xl font-bold">
                  {query.followup_due ? fmt(query.followup_due) : "Not scheduled"}
                </p>
                <p className="mt-2 text-sm text-slate-500">
                  {query.followup_note || query.next_action}
                </p>
                {ownsQuery && (
                  <Button className="mt-5" onClick={() => setActivityOpen(true)}>
                    <CalendarClock className="mr-2 h-4 w-4" />
                    Log outcome & schedule next
                  </Button>
                )}
              </CardContent>
            </Card>
            <Card>
              <CardHeader>
                <CardTitle>Common Task Engine</CardTitle>
              </CardHeader>
              <CardContent className="space-y-3">
                {tasks.map((task) => (
                  <div key={task.id} className="rounded-lg border p-3">
                    <div className="flex justify-between">
                      <p className="font-semibold">{task.title}</p>
                      <Badge variant={task.done ? "secondary" : "outline"}>
                        {task.done ? "Closed" : task.priority}
                      </Badge>
                    </div>
                    <p className="text-xs text-slate-500">
                      Owner {task.owner} · due {fmt(task.due_at)}
                    </p>
                  </div>
                ))}
                {ownsQuery && (
                  <NewTaskDialog
                    queryId={query.query_id}
                    trigger={
                      <Button variant="outline">
                        <Plus className="mr-2 h-4 w-4" />
                        Add task
                      </Button>
                    }
                  />
                )}
              </CardContent>
            </Card>
          </div>
        )}
      </div>

      <Dialog open={activityOpen} onOpenChange={setActivityOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Log communication / follow-up</DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            <div>
              <Label>Medium</Label>
              <Select value={medium} onValueChange={setMedium}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {["Phone", "Email", "WhatsApp", "Meeting"].map((item) => (
                    <SelectItem key={item} value={item}>
                      {item}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div>
              <Label>Outcome / note</Label>
              <Textarea
                value={activityNote}
                onChange={(event) => setActivityNote(event.target.value)}
              />
            </div>
            <div>
              <Label>Next follow-up date</Label>
              <Input
                type="date"
                value={nextDue}
                onChange={(event) => setNextDue(event.target.value)}
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setActivityOpen(false)}>
              Cancel
            </Button>
            <Button onClick={submitActivity}>
              {medium === "Email" ? (
                <Mail className="mr-2 h-4 w-4" />
              ) : medium === "WhatsApp" ? (
                <MessageCircle className="mr-2 h-4 w-4" />
              ) : (
                <Phone className="mr-2 h-4 w-4" />
              )}
              Save activity
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <Dialog open={statusOpen} onOpenChange={setStatusOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Update Sales lifecycle stage</DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            <div>
              <Label>New stage</Label>
              <Select value={newStage} onValueChange={(value) => setNewStage(value as Stage)}>
                <SelectTrigger>
                  <SelectValue placeholder="Select stage" />
                </SelectTrigger>
                <SelectContent>
                  {STAGES.map((stage) => (
                    <SelectItem key={stage} value={stage}>
                      {stage}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            {newStage === "Lost" && (
              <div>
                <Label>Lost reason (required)</Label>
                <Select value={lostReason} onValueChange={setLostReason}>
                  <SelectTrigger>
                    <SelectValue placeholder="Select reason" />
                  </SelectTrigger>
                  <SelectContent>
                    {LOST_REASONS.map((reason) => (
                      <SelectItem key={reason} value={reason}>
                        {reason}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            )}
            <div>
              <Label>Internal note</Label>
              <Textarea
                value={closureNote}
                onChange={(event) => setClosureNote(event.target.value)}
              />
            </div>
            {newStage === "Won" && (
              <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800">
                Won creates an Operations handoff in “Awaiting Operations Acceptance”.
              </div>
            )}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setStatusOpen(false)}>
              Cancel
            </Button>
            <Button onClick={submitStatus}>Update stage</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <Dialog open={celebrate} onOpenChange={setCelebrate}>
        <DialogContent className="text-center">
          <div className="py-8">
            <div className="text-7xl">🎉</div>
            <Sparkles className="mx-auto mt-3 h-8 w-8 text-amber-500" />
            <DialogTitle className="mt-4 text-3xl">Query Won!</DialogTitle>
            <p className="mt-2 text-slate-500">
              {query.query_id} is now in the Operations handoff queue.
            </p>
            <Button className="mt-6" onClick={() => setCelebrate(false)}>
              <UserRoundCheck className="mr-2 h-4 w-4" />
              Continue
            </Button>
          </div>
        </DialogContent>
      </Dialog>
      <QuoteViewerDialog
        quote={viewingQuote}
        open={Boolean(viewingQuote)}
        onClose={() => setViewingQuote(null)}
      />
    </div>
  );
}
