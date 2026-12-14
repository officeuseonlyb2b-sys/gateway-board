import { clients, json, headers, requireActiveEmployee } from "../_shared/employee-auth.ts";
import { publicationContentHash, publicPayload, validationErrors, type PortalPublishInput } from "../_shared/portal-publication.ts";
import { authoritativeBrochureErrors, serverSnapshotHash } from "../_shared/portal-snapshot.ts";
Deno.serve(async (request) => { if (request.method === "OPTIONS") return new Response(null,{headers}); if (request.method !== "POST") return json({error:"Method not allowed"},405);
  const { admin } = clients();
  const actor = await requireActiveEmployee(request, admin);
  if (!actor) return json({ error: "Active linked CRM Admin or Employee required" }, 403);

  let requested: {
    itinerary: Record<string, unknown>;
    approved_snapshot_id?: string;
    brochure_version_id?: string;
    direct_publish?: boolean;
    banner?: PortalPublishInput["banner"];
  };
  try { requested = await request.json(); }
  catch { return json({ error: "Invalid JSON request" }, 400); }
  const direct = requested.direct_publish === true;
  // Direct publication is explicitly selected. Never silently degrade an
  // attempted legacy approved publish into an unapproved request.
  if (direct && requested.approved_snapshot_id)
    return json({ error: "Choose direct publish OR approved snapshot, not both" }, 422);

  let approved: Record<string, unknown> | null = null;
  let brochureVersionId = requested.brochure_version_id;
  if (!direct) {
    if (!requested.approved_snapshot_id)
      return json({ error: "Approved server-side snapshot is required for legacy publication" }, 422);
    const found = await admin.from("portal_brochure_snapshots").select("*")
      .eq("id", requested.approved_snapshot_id).eq("approval_state", "Approved").maybeSingle();
    if (found.error || !found.data) return json({ error: "Approved snapshot not found" }, 404);
    approved = found.data as Record<string, unknown>;
    const approvedHash = await serverSnapshotHash(admin, approved.approved_snapshot as Record<string, unknown>).catch(() => null);
    if (!/^[a-f0-9]{64}$/.test(String(approved.snapshot_hash || "")) || approvedHash !== approved.snapshot_hash)
      return json({ error: "Approved snapshot integrity validation failed" }, 422);
    brochureVersionId = String(approved.brochure_version_id || "");
  }
  if (typeof brochureVersionId !== "string" || !brochureVersionId.trim())
    return json({ error: "Exact saved Brochure Version ID is required" }, 422);
  // The same immutable source identity, hash, validity and complete rate matrix
  // are checked for direct and legacy publication. No browser-supplied rates.
  const versionRecord = await admin.from("brochure_versions").select("*")
    .eq("id", brochureVersionId).maybeSingle();
  const version = versionRecord.data;
  const authoritative = version?.snapshot as Record<string, unknown> | undefined;
  const authoritativeHash = authoritative
    ? await serverSnapshotHash(admin, authoritative).catch(() => null) : null;
  if (
    versionRecord.error || !version || !authoritative ||
    !["Published", "Ready for Review"].includes(version.status) ||
    authoritativeBrochureErrors(authoritative).length ||
    authoritativeHash !== version.authoritative_snapshot_hash ||
    authoritative.id !== version.id ||
    authoritative.brochure_id !== version.brochure_id ||
    authoritative.programme_id !== version.programme_id ||
    authoritative.version !== version.version ||
    authoritative.route_fingerprint !== version.route_fingerprint ||
    authoritative.source_quote_id !== version.source_quote_id ||
    authoritative.source_quote_hash !== version.source_quote_hash
  ) return json({ error: "Authoritative Brochure version validation failed" }, 422);
  if (approved && (
    authoritativeHash !== approved.authoritative_snapshot_hash ||
    authoritativeHash !== approved.snapshot_hash ||
    approved.programme_id !== version.programme_id ||
    approved.version !== version.version ||
    approved.route_fingerprint !== version.route_fingerprint ||
    approved.source_quote_id !== version.source_quote_id ||
    approved.source_quote_hash !== version.source_quote_hash
  )) return json({ error: "Approved snapshot and saved Brochure version do not match" }, 422);
  const input={itinerary:requested.itinerary,brochure:authoritative,banner:requested.banner} as PortalPublishInput;
  const errors=validationErrors(input); if (errors.length || (approved && (approved.programme_id !== input.itinerary.programmeId || approved.route_fingerprint !== input.itinerary.routingFingerprint || approved.brochure_version_id !== input.brochure.id))) return json({error:"Validation failed",errors},422);
  const banner=input.banner!; const bytes=Uint8Array.from(atob(banner.base64),c=>c.charCodeAt(0)); const path=`${String(input.itinerary.programmeId)}/${String(input.itinerary.id || input.itinerary.itineraryId)}/${crypto.randomUUID()}-${banner.name}`;
  const bucket="portal-package-banners-public"; const uploaded=await admin.storage.from(bucket).upload(path,bytes,{contentType:banner.contentType,upsert:false}); if(uploaded.error)return json({error:"Banner upload failed"},502);
  const bannerVersion=crypto.randomUUID(); const baseUrl=Deno.env.get("SUPABASE_URL")!; const payload=publicPayload(input,{url:`${baseUrl}/storage/v1/object/public/${bucket}/${path}?v=${bannerVersion}`,bucket,path,version:bannerVersion}); const contentHash=await publicationContentHash(payload);
  const itineraryId = String(input.itinerary.itineraryId || "").trim();
  const stableSlug = String(input.itinerary.code || "").toLowerCase().trim()
    .replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  if (!itineraryId || !stableSlug) return json({error:"Saved itinerary ID and package code are required"},422);
  // Same programme + itinerary updates the existing package; a code owned
  // by a DIFFERENT itinerary can never be silently overwritten or duplicated.
  const [existing, codeLookup] = await Promise.all([
    admin.from("portal_packages").select("id,current_revision,slug,itinerary_id,programme_id")
      .eq("programme_id",input.itinerary.programmeId).eq("itinerary_id",itineraryId).maybeSingle(),
    admin.from("portal_packages").select("id,current_revision,slug,itinerary_id,programme_id")
      .eq("slug",stableSlug).maybeSingle(),
  ]);
  if (existing.error || codeLookup.error) return json({error:"Publication identity lookup failed"},409);
  if (codeLookup.data && codeLookup.data.id !== existing.data?.id)
    return json({error:"Package code already belongs to another saved itinerary. Edit that live package; no duplicate was created."},409);
  if (existing.data && existing.data.slug !== stableSlug)
    return json({error:"Live package code cannot change when updating; keep the original code."},409);
  if (existing.data) { const prior=await admin.from("portal_package_revisions").select("revision").eq("package_id",existing.data.id).eq("content_hash",contentHash).maybeSingle(); if (prior.data) return json({packageId:existing.data.id,slug:existing.data.slug,version:prior.data.revision,url:`/packages/${existing.data.slug}`,status:"published"}); }
  const revision=existing.data ? existing.data.current_revision + 1 : 1; const row={id:existing.data?.id,programme_id:input.itinerary.programmeId,programme_code:input.itinerary.programmeCode,itinerary_id:input.itinerary.itineraryId,slug:existing.data?.slug || payload.slug,current_revision:revision,publication_state:"published",public_payload:payload,brochure_version_id:input.brochure.id,approved_snapshot_id:direct ? null : requested.approved_snapshot_id,banner_bucket:bucket,banner_path:path};
  const saved=await admin.from("portal_packages").upsert(row,{onConflict:"programme_id,itinerary_id"}).select("id,slug,current_revision").single(); if(saved.error)return json({error:"Publication write failed"},500);
  const scenarios=(input.brochure.scenarios as Array<Record<string,unknown>>).map((s)=>({package_id:saved.data.id,brochure_version_id:input.brochure.id,scenario_id:s.id,programme_id:input.brochure.programme_id,route_fingerprint:input.brochure.route_fingerprint,pax:s.pax,hotel_category:s.hotel_category,accommodation_option_id:s.accommodation_option_id,transport_variation_id:s.transport_variation_id || s.transport,transport_description:s.transport,occupancy:s.occupancy,validity_from:s.validity_from || input.brochure.validity_from,validity_till:s.validity_till || input.brochure.validity_till,selling_price_per_person:s.price_per_person,currency:s.currency || "INR"}));
  const prices=await admin.from("portal_package_prices").upsert(scenarios,{onConflict:"package_id,brochure_version_id,scenario_id"}); if(prices.error)return json({error:"Published price write failed"},500);
  await admin.from("portal_package_revisions").upsert({package_id:saved.data.id,revision,content_hash:contentHash,public_payload:payload,brochure_version_id:input.brochure.id,published_by:actor.id},{onConflict:"package_id,content_hash"});
  const readback=await admin.from("portal_packages").select("id,slug,current_revision,publication_state").eq("id",saved.data.id).single(); if(readback.error || readback.data.publication_state!=="published")return json({error:"Publication readback failed"},502);
  return json({packageId:readback.data.id,slug:readback.data.slug,version:readback.data.current_revision,url:`/packages/${readback.data.slug}`,status:"published"});
});
