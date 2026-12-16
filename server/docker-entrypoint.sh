#!/bin/sh
set -eu

if [ "$(id -u)" = 0 ]; then
  mkdir -p "$FILES_DIR"
  chown node:node "$FILES_DIR"
  exec setpriv --reuid=node --regid=node --init-groups -- "$@"
fi

exec "$@"
