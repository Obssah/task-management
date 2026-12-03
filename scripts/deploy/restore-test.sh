#!/usr/bin/env bash
# Restore test (SPEC.md §12 "tested restore", §13.6 weekly). Restores a backup into a new,
# throwaway database, applies migrations, checks it against the backup's manifest and the
# database's own guarantees, optionally smoke-tests the app on it, then drops it.
#
#   RESTORE_ADMIN_URL=postgres://user:pw@host:5432/postgres scripts/deploy/restore-test.sh [file.dump]
#
# Without a file it takes the newest backup: from the host adapter's fetch_latest_backup when
# DEPLOY_TARGET has one, else the newest in BACKUP_DIR. RESTORE_ADMIN_URL needs permission to
# create databases and must never be the production server. With RESTORE_SMOKE=1 and a build
# in .next, the app is started on the restored copy and scripts/smoke.mjs is run against it.
set -euo pipefail

: "${RESTORE_ADMIN_URL:?RESTORE_ADMIN_URL must point at a scratch Postgres server (its postgres db)}"
BACKUP_DIR="${BACKUP_DIR:-./backups}"
file="${1:-}"
if [ -z "$file" ] && [ -n "${DEPLOY_TARGET:-}" ] && [ -f "scripts/deploy/targets/$DEPLOY_TARGET.sh" ]; then
  # shellcheck source=/dev/null
  . "scripts/deploy/targets/$DEPLOY_TARGET.sh"
  file="$(fetch_latest_backup "$BACKUP_DIR")"
fi
if [ -z "$file" ]; then
  file="$(ls -1t "$BACKUP_DIR"/taskmgmt-*.dump 2>/dev/null | head -1 || true)"
fi
[ -n "$file" ] && [ -f "$file" ] || { echo "No backup found." >&2; exit 1; }
manifest="$file.manifest"
[ -f "$manifest" ] || { echo "Missing manifest $manifest" >&2; exit 1; }
get() { grep "^$1=" "$manifest" | cut -d= -f2-; }

fail() { echo "RESTORE TEST FAILED: $*" >&2; exit 1; }
started=$(date +%s)

echo "1/5 Checksum"
[ "$(sha256sum "$file" | cut -d' ' -f1)" = "$(get sha256)" ] || fail "checksum does not match the manifest"

db="restore_test_$(date -u +%Y%m%d%H%M%S)"
admin="${RESTORE_ADMIN_URL%%\?*}"
target="${admin%/*}/$db"
cleanup() {
  [ -n "${app_pid:-}" ] && kill "$app_pid" 2>/dev/null || true
  # Only ever drops the throwaway database this script created.
  psql "$admin" -q -c "drop database if exists \"$db\" with (force)" || true
}
trap cleanup EXIT

echo "2/5 Restore into $db"
psql "$admin" -q -c "create database \"$db\""
pg_restore --no-owner --no-acl --exit-on-error --jobs=4 --dbname="$target" "$file"

echo "3/5 Migrations"
DATABASE_URL="$target" pnpm -s exec prisma migrate deploy

echo "4/5 Contents"
for table in organizations users tasks comments time_entries audit_log; do
  want="$(get "count.$table")"
  got="$(psql "$target" -At -c "select count(*) from $table")"
  [ "$got" = "$want" ] || fail "$table has $got rows, the backup had $want"
  echo "    $table: $got rows"
done
# The audit log must still refuse edits after a restore (§6.3 append-only).
if psql "$target" -q -c "update audit_log set action = action where id = (select id from audit_log limit 1)" 2>/dev/null; then
  [ "$(get count.audit_log)" = "0" ] || fail "audit_log accepted an update: append-only trigger missing"
fi
psql "$target" -At -c "select count(*) from tasks where search_vector is not null" >/dev/null \
  || fail "search index columns missing"

echo "5/5 Smoke test"
if [ "${RESTORE_SMOKE:-0}" = "1" ] && [ -d .next ]; then
  port="${RESTORE_PORT:-3290}"
  DATABASE_URL="$target" APP_URL="http://localhost:$port" PORT="$port" pnpm -s start >/tmp/restore-app.log 2>&1 &
  app_pid=$!
  for _ in $(seq 1 60); do curl -fs "http://localhost:$port/api/health" >/dev/null && break; sleep 1; done
  APP_URL="http://localhost:$port" node scripts/smoke.mjs || fail "smoke tests"
else
  echo "    skipped (set RESTORE_SMOKE=1 with a build in .next)"
fi

echo "Restore test passed in $(( $(date +%s) - started )) s: $(basename "$file") ($(get migration))."
