/**
 * A Brochure Costing PDF is not a Programme registry. Match its printed
 * itinerary against an EXISTING active CRM Cloud Programme and independently
 * validate the registry's route fingerprint before adopting its code/ID/name.
 *
 * PDF's three-page matrix often prints only Programme NAME, not code or ID.
 * Never trust name-only matches, invent a code or approve price data.
 */
import type { ItineraryRecord } from "@/lib/itineraries-store";
import type { SavedQuote } from "@/lib/quotes-store";
import type { SavedProgram, ProgramRoutingRow } from "@/lib/wizard/agents-store";
import type { CloudRouting } from "@/lib/crm-routing-registry";

import { programmeRoutingFingerprint } from "@/lib/programme-routing-identity";
import { splitPdfRouteCities } from "@/lib/pdf-routing-review";

export type SavedProgrammeVerification =
  | { status: "matched"; routing: CloudRouting; programme: SavedProgram; explanation: string }
  | { status: "ambiguous"; candidates: Array<{ code: string; name: string }>; explanation: string }
  | { status: "not-found"; explanation: string };

const tidy = (value: unknown) => String(value || "")
  .normalize("NFD").replace(/[\u0300-\u036f]/g, "")
  .trim().toLocaleLowerCase().replace(/\s+/g, " ");
const equals = (a: unknown,b: unknown) => Boolean(tidy(a)) && tidy(a) === tidy(b);
const consecutive = (values: string[]) =>
  values.filter((city, index) => Boolean(city) && (index === 0 || !equals(city, values[index - 1])));

function savedDayRoute(row: ProgramRoutingRow): string[] {
  const stops = row.to_cities?.length
    ? row.to_cities
    : [...(row.intermediate_cities || []), row.destination_city || ""];
  const route = consecutive([row.from_city || "", ...stops]);
  const final = row.destination_city || row.overnight_city || "";
  if (final && (!route.length || !equals(final,route.at(-1))))
    route.push(final);
  return route;
}

function isExactDayRoute(
  record: ItineraryRecord,
  candidate: Pick<CloudRouting,"nights"|"days"|"start_city"|"end_city"|"routing">,
): boolean {
  if (record.nights !== candidate.nights || record.daysCount !== candidate.days ||
    !equals(record.startCity,candidate.start_city) ||
    !equals(record.endCity,candidate.end_city) ||
    record.days.length !== candidate.days ||
    candidate.routing.length !== candidate.days) return false;
  const incoming = [...record.days].sort((a,b)=>a.day-b.day);
  const saved = [...candidate.routing].sort((a,b)=>a.day-b.day);
  return incoming.every((day,index)=>{
    const row=saved[index];
    if (day.day !== index+1 || row.day !== day.day) return false;
    const pdfStops=consecutive(splitPdfRouteCities(day.route || ""));
    const registryStops=savedDayRoute(row);
    if (!pdfStops.length || pdfStops.length!==registryStops.length ||
        !pdfStops.every((city,i)=>equals(city,registryStops[i]))) return false;
    const pdfStay=tidy(day.overnightCity);
    const masterStay=tidy(row.overnight_city);
    if(day.day < candidate.days) return Boolean(pdfStay) && pdfStay===masterStay;
    return !pdfStay && !masterStay;
  });
}

/**
 * Pure transformation: importing this module must never create a Supabase
 * client or invoke any network service during fixture/unit tests.
 */
export function savedProgrammeFromCloud(row: CloudRouting): SavedProgram {
  const cityList = [row.start_city,row.end_city,
    ...row.routing.flatMap((day) => [day.from_city || "", day.destination_city || "", day.overnight_city || ""])];
  return {
    id:row.programme_id,code:row.programme_code,name:row.programme_name,
    nights:row.nights,days:row.days,
    duration_label:row.nights + " Nights / " + row.days + " Days",
    routing_summary:[row.start_city,...row.routing.flatMap((day) =>
      day.to_cities?.length ? day.to_cities : [day.destination_city || ""]),row.end_city]
      .filter((city,index,values)=>city && (index===0 || city!==values[index-1])).join(" → "),
    routing:row.routing,cities:[...new Set(cityList.filter(Boolean))],
    categories:[],departure_city:row.start_city,ending_city:row.end_city,
    inclusions:[],exclusions:[],travel_modes:[],
    source:"Manual",status:row.active ? "Active" : "Archived",
    created_at:row.created_at,updated_at:row.updated_at,
  };
}

/** Local Programme candidates are HINTS ONLY until checked against CRM Cloud. */
export function findUnverifiedPdfProgrammeHints(
  record: ItineraryRecord,
  localProgrammes: readonly SavedProgram[],
  quotes: readonly SavedQuote[] = [],
): Array<{ id: string; code: string; name: string }> {
  if (!record.importIdentity?.startsWith("crm-pdf-review:")) return [];
  const query=record.importIdentity.slice("crm-pdf-review:".length).trim().toLocaleLowerCase();
  const byCode=new Map<string,{id:string;code:string;name:string}>();
  for(const programme of localProgrammes){
    if (programme.status !== "Active" || !programme.code?.trim() ||
        !equals(programme.name,record.title) || !programme.routing?.length) continue;
    const candidate={
      nights:programme.nights, days:programme.days,
      start_city:programme.departure_city || programme.routing[0]?.from_city || "",
      end_city:programme.ending_city || programme.routing.at(-1)?.destination_city || "",
      routing:programme.routing,
    };
    if(!isExactDayRoute(record,candidate))continue;
    // If a real query identifier was printed, it cannot contradict the saved
    // Brochure quote's Programme identity. Draft PDFs have no such identifier.
    if(query && !query.startsWith("draft-")){
      const quoteEvidence=quotes.filter(q =>
        [q.query_id,q.quote_number,q.display_number].some(x=>tidy(x)===query) &&
        q.draft_snapshot?.query_type === "Brochure");
      if(quoteEvidence.length &&
         !quoteEvidence.some(q=>q.brochure_source?.programme_id===programme.id))continue;
    }
    byCode.set(programme.code.trim().toUpperCase(),{id:programme.id,code:programme.code,name:programme.name});
  }
  return [...byCode.values()].sort((a,b)=>a.code.localeCompare(b.code));
}

export function verifyPdfAgainstCloudProgrammes(
  record: ItineraryRecord,
  cloudRoutings: readonly CloudRouting[],
  quotes: readonly SavedQuote[] = [],
): SavedProgrammeVerification {
  if(!record.importIdentity?.startsWith("crm-pdf-review:"))
    return {status:"not-found",explanation:"Only an imported CRM Brochure Costing PDF can be verified."};
  const query=record.importIdentity.slice("crm-pdf-review:".length).trim().toLocaleLowerCase();
  const candidates: Array<{routing:CloudRouting;programme:SavedProgram}>=[];
  const quoteEvidence=query && !query.startsWith("draft-")
    ? quotes.filter(q=>
        [q.query_id,q.quote_number,q.display_number].some(x=>tidy(x)===query) &&
        q.draft_snapshot?.query_type==="Brochure" &&
        q.brochure_source?.programme_id)
    : [];

  for(const row of cloudRoutings){
    if(!row.active || row.deleted_at || !row.programme_id || !row.programme_code ||
      !row.programme_name || !row.routing_fingerprint ||
      !equals(row.programme_name,record.title) ||
      (record.code?.trim() && !equals(record.code,row.programme_code)) ||
      !isExactDayRoute(record,row)) continue;
    const programme=savedProgrammeFromCloud(row);
    // Confirm actual saved routing content still agrees with the registry
    // checksum, not just the visible PDF route or its title.
    if(programmeRoutingFingerprint(programme)!==row.routing_fingerprint)continue;
    if(quoteEvidence.length && !quoteEvidence.some(q=>q.brochure_source?.programme_id===row.programme_id))
      continue;
    candidates.push({routing:row,programme});
  }
  if(candidates.length===1)
    return {status:"matched",...candidates[0],
      explanation:"Exact active CRM Cloud Programme verified: same name, duration, every day-wise transfer, overnight city and saved routing fingerprint. PDF prices remain unapproved."};
  if(candidates.length>1)
    return {status:"ambiguous",
      candidates:candidates.map(x=>({code:x.routing.programme_code,name:x.routing.programme_name})),
      explanation:"Multiple active saved Programmes match this PDF. Select the correct Programme in CRM; no identity was assigned automatically."};
  return {status:"not-found",
    explanation:"No unique active CRM Cloud Programme matched the PDF's printed name, complete day-wise routes, overnights and duration. A Brochure draft alone cannot prove a saved Programme identity."};
}
