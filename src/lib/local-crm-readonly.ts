/**
 * Explicit local frontend preview against the existing CRM API.
 * It is NOT a separate authentication bypass or a backend permission boundary.
 * Never enable in deployed frontend builds; never allow a non-loopback origin.
 */
export const localCrmReadOnlyRequested = import.meta.env.VITE_LOCAL_CRM_READONLY === "enabled";

export function isLocalCrmReadOnly(): boolean {
  if (!localCrmReadOnlyRequested || !import.meta.env.DEV) return false;
  if (typeof window === "undefined") return false;
  return window.location.hostname === "localhost" || window.location.hostname === "127.0.0.1";
}

export function isAllowedLocalReadOnlyRequest(method: string, path: string): boolean {
  const verb = method.toUpperCase();
  if (verb === "GET" || verb === "HEAD" || verb === "OPTIONS") return true;
  // Supabase Auth token refresh/login/logout: these do not write CRM master data.
  if (verb === "POST" && (/^\/auth\/v1\/token(?:\/|$)/.test(path) || path === "/auth/v1/logout")) return true;
  return false;
}
