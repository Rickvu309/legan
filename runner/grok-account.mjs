import { createHash, randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, realpathSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { clearAllBut, dropUse, takeUse } from './in-use.mjs'
import { UNREACHED } from './grok-door.mjs'
import { keep, resolveCommand } from './launch.mjs'
import { grokLimits, limitFields, limitOf } from './limits.mjs'
import { grokFile, grokSignIn, openEnv } from './reach.mjs'
import { newer } from './update.mjs'

export const OLDEST_GROK = '1.0.121'
const VERSION_MS = 10_000
const ANSWER_MS = 40_000
const SOON_MS = 3000
export const RENEWS = [{}, { GROK_AUTH_EARLY_INVALIDATION_SECS: '0' }]
export const [, ONLY_ENDED] = RENEWS
export const ASKS_LITTLE = { ...ONLY_ENDED, GROK_REMOTE_FETCH: '0' }
const RULES = ['requirements.toml', 'managed_config.toml', 'team_hooks.json']
export const LAST_MS = 5 * 60_000
export const SLOW_MS = 4000
export const REST_MS = 16_000
const WAIT_MS = 5000
const SETTLE_MS = 10_000
const CLOSED = 'http://127.0.0.1:9'
const PROXIES = ['HTTPS_PROXY', 'HTTP_PROXY', 'ALL_PROXY', 'NO_PROXY'].flatMap(name => [name, name.toLowerCase()])
const OWN_NAMES = /^(?:XAI_|GROK_(?:AUTH|OAUTH2|OIDC|CODE_XAI|CLI_CHAT_PROXY|MODELS|XAI|DEPLOYMENT|MANAGED_CONFIG|FEEDBACK_BASE|TRACE_UPLOAD|WS_|DISABLE_API_KEY))/i
const isProxy = name => PROXIES.includes(name)
export const GROK_GREETING = { protocolVersion: 1, clientCapabilities: {} }
const GREETING = { jsonrpc: '2.0', id: 1, method: 'initialize', params: GROK_GREETING }
const SAID = [
  ['signed_in', /^You are logged in with grok\.com\.$/m],
  ['key', /^You are using XAI_API_KEY\.$/m],
  ['signed_out', /^You are not authenticated\.$/m],
]

export function grokCheckEnv(scratch) {
  const own = join(scratch, 'check')
  const home = join(own, 'home')
  mkdirSync(home, { recursive: true, mode: 0o700 })
  return {
    ...openEnv(PROXIES), HOME: home, GROK_HOME: own, GROK_AUTH_PATH: grokSignIn(),
    GROK_DISABLE_AUTOUPDATER: '1', GROK_FOLDER_TRUST: '1', GROK_WORKFLOWS: '0', GROK_TELEMETRY_ENABLED: '0', GROK_TELEMETRY_TRACE_UPLOAD: '0', GROK_FEEDBACK_ENABLED: '0', GROK_STORAGE_MODE: 'local', GROK_SESSION_REGISTRY: '0',
  }
}

const placeOf = path => {
  try { return realpathSync(path) } catch {}
  try { return join(realpathSync(dirname(path)), basename(path)) } catch { return resolve(path) }
}

export const grokUse = (kind = 'run', waitMs = WAIT_MS) => ({
  kind, waitMs, folder: join(homedir(), '.legan', 'grok', 'in-use', createHash('sha256').update(`legan ${placeOf(grokSignIn())}`).digest('hex').slice(0, 32)),
})

export function grokEmptyFolder(scratch) {
  const empty = join(scratch, 'check', 'empty')
  mkdirSync(empty, { recursive: true, mode: 0o700 })
  return empty
}

export const grokTraces = scratch => ({ folder: join(scratch, 'check'), keeps: ['home', 'empty', 'agent_id'], tells: RULES })

export async function grokTidied(scratch) {
  const [use, mark] = [grokUse('ask', 0), randomUUID()]
  try {
    const traces = grokTraces(scratch)
    if (existsSync(traces.folder) && !await takeUse(use, mark)) clearAllBut(traces)
  } catch {} finally { dropUse(use, mark) }
}

const running = new Map()
const checks = new Map()
let leaving = false

export const grokChecking = () => checks.size > 0
export const grokLeaves = () => leaving

export async function grokSettled(ms = SETTLE_MS) {
  leaving = true
  for (const leave of checks.values()) leave()
  if (checks.size) await within(ms, null, Promise.all(checks.keys()))
}

export function grokProgram(command) {
  if (process.platform === 'win32') return resolveCommand(command)
  const file = grokFile(command)
  return file && { file, prefix: [] }
}

export const grokThere = command => { try { return !!grokProgram(command) } catch { return false } }
export const GROK_MISSING = { reason: 'agent_missing', error: 'Grok Build is not installed on this computer.' }

function stampOf(path) {
  const { dev, ino, size, mtimeNs } = statSync(path, { bigint: true })
  return [path, dev, ino, size, mtimeNs].join('|')
}

export function grokLook(path = grokSignIn()) {
  try { return stampOf(path) } catch { return null }
}

let asked = 0
export const grokAgain = () => { asked++ }

export function grokStamp(command) {
  const look = grokLook()
  const program = programStamp(command)
  return look && program && JSON.stringify([asked, program, look])
}

function programStamp(command) {
  try { return stampOf(grokProgram(command).file) } catch { return null }
}

async function saidBy(command, args, scratch, { use, renews = ONLY_ENDED, ...alone }) {
  if (leaving) return null
  const key = JSON.stringify([command, args, scratch, grokSignIn(), renews, use?.kind])
  const known = running.get(key)
  if (known) return known
  const found = grokProgram(command)
  if (!found) return null
  const { ended, leave } = keep({ file: found.file, args: [...found.prefix, ...args], cwd: grokEmptyFolder(scratch), env: { ...grokCheckEnv(scratch), ...renews }, use, alone, clears: use && grokTraces(scratch) })
  const said = ended.finally(() => { running.delete(key); checks.delete(said) })
  running.set(key, said)
  if (use) checks.set(said, leave)
  return said
}

async function within(ms, signal, work) {
  const waited = new AbortController()
  const over = sleep(ms, null, { signal: signal ? AbortSignal.any([signal, waited.signal]) : waited.signal }).catch(() => null)
  try { return await Promise.race([work, over]) } finally { waited.abort() }
}

const parsed = line => { try { return JSON.parse(line) } catch { return null } }

export function grokSaid(text) {
  const [state] = SAID.find(([, words]) => words.test(text ?? '')) ?? ['unknown']
  const [, list = ''] = (text ?? '').split(/^Available models:$/m)
  const models = state === 'signed_in' || state === 'key' ? [...list.matchAll(/^ {2}[*-] (\S+)(?: \(default\))?$/gm)].map(([, name]) => name) : []
  return { state, models }
}

export async function holdsSignIn(command, scratch, alone) {
  const { said, busy } = await saidBy(command, ['agent', 'stdio'], scratch, { slowMs: SLOW_MS, restMs: REST_MS, ...alone, renews: ASKS_LITTLE, input: GREETING }) ?? {}
  const methods = (said ?? '').split('\n').map(parsed).find(one => one?.id === GREETING.id)?.result?.authMethods
  return { busy, holds: Array.isArray(methods) ? methods.some(method => method?.id === 'cached_token') : null }
}

const usualIn = said => (/^ {2}[*-] (\S+) \(default\)$/m.exec(said) ?? /^Default model: (\S+)$/m.exec(said))?.[1] ?? null
const lists = new Map()
const usuals = new Map()
const placeOfList = command => JSON.stringify([command, grokSignIn()])

export const grokDefaultModel = command => usuals.get(placeOfList(command)) ?? null

const unknown = busy => ({ state: 'unknown', models: [], ...(busy && { busy }) })

async function look(command, scratch, alone) {
  const place = placeOfList(command)
  let found
  for (const renews of RENEWS) {
    const { said, busy, lay } = await saidBy(command, ['models'], scratch, { ...alone, renews }) ?? {}
    if (busy) return { ...unknown(busy), models: lists.get(place) ?? [] }
    if (lay?.length) return { state: 'rules', models: [] }
    found = grokSaid(said)
    if (found.state !== 'signed_out') {
      if (found.state !== 'unknown') usuals.set(place, found.state === 'signed_in' ? usualIn(said) : null)
      if (found.models.length) lists.set(place, found.models)
      return found
    }
  }
  const { holds, busy } = await holdsSignIn(command, scratch, alone)
  if (holds !== false) return unknown(busy)
  lists.delete(place)
  usuals.delete(place)
  return found
}

export async function grokState({ command, scratch, signal, answerMs = ANSWER_MS, lastMs = LAST_MS, waitMs = WAIT_MS, kind = 'check', ...rests }) {
  if (process.platform === 'win32') return unknown()
  return await within(answerMs, signal, look(command, scratch, { lastMs, use: grokUse(kind, waitMs), ...rests }).catch(() => null)) ?? unknown()
}

export async function grokVersion(command, scratch, signal = null) {
  if (process.platform === 'win32') return null
  return /^grok (\d+\.\d+\.\d+)\b/m.exec((await within(VERSION_MS, signal, saidBy(command, ['--version'], scratch, { lastMs: LAST_MS }).catch(() => null)))?.said ?? '')?.[1] ?? null
}

const isOld = version => newer(OLDEST_GROK, version)
const recent = new Map()

export async function grokIsOld(command, scratch, signal) {
  const stamp = programStamp(command)
  if (stamp && recent.get(command) === stamp) return false
  const version = await grokVersion(command, scratch, signal)
  if (!version) return null
  if (isOld(version)) return true
  recent.set(command, stamp)
  return false
}

const looks = new Map()

async function lookAt(command, scratch, stamp) {
  const version = await grokVersion(command, scratch)
  if (!version) return null
  if (isOld(version)) return { version, problem: 'outdated' }
  const { state, models } = await grokState({ command, scratch })
  const found = { version, ...(state === 'signed_out' && { problem: 'signed_out' }), ...(state === 'unknown' && { unsure: true }), ...(models.length && { models }) }
  if (state === 'signed_in' && stamp) looks.get(command).healthy = { stamp: grokStamp(command), found }
  return found
}

export function probeGrok({ command, scratch }) {
  const known = looks.get(command) ?? {}
  looks.set(command, known)
  const stamp = grokStamp(command)
  if (stamp && known.healthy?.stamp === stamp) return known.healthy.found
  known.looking ??= lookAt(command, scratch, stamp).catch(() => null).then(found => { known.last = found; return found }).finally(() => { known.looking = null })
  return known.looking
}

export async function probeGrokSoon({ command, scratch, soonMs = SOON_MS }) {
  const found = await within(soonMs, null, Promise.resolve(probeGrok({ command, scratch })).then(one => ({ one })))
  return found ? found.one : looks.get(command).last ?? null
}

export const grokStillLooks = command => !!looks.get(command)?.looking

const bareHost = address => new URL(address).hostname.replace(/^\[|\]$/g, '').toLowerCase()

export function grokProxyProblem(address, { here, env = process.env }) {
  if (here) return null
  const set = name => (env[name.toLowerCase()] || env[name] || '').trim()
  if (!set(new URL(address).protocol === 'https:' ? 'HTTPS_PROXY' : 'HTTP_PROXY') && !set('ALL_PROXY')) return null
  const host = bareHost(address)
  const past = set('NO_PROXY').split(',').map(one => one.trim().toLowerCase().replace(/^\[([^\]]*)\].*$/, '$1').replace(/^\*?\./, '')).filter(Boolean)
  if (past.some(one => one === '*' || one === host || host.endsWith(`.${one}`))) return null
  return 'This computer is set to reach this AI address through a proxy. Legan lets Grok Build connect only to the AI address itself, so nothing was started. If this computer can reach that address without the proxy, add its host to NO_PROXY where the Legan runner starts, then try again.'
}

export function grokAddressEnv({ address, key }, { own, signIn, past = [] }) {
  const host = bareHost(address)
  const only = host.includes(':') ? `[${host}],${host}` : host
  return {
    ...Object.fromEntries(Object.entries(own).filter(([name]) => !OWN_NAMES.test(name) && !isProxy(name))),
    GROK_MODELS_BASE_URL: address, GROK_XAI_API_BASE_URL: address, XAI_API_KEY: key, GROK_AUTH_PATH: signIn,
    ...Object.fromEntries(PROXIES.map(name => [name, /^no_/i.test(name) ? [only, ...past].join(',') : CLOSED])),
  }
}

const REFUSED = /^(?:Error: )?Not signed in\b|\bUnauthorized \(401\)|\bstatus 401\b|"http_status": ?401\b/m
const KEY_REFUSED = new RegExp(`${REFUSED.source}|\\bstatus 403\\b|"http_status": ?403\\b`, 'm')
const TOO_OLD = /\bstatus 426\b|"http_status": ?426\b/
const PRIVACY = /WKE=privacy-mode:legacy/
const FORBIDDEN = /\bstatus 403\b|"http_status": ?403\b/
const NO_MODEL = /unknown model id|\bstatus 404\b|"http_status": ?404\b/
const UNLISTED = /unknown model id/
const TOO_LONG = /maximum (?:context|prompt) length|context_length_exceeded|too large to compact|\bstatus 413\b|"http_status": ?413\b/
const NOT_REACHED = /error sending request for url|error decoding response body/

const EXPIRED = 'Your Grok Build sign-in on this computer has expired. Sign in again there, then try again.'
const OTHER_MODEL = 'Grok Build doesn’t offer this model on this computer. Choose another model, then try again.'

export const grokRefused = text => typeof text === 'string' && (text === EXPIRED || REFUSED.test(text))
export const grokKeyRefused = text => typeof text === 'string' && KEY_REFUSED.test(text)
export const grokNotReached = text => typeof text === 'string' && NOT_REACHED.test(text)
export const grokTurnedAway = text => grokKeyRefused(text) || (typeof text === 'string' && grokLimits(text).reached)
export const grokModelUnknown = text => typeof text === 'string' && (text === OTHER_MODEL || NO_MODEL.test(text))

export function grokRefusesKey(line) {
  if (!line.includes('"error"')) return false
  const said = parsed(line)
  return said?.type === 'error' && grokKeyRefused(said.message)
}

export function grokReason(text, { source = false } = {}) {
  if (typeof text !== 'string') return null
  if (source && grokKeyRefused(text)) return { error: 'The AI address refused its key. Check the key on that computer, then try again.', reason: 'source_refused' }
  if (!source && TOO_OLD.test(text)) return { error: 'This version of Grok Build is too old for its service. Update Grok Build on this computer, then try again.', reason: 'agent_outdated' }
  if (!source && PRIVACY.test(text)) return { error: 'The privacy setting of this Grok Build account doesn’t allow this work. Change it in the settings of the account, or choose another account, then try again.' }
  if (grokRefused(text)) return { error: EXPIRED, reason: 'account_expired' }
  const limit = limitOf(grokLimits(text))
  if (limit) return { error: source ? 'The AI address has reached a limit. Try again later, or choose another account.' : 'Grok Build has reached a limit of its account. Try again later, or choose another account.', ...limitFields(limit) }
  if (!source && FORBIDDEN.test(text)) return { error: 'The service of Grok Build doesn’t allow this work with the account on this computer. Check the account there, or choose another one, then try again.' }
  if (TOO_LONG.test(text)) return { error: 'This work is too long for the model. Start again with fewer or shorter files.', reason: 'conversation_too_long' }
  if (source && NOT_REACHED.test(text)) return { error: 'Grok Build couldn’t use the AI address. It doesn’t answer, or it passes requests on to another address, which Legan doesn’t allow. Check the address on that computer, then try again.', reason: 'source_unreachable' }
  if (!source && NOT_REACHED.test(text)) return { error: UNREACHED, reason: 'source_unreachable' }
  if (source && UNLISTED.test(text)) return { error: 'The AI address didn’t offer this model, or didn’t answer. Check the address, its key and the model on that computer, then try again.' }
  if (NO_MODEL.test(text)) return { error: source ? 'The AI address doesn’t have this model. Choose another model, then try again.' : OTHER_MODEL, reason: 'model' }
  return null
}
