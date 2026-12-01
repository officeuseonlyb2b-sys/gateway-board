import { supabasePublicConfig } from "@/integrations/supabase/client";

/**
 * Bulk writes are enabled only for the disposable local target, or for a
 * specifically configured staging build whose exact API URL matches. A feature
 * flag alone can never enable an arbitrary remote or production host.
 */
export function isVerifiedBulkMutationTarget(): boolean {
  try {
    const actual = new URL(supabasePublicConfig.url || "");
    if (actual.username || actual.password || actual.search || actual.hash) return false;

    const target = import.meta.env.VITE_BULK_MUTATION_TARGET;
    const hostname = actual.hostname.toLowerCase();
    if (target === "isolated-verified") {
      return hostname === "localhost" || hostname === "127.0.0.1" || hostname === "::1";
    }

    const approvedStaging = target === "staging-verified" &&
      import.meta.env.VITE_APP_ENVIRONMENT === "staging" &&
      import.meta.env.MODE === "staging" && hostname !== "crm-api.enchantingmp.com";
    // Live deletion is opt-in and additionally pinned to the exact configured
    // HTTPS API origin. A feature flag alone can never enable it.
    const approvedLive = target === "live-approved" &&
      import.meta.env.VITE_APP_ENVIRONMENT === "production" &&
      import.meta.env.MODE === "production" && hostname === "crm-api.enchantingmp.com";
    if ((!approvedStaging && !approvedLive) || actual.protocol !== "https:") return false;

    const expected = new URL(import.meta.env.VITE_BULK_MUTATION_EXPECTED_URL || "");
    if (expected.username || expected.password || expected.search || expected.hash) return false;
    const normalized = (url: URL) => `${url.origin}${url.pathname.replace(/\/+$/, "")}`;
    return normalized(actual) === normalized(expected);
  } catch {
    return false;
  }
}
