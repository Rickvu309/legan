set -eu
dir="${RAILWAY_VOLUME_MOUNT_PATH:?}/legan-backups"
scratch=legan_erase_rehearsal
case "${1:?Say open or close}" in
  open)
    file="$(ls -1 "$dir" | grep '^legan-[0-9TZ]*\.dump$' | sort | tail -n 1)"
    test -n "$file" || { echo "No dump in $dir" >&2; exit 1; }
    dropdb --if-exists --force "$scratch"
    createdb "$scratch"
    pg_restore --no-owner --no-privileges --exit-on-error --dbname="$scratch" "$dir/$file"
    echo "rehearsal open $file"
    ;;
  close)
    dropdb --if-exists --force "$scratch"
    echo "rehearsal closed"
    ;;
esac
