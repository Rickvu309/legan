import { spawn } from 'node:child_process'
import { mkdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { setTimeout as sleep } from 'node:timers/promises'
import { resolveCommand } from './launch.mjs'
import { grokLimits, limitFields, limitOf } from './limits.mjs'
import { openEnv } from './reach.mjs'
import { newer } from './update.mjs'

export const OLDEST_GROK = '1.0.121'
const ANSWER_MS = 10_000
const LAST_MS = 5 * 60_000
const CLOSED = 'http://127.0.0.1:9'
const PROXIES = ['HTTPS_PROXY', 'HTTP_PROXY', 'ALL_PROXY', 'NO_PROXY'].flatMap(name => [name, name.toLowerCase()])
const OWN_NAMES = /^(?:XAI_|GROK_(?:AUTH|OAUTH2|OIDC|CODE_XAI|CLI_CHAT_PROXY|MODELS|XAI|DEPLOYMENT|MANAGED_CONFIG|FEEDBACK_BASE|TRACE_UPLOAD|WS_|DISABLE_API_KEY))/i
const isProxy = name => PROXIES.includes(name)
const GREETING = { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: 1, clientCapabilities: {} } }
const SAID = [
  ['signed_in', /^You are logged in with grok\.com\.$/m],
  ['key', /^You are using XAI_API_KEY\.$/m],
  ['signed_out', /^You are not authenticated\.$/m],
]

export const grokSignIn = (env = process.env) => env.GROK_AUTH_PATH || join(env.GROK_HOME || join(homedir(), '.grok'), 'auth.json')

function checkEnv(scratch) {
  const own = join(scratch, '.grok-check')
  const home = join(own, 'home')
  mkdirSync(home, { recursive: true, mode: 0o700 })
  return {
    ...openEnv(PROXIES), HOME: home, GROK_HOME: own, GROK_AUTH_PATH: grokSignIn(),
    GROK_DISABLE_AUTOUPDATER: '1', GROK_WORKFLOWS: '0', GROK_TELEMETRY_ENABLED: '0', GROK_TELEMETRY_TRACE_UPLOAD: '0', GROK_FEEDBACK_ENABLED: '0',
  }
}

const running = new Map()

function saidBy(command, args, scratch, lastMs, { input, until = () => false } = {}) {
  const key = JSON.stringify([command, args, scratch, grokSignIn()])
  const known = running.get(key)
  if (known) return known
  const found = resolveCommand(command)
  if (!found) return null
  const said = new Promise(answer => {
    const child = spawn(found.file, [...found.prefix, ...args], { cwd: scratch, env: checkEnv(scratch), stdio: ['pipe', 'pipe', 'ignore'], detached: process.platform !== 'win32', windowsHide: true })
    for (const held of [child, child.stdin, child.stdout]) held?.unref()
    let text = ''
    const over = result => {
      clearTimeout(last)
      if (running.get(key) === said) running.delete(key)
      answer(result)
    }
    const last = setTimeout(() => {
      try { process.kill(-child.pid, 'SIGKILL') } catch { child.kill('SIGKILL') }
      child.stdout.destroy()
      over(null)
    }, lastMs)
    last.unref()
    child.stdin.on('error', () => {})
    createInterface({ input: child.stdout }).on('line', line => {
      text += `${line}\n`
      if (until(line)) child.stdin.end()
    })
    child.once('error', () => over(null))
    child.once('close', () => over(text))
    if (input) child.stdin.write(`${JSON.stringify(input)}\n`)
    else child.stdin.end()
  })
  running.set(key, said)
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

async function holdsSignIn(command, scratch, lastMs) {
  const text = await saidBy(command, ['agent', 'stdio'], scratch, lastMs, { input: GREETING, until: line => parsed(line)?.id === GREETING.id })
  const methods = (text ?? '').split('\n').map(parsed).find(said => said?.id === GREETING.id)?.result?.authMethods
  return Array.isArray(methods) ? methods.some(method => method?.id === 'cached_token') : null
}

async function look(command, scratch, lastMs) {
  let said
  for (let tries = 0; tries < 2; tries++) {
    said = grokSaid(await saidBy(command, ['models'], scratch, lastMs))
    if (said.state !== 'signed_out') return said
  }
  return await holdsSignIn(command, scratch, lastMs) === false ? said : { state: 'unknown', models: [] }
}

export async function grokState({ command, scratch, signal, answerMs = ANSWER_MS, lastMs = LAST_MS }) {
  if (process.platform === 'win32') return { state: 'unknown', models: [] }
  mkdirSync(scratch, { recursive: true })
  return await within(answerMs, signal, look(command, scratch, lastMs)) ?? { state: 'unknown', models: [] }
}

export async function grokVersion(command, scratch) {
  if (process.platform === 'win32') return null
  mkdirSync(scratch, { recursive: true })
  return /^grok (\d+\.\d+\.\d+)\b/m.exec(await within(ANSWER_MS, null, saidBy(command, ['--version'], scratch, LAST_MS)) ?? '')?.[1] ?? null
}

export async function probeGrok({ command, scratch }) {
  const version = await grokVersion(command, scratch)
  if (!version) return null
  if (newer(OLDEST_GROK, version)) return { version, problem: 'outdated' }
  const { state, models } = await grokState({ command, scratch })
  return { version, ...(state === 'signed_out' && { problem: 'signed_out' }), ...(models.length && { models }) }
}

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

export function grokAddressEnv({ address, key }, { own, signIn }) {
  const host = bareHost(address)
  const only = host.includes(':') ? `[${host}],${host}` : host
  return {
    ...Object.fromEntries(Object.entries(own).filter(([name]) => !OWN_NAMES.test(name) && !isProxy(name))),
    GROK_MODELS_BASE_URL: address, GROK_XAI_API_BASE_URL: address, XAI_API_KEY: key, GROK_AUTH_PATH: signIn,
    ...Object.fromEntries(PROXIES.map(name => [name, /^no_/i.test(name) ? only : CLOSED])),
  }
}

const REFUSED = /^(?:Error: )?Not signed in\b|\bUnauthorized \(401\)|\bstatus 401\b|"http_status": ?401\b/m
const KEY_REFUSED = new RegExp(`${REFUSED.source}|\\bstatus 403\\b|"http_status": ?403\\b`, 'm')
const NO_MODEL = /unknown model id|\bstatus 404\b|"http_status": ?404\b/
const UNLISTED = /unknown model id/
const TOO_LONG = /maximum (?:context|prompt) length|context_length_exceeded|too large to compact|\bstatus 413\b|"http_status": ?413\b/
const NOT_REACHED = /error sending request for url/

const EXPIRED = 'Your Grok Build sign-in on this computer has expired. Sign in again there, then try again.'
const OTHER_MODEL = 'Grok Build doesn’t offer this model on this computer. Choose another model, then try again.'

export const grokRefused = text => typeof text === 'string' && (text === EXPIRED || REFUSED.test(text))
export const grokKeyRefused = text => typeof text === 'string' && KEY_REFUSED.test(text)
export const grokModelUnknown = text => typeof text === 'string' && (text === OTHER_MODEL || NO_MODEL.test(text))

export function grokRefusesKey(line) {
  if (!line.includes('"error"')) return false
  const said = parsed(line)
  return said?.type === 'error' && grokKeyRefused(said.message)
}

export function grokReason(text, { source = false } = {}) {
  if (typeof text !== 'string') return null
  if (source && grokKeyRefused(text)) return { error: 'The AI address refused its key. Check the key on that computer, then try again.', reason: 'source_refused' }
  if (grokRefused(text)) return { error: EXPIRED, reason: 'account_expired' }
  const limit = limitOf(grokLimits(text))
  if (limit) return { error: source ? 'The AI address has reached a limit. Try again later, or choose another account.' : 'Grok Build has reached a limit of its account. Try again later, or choose another account.', ...limitFields(limit) }
  if (TOO_LONG.test(text)) return { error: 'This work is too long for the model. Start again with fewer or shorter files.', reason: 'conversation_too_long' }
  if (source && NOT_REACHED.test(text)) return { error: 'Grok Build couldn’t use the AI address. It doesn’t answer, or it passes requests on to another address, which Legan doesn’t allow. Check the address on that computer, then try again.', reason: 'source_unreachable' }
  if (source && UNLISTED.test(text)) return { error: 'The AI address didn’t offer this model, or didn’t answer. Check the address, its key and the model on that computer, then try again.' }
  if (NO_MODEL.test(text)) return { error: source ? 'The AI address doesn’t have this model. Choose another model, then try again.' : OTHER_MODEL, reason: 'model' }
  return null
}
