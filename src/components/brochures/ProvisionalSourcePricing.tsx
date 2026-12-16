import { useMemo, useState } from "react";
import type { SourceReferencePackagePrice } from "@/lib/pdf-reference-package-prices";

const categories = [
  { option:"A", label:"Excellent Budget" },
  { option:"B", label:"3 Star" },
  { option:"C", label:"3 Star Deluxe" },
  { option:"D", label:"4 Star" },
] as const;
const occupancies = ["Single", "Double", "Triple", "Quad"] as const;
const money = (n:number) => "₹" + n.toLocaleString("en-IN");
export function ProvisionalSourcePricing({ prices }:{prices:unknown[] | undefined}) {
  const matched = useMemo(() => (prices || []).filter((item):item is SourceReferencePackagePrice => {
    if (!item || typeof item !== "object") return false;
    const r = item as Record<string,unknown>;
    return (r.source === "CRM Quotation Review PDF" || r.source === "CRM Saved Brochure Costing") && r.category === "Package" &&
      r.verified === false && r.publishingEligible === false &&
      typeof r.vehicle === "string" && typeof r.pax === "number" && Number.isInteger(r.pax) &&
      typeof r.option === "string" && typeof r.occupancy === "string" &&
      typeof r.sellingPrice === "number" && Number.isFinite(r.sellingPrice) && r.sellingPrice > 0;
  }),[prices]);
  // Two saved transport variations can carry the same vehicle display name.
  // Keep their stable IDs separate rather than silently showing the first price.
  const vehicles = useMemo(() => [...new Map(matched.map(row=>[
    [row.vehicle,row.transportVariationId || ""].join("|"),
    { key: [row.vehicle,row.transportVariationId || ""].join("|"), name: row.vehicle, variation: row.transportVariationId || "" },
  ])).values()], [matched]);
  const fromSavedCosting = matched.some(row => row.source === "CRM Saved Brochure Costing");
  const originalValidity = [...new Set(matched.filter(row=>row.validityFrom && row.validityTill).map(row=>`${row.validityFrom} – ${row.validityTill}`))];
  const [validity, setValidity] = useState("");
  const selectedValidity = originalValidity.includes(validity) ? validity : originalValidity[0] || "";
  const [vehicle, setVehicle] = useState("");
  const selectedVehicle = vehicles.find(item=>item.key===vehicle) || vehicles[0];
  const paxOptions = useMemo(() => [...new Set(matched.filter(row=>row.vehicle === selectedVehicle?.name && (row.transportVariationId || "") === (selectedVehicle?.variation || "")).map(row=>row.pax))].sort((a,b)=>a-b),[matched,selectedVehicle?.name,selectedVehicle?.variation]);
  const [pax, setPax] = useState("");
  const selectedPax = paxOptions.includes(Number(pax)) ? Number(pax) : paxOptions[0];
  if (!matched.length) return null;
  const matching = matched.filter(row=>row.vehicle===selectedVehicle?.name && (row.transportVariationId || "") === (selectedVehicle?.variation || "") && row.pax===selectedPax && (!originalValidity.length || `${row.validityFrom} – ${row.validityTill}`===selectedValidity));
  return (
    <section className="mt-3 rounded-lg border border-amber-300 bg-amber-50 p-3" data-source-pricing-review="unapproved">
      <h3 className="text-xs font-bold text-amber-950">{fromSavedCosting ? "Auto-linked Brochure Costing Prices — Review Only" : "Source Brochure Package Prices — Review Only"}</h3>
      <p className="mt-1 text-[11px] text-amber-900">{fromSavedCosting ? `${matched.length} package prices automatically read from this saved Brochure through the existing CRM costing preview. No PDF upload needed. Values reflect current saved selections and master rates; check any historical difference in the source costing. NOT an immutable approved Final price.` : `${matched.length} exact printed per-person prices from the original CRM Quotation Review PDF. NOT approved Final prices.`}</p>
      <div className="mt-3 grid gap-2 sm:grid-cols-2">
        <label className="text-[11px] font-semibold">Vehicle / Transport
          <select className="mt-1 block h-9 w-full rounded-md border border-amber-300 bg-white px-2 text-xs" value={selectedVehicle?.key || ""} onChange={event=>{setVehicle(event.target.value);setPax("");}} aria-label="Review source pricing by vehicle">
            {vehicles.map(option=><option key={option.key} value={option.key}>{option.name}{option.variation ? " · " + option.variation : ""}</option>)}
          </select>
        </label>
        <label className="text-[11px] font-semibold">Pax
          <select className="mt-1 block h-9 w-full rounded-md border border-amber-300 bg-white px-2 text-xs" value={String(selectedPax)} onChange={event=>setPax(event.target.value)} aria-label="Review source pricing by pax">
            {paxOptions.map(n=><option key={n} value={n}>{n} pax</option>)}
          </select>
        </label>
      </div>
      {originalValidity.length > 0 && <label className="mt-2 block text-[11px] font-semibold">Selling validity band
        <select className="mt-1 block h-9 w-full rounded-md border border-amber-300 bg-white px-2 text-xs" value={selectedValidity} onChange={event=>setValidity(event.target.value)} aria-label="Review saved costing validity band">
          {originalValidity.map(band=><option key={band} value={band}>{band}</option>)}
        </select>
      </label>}
      <div className="mt-3 overflow-x-auto rounded border bg-white">
        <table className="w-full min-w-[460px] border-collapse text-left text-[11px]">
          <thead className="bg-slate-100"><tr><th className="p-2">Hotel option</th><th className="p-2 text-right">Single PP</th><th className="p-2 text-right">Double PP</th><th className="p-2 text-right">Triple PP</th><th className="p-2 text-right">Quad PP</th></tr></thead>
          <tbody>{categories.map(category=><tr key={category.option} className="border-t">
            <td className="p-2 font-semibold">{category.option} · {matching.find(row=>row.option===category.option)?.hotelCategory || category.label}</td>
            {occupancies.map(sharing=>{
              const price = matching.find(row=>row.option===category.option&&row.occupancy===sharing);
              return <td key={sharing} className="p-2 text-right">{price ? money(price.sellingPrice) : "Not Available"}</td>;
            })}
          </tr>)}</tbody>
        </table>
      </div>
      <p className="mt-2 text-[11px] text-amber-900">Missing/zero combinations stay unavailable. This preview never authorises a Final price. Portal Push still requires verified pricing validity, exact immutable Final version and independent approval.</p>
    </section>
  );
}
