/**
 * A defensive localhost guard, not a database permission boundary.
 * Active in Vite dev on loopback when explicitly requested OR when pointing to the known LIVE CRM API.
 * Supabase Auth token refresh is permitted; CRM data mutations are blocked.
 */
export function isLocalCrmReadOnly(): boolean {
  return import.meta.env.DEV &&
    (import.meta.env.VITE_LOCAL_CRM_READONLY === "enabled" ||
     /^https?:\/\/crm-api\.enchantingmp\.com(?:\/|$)/i.test(import.meta.env.VITE_SUPABASE_URL || "")) &&
    typeof window !== "undefined" &&
    (window.location.hostname === "localhost" || window.location.hostname === "127.0.0.1");
}

export function localReadOnlyAllows(method: string, pathname: string): boolean {
  const verb = method.toUpperCase();
  if (verb === "GET" || verb === "HEAD" || verb === "OPTIONS") return true;
  // Only authentication/session endpoints, never REST table/RPC/Edge writes.
  if (verb === "POST" && /^\/auth\/v1\/(?:token|otp|verify|recover|logout)(?:\/|$)/.test(pathname)) return true;
  return false;
}
