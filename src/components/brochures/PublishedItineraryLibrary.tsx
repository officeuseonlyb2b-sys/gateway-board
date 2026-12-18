import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "@tanstack/react-router";
import { Eye, FileText, Pencil } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { supabase } from "@/integrations/supabase/client";
import { reviewRows, libraryItems, readCatalogue, bannerUrlFor, publishedCopy, type LibraryItem, type PublishedRow } from "@/lib/published-catalogue";
import { addPortalDraft, saveItineraryBanner, getItineraryBanner, listItineraries, type ItineraryRecord } from "@/lib/itineraries-store";
import { createItineraryPdf } from "@/lib/itinerary-pdf";
import type { BrochureVersion } from "@/lib/brochures-store";
import type { SavedQuote } from "@/lib/quotes-store";

/** Full itinerary packages are separate from immutable commercial pricing versions.
 * Retain the saved itinerary ID for edits and all future Portal revisions. */
export function PublishedItineraryLibrary({
  brochures,
  quotes,
}: {
  brochures: BrochureVersion[];
  quotes: SavedQuote[];
}) {
  const navigate = useNavigate();
  const [local, setLocal] = useState<ItineraryRecord[]>([]);
  const [rows, setRows] = useState<PublishedRow[]>([]);
  const [state, setState] = useState<"loading"|"ready"|"offline">("loading");
  const [refreshKey, refresh] = useState(0);
  const packages = useMemo(()=>libraryItems(rows,local),[rows,local]);
  const [selected, setSelected] = useState<LibraryItem | null>(null);
  const [bannerUrl, setBannerUrl] = useState("");
  const [search, setSearch] = useState("");

  useEffect(() => {
    let active = true;
    setState("loading");
    setRows([]);
    void listItineraries().then(items=>{ if(active) setLocal(items); })
      .catch(()=>{ if(active) toast.error("Could not load local drafts."); });
    void readCatalogue(async after_id=>{
      const {data,error} = await supabase.rpc("crm_manageable_brochures" as never,{after_id} as never);
      if(error) throw error;
      return data as unknown as PublishedRow[];
    }).then(items=>{
      if(active) { setRows(items); setState("ready"); }
    }).catch(()=>{ if(active) setState("offline"); });
    const reload = () => refresh(k=>k+1);
    window.addEventListener("focus",reload);
    return () => { active=false; window.removeEventListener("focus",reload); };
  },[refreshKey]);

  const edit = async (item:LibraryItem,view:"plan"|"content"="plan") => {
    try {
      if(item.remote) {
        const row = item.remote;
        const existing = (await listItineraries()).find(r=>r.id===row.itinerary_id);
        if(existing) {
          if(existing.programmeId!==row.programme_id || existing.portalPublication?.packageId!==row.id ||
            existing.portalPublication.revision!==row.current_revision)
            return toast.error("A different local copy exists. Review it in Itinerary Master before editing.");
          if(existing.status!=="Published") toast.info("Opening your existing local draft.");
        } else {
          const draft = publishedCopy(row);
          if(!draft.id || !draft.days.length || !draft.route || !draft.routingFingerprint)
            return toast.error("Incomplete published data. Open the original itinerary to edit.");
          if(!window.confirm("Create an editable draft from public content? Review day details and recheck linked pricing and banner before publishing. Private costing fields are not restored.")) return;
          const url = bannerUrlFor(row);
          let restored = false;
          if(url) {
            try {
              const response = await fetch(url,{credentials:"omit",referrerPolicy:"no-referrer"});
              if(!response.ok) throw new Error();
              const file = await response.blob();
              if(!/^image\/(jpeg|png|webp)$/.test(file.type)) throw new Error();
              const assetKey = crypto.randomUUID();
              await saveItineraryBanner(assetKey,file);
              draft.banner={assetKey,name:"banner."+file.type.split("/")[1],type:file.type,size:file.size};
              restored=true;
            } catch { /* Keep the draft editable without a banner. */ }
          }
          if(!restored) toast.info("Re-upload the package banner before publishing.");
          await addPortalDraft({...draft,status:"Draft",updatedAt:new Date().toISOString()});
        }
      }
      setSelected(null);
      await navigate({to:"/brochures/itineraries",search:{itineraryId:item.id,view}});
    } catch { toast.error("Cannot open this draft. Refresh and check local storage."); }
  };

  useEffect(() => {
    let active = true;
    let objectUrl = "";
    setBannerUrl(selected?.remote ? bannerUrlFor(selected.remote) : "");
    if (selected?.banner?.assetKey) {
      void getItineraryBanner(selected.banner.assetKey).then((file) => {
        if (!active || !file) return;
        objectUrl = URL.createObjectURL(file);
        setBannerUrl(objectUrl);
      }).catch(() => undefined);
    }
    return () => { active = false; if (objectUrl) URL.revokeObjectURL(objectUrl); };
  }, [selected]);

  const [folder,setFolder]=useState("Active");
  const [busy,setBusy]=useState(false);
  const change=async(row:PublishedRow,operation:string)=>{
    const explanation:Record<string,string>={
      Publish:"Make the saved revision visible on the portal. Local edits will not be included.",
      Unpublish:"Hide this package from the portal. Keep the brochure and all rates in CRM.",
      Delete:"Remove from the portal and move to Trash. Rates and revision history are retained.",
      Restore:"Return to CRM as unpublished. Publish separately when ready."
    };
    if (busy || !window.confirm(operation+" "+row.programme_code+" · "+row.public_payload.title+"?\n"+explanation[operation])) return;
    setBusy(true);
    try {
      const {data,error}=await supabase.rpc("crm_change_brochure" as never,{
        pkg:row.id,expected_revision:row.current_revision,expected_state:row.publication_state,
        expected_update:row.updated_at,operation
      } as never);
      if(error || !data) throw new Error(error?.message || "No confirmation from server");
      toast.success(row.programme_code+" · "+String(data));
      setFolder(operation==="Delete"?"Trash":operation==="Publish"?"Live":"Unpublished");
      setSearch("");
    } catch(e){toast.error(e instanceof Error?e.message:"Refresh and check status before retrying.");}
    finally {setBusy(false);refresh(k=>k+1);}
  };
  const matching = useMemo(() => {
    const needle = search.trim().toLocaleLowerCase();
    return packages
      .filter(item=>folder==="Active"?item.remote?.publication_state!=="deleted":
        folder==="Local"?!item.remote:item.remote?.publication_state===({"Live":"published","Trash":"deleted","Unpublished":"unpublished"} as Record<string,string>)[folder])
      .filter((item) => !needle || [item.title, item.code, item.programmeName, item.route].join(" ").toLocaleLowerCase().includes(needle))
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }, [packages, search, folder]);

  const pdfSource = (item:LibraryItem) => !item.remote ? item : local.find(copy =>
    copy.id===item.id && copy.programmeId===item.programmeId && copy.status==="Published" &&
    copy.portalPublication?.packageId===item.remote?.id &&
    copy.portalPublication?.revision===item.remote?.current_revision);
  const previewPdf = async (entry: LibraryItem) => {
    const item = pdfSource(entry);
    if(!item) return toast.error("Original PDF source unavailable in this browser.");
    // Start tab creation synchronously to prevent browser popup blocking.
    const tab = window.open("about:blank", "_blank");
    if (!tab) return toast.error("Please allow popups to preview the brochure PDF.");
    try {
      const banner = item.banner ? await getItineraryBanner(item.banner.assetKey) : undefined;
      const brochure = brochures.find((version) => version.id === item.brochureVersionId);
      const quote = quotes.find((q) => q.id === item.costingQuoteId);
      const file = await createItineraryPdf(item, banner, { mode: "customer", brochure, quote });
      const url = URL.createObjectURL(file);
      tab.location.href = url;
      window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch (error) {
      tab.close();
      toast.error(error instanceof Error ? error.message : "Could not create brochure preview PDF.");
    }
  };

  return (
    <>
      <Card className="mb-4 p-4">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="font-semibold">Itinerary Brochures</h2>
            <p className="text-xs text-muted-foreground">{state==="ready" ? "Portal status and saved revisions · Local edits are separate." : state==="loading" ? "Checking Portal…" : "Portal unavailable. Local copies only. Live status unknown."}</p>
          </div>
          <Button variant="outline" size="sm" onClick={()=>refresh(k=>k+1)}>Refresh</Button>
          <Badge variant="secondary">{matching.length} entries</Badge>
        </div>
        <div className="mb-3 flex flex-wrap gap-2">{["Active","Live","Unpublished","Trash","Local"].map(name=><Button key={name} size="sm" variant={folder===name?"default":"outline"} onClick={()=>setFolder(name)}>{name}</Button>)}</div>
        <input
          className="mb-3 h-9 w-full rounded-md border border-input px-3 text-sm"
          placeholder="Search packages, programme or code"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
        />
        {matching.length ? <div className="space-y-2">
          {matching.map((item) => (
            <div key={item.remote?.id || "local-"+item.id} className="flex flex-wrap items-center justify-between gap-3 rounded-md border p-3 text-sm">
              <div className="min-w-0 flex-1">
                <div className="font-semibold">{item.title || item.programmeName || "Untitled brochure"}</div>
                <p className="text-xs text-muted-foreground">{item.code || item.programmeCode || "Code pending"} · {item.daysCount ?? item.days.length} Days / {item.nights ?? "?"} Nights · {item.programmeName}</p>
                <p className="mt-1 text-xs">{item.remote ? ({published:"Portal live",unpublished:"Unpublished",deleted:"In Trash"}[item.remote.publication_state]) : item.status==="Published" ? "Local copy · unverified" : "Local draft · unsent edits"}{item.portalPublication ? ` · Revision ${item.portalPublication.revision}` : ""}</p>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button size="sm" variant="outline" onClick={() => setSelected(item)}><Eye className="mr-1 h-4 w-4" />{item.remote ? "Preview & prices" : "Details"}</Button>
                {pdfSource(item) && <Button size="sm" variant="outline" onClick={() => void previewPdf(item)}><FileText className="mr-1 h-4 w-4" />Preview PDF</Button>}
                {(!item.remote || item.remote.publication_state==="published") && <Button size="sm" onClick={()=>void edit(item)}><Pencil className="mr-1 h-4 w-4" />Edit</Button>}
                {item.remote?.can_manage && (item.remote.publication_state==="deleted"?["Restore"]:[item.remote.publication_state==="published"?"Unpublish":"Publish","Delete"]).map(action=>
                  <Button key={action} disabled={busy} variant={action==="Delete"?"destructive":"outline"} size="sm" onClick={()=>void change(item.remote!,action)}>{action}</Button>)}
              </div>
            </div>
          ))}
        </div> : <p className="rounded-md border border-dashed p-4 text-sm text-muted-foreground">{state==="loading" ? "Loading…" : state==="offline" ? "Cannot confirm published packages. Retry Refresh." : "No matching brochures."}</p>}
        <p className="mt-2 text-[11px] text-muted-foreground">Viewing a brochure never publishes or changes pricing.</p>
      </Card>
      <Dialog open={Boolean(selected)} onOpenChange={(open) => { if (!open) setSelected(null); }}>
        <DialogContent className="max-h-[90vh] w-[95vw] max-w-6xl overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{selected?.title || "Saved itinerary brochure"}</DialogTitle>
            <DialogDescription>{selected?.code || selected?.programmeCode || ""} · Final Review</DialogDescription>
          </DialogHeader>
          {selected && <div className="space-y-4 text-sm">
            {selected.remote?.publication_state==="published" && <div className="flex flex-wrap gap-2"><Button size="sm" onClick={()=>void edit(selected,"content")}>Edit overview & banner</Button><Button variant="outline" size="sm" onClick={()=>void edit(selected)}>Edit day plan</Button></div>}
            {bannerUrl && <img src={bannerUrl} alt={selected.title + " banner"} className="max-h-60 w-full rounded-md object-cover" />}
            <p><strong>Programme:</strong> {selected.programmeName}</p>
            {selected.remote && <RateReview row={selected.remote} />}
            <p><strong>Route:</strong> {selected.route || "Not entered"}</p>
            <section><h3 className="font-semibold">Overview</h3><p className="whitespace-pre-wrap">{selected.overview || "Not added"}</p></section>
            <section>
              <h3 className="font-semibold">Day-wise itinerary</h3>
              {selected.days.map((day) => <div key={day.day} className="mt-2 rounded-md border p-3">
                <h4 className="font-semibold">Day {day.day} · {day.title || day.route}</h4>
                {day.route && <p className="text-xs text-muted-foreground">{day.route}</p>}
                {day.description && <p className="mt-2 whitespace-pre-wrap">{day.description}</p>}
                {day.sightseeing && <p className="mt-1 whitespace-pre-wrap"><strong>Sightseeing:</strong> {day.sightseeing}</p>}
                {day.activities && <p className="mt-1 whitespace-pre-wrap"><strong>Activities:</strong> {day.activities}</p>}
                {day.hotelNotes && <p className="mt-1 whitespace-pre-wrap"><strong>Stay:</strong> {day.hotelNotes}</p>}
                {day.meals && <p className="mt-1 text-xs">Meals: {day.meals}</p>}
              </div>)}
            </section>
            {(["highlights", "inclusions", "exclusions", "facts", "notes"] as const).map((key) => selected[key].length > 0 && (
              <section key={key}><h3 className="font-semibold capitalize">{key}</h3><ul className="list-disc space-y-1 pl-5">{selected[key].map((line, i) => <li key={i} className="whitespace-pre-wrap">{line}</li>)}</ul></section>
            ))}
            <div className="flex justify-end gap-2 border-t pt-3">
              {pdfSource(selected) && <Button variant="outline" onClick={() => void previewPdf(selected)}>Preview Customer PDF</Button>}
              {(!selected.remote || selected.remote.publication_state==="published") && <Button onClick={()=>void edit(selected)}>Edit Brochure</Button>}
            </div>
          </div>}
        </DialogContent>
      </Dialog>
    </>
  );
}

function RateReview({row}:{row:PublishedRow}) {
  const [filters,setFilters]=useState<Record<string,string>>({});
  const fields = {
    Pax:(p:PublishedRow["prices"][number])=>String(p.pax),
    Hotel:(p:PublishedRow["prices"][number])=>p.hotel+" ("+p.option+")",
    Vehicle:(p:PublishedRow["prices"][number])=>p.vehicle,
    Validity:(p:PublishedRow["prices"][number])=>p.from+" – "+p.till
  };
  const prices=row.prices.filter(p=>Object.entries(fields).every(([name,get])=>!filters[name]||filters[name]===get(p)));
  const {columns,rows}=reviewRows(prices);
  return <section className="min-w-0 space-y-3">
    <div className="flex flex-wrap justify-between gap-2"><h3 className="font-semibold">Selling price per person · Revision {row.current_revision}</h3>
    <span>{prices.length} of {row.prices.length} rates</span></div>
    <div className="flex flex-wrap items-end gap-2">{Object.entries(fields).map(([name,get])=>
      <label key={name} className="min-w-0 text-xs">{name}
        <select className="mt-1 block h-9 max-w-full rounded-md border bg-background px-2 sm:max-w-56" value={filters[name]||""} onChange={e=>setFilters({...filters,[name]:e.target.value})}>
          <option value="">All</option>{[...new Set(row.prices.map(get))].sort((a,b)=>a.localeCompare(b,"en",{numeric:true})).map(v=><option key={v}>{v}</option>)}
        </select>
      </label>)}
      <Button size="sm" variant="outline" onClick={()=>setFilters({})}>Reset</Button>
    </div>
    <div className="max-h-[42vh] overflow-auto rounded-lg border">
      <table className="w-full text-left text-xs tabular-nums">
        <thead className="sticky top-0 bg-slate-800 text-white"><tr>
          {["Pax","Vehicle","Hotel option","Validity",...columns].map((c,i)=><th key={i} className={i<4?"p-3":"p-3 text-right"}>{c}</th>)}
        </tr></thead>
        <tbody>{rows.map(({price:p,cells},i)=><tr key={i} className="border-b even:bg-slate-50 hover:bg-amber-50">
          <th className="p-3">{p.pax}</th><td className="p-3">{p.vehicle}</td><td className="p-3">{fields.Hotel(p)}</td>
          <td className="whitespace-nowrap p-3">{p.from}<br/>{p.till}</td>
          {columns.map(c=><td key={c} className="whitespace-nowrap p-3 text-right font-semibold text-emerald-800">
            {cells.get(c)?.map((amount,j)=><div key={j}>{p.currency==="INR"?"₹":p.currency+" "}{amount.toLocaleString("en-IN",{maximumFractionDigits:2})}</div>)??"—"}
          </td>)}</tr>)}</tbody>
      </table>
      {!rows.length && <p className="p-4">No matching prices. Reset filters to see all rates.</p>}
    </div>
    <p className="text-xs text-muted-foreground">Rates reflect the saved costing. Change prices in Brochure Costing and link the revised final version.</p>
  </section>;
}
