import { randomBytes } from 'node:crypto'
import { openAsBlob } from 'node:fs'
import { Readable } from 'node:stream'

export class Revoked extends Error {}
export class LeaseLost extends Error {}
export class Unreachable extends Error {
  constructor(message, status = null) {
    super(message)
    this.status = status
  }
}
export class Refused extends Error {
  constructor(status, code, message) {
    super(message || `The server refused the request (${status}${code ? ` ${code}` : ''}).`)
    this.status = status
    this.code = code
  }
}

const OLD_REFUSALS = new Set([
  'invalid_request', 'invalid_json', 'origin_refused', 'not_found',
  'pairing_code_invalid', 'too_many_tries',
  'invalid_artifact', 'file_too_large', 'unknown_file',
  'events_too_large', 'event_too_large', 'events_out_of_order', 'events_gap', 'events_after_end',
  'proxy_off', 'grant_refused', 'account_expired', 'account_signed_out', 'account_changed', 'account_unasked', 'account_unnamed', 'account_disconnected',
  'machine_revoked', 'machine_offline', 'machine_paused', 'timed_out',
])

const POLL_TIMEOUT = 40000
const BEAT_SLACK = 2000
const SPACE = 0x20
const QUIET_CUTS = 3
const TIMEOUT = 30000
const KEPT_MS = 60000
const FRESH_MS = 4000
const UPLOAD_TIMEOUT = 300000

const signed = res => res.headers.get('x-legan-answer') !== null
const word = value => typeof value === 'string' && value !== ''
const fine = answer => answer?.ok === true
const nothing = (_, res) => signed(res) || res.status === 204
const noted = (answer, res) => answer?.constructor === Object && (signed(res) || answer.stop === true || !Object.keys(answer).length)
const work = answer => Array.isArray(answer?.commands)

export function checkServer(url) {
  let parsed
  try {
    parsed = new URL(url)
  } catch {
    throw new Error(`${url} is not a server address. Use the address Legan shows, like https://legan.app.`)
  }
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(parsed.hostname)
  if (parsed.protocol !== 'https:' && !(local && parsed.protocol === 'http:')) {
    throw new Error('The runner only talks to a server over https, so the device token never crosses the network in the clear.')
  }
  return parsed.origin
}

async function inPieces(form, put, { size, chunks }) {
  const mark = randomBytes(24).toString('hex')
  put(new Blob([mark]))
  const whole = new Response(form)
  const type = whole.headers.get('content-type')
  const bytes = Buffer.from(await whole.arrayBuffer())
  const at = bytes.lastIndexOf(mark)
  const [head, tail] = [bytes.subarray(0, at), bytes.subarray(at + mark.length)]
  async function* all() {
    yield head
    let sent = 0
    for await (const chunk of chunks()) {
      sent += chunk.length
      yield chunk
    }
    if (sent !== size) throw new Error('The file became shorter while it was sent.')
    yield tail
  }
  return { type, size: head.length + size + tail.length, chunks: all }
}

export function createApi({ server, token, log = () => {}, clock = Date.now }) {
  const origin = checkServer(server)
  let quietMs = 0
  let unheard = 0
  let pollLine = null
  const busyLines = new Set()

  const newLine = () => {
    const usual = globalThis.Headers && globalThis[Symbol.for('undici.globalDispatcher.1')]
    return usual ? new usual.constructor({ connections: 1 }) : null
  }

  function takeLine() {
    const line = pollLine
    pollLine = null
    return line
  }

  async function call(method, path, { json, form, stream, timeout = TIMEOUT, signal, line } = {}) {
    const headers = { accept: 'application/json' }
    if (token) headers.authorization = `Bearer ${token}`
    if (json) headers['content-type'] = 'application/json'
    if (stream) Object.assign(headers, { 'content-type': stream.type, 'content-length': String(stream.size) })
    const signals = [AbortSignal.timeout(timeout), signal].filter(Boolean)
    let res
    try {
      res = await fetch(origin + path, { method, headers, body: json ? JSON.stringify(json) : stream?.chunks() ?? form, ...(stream && { duplex: 'half' }), ...(line && { dispatcher: line }), signal: AbortSignal.any(signals), redirect: 'manual' })
    } catch (error) {
      if (signal?.aborted) throw signal.reason
      throw new Unreachable(`Couldn't reach ${origin}: ${error.cause?.code || error.message}`)
    }
    if (res.status >= 300 && res.status < 400) throw new Unreachable(`${origin} answered ${res.status}, a redirect, and the runner never follows one.`, res.status)
    if (res.status >= 500) {
      const error = new Unreachable(`${origin} answered ${res.status}.`, res.status)
      if (res.status === 503 && signed(res) && (await read(res, signal))?.error?.code === 'database_busy') error.code = 'database_busy'
      throw error
    }
    return res
  }

  const pools = new Map()
  function poolOf(quiet, isNew) {
    const usual = globalThis[Symbol.for('undici.globalDispatcher.1')]
    if (!usual) return null
    const known = pools.get(quiet)
    const quietFor = clock() - known?.usedAt
    const isLive = !isNew && quietFor >= 0 && quietFor < quiet
    if (known && !isLive) known.pool.close().catch(() => {})
    const pool = isLive ? known.pool : new usual.constructor({ keepAliveTimeout: quiet })
    pools.set(quiet, { pool, usedAt: clock() })
    return pool
  }

  async function tools({ path, key }, body, { signal, version, call, files = false, keeps = false, isNew = false } = {}) {
    const headers = { accept: 'application/json', 'content-type': 'application/json', authorization: `Bearer ${key}`, ...(version && { 'mcp-protocol-version': version }), ...(call && { 'legan-call-id': call }), ...(files && { 'legan-files': 'sent' }) }
    const dispatcher = poolOf(keeps ? KEPT_MS : FRESH_MS, isNew)
    const res = await fetch(origin + path, { method: 'POST', headers, body, signal, redirect: 'manual', ...(dispatcher && { dispatcher }) })
    if (res.status >= 300 && res.status < 400) throw new Unreachable(`${origin} answered ${res.status}, a redirect, and the runner never follows one.`, res.status)
    return res
  }

  const stranger = ({ status }) => new Unreachable(`Something other than Legan answered at ${origin} (${status}).`, status)

  const cutOff = error => new Unreachable(`The answer from ${origin} was cut off: ${error.cause?.code || error.message}`)

  async function read(res, signal) {
    try {
      return JSON.parse(await res.text())
    } catch {
      signal?.throwIfAborted()
    }
  }

  async function refusal(res, signal) {
    const { code, message } = (await read(res, signal))?.error ?? {}
    if (!word(code) || !word(message)) return stranger(res)
    if (res.status === 401 && code === 'device_unauthorized') return new Revoked('The server no longer accepts this computer’s device token.')
    if (res.status === 409 && code === 'lease_lost') return new LeaseLost(message)
    if (signed(res) || (res.status !== 401 && OLD_REFUSALS.has(code))) return new Refused(res.status, code, message)
    return stranger(res)
  }

  async function send(method, path, sound, options = {}) {
    const res = await call(method, path, options)
    if (!res.ok) throw await refusal(res, options.signal)
    const answer = await read(res, options.signal)
    if (!sound(answer, res)) throw stranger(res)
    return answer
  }

  const grant = (step, json, sound) => send('POST', `/api/runner/grants/${step}`, sound, { json })
  const codeGrant = (step, json, sound, signal) => send('POST', `/api/runner/code/${step}`, sound, { json, signal })

  async function* download(res, signal) {
    try {
      yield* res.body ?? []
    } catch (error) {
      signal?.throwIfAborted()
      throw cutOff(error)
    }
  }

  async function poll(report, signal) {
    const quiet = new AbortController()
    const patient = unheard >= QUIET_CUTS
    let begun = false
    let timer
    const listen = () => {
      clearTimeout(timer)
      if (quietMs && (begun || !patient)) timer = setTimeout(() => quiet.abort(), quietMs)
    }
    const signals = [quiet.signal, AbortSignal.timeout(POLL_TIMEOUT), signal].filter(Boolean)
    listen()
    if (!pollLine || busyLines.has(pollLine)) pollLine = newLine()
    const line = pollLine
    busyLines.add(line)
    try {
      const res = await call('POST', '/api/runner/poll', { json: report, line, timeout: POLL_TIMEOUT, signal: AbortSignal.any(signals) })
      begun = true
      unheard = 0
      if (!res.ok) throw await refusal(res, signal)
      const beatMs = Number(res.headers.get('x-legan-poll-beat'))
      if (!(beatMs > 0)) quietMs = 0
      listen()
      const chunks = []
      for await (const chunk of res.body ?? []) {
        chunks.push(chunk)
        if (beatMs > 0 && chunk.every(byte => byte === SPACE)) {
          const known = quietMs
          quietMs = 2 * beatMs + BEAT_SLACK
          if (!known) log(`${origin} sends a sign of life every ${beatMs / 1000} s while a poll waits. A poll that stays silent for ${quietMs / 1000} s is given up.`)
        }
        listen()
      }
      const answer = await read(new Response(Buffer.concat(chunks)))
      if (!work(answer)) throw stranger(res)
      return answer
    } catch (error) {
      if (pollLine === line) pollLine = null
      if (signal?.aborted) throw signal.reason
      if (!begun) unheard = quiet.signal.aborted ? unheard + 1 : 0
      if (quiet.signal.aborted) throw new Unreachable(`${origin} went quiet.`)
      if (error instanceof Revoked || error instanceof Refused || error instanceof Unreachable) throw error
      throw cutOff(error)
    } finally {
      clearTimeout(timer)
      busyLines.delete(line)
    }
  }

  return {
    origin,
    pair: ({ code, name, os, previousToken }) => send('POST', '/api/runner/pair', answer => word(answer?.token) && word(answer.machineId), { json: { code, name, os, ...(previousToken && { previousToken }) } }),
    me: ({ timeout } = {}) => send('GET', '/api/runner/me', answer => word(answer?.machineId), { timeout }),
    forget: options => send('DELETE', '/api/runner/me', nothing, options),
    poll,
    tools,
    takeLine,
    checked: json => send('POST', '/api/runner/checks', nothing, { json }),
    accounts: () => send('GET', '/api/runner/accounts', answer => Array.isArray(answer?.accounts)),
    disconnectAccount: agent => send('DELETE', `/api/runner/accounts/${encodeURIComponent(agent)}`, nothing),
    unfinished: (id, json, signal) => send('POST', `/api/runner/runs/${encodeURIComponent(id)}/unfinished`, answer => answer?.keep === true, { json, signal }),
    grants: {
      open: json => grant('open', json, answer => word(answer?.proof) && word(answer.computer)),
      check: json => grant('redeem', json, fine),
      redeem: json => grant('redeem', json, answer => word(answer?.proof) && word(answer.agent)),
      beat: json => grant('beat', json, fine),
      handover: json => grant('handover', json, fine),
      finish: json => grant('finish', json, nothing),
    },
    code: {
      open: (json, signal) => codeGrant('open', json, answer => word(answer?.proof) && word(answer.address) && word(answer.computer), signal),
      redeem: json => codeGrant('redeem', json, answer => word(answer?.proof) && word(answer.repository) && word(answer.commit)),
    },
    connections: {
      start: json => send('POST', '/api/runner/connections/start', answer => word(answer?.way), { json }),
      redeem: json => send('POST', '/api/runner/connections/redeem', answer => word(answer?.word), { json }),
      answer: json => send('POST', '/api/runner/connections/answer', nothing, { json }),
    },
    hub: {
      wanted: () => send('GET', '/api/runner/hub', answer => word(answer?.rev)),
      offer: json => send('POST', '/api/runner/hub/offer', answer => word(answer?.state), { json }),
      answer: json => send('POST', '/api/runner/hub/answer', answer => word(answer?.state), { json }),
      moved: json => send('POST', '/api/runner/hub/moved', answer => word(answer?.state), { json }),
      usage: json => send('POST', '/api/runner/hub/usage', fine, { json }),
      used: json => send('POST', '/api/runner/hub/used', fine, { json }),
      requests: {
        start: json => send('POST', '/api/runner/hub/requests/start', answer => word(answer?.action), { json }),
        answer: json => send('POST', '/api/runner/hub/requests/answer', nothing, { json }),
        signIn: json => send('POST', '/api/runner/hub/tailscale', nothing, { json }),
      },
    },
    events: (runId, leaseToken, events, { timeout, line } = {}) => send('POST', `/api/runner/runs/${encodeURIComponent(runId)}/events`, noted, { json: { leaseToken, events }, timeout, line }),
    factoryAccess: (runId, leaseToken, signal) => send('POST', `/api/runner/runs/${encodeURIComponent(runId)}/factory-access`, answer => answer?.allowed === true, { json: { leaseToken }, signal }),
    codeFor: (runId, leaseToken, signal) => send('POST', `/api/runner/runs/${encodeURIComponent(runId)}/code`, answer => word(answer?.grant), { json: { leaseToken }, signal }),
    names: (runId, leaseToken, signal) => send('POST', `/api/runner/runs/${encodeURIComponent(runId)}/names`, answer => Array.isArray(answer?.files), { json: { leaseToken }, signal }),
    async input(runId, fileId, signal) {
      const res = await call('GET', `/api/runner/runs/${encodeURIComponent(runId)}/inputs/${encodeURIComponent(fileId)}`, { timeout: UPLOAD_TIMEOUT, signal })
      if (!res.ok) throw await refusal(res, signal)
      if (res.headers.get('content-type') !== 'application/octet-stream') {
        await res.body?.cancel()
        throw stranger(res)
      }
      return Readable.from(download(res, signal))
    },
    async artifact(runId, leaseToken, path, file, sha256, signal, draft = false) {
      const form = new FormData()
      form.set('leaseToken', leaseToken)
      form.set('path', path)
      if (sha256) form.set('sha256', sha256)
      if (draft) form.set('draft', '1')
      const put = blob => form.set('file', blob, path.split('/').at(-1))
      if (!file.chunks) put(file instanceof Blob ? file : await openAsBlob(file))
      return send('POST', `/api/runner/runs/${encodeURIComponent(runId)}/artifacts`, answer => word(answer?.fileId), { ...(file.chunks ? { stream: await inPieces(form, put, file) } : { form }), timeout: UPLOAD_TIMEOUT, signal })
    },
  }
}
