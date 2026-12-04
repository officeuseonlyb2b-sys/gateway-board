// Real browser integration test. Every write is scoped to the named disposable local DB.
// The runner restores app_master_state, auth credentials, fixture rows, and audit rows.
import assert from "node:assert/strict";
import { createHmac, randomBytes } from "node:crypto";
import { spawnSync } from "node:child_process";
import { chromium } from "../.employee-validation/node_modules/playwright-core/index.mjs";

const DB = "crm_bulk_browser_20261201_copilot_01";
const CONTAINER = "emp-tourcode-isolated-pg";
const APP = "http://127.0.0.1:8080";
const API = "http://127.0.0.1:54430";
const suffix = randomBytes(4).toString("hex");
const cityId = `dc_bui_${suffix}`;
const cityName = `Bulk UI Test ${suffix}`;
const tourIds = [`dt_bui_${suffix}_1`, `dt_bui_${suffix}_2`];
const tourCodes = [`BUI${suffix.toUpperCase()}01`, `BUI${suffix.toUpperCase()}02`];
const originalTitles = [`Bulk UI Tour ${suffix} One`, `Bulk UI Tour ${suffix} Two`];
const entranceIds = [`entrance_bui_${suffix}_1`, `entrance_bui_${suffix}_2`];
const guideIds = [`guide_bui_${suffix}_1`, `guide_bui_${suffix}_2`];
const activityIds = [`activity_bui_${suffix}_1`, `activity_bui_${suffix}_2`];
const activityNames = [`Bulk UI Activity ${suffix} One`, `Bulk UI Activity ${suffix} Two`];
const quoteId = `quote-bui-${suffix}`;
const startedAt = new Date().toISOString();
const passed = [];
let browser;
let page;
let admin;
let masterSnapshot;
let auditBaseline;
let testStarted = false;

function run(command, args, input) {
  const result = spawnSync(command, args, {
    input,
    encoding: "utf8",
    maxBuffer: 20 * 1024 * 1024,
    windowsHide: true,
  });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(`${command} failed (${result.status}): ${(result.stderr || result.stdout || "").trim()}`);
  }
  return result.stdout.trim();
}

function psql(sql) {
  return run("docker", [
    "exec", CONTAINER, "psql", "-U", "supabase_admin", "-d", DB,
    "-X", "-qAt", "-v", "ON_ERROR_STOP=1", "-c", sql,
  ]);
}

function writeSql(sql) {
  return run("docker", [
    "exec", "-i", CONTAINER, "psql", "-U", "supabase_admin", "-d", DB,
    "-X", "-q", "-v", "ON_ERROR_STOP=1",
  ], sql);
}

function literal(value) {
  if (value === null || value === undefined) return "NULL";
  return `'${String(value).replaceAll("'", "''")}'`;
}

function containerEnv(name) {
  const inspected = JSON.parse(run("docker", ["inspect", name]))[0];
  return Object.fromEntries((inspected.Config.Env ?? []).map((entry) => {
    const index = entry.indexOf("=");
    return [entry.slice(0, index), entry.slice(index + 1)];
  }));
}

function jwt(role, secret, issuer) {
  const b64 = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const now = Math.floor(Date.now() / 1000);
  const head = b64({ alg: "HS256", typ: "JWT" });
  const body = b64({
    iss: issuer,
    role,
    aud: "authenticated",
    iat: now,
    exp: now + 300,
  });
  const signature = createHmac("sha256", secret).update(`${head}.${body}`).digest("base64url");
  return `${head}.${body}.${signature}`;
}

async function adminSetPassword(userId, password, anonKey, serviceKey) {
  const response = await fetch(`${API}/auth/v1/admin/users/${userId}`, {
    method: "PUT",
    headers: {
      apikey: anonKey,
      authorization: `Bearer ${serviceKey}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({ password }),
  });
  if (!response.ok) {
    const body = (await response.text()).slice(0, 500);
    throw new Error(`Local Auth password reset failed (${response.status}): ${body}`);
  }
}

async function selectCity(name) {
  const city = page.getByRole("button", { name: new RegExp(name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")) }).first();
  await city.waitFor({ state: "visible" });
  await city.click();
}

async function selectRows(labels) {
  for (const label of labels) {
    const checkbox = page.getByRole("checkbox", { name: `Select ${label}`, exact: true });
    await checkbox.waitFor({ state: "visible" });
    await checkbox.click();
  }
}

async function waitForStableMasterRevision() {
  let previous = "";
  let stableReads = 0;
  for (let attempt = 0; attempt < 15; attempt += 1) {
    const revision = psql("SELECT rev FROM public.app_master_state WHERE id='shared'");
    if (revision === previous) stableReads += 1;
    else stableReads = 0;
    if (stableReads >= 3) return;
    previous = revision;
    await page.waitForTimeout(350);
  }
  throw new Error("Shared master revision did not settle after the local destination refresh.");
}

async function submitEdit(dialog, fieldId, value) {
  await dialog.locator(`#${fieldId}-apply`).click();
  await dialog.locator(`#${fieldId}`).fill(String(value));
  await dialog.getByRole("button", { name: "Confirm & Apply", exact: true }).click();
  const status = dialog.getByRole("status");
  await status.waitFor({ state: "visible" });
  assert.match(await status.innerText(), /Database confirmed 2 updated record\(s\)\./);
  await dialog.getByRole("button", { name: "Done", exact: true }).click();
}

async function deleteSelected(scopeLabel) {
  const dialog = page.getByRole("dialog");
  await dialog.waitFor({ state: "visible" });
  assert.match(await dialog.innerText(), /Dependency preview/);
  assert.match(await dialog.innerText(), /database rechecks Super Admin authorization/i);
  await dialog.getByRole("button", { name: "Delete Selected", exact: true }).click();
  const status = dialog.getByRole("status");
  await status.waitFor({ state: "visible" });
  assert.match(await status.innerText(), /Database confirmed 1 deleted record\(s\)\./);
  assert.match(await status.innerText(), /Pre-delete backup is retained in audit record #\d+/);
  await dialog.getByRole("button", { name: "Done", exact: true }).click();
  passed.push(`${scopeLabel}: Delete Selected + visible audit confirmation`);
}

async function deleteAll(buttonName, scopeLabel) {
  await page.getByRole("button", { name: buttonName, exact: true }).click();
  const dialog = page.getByRole("dialog");
  await dialog.waitFor({ state: "visible" });
  assert.match(await dialog.innerText(), /Confirm Delete All in Scope/);
  assert.match(await dialog.innerText(), /Dependency preview/);
  assert.match(await dialog.innerText(), /full pre-delete backup/i);
  const confirmation = await dialog.locator('label[for="bulk-delete-confirmation"] code').innerText();
  const deleteButton = dialog.getByRole("button", { name: "Delete All in Scope", exact: true });
  assert.equal(await deleteButton.isDisabled(), true, `${scopeLabel}: blank confirmation must be disabled`);
  await dialog.locator("#bulk-delete-confirmation").fill("wrong confirmation");
  assert.equal(await deleteButton.isDisabled(), true, `${scopeLabel}: mismatched confirmation must be disabled`);
  await dialog.locator("#bulk-delete-confirmation").fill(confirmation);
  assert.equal(await deleteButton.isDisabled(), false, `${scopeLabel}: exact confirmation should enable Delete All`);
  await deleteButton.click();
  const status = dialog.getByRole("status");
  await status.waitFor({ state: "visible" });
  assert.match(await status.innerText(), /Database confirmed 1 deleted record\(s\)\./);
  assert.match(await status.innerText(), /Pre-delete backup is retained in audit record #\d+/);
  await dialog.getByRole("button", { name: "Done", exact: true }).click();
  passed.push(`${scopeLabel}: Delete All exact-phrase safeguard + audit confirmation`);
}

function restoreDatabase() {
  if (!testStarted || !masterSnapshot || !admin || !auditBaseline) return;
  const ids = [...tourIds, ...entranceIds, ...guideIds, ...activityIds];
  const idArray = `ARRAY[${ids.map(literal).join(",")}]::text[]`;
  const tourArray = `ARRAY[${tourIds.map(literal).join(",")}]::text[]`;
  const cleanup = `
BEGIN;
DELETE FROM public.destination_tour_bulk_audit WHERE audit_id > ${Number(auditBaseline.tourEdit)};
DELETE FROM public.costing_master_bulk_audit WHERE audit_id > ${Number(auditBaseline.masterEdit)};
DELETE FROM public.costing_master_bulk_delete_audit WHERE audit_id > ${Number(auditBaseline.masterDelete)};
DO $cleanup$
DECLARE item record;
BEGIN
  FOR item IN
    SELECT c.relname AS table_name,a.attname AS column_name
    FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
    JOIN pg_attribute a ON a.attrelid=c.oid
    WHERE n.nspname='public' AND c.relname LIKE 'destination_tour_code%'
      AND a.attname IN ('tour_id','destination_tour_id') AND a.attnum>0
      AND NOT a.attisdropped AND c.relkind IN ('r','p')
  LOOP
    EXECUTE format('DELETE FROM public.%I WHERE %I = ANY($1)', item.table_name, item.column_name) USING ${tourArray};
  END LOOP;
END $cleanup$;
DELETE FROM public.destination_tours WHERE id = ANY(${tourArray});
DELETE FROM public.destination_cities WHERE id = ${literal(cityId)};
UPDATE public.app_master_state SET
  data = ${literal(JSON.stringify(masterSnapshot.data))}::jsonb,
  rev = ${literal(masterSnapshot.rev)},
  updated_by = ${masterSnapshot.updated_by == null ? "NULL" : `${literal(masterSnapshot.updated_by)}::uuid`},
  updated_at = ${masterSnapshot.updated_at == null ? "NULL" : `${literal(masterSnapshot.updated_at)}::timestamptz`}
WHERE id='shared';
DELETE FROM auth.refresh_tokens WHERE user_id = ${literal(admin.id)} AND created_at >= ${literal(startedAt)}::timestamptz;
DELETE FROM auth.sessions WHERE user_id::text = ${literal(admin.id)} AND created_at >= ${literal(startedAt)}::timestamptz;
UPDATE auth.users SET
  encrypted_password = ${admin.encrypted_password == null ? "NULL" : literal(admin.encrypted_password)},
  updated_at = ${admin.updated_at == null ? "NULL" : `${literal(admin.updated_at)}::timestamptz`},
  last_sign_in_at = ${admin.last_sign_in_at == null ? "NULL" : `${literal(admin.last_sign_in_at)}::timestamptz`}
WHERE id = ${literal(admin.id)}::uuid;
COMMIT;
`;
  writeSql(cleanup);
}

async function runTests() {
  const dbIdentity = psql("SELECT current_database()");
  assert.equal(dbIdentity, DB, "refusing any database other than the named local browser clone");
  assert.equal(new URL(APP).hostname, "127.0.0.1");
  assert.equal(new URL(API).hostname, "127.0.0.1");
  const tourArray = `ARRAY[${tourIds.map(literal).join(",")}]::text[]`;
  const activityArray = `ARRAY[${activityIds.map(literal).join(",")}]::text[]`;

  const authEnv = containerEnv("crm-bulk-local-auth");
  const restEnv = containerEnv("crm-bulk-local-rest");
  assert.equal(authEnv.API_EXTERNAL_URL, API);
  assert.equal(authEnv.DB_NAMESPACE, "auth");
  assert.equal(restEnv.PGRST_DB_SCHEMAS, "public");
  assert.equal(authEnv.GOTRUE_JWT_SECRET, restEnv.PGRST_JWT_SECRET);

  masterSnapshot = JSON.parse(psql("SELECT row_to_json(s)::text FROM public.app_master_state s WHERE id='shared'"));
  assert.ok(masterSnapshot?.data, "shared master state fixture is required");
  admin = JSON.parse(psql(`
    SELECT json_build_object(
      'id',u.id,'email',u.email,'encrypted_password',u.encrypted_password,
      'updated_at',u.updated_at,'last_sign_in_at',u.last_sign_in_at
    )::text
    FROM public.crm_employees e JOIN auth.users u ON u.id::text=e.data->>'auth_user_id'
    WHERE e.data->>'role'='Super Admin' AND e.data->>'active'='true'
      AND e.data->>'account_status'='Active' AND e.data->>'employee_status'='Active'
    ORDER BY u.created_at LIMIT 1
  `));
  assert.ok(admin?.id && admin?.email, "an active linked Super Admin test account is required");

  auditBaseline = JSON.parse(psql(`
    SELECT json_build_object(
      'tourEdit',(SELECT coalesce(max(audit_id),0) FROM public.destination_tour_bulk_audit),
      'masterEdit',(SELECT coalesce(max(audit_id),0) FROM public.costing_master_bulk_audit),
      'masterDelete',(SELECT coalesce(max(audit_id),0) FROM public.costing_master_bulk_delete_audit)
    )::text
  `));
  testStarted = true;

  const entranceRows = tourIds.map((tourId, index) => ({
    id: entranceIds[index], city_id: cityId, site_name: originalTitles[index],
    indian_rate: 100 + index, foreigner_rate: 200 + index, student_rate: 50 + index,
    notes: "browser fixture", is_active: true, tour_id: tourId,
  }));
  const guideRows = tourIds.map((tourId, index) => ({
    id: guideIds[index], name: `Guide ${suffix} ${index + 1}`, guide_type: "English Guide - Local",
    destination: cityName, city: cityName, tour_program: originalTitles[index],
    rate_per_day: 300 + index, rate_1_to_5: 300 + index, rate_6_to_14: 400 + index,
    rate_15_plus: 500 + index, description: "browser fixture", is_active: true,
    tour_id: tourId, languages: ["English"],
    language_rates: { English: { rate_1_to_5: 300 + index, rate_6_to_14: 400 + index, rate_15_plus: 500 + index } },
  }));
  const activityRows = tourIds.map((_, index) => ({
    id: activityIds[index], destination_id: cityId, activity_name: activityNames[index],
    description: "before edit", pricing_type: "per_person", price: 600 + index,
    indian_price: 600 + index, foreign_price: 700 + index, student_price: 500 + index,
    is_active: true, unit_label: "Per Person", slab_pricing_type: "per_person", pricing_slabs: [],
  }));

  const testUserPassword = randomBytes(32).toString("base64url");
  const anonKey = jwt("anon", restEnv.PGRST_JWT_SECRET, authEnv.GOTRUE_JWT_ISSUER);
  const serviceKey = jwt("service_role", restEnv.PGRST_JWT_SECRET, authEnv.GOTRUE_JWT_ISSUER);
  await adminSetPassword(admin.id, testUserPassword, anonKey, serviceKey);
  const authPreflight = await fetch(`${API}/auth/v1/token?grant_type=password`, {
    method: "POST",
    headers: { apikey: anonKey, "content-type": "application/json" },
    body: JSON.stringify({ email: admin.email, password: testUserPassword }),
  });
  if (!authPreflight.ok) {
    throw new Error(`Local GoTrue password sign-in failed (${authPreflight.status}): ${(await authPreflight.text()).slice(0, 400)}`);
  }
  const authPreflightSession = await authPreflight.json();
  assert.equal(authPreflightSession.user?.id, admin.id, "local GoTrue must authenticate the linked test Super Admin");

  const toursSql = `
    INSERT INTO public.destination_cities(id,name) VALUES (${literal(cityId)},${literal(cityName)});
    INSERT INTO public.destination_tours(id,city_id,tour_code,title,description) VALUES
      (${literal(tourIds[0])},${literal(cityId)},${literal(tourCodes[0])},${literal(originalTitles[0])},'browser fixture'),
      (${literal(tourIds[1])},${literal(cityId)},${literal(tourCodes[1])},${literal(originalTitles[1])},'browser fixture');
    UPDATE public.app_master_state SET
      data = jsonb_set(
        jsonb_set(
          jsonb_set(
            jsonb_set(
              jsonb_set(
                jsonb_set(data,'{destination_cities}',coalesce(data->'destination_cities','[]'::jsonb) ||
                  (SELECT jsonb_agg(to_jsonb(c)) FROM public.destination_cities c WHERE c.id=${literal(cityId)}),true),
                '{destination_tours}',coalesce(data->'destination_tours','[]'::jsonb) ||
                  (SELECT jsonb_agg(to_jsonb(t)) FROM public.destination_tours t WHERE t.id=ANY(${tourArray})),true),
              '{entrance_sites}',coalesce(data->'entrance_sites','[]'::jsonb) || ${literal(JSON.stringify(entranceRows))}::jsonb,true),
            '{guides}',coalesce(data->'guides','[]'::jsonb) || ${literal(JSON.stringify(guideRows))}::jsonb,true),
          '{activities}',coalesce(data->'activities','[]'::jsonb) || ${literal(JSON.stringify(activityRows))}::jsonb,true),
        '{quotes}',coalesce(data->'quotes','[]'::jsonb) || ${literal(JSON.stringify([{ id: quoteId, tour_id: tourIds[1] }]))}::jsonb,true),
      rev=gen_random_uuid()::text,updated_by=${literal(admin.id)}::uuid,updated_at=clock_timestamp()
    WHERE id='shared';
  `;
  writeSql(toursSql);

  browser = await chromium.launch({
    executablePath: process.env.CHROME_PATH || "C:/Program Files/Google/Chrome/Application/chrome.exe",
    headless: true,
  });
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  page = await context.newPage();
  page.setDefaultTimeout(15000);
  const pageErrors = [];
  const bulkDeleteRequests = [];
  page.on("pageerror", (error) => pageErrors.push(error.message));
  page.on("request", (request) => {
    if (request.url().includes("/rest/v1/rpc/bulk_delete_costing_master_rows") && request.postData()) {
      try { bulkDeleteRequests.push(request.postDataJSON()); } catch {}
    }
  });

  await page.goto(`${APP}/login`);
  await page.getByLabel("Employee ID / Admin Email").fill(admin.email);
  await page.getByLabel("Password").fill(testUserPassword);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  try {
    await page.waitForFunction(() => location.pathname !== "/login", null, { timeout: 20000 });
  } catch {
    const visibleState = (await page.locator("body").innerText()).replaceAll(admin.email, "[test admin]").slice(-500);
    throw new Error(`Browser login did not reach the workspace. Visible state: ${visibleState}`);
  }
  passed.push("Super Admin signed in through local GoTrue; UI write controls available");

  // Destination/Tour Bulk Edit, quotation dependency block, and typed confirmation.
  await page.goto(`${APP}/destinations`);
  await page.getByRole("heading", { name: "Destinations", exact: true }).waitFor();
  await selectCity(cityName);
  await selectRows(originalTitles);
  await page.getByRole("button", { name: "Edit Selected", exact: true }).click();
  const tourEdit = page.getByRole("dialog");
  await tourEdit.getByRole("heading", { name: "Bulk Edit Tours", exact: true }).waitFor();
  await tourEdit.locator("#bulk-change-description").click();
  await tourEdit.getByPlaceholder("Enter a shared description; leave blank to clear it").fill(`edited by browser ${suffix}`);
  await tourEdit.getByRole("button", { name: "Confirm & Apply", exact: true }).click();
  await tourEdit.getByRole("heading", { name: "Database results: 2 tour(s) updated", exact: true }).waitFor();
  await tourEdit.getByRole("button", { name: "Done", exact: true }).click();
  const tourEditRows = JSON.parse(psql(`SELECT jsonb_agg(to_jsonb(t))::text FROM public.destination_tours t WHERE t.id=ANY(${tourArray})`));
  assert.equal(tourEditRows.length, 2);
  assert.ok(tourEditRows.every((tour) => tour.description === `edited by browser ${suffix}`));
  passed.push("Destinations: Bulk Edit two descriptions; database values verified");

  // Tour reconciliation can refresh the shared master revision after the edit RPC.
  // Reload before opening the dependency preview so it uses the authoritative revision.
  await page.reload();
  await page.getByRole("heading", { name: "Destinations", exact: true }).waitFor();
  await selectCity(cityName);
  await page.getByRole("checkbox", { name: `Select ${originalTitles[1]}`, exact: true }).waitFor({ state: "visible" });
  await waitForStableMasterRevision();
  let blockedBody;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    await selectRows([originalTitles[1]]);
    await page.getByRole("button", { name: "Delete Selected", exact: true }).click();
    const dependencyDialog = page.getByRole("dialog");
    await dependencyDialog.getByText(/quotation versions, itinerary routing, Portal snapshots/i).waitFor();
    const dependencyResponse = page.waitForResponse((response) =>
      response.url().includes("/rest/v1/rpc/bulk_delete_costing_master_rows"),
    );
    await dependencyDialog.getByRole("button", { name: "Delete Selected", exact: true }).click();
    const blockedResponse = await dependencyResponse;
    assert.equal(blockedResponse.status(), 400, "the DB must reject a quotation-dependent tour delete");
    blockedBody = await blockedResponse.json();
    if (/Shared master data changed since preview/i.test(blockedBody.message)) {
      const sentRevision = bulkDeleteRequests.at(-1)?.p_expected_rev;
      const databaseRevision = psql("SELECT rev FROM public.app_master_state WHERE id='shared'");
      console.log(`INFO stale-preview retry: client revision current=${sentRevision === databaseRevision}`);
      await dependencyDialog.getByRole("button", { name: "Cancel", exact: true }).click();
      if (attempt === 1) throw new Error("Master revision remained stale after a full local rehydration.");
      await page.reload();
      await page.getByRole("heading", { name: "Destinations", exact: true }).waitFor();
      await selectCity(cityName);
      await waitForStableMasterRevision();
      continue;
    }
    break;
  }
  assert.match(blockedBody.message, /Deletion blocked by .*persistent quotation, routing, or Portal dependency record/i);
  await page.getByRole("dialog").getByRole("button", { name: "Cancel", exact: true }).click();
  passed.push("Destinations: persistent quotation dependency rejected selected tour deletion");

  writeSql(`
    UPDATE public.app_master_state SET
      data=jsonb_set(data,'{quotes}',coalesce((SELECT jsonb_agg(q) FROM jsonb_array_elements(data->'quotes') q WHERE q->>'id'<>${literal(quoteId)}),'[]'::jsonb),true),
      rev=gen_random_uuid()::text,updated_by=${literal(admin.id)}::uuid,updated_at=clock_timestamp()
    WHERE id='shared';
  `);
  await page.reload();
  await page.getByRole("heading", { name: "Destinations", exact: true }).waitFor();
  await selectCity(cityName);

  // Entrance fee edit/delete selected/delete all.
  await page.goto(`${APP}/entrances`);
  await page.getByRole("heading", { name: "Entrances", exact: true }).waitFor();
  await selectCity(cityName);
  await selectRows(originalTitles);
  await page.getByRole("button", { name: "Edit Selected", exact: true }).click();
  let dialog = page.getByRole("dialog");
  await dialog.getByRole("heading", { name: "Bulk Edit Entrance Fees", exact: true }).waitFor();
  await submitEdit(dialog, "bulk-edit-indian_rate", "1234");
  const entranceAfter = JSON.parse(psql(`SELECT jsonb_agg(x)::text FROM public.app_master_state s CROSS JOIN LATERAL jsonb_array_elements(s.data->'entrance_sites') x WHERE s.id='shared' AND x->>'tour_id'=ANY(${tourArray})`));
  assert.equal(entranceAfter.length, 2);
  assert.ok(entranceAfter.every((row) => row.indian_rate === 1234));
  passed.push("Entrances: Bulk Edit two fee rows; database values verified");

  await selectRows([originalTitles[0]]);
  await page.getByRole("button", { name: "Delete Selected", exact: true }).click();
  await deleteSelected("Entrances");
  await deleteAll(`Delete All Fees in ${cityName}`, "Entrances");

  // Guide rate edit/delete selected/delete all.
  await page.goto(`${APP}/guide`);
  await page.getByRole("heading", { name: "Guides", exact: true }).waitFor();
  await selectCity(cityName);
  await selectRows(originalTitles);
  await page.getByRole("button", { name: "Edit Selected", exact: true }).click();
  dialog = page.getByRole("dialog");
  await dialog.getByRole("heading", { name: "Bulk Edit Guide Rates", exact: true }).waitFor();
  await submitEdit(dialog, "bulk-edit-rate_1_to_5", "2345");
  const guideAfter = JSON.parse(psql(`SELECT jsonb_agg(x)::text FROM public.app_master_state s CROSS JOIN LATERAL jsonb_array_elements(s.data->'guides') x WHERE s.id='shared' AND x->>'tour_id'=ANY(${tourArray})`));
  assert.equal(guideAfter.length, 2);
  assert.ok(guideAfter.every((row) => row.language_rates.English.rate_1_to_5 === 2345));
  passed.push("Guides: Bulk Edit English 1–5 pax rate; database values verified");

  await selectRows([originalTitles[0]]);
  await page.getByRole("button", { name: "Delete Selected", exact: true }).click();
  await deleteSelected("Guides");
  await deleteAll(`Delete All Guides in ${cityName}`, "Guides");

  // Activity edit/delete selected/delete all.
  await page.goto(`${APP}/activities`);
  await page.getByRole("heading", { name: "Activity & Experience", exact: true }).waitFor();
  await selectCity(cityName);
  await selectRows(activityNames);
  await page.getByRole("button", { name: "Edit Selected", exact: true }).click();
  dialog = page.getByRole("dialog");
  await dialog.getByRole("heading", { name: "Bulk Edit Activities & Experiences", exact: true }).waitFor();
  await submitEdit(dialog, "bulk-edit-description", `edited by browser ${suffix}`);
  const activitiesAfter = JSON.parse(psql(`SELECT jsonb_agg(x)::text FROM public.app_master_state s CROSS JOIN LATERAL jsonb_array_elements(s.data->'activities') x WHERE s.id='shared' AND x->>'id'=ANY(${activityArray})`));
  assert.equal(activitiesAfter.length, 2);
  assert.ok(activitiesAfter.every((row) => row.description === `edited by browser ${suffix}`));
  passed.push("Activities: Bulk Edit two descriptions; database values verified");

  await selectRows([activityNames[0]]);
  await page.getByRole("button", { name: "Delete Selected", exact: true }).click();
  await deleteSelected("Activities");
  await deleteAll(`Delete All Activities in ${cityName}`, "Activities");

  // Destination Delete Selected and Delete All, after linked costing rows are cleared.
  await page.goto(`${APP}/destinations`);
  await page.getByRole("heading", { name: "Destinations", exact: true }).waitFor();
  await selectCity(cityName);
  await selectRows([originalTitles[0]]);
  await page.getByRole("button", { name: "Delete Selected", exact: true }).click();
  await deleteSelected("Destinations");
  await deleteAll(`Delete All Tours in ${cityName}`, "Destinations");

  // Verify authoritative backup records for selected and scoped deletes.
  const audits = JSON.parse(psql(`
    SELECT json_build_object(
      'selectedTours',(SELECT count(*) FROM public.costing_master_bulk_delete_audit WHERE audit_id>${Number(auditBaseline.masterDelete)} AND collection='destination_tours' AND deleted_ids @> ARRAY[${literal(tourIds[0])}] AND before_rows->'destination_tours' @> ${literal(JSON.stringify([{ id: tourIds[0] }]))}::jsonb),
      'allTours',(SELECT count(*) FROM public.costing_master_bulk_delete_audit WHERE audit_id>${Number(auditBaseline.masterDelete)} AND collection='destination_tours' AND is_delete_all AND deleted_ids @> ARRAY[${literal(tourIds[1])}] AND jsonb_array_length(before_rows->'destination_tours')=1),
      'entrances',(SELECT count(*) FROM public.costing_master_bulk_delete_audit WHERE audit_id>${Number(auditBaseline.masterDelete)} AND collection='entrance_sites' AND deleted_ids @> ARRAY[${literal(entranceIds[0])}] AND before_rows @> ${literal(JSON.stringify([{ id: entranceIds[0] }]))}::jsonb),
      'guides',(SELECT count(*) FROM public.costing_master_bulk_delete_audit WHERE audit_id>${Number(auditBaseline.masterDelete)} AND collection='guides' AND deleted_ids @> ARRAY[${literal(guideIds[0])}] AND before_rows @> ${literal(JSON.stringify([{ id: guideIds[0] }]))}::jsonb),
      'activities',(SELECT count(*) FROM public.costing_master_bulk_delete_audit WHERE audit_id>${Number(auditBaseline.masterDelete)} AND collection='activities' AND deleted_ids @> ARRAY[${literal(activityIds[0])}] AND before_rows @> ${literal(JSON.stringify([{ id: activityIds[0] }]))}::jsonb),
      'tourEdits',(SELECT count(*) FROM public.destination_tour_bulk_audit WHERE audit_id>${Number(auditBaseline.tourEdit)} AND action='edit' AND tour_ids @> ${literal(`{${tourIds.join(",")}}`)}::text[]),
      'masterEdits',(SELECT count(*) FROM public.costing_master_bulk_audit WHERE audit_id>${Number(auditBaseline.masterEdit)} AND collection IN ('entrance_sites','guides','activities'))
    )::text
  `));
  for (const key of ["selectedTours", "allTours", "entrances", "guides", "activities"]) {
    assert.ok(audits[key] >= 1, `${key} must have a pre-delete backup audit row`);
  }
  assert.ok(audits.tourEdits >= 1, "tour edit must have an audit row");
  assert.ok(audits.masterEdits >= 3, "costing master edits must be audited for all three modules");
  passed.push("Audit tables: selected/all deletes backed up original rows; all four module edits audited");

  assert.deepEqual(pageErrors, [], "browser must not report uncaught page errors");
}

let testError;
try {
  await runTests();
} catch (error) {
  testError = error;
} finally {
  if (browser) await browser.close().catch(() => {});
  try {
    restoreDatabase();
    if (testStarted) console.log("PASS: disposable browser DB snapshot, test audit rows, Auth password, and session rows restored.");
  } catch (error) {
    console.error("FAIL: test cleanup could not fully restore the disposable browser DB:", error.message);
    if (testError) throw new AggregateError([testError, error], "Browser test and cleanup both failed.");
    throw error;
  }
}
if (testError) throw testError;

for (const item of passed) console.log(`PASS ${item}`);
console.log(`PASS ${passed.length} real-browser checks against ${DB}.`);
