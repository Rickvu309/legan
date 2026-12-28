import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { chmodSync, mkdirSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fence } from './grok-fence.mjs'
import { limitsFile } from './grok-guard.mjs'
import { resolveCommand } from './launch.mjs'
import { closedPlaces, folderProblem, grokHomes, grokSignIn, holds, landing, leganHomes, openEnv, tempForRuns } from './reach.mjs'

const GUARD = join(import.meta.dirname, 'grok-guard.mjs')
const GUARD_MS = 10000
const LOOK_MS = 20000
const SHELL = '/bin/sh'
const HOOK_FILE = 'legan.json'
const GRANTS = ['disabled-hooks', 'trusted_folders.toml', 'trusted-hook-projects', 'trusted-plugins', 'hooks-paths']
const ONLY_AN_ANSWER = `said=$("$1" "$2" "$3") || exit 2
case "$said" in
'{"decision":"allow"}' | '{"decision":"deny","reason":"'*'"}') printf %s "$said" ;;
*) echo 'Legan could not check this call, so it was not run. Go on without it.' >&2; exit 2 ;;
esac`

const PARTS = ['skills', 'rules', 'agents', 'mcps', 'hooks']
const VENDORS = ['claude', 'cursor']
const CONFIG = [
  '[cli]', 'auto_update = false', '[models]', 'rate_limit_retry_threshold = 1', '[features]', 'telemetry = false', '[marketplace]', 'default_skills_installs_purged = true',
  ...VENDORS.flatMap(vendor => [`[compat.${vendor}]`, ...[...PARTS, 'sessions'].map(part => `${part} = false`)]), '[compat.codex]', 'sessions = false',
  '[mcp_servers.legan]', 'url = "${LEGAN_TOOLS_URL}"', 'headers = { "Authorization" = "Bearer ${LEGAN_TOOLS_TOKEN}" }', '',
].join('\n')

const SWITCHES = {
  ...Object.fromEntries(VENDORS.flatMap(vendor => PARTS.map(part => [`GROK_${vendor}_${part}_ENABLED`.toUpperCase(), '0']))),
  GROK_CURSOR_PROJECT_POLICY: '0', GROK_DISABLE_AUTOUPDATER: '1', GROK_TELEMETRY_ENABLED: '0', GROK_TELEMETRY_TRACE_UPLOAD: '0', GROK_FEEDBACK_ENABLED: '0', GROK_ERROR_REPORTING: '0', DISABLE_TELEMETRY: '1', DISABLE_ERROR_REPORTING: '1',
  GROK_WORKFLOWS: '0', GROK_MEMORY: '0', GROK_SUBAGENTS: '0', GROK_WEB_FETCH: '0', GROK_CLOUD_AGENTS: '0', GROK_MANAGED_MCPS_ENABLED: '0', GROK_MANAGED_MCP_GATEWAY_TOOLS_ENABLED: '0', GROK_DISABLE_EXPERIMENTS: '1', GROK_CAMPAIGNS: '0', GROK_FOLDER_TRUST: '1', LEGAN_TOOLS_URL: '', LEGAN_TOOLS_TOKEN: '',
}
const KEPT = /^(?:USER|LOGNAME|LANG|LANGUAGE|LC_[A-Z]+|TZ|SSL_CERT_FILE|SSL_CERT_DIR|NIX_SSL_CERT_FILE)$/
const PROXIES = /^(?:https?|all)_proxy$/i
const AROUND = ['NO_PROXY', 'no_proxy']

const problem = (error, reason) => Object.assign(new Error(error), { reason })
const NOT_CLOSED = 'Legan can’t keep Grok Build inside the folder of its work on this computer, so it didn’t start it.'

export const grokHome = () => join(landing(leganHomes()[0]), 'grok')

function put(file, text) {
  try { if (readFileSync(file, 'utf8') === text) return } catch {}
  const temp = `${file}.${randomUUID()}.tmp`
  try {
    writeFileSync(temp, text, { mode: 0o600, flag: 'wx' })
    renameSync(temp, file)
  } catch (error) {
    rmSync(temp, { force: true })
    throw error
  }
}

function makeHome(home) {
  for (const folder of [home, ...['home', 'hooks', 'limits'].map(name => join(home, name))]) {
    mkdirSync(folder, { recursive: true, mode: 0o700 })
    if (realpathSync(folder) !== folder) throw problem(`${NOT_CLOSED} ${folder} is a link. Remove it and start the work again.`, 'computer_folder')
    chmodSync(folder, 0o700)
  }
  for (const name of GRANTS) rmSync(join(home, name), { recursive: true, force: true })
  for (const name of readdirSync(join(home, 'hooks'))) if (name !== HOOK_FILE && !name.startsWith(`${HOOK_FILE}.`)) rmSync(join(home, 'hooks', name), { recursive: true, force: true })
  put(join(home, 'config.toml'), CONFIG)
  const guard = { type: 'command', command: SHELL, args: ['-c', ONLY_AN_ANSWER, 'sh', process.execPath, GUARD, join(home, 'limits')], timeout: GUARD_MS / 1000, failClosed: true }
  put(join(home, 'hooks', HOOK_FILE), JSON.stringify({ hooks: { PreToolUse: [{ hooks: [guard] }] } }))
}

function proxiesOf(env) {
  const proxies = Object.entries(env).filter(([name, value]) => PROXIES.test(name) && value)
  if (!proxies.length) return {}
  const hosts = [...new Set(AROUND.flatMap(name => (env[name] ?? '').split(',')).map(host => host.trim()).filter(Boolean))]
  const around = (hosts.includes('*') ? ['*'] : [...new Set([...hosts, '127.0.0.1', 'localhost'])]).join(',')
  return Object.fromEntries([...proxies, ...AROUND.map(name => [name, around])])
}

export function grokEnv(home, env = process.env) {
  return {
    ...Object.fromEntries(Object.entries(openEnv([], env)).filter(([name]) => KEPT.test(name))), ...proxiesOf(env),
    PATH: '/usr/bin:/bin:/usr/sbin:/sbin', HOME: join(home, 'home'), TMPDIR: tempForRuns(), GROK_HOME: home, GROK_AUTH_PATH: grokSignIn(), ...SWITCHES,
  }
}

const printed = (command, args, options) => new Promise((done, failed) => {
  const found = resolveCommand(command)
  if (!found) return done('')
  execFile(found.file, [...found.prefix, ...args], { ...options, encoding: 'utf8', timeout: LOOK_MS, killSignal: 'SIGKILL', maxBuffer: 4 * 1024 * 1024 }, (error, stdout) => options.signal?.aborted ? failed(options.signal.reason) : done(error ? '' : stdout))
})

export function guardInForce(inspected, home) {
  let seen
  try { seen = JSON.parse(inspected) } catch { return false }
  if (!Array.isArray(seen?.hooks) || seen.hookLoadErrors?.length) return false
  const enforced = seen.permissions?.enforced ?? []
  if (!Array.isArray(enforced) || enforced.some(({ setting }) => setting === 'nonManagedHooks')) return false
  const own = seen.hooks.filter(({ source }) => source?.path === join(home, 'hooks'))
  return own.length === 1 && own[0].event === 'pre_tool_use' && own[0].target === SHELL && (own[0].matcher ?? null) === null
}

export async function openGrokHome({ command, cwd, web = false, closed = false, reads = [], tools = [], signal }) {
  signal?.throwIfAborted()
  if (process.platform === 'win32') throw problem('Legan starts Grok Build on Linux and macOS. Choose another agent on this computer.', 'computer_folder')
  const wrong = folderProblem('grok')
  if (wrong) throw problem(wrong.error, 'account_folder')
  const home = grokHome()
  const folder = realpathSync(cwd)
  const never = [...new Set([...grokHomes(), home])]
  if ([...never, grokSignIn()].map(place => landing(place)).some(place => holds(place, folder) || holds(folder, place))) throw problem(`${NOT_CLOSED} The folder of the work holds a sign-in or lies beside one.`, 'computer_folder')
  const given = reads.map(path => landing(resolve(path)))
  const read = [folder, ...given]
  const shut = [...new Set([...never, ...closedPlaces(), grokSignIn()].map(place => landing(place)))].filter(place => given.some(open => holds(open, place)))
    .filter((place, _, all) => !all.some(other => place.startsWith(`${other}.`) || (other !== place && holds(other, place))))
  const args = fence({ read, write: closed ? [] : [folder], never: shut }).flatMap(rule => ['--deny', rule])
  makeHome(home)
  const limits = { folder, reads: given, writes: !closed, web: web === true, tools, closed: closedPlaces(), never, signIn: grokSignIn() }
  const file = limitsFile(join(home, 'limits'), folder)
  const mine = JSON.stringify({ ...limits, run: randomUUID() })
  const close = () => { try { if (readFileSync(file, 'utf8') === mine) rmSync(file, { force: true }) } catch {} }
  put(file, mine)
  try {
    const env = grokEnv(home)
    if (!guardInForce(await printed(command, ['inspect', '--json'], { cwd: folder, env, signal }), home)) throw problem(`${NOT_CLOSED} The settings of Grok Build here, or of your company, leave out the check that Legan adds. Choose another agent, or ask whoever looks after this computer.`, 'sandbox_unavailable')
    return { env, args, close }
  } catch (error) {
    close()
    throw error
  }
}
