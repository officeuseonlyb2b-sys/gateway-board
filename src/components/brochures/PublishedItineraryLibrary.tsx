import { useEffect, useMemo, useState } from "react";
import { Link } from "@tanstack/react-router";
import { Eye, FileText, Pencil } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { getItineraryBanner, listItineraries, type ItineraryRecord } from "@/lib/itineraries-store";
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
  const [packages, setPackages] = useState<ItineraryRecord[]>([]);
  const [selected, setSelected] = useState<ItineraryRecord | null>(null);
  const [bannerUrl, setBannerUrl] = useState("");
  const [search, setSearch] = useState("");

  useEffect(() => {
    let active = true;
    const refresh = () => {
      void listItineraries()
        .then((items) => {
          if (active) setPackages(items.filter((item) => item.portalPublication?.status === "published" || item.status === "Published"));
        })
        .catch((error: unknown) => {
          if (active) toast.error(error instanceof Error ? error.message : "Could not load saved brochure itineraries.");
        });
    };
    refresh();
    window.addEventListener("focus", refresh);
    return () => { active = false; window.removeEventListener("focus", refresh); };
  }, []);

  useEffect(() => {
    let active = true;
    let objectUrl = "";
    setBannerUrl("");
    if (selected?.banner?.assetKey) {
      void getItineraryBanner(selected.banner.assetKey).then((file) => {
        if (!active || !file) return;
        objectUrl = URL.createObjectURL(file);
        setBannerUrl(objectUrl);
      }).catch(() => undefined);
    }
    return () => { active = false; if (objectUrl) URL.revokeObjectURL(objectUrl); };
  }, [selected?.id, selected?.banner?.assetKey]);

  const matching = useMemo(() => {
    const needle = search.trim().toLocaleLowerCase();
    return packages
      .filter((item) => !needle || [item.title, item.code, item.programmeName, item.route].join(" ").toLocaleLowerCase().includes(needle))
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }, [packages, search]);

  const previewPdf = async (item: ItineraryRecord) => {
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
            <h2 className="font-semibold">Published Itinerary Brochures</h2>
            <p className="text-xs text-muted-foreground">Preview and edit complete brochure content. Portal updates retain the same package ID.</p>
          </div>
          <Badge variant="secondary">{matching.length} packages</Badge>
        </div>
        <input
          className="mb-3 h-9 w-full rounded-md border border-input px-3 text-sm"
          placeholder="Search published packages, programme or code"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
        />
        {matching.length ? <div className="space-y-2">
          {matching.map((item) => (
            <div key={item.id} className="flex flex-wrap items-center justify-between gap-3 rounded-md border p-3 text-sm">
              <div className="min-w-0 flex-1">
                <div className="font-semibold">{item.title || item.programmeName || "Untitled brochure"}</div>
                <p className="text-xs text-muted-foreground">{item.code || item.programmeCode || "Code pending"} · {item.daysCount ?? item.days.length} Days / {item.nights ?? "?"} Nights · {item.programmeName}</p>
                <p className="mt-1 text-xs">{item.status === "Published" ? "Portal live" : "Portal live · unsent draft edits"}{item.portalPublication ? ` · Revision ${item.portalPublication.revision}` : ""}</p>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button size="sm" variant="outline" onClick={() => setSelected(item)}><Eye className="mr-1 h-4 w-4" />Details</Button>
                <Button size="sm" variant="outline" onClick={() => void previewPdf(item)}><FileText className="mr-1 h-4 w-4" />Preview PDF</Button>
                <Link to="/brochures/itineraries" search={{ itineraryId: item.id, view: "plan" } as never}>
                  <Button size="sm"><Pencil className="mr-1 h-4 w-4" />Edit</Button>
                </Link>
              </div>
            </div>
          ))}
        </div> : <p className="rounded-md border border-dashed p-4 text-sm text-muted-foreground">No published itinerary brochure is stored in this browser yet. Finalize and link a Brochure Costing, obtain independent approval, then Push to Portal.</p>}
        <p className="mt-2 text-[11px] text-muted-foreground">Entries are read from this browser's saved itinerary database. Viewing a brochure never publishes or changes pricing.</p>
      </Card>
      <Dialog open={Boolean(selected)} onOpenChange={(open) => { if (!open) setSelected(null); }}>
        <DialogContent className="max-h-[90vh] w-[95vw] max-w-4xl overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{selected?.title || "Saved itinerary brochure"}</DialogTitle>
            <DialogDescription>{selected?.code || selected?.programmeCode || ""} · Full saved itinerary preview</DialogDescription>
          </DialogHeader>
          {selected && <div className="space-y-4 text-sm">
            {bannerUrl && <img src={bannerUrl} alt={selected.title + " banner"} className="max-h-60 w-full rounded-md object-cover" />}
            <p><strong>Programme:</strong> {selected.programmeName}</p>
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
              <Button variant="outline" onClick={() => void previewPdf(selected)}>Preview Customer PDF</Button>
              <Link to="/brochures/itineraries" search={{ itineraryId: selected.id, view: "plan" } as never}>
                <Button onClick={() => setSelected(null)}>Edit Brochure</Button>
              </Link>
            </div>
          </div>}
        </DialogContent>
      </Dialog>
    </>
  );
}
