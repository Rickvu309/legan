import { existsSync, readFileSync, realpathSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { quiet } from './agents.mjs'
import { ownEnv } from './git.mjs'
import { SECRET_PATHS, secretNames } from './redact.mjs'

const RESTRICTED = '/proc/sys/kernel/apparmor_restrict_unprivileged_userns'
const STRICT_PROFILE = '/etc/apparmor.d/bwrap-userns-restrict'
const PROFILE = String.raw`printf 'abi <abi/4.0>,\ninclude <tunables/global>\n\nprofile bwrap /usr/bin/bwrap flags=(unconfined) {\n  userns,\n  include if exists <local/bwrap>\n}\n' | sudo tee /etc/apparmor.d/bwrap >/dev/null`
const PROBE = ['--unshare-user', '--unshare-pid', '--unshare-net', '--ro-bind', '/', '/', '--dev', '/dev', '--proc', '/proc', 'unshare', '--user', '--map-root-user', 'true']

export function linuxFix({ missing, restricted, strict, apt }) {
  const install = missing ? [apt ? 'sudo apt-get install -y bubblewrap socat' : 'Install bubblewrap and socat with the package manager of this computer.'] : []
  if (!restricted) return missing ? install : ['See https://code.claude.com/docs/en/sandbox-troubleshooting']
  const replace = strict ? [`sudo ln -sf ${STRICT_PROFILE} /etc/apparmor.d/disable/`, `sudo apparmor_parser -R ${STRICT_PROFILE}`] : []
  return [...install, ...replace, PROFILE, 'sudo systemctl reload apparmor']
}

async function linuxState() {
  const [bubblewrap, socat] = await Promise.all([quiet('bwrap', ['--version']), quiet('socat', ['-V'])])
  const missing = bubblewrap.failed || socat.failed
  if (!missing && !(await quiet('bwrap', PROBE)).failed) return null
  const restricted = existsSync(RESTRICTED) && readFileSync(RESTRICTED, 'utf8').trim() === '1'
  const strict = existsSync(STRICT_PROFILE)
  const problem = missing ? 'The safety sandbox needs bubblewrap and socat, and this computer doesn’t have both.'
    : restricted ? `Ubuntu${strict ? '’s own profile for bubblewrap' : ''} stops the safety sandbox from starting.`
      : 'This computer stops the safety sandbox from starting.'
  return { problem, fix: linuxFix({ missing, restricted, strict, apt: existsSync('/usr/bin/apt-get') }) }
}

export async function sandboxState() {
  if (process.platform === 'linux') return linuxState()
  if (process.platform !== 'darwin') return { problem: 'Legan runs commands only on Linux and macOS.', fix: [] }
  const { failed } = await quiet('/usr/bin/sandbox-exec', ['-p', '(version 1)(allow default)', '/usr/bin/true'])
  return failed ? { problem: 'macOS stops the safety sandbox from starting.', fix: ['See https://code.claude.com/docs/en/sandbox-troubleshooting'] } : null
}

export async function sandboxProblem() {
  const state = await sandboxState()
  return state && `${state.problem}${state.fix.length ? ' Run legan status on it to see how to fix that.' : ''}`
}

export async function sandboxLines() {
  const state = await sandboxState()
  if (!state?.fix.length) return []
  return [`Legan can edit code on this computer but can't run commands or your checks. ${state.problem} To fix that, run:`, ...state.fix.map(line => `  ${line}`)]
}

const real = path => { try { return realpathSync(path) } catch { return null } }
const secretsHere = hidden => [...SECRET_PATHS.map(path => join(homedir(), path)), ...hidden].map(real).filter(Boolean)
const quoted = path => JSON.stringify(path)

function linuxArgs({ folder, temp, reads, hidden }) {
  const masks = secretsHere(hidden).flatMap(path => statSync(path).isDirectory() ? ['--tmpfs', path] : ['--ro-bind', '/dev/null', path])
  const resolver = '/run/systemd/resolve'
  return [
    '--die-with-parent', '--new-session', '--unshare-user', '--unshare-pid', '--unshare-ipc', '--cap-drop', 'ALL',
    '--ro-bind', '/', '/', '--dev', '/dev', '--proc', '/proc', '--tmpfs', '/run', ...(existsSync(resolver) ? ['--ro-bind', resolver, resolver] : []),
    ...masks, '--bind', temp, '/tmp', ...reads.flatMap(path => ['--ro-bind', path, path]), '--bind', folder, folder, '--chdir', folder,
  ]
}

function macProfile({ folder, temp, hidden }) {
  const writable = [folder, temp].map(path => `(subpath ${quoted(path)})`).join(' ')
  const devices = ['/dev/null', '/dev/zero', '/dev/tty', '/dev/stdout', '/dev/stderr', '/dev/dtracehelper'].map(path => `(literal ${quoted(path)})`).join(' ')
  const masks = secretsHere(hidden).map(path => `(subpath ${quoted(path)})`).join(' ')
  return [
    '(version 1)', '(allow default)', '(deny job-creation)', '(deny appleevent-send)', '(deny file-write*)', `(allow file-write* ${writable} ${devices} (subpath "/dev/fd"))`,
    ...(masks ? [`(deny file-read* file-write* ${masks})`] : []),
    '(deny network-outbound (remote unix-socket))', '(allow network-outbound (literal "/private/var/run/mDNSResponder"))',
  ].join('\n')
}

export function contained(command, { folder, temp, reads = [], hidden = [] }) {
  const place = { folder: realpathSync(folder), temp: realpathSync(temp), reads: reads.map(real).filter(Boolean), hidden }
  const secrets = new Set(secretNames())
  const mac = process.platform === 'darwin'
  const scratch = mac ? place.temp : '/tmp'
  const env = {
    ...Object.fromEntries(Object.entries(ownEnv()).filter(([name]) => !secrets.has(name))),
    TMPDIR: scratch, XDG_CACHE_HOME: `${scratch}/cache`, npm_config_cache: `${scratch}/npm`, CI: 'true',
  }
  return mac
    ? { file: '/usr/bin/sandbox-exec', args: ['-p', macProfile(place), '/bin/sh', '-c', command], cwd: place.folder, env }
    : { file: 'bwrap', args: [...linuxArgs(place), '/bin/sh', '-c', command], cwd: place.folder, env }
}
