import { execFile } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { chmodSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { bootOf, startOf, startOfLiving } from './family.mjs'
import { fence } from './grok-fence.mjs'
import { GROK_MISSING, grokUse } from './grok-account.mjs'
import { copyConversation } from './grok-session.mjs'
import { allowVersion, refuseOld } from './grok-versions.mjs'
import { clearAllBut, dropUse, takeUse } from './in-use.mjs'
import { closedPlaces, folderProblem, grokFile, grokHomes, grokSignIn, holds, landing, leganHomes, openEnv } from './reach.mjs'
import { SECONDS, START_MS } from './tools.mjs'

const GUARD = join(import.meta.dirname, 'grok-guard.mjs')
const GUARD_MS = 10000
const LOOK_MS = 20000
const SHELL = '/bin/sh'
const HOOK_FILE = 'legan.json'
const RECORDS = 'sessions'
const OTHERS_END_MS = 60 * 1000
const ENDED_LOOK_MS = 1000
const MODEL_NAME = /^(?=.{1,100}$)[a-z0-9][a-z0-9._:-]*(?:\/[a-z0-9][a-z0-9._:-]*)*$/i
const OF_THE_RUNNER = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/
export const UNUSED_DAYS = 30
const DAY_MS = 24 * 60 * 60 * 1000
const MB = 1024 * 1024
const MOST_IN_A_COPY = 256 * MB
const ONLY_AN_ANSWER = `said=$("$1" "$2" "$3") || exit 2
case "$said" in
'{"decision":"allow"}' | '{"decision":"deny","reason":"'*'"}') printf %s "$said"; exit 0 ;;
'{"decision":"allow","hookSpecificOutput":'*) printf %s "$said" | "$1" -e "$4" && exit 0 ;;
esac
echo 'Legan could not check this call, so it was not run. Go on without it.' >&2
exit 2`
const ONLY_A_CHANGE = `const text = require('node:fs').readFileSync(0, 'utf8')
const changed = JSON.parse(text).hookSpecificOutput.updatedInput
const exact = JSON.stringify({ decision: 'allow', hookSpecificOutput: { hookEventName: 'PreToolUse', updatedInput: changed } })
if (text !== exact || changed === null || typeof changed !== 'object' || Array.isArray(changed)) process.exit(2)
process.stdout.write(text)`

const PARTS = ['skills', 'rules', 'agents', 'mcps', 'hooks']
const VENDORS = ['claude', 'cursor']
const CONFIG = [
  '[cli]', 'auto_update = false', '[models]', 'rate_limit_retry_threshold = 1', '[features]', 'telemetry = false', '[marketplace]', 'default_skills_installs_purged = true',
  ...VENDORS.flatMap(vendor => [`[compat.${vendor}]`, ...[...PARTS, 'sessions'].map(part => `${part} = false`)]), '[compat.codex]', 'sessions = false',
  '[mcp_servers.legan]', 'url = "${LEGAN_TOOLS_URL}"', 'headers = { "Authorization" = "Bearer ${LEGAN_TOOLS_TOKEN}" }', `startup_timeout_sec = ${START_MS / 1000}`, `tool_timeout_sec = ${SECONDS}`, '',
].join('\n')

const SWITCHES = {
  ...Object.fromEntries(VENDORS.flatMap(vendor => PARTS.map(part => [`GROK_${vendor}_${part}_ENABLED`.toUpperCase(), '0']))),
  GROK_CURSOR_PROJECT_POLICY: '0', GROK_DISABLE_AUTOUPDATER: '1', GROK_TELEMETRY_ENABLED: '0', GROK_TELEMETRY_TRACE_UPLOAD: '0', GROK_EXTERNAL_OTEL: '0', GROK_FEEDBACK_ENABLED: '0', GROK_ERROR_REPORTING: '0', DISABLE_TELEMETRY: '1', DISABLE_ERROR_REPORTING: '1',
  GROK_WORKFLOWS: '0', GROK_MEMORY: '0', GROK_SUBAGENTS: '0', GROK_WEB_FETCH: '0', GROK_CLOUD_AGENTS: '0', GROK_MANAGED_MCPS_ENABLED: '0', GROK_MANAGED_MCP_GATEWAY_TOOLS_ENABLED: '0', GROK_DISABLE_EXPERIMENTS: '1', GROK_CAMPAIGNS: '0', GROK_TURN_SUMMARY: '0', GROK_TITLE_REFRESH: '0', GROK_SESSION_RECAP: '0', GROK_REMOTE_FETCH: '0', GROK_STORAGE_MODE: 'local', GROK_SESSION_REGISTRY: '0', GROK_AUTH_EARLY_INVALIDATION_SECS: '0', GROK_FOLDER_TRUST: '1', LEGAN_TOOLS_URL: '', LEGAN_TOOLS_TOKEN: '',
}
const KEPT = /^(?:USER|LOGNAME|LANG|LANGUAGE|LC_[A-Z]+|TZ|SSL_CERT_FILE|SSL_CERT_DIR|NIX_SSL_CERT_FILE)$/
const PROXIES = /^(?:https?|all)_proxy$/i
const AROUND = ['NO_PROXY', 'no_proxy']

const problem = (error, reason) => Object.assign(new Error(error), { reason })
const NOT_CLOSED = 'Legan can’t keep Grok Build inside the folder of its work on this computer, so it didn’t start it.'

export const grokHome = () => join(landing(leganHomes()[0]), 'grok')

const gone = pid => { try { process.kill(pid, 0); return false } catch (error) { return error.code === 'ESRCH' } }
const remove = path => rmSync(path, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 })

const runsOf = () => join(grokHome(), 'runs')
const open = new Set()
const UNKNOWN = '00000000'
const madeBy = start => { const boot = bootOf(); return boot && start ? createHash('sha256').update(`${boot} ${start}`).digest('hex').slice(0, 8) : null }
let ours
const newRun = () => `${process.pid}-${ours ??= madeBy(startOf(process.pid)) ?? UNKNOWN}${randomUUID().slice(8)}`

function isFree(name) {
  const [, pid, maker] = /^(\d+)-([0-9a-f]{8})-/.exec(name) ?? []
  if (!pid) return false
  if (gone(Number(pid))) return true
  const living = maker !== UNKNOWN && madeBy(startOfLiving(Number(pid)))
  return !!living && (living !== maker || Number(pid) === process.pid)
}

function removeLeft(runs) {
  for (const name of readdirSync(runs)) {
    const pid = Number(/^(\d+)-/.exec(name)?.[1])
    if (pid && gone(pid)) try { remove(join(runs, name)) } catch {}
  }
}

const cleared = home => ({ folder: home, keeps: [RECORDS] })

function clear(home) {
  clearAllBut(cleared(home))
  if (!existsSync(join(home, RECORDS))) remove(home)
}

function folderAt(folder) {
  mkdirSync(folder, { recursive: true, mode: 0o700 })
  if (realpathSync(folder) !== folder) throw problem(`${NOT_CLOSED} ${folder} is a link. Remove it and start the work again.`, 'computer_folder')
  chmodSync(folder, 0o700)
  return folder
}

const parsed = text => { try { return JSON.parse(text) } catch { return null } }
const running = new Map()
const lastUse = file => { try { return parsed(readFileSync(file, 'utf8')) } catch { return null } }
function note(file, times) {
  rmSync(file, { force: true })
  writeFileSync(file, JSON.stringify(times), { mode: 0o600, flag: 'wx' })
}

function using(id, home, isSigned) {
  const file = join(folderAt(join(grokHome(), 'used')), id)
  const last = lastUse(file)
  const signed = isSigned || (existsSync(join(home, RECORDS)) && last?.signed !== false)
  running.set(id, (running.get(id) ?? 0) + 1)
  note(file, { used: Date.now(), signed })
  let over = false
  return { signed, ended() {
    if (over) return
    over = true
    const others = running.get(id) - 1
    if (others) running.set(id, others)
    else running.delete(id)
    if (existsSync(home)) note(file, { used: Date.now(), signed: signed || lastUse(file)?.signed !== false })
    else rmSync(file, { force: true })
  } }
}

const isOwnFolder = folder => { try { return realpathSync(folder) === folder } catch { return false } }

export async function removeUnused({ busy = () => [], now = Date.now() } = {}) {
  const [conversations, used, runs] = ['conversations', 'used', 'runs'].map(name => join(grokHome(), name))
  const entries = isOwnFolder(conversations) ? readdirSync(conversations, { withFileTypes: true }) : []
  for (const { name } of entries.filter(entry => entry.isDirectory() && OF_THE_RUNNER.test(entry.name))) {
    if (![conversations, used, runs].every(isOwnFolder)) return
    const file = join(used, name)
    const last = lastUse(file)
    if (!Number.isFinite(last?.used)) continue
    if (now - last.used < UNUSED_DAYS * DAY_MS) {
      if (last.old !== undefined) note(file, { used: last.used, signed: last.signed })
      continue
    }
    if (!(last.old <= now - DAY_MS)) {
      if (!(last.old <= now)) note(file, { used: last.used, signed: last.signed, old: now })
      continue
    }
    if (running.has(name) || busy().includes(name)) {
      note(file, { used: last.used, signed: last.signed })
      continue
    }
    const away = join(runs, newRun())
    renameSync(join(conversations, name), away)
    rmSync(file, { force: true })
    await rm(away, { recursive: true, force: true, maxRetries: 5 }).catch(() => {})
  }
}

export function clearOwnRuns() {
  const runs = runsOf()
  for (const name of isOwnFolder(runs) ? readdirSync(runs) : []) if (name.startsWith(`${process.pid}-`)) try { remove(join(runs, name)) } catch {}
}

export async function clearLeft({ waitMs = OTHERS_END_MS } = {}) {
  const [conversations, runs] = ['conversations', 'runs'].map(name => join(grokHome(), name))
  if (![conversations, runs].some(isOwnFolder)) return
  const [use, mark, last] = [grokUse('check', OTHERS_END_MS), randomUUID(), performance.now() + waitMs]
  while (await takeUse(use, mark)) {
    if (open.size || running.size || performance.now() >= last) return
    await sleep(ENDED_LOOK_MS, null, { ref: false })
  }
  try {
    for (const name of isOwnFolder(runs) ? readdirSync(runs) : []) {
      if (!open.has(join(runs, name)) && isFree(name)) try { remove(join(runs, name)) } catch {}
    }
    for (const name of isOwnFolder(conversations) ? readdirSync(conversations) : []) {
      const home = join(conversations, name)
      if (!OF_THE_RUNNER.test(name) || running.has(name) || !isOwnFolder(home)) continue
      clear(home)
      if (!existsSync(home)) rmSync(join(grokHome(), 'used', name), { force: true })
    }
  } finally { dropUse(use, mark) }
}

const NOT_COPIED = {
  TOO_LARGE: [`Grok Build has saved more than ${MOST_IN_A_COPY / MB} MB for this chat, so Legan didn’t copy it to answer the question.`, 'conversation_too_large'],
  NOT_REAL: ['Grok Build’s saved conversation of this chat has a link, or something else that is not a plain file, in it. Legan can’t copy that, so it didn’t answer the question.', 'conversation_not_copied'],
}

async function copyIn(conversation, signal) {
  const from = join(folderAt(grokHome()), 'conversations', conversation)
  const copy = join(folderAt(runsOf()), newRun())
  open.add(copy)
  try {
    if (!isOwnFolder(from)) throw problem('The conversation of this chat is no longer on this computer, so Legan couldn’t answer from a copy of it.', 'conversation_gone')
    if (await copyConversation(from, folderAt(copy), conversation, { most: MOST_IN_A_COPY, signal })) return copy
    throw problem('Grok Build has saved nothing of this chat yet, so there is nothing to answer from.', 'conversation_gone')
  } catch (error) {
    dropCopy(copy)
    throw NOT_COPIED[error.code] ? problem(...NOT_COPIED[error.code]) : error
  }
}

function dropCopy(copy) {
  open.delete(copy)
  remove(copy)
}

function placeCopy(copy, conversation, home) {
  const use = using(conversation, home, true)
  try {
    renameSync(copy, home)
    open.delete(copy)
    return use
  } catch (error) {
    use.ended()
    throw error
  }
}

function makeHome(conversation, limits, model, copy) {
  const all = folderAt(grokHome())
  const runs = folderAt(join(all, 'runs'))
  removeLeft(runs)
  const place = conversation === undefined ? join(runs, newRun()) : join(folderAt(join(all, 'conversations')), conversation)
  const home = copy ? place : folderAt(place)
  const { signed, ended } = copy ? placeCopy(copy, conversation, home)
    : conversation === undefined ? { signed: limits.signed, ended() {} } : using(conversation, home, limits.signed)
  const empty = conversation === undefined ? remove : clear
  const mine = JSON.stringify({ ...limits, signed })
  const isMine = () => { try { return readFileSync(join(home, 'limits.json'), 'utf8') === mine } catch (error) { return error.code === 'ENOENT' } }
  const close = () => {
    try { if (isMine()) empty(home) } catch {}
    open.delete(home)
    try { ended() } catch {}
  }
  const undo = () => {
    if (copy) remove(home)
    close()
  }
  try {
    if (conversation === undefined) open.add(home)
    else clear(home)
    for (const name of ['', 'home', 'hooks', 'tmp']) folderAt(join(home, name))
    const put = (name, text) => writeFileSync(join(home, name), text, { mode: 0o600, flag: 'wx' })
    const guard = { type: 'command', command: SHELL, args: ['-c', ONLY_AN_ANSWER, 'sh', process.execPath, GUARD, join(home, 'limits.json'), ONLY_A_CHANGE], timeout: GUARD_MS / 1000, failClosed: true }
    put('limits.json', mine)
    put('config.toml', model ? `${CONFIG}[model."${model}"]\nmodel = "${model}"\n` : CONFIG)
    put(join('hooks', HOOK_FILE), JSON.stringify({ hooks: { PreToolUse: [{ hooks: [guard] }] } }))
  } catch (error) {
    undo()
    throw error
  }
  return { home, close, undo }
}

async function makeHomeOfCopy(copyOf, conversation, limits, model, signal) {
  const copy = await copyIn(copyOf, signal)
  try {
    return makeHome(conversation, limits, model, copy)
  } catch (error) {
    dropCopy(copy)
    throw error
  }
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
    PATH: '/usr/bin:/bin:/usr/sbin:/sbin', HOME: join(home, 'home'), TMPDIR: join(home, 'tmp'), GROK_HOME: home, GROK_AUTH_PATH: grokSignIn(), ...SWITCHES,
  }
}

const printed = (file, args, options) => new Promise((done, failed) => {
  execFile(file, args, { ...options, encoding: 'utf8', timeout: LOOK_MS, killSignal: 'SIGKILL', maxBuffer: 4 * 1024 * 1024 }, (error, stdout) => options.signal?.aborted ? failed(options.signal.reason) : done(error ? '' : stdout))
})

const LATER_OR_AROUND = new Set([
  'session_start', 'session_end', 'user_prompt_submit', 'post_tool_use', 'post_tool_use_failure', 'permission_denied', 'stop', 'stop_failure', 'stop_cancelled', 'notification',
  'subagent_start', 'subagent_stop', 'pre_compact', 'post_compact',
])

export function othersControl(inspected, home) {
  const hooks = parsed(inspected)?.hooks
  return Array.isArray(hooks) && hooks.some(hook => !LATER_OR_AROUND.has(hook?.event) && hook?.source?.path !== join(home, 'hooks'))
}

export function guardInForce(inspected, home) {
  const seen = parsed(inspected)
  if (!Array.isArray(seen?.hooks) || seen.hookLoadErrors?.length) return false
  const enforced = seen.permissions?.enforced ?? []
  if (!Array.isArray(enforced) || enforced.some(({ setting }) => setting === 'nonManagedHooks')) return false
  const own = seen.hooks.filter(({ source }) => source?.path === join(home, 'hooks'))
  return own.length === 1 && own[0].event === 'pre_tool_use' && own[0].target === SHELL && (own[0].matcher ?? null) === null
}

const SET_FOR_THE_PERSON = ['requirements.toml', 'team_hooks.json']
const isMissing = path => { try { lstatSync(path); return false } catch (error) { return ['ENOENT', 'ENOTDIR'].includes(error.code) } }
const MOST_FOR_RULES = 450_000
const onTheLine = args => args.reduce((all, one) => all + Buffer.byteLength(one) + 9, 0)

export async function openGrokHome({ command, cwd, conversation, copyOf, model, web = false, closed = false, reads = [], tools = [], signed = false, checking = false, prove, signal }) {
  signal?.throwIfAborted()
  if ([conversation, copyOf].some(id => id !== undefined && !(typeof id === 'string' && OF_THE_RUNNER.test(id))) || (copyOf !== undefined && (conversation === undefined || conversation === copyOf))) throw new Error('The conversation has an id that is not valid.')
  if (model != null && !(typeof model === 'string' && MODEL_NAME.test(model))) throw problem('Legan can’t give the name of this model to Grok Build, so the work didn’t start. Choose another model, then try again.', 'model')
  if (process.platform === 'win32') throw problem('Legan doesn’t work with Grok Build on Windows. Choose another agent on this computer.', 'computer_folder')
  const file = grokFile(command)
  if (!file) throw problem(GROK_MISSING.error, GROK_MISSING.reason)
  const wrong = folderProblem('grok')
  if (wrong) throw problem(wrong.error, 'account_folder')
  if (!grokHomes().flatMap(place => SET_FOR_THE_PERSON.map(name => join(place, name))).every(isMissing)) throw problem('Your Grok Build folder on this computer has rules that Legan’s work would leave out, so the work didn’t start. Choose another agent, or ask whoever looks after this computer.', 'sandbox_unavailable')
  const folder = realpathSync(cwd)
  const never = [...new Set([...grokHomes(), grokHome()])]
  if ([...never, grokSignIn()].map(place => landing(place)).some(place => holds(place, folder) || holds(folder, place))) throw problem(`${NOT_CLOSED} The folder of the work holds a sign-in or lies beside one.`, 'computer_folder')
  const given = reads.map(path => landing(resolve(path)))
  const read = [folder, ...given]
  const shut = [...new Set([...never, ...closedPlaces(), grokSignIn()].map(place => landing(place)))].filter(place => given.some(open => holds(open, place)))
    .filter((place, _, all) => !all.some(other => place.startsWith(`${other}.`) || (other !== place && holds(other, place))))
  const args = fence({ read, write: closed ? [] : [folder], never: shut }).flatMap(rule => ['--deny', rule])
  if (onTheLine(args) > MOST_FOR_RULES) throw problem('The path to the folder of this work is too long for Grok Build, so the work didn’t start. Move or rename the folder so that its path is shorter, set LEGAN_HOME to a shorter path if it is Legan’s own, or choose another agent.', 'computer_folder')
  const limits = { folder, reads: given, writes: !closed, web: web === true, signed: signed === true, tools, closed: closedPlaces(), never, signIn: grokSignIn(), run: randomUUID() }
  const { home, close, undo } = copyOf === undefined ? makeHome(conversation, limits, model) : await makeHomeOfCopy(copyOf, conversation, limits, model, signal)
  try {
    const env = grokEnv(home)
    const inspected = await printed(file, ['inspect', '--json'], { cwd: folder, env, signal })
    const version = parsed(inspected)?.grokVersion
    refuseOld(version)
    if (othersControl(inspected, home)) throw problem('Another program or a company setting on this computer also controls the steps of Grok Build, so Legan can’t keep it in the folder of its work. The work didn’t start. Choose another agent, or ask whoever looks after this computer.', 'sandbox_unavailable')
    if (!version || !guardInForce(inspected, home)) throw problem('The settings of Grok Build on this computer, or of your company, don’t let Legan add its check, so the work didn’t start. Choose another agent, or ask whoever looks after this computer.', 'sandbox_unavailable')
    await allowVersion(version, { command: file, record: join(grokHome(), 'checked.json'), checking, prove, signal })
    return { file, env: { ...env, GROK_REQUIRED_MINIMUM_VERSION: version, GROK_REQUIRED_MAXIMUM_VERSION: version }, args, folder, reads: given, home, temp: env.TMPDIR, close, clears: cleared(home) }
  } catch (error) {
    undo()
    throw error
  }
}
