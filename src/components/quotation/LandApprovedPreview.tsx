/** LOCAL PROTOTYPE v24 — Step 7 read-only approved text preview. */
import { Card } from "@/components/ui/card";
import { useDB } from "@/lib/mock-store";
import type { QuoteDraft } from "@/lib/wizard/types";
import { buildLandApprovedContent, type LandCopyItem } from "@/lib/wizard/land-approved-content";

const SECTIONS = ["Transport", "Miscellaneous", "Entrances", "Guides & Escorts", "Activities / Experiences", "Taxes"] as const;

function Items({ items }: { items: LandCopyItem[] }) {
  const used = SECTIONS.filter((section) => items.some((item) => item.section === section));
  if (!items.length) return <p className="text-sm text-slate-500">No verified services selected for this section yet.</p>;
  return (
    <div className="space-y-3">
      {used.map((section) => (
        <div key={section}>
          <h5 className="mb-1 text-xs font-semibold text-slate-800">{section}</h5>
          <ul className="list-disc space-y-1 pl-5 text-sm leading-relaxed text-slate-700">
            {items.filter((item) => item.section === section).map((item, index) => (
              <li key={`${section}-${index}-${item.text}`}>
                {item.text}
                {item.context && <span className="ml-1 text-[11px] text-slate-500">[{item.context}]</span>}
              </li>
            ))}
          </ul>
        </div>
      ))}
    </div>
  );
}

export function LandApprovedPreview({ draft }: { draft: QuoteDraft }) {
  const db = useDB();
  const approved = buildLandApprovedContent(draft, db);
  return (
    <Card data-testid="land-approved-copy-v24" className="overflow-hidden border-slate-200 bg-white">
      <div className="border-b border-slate-200 bg-slate-50 px-5 py-4">
        <h3 className="text-sm font-semibold text-slate-900">Automatic Price Sheet Wording · Land Part</h3>
        <p className="mt-1 text-xs text-slate-500">
          B2B / B2C / Brochure · Approved BOS templates · Local display-only preview, not saved to quotation or PDF.
        </p>
      </div>
      <div className="space-y-5 p-5">
        <section className="space-y-2">
          <h4 className="text-xs font-bold uppercase tracking-wide text-emerald-800">03 – Inclusions · Land Services</h4>
          <Items items={approved.included} />
        </section>
        <section className="space-y-2 border-t border-slate-100 pt-4">
          <h4 className="text-xs font-bold uppercase tracking-wide text-blue-800">02 – Optionals / Supplements · Land Services</h4>
          {approved.optional.length > 0 ? (
            <Items items={approved.optional} />
          ) : <p className="text-sm text-slate-500">No verified optional Land service selected.</p>}
          {approved.optional.length > 0 && (
            <p className="text-[11px] text-slate-500">
              Supplement amounts are not inferred from base master rates. Confirm the selling prices in the costing review before issuing a client quotation.
            </p>
          )}
        </section>
        <section className="space-y-2 border-t border-slate-100 pt-4">
          <h4 className="text-xs font-bold uppercase tracking-wide text-rose-800">04 – Exclusions · Land Services</h4>
          <ul className="list-disc space-y-1 pl-5 text-sm leading-relaxed text-slate-700">
            {approved.exclusions.map((line, index) => <li key={`${index}-${line}`}>{line}</li>)}
          </ul>
        </section>
        {approved.review.length > 0 && (
          <section data-testid="land-copy-review-v24" className="rounded-lg border border-amber-200 bg-amber-50/70 p-3">
            <h4 className="text-xs font-bold text-amber-950">Review Required · not claimed as included</h4>
            <ul className="mt-2 list-disc space-y-1 pl-4 text-xs leading-relaxed text-amber-950">
              {approved.review.map((warning, index) => <li key={`${index}-${warning}`}>{warning}</li>)}
            </ul>
          </section>
        )}
        <p className="text-[11px] text-slate-500">
          {approved.sourceStatus}. Source: BOS Price Sheet predefined content (02.4, 03.3–03.8, 04). This is not a final/PDF quotation output.
        </p>
      </div>
    </Card>
  );
}
