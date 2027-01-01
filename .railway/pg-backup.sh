set -eu
dir="${RAILWAY_VOLUME_MOUNT_PATH:?}/legan-backups"
keep="${KEEP:-7}"
days="${KEEP_DAYS:?}"
last="${LAST_COPY_DAYS:-$days}"
clock="${CLOCK:?}"
for number in "$keep" "$days" "$last" "$clock"; do
  case "$number" in
    '' | 0* | *[!0-9]*) echo "KEEP, KEEP_DAYS, LAST_COPY_DAYS and CLOCK are whole numbers of at least 1, not '$number'. Nothing was deleted." >&2; exit 2 ;;
  esac
done
now="$(date +%s)"
if [ $((now - clock)) -gt 86400 ] || [ $((clock - now)) -gt 86400 ]; then
  echo "volume clock $now"
  echo "The clock here says $now and the caller's says $clock. Nothing was dumped or deleted." >&2
  exit 3
fi
mkdir -p "$dir"
dated() { echo "legan-$(date -u -d "@$1" +%Y%m%dT%H%M%SZ 2>/dev/null || date -u -r "$1" +%Y%m%dT%H%M%SZ).dump"; }
tomorrow="$(dated $((now + 86400)))"
dumps() { ls -1 "$dir" | grep '^legan-[0-9TZ]*\.dump$' | sort; }
good() { dumps | while read -r copy; do if expr "$copy" '<=' "$tomorrow" > /dev/null; then echo "$copy"; fi; done; }
dumps | while read -r copy; do
  if expr "$copy" '>' "$tomorrow" > /dev/null; then echo "volume ahead $copy"; fi
done
newest="$(good | tail -n 1)"
oldest="$(dated $((now - days * 86400)))"
oldest_last="$(dated $((now - last * 86400)))"
ls -1 "$dir" | grep '^legan-.*\.dump' | while read -r copy; do
  limit="$oldest"
  if [ "$copy" = "$newest" ]; then limit="$oldest_last"; fi
  if expr "$copy" '<' "$limit" > /dev/null; then rm -f "$dir/$copy"; fi
done
find "$dir" -name 'legan-*.dump.partial' -mmin +1440 -exec rm -f {} +
first="$(ls -1 "$dir" | grep '^legan-.*\.dump' | sort | head -n 1)"
echo "volume clock $now oldest ${first:-none}"
df -Pk "$dir" 2>/dev/null | awk 'NR == 2 && $2 > 0 && $3 >= 0 && $3 <= $2 { print "volume used " int(100 * $3 / $2) "%" }' 2>/dev/null || :
name="legan-$(date -u +%Y%m%dT%H%M%SZ).dump"
trap 'rm -f "$dir/$name.partial"' EXIT
pg_dump --format=custom --no-owner --no-privileges --file="$dir/$name.partial"
mv "$dir/$name.partial" "$dir/$name"
good | sort -r | tail -n +"$((keep + 1))" | while read -r copy; do rm -f "$dir/$copy"; done
sum="$(command -v sha256sum >/dev/null && sha256sum "$dir/$name" || shasum -a 256 "$dir/$name")"
echo "backup /legan-backups/$name sha256 $(echo "$sum" | cut -d ' ' -f 1) bytes $(stat -c %s "$dir/$name" 2>/dev/null || stat -f %z "$dir/$name")"
