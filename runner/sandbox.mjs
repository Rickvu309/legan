import { accessSync, constants, existsSync, lstatSync, readFileSync, readdirSync, readlinkSync, realpathSync, statSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { homedir } from 'node:os'
import { basename, delimiter, dirname, join } from 'node:path'
import { quiet } from './agents.mjs'
import { ownEnv } from './git.mjs'
import { HIDDEN_ON_MAC, SYSTEM, closedWithin, folderProblem, holds, linkAt, openEnv, real, settingOf, toolHomes } from './reach.mjs'
import { ANYWHERE } from './command.mjs'
import { SHARED_HOME, sharedEnv } from './shared.mjs'

const RESTRICTED = '/proc/sys/kernel/apparmor_restrict_unprivileged_userns'
const STRICT_PROFILE = '/etc/apparmor.d/bwrap-userns-restrict'
const SWITCHED_OFF = '/etc/apparmor.d/disable/bwrap-userns-restrict'
const SHIPPED_PROFILE = '/usr/share/apparmor/extra-profiles/bwrap-userns-restrict'
const BWRAP = '/usr/bin/bwrap'
const CODEX_PAGE = 'https://learn.chatgpt.com/docs/sandboxing'
const PROFILE = String.raw`printf 'abi <abi/4.0>,\ninclude <tunables/global>\n\nprofile bwrap /usr/bin/bwrap flags=(unconfined) {\n  userns,\n  include if exists <local/bwrap>\n}\n' | sudo tee /etc/apparmor.d/bwrap >/dev/null`
const START = ['--unshare-user', '--ro-bind', '/', '/', 'true']
const PROBE = ['--unshare-user', '--unshare-pid', '--unshare-net', '--ro-bind', '/', '/', '--dev', '/dev', '--proc', '/proc', 'unshare', '--user', '--map-root-user', 'true']

export function linuxFix({ missing, restricted, strict, apt, inSystem = false }) {
  const install = missing ? [apt ? 'sudo apt-get install -y bubblewrap socat' : `Install bubblewrap and socat with the package manager of ${inSystem ? 'the system, so that both are in /usr/bin' : 'this computer'}.`] : []
  if (!restricted) return missing ? install : ['See https://code.claude.com/docs/en/sandbox-troubleshooting']
  const replace = strict ? [`sudo ln -sf ${STRICT_PROFILE} /etc/apparmor.d/disable/`, `sudo apparmor_parser -R ${STRICT_PROFILE}`] : []
  return [...install, ...replace, PROFILE, 'sudo systemctl reload apparmor']
}

const restrictsMe = () => process.getuid?.() !== 0 && existsSync(RESTRICTED) && readFileSync(RESTRICTED, 'utf8').trim() === '1'

const canRun = path => {
  try {
    accessSync(path, constants.X_OK)
    return statSync(path).isFile()
  } catch {
    return false
  }
}

const firstOn = (name, path = process.env.PATH ?? '') => path.split(delimiter).filter(Boolean).map(folder => join(folder, name)).find(canRun) ?? null

export function codexFix({ restricted, starts, bwrap, installed, strict, shipped, off, apt }) {
  if (!restricted || starts) return null
  const stopped = 'Ubuntu stops Codex’s safety sandbox from starting.'
  if (bwrap && !installed) return { problem: stopped, change: `Codex uses the first bwrap on the PATH, and here that is ${bwrap}. Ubuntu’s own rule covers only ${BWRAP}, so Legan shows no commands. Install bubblewrap from Ubuntu, and put /usr/bin before ${dirname(bwrap)} in the PATH.`, fix: [] }
  if (!apt) return { problem: stopped, change: 'To see how to fix that, open', fix: [CODEX_PAGE] }
  const packages = [!installed && 'bubblewrap', !strict && !shipped && 'apparmor-profiles'].filter(Boolean)
  return {
    problem: stopped,
    change: `The commands below change this computer: they ${packages.length ? `install ${packages.join(' and ')} from Ubuntu, and ` : ''}load Ubuntu’s own rule that lets ${BWRAP} make a sandbox. To fix it, run`,
    fix: [
      ...(packages.length ? [`sudo apt-get install -y ${packages.join(' ')}`] : []),
      ...(strict ? [] : [`sudo install -m 0644 ${SHIPPED_PROFILE} ${STRICT_PROFILE}`]),
      ...(off ? [`sudo rm ${SWITCHED_OFF}`] : []),
      `sudo apparmor_parser -r ${STRICT_PROFILE}`,
    ],
  }
}

export function switchedOff(look = lstatSync) {
  try {
    return !!look(SWITCHED_OFF, { throwIfNoEntry: false })
  } catch {
    return false
  }
}

async function codexState() {
  if (process.platform !== 'linux') return null
  const bwrap = firstOn('bwrap')
  return codexFix({
    restricted: restrictsMe(), bwrap, installed: !!bwrap && realpathSync(bwrap) === BWRAP, starts: !!bwrap && !(await quiet(bwrap, START)).failed,
    strict: existsSync(STRICT_PROFILE), shipped: existsSync(SHIPPED_PROFILE), off: switchedOff(), apt: existsSync('/usr/bin/apt-get'),
  })
}

const isInside = file => SYSTEM.some(place => real(place) && holds(real(place), real(file)))

async function linuxState(path) {
  const [bwrap, socat] = path === undefined ? ['bwrap', 'socat'] : ['bwrap', 'socat'].map(name => firstOn(name, path))
  const answers = (file, args) => file ? quiet(file, args).then(({ failed }) => !failed) : false
  const there = await Promise.all([answers(bwrap, ['--version']), answers(socat, ['-V'])])
  const missing = there.includes(false) || (path !== undefined && !isInside(socat))
  if (!missing && await answers(bwrap, PROBE)) return arrangedState()
  const restricted = restrictsMe()
  const strict = existsSync(STRICT_PROFILE)
  const problem = missing ? path === undefined ? 'The safety sandbox needs bubblewrap and socat, and this computer doesn’t have both.' : 'The safety sandbox needs bubblewrap and socat in a system folder, such as /usr/bin, and this computer doesn’t have both there.'
    : restricted ? `Ubuntu${strict ? '’s own profile for bubblewrap' : ''} stops the safety sandbox from starting.`
      : 'This computer stops the safety sandbox from starting.'
  return { problem, fix: linuxFix({ missing, restricted, strict, apt: existsSync('/usr/bin/apt-get'), inSystem: path !== undefined }) }
}

export function arrangedState() {
  if (!real(homedir())) return null
  const { problem } = aroundMissing(closedWithin(), MOST_ARGS - MOST_FOR_A_JOB)
  return problem ? { problem, fix: [] } : null
}

export async function sandboxState({ path } = {}) {
  if (process.platform === 'linux') return linuxState(path)
  if (process.platform !== 'darwin') return { problem: 'Legan runs commands only on Linux and macOS.', fix: [] }
  const { failed } = await quiet('/usr/bin/sandbox-exec', ['-p', '(version 1)(allow default)', '/usr/bin/true'])
  return failed ? { problem: 'macOS stops the safety sandbox from starting.', fix: ['See https://code.claude.com/docs/en/sandbox-troubleshooting'] } : null
}

export const told = state => state && `${state.problem}${state.fix.length || state.change ? ` Run ${ANYWHERE} status on it to see how to fix that.` : ''}`

export const sandboxProblem = async () => told(await sandboxState())

export const codexProblem = async () => told(await codexState())

export async function codexLines({ builds = false } = {}) {
  const state = await codexState()
  if (!state || (builds && state.fix.length)) return []
  return state.fix.length ? [`${state.problem} ${state.change}:`, ...state.fix.map(line => `  ${line}`)] : [`${state.problem} ${state.change}`]
}

export async function sandboxLines() {
  const state = await sandboxState()
  if (!state) return []
  const said = `Legan can edit code on this computer but can't run commands or your checks. ${state.problem}`
  if (!state.fix.length) return [said]
  return [`${said} To fix that, run:`, ...state.fix.map(line => `  ${line}`)]
}

const quoted = path => JSON.stringify(path)
const RESOLVER = '/run/systemd/resolve'

const systemFolders = () => SYSTEM.filter(path => existsSync(path)).flatMap(path => lstatSync(path).isSymbolicLink() ? ['--symlink', readlinkSync(path), path] : ['--ro-bind', path, path])

const cover = path => lstatSync(path).isDirectory() ? ['--tmpfs', path] : ['--ro-bind', '/dev/null', path]

const link = path => { try { return readlinkSync(path) } catch { return null } }
const namesIn = folder => { try { return readdirSync(folder).toSorted() } catch { return null } }
const MOST_ARGS = 8000
const MOST_FOR_A_JOB = 1000

export class NotArranged extends Error {}

function notArranged(path) {
  const name = settingOf(path)
  const link = name ? null : linkAt(path)
  if (link?.isFolder) return `${link.place} on this computer is a link to a folder that Legan can’t find, so Legan can’t keep it closed to commands. Create that folder if it doesn’t exist, or remove the link.`
  if (link) return `${link.place} on this computer leads through a link to a place that Legan can’t find, so Legan can’t keep it closed to commands. Remove that link, or point it to a place in your home folder.`
  const [place, other] = name ? [`${name} on this computer names a folder that`, `, or set ${name} to another folder`] : ['A folder for sign-ins', '']
  return `${place} can’t be found, and the system folder around it can’t be read or has too many files. Legan can’t start commands safely like this. Make that folder and let your user read it${other}, then restart Legan on this computer.`
}

function aroundMissing(hidden, room) {
  const home = realpathSync(homedir())
  const [there, missing] = [true, false].map(is => hidden.filter(path => existsSync(path) === is))
  const around = new Map()
  for (const path of missing) {
    let [name, folder] = [path, dirname(path)]
    while (!existsSync(folder)) [name, folder] = [folder, dirname(folder)]
    const shown = real(folder) === folder && SYSTEM.some(place => real(place) === place && holds(place, folder)) && lstatSync(folder).isDirectory()
    if (shown && ![home, ...there].some(place => holds(place, folder))) around.set(folder, [...around.get(folder) ?? [], [basename(name), path]])
  }
  const args = []
  for (const [folder, places] of [...around].toSorted(([one], [other]) => one.length - other.length)) {
    const names = places.map(([name]) => name)
    const entries = namesIn(folder)?.filter(name => !names.includes(name)).map(name => join(folder, name))
    const again = entries && ['--tmpfs', folder, ...entries.flatMap(path => link(path) ? ['--symlink', link(path), path] : ['--ro-bind-try', path, path]), '--remount-ro', folder]
    if (!again || args.length + again.length > room) return { problem: notArranged(places[0][1]) }
    args.push(...again)
  }
  return { args }
}

function linuxArgs({ folder, temp, ownHome, reads, writes, hidden, online, shared, sharedFiles, nested }) {
  if (shared) return sharedLinuxArgs({ folder, temp, ownHome, reads, writes, sharedFiles, nested })
  const system = ['--die-with-parent', '--new-session', '--unshare-user', '--unshare-pid', '--unshare-ipc', ...(online ? [] : ['--unshare-net']), '--cap-drop', 'ALL', ...systemFolders()]
  const rest = [
    ...hidden.filter(path => existsSync(path)).flatMap(cover), '--dev', '/dev', '--proc', '/proc', '--tmpfs', '/run', ...(online && existsSync(RESOLVER) ? ['--ro-bind', RESOLVER, RESOLVER] : []),
    '--bind', temp, '/tmp', '--bind', temp, '/var/tmp', '--bind', ownHome, realpathSync(homedir()),
    ...reads.flatMap(path => ['--ro-bind', real(path), path]), ...writes.flatMap(path => ['--bind', path, path]), '--bind', folder, folder, '--chdir', folder,
  ]
  const { problem, args } = aroundMissing(hidden, MOST_ARGS - system.length - rest.length)
  if (problem) throw new NotArranged(problem)
  return [...system, ...args, ...rest]
}

const SHARED_SYSTEM = ['/usr', '/bin', '/sbin', '/lib', '/lib32', '/lib64']
const SHARED_ETC = ['/etc/nsswitch.conf', '/etc/localtime', '/etc/ld.so.cache', '/etc/ssl/certs', '/etc/pki']
let canDisableUserns
function withoutUserns() {
  canDisableUserns ??= /--disable-userns\b/.test(spawnSync(BWRAP, ['--help'], { encoding: 'utf8', timeout: 2000 }).stdout ?? '')
  return canDisableUserns ? ['--disable-userns'] : []
}

function sharedIdentity() {
  const uid = process.getuid()
  const gid = process.getgid()
  return `exec /usr/bin/bwrap "$@" 3<<'PASSWD' 4<<'GROUP'
legan:x:${uid}:${gid}:Legan:${SHARED_HOME}:/bin/sh
PASSWD
legan:x:${gid}:
GROUP`
}

function sharedLinuxArgs({ folder, temp, ownHome, reads, writes, sharedFiles, nested }) {
  const show = paths => paths.filter(real).flatMap(path => ['--ro-bind', real(path), path])
  return [
    '--die-with-parent', '--new-session', '--unshare-user', '--unshare-pid', '--unshare-ipc', '--unshare-net', '--unshare-uts', '--hostname', 'legan', '--cap-drop', 'ALL',
    ...(nested ? [] : withoutUserns()), ...show(SHARED_SYSTEM), ...show(SHARED_ETC), '--ro-bind-data', '3', '/etc/passwd', '--ro-bind-data', '4', '/etc/group',
    '--dev', '/dev', ...(nested ? ['--proc', '/proc'] : ['--dir', '/proc']), '--tmpfs', '/run', '--perms', '0700', '--dir', '/run/legan-user',
    '--bind', temp, '/tmp', '--symlink', '/tmp', '/var/tmp', '--bind', ownHome, SHARED_HOME,
    ...sharedFiles.flatMap(([source, target]) => ['--ro-bind', realpathSync(source), target]),
    ...show(reads), ...writes.flatMap(path => ['--bind', path, path]), '--bind', folder, folder, '--remount-ro', '/', '--chdir', folder,
  ]
}

const SERVICES = [
  'com.apple.system.logger', 'com.apple.logd', 'com.apple.system.notification_center', 'com.apple.system.opendirectoryd.libinfo', 'com.apple.system.opendirectoryd.membership',
  'com.apple.bsd.dirhelper', 'com.apple.FontObjectsServer', 'com.apple.PowerManagement.control',
]
const ONLINE_SERVICES = ['com.apple.trustd', 'com.apple.trustd.agent', 'com.apple.TrustEvaluationAgent', 'com.apple.SystemConfiguration.configd', 'com.apple.SystemConfiguration.DNSConfiguration', 'com.apple.networkd']
const above = path => path === '/' ? [] : [dirname(path), ...above(dirname(path))]
const all = (kind, paths) => paths.map(path => `(${kind} ${quoted(path)})`).join(' ')

const onThisMac = ports => ports
  ? ['(deny network*)', ...ports.map(port => `(allow network-outbound (remote ip "localhost:${port}"))`)]
  : ['(deny network*)', '(allow network-bind (local ip "localhost:*"))', '(allow network-inbound (local ip "localhost:*"))', '(allow network-outbound (remote ip "localhost:*"))']

export function macProfile({ folder, temp, ownHome, reads, writes, hidden, online, ports = null }) {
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
      : onThisMac(ports)),
    `(allow network* ${all('subpath', ours)})`,
  ].join('\n')
}

export function contained(command, { folder, temp, ownHome, reads = [], writes = [], hidden = [], online = false, ports = null, words = [], names = [], env: given = {}, shared = false, sharedFiles = [], nested = false }) {
  const refused = folderProblem()
  if (refused) throw new Error(refused.error)
  if (shared && (process.platform !== 'linux' || online)) throw new NotArranged('A shared computer needs a working Linux sandbox without direct internet access.')
  const place = { folder: realpathSync(folder), temp: realpathSync(temp), ownHome: realpathSync(ownHome), reads: reads.filter(real), writes: writes.map(path => realpathSync(path)), hidden: hidden.map(real).filter(Boolean), online, ports, shared, sharedFiles, nested }
  const shell = ['/bin/sh', '-c', command, ...(words.length ? ['sh', ...words] : [])]
  if (shared) {
    const env = Object.entries({ ...sharedEnv(names), ...given }).flatMap(([name, value]) => ['--setenv', name, value])
    return { file: '/bin/sh', args: ['-c', sharedIdentity(), 'sh', ...linuxArgs(place), '--clearenv', ...env, ...shell], cwd: place.folder, env: {} }
  }
  const mac = process.platform === 'darwin'
  const closed = closedWithin()
  place.hidden = mac ? [...place.hidden, ...closed.filter(path => !place.hidden.some(known => holds(known, path)))] : closed
  const scratch = mac ? place.temp : '/tmp'
  const env = { ...openEnv(names), ...(mac ? { ...toolHomes(), HOME: place.ownHome } : { HOME: realpathSync(homedir()) }), TMPDIR: scratch, XDG_CACHE_HOME: `${scratch}/cache`, npm_config_cache: `${scratch}/npm`, CI: 'true', ...given }
  return mac
    ? { file: '/usr/bin/sandbox-exec', args: ['-p', macProfile(place), ...shell], cwd: place.folder, env, helped: true }
    : { file: 'bwrap', args: [...linuxArgs(place), ...shell], cwd: place.folder, env }
}

export const uncontained = (command, { folder, env }) => ({ file: '/bin/sh', args: ['-c', command], cwd: folder, env: { ...ownEnv(), ...env } })
