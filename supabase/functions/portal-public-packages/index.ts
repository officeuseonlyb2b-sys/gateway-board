/**
 * Public, read-only published package catalog.
 * IMPORTANT: Route via Kong with its normal public API-key check. Never expose
 * the service role key. Pricing remains in authenticated portal-price-* APIs.
 */
import { clients } from "../_shared/employee-auth.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
  "Access-Control-Allow-Headers": "apikey, authorization, x-client-info, content-type",
  "Cache-Control": "no-store",
  "Vary": "Origin",
};

const respond = (value: unknown, status = 200) =>
  Response.json(value, { status, headers: corsHeaders });

type Payload = Record<string, unknown>;
const publicFields = [
  "schemaVersion", "code", "slug", "title", "durationDays", "durationNights",
  "nightsDerived", "routeRaw", "highlights", "itineraries", "inclusions",
  "exclusions", "facts", "publicNotes", "media", "status", "source",
  "reviewFlags", "pricingAvailability",
] as const;

function safePackage(raw: unknown): Payload | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const src = raw as Payload;
  if (src.status !== "published" || typeof src.slug !== "string" ||
      typeof src.code !== "string" || typeof src.title !== "string" ||
      !Array.isArray(src.itineraries)) return null;
  // Explicit public-only root projection. No price matrix, supplier costs,
  // markups, internal notes or approval records from the DB are selected.
  return Object.fromEntries(publicFields.filter((field) => field in src).map((field) => [field, src[field]]));
}

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: corsHeaders });
  if (request.method !== "GET") return respond({ error: "Method not allowed" }, 405);
  try {
    const url = new URL(request.url);
    const slug = (url.searchParams.get("slug") || "").trim().toLowerCase();
    const { admin } = clients();
    if (slug) {
      if (!/^[a-z0-9-]{1,150}$/.test(slug)) return respond({ error: "Invalid slug" }, 400);
      const result = await admin.from("portal_packages")
        .select("slug,public_payload")
        .eq("publication_state", "published")
        .eq("slug", slug).maybeSingle();
      if (result.error) {
        console.error("[portal-public-packages] lookup failure", result.error.code);
        return respond({ error: "Package lookup unavailable" }, 503);
      }
      if (!result.data) return respond({ error: "Not found" }, 404);
      const pkg = safePackage(result.data.public_payload);
      return pkg && pkg.slug === slug
        ? respond({ package: pkg })
        : respond({ error: "Not found" }, 404);
    }
    const offset = Math.max(0, Math.min(10000, Number.parseInt(url.searchParams.get("offset") || "0", 10) || 0));
    const limit = Math.max(1, Math.min(100, Number.parseInt(url.searchParams.get("limit") || "50", 10) || 50));
    const search = (url.searchParams.get("search") || "").trim().toLowerCase();
    if (search.length > 100) return respond({ error: "Search too long" }, 400);
    // The search filter is applied to vetted public fields, never hidden data.
    // Retrieve a bounded window; client can paginate forward using offset.
    const result = await admin.from("portal_packages")
      .select("slug,public_payload")
      .eq("publication_state", "published")
      .order("slug", { ascending: true })
      .range(offset, offset + limit - 1);
    if (result.error) {
      console.error("[portal-public-packages] list failure", result.error.code);
      return respond({ error: "Package listing unavailable" }, 503);
    }
    const packages = (result.data || [])
      .map((row) => safePackage(row.public_payload))
      .filter((pkg): pkg is Payload => !!pkg)
      .filter((pkg) => !search || [pkg.title, pkg.code, pkg.slug, pkg.routeRaw]
        .some((value) => typeof value === "string" && value.toLowerCase().includes(search)));
    return respond({ packages });
  } catch (error) {
    console.error("[portal-public-packages] unexpected error", error);
    return respond({ error: "Package service unavailable" }, 503);
  }
});
