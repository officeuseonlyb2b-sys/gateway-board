import { supabasePublicConfig } from "@/integrations/supabase/client";

/**
 * Report the first failed public, build-time approval check. Never expose API
 * keys, JWTs, or any private connection settings in this diagnostic.
 */
function buildSetting(value: unknown): string {
  return typeof value === "string"
    ? value.trim().replace(/^(['"])(.*)\1$/, "$2").trim()
    : "";
}

export function getBulkMutationTargetFailureReason(): string | null {
  try {
    const actual = new URL(supabasePublicConfig.url || "");
    if (actual.username || actual.password || actual.search || actual.hash) {
      return "CRM API URL contains unexpected credentials, query parameters, or a fragment.";
    }

    const target = buildSetting(import.meta.env.VITE_BULK_MUTATION_TARGET);
    const appEnvironment = buildSetting(import.meta.env.VITE_APP_ENVIRONMENT);
    const hostname = actual.hostname.toLowerCase();

    if (target === "isolated-verified") {
      return hostname === "localhost" || hostname === "127.0.0.1" || hostname === "::1"
        ? null
        : "Isolated Delete approval requires a localhost API, not the live CRM.";
    }

    if (target !== "live-approved" && target !== "staging-verified") {
      return `VITE_BULK_MUTATION_TARGET is ${target || "(missing)"}; expected live-approved for the approved CRM.`;
    }

    if (target === "live-approved") {
      if (appEnvironment !== "production") {
        return `VITE_APP_ENVIRONMENT is ${appEnvironment || "(missing)"}; expected production.`;
      }
      if (hostname !== "crm-api.enchantingmp.com") {
        return "The configured CRM API host is not the approved live API host.";
      }
      // An explicitly approved live build is pinned by the environment,
      // target, exact HTTPS API URL, and independent feature flags. Vite MODE
      // describes the bundler invocation and is not an additional authority.
    } else {
      if (appEnvironment !== "staging" || import.meta.env.MODE !== "staging") {
        return "Approved staging mutations require staging environment and build mode.";
      }
      if (hostname === "crm-api.enchantingmp.com") {
        return "The live CRM API cannot be used with staging approval.";
      }
    }

    if (actual.protocol !== "https:") {
      return "Remote bulk mutations require an HTTPS CRM API.";
    }

    const expectedValue = buildSetting(import.meta.env.VITE_BULK_MUTATION_EXPECTED_URL);
    if (!expectedValue) {
      return "VITE_BULK_MUTATION_EXPECTED_URL is missing from the frontend build.";
    }

    const expected = new URL(expectedValue);
    if (expected.username || expected.password || expected.search || expected.hash || expected.protocol !== "https:") {
      return "The approved expected CRM API URL is malformed.";
    }

    const normalized = (url: URL) => `${url.origin}${url.pathname.replace(/\/+$/, "")}`;
    if (normalized(actual) !== normalized(expected)) {
      return "The frontend Supabase API URL differs from VITE_BULK_MUTATION_EXPECTED_URL.";
    }

    return null;
  } catch {
    return "The frontend CRM API URL or approved build URL is missing or invalid.";
  }
}

/** Allow writes only against a validated local test or explicitly pinned HTTPS target. */
export function isVerifiedBulkMutationTarget(): boolean {
  return getBulkMutationTargetFailureReason() === null;
}
