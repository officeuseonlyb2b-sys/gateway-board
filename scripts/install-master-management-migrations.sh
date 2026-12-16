#!/usr/bin/env bash
set -euo pipefail

C=enchanting-crm-staging-db
LIVE_DB=crm_migration_test
DIR=/root/crm-master-management-migrations
MODE="${1:-verify-clone}"
STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
BACKUP_DIR=/root/crm-live-cleanup-backups
BACKUP="$BACKUP_DIR/${LIVE_DB}-before-master-management-${STAMP}.dump"
BACKUP_MARKER="$BACKUP_DIR/${LIVE_DB}-master-management-verified-backup.env"
DB="$LIVE_DB"
VERIFY_DB="${LIVE_DB}_master_verify_${STAMP}"
fail(){ echo "FAIL: $*" >&2; exit 1; }
q(){ docker exec "$C" psql -U supabase_admin -d "$DB" -X -v ON_ERROR_STOP=1 -Atqc "$1"; }
p(){ docker exec -i "$C" psql -U supabase_admin -d "$DB" -X -v ON_ERROR_STOP=1; }
ledger(){ q "SELECT EXISTS(SELECT 1 FROM supabase_migrations.schema_migrations WHERE version='$1')"; }

for f in 20261130100000_destination_tour_code.sql 20261130110000_destination_tour_code_change_history.sql 20261130120000_destination_tour_code_legacy_insert_default.sql 20261201100000_destination_tour_code_allocator.sql 20261201110000_destination_tour_bulk_contract.sql 20261201120000_destination_tour_bulk_edit.sql 20261201130000_costing_master_bulk_edit_rpc.sql 20261201140000_costing_master_bulk_delete_rpc.sql; do test -f "$DIR/$f" || fail "Missing $f"; done
docker inspect "$C" >/dev/null || fail "Database container unavailable"
test "$(q 'select current_database()')" = "$LIVE_DB" || fail "Wrong database"

if [ "$MODE" = verify-clone ]; then
  mkdir -p "$BACKUP_DIR"; chmod 700 "$BACKUP_DIR"
  docker exec "$C" pg_dump -U supabase_admin -d "$LIVE_DB" -Fc --no-owner --no-privileges >"$BACKUP"
  test -s "$BACKUP" || fail "Backup empty"
  chmod 600 "$BACKUP"
  docker exec -i "$C" pg_restore -l <"$BACKUP" >/dev/null || fail "Backup invalid"
  docker exec "$C" createdb -U supabase_admin "$VERIFY_DB"
  trap 'docker exec "$C" dropdb -U supabase_admin --if-exists "$VERIFY_DB" >/dev/null 2>&1 || true' EXIT
  docker exec -i "$C" pg_restore -U supabase_admin -d "$VERIFY_DB" --no-owner --no-privileges <"$BACKUP"
  DB="$VERIFY_DB"; test "$(q "select count(*) from public.app_master_state where id='shared'")" = 1 || fail "Restore verification failed"
  backup_sha="$(sha256sum "$BACKUP" | awk '{print $1}')"
  umask 077
  printf 'BACKUP=%q\nSHA256=%q\n' "$BACKUP" "$backup_sha" >"$BACKUP_MARKER"
  chmod 600 "$BACKUP_MARKER"
  echo "PASS verified backup retained: $BACKUP"
elif [ "$MODE" = live ]; then
  test -f "$BACKUP_MARKER" || fail "No restore-verified backup marker exists; run verify-clone first"
  test "$(stat -c '%a' "$BACKUP_MARKER")" = 600 || fail "Backup marker permissions must be 0600"
  # shellcheck disable=SC1090
  source "$BACKUP_MARKER"
  test -n "${BACKUP:-}" -a -n "${SHA256:-}" || fail "Backup marker is incomplete"
  test -f "$BACKUP" || fail "Restore-verified backup file is missing"
  test "$(stat -c '%a' "$BACKUP")" = 600 || fail "Backup permissions must be 0600"
  test "$(sha256sum "$BACKUP" | awk '{print $1}')" = "$SHA256" || fail "Restore-verified backup checksum changed"
  docker exec -i "$C" pg_restore -l <"$BACKUP" >/dev/null || fail "Restore-verified backup archive no longer validates"
  echo "PASS using restore-verified backup: $BACKUP"
else
  fail "Use verify-clone or live"
fi

# Validate each already-installed Tour Code migration by its concrete artifacts.
test "$(q "SELECT CASE WHEN EXISTS(SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='destination_tours' AND column_name='tour_code' AND is_nullable='NO') AND EXISTS(SELECT 1 FROM pg_constraint WHERE conname='destination_tours_tour_code_format_check') AND EXISTS(SELECT 1 FROM pg_indexes WHERE schemaname='public' AND indexname='destination_tours_tour_code_ci_key') AND to_regprocedure('public.destination_tours_normalize_and_protect_tour_code()') IS NOT NULL AND EXISTS(SELECT 1 FROM pg_trigger WHERE tgname='destination_tours_protect_tour_code' AND NOT tgisinternal) THEN 'ok' ELSE 'bad' END")" = ok || fail "20261130100000 mismatch"
test "$(q "SELECT CASE WHEN to_regclass('public.destination_tour_code_aliases') IS NOT NULL AND to_regclass('public.destination_tour_code_audit') IS NOT NULL AND to_regclass('public.destination_tour_code_lookup') IS NOT NULL AND EXISTS(SELECT 1 FROM pg_indexes WHERE schemaname='public' AND indexname='destination_tour_code_audit_tour_changed_idx') AND (SELECT prosecdef FROM pg_proc WHERE oid='public.destination_tours_normalize_and_protect_tour_code()'::regprocedure) THEN 'ok' ELSE 'bad' END")" = ok || fail "20261130110000 mismatch"
test "$(q "SELECT CASE WHEN coalesce(pg_get_expr(d.adbin,d.adrelid),'') LIKE '%LEGACY-%' THEN 'ok' ELSE 'bad' END FROM pg_attrdef d JOIN pg_attribute a ON a.attrelid=d.adrelid AND a.attnum=d.adnum WHERE d.adrelid='public.destination_tours'::regclass AND a.attname='tour_code'")" = ok || fail "20261130120000 mismatch"

reconcile(){ [ "$(ledger "$1")" = t ] || printf "BEGIN;\nINSERT INTO supabase_migrations.schema_migrations(version,statements,name) VALUES ('$1',NULL,'$2');\nCOMMIT;\n" | p; }
reconcile 20261130100000 20261130100000_destination_tour_code.sql
reconcile 20261130110000 20261130110000_destination_tour_code_change_history.sql
reconcile 20261130120000 20261130120000_destination_tour_code_legacy_insert_default.sql

apply(){ local v="$1" f="$2" marker="$3"; [ "$(ledger "$v")" = t ] && { [ "$(q "$marker")" = ok ] || fail "$v ledger/object mismatch"; return; }; [ "$(q "$marker")" != ok ] || fail "$v object exists without ledger"; { echo 'BEGIN;'; awk 'BEGIN{s=0} /^[[:space:]]*BEGIN;[[:space:]]*$/&&s==0{s=1;next}{a[++n]=$0} END{for(i=1;i<=n;i++)if(!(i==n&&a[i]~/^[[:space:]]*COMMIT;[[:space:]]*$/))print a[i]}' "$DIR/$f"; printf "INSERT INTO supabase_migrations.schema_migrations(version,statements,name) VALUES ('$v',NULL,'$f');\nCOMMIT;\n"; } | p; [ "$(ledger "$v")" = t ] && [ "$(q "$marker")" = ok ] || fail "$v verification failed"; }
apply 20261201100000 20261201100000_destination_tour_code_allocator.sql "SELECT CASE WHEN to_regprocedure('public.create_destination_tour_with_generated_code(text,text,text)') IS NULL THEN 'bad' ELSE 'ok' END"
apply 20261201110000 20261201110000_destination_tour_bulk_contract.sql "SELECT CASE WHEN to_regclass('public.destination_tour_bulk_audit') IS NULL THEN 'bad' ELSE 'ok' END"
apply 20261201120000 20261201120000_destination_tour_bulk_edit.sql "SELECT CASE WHEN to_regprocedure('public.bulk_edit_destination_tours(text[],boolean,text,boolean,text,jsonb)') IS NULL THEN 'bad' ELSE 'ok' END"
apply 20261201130000 20261201130000_costing_master_bulk_edit_rpc.sql "SELECT CASE WHEN to_regprocedure('public.bulk_edit_costing_master_rows(text,text[],jsonb,text)') IS NULL THEN 'bad' ELSE 'ok' END"
apply 20261201140000 20261201140000_costing_master_bulk_delete_rpc.sql "SELECT CASE WHEN to_regprocedure('public.bulk_delete_costing_master_rows(text,text[],text,boolean,text,jsonb,text)') IS NULL THEN 'bad' ELSE 'ok' END"
printf 'BEGIN;\nREVOKE ALL ON FUNCTION public.is_linked_super_admin() FROM PUBLIC,anon;\nGRANT EXECUTE ON FUNCTION public.is_linked_super_admin() TO authenticated,service_role;\nCOMMIT;\n' | p
echo "PASS: $MODE completed; no Hotel, city, or business-data deletion performed."
