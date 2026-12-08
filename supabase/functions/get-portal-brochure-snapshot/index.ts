import { clients, json, headers, requireActiveEmployee } from '../_shared/employee-auth.ts';

/** Deliberately uses the service role after checking the caller. Snapshot tables have no browser RLS policy. */
Deno.serve(async (request) => {
  if (request.method === 'OPTIONS') return new Response(null, { headers });
  if (request.method !== 'POST') return json({ error: 'Method not allowed' }, 405);
  const { admin } = clients(); const actor = await requireActiveEmployee(request, admin);
  if (!actor) return json({ error: 'Active linked CRM employee required' }, 403);
  const { snapshotId } = await request.json();
  if (!snapshotId) return json({ error: 'Snapshot ID is required' }, 422);
  const found = await admin.from('portal_brochure_snapshots').select('id,version,approval_state,submitted_at,approved_at,approved_snapshot,snapshot_hash,submitted_by,verification_method,attestation_reference,reviewer_remarks').eq('id', snapshotId).maybeSingle();
  if (found.error || !found.data) return json({ error: 'Snapshot not found' }, 404);
  const row = found.data;
  if (row.submitted_by !== actor.id && actor.employee.portal_pricing_approver !== true) return json({ error: 'Not authorised to inspect this private pricing snapshot' }, 403);
  let pdfSource: {sha256:string; downloadUrl:string; filename:string} | undefined;
  const source = row.approved_snapshot as Record<string,unknown>;
  if (String(source?.source_quote_id || "").startsWith("pdf:sha256:")) {
    const linked = await admin.from("crm_reviewed_pdf_brochure_sources")
      .select("source_sha256,storage_bucket,storage_path,source_filename")
      .eq("brochure_version_id",source.id).maybeSingle();
    if (linked.error || !linked.data ||
        source.source_quote_hash !== linked.data.source_sha256 ||
        source.source_quote_id !== "pdf:sha256:" + linked.data.source_sha256)
      return json({error:"Reviewed PDF original evidence is missing or does not match the approved snapshot"},422);
    const signed = await admin.storage.from(linked.data.storage_bucket)
      .createSignedUrl(linked.data.storage_path,900);
    if (signed.error || !signed.data?.signedUrl)
      return json({error:"Private original PDF evidence is temporarily unavailable"},502);
    pdfSource={sha256:linked.data.source_sha256,downloadUrl:signed.data.signedUrl,filename:linked.data.source_filename};
  }
  return json({ pdfSource, snapshot: { id: row.id, version: row.version, status: row.approval_state, submittedAt: row.submitted_at, approvedAt: row.approved_at, snapshot: { ...row.approved_snapshot, snapshotHash: row.snapshot_hash, submittedBy: row.submitted_by, verificationMethod: row.verification_method, attestationReference: row.attestation_reference, reviewerRemarks: row.reviewer_remarks } } });
});
