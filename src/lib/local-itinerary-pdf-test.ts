/**
 * Explicit, local-browser-only preview of the REAL Itinerary Builder.
 * This feature must never grant CRM authority, call remote endpoints, or
 * silently enter production. Run with VITE_LOCAL_PDF_BUILDER=enabled and
 * no Supabase environment settings.
 */
export function isLocalItineraryPdfTest(): boolean {
  if (!import.meta.env.DEV || import.meta.env.VITE_LOCAL_PDF_BUILDER !== "enabled") return false;
  if (import.meta.env.VITE_SUPABASE_URL || import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY) return false;
  if (typeof window === "undefined") return false;
  return window.location.hostname === "localhost" || window.location.hostname === "127.0.0.1";
}

export const LOCAL_ITINERARY_PDF_TEST_PATH = "/brochures/itineraries" as const;
