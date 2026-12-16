import { supabase } from "@/integrations/supabase/client";
import type { ItineraryRecord } from "@/lib/itineraries-store";

type PdfSource = NonNullable<ItineraryRecord["pdfSource"]>;

const MAX_PDF_BYTES = 52_428_800;

export async function uploadReviewedBrochurePdf(
  file: File,
): Promise<PdfSource> {
  if (!file || file.size === 0 || file.size > MAX_PDF_BYTES) {
    throw new Error("Select a PDF within the 50 MiB limit.");
  }

  if (file.type && file.type.toLowerCase() !== "application/pdf") {
    throw new Error("Only PDF files are supported.");
  }

  const form = new FormData();
  form.append("file", file, file.name);

  const { data, error } = await supabase.functions.invoke<
    PdfSource & { error?: string }
  >("upload-reviewed-brochure-pdf", {
    body: form,
  });

  if (error) {
    throw new Error(
      "CRM PDF upload failed: " +
      (error.message || "Server request failed.")
    );
  }

  if (data?.error) {
    throw new Error(data.error);
  }

  if (
    !data?.sourceId ||
    !data.filename ||
    !data.sha256 ||
    !data.createdAt ||
    data.reviewStatus !== "Pending Review"
  ) {
    throw new Error("CRM server did not confirm PDF persistence.");
  }

  return {
    sourceId: data.sourceId,
    filename: data.filename,
    size: data.size,
    sha256: data.sha256,
    reviewStatus: data.reviewStatus,
    createdAt: data.createdAt,
  };
}