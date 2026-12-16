import {
  clients,
  json,
  headers,
  requireActiveEmployee,
} from "../_shared/employee-auth.ts";

const BUCKET = "crm-brochure-pdfs";
const MAX_BYTES = 52_428_800;

function validPdf(bytes: Uint8Array): boolean {
  if (bytes.length < 10 || bytes.length > MAX_BYTES) {
    return false;
  }

  const decoder = new TextDecoder();

  const header = decoder.decode(bytes.slice(0, 5));

  if (header !== "%PDF-") {
    return false;
  }

  const trailer = decoder.decode(
    bytes.slice(Math.max(0, bytes.length - 2048)),
  );

  return trailer.includes("%%EOF");
}

async function sha256(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new Uint8Array(bytes).buffer,
  );

  return Array.from(new Uint8Array(digest))
    .map((value) => value.toString(16).padStart(2, "0"))
    .join("");
}

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") {
    return new Response(null, { headers });
  }

  if (request.method !== "POST") {
    return json({ error: "Method not allowed" }, 405);
  }

  try {
    const { admin } = clients();

    const actor = await requireActiveEmployee(
      request,
      admin,
    );

    if (!actor) {
      return json({
        error: "Active linked CRM employee required",
      }, 403);
    }

    const contentLength = Number(
      request.headers.get("content-length") || "0",
    );

    if (contentLength > MAX_BYTES + 1_048_576) {
      return json({ error: "PDF exceeds upload limit" }, 413);
    }

    const contentType = request.headers.get("content-type") || "";

    if (!contentType.toLowerCase().startsWith("multipart/form-data")) {
      return json({
        error: "Multipart PDF upload required",
      }, 415);
    }

    const form = await request.formData();
    const file = form.get("file");

    if (!(file instanceof File)) {
      return json({ error: "PDF file required" }, 422);
    }

    if (file.size === 0 || file.size > MAX_BYTES) {
      return json({ error: "Invalid PDF file size" }, 413);
    }

    if (
      file.type &&
      file.type.toLowerCase() !== "application/pdf"
    ) {
      return json({ error: "Only PDF files are allowed" }, 415);
    }

    const bytes = new Uint8Array(await file.arrayBuffer());

    if (!validPdf(bytes)) {
      return json({
        error: "Invalid PDF signature or missing PDF trailer",
      }, 422);
    }

    const hash = await sha256(bytes);

    const sourceId = crypto.randomUUID();

    const storagePath =
      `reviewed-sources/${actor.id}/${sourceId}.pdf`;

    const uploaded = await admin.storage
      .from(BUCKET)
      .upload(storagePath, bytes, {
        contentType: "application/pdf",
        upsert: false,
      });

    if (uploaded.error) {
      return json({
        error: "Private PDF storage upload failed",
      }, 502);
    }

    const originalFilename = file.name
      .replace(/[\u0000-\u001f\u007f]/g, "")
      .trim()
      .slice(0, 255) || "uploaded.pdf";

    const saved = await admin
      .from("crm_reviewed_pdf_brochure_sources")
      .insert({
        id: sourceId,
        uploaded_by: actor.id,
        original_filename: originalFilename,
        storage_bucket: BUCKET,
        storage_path: storagePath,
        content_type: "application/pdf",
        file_size_bytes: bytes.length,
        sha256: hash,
        review_status: "Pending Review",
      })
      .select("id,review_status,created_at")
      .single();

    if (saved.error || !saved.data) {
      const cleanup = await admin.storage
        .from(BUCKET)
        .remove([storagePath]);

      if (cleanup.error) {
        console.error(
          "PDF storage cleanup failed:",
          sourceId,
          cleanup.error.message,
        );
      }

      console.error(
        "PDF source persistence failed:",
        saved.error?.message || "No record returned",
      );

      return json({
        error: "PDF source metadata persistence failed",
      }, 502);
    }

    return json({
      sourceId: saved.data.id,
      filename: originalFilename,
      size: bytes.length,
      sha256: hash,
      reviewStatus: saved.data.review_status,
      createdAt: saved.data.created_at,
    }, 201);

  } catch (error) {
    console.error(
      "Reviewed PDF upload error:",
      error instanceof Error ? error.message : "Unknown error",
    );

    return json({
      error: "Cannot process PDF source upload",
    }, 500);
  }
});
