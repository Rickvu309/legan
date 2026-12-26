import { existsSync, lstatSync, readFileSync, readlinkSync, realpathSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname } from 'node:path'
import { quiet } from './agents.mjs'
import { ownEnv } from './git.mjs'
import { HIDDEN_ON_MAC, SYSTEM, closedWithin, folderProblem, holds, openEnv, real, toolHomes } from './reach.mjs'
import { ANYWHERE } from './command.mjs'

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
  return state && `${state.problem}${state.fix.length ? ` Run ${ANYWHERE} status on it to see how to fix that.` : ''}`
}

export async function sandboxLines() {
  const state = await sandboxState()
  if (!state?.fix.length) return []
  return [`Legan can edit code on this computer but can't run commands or your checks. ${state.problem} To fix that, run:`, ...state.fix.map(line => `  ${line}`)]
}

const quoted = path => JSON.stringify(path)
const RESOLVER = '/run/systemd/resolve'

const systemFolders = () => SYSTEM.filter(path => existsSync(path)).flatMap(path => lstatSync(path).isSymbolicLink() ? ['--symlink', readlinkSync(path), path] : ['--ro-bind', path, path])

const cover = path => lstatSync(path).isDirectory() ? ['--tmpfs', path] : ['--ro-bind', '/dev/null', path]

function linuxArgs({ folder, temp, ownHome, reads, writes, hidden, online }) {
  return [
    '--die-with-parent', '--new-session', '--unshare-user', '--unshare-pid', '--unshare-ipc', ...(online ? [] : ['--unshare-net']), '--cap-drop', 'ALL',
    ...systemFolders(), ...hidden.filter(path => existsSync(path)).flatMap(cover), '--dev', '/dev', '--proc', '/proc', '--tmpfs', '/run', ...(online && existsSync(RESOLVER) ? ['--ro-bind', RESOLVER, RESOLVER] : []),
    '--bind', temp, '/tmp', '--bind', temp, '/var/tmp', '--bind', ownHome, realpathSync(homedir()),
    ...reads.flatMap(path => ['--ro-bind', real(path), path]), ...writes.flatMap(path => ['--bind', path, path]), '--bind', folder, folder, '--chdir', folder,
  ]
}

const SERVICES = [
  'com.apple.system.logger', 'com.apple.logd', 'com.apple.system.notification_center', 'com.apple.system.opendirectoryd.libinfo', 'com.apple.system.opendirectoryd.membership',
  'com.apple.bsd.dirhelper', 'com.apple.FontObjectsServer', 'com.apple.PowerManagement.control',
]
const ONLINE_SERVICES = ['com.apple.trustd', 'com.apple.trustd.agent', 'com.apple.TrustEvaluationAgent', 'com.apple.SystemConfiguration.configd', 'com.apple.SystemConfiguration.DNSConfiguration', 'com.apple.networkd']
const above = path => path === '/' ? [] : [dirname(path), ...above(dirname(path))]
const all = (kind, paths) => paths.map(path => `(${kind} ${quoted(path)})`).join(' ')

export function macProfile({ folder, temp, ownHome, reads, writes, hidden, online }) {
  const ours = [folder, temp, ownHome, ...writes]
  const open = [...ours, ...reads.flatMap(path => [path, real(path)])]
  const devices = ['/dev/null', '/dev/zero', '/dev/tty', '/dev/stdout', '/dev/stderr', '/dev/dtracehelper']
  return [
    '(version 1)', '(allow default)', '(deny job-creation)', '(deny appleevent-send)', '(deny mach-lookup)', `(allow mach-lookup ${all('global-name', online ? [...SERVICES, ...ONLINE_SERVICES] : SERVICES)})`,
    '(deny signal)', '(allow signal (target same-sandbox))', '(deny process-info*)', '(allow process-info* (target same-sandbox))',
    `(deny file-read* ${all('subpath', [...HIDDEN_ON_MAC, ...hidden])})`, `(allow file-read-metadata ${all('literal', [...new Set(open.flatMap(above))])})`, `(allow file-read* ${all('subpath', open)})`,
    '(deny file-write*)', `(allow file-write* ${all('subpath', ours)} ${all('literal', devices)} (subpath "/dev/fd"))`,
    ...(online
      ? ['(deny network-outbound (remote unix-socket))', '(allow network-outbound (literal "/private/var/run/mDNSResponder"))']
      : ['(deny network*)', '(allow network-bind (local ip "localhost:*"))', '(allow network-inbound (local ip "localhost:*"))', '(allow network-outbound (remote ip "localhost:*"))']),
    `(allow network* ${all('subpath', ours)})`,
  ].join('\n')
}

export function contained(command, { folder, temp, ownHome, reads = [], writes = [], hidden = [], online = false, names = [], env: given = {} }) {
  const refused = folderProblem()
  if (refused) throw new Error(refused.error)
  const place = { folder: realpathSync(folder), temp: realpathSync(temp), ownHome: realpathSync(ownHome), reads: reads.filter(real), writes: writes.map(path => realpathSync(path)), hidden: hidden.map(real).filter(Boolean), online }
  const mac = process.platform === 'darwin'
  const closed = closedWithin()
  place.hidden = mac ? [...place.hidden, ...closed.filter(path => !place.hidden.some(known => holds(known, path)))] : closed
  const scratch = mac ? place.temp : '/tmp'
  const env = { ...openEnv(names), ...(mac && { ...toolHomes(), HOME: place.ownHome }), TMPDIR: scratch, XDG_CACHE_HOME: `${scratch}/cache`, npm_config_cache: `${scratch}/npm`, CI: 'true', ...given }
  return mac
    ? { file: '/usr/bin/sandbox-exec', args: ['-p', macProfile(place), '/bin/sh', '-c', command], cwd: place.folder, env }
    : { file: 'bwrap', args: [...linuxArgs(place), '/bin/sh', '-c', command], cwd: place.folder, env }
}

export const uncontained = (command, { folder, env }) => ({ file: '/bin/sh', args: ['-c', command], cwd: folder, env: { ...ownEnv(), ...env } })
