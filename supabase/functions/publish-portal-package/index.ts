import { clients, json, headers, requireActiveEmployee } from "../_shared/employee-auth.ts";
import { publicationContentHash, publicPayload, validationErrors, type PortalPublishInput } from "../_shared/portal-publication.ts";
import { authoritativeBrochureErrors, serverSnapshotHash } from "../_shared/portal-snapshot.ts";
Deno.serve(async (request) => { if (request.method === "OPTIONS") return new Response(null,{headers}); if (request.method !== "POST") return json({error:"Method not allowed"},405);
  const { admin } = clients();
  // Publishing is available to BOTH active linked Sales employees and Admins.
  // Independent Brochure pricing approval and immutable snapshot validation
  // remain mandatory below; callers can never approve their own snapshot.
  const actor = await requireActiveEmployee(request, admin);
  if (!actor) return json({error:"Active linked CRM employee required for Portal publication"},403);
  const user = { id: actor.id };
  const requested=await request.json() as { itinerary: Record<string,unknown>; approved_snapshot_id?: string; banner?: PortalPublishInput['banner'] }; if(!requested.approved_snapshot_id)return json({error:'An approved server-side snapshot is required'},422);
  const approved=await admin.from('portal_brochure_snapshots').select('*').eq('id',requested.approved_snapshot_id).eq('approval_state','Approved').maybeSingle(); if(approved.error||!approved.data)return json({error:'Approved snapshot not found'},404);
  const approvedPayloadHash=await serverSnapshotHash(admin,approved.data.approved_snapshot).catch(()=>null); if(!/^[a-f0-9]{64}$/.test(String(approved.data.snapshot_hash||''))||approvedPayloadHash!==approved.data.snapshot_hash)return json({error:'Approved snapshot integrity validation failed'},422);
  const versionRecord=await admin.from('brochure_versions').select('*').eq('id',approved.data.brochure_version_id).maybeSingle(); const authoritative=versionRecord.data?.snapshot as Record<string,unknown>|undefined; const authoritativeHash=authoritative&&await serverSnapshotHash(admin,authoritative); if(versionRecord.error||!versionRecord.data||!['Published','Ready for Review'].includes(versionRecord.data.status)||authoritativeBrochureErrors(authoritative||{}).length||authoritativeHash!==versionRecord.data.authoritative_snapshot_hash||authoritativeHash!==approved.data.authoritative_snapshot_hash||authoritativeHash!==approved.data.snapshot_hash||approvedPayloadHash!==authoritativeHash||versionRecord.data.programme_id!==approved.data.programme_id||versionRecord.data.version!==approved.data.version||versionRecord.data.route_fingerprint!==approved.data.route_fingerprint||versionRecord.data.source_quote_id!==approved.data.source_quote_id||versionRecord.data.source_quote_hash!==approved.data.source_quote_hash)return json({error:'Authoritative Brochure version validation failed'},422);
  const input={itinerary:requested.itinerary,brochure:authoritative,banner:requested.banner} as PortalPublishInput;
  const errors=validationErrors(input); if(errors.length || approved.data.programme_id!==input.itinerary.programmeId || approved.data.route_fingerprint!==input.itinerary.routingFingerprint || approved.data.brochure_version_id!==input.brochure.id)return json({error:"Validation failed",errors:[...errors,'Approved snapshot identity does not match this itinerary.']},422);
  // A public package code is a stable identity. Re-publishing the SAME saved
  // itinerary updates the existing row; publishing a second itinerary with the
  // same code must fail rather than creating a second live package/card.
  // This check is intentionally before Storage upload to avoid orphaned banners
  // on rejected duplicate submissions.
  const itineraryId = String(input.itinerary.itineraryId || "").trim();
  const stableSlug = String(input.itinerary.code || "").toLowerCase().trim().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  if (!itineraryId || !stableSlug) return json({error:"Saved itinerary ID and package code are required"},422);
  const [identityLookup, codeLookup] = await Promise.all([
    admin.from("portal_packages").select("id,current_revision,slug,itinerary_id,programme_id").eq("programme_id",input.itinerary.programmeId).eq("itinerary_id",itineraryId).maybeSingle(),
    admin.from("portal_packages").select("id,current_revision,slug,itinerary_id,programme_id").eq("slug",stableSlug).maybeSingle(),
  ]);
  if (identityLookup.error || codeLookup.error) return json({error:"Unable to verify existing Portal package identity; publication stopped without changes"},409);
  const existing = identityLookup;
  if (codeLookup.data && codeLookup.data.id !== existing.data?.id) {
    return json({error:"This package code is already live under another saved itinerary. Open Edit Live Package in CRM and republish that existing itinerary; no duplicate was created."},409);
  }
  if (existing.data && existing.data.slug !== stableSlug) {
    return json({error:"A live package code cannot be changed. Keep its original code and edit the existing package content."},409);
  }
  const banner=input.banner!; const bytes=Uint8Array.from(atob(banner.base64),c=>c.charCodeAt(0)); const path=`${String(input.itinerary.programmeId)}/${String(input.itinerary.id || input.itinerary.itineraryId)}/${crypto.randomUUID()}-${banner.name}`;
  const bucket="portal-package-banners-public"; const uploaded=await admin.storage.from(bucket).upload(path,bytes,{contentType:banner.contentType,upsert:false}); if(uploaded.error)return json({error:"Banner upload failed"},502);
  const version=crypto.randomUUID(); const baseUrl=Deno.env.get("SUPABASE_URL")!; const payload=publicPayload(input,{url:`${baseUrl}/storage/v1/object/public/${bucket}/${path}?v=${version}`,bucket,path,version}); const submittedOverview=String(input.itinerary.overview || "").trim();
  if (!submittedOverview || String(payload.overview || "").trim() !== submittedOverview)
    return json({error:"Submitted Overview did not survive public payload mapping; publication cancelled"},422);
  const contentHash=await publicationContentHash(payload);
  if (existing.data) { const prior=await admin.from("portal_package_revisions").select("revision").eq("package_id",existing.data.id).eq("content_hash",contentHash).maybeSingle(); if (prior.data) return json({packageId:existing.data.id,slug:existing.data.slug,version:prior.data.revision,url:`/packages/${existing.data.slug}`,status:"published"}); }
  const revision=existing.data ? existing.data.current_revision + 1 : 1; const row={id:existing.data?.id,programme_id:input.itinerary.programmeId,programme_code:input.itinerary.programmeCode,itinerary_id:input.itinerary.itineraryId,slug:existing.data?.slug || payload.slug,current_revision:revision,publication_state:"published",public_payload:payload,brochure_version_id:input.brochure.id,approved_snapshot_id:requested.approved_snapshot_id,banner_bucket:bucket,banner_path:path};
  const saved=await admin.from("portal_packages").upsert(row,{onConflict:"programme_id,itinerary_id"}).select("id,slug,current_revision").single(); if(saved.error)return json({error:"Publication write failed"},500);
  const scenarios=(input.brochure.scenarios as Array<Record<string,unknown>>).map((s)=>({package_id:saved.data.id,brochure_version_id:input.brochure.id,scenario_id:s.id,programme_id:input.brochure.programme_id,route_fingerprint:input.brochure.route_fingerprint,pax:s.pax,hotel_category:s.hotel_category,accommodation_option_id:s.accommodation_option_id,transport_variation_id:s.transport_variation_id || s.transport,transport_description:s.transport,occupancy:s.occupancy,validity_from:s.validity_from || input.brochure.validity_from,validity_till:s.validity_till || input.brochure.validity_till,selling_price_per_person:s.price_per_person,currency:s.currency || "INR"}));
  const prices=await admin.from("portal_package_prices").upsert(scenarios,{onConflict:"package_id,brochure_version_id,scenario_id"}); if(prices.error)return json({error:"Published price write failed"},500);
  await admin.from("portal_package_revisions").upsert({package_id:saved.data.id,revision,content_hash:contentHash,public_payload:payload,brochure_version_id:input.brochure.id,published_by:user.id},{onConflict:"package_id,content_hash"});
  const readback=await admin.from("portal_packages").select("id,slug,current_revision,publication_state,public_payload,banner_path").eq("id",saved.data.id).single();
  if(readback.error || !readback.data || readback.data.publication_state!=="published")
    return json({error:"Publication readback failed"},502);
  // Do not report success if the database contains the new revision but dropped
  // any published content. This checks the entire public payload (including the
  // Overview and exact Storage object path), not just the status flag.
  const savedPublicPayload=readback.data.public_payload as Record<string, unknown> | null;
  const savedHash=savedPublicPayload ? await publicationContentHash(savedPublicPayload).catch(()=>null) : null;
  if(savedHash!==contentHash || readback.data.banner_path!==path ||
     readback.data.current_revision!==revision ||
     String(savedPublicPayload?.overview || "").trim()!==submittedOverview)
    return json({error:"Portal saved a revision but its published Overview/banner/content failed authoritative readback. Stop and investigate; do not create a new package."},502);
  return json({packageId:readback.data.id,slug:readback.data.slug,version:readback.data.current_revision,url:`/packages/${readback.data.slug}`,status:"published"});
});
