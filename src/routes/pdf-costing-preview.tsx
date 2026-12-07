import { createFileRoute, notFound } from "@tanstack/react-router";
import { useState, type ChangeEvent } from "react";
import { FileUp, ShieldCheck, AlertTriangle } from "lucide-react";
import { parseBrochureCostingPdf, type PdfCostingDraft } from "@/lib/itinerary-costing-pdf";

/**
 * Development-only inspection route. It does NOT grant access to the protected
 * CRM Itinerary Builder, save records, invoke cloud endpoints, or publish.
 * No secrets or mock administrator session are necessary to inspect a PDF.
 */
export const Route = createFileRoute("/pdf-costing-preview")({
  ssr: false,
  beforeLoad: () => {
    if (!import.meta.env.DEV) throw notFound();
  },
  head: () => ({
    meta: [{ title: "Local PDF Costing Preview — MP Tourism CRM" }],
  }),
  component: LocalPdfCostingPreview,
});

function LocalPdfCostingPreview() {
  const [result, setResult] = useState<PdfCostingDraft | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  async function readFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = "";
    if (!file) return;
    setError("");
    setResult(null);
    setLoading(true);
    try {
      const output = await parseBrochureCostingPdf(await file.arrayBuffer(), file.name);
      setResult(output);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not read this PDF.");
    } finally {
      setLoading(false);
    }
  }

  const metadata = result
    ? [
        ["Programme", result.data.title || "Not found — enter manually"],
        ["Source reference", result.sourceQuery || "Not found"],
        ["Duration", `${result.data.nights ?? "—"} Nights / ${result.data.daysCount ?? "—"} Days`],
        ["Route", `${result.data.startCity || "—"} → ${result.data.endCity || "—"}`],
      ]
    : [];

  return (
    <main className="min-h-screen bg-slate-50 p-4 text-slate-800 md:p-8">
      <div className="mx-auto max-w-6xl space-y-5">
        <header className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold">Brochure Costing PDF — Local Import Preview</h1>
            <p className="mt-1 text-sm text-slate-600">
              Upload a CRM Final Quotation Review PDF to verify extracted package details.
            </p>
          </div>
          <span className="inline-flex items-center gap-2 rounded-full border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-xs font-semibold text-emerald-800">
            <ShieldCheck className="h-4 w-4" /> Development-only · No CRM login
          </span>
        </header>

        <section className="rounded-xl border bg-white p-5 shadow-sm">
          <h2 className="text-base font-semibold">Upload Brochure Costing PDF</h2>
          <p className="mt-1 text-xs text-slate-600">
            PDF text is processed locally in your browser. This preview does not save a record,
            connect to CRM Cloud, approve rates, or publish to the Portal.
          </p>
          <label className="mt-4 inline-flex cursor-pointer items-center gap-2 rounded-lg bg-slate-900 px-4 py-3 text-sm font-semibold text-white hover:bg-slate-700 focus-within:ring-2 focus-within:ring-blue-400">
            <FileUp className="h-4 w-4" />
            {loading ? "Reading PDF…" : "Upload PDF"}
            <input className="sr-only" aria-label="Upload Brochure Costing PDF" type="file" accept=".pdf,application/pdf" disabled={loading} onChange={(event) => void readFile(event)} />
          </label>
          <p className="mt-2 text-xs text-slate-500">Text-selectable PDF only · Max 15 MB</p>
          {error && <p role="alert" className="mt-4 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">{error}</p>}
        </section>

        {!result && !error && !loading && <div className="rounded-xl border border-dashed bg-white p-8 text-center text-sm text-slate-500">
          Your PDF extraction preview will appear here after upload.
        </div>}

        {result && (
          <>
            <section className="rounded-xl border bg-white p-5 shadow-sm">
              <h2 className="mb-3 text-base font-semibold">Extracted Package Details</h2>
              <p className="mb-4 text-xs text-slate-500">Source file: {result.fileName}</p>
              <dl className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
                {metadata.map(([label, value]) => (
                  <div key={label} className="rounded-lg border bg-slate-50 p-3">
                    <dt className="text-xs text-slate-500">{label}</dt>
                    <dd className="mt-1 break-words text-sm font-semibold">{value}</dd>
                  </div>
                ))}
              </dl>
            </section>

            <section className="overflow-hidden rounded-xl border bg-white shadow-sm">
              <div className="border-b px-5 py-4"><h2 className="font-semibold">Day-wise Routing ({result.data.days?.length ?? 0} days)</h2></div>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead className="bg-slate-100 text-xs text-slate-600"><tr>
                    <th className="p-3">Day</th><th className="p-3">Route / City</th><th className="p-3">Tour / Plan</th><th className="p-3">Meals</th><th className="p-3">Overnight</th>
                  </tr></thead>
                  <tbody>
                    {result.data.days?.map((day) => (
                      <tr key={day.day} className="border-t">
                        <td className="p-3 font-semibold">{day.day}</td>
                        <td className="p-3">{day.route || "Not found"}</td>
                        <td className="p-3">{day.title || "Not found"}</td>
                        <td className="p-3">{day.meals || "—"}</td>
                        <td className="p-3">{day.overnightCity || "—"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>

            <div className="grid gap-4 md:grid-cols-2">
              {([
                ["Inclusions", result.data.inclusions || []],
                ["Exclusions", result.data.exclusions || []],
                ["Optionals / Please Note", result.data.notes || []],
              ] as const).map(([title, items]) => (
                <section key={title} className="rounded-xl border bg-white p-5 shadow-sm">
                  <h2 className="font-semibold">{title} ({items.length})</h2>
                  <ul className="mt-3 list-disc space-y-2 pl-5 text-sm">
                    {items.length ? items.map((item, index) => <li key={index} className="break-words">{item}</li>) : <li className="text-slate-500">Not found in this PDF</li>}
                  </ul>
                </section>
              ))}
              <section className="rounded-xl border border-amber-200 bg-amber-50 p-5">
                <h2 className="flex items-center gap-2 font-semibold text-amber-950"><AlertTriangle className="h-4 w-4" /> Review Required ({result.warnings.length})</h2>
                <ul className="mt-3 list-disc space-y-2 pl-5 text-sm text-amber-950">
                  {result.warnings.map((warning, index) => <li key={index}>{warning}</li>)}
                </ul>
              </section>
            </div>
            <p className="text-xs text-slate-600">
              Extraction is for review only. Brochure selling prices and Portal publishing require a separate,
              server-verified finalized Brochure Costing with approved rate scenarios.
            </p>
          </>
        )}
      </div>
    </main>
  );
}
