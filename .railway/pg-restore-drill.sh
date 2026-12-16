set -eu
dir="${RAILWAY_VOLUME_MOUNT_PATH:?}/legan-backups"
file="${1:-$(ls -1t "$dir"/legan-*.dump | head -n 1)}"
case "$file" in /*) ;; *) file="$dir/${file#/legan-backups/}" ;; esac
drill=legan_restore_drill
live="${PGDATABASE:?}"
counts='select format($$%I$$, table_name) || $$ $$ || (xpath($$/row/c/text()$$, query_to_xml(format($$select count(*) as c from public.%I$$, table_name), false, true, $$$$)))[1]::text
  from information_schema.tables where table_schema = $$public$$ and table_type = $$BASE TABLE$$ order by table_name'
echo "drill file $file sha256 $(sha256sum "$file" | cut -d ' ' -f 1)"
dropdb --if-exists "$drill"
createdb "$drill"
trap 'dropdb --if-exists "$drill"' EXIT
pg_restore --no-owner --no-privileges --exit-on-error --dbname="$drill" "$file"
psql -X -At -v ON_ERROR_STOP=1 -d "$drill" -c "$counts" > /tmp/legan-drill-restored
psql -X -At -v ON_ERROR_STOP=1 -d "$live" -c "$counts" > /tmp/legan-drill-live
migrations="$(psql -X -At -v ON_ERROR_STOP=1 -d "$drill" -c 'select count(*) from platform_migrations')"
sort -o /tmp/legan-drill-restored /tmp/legan-drill-restored
sort -o /tmp/legan-drill-live /tmp/legan-drill-live
echo "table rows_in_backup rows_live_now"
join -a 1 -a 2 -e - -o 0,1.2,2.2 /tmp/legan-drill-restored /tmp/legan-drill-live
rm -f /tmp/legan-drill-restored /tmp/legan-drill-live
test "$migrations" -gt 0
echo "drill ok: the backup restored into $drill with $migrations applied migrations, and $drill was dropped"
