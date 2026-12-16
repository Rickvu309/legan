set -eu
dir="${RAILWAY_VOLUME_MOUNT_PATH:?}/legan-backups"
keep="${KEEP:-7}"
mkdir -p "$dir"
name="legan-$(date -u +%Y%m%dT%H%M%SZ).dump"
pg_dump --format=custom --no-owner --no-privileges --file="$dir/$name.partial"
mv "$dir/$name.partial" "$dir/$name"
ls -1t "$dir"/legan-*.dump | tail -n +"$((keep + 1))" | xargs -r rm -f
echo "backup /legan-backups/$name sha256 $(sha256sum "$dir/$name" | cut -d ' ' -f 1) bytes $(stat -c %s "$dir/$name")"
