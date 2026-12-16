import { supabase } from "@/integrations/supabase/client";
import type { SavedProgram } from "@/lib/wizard/agents-store";
import type { ItineraryRecord } from "@/lib/itineraries-store";

export type CloudRouting = { programme_id: string; programme_code: string; programme_name: string; itinerary_id: string; nights: number; days: number; start_city: string; end_city: string; routing: SavedProgram["routing"]; routing_fingerprint: string; active: boolean; deleted_at?: string | null; created_at: string; updated_at: string };
export const toCloudProgramme = (row: CloudRouting): SavedProgram => ({ id: row.programme_id, code: row.programme_code, name: row.programme_name, nights: row.nights, days: row.days, duration_label: `${row.nights} Nights / ${row.days} Days`, routing_summary: [row.start_city, ...row.routing.flatMap((day) => day.to_cities?.length ? day.to_cities : [day.destination_city || ""]), row.end_city].filter((city, index, values) => city && (index === 0 || city !== values[index - 1])).join(" → "), routing: row.routing, cities: [...new Set([row.start_city, row.end_city, ...row.routing.flatMap((day) => [day.from_city || "", day.destination_city || "", day.overnight_city || ""])].filter(Boolean))], categories: [], departure_city: row.start_city, ending_city: row.end_city, travel_modes: [], inclusions: [], exclusions: [], source: "Manual", status: row.active ? "Active" : "Archived", created_at: row.created_at, updated_at: row.updated_at });
async function invoke(action: "list" | "sync" | "set_active" | "delete" | "restore", payload?: unknown) {
	const { data, error } = await supabase.functions.invoke("crm-routing-registry", {
		body: { action, ...(payload ? { payload } : {}) },
	});
	if (error) {
		const context = (error as Error & { context?: unknown }).context;
		const response = context instanceof Response ? context : undefined;
		let responseText = "";
		if (response) {
			try {
				responseText = await response.clone().text();
			} catch {
				// The SDK may already have consumed the body; fall back to its error text.
			}
		}
		let parsedBody: unknown = data;
		if (parsedBody == null && responseText) {
			try {
				parsedBody = JSON.parse(responseText) as unknown;
			} catch {
				parsedBody = undefined;
			}
		}
		const bodyMessage =
			parsedBody &&
			typeof parsedBody === "object" &&
			"error" in parsedBody &&
			typeof parsedBody.error === "string"
				? parsedBody.error
				: responseText.trim().slice(0, 1_000);
		const status = response?.status;
		const message = status
			? `CRM Cloud HTTP ${status}: ${bodyMessage || error.message || "Routing request failed."}`
			: bodyMessage || error.message || "CRM Cloud routing request failed.";
		const failure = new Error(message) as Error & { status?: number };
		if (status) failure.status = status;
		throw failure;
	}
	if (data?.error) throw new Error(data.error);
	return data;
}
export async function listCloudRoutings(includeInactive = false, includeDeleted = false): Promise<CloudRouting[]> { const data = await invoke("list", { includeInactive, includeDeleted }); return (data?.routings || []) as CloudRouting[]; }
export async function listCloudRoutingProgrammes(): Promise<SavedProgram[]> { return (await listCloudRoutings()).map(toCloudProgramme); }
export async function syncRoutingToCloud(record: ItineraryRecord, expectedUpdatedAt?: string, reuseConfirmed = false): Promise<CloudRouting> {
  const snapshot = record.routingSnapshot;
  if (!snapshot) throw new Error("A complete local routing snapshot is required before cloud sync.");
  const payload = { itineraryId: record.id, programmeId: snapshot.programmeId, programmeCode: snapshot.programmeCode, programmeName: snapshot.programmeName, nights: snapshot.nights, days: snapshot.daysCount, startCity: snapshot.startCity, endCity: snapshot.endCity, routing: snapshot.routing, routingFingerprint: snapshot.routingFingerprint, reuseConfirmed, expectedUpdatedAt };
  const data = await invoke("sync", payload);
  if (!data?.routing) throw new Error("CRM Cloud did not return a saved routing.");
  return data.routing as CloudRouting;
}
export async function setCloudRoutingActive(programmeId: string, active: boolean, expectedUpdatedAt: string): Promise<CloudRouting> { const data = await invoke("set_active", { programmeId, active, expectedUpdatedAt }); return data.routing as CloudRouting; }

/** Reversible delete: hide from the active catalogue while reserving identity and history. */
export async function deleteCloudRouting(programmeId: string, programmeCode: string, expectedUpdatedAt: string): Promise<CloudRouting> {
  const data = await invoke("delete", { programmeId, programmeCode, expectedUpdatedAt });
  if (!data?.routing?.deleted_at) throw new Error("CRM Cloud did not confirm the routing removal.");
  return data.routing as CloudRouting;
}
export async function restoreCloudRouting(programmeId: string, expectedUpdatedAt: string): Promise<CloudRouting> {
  const data = await invoke("restore", { programmeId, expectedUpdatedAt });
  if (!data?.routing || data.routing.deleted_at) throw new Error("CRM Cloud did not confirm the routing restoration.");
  return data.routing as CloudRouting;
}
