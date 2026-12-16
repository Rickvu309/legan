set -eu
dir="${RAILWAY_VOLUME_MOUNT_PATH:?}/legan-backups"
file="${1:?Name the backup to restore, such as /legan-backups/legan-20270101T000000Z.dump}"
case "$file" in /*) ;; *) file="/legan-backups/$file" ;; esac
file="$dir/${file#/legan-backups/}"
test "${2:-}" = "${PGDATABASE:?}" || { echo "Refusing: pass the database name $PGDATABASE as the second argument to confirm it will be overwritten." >&2; exit 2; }
test -f "$file" || { echo "No backup at $file" >&2; exit 1; }
echo "restore $file sha256 $(sha256sum "$file" | cut -d ' ' -f 1) into $PGDATABASE"
pg_restore --clean --if-exists --no-owner --no-privileges --exit-on-error --single-transaction --dbname="$PGDATABASE" "$file"
echo "restore done: $(psql -X -At -d "$PGDATABASE" -c 'select count(*) from platform_migrations') applied migrations"
