/** v25 LOCAL-ONLY Step 9 consolidated quotation Notes preview. */
import { useState } from "react";
import { CheckCircle2, XCircle, PlusCircle, AlertTriangle } from "lucide-react";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { buildApprovedPleaseNote, inferBrochureAudience, type BrochureAudience } from "@/lib/wizard/please-note-approved";
import { useDB } from "@/lib/mock-store";
import type { HotelOption, OptionKey, QuoteDraft } from "@/lib/wizard/types";
import { getQuotationScope } from "@/lib/query-for";
import { buildConsolidatedNotes, type NotesGroup } from "@/lib/wizard/consolidated-notes";

function BulletGroups({ groups }: { groups: NotesGroup[] }) {
  if (!groups.length) {
    return <p className="text-xs italic text-slate-500">No services selected for this section.</p>;
  }
  return (
    <div className="space-y-4">
      {groups.map((group) => (
        <section key={group.label}>
          <h4 className="mb-1.5 text-xs font-bold text-slate-800">{group.label}</h4>
          <ul className="list-disc space-y-1.5 pl-5 text-sm leading-relaxed text-slate-700">
            {group.bullets.map((bullet) => <li key={bullet}>{bullet}</li>)}
          </ul>
        </section>
      ))}
    </div>
  );
}

export function ConsolidatedNotesPreview({ draft }: { draft: QuoteDraft }) {
  const db = useDB();
  const scope = getQuotationScope(draft.query_for, draft.commercial_mode);
  const [selectedKey, setSelectedKey] = useState<OptionKey>("A");
  const [brochureAudienceOverride, setBrochureAudienceOverride] = useState<BrochureAudience | null>(null);
  const [brochureCommission, setBrochureCommission] = useState("");
  const hotelOptions = draft.hotel_options.filter((option) => option.selections.length > 0);
  const option: HotelOption = hotelOptions.find((item) => item.key === selectedKey)
    ?? hotelOptions[0]
    ?? draft.hotel_options[0]
    ?? { key: "A", label: "", selections: [] };
  const accommodation = scope.accommodationPart;
  const meals = scope.mealsPart;
  const land = scope.landPart;
  const notes = buildConsolidatedNotes(draft, db, option, {
    accommodation, meals, land,
  });
  const brochureAudience = brochureAudienceOverride ?? inferBrochureAudience(draft);
  const commissionPct = brochureCommission.trim() === "" ? undefined : Number(brochureCommission);
  const pleaseNote = buildApprovedPleaseNote(draft, notes, db, {
    brochureAudience,
    commissionPercentage: commissionPct,
  });

  return (
    <Card data-testid="consolidated-notes-v25" className="overflow-hidden border-slate-200 bg-white shadow-sm">
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-200 bg-slate-50 px-5 py-4">
        <div>
          <h2 className="text-base font-bold text-slate-950">Final Consolidated Notes</h2>
          <p className="mt-1 text-xs text-slate-600">
            Accommodation + Meals + Land Part · Approved BOS wording · Local preview only
          </p>
          <p className="mt-1 text-[11px] text-slate-500">
            B2B / B2C / Brochure · Reflects the currently selected costing services.
          </p>
        </div>
        <span className="no-print rounded-full border border-slate-300 px-2.5 py-1 text-[10px] font-semibold text-slate-600">
          Preview • Not added to PDF
        </span>
      </div>
      {(accommodation || meals) && hotelOptions.length > 0 && (
        <div className="no-print flex flex-wrap items-center gap-2 border-b border-slate-100 px-5 py-3">
          <span className="mr-2 text-xs font-semibold text-slate-600">Accommodation Option</span>
          {hotelOptions.map((item) => (
            <Button
              key={item.key}
              size="sm"
              type="button"
              variant={item.key === option.key ? "default" : "outline"}
              onClick={() => setSelectedKey(item.key)}
            >
              {`Option ${item.key} – ${item.category || item.label || "Uncategorised"}`}
            </Button>
          ))}
        </div>
      )}
      <div className="grid grid-cols-1 gap-4 p-4 lg:grid-cols-2">
        <section className="rounded-lg border border-emerald-200 bg-emerald-50/20 p-4" data-testid="notes-inclusions-v25">
          <div className="mb-3 flex items-center gap-2 border-b border-emerald-200 pb-3">
            <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-700" />
            <h3 className="text-sm font-bold text-emerald-900">Inclusions</h3>
          </div>
          <BulletGroups groups={notes.included} />
        </section>
        <section className="rounded-lg border border-rose-200 bg-rose-50/20 p-4" data-testid="notes-exclusions-v25">
          <div className="mb-3 flex items-center gap-2 border-b border-rose-200 pb-3">
            <XCircle className="h-4 w-4 shrink-0 text-rose-700" />
            <h3 className="text-sm font-bold text-rose-900">Exclusions</h3>
          </div>
          <BulletGroups groups={notes.excluded} />
        </section>
      </div>
      <section className="mx-4 mb-4 rounded-lg border border-sky-200 bg-sky-50/20 p-4" data-testid="notes-optionals-v25">
        <div className="mb-3 flex items-center gap-2 border-b border-sky-200 pb-3">
          <PlusCircle className="h-4 w-4 shrink-0 text-sky-700" />
          <h3 className="text-sm font-bold text-sky-900">Optionals / Supplements</h3>
        </div>
        <BulletGroups groups={notes.optional} />
        {notes.review.length > 0 && (
          <div data-testid="notes-review-v25" className="mt-4 rounded-md border border-amber-300 bg-amber-50 p-3">
            <div className="flex items-center gap-2 text-xs font-semibold text-amber-950">
              <AlertTriangle className="h-4 w-4" /> Review Required Before Quotation
            </div>
            <ul className="mt-2 list-disc space-y-1 pl-5 text-xs text-amber-950">
              {notes.review.map((message) => <li key={message}>{message}</li>)}
            </ul>
          </div>
        )}
      </section>
      <p className="no-print px-5 pb-4 text-[11px] text-slate-500">
        This is a live-updating local preview. Nothing is saved to the quotation, database or PDF.
        Amounts appear only when derived from configured costing; review all optional supplements before sending.
      </p>

      {/* Final section: authoritative BOS Please Note wording for quotation type. */}
      <section className="mx-4 mb-5 rounded-lg border border-indigo-200 bg-indigo-50/20 p-4" data-testid="please-note-v26">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2 border-b border-indigo-200 pb-3">
          <h3 className="text-sm font-bold text-indigo-950">Please Note</h3>
          <span className="rounded-md border border-indigo-200 bg-white px-2 py-1 text-[11px] font-semibold text-indigo-800">
            {pleaseNote.kind}
          </span>
        </div>
        {draft.query_type === "Brochure" && (
          <div className="no-print mb-4 flex flex-wrap items-end gap-3 rounded-md border border-slate-200 bg-white p-3">
            <div>
              <div className="mb-1 text-xs font-semibold text-slate-700">Brochure audience (local preview only)</div>
              <div className="flex gap-2">
                <Button type="button" size="sm" variant={brochureAudience === "B2B" ? "default" : "outline"}
                  onClick={() => setBrochureAudienceOverride("B2B")}>B2B</Button>
                <Button type="button" size="sm" variant={brochureAudience === "B2C" ? "default" : "outline"}
                  onClick={() => setBrochureAudienceOverride("B2C")}>B2C</Button>
              </div>
            </div>
            {brochureAudience === "B2B" && (
              <div>
                <label htmlFor="brochure-note-commission" className="mb-1 block text-xs font-semibold text-slate-700">
                  Commission % (preview only)
                </label>
                <Input id="brochure-note-commission" type="number" min="0" max="100" step="0.01"
                  className="h-8 w-36" placeholder="Enter 0 or %"
                  value={brochureCommission} onChange={(event) => setBrochureCommission(event.target.value)} />
              </div>
            )}
          </div>
        )}
        <ul className="list-disc space-y-2 pl-5 text-sm leading-relaxed text-slate-800">
          {pleaseNote.bullets.map((item) => (
            <li key={`${item.label}:${item.text}`}>
              <span className="font-semibold">{item.label}:</span> {item.text}
            </li>
          ))}
        </ul>
        {pleaseNote.review.length > 0 && (
          <div className="mt-4 rounded-md border border-amber-300 bg-amber-50 p-3" data-testid="please-note-review-v26">
            <div className="flex items-center gap-2 text-xs font-semibold text-amber-950">
              <AlertTriangle className="h-4 w-4" /> Please Note — Review Required
            </div>
            <ul className="mt-2 list-disc space-y-1 pl-5 text-xs text-amber-950">
              {pleaseNote.review.map((line) => <li key={line}>{line}</li>)}
            </ul>
          </div>
        )}
        <p className="no-print mt-3 text-[11px] text-slate-500">
          Approved BOS wording. Local-only preview; not yet saved to the quotation or exported to PDF.
        </p>
      </section>
    </Card>
  );
}
