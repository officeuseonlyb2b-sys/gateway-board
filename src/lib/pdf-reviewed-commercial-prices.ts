import type { PdfQuoteFragment } from "@/lib/itinerary-costing-pdf";

/** Exact printed package selling rate; evidence for human review, never an approval. */
export type ReviewedPdfPrice = {
  source: "CRM Quotation Review PDF";
  category: "Package";
  item: string;
  priceBasis: string;
  sellingPrice: number;
  currency: "INR";
  verified: false;
  publishingEligible: false;
};
export type PdfCommercialPriceResult = {
  prices: ReviewedPdfPrice[];
  warnings: string[];
  matrixRows: number;
  expectedPrices: number;
};

type Line = { page: number; x: number; y: number; text: string };
const trim = (value: unknown) => String(value ?? "").replace(/\s+/g, " ").trim();

function lines(fragments: readonly PdfQuoteFragment[]): Line[] {
  const items = fragments.filter(f => trim(f.text))
    .sort((a, b) => a.page - b.page || a.y - b.y || a.x - b.x);
  const grouped: Array<{page:number; y:number; parts:PdfQuoteFragment[]}> = [];
  for (const item of items) {
    const current = grouped.at(-1);
    if (current && item.page === current.page && Math.abs(item.y - current.y) < 2.4)
      current.parts.push(item);
    else grouped.push({ page:item.page, y:item.y, parts:[item] });
  }
  return grouped.map(g => ({
    page:g.page, y:g.y, x:Math.min(...g.parts.map(f=>f.x)),
    text:trim(g.parts.sort((a,b)=>a.x-b.x).map(f=>f.text).join(" ")),
  }));
}
function cell(frags: readonly PdfQuoteFragment[], x1:number, x2:number, y:number, tol=2.9): string {
  return trim(frags.filter(f=>f.page===1 && f.x>=x1 && f.x<x2 && Math.abs(f.y-y)<tol)
    .sort((a,b)=>a.x-b.x).map(f=>f.text).join(" "));
}
function amount(value:string):number|null {
  // PDF.js can emit '₹' and '5,429' as separate fragments or one fragment.
  const t=trim(value).replace(/[\s\u00a0\u2007\u202f]+/g,"");
  const m=t.match(/^(?:₹|Rs\.?|INR)?(\d[\d,]*(?:\.\d{1,2})?)$/i);
  const n=m? Number(m[1].replace(/,/g,"")):NaN;
  return Number.isFinite(n)&&n>0?n:null;
}
const optionColumns = [
  { hotel:"Option A · Excellent Budget", cells:[[348,370],[370,387.5],[387.5,406]] },
  { hotel:"Option B · 3 Star", cells:[[487,509],[509,527],[527,545]] },
  { hotel:"Option C · 3 Star Deluxe", cells:[[627,648],[648,665],[665,684]] },
  { hotel:"Option D · 4 Star", cells:[[766,787],[787,805],[805,831]] },
] as const;

/**
 * A PDF review can have 23 vehicle/pax rows, but those rows are NOT a single
 * continuous 1–20 slab; preserve the exact vehicle for each pax.
 * Column coordinates are scoped to the recognized 3-page 842pt CRM print layout.
 */
export function extractReviewedPdfCommercialPrices(fragments: readonly PdfQuoteFragment[]):PdfCommercialPriceResult {
  const pageOne=fragments.filter(f=>f.page===1);
  const rendered=lines(pageOne);
  const matrix=rendered.find(x=>/Commercial\s+Package\s+Matrix/i.test(x.text));
  const land=rendered.find(x=>/Land\s+Services\s*—\s*Pricing/i.test(x.text));
  if (!matrix || !land || land.y<=matrix.y || land.y-matrix.y<100)
    return {prices:[],warnings:["Printed package-price matrix boundaries were not verified."],matrixRows:0,expectedPrices:0};
  const scope=pageOne.filter(f=>f.y>matrix.y && f.y<land.y);
  const dates=rendered.filter(x=>x.y>matrix.y && x.y<land.y)
    .map(x=>x.text.match(/Departures\s+(20\d{2}-\d\d-\d\d)\s*[–—-]\s*(20\d{2}-\d\d-\d\d)/i))
    .filter((m):m is RegExpMatchArray => Boolean(m));
  const periodKeys=[...new Set(dates.map(m=>m[1]+"|"+m[2]))];
  if (periodKeys.length!==1)
    return {prices:[],warnings:["Selling period could not be verified or has conflicting date ranges."],matrixRows:0,expectedPrices:0};
  const [start,end]=periodKeys[0].split("|");
  const paxCandidates=scope.filter(f=>f.x>=115&&f.x<133&&/^\d{1,2}$/.test(trim(f.text)))
    .sort((a,b)=>a.y-b.y);
  const prices:ReviewedPdfPrice[]=[];
  const warnings:string[]=[];
  let matrixRows=0;
  const ids=new Set<string>();
  for(const row of paxCandidates) {
    const pax=Number(trim(row.text));
    if (!Number.isInteger(pax)||pax<1||pax>99)continue;
    const vehicles=lines(scope.filter(f=>f.x>=22&&f.x<112&&f.y>=row.y-5.2&&f.y<=row.y+0.35))
      .map(x=>x.text).filter(s=>s&&!/Departures|^Transport Variations|^PAX$/i.test(s));
    const vehicle=vehicles.at(-1)||"";
    if(!vehicle || /₹|^[\d,\s]+$/.test(vehicle)) {
      warnings.push("Vehicle name could not be identified for "+pax+" pax row.");
      continue;
    }
    const id=vehicle.toLowerCase()+"|"+pax+"|"+row.y.toFixed(2);
    if(ids.has(id))continue;
    ids.add(id);
    matrixRows++;
    for(const option of optionColumns)for(const [index,bounds] of option.cells.entries()){
      const val=amount(cell(pageOne,bounds[0],bounds[1],row.y));
      if(val===null) {
        warnings.push("Unavailable or unreadable package selling rate: "+vehicle+
          " / "+pax+" pax / "+option.hotel+" / "+["Single","Double","Triple"][index]+".");
        continue;
      }
      prices.push({
        source:"CRM Quotation Review PDF",
        category:"Package",
        item:option.hotel+" · "+["Single","Double","Triple"][index],
        priceBasis:vehicle+" · "+pax+" pax · "+start+" to "+end+" · per person",
        sellingPrice:val,currency:"INR",verified:false,publishingEligible:false,
      });
    }
  }
  if(!matrixRows)warnings.push("No complete vehicle/pax rows could be identified.");
  const expectedPrices=matrixRows*12;
  if(prices.length!==expectedPrices)
    warnings.unshift("Partial package pricing: "+prices.length+" of "+expectedPrices+
      " printed price cells were read. Missing values must stay unavailable.");
  if(prices.length)
    warnings.unshift(prices.length+" draft package selling rates imported for review; NONE is approved.");
  return {prices,warnings:[...new Set(warnings)],matrixRows,expectedPrices};
}
