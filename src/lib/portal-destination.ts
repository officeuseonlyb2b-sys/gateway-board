/**
 * Resolve an already published CRM package's customer-facing Portal URL.
 * It must NEVER infer that a draft is published or accept a redirect URL
 * supplied by a caller. Only the server-confirmed slug is used.
 *
 * Local development: CRM localhost:5173 -> Portal localhost:5174.
 * Staging/production: explicitly configure VITE_PUBLIC_PORTAL_ORIGIN.
 */
export type PublishedPortalReceipt = {
  status: "published";
  slug: string;
  url: string;
};

export function publishedPortalDestination(
  receipt: PublishedPortalReceipt,
  configuredPortalOrigin: string | undefined,
  currentCrmOrigin: string,
): string | null {
  if (!receipt || receipt.status !== "published" ||
      typeof receipt.slug !== "string" ||
      !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(receipt.slug) ||
      receipt.slug.length > 150 ||
      receipt.url !== "/packages/" + receipt.slug) {
    return null;
  }

  try {
    const crm = new URL(currentCrmOrigin);
    const local = ["localhost", "127.0.0.1", "[::1]"].includes(crm.hostname);
    let portalOrigin = configuredPortalOrigin?.trim() || "";
    if (!portalOrigin) {
      if (!local || !["http:", "https:"].includes(crm.protocol)) return null;
      portalOrigin = crm.protocol + "//" + crm.hostname + ":5174";
    }
    const portal = new URL(portalOrigin);
    const localPortal = ["localhost", "127.0.0.1", "[::1]"].includes(portal.hostname);
    if ((portal.protocol !== "https:" && !(local && localPortal && portal.protocol === "http:")) ||
        portal.username || portal.password ||
        portal.pathname !== "/" || portal.search || portal.hash) {
      return null;
    }
    return new URL("/packages/" + receipt.slug, portal.origin).href;
  } catch {
    return null;
  }
}
