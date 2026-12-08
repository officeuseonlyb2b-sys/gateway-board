/** Diagnose missing package price rows using exactly the local user's PDF.js fragments.
 * Read-only. Prints geometry for first pax row, and count of recognised final
 * per-person cells. No supplier costs, approvals, or CRM state modified.
 */
import { readFile } from "node:fs/promises";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import { parseBrochureCostingPdfFragments, type PdfQuoteFragment } from "../src/lib/itinerary-costing-pdf";
const file=process.argv[2];
if(!file)throw Error('Usage: npx tsx scripts/diagnose-pdf-matrix-geometry.ts "<actual PDF file>"');
const pdf=await readFile(file);
const doc=await getDocument({data:new Uint8Array(pdf),useSystemFonts:true,disableFontFace:true,isEvalSupported:false}).promise;
const fragments:PdfQuoteFragment[]=[];
try{
 for(let pageNo=1;pageNo<=doc.numPages;pageNo++){
  const page=await doc.getPage(pageNo),viewport=page.getViewport({scale:1}),items=await page.getTextContent();
  for(const item of items.items){
   if(!("str" in item)||!item.str?.trim())continue;
   fragments.push({page:pageNo,x:item.transform[4],y:viewport.height-item.transform[5],text:item.str});
  }
 }
 const page1=fragments.filter(f=>f.page===1);
 const pax=page1.filter(f=>f.x>=115&&f.x<133&&f.y>=126&&f.y<355);
 const singlePax=pax.filter(f=>/^\d{1,2}$/.test(f.text.trim()));
 const y=singlePax[0]?.y??131.4;
 const cols=[[348,370],[370,387.5],[387.5,406],[487,509],[509,527],[527,545],[627,648],[648,665],[665,684],[766,787],[787,805],[805,831]];
 const segment=(x1:number,x2:number)=>page1.filter(f=>f.x>=x1&&f.x<x2&&Math.abs(f.y-y)<2.8)
  .sort((a,b)=>a.x-b.x).map(f=>({x:Math.round(f.x*10)/10,y:Math.round(f.y*10)/10,t:f.text}));
 const money=(s:string)=>/^(?:₹|Rs\.?|INR|¤)?([\d,]+(?:\.\d{1,2})?)$/i.test(s.replace(/[\s\u00a0\u2007\u202f]+/g,""));
 let count=0;
 for(const row of singlePax){
  for(const [x1,x2] of cols){
   const joined=page1.filter(f=>f.x>=x1&&f.x<x2&&Math.abs(f.y-row.y)<2.8)
    .sort((a,b)=>a.x-b.x).map(f=>f.text).join(" ");
   if(money(joined))count++;
  }
 }
 console.log("DIAGNOSTIC pages=",doc.numPages,"page1 fragments=",page1.length);
 console.log("DIAGNOSTIC pax rows=",singlePax.length,"first pax=",singlePax.slice(0,3).map(f=>[f.x,f.y,f.text]));
 console.log("DIAGNOSTIC first vehicle=",segment(23,112));
 console.log("DIAGNOSTIC first package columns=",cols.map(([a,b],index)=>({column:index+1,items:segment(a,b)})));
 console.log("DIAGNOSTIC readable final selling cells=",count,"(expected 276)");
 const result=parseBrochureCostingPdfFragments(fragments,file);
 console.log("DIAGNOSTIC CRM parsed price entries=",(result.data.sourcePricing??[]).length,
 "Package=",(result.data.sourcePricing??[]).filter((p:unknown)=>Boolean(p&&typeof p==="object"&&"category" in p&&(p as {category:string}).category==="Package")).length);
}finally{await doc.destroy();}
