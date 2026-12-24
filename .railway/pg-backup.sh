set -eu
dir="${RAILWAY_VOLUME_MOUNT_PATH:?}/legan-backups"
keep="${KEEP:-7}"
days="${KEEP_DAYS:-30}"
mkdir -p "$dir"
oldest="legan-$(date -u -d "@$(($(date +%s) - days * 86400))" +%Y%m%dT%H%M%SZ).dump"
ls -1 "$dir" | grep '^legan-.*\.dump' | while read -r copy; do
  if expr "$copy" '<' "$oldest" > /dev/null; then rm -f "$dir/$copy"; fi
done
find "$dir" -name 'legan-*.dump.partial' -mmin +1440 -exec rm -f {} +
name="legan-$(date -u +%Y%m%dT%H%M%SZ).dump"
trap 'rm -f "$dir/$name.partial"' EXIT
pg_dump --format=custom --no-owner --no-privileges --file="$dir/$name.partial"
mv "$dir/$name.partial" "$dir/$name"
ls -1 "$dir" | grep '^legan-[0-9TZ]*\.dump$' | sort -r | tail -n +"$((keep + 1))" | while read -r copy; do rm -f "$dir/$copy"; done
echo "backup /legan-backups/$name sha256 $(sha256sum "$dir/$name" | cut -d ' ' -f 1) bytes $(stat -c %s "$dir/$name")"
