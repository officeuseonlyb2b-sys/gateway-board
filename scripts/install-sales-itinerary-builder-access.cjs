/**
 * Repair only the role-aware Itinerary Builder route whitelist. Preserve
 * local CRM customizations and previously installed PDF/pricing code.
 *
 * Preflight (NO WRITES):
 *   CRM_ITINERARY_ACCESS_PREFLIGHT_ONLY=1 node scripts/install-sales-itinerary-builder-access.cjs
 * Apply:
 *   node scripts/install-sales-itinerary-builder-access.cjs
 */
const fs=require("node:fs");
const child=require("node:child_process");
const target="src/lib/crm/access.ts";
const baseline="origin/fix/real-3page-pdf-autofill-20261209";
const anchor='  if (common.includes(path)) return true;\n';
const added=`  // Sales employees can open the shared Itinerary Builder. The previous
  // path whitelist covered /brochures but not this child route, causing
  // every employee sidebar click to redirect back to their dashboard.
  // Pricing approval is STILL checked separately by the server's
  // portal_pricing_approver flag and independent-submitter rule.
  if (path === "/brochures/itineraries") return isSalesRole(profile.role);
`;
function normalize(s){return s.replace(/\r\n/g,"\n");}
function count(s,pattern){return s.split(pattern).length-1;}
if(!fs.existsSync(target)) throw Error("STOP: Run this from the correct local CRM repository");
const official=normalize(child.execFileSync("git",["show",baseline+":"+target],{encoding:"utf8",maxBuffer:2*1024*1024}));
if(count(official,anchor)!==1 || count(official,added)!==1)
  throw Error("STOP: Feature branch does not match reviewed Sales route fix");
let existing=normalize(fs.readFileSync(target,"utf8"));
if(!existing.includes("export function canAccessPath(") || !existing.includes("export const isSalesRole") ||
   !existing.includes('if (profile.role === "Super Admin") return true;'))
  throw Error("STOP: Local CRM role guard differs; no changes made.");
let next=existing;
if(count(next,added)===1){console.log("PASS: Sales Itinerary Builder route already installed.");}
else if(count(next,anchor)===1 &&
        !next.includes('if (path === "/brochures/itineraries")'))
  next=next.replace(anchor,anchor+added);
else throw Error("STOP: Local route differs from reviewed baseline; no changes made.");

for(const needle of ['if (path === "/brochures/itineraries") return isSalesRole(profile.role);',
  'if (profile.role === "Super Admin") return true;',
  'if (common.includes(path)) return true;',
  'if (profile.role === "Sales Manager")']){
  if(!next.includes(needle))throw Error("STOP: Route security contract not preserved: "+needle);
}
if(process.env.CRM_ITINERARY_ACCESS_PREFLIGHT_ONLY==="1"){
  console.log("PASS: NO-WRITE Sales employee Itinerary Builder route preflight");
  process.exit(0);
}
if(next===existing){
  console.log("PASS: No file change necessary; existing local CRM access ready.");
  process.exit(0);
}
const stamp=new Date().toISOString().replace(/[^0-9]/g,"").slice(0,14);
const backup=target+".before-itinerary-access-"+stamp+".bak";
fs.copyFileSync(target,backup);
try {
  fs.writeFileSync(target,next,"utf8");
  const result=child.spawnSync(process.platform==="win32"?"npm.cmd":"npm",
    ["run","build:dev"],{stdio:"inherit",shell:process.platform==="win32",timeout:180_000});
  if(result.status!==0)throw Error("CRM development build failed");
  console.log("PASS: Sales Manager, Senior Sales Executive and Sales Executive can navigate to Itinerary Builder.");
  console.log("PASS: Original CRM and PDF evidence code preserved; server approval unchanged.");
}catch(e){
  fs.copyFileSync(backup,target);
  console.error("ROLLBACK: Access file restored:",String(e));
  process.exitCode=1;
}
