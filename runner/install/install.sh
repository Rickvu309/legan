#!/usr/bin/env bash
set -Eeuo pipefail

LEGAN_RUNNER_VERSION='@@RUNNER_VERSION@@'
LEGAN_NODE_VERSION='@@NODE_VERSION@@'
LEGAN_LABEL='app.legan.runner'
LEGAN_UNIT='legan-runner.service'
LEGAN_STEP='starting'
LEGAN_TMP=''

legan_runner_files() {
  cat <<'FILES'
@@RUNNER_FILES@@
FILES
}

legan_node_sha() {
  case "$1" in
@@NODE_CASES@@
    *) return 1 ;;
  esac
}

legan_say() { printf '%s\n' "$*"; }

legan_fail() {
  printf '\n%s\n' "$*" >&2
  LEGAN_STEP='done'
  exit 1
}

legan_unexpected() {
  local status="$1"
  if [ "$LEGAN_STEP" != 'done' ]; then
    printf '\nSetup stopped while %s (error %s). Run the same command again. If it stops at the same place, send this message to Legan support.\n' "$LEGAN_STEP" "$status" >&2
    LEGAN_STEP='done'
  fi
}

legan_cleanup() {
  if [ -n "$LEGAN_TMP" ] && [ -d "$LEGAN_TMP" ]; then rm -rf "$LEGAN_TMP"; fi
}

legan_check_url() {
  case "$1" in
    https://*) ;;
    http://127.0.0.1:*|http://localhost:*) ;;
    *) legan_fail "Legan only downloads over a secure (https) connection, and $1 is not one." ;;
  esac
}

legan_fetch() {
  local url="$1" out="$2" proto='=https'
  case "$url" in http://*) proto='=http' ;; esac
  if ! curl --proto "$proto" --proto-redir "$proto" -fsSL --retry 3 --connect-timeout 20 -o "$out" "$url" </dev/null; then
    legan_fail "Couldn't download $url. Check the internet connection, then run the command again."
  fi
}

legan_sha256() {
  if command -v sha256sum >/dev/null 2>&1; then sha256sum "$1" | cut -d' ' -f1
  else shasum -a 256 "$1" | cut -d' ' -f1
  fi
}

legan_verify() {
  local file="$1" want="$2" what="$3"
  if [ "$(legan_sha256 "$file")" != "$want" ]; then
    legan_fail "The download of $what did not match what Legan expects, so nothing was installed. Run the command again in a minute."
  fi
}

legan_quote() { printf '%q' "$1"; }

legan_unit_exec() {
  local value
  value=$(printf '%s' "$1" | sed -e 's/\\/\\\\/g' -e 's/"/\\"/g' -e 's/%/%%/g' -e 's/\$/$$/g')
  printf '"%s"' "$value"
}

legan_unit_env() {
  local value
  value=$(printf '%s' "$1" | sed -e 's/\\/\\\\/g' -e 's/"/\\"/g' -e 's/%/%%/g')
  printf '"%s"' "$value"
}

legan_xml() { printf '%s' "$1" | sed -e 's/&/\&amp;/g' -e 's/</\&lt;/g' -e 's/>/\&gt;/g'; }

legan_platform() {
  case "$(uname -s)" in
    Darwin) LEGAN_OS=darwin ;;
    Linux) LEGAN_OS=linux ;;
    *) legan_fail "This command works on macOS and Linux. On Windows, copy the Windows command from Legan instead." ;;
  esac
  case "$(uname -m)" in
    x86_64|amd64) LEGAN_ARCH=x64 ;;
    arm64|aarch64) LEGAN_ARCH=arm64 ;;
    *) legan_fail "Legan doesn't run on this kind of processor ($(uname -m)) yet." ;;
  esac
  if [ "$LEGAN_OS" = darwin ] && [ "$LEGAN_ARCH" = x64 ] && [ "$(sysctl -in sysctl.proc_translated 2>/dev/null || true)" = 1 ]; then
    LEGAN_ARCH=arm64
  fi
  if [ "$LEGAN_OS" = linux ]; then
    local glibc minor
    glibc=$(getconf GNU_LIBC_VERSION 2>/dev/null || true)
    case "$glibc" in
      'glibc 2.'*) minor=${glibc#glibc 2.}; minor=${minor%%.*} ;;
      *) legan_fail "Legan needs a Linux that uses glibc, like Ubuntu, Debian or Fedora. This one doesn't, so Legan can't run here yet." ;;
    esac
    if [ "$minor" -lt 28 ]; then
      legan_fail "This Linux is too old for Legan ($glibc; Legan needs glibc 2.28 or newer, as in Ubuntu 20.04 or Debian 10)."
    fi
  fi
}

legan_need_tools() {
  local tool
  for tool in curl tar gzip uname mktemp; do
    command -v "$tool" >/dev/null 2>&1 || legan_fail "This computer is missing the '$tool' program, which the install needs. Install it, then run the command again."
  done
  if ! command -v sha256sum >/dev/null 2>&1 && ! command -v shasum >/dev/null 2>&1; then
    legan_fail "This computer has no way to check downloads (sha256sum or shasum). Install one, then run the command again."
  fi
}

legan_service_kind() {
  if [ "$LEGAN_OS" = darwin ]; then
    LEGAN_SERVICE=launchd
  elif command -v systemctl >/dev/null 2>&1 && systemctl --user show-environment >/dev/null 2>&1 </dev/null; then
    LEGAN_SERVICE=systemd
  else
    LEGAN_SERVICE=background
  fi
}

legan_paths() {
  LEGAN_PLIST="$HOME/Library/LaunchAgents/$LEGAN_LABEL.plist"
  LEGAN_UNIT_FILE="${XDG_CONFIG_HOME:-$HOME/.config}/systemd/user/$LEGAN_UNIT"
  LEGAN_HUB_PLIST="$HOME/Library/LaunchAgents/app.legan.hub.plist"
  LEGAN_HUB_UNIT_FILE="${XDG_CONFIG_HOME:-$HOME/.config}/systemd/user/legan-hub.service"
  LEGAN_DOMAIN="gui/$(id -u)"
}

legan_is_home() {
  case "$1/" in /*) [ "$(legan_resolve "$1/")" = "$(legan_resolve "$LEGAN_HOME")" ] ;; *) return 1 ;; esac
}

legan_runs() {
  local pid="$1" cli=/runner/current/cli.mjs program='' command='' said='' wanted
  shift
  kill -0 "$pid" 2>/dev/null || return 1
  if [ "$LEGAN_OS" = linux ]; then
    while IFS= read -r -d '' said; do
      if [ -n "$program" ]; then command="$command $said"
      else case "$said" in *"$cli") program="${said%"$cli"}/" ;; esac
      fi
    done 2>/dev/null <"/proc/$pid/cmdline"
    for wanted in "$@"; do
      if [ "$command" = " $wanted" ]; then legan_is_home "$program" || return 2; return 0; fi
    done
    return 1
  fi
  said=$(ps -ww -o command= -p "$pid" 2>/dev/null || true)
  for wanted in "$@"; do
    case "$said" in *"$cli $wanted") program="${said%"$cli $wanted"}/" ;; esac
  done
  if [ -z "$program" ]; then return 1; fi
  until legan_is_home "$program"; do
    case "$program" in *' '*) program="${program#* }" ;; *) return 2 ;; esac
  done
}

legan_is_hub() { legan_runs "$1" 'hub service' 'hub background'; }

legan_hub_pids() {
  local pid
  for pid in $(sed -n 's/.*"pid": *\([0-9][0-9]*\).*/\1/p' "$LEGAN_HOME/hub/$1.json" 2>/dev/null || true); do
    if legan_is_hub "$pid"; then printf '%s\n' "$pid"; fi
  done
}

legan_service_folder() {
  local text value again
  if [ "$LEGAN_OS" = darwin ]; then
    text=$(sed -n 's|^ *<string>\(.*/runner/current/cli\.mjs\)</string>$|\1|p' "$1" 2>/dev/null || true)
    value=$(printf '%s' "$text" | sed -e 's/&lt;/</g' -e 's/&gt;/>/g' -e 's/&amp;/\&/g')
    again=$(legan_xml "$value")
  else
    text=$(sed -n -e 's/^ExecStart=".*" \("[^ ].*"\) "hub" "service"$/\1/p' -e 's/^ExecStart=".*" \("[^ ].*"\) service$/\1/p' "$1" 2>/dev/null || true)
    value=$(printf '%s' "$text" | sed -e 's/^"//' -e 's/"$//' -e 's/\\\(["\\]\)/\1/g' -e 's/%%/%/g' -e 's/\$\$/$/g')
    again=$(legan_unit_exec "$value")
  fi
  case "$text" in *$'\n'*) return 0 ;; "$again") ;; *) return 0 ;; esac
  case "$value" in /*/runner/current/cli.mjs) printf '%s' "${value%/runner/current/cli.mjs}" ;; esac
}

legan_hub_owner() {
  local file="$1" names="$2" loaded="$3" pid="$4" folder='' says=''
  if [ -f "$file" ] && grep -q 'runner/current/cli\.mjs' "$file"; then
    if grep -qF -- "$names" "$file"; then printf this; return 0; fi
    folder=$(legan_service_folder "$file")
  else
    case "$loaded" in
      *[[:space:]]"$LEGAN_HOME/runner/current/cli.mjs"[[:space:]]*) printf this; return 0 ;;
      *runner/current/cli.mjs*) ;;
      *) if [ -f "$file" ]; then printf this; fi; return 0 ;;
    esac
  fi
  if [ -n "$folder" ]; then
    if legan_is_home "$folder"; then says=this; else says=another; fi
  fi
  if [ "${pid:-0}" -gt 0 ]; then
    if legan_is_hub "$pid"; then says="$says this"; elif [ "$?" = 2 ]; then says="$says another"; fi
  fi
  case "$says" in
    this|' this'|'this this') printf this ;;
    another|' another'|'another another') printf another ;;
    *) printf unknown ;;
  esac
}

legan_hub_unsure() {
  local line='The background service of a hub on this login may belong to another Legan, so it stays as it is.'
  if [ -f "$1" ]; then legan_say "$line If no other Legan uses it, delete its file: $1"
  elif [ "${2:-0}" -gt 0 ]; then legan_say "$line"
  fi
}

legan_stop_hub() {
  local i=0 name pid loaded owner cli="$LEGAN_HOME/runner/current/cli.mjs"
  if [ "$LEGAN_OS" = darwin ]; then
    loaded=$(launchctl print "$LEGAN_DOMAIN/app.legan.hub" </dev/null 2>/dev/null || true)
    pid=$(printf '%s\n' "$loaded" | sed -n 's/^[[:space:]]*pid = \([0-9][0-9]*\)$/\1/p' | sed -n 1p)
    owner=$(legan_hub_owner "$LEGAN_HUB_PLIST" "<string>$(legan_xml "$cli")</string>" "$loaded" "$pid")
    if [ "$owner" = unknown ]; then legan_hub_unsure "$LEGAN_HUB_PLIST" "$pid"; fi
    if [ "$owner" = this ]; then
      launchctl bootout "$LEGAN_DOMAIN/app.legan.hub" </dev/null >/dev/null 2>&1 || true
      while launchctl print "$LEGAN_DOMAIN/app.legan.hub" </dev/null >/dev/null 2>&1 && [ "$i" -lt 100 ]; do sleep 0.5; i=$((i + 1)); done
    fi
  else
    loaded=$(systemctl --user show legan-hub.service --property=ExecStart </dev/null 2>/dev/null || true)
    pid=$( (systemctl --user show legan-hub.service --property=MainPID </dev/null 2>/dev/null || true) | sed -n 's/^MainPID=\([0-9][0-9]*\)$/\1/p' | sed -n 1p)
    owner=$(legan_hub_owner "$LEGAN_HUB_UNIT_FILE" "$(legan_unit_exec "$cli")" "$loaded" "$pid")
    if [ "$owner" = unknown ]; then legan_hub_unsure "$LEGAN_HUB_UNIT_FILE" "$pid"; fi
    if [ "$owner" = this ]; then
      if ! systemctl --user show-environment </dev/null >/dev/null 2>&1; then
        legan_fail "The hub on this computer runs as a service of systemd, and this terminal can't reach it, so nothing was changed. Run this, then try again: export XDG_RUNTIME_DIR=/run/user/$(id -u)
If this computer has no systemd any more, delete $LEGAN_HUB_UNIT_FILE and try again."
      fi
      systemctl --user stop legan-hub.service </dev/null >/dev/null 2>&1 || true
    fi
  fi
  for name in background live; do
    for pid in $(legan_hub_pids "$name"); do
      legan_is_hub "$pid" || continue
      kill "$pid" 2>/dev/null || true
      i=0
      while legan_is_hub "$pid" && [ "$i" -lt 70 ]; do sleep 0.5; i=$((i + 1)); done
      if legan_is_hub "$pid"; then kill -9 "$pid" 2>/dev/null || true; fi
      i=0
      while legan_is_hub "$pid" && [ "$i" -lt 10 ]; do sleep 0.5; i=$((i + 1)); done
      if legan_is_hub "$pid"; then
        legan_fail "The hub on this computer can't be ended (process $pid), so Legan was not removed. Restart this computer, then run the command again."
      fi
    done
  done
  if [ "$owner" != this ]; then return 0; fi
  if [ "$LEGAN_OS" = darwin ]; then
    rm -f "$LEGAN_HUB_PLIST"
  else
    systemctl --user disable legan-hub.service </dev/null >/dev/null 2>&1 || true
    rm -f "$LEGAN_HUB_UNIT_FILE" "$(dirname "$LEGAN_HUB_UNIT_FILE")/default.target.wants/legan-hub.service"
    systemctl --user daemon-reload </dev/null >/dev/null 2>&1 || true
  fi
}

legan_service_of_another() {
  local file="$LEGAN_UNIT_FILE" pid folder='' line='The background service on this login belongs to Legan in another folder, so it stays as it is'
  if [ "$LEGAN_OS" = darwin ]; then
    file="$LEGAN_PLIST"
    pid=$( (launchctl print "$LEGAN_DOMAIN/$LEGAN_LABEL" </dev/null 2>/dev/null || true) | sed -n 's/^[[:space:]]*pid = \([0-9][0-9]*\)$/\1/p' | sed -n 1p)
  else
    pid=$( (systemctl --user show "$LEGAN_UNIT" --property=MainPID </dev/null 2>/dev/null || true) | sed -n 's/^MainPID=\([0-9][0-9]*\)$/\1/p' | sed -n 1p)
  fi
  if [ -f "$file" ]; then folder=$(legan_service_folder "$file"); fi
  if [ -z "$folder" ] || legan_is_home "$folder"; then
    if [ "${pid:-0}" = 0 ] || legan_runs "$pid" service; then return 1; elif [ "$?" != 2 ]; then return 1; fi
    legan_say "$line."
  else
    legan_say "$line: $file"
  fi
}

legan_stop_service() {
  local theirs="${1:-}"
  if [ -z "$theirs" ] && [ "$LEGAN_OS" = darwin ] && [ -f "$LEGAN_PLIST" ]; then
    launchctl bootout "$LEGAN_DOMAIN/$LEGAN_LABEL" </dev/null >/dev/null 2>&1 || true
    local i=0
    while launchctl print "$LEGAN_DOMAIN/$LEGAN_LABEL" </dev/null >/dev/null 2>&1 && [ "$i" -lt 20 ]; do sleep 0.5; i=$((i + 1)); done
  fi
  if [ -z "$theirs" ] && [ "$LEGAN_OS" = linux ] && [ -f "$LEGAN_UNIT_FILE" ] && command -v systemctl >/dev/null 2>&1; then
    systemctl --user stop "$LEGAN_UNIT" </dev/null >/dev/null 2>&1 || true
  fi
  if [ -f "$LEGAN_HOME/background.pid" ]; then
    local pid
    pid=$(cat "$LEGAN_HOME/background.pid" 2>/dev/null || true)
    case "$pid" in ''|*[!0-9]*) ;; *) if legan_runs "$pid" background; then kill "$pid" 2>/dev/null || true; fi ;; esac
    rm -f "$LEGAN_HOME/background.pid"
  fi
  local lock
  lock=$(cat "$LEGAN_HOME/runner.lock" 2>/dev/null || true)
  case "$lock" in ''|*[!0-9]*) ;; *)
    local i=0
    while kill -0 "$lock" 2>/dev/null && [ "$i" -lt 20 ]; do sleep 0.5; i=$((i + 1)); done
  ;; esac
}

legan_write_launchd() {
  local node="$1" cli="$2" path="$3"
  mkdir -p "$(dirname "$LEGAN_PLIST")"
  cat >"$LEGAN_PLIST.tmp" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>$LEGAN_LABEL</string>
  <key>ProgramArguments</key>
  <array>
    <string>$(legan_xml "$node")</string>
    <string>$(legan_xml "$cli")</string>
    <string>service</string>
  </array>
  <key>EnvironmentVariables</key>
  <dict>
    <key>PATH</key><string>$(legan_xml "$path")</string>
    <key>LEGAN_HOME</key><string>$(legan_xml "$LEGAN_HOME")</string>
  </dict>
  <key>WorkingDirectory</key><string>$(legan_xml "$LEGAN_HOME")</string>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key>
  <dict>
    <key>SuccessfulExit</key><false/>
  </dict>
  <key>ThrottleInterval</key><integer>10</integer>
  <key>StandardOutPath</key><string>/dev/null</string>
  <key>StandardErrorPath</key><string>$(legan_xml "$LEGAN_HOME/runner-errors.log")</string>
</dict>
</plist>
PLIST
  mv -f "$LEGAN_PLIST.tmp" "$LEGAN_PLIST"
}

legan_start_launchd() {
  launchctl enable "$LEGAN_DOMAIN/$LEGAN_LABEL" </dev/null >/dev/null 2>&1 || true
  local i=0
  until launchctl bootstrap "$LEGAN_DOMAIN" "$LEGAN_PLIST" </dev/null >/dev/null 2>&1; do
    i=$((i + 1))
    if [ "$i" -ge 10 ]; then
      legan_fail "macOS didn't accept Legan's background service. Log out and back in, then run the command again."
    fi
    sleep 1
  done
}

legan_write_systemd() {
  local node="$1" cli="$2" path="$3"
  mkdir -p "$(dirname "$LEGAN_UNIT_FILE")"
  cat >"$LEGAN_UNIT_FILE.tmp" <<UNIT
[Unit]
Description=Legan runner
After=network-online.target
StartLimitIntervalSec=0

[Service]
Type=simple
ExecStart=$(legan_unit_exec "$node") $(legan_unit_exec "$cli") service
WorkingDirectory=$(printf '%s' "$LEGAN_HOME" | sed -e 's/%/%%/g')
Environment=$(legan_unit_env "PATH=$path")
Environment=$(legan_unit_env "LEGAN_HOME=$LEGAN_HOME")
Restart=on-failure
RestartSec=5
KillMode=mixed
TimeoutStopSec=15

[Install]
WantedBy=default.target
UNIT
  mv -f "$LEGAN_UNIT_FILE.tmp" "$LEGAN_UNIT_FILE"
}

legan_start_systemd() {
  systemctl --user daemon-reload </dev/null
  systemctl --user enable "$LEGAN_UNIT" </dev/null >/dev/null 2>&1
  systemctl --user restart "$LEGAN_UNIT" </dev/null
}

legan_start_background() {
  local node="$1" cli="$2" path="$3"
  if command -v setsid >/dev/null 2>&1; then
    PATH="$path" LEGAN_HOME="$LEGAN_HOME" nohup setsid "$node" "$cli" background </dev/null >/dev/null 2>&1 &
  else
    PATH="$path" LEGAN_HOME="$LEGAN_HOME" nohup "$node" "$cli" background </dev/null >/dev/null 2>&1 &
  fi
}

legan_start_service() {
  local node="$LEGAN_HOME/node/bin/node" cli="$LEGAN_HOME/runner/current/cli.mjs" path="$1"
  if [ "$LEGAN_SERVICE" = launchd ]; then
    legan_write_launchd "$node" "$cli" "$path"
    legan_start_launchd
  elif [ "$LEGAN_SERVICE" = systemd ]; then
    legan_write_systemd "$node" "$cli" "$path"
    legan_start_systemd
  else
    legan_start_background "$node" "$cli" "$path"
  fi
}

legan_linger() {
  loginctl show-user "$(id -u)" --property=Linger </dev/null 2>/dev/null | sed -n 's/^Linger=//p' || true
}

legan_stay_on() {
  if [ "$LEGAN_SERVICE" != systemd ] || [ "$(legan_linger)" != no ]; then return 0; fi
  if [ ! -f "$LEGAN_HOME/linger" ]; then loginctl --no-ask-password enable-linger "$(id -un)" </dev/null >/dev/null 2>&1 || true; fi
  if [ "$(legan_linger)" = yes ]; then
    LEGAN_LINGER=on
    : >"$LEGAN_HOME/linger"
  else
    LEGAN_LINGER=off
  fi
}

legan_root() {
  local why='Legan runs as you, not as the administrator, so it only reaches your own files and your own Claude Code or Codex.'
  if [ "$(uname -s)" != Linux ] || [ "${SUDO_USER:-root}" != root ]; then
    legan_fail "$why Run the command again without sudo, in your own terminal."
  fi
  legan_fail "$why You are logged in as root. If this computer has no other user yet, make one first. On Ubuntu or Debian, run:

  adduser legan
  adduser legan sudo
  install -d -m 700 -o legan -g legan /home/legan/.ssh
  install -m 600 -o legan -g legan ~/.ssh/authorized_keys /home/legan/.ssh/

The last two let the new user log in with your SSH key. Skip them if you log in with a password.
Then log out, log in as the new user (ssh legan@ and this computer's address), and run the command from Legan there. Don't switch to it with su: su starts no systemd session, so Legan could not run as a service."
}

legan_service_path() {
  printf '%s' "${PATH:-/usr/bin:/bin}:$HOME/.local/bin:$HOME/.claude/local:$HOME/.npm-global/bin:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin"
}

legan_wait_running() {
  local i=0 pid
  while [ "$i" -lt 40 ]; do
    pid=$(cat "$LEGAN_HOME/runner.lock" 2>/dev/null || true)
    case "$pid" in ''|*[!0-9]*) ;; *) if kill -0 "$pid" 2>/dev/null; then return 0; fi ;; esac
    if [ -f "$LEGAN_HOME/disconnected" ]; then return 1; fi
    sleep 0.5
    i=$((i + 1))
  done
  return 1
}

legan_install_node() {
  local key="$LEGAN_OS-$LEGAN_ARCH" sha name dir
  name="node-v$LEGAN_NODE_VERSION-$key"
  dir="$LEGAN_HOME/runtime/$name"
  if [ -x "$dir/bin/node" ] && "$dir/bin/node" --version </dev/null >/dev/null 2>&1; then return 0; fi
  sha=$(legan_node_sha "$key") || legan_fail "Legan doesn't have a runtime for this computer ($key) yet."
  legan_say "Downloading what Legan needs to run (about 55 MB, only the first time)…"
  legan_fetch "$LEGAN_NODE_MIRROR/v$LEGAN_NODE_VERSION/$name.tar.gz" "$LEGAN_TMP/node.tar.gz"
  legan_verify "$LEGAN_TMP/node.tar.gz" "$sha" 'the runtime'
  mkdir -p "$LEGAN_TMP/node"
  tar -xzf "$LEGAN_TMP/node.tar.gz" -C "$LEGAN_TMP/node" "$name/bin/node"
  rm -f "$LEGAN_TMP/node.tar.gz"
  "$LEGAN_TMP/node/$name/bin/node" --version </dev/null >/dev/null 2>&1 || legan_fail "The runtime Legan downloaded won't start on this computer ($key)."
  mkdir -p "$LEGAN_HOME/runtime"
  rm -rf "$dir"
  mv "$LEGAN_TMP/node/$name" "$dir"
}

legan_runner_ok() {
  local dir="$1" files sha name
  [ -d "$dir" ] || return 1
  files=$(legan_runner_files)
  while read -r sha name; do
    [ -n "$name" ] || continue
    [ -f "$dir/$name" ] || return 1
    [ "$(legan_sha256 "$dir/$name")" = "$sha" ] || return 1
  done <<EOF
$files
EOF
}

legan_install_runner() {
  local dir="$LEGAN_HOME/runner/$LEGAN_RUNNER_VERSION" files sha name
  if legan_runner_ok "$dir"; then return 0; fi
  legan_say "Downloading the Legan runner ${LEGAN_RUNNER_VERSION}…"
  mkdir -p "$LEGAN_TMP/runner"
  files=$(legan_runner_files)
  while read -r sha name; do
    [ -n "$name" ] || continue
    legan_fetch "$LEGAN_DOWNLOADS/runner/$LEGAN_RUNNER_VERSION/$name" "$LEGAN_TMP/runner/$name"
    legan_verify "$LEGAN_TMP/runner/$name" "$sha" "the Legan runner ($name)"
  done <<EOF
$files
EOF
  mkdir -p "$LEGAN_HOME/runner"
  rm -rf "$dir"
  mv "$LEGAN_TMP/runner" "$dir"
}

legan_launcher() {
  printf '#!/usr/bin/env bash\nexport LEGAN_HOME=%s\n' "$(legan_quote "$LEGAN_HOME")"
  cat <<'LAUNCHER'
case "${1:-}" in
  uninstall)
    script=$("$LEGAN_HOME/node/bin/node" "$LEGAN_HOME/runner/current/cli.mjs" uninstaller </dev/null 2>/dev/null) || script=''
    case "$script" in '#!'*'legan_main "$@"') exec bash -c "$script" legan --uninstall ;; esac
    printf 'Legan needs its runner to remove itself, and the runner in %s does not answer. Nothing was removed. Run the install command from Legan (Router) again, then run this command again.\n' "$LEGAN_HOME" >&2
    exit 1
    ;;
  restart) exec bash "$LEGAN_HOME/bin/legan-setup" --restart ;;
esac
exec "$LEGAN_HOME/node/bin/node" "$LEGAN_HOME/runner/current/cli.mjs" "$@"
LAUNCHER
}

legan_write_launcher() {
  mkdir -p "$LEGAN_HOME/bin"
  {
    printf '#!/usr/bin/env bash\nset -Eeuo pipefail\n'
    declare -p LEGAN_RUNNER_VERSION LEGAN_NODE_VERSION LEGAN_LABEL LEGAN_UNIT
    printf 'LEGAN_STEP=starting\nLEGAN_TMP=\n'
    declare -f
    printf 'legan_main "$@"\n'
  } >"$LEGAN_TMP/legan-setup"
  legan_launcher >"$LEGAN_TMP/legan"
  chmod 700 "$LEGAN_TMP/legan-setup" "$LEGAN_TMP/legan"
  mv -f "$LEGAN_TMP/legan-setup" "$LEGAN_HOME/bin/legan-setup"
  mv -f "$LEGAN_TMP/legan" "$LEGAN_HOME/bin/legan"
}

legan_names() {
  local number='(\.[0-9]+\.tmp)?' day='[0-9]{4}-[0-9]{2}-[0-9]{2}' version='[0-9]+\.[0-9]+\.[0-9]+'
  case "$1" in
    .) printf '%s' "^(command|runner\.lock(\.started)?|runner(-errors)?\.log|runner\.log\.1|downloads|disconnected|background\.pid|linger|proxy(-live)?\.json|proxy-check|hub\.log(\.lock|(\.1)?(\.next)?)|((runner|runner-state|repos|hub-use)\.json|accounts\.(json|(shared-)?key|signed-in))$number)\$" ;;
    ./hub) printf '%s' "^(hub\.log(\.lock|(\.1)?(\.next)?)|hub-use\.json$number)\$" ;;
    bin) printf '%s' "^legan(-setup|$number)\$" ;;
    runtime) printf '%s' "^node-v$version-(linux|darwin)-(x64|arm64)\$" ;;
    runner) printf '%s' "^$version(\.part)?\$" ;;
    runner/files) printf '%s' '^(failures|current\.[0-9]+\.tmp)$' ;;
    runner-runs) printf '%s' "^[0-9a-f]{32}\.jsonl$number\$" ;;
    runner-left) printf '%s' '^[A-Za-z0-9][A-Za-z0-9_-]*\.json(\.[0-9]+\.tmp)?$' ;;
    sources) printf '%s' "^list\.json$number\$" ;;
    sources/runs) printf '%s' '^run-[A-Za-z0-9]{6}$' ;;
    sources/run) printf '%s' '^(key|settings\.json|agent)$' ;;
    proxy-sessions) printf '%s' "^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}\.json$number\$" ;;
    hub-sessions) printf '%s' '^[0-9]+-[0-9a-f]{16}$' ;;
    hub) printf '%s' "^(errors\.log|(guests|limits)\.ended\.json|(hub|accounts|callers|joined|forgotten|invites|guests|limits|live|background|asked|seen|usage-sent|wait|heard)\.json$number|lists\.(lock\.[0-9]+|[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}\.tmp$number))\$" ;;
    hub/usage) printf '%s' "^(ledger\.json$number|stopped)\$" ;;
    hub/usage/days) printf '%s' "^$day\.json$number\$" ;;
    hub/usage/records) printf '%s' "^$day\.jsonl\$" ;;
    grok) printf '%s' '^(checked|refused)\.json(\.[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}\.tmp)?$' ;;
    grok/runs) printf '%s' '^[0-9]+-[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' ;;
    grok/in-use) printf '%s' '^[0-9a-f]{32}$' ;;
    grok/in-use/notes) printf '%s' '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}(\.half)?$' ;;
    grok/conversations|grok/used) printf '%s' '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' ;;
    node/link) printf '%s' "/runtime/node-v$version-(linux|darwin)-(x64|arm64)\$" ;;
    runner/link) printf '%s' "/runner/$version\$" ;;
    setup) printf '%s' '^\.setup\.[A-Za-z0-9]{6}$' ;;
    lent) printf '%s' '^lent-check-[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' ;;
  esac
}

legan_named() {
  local names
  names=$(legan_names "$2")
  [[ "$1" =~ $names ]]
}

legan_real_folder() { [ -d "$1" ] && [ ! -L "$1" ]; }

legan_own_link() { [ -L "$1" ] && legan_named "$(readlink "$1")" "$2"; }

legan_drop_files() {
  local entry
  for entry in "$1"/* "$1"/.[!.]*; do
    if legan_real_folder "$entry"; then continue; fi
    if [ -e "$entry" ] || [ -L "$entry" ]; then
      if legan_named "${entry##*/}" "$2"; then rm -f "$entry"; fi
    fi
  done
}

legan_drop_folders() {
  local entry
  for entry in "$1"/* "$1"/.[!.]*; do
    if legan_real_folder "$entry" && legan_named "${entry##*/}" "$2" && [ "${entry##*/}" != "${3:-}" ]; then rm -rf "$entry"; fi
  done
}

legan_only_files() {
  local entry
  for entry in "$1"/* "$1"/.[!.]*; do
    if [ -e "$entry" ] || [ -L "$entry" ]; then
      if [ -d "$entry" ] || [ -L "$entry" ] || ! legan_named "${entry##*/}" "$2"; then return 1; fi
    fi
  done
}

legan_drop_empty() {
  if legan_real_folder "$1"; then rmdir "$1" 2>/dev/null || true; fi
}

legan_open_folders() { find "$1" -type d ! -perm -700 -exec chmod u+rwx {} \; 2>/dev/null || true; }

legan_begins() { [ -f "$1" ] && [ ! -L "$1" ] && [[ "$(head -c "${#2}" "$1" 2>/dev/null || true)" == "$2" ]]; }

legan_grok_check() { legan_real_folder "$1/home" && legan_real_folder "$1/empty"; }

legan_grok_home() {
  if ! legan_real_folder "$1" || ! legan_named "${1##*/}" "$2"; then return 1; fi
  if [ "$2" = grok/runs ] || legan_real_folder "$1/sessions"; then return 0; fi
  [ -f "$1/config.toml" ] && [ ! -L "$1/config.toml" ]
}

legan_grok_kept() {
  local folder="$LEGAN_HOME/grok" part entry
  if ! legan_real_folder "$folder"; then return 1; fi
  if legan_begins "$folder/checked.json" '{"version":' || legan_begins "$folder/refused.json" '{"version":'; then return 0; fi
  for part in runs conversations; do
    if ! legan_real_folder "$folder/$part"; then continue; fi
    for entry in "$folder/$part"/*; do
      if legan_grok_home "$entry" "grok/$part"; then return 0; fi
    done
  done
  return 1
}

legan_boot() {
  if [ "$LEGAN_OS" = linux ]; then cat /proc/sys/kernel/random/boot_id 2>/dev/null || true
  else /usr/sbin/sysctl -n kern.bootsessionuuid 2>/dev/null || true
  fi
}

legan_start_of() {
  local said
  if [ "$LEGAN_OS" = linux ]; then
    said=$(cat "/proc/$1/stat" 2>/dev/null) || return 0
    printf '%s %s' "$(legan_boot)" "$(printf '%s' "${said##*)}" | awk '{ print $20 }')"
  else
    env -i PATH=/bin:/usr/bin TZ=UTC LC_ALL=C /bin/ps -o lstart= -p "$1" 2>/dev/null | sed 's/^[[:space:]]*//; s/[[:space:]]*$//' || true
  fi
}

legan_hidden_grok() {
  local one said
  for one in /proc/[0-9]*; do
    if [ -r "$one/environ" ]; then continue; fi
    said=''
    { read -r said <"$one/comm"; } 2>/dev/null || true
    case "$said" in *grok*) return 0 ;; esac
  done
  return 1
}

legan_mark_is_gone() {
  local all
  if [ "$LEGAN_OS" = darwin ]; then
    all=$(/bin/ps -A -Eww -o command= 2>/dev/null) || return 1
    case " ${all//$'\n'/ } " in *" LEGAN_KEPT=$1 "*) return 1 ;; esac
    return 0
  fi
  if ! printf 'a\0b\0' | grep -qzxF b 2>/dev/null; then return 1; fi
  if [ -n "$(grep -slzxF "LEGAN_KEPT=$1" /proc/[0-9]*/environ 2>/dev/null || true)" ]; then return 1; fi
  ! legan_hidden_grok
}

legan_note_ended() {
  local text boot now form='^\{"kind":"([a-z]+)","pid":([0-9]+),"started":"([^"]+)","boot":"([^"]+)"\}$'
  text=$(head -c 1000 "$1" 2>/dev/null || true)
  if ! [[ "$text" =~ $form ]] || [[ "$1" == *.half ]]; then
    [ -n "$(find "$1" -mmin +1 -print 2>/dev/null || true)" ]
    return
  fi
  local pid="${BASH_REMATCH[2]}" started="${BASH_REMATCH[3]}" noted="${BASH_REMATCH[4]}"
  boot=$(legan_boot)
  if [ -z "$boot" ]; then return 1; fi
  if [ "$boot" != "$noted" ]; then return 0; fi
  now=$(legan_start_of "$pid")
  if [ "$now" = "$started" ]; then return 1; fi
  if [ -z "$now" ] && kill -0 "$pid" 2>/dev/null; then return 1; fi
  legan_mark_is_gone "${1##*/}"
}

legan_drop_notes() {
  local all="$HOME/.legan/grok/in-use" folder note
  for folder in "$HOME/.legan" "$HOME/.legan/grok" "$all"; do
    if ! legan_real_folder "$folder"; then return 0; fi
  done
  for folder in "$all"/*; do
    if ! legan_real_folder "$folder" || ! legan_named "${folder##*/}" grok/in-use; then continue; fi
    for note in "$folder"/*; do
      if [ -f "$note" ] && [ ! -L "$note" ] && legan_named "${note##*/}" grok/in-use/notes && legan_note_ended "$note"; then rm -f "$note"; fi
    done
    legan_drop_empty "$folder"
  done
  legan_drop_empty "$all"
}

legan_still_works() {
  local home all said
  home=$(CDPATH='' cd -- "$LEGAN_HOME" && pwd -P) || return 0
  all=$(ps -ww -U "$(id -u)" -o command= 2>/dev/null) || return 0
  while IFS= read -r said; do
    case "$said" in
      *" $home/runner/"*/keeper.mjs|*" $home/runner/"*'/cli.mjs service'|*" ${LEGAN_HOME%/}/runner/"*'/cli.mjs service') return 0 ;;
    esac
  done <<<"$all"
  return 1
}

legan_work_ended() {
  local i=0
  while legan_still_works; do
    if [ "$i" -ge 40 ]; then return 1; fi
    sleep 0.5
    i=$((i + 1))
  done
}

legan_drop_own() {
  local folder="$LEGAN_HOME/$1" entry
  case "$1" in
    hub|hub/*) if [ ! -d "$folder" ]; then return 0; fi ;;
    *) if ! legan_real_folder "$folder"; then return 0; fi ;;
  esac
  case "$1" in
    hub) legan_drop_own hub/usage ;;
    grok)
      for entry in runs conversations used; do legan_drop_own "grok/$entry"; done
      if legan_real_folder "$folder/check" && legan_grok_check "$folder/check"; then
        legan_open_folders "$folder/check"
        rm -rf "$folder/check" 2>/dev/null || true
      fi
      for entry in "$folder"/checked.json* "$folder"/refused.json*; do
        if legan_named "${entry##*/}" grok && legan_begins "$entry" '{"version":'; then rm -f "$entry"; fi
      done
      legan_drop_empty "$folder"
      return 0
      ;;
    grok/runs|grok/conversations)
      for entry in "$folder"/*; do
        if legan_grok_home "$entry" "$1"; then
          legan_open_folders "$entry"
          rm -rf "$entry" 2>/dev/null || true
        fi
      done
      legan_drop_empty "$folder"
      return 0
      ;;
    grok/used)
      for entry in "$folder"/*; do
        if legan_named "${entry##*/}" "$1" && legan_begins "$entry" '{"used":'; then rm -f "$entry"; fi
      done
      legan_drop_empty "$folder"
      return 0
      ;;
    hub/usage) legan_drop_own hub/usage/days; legan_drop_own hub/usage/records ;;
    sources)
      for entry in "$folder"/*; do
        if legan_real_folder "$entry" && legan_named "${entry##*/}" sources/runs && legan_only_files "$entry" sources/run; then
          legan_drop_files "$entry" sources/run
          legan_drop_empty "$entry"
        fi
      done
      ;;
    runner)
      if legan_own_link "$folder/current" runner/link; then rm -f "$folder/current"; fi
      legan_drop_files "$folder" runner/files
      ;;
  esac
  case "$1" in
    runner|runtime|hub-sessions) legan_drop_folders "$folder" "$1" ;;
    *) legan_drop_files "$folder" "$1" ;;
  esac
  legan_drop_empty "$folder"
}

legan_say_left() {
  local folder="$1" entry
  shift
  for entry in "$folder"/* "$folder"/.[!.]*; do
    if [ -e "$entry" ] || [ -L "$entry" ]; then
      case " $* .DS_Store " in *" ${entry##*/} "*) continue ;; esac
      legan_say "Everything else in $folder is left as it is."
      return 0
    fi
  done
}

legan_prune() {
  if legan_real_folder "$LEGAN_HOME/runtime"; then
    legan_drop_folders "$LEGAN_HOME/runtime" runtime "node-v$LEGAN_NODE_VERSION-$LEGAN_OS-$LEGAN_ARCH"
    legan_say_left "$LEGAN_HOME/runtime" "node-v$LEGAN_NODE_VERSION-$LEGAN_OS-$LEGAN_ARCH"
  fi
  if legan_real_folder "$LEGAN_HOME/runner"; then
    legan_drop_folders "$LEGAN_HOME/runner" runner "$LEGAN_RUNNER_VERSION"
    legan_drop_files "$LEGAN_HOME/runner" runner/files
    legan_say_left "$LEGAN_HOME/runner" "$LEGAN_RUNNER_VERSION" current
  fi
}

legan_resolve() {
  local rest="$1" at=/ part next
  case "$rest" in /*) ;; *) at=$(pwd -P) ;; esac
  while [ -n "$rest" ]; do
    part="${rest%%/*}"
    case "$rest" in */*) rest="${rest#*/}" ;; *) rest='' ;; esac
    case "$part" in
      ''|.) ;;
      ..) at="${at%/*}"; at="${at:-/}" ;;
      *)
        next="${at%/}/$part"
        at=$(CDPATH='' cd -- "$next" 2>/dev/null && pwd -P) || at="$next"
        ;;
    esac
  done
  if [ "$LEGAN_OS" = darwin ]; then at=$(printf '%s' "$at" | tr '[:upper:]' '[:lower:]'); fi
  printf '%s' "$at"
}

legan_holds() {
  case "${2%/}/" in "${1%/}/"*) return 0 ;; esac
  return 1
}

legan_wrong_place() {
  local at home system
  at=$(legan_resolve "$LEGAN_HOME")
  home=$(legan_resolve "$HOME")
  for system in /usr /opt /nix /bin /sbin /lib /lib32 /lib64 /etc; do
    if legan_holds "$at" "$system" || legan_holds "$at" "$(legan_resolve "$system")"; then printf 'a system folder, or to a folder that holds one'; return 0; fi
  done
  if [ "$at" = "$home" ]; then printf 'your home folder'
  elif legan_holds "$at" "$home"; then printf 'a folder that holds your home folder'
  fi
}

legan_is_own() {
  local folder="$1" name="$2" entry="$LEGAN_HOME/$1/$2"
  if [ "$name" = .DS_Store ]; then return 0; fi
  case "$folder/$name" in
    ./tasks|./unsent|./work) legan_real_folder "$entry"; return ;;
    ./node) legan_own_link "$entry" node/link; return ;;
    ./bin|./runtime|./runner|./runner-runs|./runner-left|./sources|./proxy-sessions|./hub|./hub-sessions|./grok)
      if ! legan_real_folder "$entry"; then return 1; fi
      for entry in "$entry"/* "$entry"/.[!.]*; do
        if [ -e "$entry" ] || [ -L "$entry" ]; then legan_is_own "$name" "${entry##*/}" || return 1; fi
      done
      return 0
      ;;
    hub/usage|grok/runs|grok/conversations|grok/used|grok/in-use|grok/check) legan_real_folder "$entry"; return ;;
    runner/current) legan_own_link "$entry" runner/link; return ;;
  esac
  if legan_real_folder "$entry"; then
    case "$folder" in
      .) legan_named "$name" setup || legan_named "$name" lent ;;
      runner|runtime|hub-sessions) legan_named "$name" "$folder" ;;
      sources) legan_named "$name" sources/runs ;;
      *) return 1 ;;
    esac
    return
  fi
  case "$folder" in
    runner) legan_named "$name" runner/files ;;
    runtime|hub-sessions) return 1 ;;
    *) legan_named "$name" "$folder" ;;
  esac
}

legan_holds_others() {
  local entry
  if [ "$(legan_resolve "$LEGAN_HOME")" = "$(legan_resolve "$HOME/.legan")" ]; then return 1; fi
  for entry in "$LEGAN_HOME"/* "$LEGAN_HOME"/.[!.]*; do
    if [ -e "$entry" ] || [ -L "$entry" ]; then legan_is_own . "${entry##*/}" || return 0; fi
  done
  return 1
}

legan_own_place() {
  local set_to
  set_to=$(legan_wrong_place)
  if [ -z "$set_to" ] && legan_holds_others; then set_to='a folder that already has other files in it'; fi
  if [ -n "$set_to" ]; then
    legan_fail "LEGAN_HOME on this computer is set to $set_to ($LEGAN_HOME). Legan needs a folder of its own, so nothing was installed. Set LEGAN_HOME to a new folder, then run a fresh command from Add computer in Legan (Router) in the same terminal."
  fi
}

legan_forget() {
  local node="$LEGAN_HOME/node/bin/node" cli="$LEGAN_HOME/runner/current/cli.mjs" said='' told=no
  if [ ! -f "$LEGAN_HOME/runner.json" ]; then return 0; fi
  if [ -x "$node" ] && [ -f "$cli" ] && LEGAN_TMP=$(mktemp -d "$LEGAN_HOME/.setup.XXXXXX" 2>/dev/null) && (umask 077; cat "$LEGAN_HOME/runner.json" >"$LEGAN_TMP/runner.json") 2>/dev/null; then
    if said=$(LEGAN_HOME="$LEGAN_TMP" "$node" "$cli" forget </dev/null 2>/dev/null); then told=yes; fi
  fi
  legan_cleanup
  LEGAN_TMP=''
  if [ -n "$said" ]; then legan_say "$said"; fi
  case "$told$said" in
    yes*|*'forget this computer'*) ;;
    *) legan_say "Couldn't tell Legan to forget this computer. Remove it in Legan (Router)." ;;
  esac
}

legan_remaining() {
  local folder="$LEGAN_HOME/$1" size='' usage
  case "$folder" in /*) ;; *) folder="$PWD/$folder" ;; esac
  if [ -L "$folder" ] || [ ! -d "$folder" ]; then return 0; fi
  if [ -r "$folder" ] && [ -z "$(find "$folder" -mindepth 1 -maxdepth 1 -print 2>/dev/null | head -c 1 || true)" ]; then
    if [ "$1" != work ]; then legan_drop_empty "$folder"; fi
    return 0
  fi
  if usage=$(
    exec 2>/dev/null
    if command -v timeout >/dev/null; then timeout 2 du -sk "$folder"
    else perl -e 'alarm 2; exec @ARGV' du -sk "$folder"; fi
  ); then
    size=$(printf '%s' "$usage" | awk 'NR==1 { n=$1; i=1; while(n>=1024 && i<4){n/=1024;i++} printf " (about %.1f %sB)", n, substr("KMGT",i,1) }')
  fi
  legan_say "$2 are still in $folder$size.$3 Delete that folder yourself when you no longer need them."
}

legan_drop_code() {
  local node="$LEGAN_HOME/node/bin/node" cli="$LEGAN_HOME/runner/current/cli.mjs"
  if [ -x "$node" ] && [ -f "$cli" ] && [ -f "$LEGAN_HOME/repos.json" ]; then LEGAN_HOME="$LEGAN_HOME" "$node" "$cli" drop-code </dev/null >/dev/null 2>&1 || true; fi
}

legan_uninstall() {
  LEGAN_STEP='removing Legan'
  local hub=no sources=no linger=no grok=no theirs='' file place="$LEGAN_HOME/grok"
  case "$place" in /*) ;; *) place="$PWD/$place" ;; esac
  if legan_grok_kept; then
    grok=yes
    legan_say "This also removes the conversations and settings that Legan kept for Grok Build in $place. Your own Grok Build and its sign-in stay as they are."
  fi
  if [ -d "$LEGAN_HOME/hub" ]; then
    for file in "$LEGAN_HOME"/hub/*.json; do if legan_named "${file##*/}" hub; then hub=yes; fi; done
  fi
  if [ -f "$LEGAN_HOME/sources/list.json" ] && [ ! -L "$LEGAN_HOME/sources" ]; then sources=yes; fi
  if [ "$(legan_linger)" = yes ]; then
    if [ -f "$LEGAN_HOME/linger" ]; then linger=ours; else linger=theirs; fi
  fi
  legan_stop_hub
  if legan_service_of_another; then theirs=yes; fi
  legan_stop_service "$theirs"
  legan_drop_code
  legan_drop_own hub
  legan_drop_files "$LEGAN_HOME" ./hub
  if [ -z "$theirs" ] && [ -f "$LEGAN_PLIST" ]; then rm -f "$LEGAN_PLIST"; fi
  if [ -z "$theirs" ] && [ -f "$LEGAN_UNIT_FILE" ]; then
    systemctl --user disable "$LEGAN_UNIT" </dev/null >/dev/null 2>&1 || true
    rm -f "$LEGAN_UNIT_FILE"
    systemctl --user daemon-reload </dev/null >/dev/null 2>&1 || true
  fi
  legan_forget
  if [ -L "$HOME/.local/bin/legan" ] && [ "$(readlink "$HOME/.local/bin/legan")" = "$LEGAN_HOME/bin/legan" ]; then rm -f "$HOME/.local/bin/legan"; fi
  if legan_own_link "$LEGAN_HOME/node" node/link; then rm -f "$LEGAN_HOME/node"; fi
  for file in runtime runner runner-runs runner-left sources proxy-sessions hub-sessions hub bin; do legan_drop_own "$file"; done
  if [ "$grok" = yes ] || legan_real_folder "$LEGAN_HOME/grok/in-use" || legan_real_folder "$LEGAN_HOME/grok/check"; then
    if legan_work_ended; then
      legan_drop_notes
      legan_drop_own grok
    else grok=busy
    fi
  else legan_drop_notes
  fi
  legan_drop_folders "$LEGAN_HOME" setup
  legan_drop_files "$LEGAN_HOME" .
  legan_say 'Legan is removed from this computer. Its background service, the runner and the key that linked this computer are gone.'
  if [ "$hub" = yes ]; then legan_say 'The hub on this computer is gone too, with every account and key in it. A key still works at its provider until you end it there.'; fi
  if [ "$sources" = yes ]; then legan_say 'The AI addresses on this computer are gone too, with their keys. A key still works at its provider until you end it there.'; fi
  case "$grok" in
    yes) if ! legan_grok_kept; then legan_say 'The conversations that Legan kept for Grok Build are gone too.'; fi ;;
    busy) legan_say "Work that Legan started may still be going on, so $place is still there. Delete that folder yourself when it has ended." ;;
  esac
  case "$linger" in
    ours) legan_say "The services of your user account still run while you are logged out. Legan turned that on and leaves it, because other programs may need it. To turn it off, run: loginctl disable-linger $(legan_quote "$(id -un)")" ;;
    theirs) legan_say "The services of your user account still run while you are logged out. That setting stays on, because other programs may need it. To turn it off, run: sudo loginctl disable-linger $(legan_quote "$(id -un)")" ;;
  esac
  legan_remaining work 'Build folders' ' They hold copies of your code and installed packages. Legan no longer cleans them up. Finished builds also have a branch in your repository.'
  legan_remaining tasks 'Your task folders' ' They hold the files from your Legan work. Legan doesn’t delete them.'
  legan_remaining unsent 'Answers that Legan couldn’t store' ' Legan no longer cleans them up.'
  rmdir "$LEGAN_HOME" 2>/dev/null || true
  if [ "$grok" = yes ] && legan_real_folder "$LEGAN_HOME/grok"; then legan_say_left "$LEGAN_HOME/grok"; fi
  if [ "$grok" = no ]; then legan_say_left "$LEGAN_HOME" tasks unsent work
  else legan_say_left "$LEGAN_HOME" tasks unsent work grok
  fi
  LEGAN_STEP='done'
}

legan_main() {
  local mode=install code="${LEGAN_CODE:-}" arg
  unset LEGAN_CODE
  for arg in "$@"; do
    case "$arg" in
      --uninstall) mode=uninstall ;;
      --restart) mode=restart ;;
      -*) legan_fail "The command has an option Legan doesn't know ($arg). Copy the command from Legan again." ;;
      *) code="$arg" ;;
    esac
  done

  trap 'legan_unexpected $?' ERR
  trap legan_cleanup EXIT
  umask 077

  if [ "$(id -u)" = 0 ]; then
    legan_root
  fi
  if [ -z "${HOME:-}" ] || [ ! -d "$HOME" ]; then
    legan_fail 'Your home folder could not be found, so Legan has nowhere to install. Open a normal terminal window and run the command again.'
  fi

  LEGAN_HOME="${LEGAN_HOME:-$HOME/.legan}"
  while [ "${LEGAN_HOME%/}" != "$LEGAN_HOME" ] && [ "$LEGAN_HOME" != / ]; do LEGAN_HOME="${LEGAN_HOME%/}"; done
  LEGAN_SERVER="${LEGAN_SERVER:-https://legan.app}"
  LEGAN_SERVER="${LEGAN_SERVER%/}"
  LEGAN_DOWNLOADS="${LEGAN_DOWNLOADS:-$LEGAN_SERVER}"
  LEGAN_DOWNLOADS="${LEGAN_DOWNLOADS%/}"
  LEGAN_NODE_MIRROR="${LEGAN_NODE_MIRROR:-https://nodejs.org/dist}"
  LEGAN_NODE_MIRROR="${LEGAN_NODE_MIRROR%/}"

  LEGAN_STEP='checking this computer'
  legan_platform
  legan_paths
  legan_service_kind

  if [ "$mode" = uninstall ]; then legan_uninstall; return 0; fi
  if [ "$mode" = restart ]; then
    legan_stop_service
    legan_start_service "$(legan_service_path)"
    legan_say 'Legan is starting again in the background.'
    LEGAN_STEP='done'
    return 0
  fi

  legan_need_tools
  legan_check_url "$LEGAN_SERVER"
  legan_check_url "$LEGAN_DOWNLOADS"
  legan_check_url "$LEGAN_NODE_MIRROR"
  if [ -z "$code" ] && [ ! -f "$LEGAN_HOME/runner.json" ]; then
    legan_fail 'This command is missing its connection code. Copy the whole command from Legan (Router) and run it again.'
  fi

  if [ ! -f "$LEGAN_HOME/runner.json" ]; then legan_own_place; fi

  mkdir -p "$LEGAN_HOME"
  chmod 700 "$LEGAN_HOME"
  LEGAN_TMP=$(mktemp -d "$LEGAN_HOME/.setup.XXXXXX")

  LEGAN_STEP='downloading the runtime'
  legan_install_node
  LEGAN_STEP='downloading the runner'
  legan_install_runner

  local node="$LEGAN_HOME/runtime/node-v$LEGAN_NODE_VERSION-$LEGAN_OS-$LEGAN_ARCH/bin/node"
  local cli="$LEGAN_HOME/runner/$LEGAN_RUNNER_VERSION/cli.mjs"
  local path
  path=$(legan_service_path)

  LEGAN_STEP='stopping the running copy'
  legan_stop_service

  local paired=0
  if [ -n "$code" ]; then
    LEGAN_STEP='connecting this computer'
    if ! LEGAN_CODE="$code" LEGAN_HOME="$LEGAN_HOME" "$node" "$cli" pair --server "$LEGAN_SERVER" </dev/null; then
      if [ -f "$LEGAN_HOME/runner.json" ] && [ -x "$LEGAN_HOME/node/bin/node" ] && [ -f "$LEGAN_HOME/runner/current/cli.mjs" ]; then
        legan_start_service "$path" || true
      fi
      LEGAN_STEP='done'
      exit 1
    fi
    paired=1
  fi
  code=''

  LEGAN_STEP='setting up the background service'
  ln -sfn "$LEGAN_HOME/runtime/node-v$LEGAN_NODE_VERSION-$LEGAN_OS-$LEGAN_ARCH" "$LEGAN_HOME/node"
  ln -sfn "$LEGAN_HOME/runner/$LEGAN_RUNNER_VERSION" "$LEGAN_HOME/runner/current"
  if [ ! -d "$LEGAN_HOME/downloads" ]; then printf '%s\n' "$LEGAN_DOWNLOADS" >"$LEGAN_HOME/downloads"; fi
  legan_write_launcher
  legan_start_service "$path"
  legan_prune

  local command
  command=$(LEGAN_HOME="$LEGAN_HOME" "$node" "$cli" link </dev/null 2>/dev/null) || command=''
  if [ -z "$command" ]; then command="$LEGAN_HOME/bin/legan"; fi

  LEGAN_STEP='checking the connection'
  local running=yes
  legan_wait_running || running=no
  LEGAN_LINGER=''
  if [ "$running" = yes ]; then legan_stay_on; fi

  local status=0
  PATH="$path" LEGAN_SETUP=1 LEGAN_PAIRED="$paired" LEGAN_HOME="$LEGAN_HOME" "$node" "$cli" status </dev/null || status=$?

  local log_display="$LEGAN_HOME/runner.log"
  case "$log_display" in
    "$HOME"/*) log_display="~${log_display#"$HOME"}" ;;
  esac
  local c_dim='' c_cmd='' c_rst=''
  if [ -t 1 ] && [ -z "${NO_COLOR:-}" ] && [ "${TERM:-}" != dumb ]; then
    c_dim=$'\033[2m'
    c_cmd=$'\033[1;32m'
    c_rst=$'\033[0m'
  fi

  legan_say ''
  legan_say "  ${c_dim}Runner${c_rst}"
  if [ "$running" = yes ]; then
    case "$LEGAN_SERVICE" in
      launchd|systemd) legan_say "    ${c_dim}Service${c_rst}   Running in background ${c_dim}(v$LEGAN_RUNNER_VERSION, starts at login)${c_rst}" ;;
      *) legan_say "    ${c_dim}Service${c_rst}   Running in background ${c_dim}(v$LEGAN_RUNNER_VERSION, after restart run: $LEGAN_HOME/bin/legan restart)${c_rst}" ;;
    esac
  elif [ -f "$LEGAN_HOME/disconnected" ]; then
    legan_say "    ${c_dim}Service${c_rst}   Stopped ${c_dim}(v$LEGAN_RUNNER_VERSION, disconnected in Legan)${c_rst}"
  else
    legan_say "    ${c_dim}Service${c_rst}   Did not start ${c_dim}(v$LEGAN_RUNNER_VERSION, check $log_display)${c_rst}"
  fi
  legan_say "    ${c_dim}Logs${c_rst}      $log_display"
  if [ "$LEGAN_LINGER" = on ]; then
    legan_say "    ${c_dim}Logout${c_rst}    Keeps running after you log out ${c_dim}(all user services stay on; turn off: loginctl disable-linger $(legan_quote "$(id -un)"))${c_rst}"
  fi

  legan_say ''
  legan_say "  ${c_dim}Commands${c_rst}"
  legan_say "    ${c_cmd}$command status${c_rst}      ${c_dim}Check connection and agents${c_rst}"
  if [ -n "$(legan_wrong_place)" ]; then
    legan_say "    ${c_dim}Disconnect in Legan (Router)${c_rst}"
  else
    legan_say "    ${c_cmd}$command uninstall${c_rst}   ${c_dim}Remove Legan from this computer${c_rst}"
  fi
  if [ "$LEGAN_LINGER" = off ]; then
    legan_say ''
    legan_say "When you log out of this computer, Legan stops and this computer goes offline. To keep it online, run: sudo loginctl enable-linger $(legan_quote "$(id -un)")"
  fi
  LEGAN_STEP='done'
  if [ "$running" != yes ] || [ "$status" = 2 ]; then exit 1; fi
}

legan_main "$@"
