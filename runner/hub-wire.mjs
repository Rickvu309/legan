import { createServer, request as plainRequest } from 'node:http'
import { request as secureRequest } from 'node:https'
import { pipeline } from 'node:stream/promises'
import { setTimeout as sleep } from 'node:timers/promises'
import { urlToHttpOptions } from 'node:url'

export const TIMES = { connectMs: 15_000, idleMs: 60_000, lingerMs: 2000, modelMs: 3000, askMs: 30_000, signMs: 10_000, lostMs: 180_000 }

const QUIET_MS = 30_000
const AGAIN_MS = 500
const STRANGER_BYTES = 1024 * 1024
const MODEL_BYTES = 1000
const MARK = '[redacted]'

export const OWN = 'x-legan-hub'
export const WAITS = 'waits'
export const NAMED = 'x-legan-named'
export const MODEL_PATH = '/legan/model'
export const NOT_A_PATH = 'The hub doesn’t answer this address.'

const FOR_ONE = '/legan/use/'
const ONE = /^\/legan\/use\/([\w-]{1,64})(\/.*)$/

const ROUTES = new Map([
  ['POST /v1/messages', 'anthropic'],
  ['POST /v1/messages/count_tokens', 'anthropic'],
  ['POST /v1/responses', 'responses'],
  ['POST /v1/responses/compact', 'responses'],
  ['POST /v1/chat/completions', 'chat'],
  ['GET /v1/models', null],
])

const PER_CONNECTION = new Set(['connection', 'keep-alive', 'te', 'trailer', 'transfer-encoding', 'upgrade'])
const NOT_SENT = new Set(['host', 'content-length', 'expect', 'accept-encoding', 'x-api-key', 'authorization', 'cookie', 'forwarded', 'x-real-ip', 'chatgpt-account-id'])
const OF_THE_OWNER = /organi[sz]ation|project|workspace/
const NOT_SENT_FAMILIES = /^(?:x-forwarded|tailscale|x-legan)-/

const KINDS = { 403: 'permission_error', 404: 'not_found_error', 408: 'invalid_request_error', 413: 'request_too_large', 429: 'rate_limit_error' }

class TooLarge extends Error {}
class Stalled extends Error {}
class Left extends Error {}

export const formOf = headers => headers['anthropic-version'] === undefined ? 'responses' : 'anthropic'

export const searchOf = url => url.includes('?') ? url.slice(url.indexOf('?')) : ''

export const pathFor = account => `${FOR_ONE}${account}`

export function chosenIn(url) {
  if (!url.startsWith(FOR_ONE)) return { chosen: null, url }
  const [, chosen = '', rest = ''] = ONE.exec(url) ?? []
  return { chosen, url: rest === '/model' ? MODEL_PATH : rest.startsWith('/v1/') ? rest : '' }
}

export const isOlder = ({ statusCode, headers }) => statusCode === 404 && headers[NAMED] === undefined

export function routeOf({ method, url, headers }) {
  const path = url.slice(0, url.length - searchOf(url).length)
  const form = ROUTES.get(`${method} ${path}`)
  return form === undefined ? null : { form: form ?? formOf(headers), path }
}

async function readBody(req, limit, idleMs = TIMES.idleMs, take = () => {}) {
  if (Number(req.headers['content-length']) > limit) throw new TooLarge()
  if (req.destroyed) throw new Left()
  const pieces = []
  let size = 0
  let settle
  const read = new Promise((ok, no) => { settle = { ok, no } })
  const idle = setTimeout(() => settle.no(new Stalled()), idleMs)
  const on = {
    data(piece) {
      idle.refresh()
      size += piece.length
      if (size > limit) return settle.no(new TooLarge())
      pieces.push(piece)
      take(piece)
    },
    end: () => settle.ok(),
    close: () => settle.no(new Left()),
    error: () => settle.no(new Left()),
  }
  for (const [event, act] of Object.entries(on)) req.on(event, act)
  try {
    await read
    return Buffer.concat(pieces, size)
  } finally {
    clearTimeout(idle)
    req.pause()
    for (const [event, act] of Object.entries(on)) req.off(event, act)
  }
}

export function newServer(welcome) {
  const server = createServer({ requestTimeout: 0, headersTimeout: 10_000, keepAliveTimeout: 60_000, keepAlive: true, keepAliveInitialDelay: 30_000 })
  for (const event of ['request', 'checkContinue', 'checkExpectation']) server.on(event, (req, res) => void welcome(req, res))
  server.on('upgrade', (_, socket) => {
    socket.on('error', () => {})
    socket.end('HTTP/1.1 426 Upgrade Required\r\nconnection: close\r\ncontent-length: 0\r\n\r\n', () => socket.destroy())
  })
  return server
}

export async function readPrompt(req, res, limit, idleMs, take) {
  try {
    if (/^100-continue$/i.test(req.headers.expect) && !(Number(req.headers['content-length']) > limit)) res.writeContinue()
    return { body: await readBody(req, limit, idleMs, take) }
  } catch (error) {
    if (error instanceof TooLarge) return { status: 413, message: `The request is larger than the ${Math.floor(limit / 1024 / 1024)} MB the hub takes.` }
    if (error instanceof Stalled) return { status: 408, message: 'The request stopped arriving at the hub.' }
    if (error instanceof Left) return { status: 499 }
    throw error
  }
}

function errorBody(form, status, message) {
  const type = KINDS[status] ?? (status < 500 ? 'invalid_request_error' : 'api_error')
  if (form === 'anthropic') return { type: 'error', error: { type, message } }
  return { error: { message, type: status < 500 ? 'invalid_request_error' : 'server_error', param: null, code: null } }
}

export async function refuse(res, form, status, message, lingerMs = TIMES.lingerMs) {
  if (res.destroyed) return
  const { req } = res
  const body = message ? JSON.stringify(errorBody(form, status, message)) : ''
  res.writeHead(status, {
    ...(message && { 'content-type': 'application/json' }),
    'content-length': Buffer.byteLength(body),
    ...((!message || !req.complete) && { connection: 'close' }),
  })
  res.flushHeaders()
  if (body) res.write(body)
  if (!req.complete) {
    const waiting = new AbortController()
    const over = () => waiting.abort()
    let more = 0
    req.once('end', over).once('close', over).on('data', piece => {
      more += piece.length
      if (!message && more > STRANGER_BYTES) res.destroy()
    })
    req.resume()
    await sleep(lingerMs, null, { signal: waiting.signal }).catch(() => {})
  }
  res.end()
}

function passed(headers, drop) {
  const named = new Set(String(headers.connection ?? '').toLowerCase().split(',').map(name => name.trim()))
  return Object.fromEntries(Object.entries(headers).filter(([name]) => !PER_CONNECTION.has(name) && !name.startsWith('proxy-') && !named.has(name) && !drop(name)))
}

function keyHeaders({ key }, form, host) {
  if (!key) return {}
  const bearer = { authorization: `Bearer ${key}` }
  if (form !== 'anthropic') return bearer
  return { 'x-api-key': key, ...(host !== 'api.anthropic.com' && bearer) }
}

function ask({ req, body, route, search, account, connectMs, guest }) {
  const base = new URL(account.address)
  const secure = base.protocol === 'https:'
  const far = (secure ? secureRequest : plainRequest)({
    ...urlToHttpOptions(base),
    agent: false,
    method: req.method,
    path: `${base.pathname.replace(/\/$/, '')}${route.path}${search}`,
    headers: {
      ...passed(req.headers, name => NOT_SENT.has(name) || NOT_SENT_FAMILIES.test(name) || (guest && OF_THE_OWNER.test(name))),
      'accept-encoding': 'identity',
      ...((body.length || req.method === 'POST') && { 'content-length': body.length }),
      ...keyHeaders(account, route.form, base.hostname),
      ...account.headers,
    },
  })
  let connected = false
  const connecting = setTimeout(() => far.destroy(Object.assign(new Error(), { code: 'ETIMEDOUT' })), connectMs)
  far.once('close', () => clearTimeout(connecting))
  far.once('socket', socket => {
    socket.setKeepAlive(true, QUIET_MS)
    socket.once('connect', () => { connected = true })
    socket.once(secure ? 'secureConnect' : 'connect', () => clearTimeout(connecting))
  })
  const answered = new Promise((ok, no) => far.once('response', ok).on('error', no))
  far.end(body)
  return { far, answered, connected: () => connected }
}

async function askHub({ host, port, key, account = null, signal }, read) {
  const far = plainRequest({ host, port, path: account === null ? MODEL_PATH : `${pathFor(account)}/model`, headers: { 'x-api-key': key }, agent: false, signal })
  const answered = new Promise((ok, no) => far.once('response', ok).on('error', no))
  far.end()
  try {
    return await read(await answered)
  } finally {
    far.destroy()
  }
}

export const isWaiting = ({ statusCode, headers }) => statusCode === 503 && headers[OWN] === WAITS

export const askModel = hub => askHub(hub, answer => {
  if (answer.statusCode === 503) throw Object.assign(new Error('The hub can’t answer now.'), { waits: isWaiting(answer) })
  if (hub.account && isOlder(answer)) return { old: true }
  return answer.statusCode === 200 ? readBody(answer, MODEL_BYTES).then(JSON.parse).catch(() => null) : null
})

export const askLife = hub => askHub(hub, () => true)

const without = key => async function* (pieces) {
  let held = ''
  for await (const piece of pieces) {
    const text = (held + piece.toString('latin1')).replaceAll(key, MARK)
    let keep = Math.min(key.length - 1, text.length)
    while (!text.endsWith(key.slice(0, keep))) keep--
    held = text.slice(text.length - keep)
    if (keep < text.length) yield Buffer.from(text.slice(0, text.length - keep), 'latin1')
  }
  yield Buffer.from(held, 'latin1')
}

const FOR_GUESTS = {
  unreachable: 'The hub got no answer from an account. Ask the hub’s owner to check it.',
  refused: 'An account on the hub was refused by its provider. Ask the hub’s owner to check it.',
  elsewhere: 'An account on the hub can’t be used now. Ask the hub’s owner to check its address.',
}

function ofProvider(answer, account, guest) {
  const said = wordsFor(answer, account)
  return said && guest ? { ...said, message: FOR_GUESTS[said.why] } : said
}

function wordsFor(answer, { label }) {
  if (!answer) return { why: 'unreachable', status: 502, outcome: 'unreachable', message: `The hub got no answer from the account ${label}. Check on the hub that its address is right and that it is running.` }
  const { statusCode: status } = answer
  if (status === 401 || status === 403) return { why: 'refused', status: 403, outcome: 'refused', message: `The account ${label} on the hub was refused by its provider.`, headers: { [OWN]: 'account_refused' } }
  if (status >= 300 && status < 400) return { why: 'elsewhere', status: 502, outcome: 'refused', message: `The account ${label} on the hub points to an address that sends requests elsewhere, and the hub doesn’t follow. Check its address on the hub.` }
  return null
}

export async function forward({ req, res, prompt, route, search = '', account, connectMs = TIMES.connectMs, judge = ofProvider, again = () => false, count = null, heard = null, guest = false, patienceMs = 0 }) {
  const { label, key } = account
  const fail = async ({ status, outcome, message, headers = {} }) => {
    for (const [name, value] of Object.entries(headers)) res.setHeader(name, value)
    await refuse(res, route.form, status, message)
    return { status, outcome }
  }
  if (res.destroyed) return { status: 499, outcome: 'left' }
  let far
  let ended = null
  const waiting = new AbortController()
  const leave = () => {
    ended ??= 'left'
    waiting.abort()
    far?.destroy()
  }
  const patient = performance.now() + patienceMs
  let until = performance.now() + connectMs
  async function reach() {
    while (true) {
      const asked = ask({ req, body: prompt.body, route, search, account, connectMs: until - performance.now(), guest })
      far = asked.far
      try {
        const answer = await asked.answered
        if (!patienceMs || !isWaiting(answer) || performance.now() >= patient) return answer
        answer.on('error', () => {})
        heard?.()
        far.destroy()
      } catch (error) {
        if (ended || asked.connected() || performance.now() + AGAIN_MS >= until || !await again() || ended) throw error
        await sleep(AGAIN_MS, null, { signal: waiting.signal })
        if (!await again() || ended) throw error
        continue
      }
      await sleep(AGAIN_MS, null, { signal: waiting.signal })
      if (!await again() || ended) throw new Error('The hub is no longer used.')
      until = performance.now() + connectMs
    }
  }
  res.once('close', leave)
  try {
    let answer
    try {
      answer = await reach()
    } catch {
      if (ended) return { status: 499, outcome: ended }
      return await fail(judge(null, account, guest))
    }
    answer.once('error', () => { ended ??= 'cut' })
    heard?.()
    const status = answer.statusCode
    const refused = judge(answer, account, guest)
    if (refused) return await fail(refused)
    const cleaned = key && status >= 400
    if (cleaned && (answer.headers['content-encoding'] ?? 'identity') !== 'identity') return await fail({ status, outcome: 'refused', message: `The provider of ${guest ? 'an account' : `the account ${label}`} on the hub answered with the error ${status}.` })
    const headers = passed(answer.headers, name => name === 'set-cookie' || name.startsWith('x-legan-') || (guest && OF_THE_OWNER.test(name)) || (cleaned && name === 'content-length'))
    if (key) for (const [name, value] of Object.entries(headers)) headers[name] = String(value).replaceAll(key, MARK)
    res.writeHead(status, headers)
    res.flushHeaders()
    try {
      const sending = pipeline(cleaned ? [answer, without(key), res] : [answer, res])
      if (status < 300) count?.begin(answer, prompt.body)
      if (heard) answer.on('data', heard)
      prompt.body = null
      await sending
      return { status, outcome: 'done' }
    } catch {
      return { status, outcome: ended ?? 'left' }
    }
  } finally {
    res.off('close', leave)
    far?.destroy()
  }
}
