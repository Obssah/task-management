#!/usr/bin/env bash
# Database backup (SPEC.md §12, §13.4). Runs before every production deploy and on the host's
# schedule. Generic part: a compressed pg_dump in custom format plus a manifest (checksum,
# migration level and row counts) that the restore test checks against.
#
#   DATABASE_URL=postgres://… scripts/deploy/backup.sh            # → $BACKUP_DIR/taskmgmt-<UTC>.dump
#
# Storage is host-specific: when scripts/deploy/targets/$DEPLOY_TARGET.sh exists and defines
# upload_backup, the dump and manifest are handed to it (object storage, encrypted at rest).
# Without a target the files stay in BACKUP_DIR (default ./backups), which is enough for local
# rehearsals but not for production.
set -euo pipefail

: "${DATABASE_URL:?DATABASE_URL must point at the database to back up}"
BACKUP_DIR="${BACKUP_DIR:-./backups}"
mkdir -p "$BACKUP_DIR"
stamp="$(date -u +%Y%m%dT%H%M%SZ)"
file="$BACKUP_DIR/taskmgmt-$stamp.dump"
# pg_dump and psql don't understand Prisma's ?schema= parameter.
url="${DATABASE_URL%%\?*}"

echo "Backing up to $file"
pg_dump --format=custom --compress=6 --no-owner --no-acl --file="$file" "$url"

# The manifest records what a good restore must contain.
counts="$(psql "$url" -At -F' ' -c "
  select 'organizations', count(*) from organizations union all
  select 'users', count(*) from users union all
  select 'tasks', count(*) from tasks union all
  select 'comments', count(*) from comments union all
  select 'time_entries', count(*) from time_entries union all
  select 'audit_log', count(*) from audit_log")"
migration="$(psql "$url" -At -c "select coalesce(max(migration_name), '') from _prisma_migrations where finished_at is not null")"
{
  echo "file=$(basename "$file")"
  echo "created_at=$stamp"
  echo "sha256=$(sha256sum "$file" | cut -d' ' -f1)"
  echo "migration=$migration"
  while read -r table n; do echo "count.$table=$n"; done <<<"$counts"
} >"$file.manifest"

if [ -n "${DEPLOY_TARGET:-}" ] && [ -f "scripts/deploy/targets/$DEPLOY_TARGET.sh" ]; then
  # shellcheck source=/dev/null
  . "scripts/deploy/targets/$DEPLOY_TARGET.sh"
  upload_backup "$file" "$file.manifest"
elif [ -n "${DEPLOY_TARGET:-}" ]; then
  echo "::error::No storage adapter scripts/deploy/targets/$DEPLOY_TARGET.sh; backup kept locally only." >&2
  exit 1
fi
echo "Backup done: $(du -h "$file" | cut -f1), manifest $file.manifest"
