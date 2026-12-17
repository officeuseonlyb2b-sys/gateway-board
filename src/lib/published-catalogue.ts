import type { ItineraryRecord } from "./itineraries-store";

type Price = { pax:number; hotel:string; option:string; vehicle:string; occupancy:string; from:string; till:string; amount:number; currency:string; route:string };
export type PublishedRow = {
  publication_state:"published"|"unpublished"|"deleted"; can_manage:boolean;
  id:string; programme_id:string; programme_code:string; itinerary_id:string; slug:string;
  current_revision:number; brochure_version_id:string; updated_at:string; prices:Price[];
  public_payload: Record<string, unknown>;
};
export type LibraryItem = ItineraryRecord & { remote?: PublishedRow };
const str = (v:unknown) => typeof v === "string" ? v : "";
const list = (v:unknown):unknown[] => Array.isArray(v) ? v : [];
const obj = (v:unknown) => (v && typeof v === "object" ? v : {}) as Record<string,unknown>;
const lines = (v:unknown) => list(v).map(x=>str(x) || str(obj(x).description) || str(obj(x).title)).filter(Boolean);

export function bannerUrlFor(row:PublishedRow) {
  const url = str(obj(obj(row.public_payload.media).banner).url);
  return /^https:\/\//i.test(url) ? url : "";
}

export function publishedCopy(row:PublishedRow): ItineraryRecord {
  const p = row.public_payload;
  const days = list(p.itineraries).map((value,index)=>{
    const d = obj(value);
    return {day:index+1,title:str(d.title),description:str(d.body) || str(d.description),
      route:str(d.route),cities:[],overnightCity:"",meals:str(d.meals),sightseeing:"",activities:"",hotelNotes:""};
  });
  return {
    id:row.itinerary_id, programmeId:row.programme_id, programmeCode:row.programme_code,
    programmeName:row.programme_code, code:str(p.code)||row.slug,title:str(p.title)||row.slug,
    brochureVersionId:row.brochure_version_id, contentVersion:Number(p.revision)||row.current_revision,
    routingFingerprint:row.prices[0]?.route, startCity:"",endCity:"",popular:false,groupOnly:false,
    route:str(p.routeRaw)||str(p.route),overview:str(p.overview),days,
    daysCount:Number(p.durationDays)||days.length,nights:typeof p.durationNights==="number"?p.durationNights:null,
    highlights:lines(p.highlights),inclusions:lines(p.inclusions),exclusions:lines(p.exclusions),
    facts:lines(p.facts),notes:lines(p.publicNotes),status:"Published",
    createdAt:row.updated_at,updatedAt:row.updated_at,createdBy:"Portal",updatedBy:"Portal",
    portalPublication:{packageId:row.id,revision:row.current_revision,url:"/packages/"+row.slug,status:"published",publishedAt:row.updated_at}
  };
}

export function libraryItems(rows:PublishedRow[], local:ItineraryRecord[]):LibraryItem[] {
  const live = new Map(rows.map(r=>[r.id,r]));
  const result:LibraryItem[] = Array.from(live.values(), remote=>({...publishedCopy(remote),remote}));
  for (const item of local) {
    const match = live.get(item.portalPublication?.packageId || "");
    if (match && match.publication_state==="deleted") continue;
    if (item.status==="Published" && match && item.id===match.itinerary_id && item.programmeId===match.programme_id) continue;
    if (item.portalPublication?.status==="published" || item.status==="Published") result.push(item);
  }
  return result;
}

export async function readCatalogue(page:(cursor:string|null)=>Promise<PublishedRow[]>) {
  const rows:PublishedRow[] = [];
  let cursor:string|null = null;
  for (;;) {
    const batch:PublishedRow[] = await page(cursor);
    if (!Array.isArray(batch)) throw new Error("Invalid portal catalogue");
    for (const row of batch) {
      if (!row?.id || (cursor && row.id<=cursor) || !row.public_payload || !Array.isArray(row.prices))
        throw new Error("Invalid portal package");
      cursor=row.id;
      rows.push(row);
    }
    if (batch.length<25) return rows;
  }
}

export function reviewRows(prices:Price[]) {
  const rows=new Map<string,{price:Price;cells:Map<string,number[]>}>();
  const names=new Set<string>();
  for (const p of prices) {
    const key=JSON.stringify([p.pax,p.hotel,p.option,p.vehicle,p.from,p.till,p.currency,p.route]);
    const row=rows.get(key) ?? {price:p,cells:new Map<string,number[]>()};
    const name=p.occupancy.replace(/ sharing$/i,"").trim() || "Other";
    names.add(name);
    row.cells.set(name,[...(row.cells.get(name)??[]),p.amount]);
    rows.set(key,row);
  }
  const rank=(name:string)=>["single","twin","double","triple","quad"].indexOf(name.toLowerCase());
  return {columns:[...names].sort((a,b)=>(rank(a)<0?99:rank(a))-(rank(b)<0?99:rank(b))),
    rows:[...rows.values()].sort((a,b)=>a.price.pax-b.price.pax || a.price.vehicle.localeCompare(b.price.vehicle) || String(a.price.option).localeCompare(String(b.price.option)))};
}
