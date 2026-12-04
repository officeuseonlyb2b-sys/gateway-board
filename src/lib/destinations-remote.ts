// Shared Destinations master data (cities + tours) backed by the cloud
// database, mirrored into the existing local store so every downstream module
// (Routing From/To, Entrances, Guide, Activities, Meals) keeps working exactly
// as before. The database is the source of truth; the local store is a cache.
import { supabase } from "@/integrations/supabase/client";
import { db } from "@/lib/mock-store";
import { reportMasterSyncIssue } from "@/lib/masters-remote";
import { normalizeTourCode, tourCodeOf } from "@/lib/tour-master";
import { isVerifiedBulkMutationTarget } from "@/lib/bulk-mutation-gate";

type RemoteCity = { id: string; name: string };
type RemoteTour = { id: string; city_id: string; tour_code: string; title: string; description: string | null; updated_at: string; archived_at: string | null; archived_by: string | null; archived_reason: string | null };

let started = false;
let allowSeed = true;
let channel: ReturnType<typeof supabase.channel> | null = null;
let pulling: Promise<void> | null = null;
// A pre-archive LIVE database does not yet have archived_* columns. Recheck
// the full schema on every fresh browser session, never assume a legacy
// schema when the new archive feature has explicitly been enabled.
let legacyArchiveColumnsAbsent = false;

async function fetchAll(): Promise<{ cities: RemoteCity[]; tours: RemoteTour[]; hadAnyCityRows: boolean } | null> {
  const [cityResult, tourResult] = await Promise.all([
    supabase.from("destination_cities").select("*"),
    legacyArchiveColumnsAbsent && import.meta.env.VITE_ENABLE_DESTINATION_ARCHIVE !== "true"
      ? supabase.from("destination_tours").select("id,city_id,tour_code,title,description,updated_at")
      : supabase.from("destination_tours").select("id,city_id,tour_code,title,description,updated_at,archived_at,archived_by,archived_reason"),
  ]);

  let tourError = tourResult.error;
  let tours: RemoteTour[] = (tourResult.data ?? []).map((tour) => ({
    ...tour,
    archived_at: "archived_at" in tour ? (tour.archived_at as string | null) : null,
    archived_by: "archived_by" in tour ? (tour.archived_by as string | null) : null,
    archived_reason: "archived_reason" in tour ? (tour.archived_reason as string | null) : null,
  }));

  // Read-only legacy compatibility: never mask a missing migration for a
  // build that is explicitly configured to archive Tours.
  if (
    tourError &&
    import.meta.env.VITE_ENABLE_DESTINATION_ARCHIVE !== "true" &&
    (tourError.code === "42703" && /archived_(?:at|by|reason)/i.test(tourError.message))
  ) {
    const legacy = await supabase
      .from("destination_tours")
      .select("id,city_id,tour_code,title,description,updated_at");
    if (!legacy.error) {
      legacyArchiveColumnsAbsent = true;
      console.warn("[destinations] archive columns not installed; using read-only legacy Tour schema. Archive operations remain disabled.");
      tours = (legacy.data ?? []).map((tour) => ({
        ...tour,
        archived_at: null,
        archived_by: null,
        archived_reason: null,
      }));
      tourError = null;
    } else {
      tourError = legacy.error;
    }
  }

  if (cityResult.error || tourError) {
    const error = cityResult.error ?? tourError;
    reportMasterSyncIssue(
      `${error?.code ?? ""} ${error?.message ?? ""}`.toLowerCase().includes("row-level security") ||
        error?.code === "42501"
        ? "denied"
        : "error",
      error,
      "destinations",
    );
    return null;
  }
  // Retired City and Tour rows remain in PostgreSQL to preserve historical
  // aliases and foreign keys, but must NOT repopulate the active CRM cache.
  const allCities = (cityResult.data ?? []) as Array<RemoteCity & { retired_at?: string | null }>;
  const activeCities = allCities.filter((city) => !city.retired_at);
  const activeCityIds = new Set(activeCities.map((city) => city.id));
  return {
    cities: activeCities.map(({ id, name }) => ({ id, name })),
    tours: tours.filter((tour) => activeCityIds.has(tour.city_id)),
    hadAnyCityRows: allCities.length > 0,
  };
}

/** First run only: push existing local master data up so nothing is lost. */
async function seedRemoteFromLocal() {
  const local = db.get();
  if (!local.destination_cities.length) return;
  const { error: ce } = await supabase.from("destination_cities").upsert(
    local.destination_cities.map((c) => ({ id: c.id, name: c.name })),
    { onConflict: "id" },
  );
  if (ce) {
    console.error("[destinations] seed cities failed", ce);
    return;
  }
  if (local.destination_tours.length) {
    const { error: te } = await supabase.from("destination_tours").upsert(
      local.destination_tours.map((t) => ({
        id: t.id,
        city_id: t.city_id,
        tour_code: tourCodeOf(t),
        title: t.title,
        description: t.description ?? null,
      })),
      { onConflict: "id" },
    );
    if (te) console.error("[destinations] seed tours failed", te);
  }
}

/** Explicit operator action only; startup never calls this function. */
export async function initializeDestinationsFromLocal(): Promise<void> {
  if (!allowSeed) throw new Error("Only an authorised Super Admin can initialize the shared destination catalogue.");
  await seedRemoteFromLocal();
  await pullDestinations();
}

/** Reconcile the local cache with the database (adds, renames, deletes). */
export function pullDestinations(): Promise<void> {
  if (pulling) return pulling;
  pulling = (async () => {
    const remote = await fetchAll();
    if (!remote) return;

    if (!remote.hadAnyCityRows && db.get().destination_cities.length > 0) {
      console.warn("[destinations] remote catalogue is empty; startup will not seed browser-local destinations");
      reportMasterSyncIssue(
        "uninitialized",
        new Error("Staging destination catalogue not initialized. No browser-local destination data was uploaded."),
        "destinations",
      );
      return;
    }

    const local = db.get();

    // Cities
    const localCityById = new Map(local.destination_cities.map((c) => [c.id, c]));
    const remoteCityIds = new Set(remote.cities.map((c) => c.id));
    for (const rc of remote.cities) {
      const lc = localCityById.get(rc.id);
      if (!lc) db.addDestinationCity(rc.name, rc.id);
      else if (lc.name !== rc.name) db.renameDestinationCity(rc.id, rc.name);
    }
    for (const lc of local.destination_cities) {
      if (!remoteCityIds.has(lc.id)) db.deleteDestinationCity(lc.id);
    }

    // Tours
    const after = db.get();
    const localTourById = new Map(after.destination_tours.map((t) => [t.id, t]));
    const remoteTourIds = new Set(remote.tours.map((t) => t.id));
    for (const rt of remote.tours) {
      const lt = localTourById.get(rt.id);
      if (!lt) {
        db.addDestinationTour({
          city_id: rt.city_id,
          tour_code: rt.tour_code,
          title: rt.title,
          description: rt.description ?? undefined,
          forcedId: rt.id,
          updated_at: rt.updated_at,
          archived_at: rt.archived_at,
          archived_by: rt.archived_by,
          archived_reason: rt.archived_reason,
        });
      } else if (lt.title !== rt.title || lt.tour_code !== rt.tour_code || (lt.description ?? "") !== (rt.description ?? "") || lt.updated_at !== rt.updated_at || (lt.archived_at ?? null) !== rt.archived_at || (lt.archived_by ?? null) !== rt.archived_by || (lt.archived_reason ?? null) !== rt.archived_reason) {
        // The remote database enforces immutability. This local cache update only
        // hydrates a legacy browser record after the one-time SQL backfill.
        db.updateDestinationTour(rt.id, { tour_code: rt.tour_code, title: rt.title, description: rt.description ?? "", updated_at: rt.updated_at, archived_at: rt.archived_at, archived_by: rt.archived_by, archived_reason: rt.archived_reason });
      }
    }
    for (const lt of after.destination_tours) {
      if (!remoteTourIds.has(lt.id)) db.deleteDestinationTour(lt.id);
    }
  })().finally(() => {
    pulling = null;
  });
  return pulling;
}

/**
 * Start the shared sync: initial pull + a single realtime subscription for
 * INSERT/UPDATE/DELETE on both tables. Safe to call repeatedly.
 */
export function startDestinationsSync(options?: { readOnly?: boolean }): () => void {
  if (started) return () => {};
  started = true;
  allowSeed = options?.readOnly !== true;

  void pullDestinations();

  channel = supabase
    .channel("destinations-shared")
    .on("postgres_changes", { event: "*", schema: "public", table: "destination_cities" }, () => {
      void pullDestinations();
    })
    .on("postgres_changes", { event: "*", schema: "public", table: "destination_tours" }, () => {
      void pullDestinations();
    })
    .subscribe();

  return () => {
    if (channel) supabase.removeChannel(channel);
    channel = null;
    allowSeed = true;
    started = false;
  };
}

/** Write helpers — the UI calls these instead of writing to the local store. */
export const destinationsRemote = {
  async addCity(name: string) {
    const normalized = name.trim();
    if (!normalized) throw new Error("City name is required.");
    // The v4 retirement flag lives in app_master_state, and may be absent
    // from browser cache. Always use audited SQL as the source of truth.
    const { reactivateRetiredDestinationCity } = await import("@/lib/masters-remote");
    const existingId = await reactivateRetiredDestinationCity(normalized);
    if (existingId) return existingId;
    const id = `dc_${crypto.randomUUID()}`;
    const { error } = await supabase.from("destination_cities").insert({ id, name: name.trim() });
    if (error) throw new Error(error.message);
    await pullDestinations();
    return id;
  },
  async renameCity(id: string, name: string) {
    const { error } = await supabase
      .from("destination_cities")
      .update({ name: name.trim(), updated_at: new Date().toISOString() })
      .eq("id", id);
    if (error) throw new Error(error.message);
    await pullDestinations();
  },
  // Server restores and deletes archived Tours and cleans up the City atomically.
  async deleteCity(id: string, confirmation: string) {
    const { deleteDestinationWithArchivedTours } = await import("@/lib/masters-remote");
    return deleteDestinationWithArchivedTours({ cityId: id, confirmation });
  },
  async addTour(input: { city_id: string; tour_code: string; title: string; description?: string }) {
    const id = `dt_${crypto.randomUUID()}`;
    const { error } = await supabase.from("destination_tours").insert({
      id,
      city_id: input.city_id,
      tour_code: normalizeTourCode(input.tour_code),
      title: input.title.trim(),
      description: input.description?.trim() || null,
    });
    if (error) throw new Error(error.message);
    await pullDestinations();
    return id;
  },
  /** Staging-only activation path; requires the reviewed allocator migration. */
  async addTourWithGeneratedCode(input: { city_id: string; title: string; description?: string }) {
    const allocatorRpc = supabase.rpc.bind(supabase) as unknown as (
      name: string,
      args: Record<string, unknown>,
    ) => Promise<{ data: unknown; error: { message: string } | null }>;
    const { data, error } = await allocatorRpc("create_destination_tour_with_generated_code_v6", {
      p_city_id: input.city_id,
      p_title: input.title.trim(),
      p_description: input.description?.trim() || null,
    });
    if (error) throw new Error(error.message);
    await pullDestinations();
    return data as { id: string; tour_code: string };
  },
  async updateTour(id: string, patch: { tour_code?: string; title?: string; description?: string }) {
    const { error } = await supabase
      .from("destination_tours")
      .update({
        ...(patch.tour_code != null ? { tour_code: normalizeTourCode(patch.tour_code) } : {}),
        ...(patch.title != null ? { title: patch.title.trim() } : {}),
        ...(patch.description !== undefined
          ? { description: patch.description.trim() || null }
          : {}),
      })
      .eq("id", id);
    if (error) {
      if (error.code === "23505") throw new Error("Tour Code already exists or is reserved as a historical code.");
      if (error.code === "42501") throw new Error("Only an active linked Super Admin may change a Tour Code.");
      throw new Error(error.message);
    }
    await pullDestinations();
  },
  async bulkEditTours(input: {
    tourIds: string[];
    changeTitle: boolean;
    title: string | null;
    changeDescription: boolean;
    description: string | null;
    expectedUpdatedAt: Record<string, string>;
  }) {
    if (import.meta.env.VITE_ENABLE_DESTINATION_BULK_EDIT !== "true") {
      throw new Error("Destination Bulk Edit is disabled until this environment has been verified.");
    }
    if (!isVerifiedBulkMutationTarget()) {
      throw new Error("Destination Bulk Edit requires a verified isolated target or a staging build whose URL matches its approved target.");
    }
    const { data, error } = await supabase.rpc("bulk_edit_destination_tours", {
      p_tour_ids: input.tourIds,
      p_change_title: input.changeTitle,
      p_title: input.title,
      p_change_description: input.changeDescription,
      p_description: input.description,
      p_expected_updated_at: input.expectedUpdatedAt,
    });
    if (error) {
      if (error.message.includes("changed since preview")) {
        throw new Error("One or more tours changed since preview. Refresh and review the latest records.");
      }
      throw new Error(error.message);
    }
    const updatedTours = (data ?? []).map((tour) => ({
      ...tour,
      description: tour.description ?? undefined,
    }));
    await pullDestinations();
    return updatedTours;
  },
  async deleteTour(id: string) {
    const { error } = await supabase.from("destination_tours").delete().eq("id", id);
    if (error) throw new Error(error.message);
    await pullDestinations();
  },
};
