import { openAsBlob } from 'node:fs'
import { Readable } from 'node:stream'
import { createWhere } from './where.mjs'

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
const OWN_TIMEOUT = 10000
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

export function createApi({ server, token, log = () => {}, hourMs, now }) {
  const origin = checkServer(server)
  const where = createWhere({ origin, log, hourMs, now })
  let quietMs = 0
  let unheard = 0

  async function call(base, method, path, { json, form, timeout = TIMEOUT, ownTimeout = timeout, signal } = {}) {
    const headers = { accept: 'application/json' }
    if (token) headers.authorization = `Bearer ${token}`
    if (json) headers['content-type'] = 'application/json'
    const signals = [AbortSignal.timeout(base === origin ? timeout : Math.min(timeout, ownTimeout)), signal].filter(Boolean)
    let res
    try {
      res = await fetch(base + path, { method, headers, body: json ? JSON.stringify(json) : form, signal: AbortSignal.any(signals), redirect: 'manual' })
    } catch (error) {
      if (signal?.aborted) throw signal.reason
      throw new Unreachable(`Couldn't reach ${base}: ${error.cause?.code || error.message}`)
    }
    if (res.status >= 300 && res.status < 400) throw new Unreachable(`${base} answered ${res.status}, a redirect, and the runner never follows one.`, res.status)
    if (res.status >= 500) throw new Unreachable(`${base} answered ${res.status}.`, res.status)
    if (base !== origin && !signed(res)) {
      await res.body?.cancel().catch(() => {})
      throw stranger(base, res)
    }
    return res
  }

  const stranger = (base, { status }) => new Unreachable(`Something other than Legan answered at ${base} (${status}).`, status)

  const cutOff = (base, error) => new Unreachable(`The answer from ${base} was cut off: ${error.cause?.code || error.message}`)

  async function read(res, signal) {
    try {
      return JSON.parse(await res.text())
    } catch {
      signal?.throwIfAborted()
    }
  }

  async function refusal(base, res, signal) {
    const { code, message } = (await read(res, signal))?.error ?? {}
    if (!word(code) || !word(message)) return stranger(base, res)
    if (res.status === 401 && code === 'device_unauthorized') return new Revoked('The server no longer accepts this computer’s device token.')
    if (res.status === 409 && code === 'lease_lost') return new LeaseLost(message)
    if (signed(res) || (res.status !== 401 && OLD_REFUSALS.has(code))) return new Refused(res.status, code, message)
    return stranger(base, res)
  }

  const isNothing = error => error instanceof Refused && error.status === 404 && error.code === 'not_found'
  const isTooLarge = error => error instanceof Refused && error.status === 413 && error.code === 'too_large'
  const isSame = (one, other) => (isNothing(one) && isNothing(other)) || (isTooLarge(one) && isTooLarge(other))

  async function ask(name, request, signal, { streams = false } = {}) {
    const base = where.at()
    if (base === origin) return request(origin)
    let refused
    try {
      const answer = await request(base)
      if (!streams) where.answered(base, name)
      return answer
    } catch (error) {
      signal?.throwIfAborted()
      if (error instanceof Unreachable) where.missed(base, name)
      else where.answered(base, name)
      if (!isNothing(error) && !isTooLarge(error) && !(error instanceof Revoked)) throw error
      refused = error
    }
    const back = () => where.leave(base, isTooLarge(refused) ? 'takes no request of this size' : 'doesn’t serve this computer')
    try {
      const answer = await request(origin)
      back()
      return answer
    } catch (error) {
      signal?.throwIfAborted()
      if (error instanceof Unreachable || error.status === 429) throw new Unreachable(`${base} answered ${refused.status ?? 401}, and what that means couldn't be asked. ${error.message}`, error.status)
      if (!(error instanceof Revoked) && !isSame(error, refused)) back()
      throw error
    }
  }

  const send = (method, path, sound, options = {}) => ask(`${method} ${path}`, async base => {
    const res = await call(base, method, path, options)
    if (!res.ok) throw await refusal(base, res, options.signal)
    const answer = await read(res, options.signal)
    if (!sound(answer, res)) throw stranger(base, res)
    return answer
  }, options.signal)

  const grant = (step, json, sound) => send('POST', `/api/runner/grants/${step}`, sound, { json })

  async function* download(base, name, res, signal) {
    try {
      yield* res.body ?? []
      where.answered(base, name)
    } catch (error) {
      signal?.throwIfAborted()
      where.missed(base, name)
      throw cutOff(base, error)
    }
  }

  async function poll(report, signal) {
    if (where.due()) {
      try {
        const answer = await pollAt(origin, report, signal)
        where.held()
        where.told(answer.runnerAddress)
        return answer
      } catch (error) {
        signal?.throwIfAborted()
        if (error instanceof Revoked) throw error
        where.held()
      }
    }
    let from
    const answer = await ask('poll', base => pollAt(from = base, report, signal), signal)
    if (from === origin) where.told(answer.runnerAddress)
    return answer
  }

  async function pollAt(base, report, signal) {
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
    try {
      const res = await call(base, 'POST', '/api/runner/poll', { json: report, timeout: POLL_TIMEOUT, signal: AbortSignal.any(signals) })
      begun = true
      unheard = 0
      if (!res.ok) throw await refusal(base, res, signal)
      const beatMs = Number(res.headers.get('x-legan-poll-beat'))
      if (!(beatMs > 0)) quietMs = 0
      listen()
      const chunks = []
      for await (const chunk of res.body ?? []) {
        chunks.push(chunk)
        if (beatMs > 0 && chunk.every(byte => byte === SPACE)) {
          const known = quietMs
          quietMs = 2 * beatMs + BEAT_SLACK
          if (!known) log(`${base} sends a sign of life every ${beatMs / 1000} s while a poll waits. A poll that stays silent for ${quietMs / 1000} s is given up.`)
        }
        listen()
      }
      const answer = await read(new Response(Buffer.concat(chunks)))
      if (!work(answer)) throw stranger(base, res)
      return answer
    } catch (error) {
      if (signal?.aborted) throw signal.reason
      if (!begun) unheard = quiet.signal.aborted ? unheard + 1 : 0
      if (quiet.signal.aborted) throw new Unreachable(`${base} went quiet.`)
      if (error instanceof Revoked || error instanceof Refused || error instanceof Unreachable) throw error
      throw cutOff(base, error)
    } finally {
      clearTimeout(timer)
    }
  }

  return {
    origin,
    at: where.at,
    pair: ({ code, name, os, previousToken }) => send('POST', '/api/runner/pair', answer => word(answer?.token) && word(answer.machineId), { json: { code, name, os, ...(previousToken && { previousToken }) } }),
    me: ({ timeout } = {}) => send('GET', '/api/runner/me', answer => word(answer?.machineId), { timeout }),
    forget: options => send('DELETE', '/api/runner/me', nothing, options),
    poll,
    checked: json => send('POST', '/api/runner/checks', nothing, { json }),
    accounts: () => send('GET', '/api/runner/accounts', answer => Array.isArray(answer?.accounts)),
    disconnectAccount: agent => send('DELETE', `/api/runner/accounts/${encodeURIComponent(agent)}`, nothing),
    grants: {
      open: json => grant('open', json, answer => word(answer?.proof) && word(answer.computer)),
      check: json => grant('redeem', json, fine),
      redeem: json => grant('redeem', json, answer => word(answer?.proof) && word(answer.agent)),
      beat: json => send('POST', '/api/runner/grants/beat', fine, { json, ownTimeout: OWN_TIMEOUT }),
      finish: json => grant('finish', json, nothing),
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
      usage: json => send('POST', '/api/runner/hub/usage', fine, { json }),
      used: json => send('POST', '/api/runner/hub/used', fine, { json }),
    },
    events: (runId, leaseToken, events, { timeout } = {}) => send('POST', `/api/runner/runs/${encodeURIComponent(runId)}/events`, noted, { json: { leaseToken, events }, timeout, ownTimeout: OWN_TIMEOUT }),
    names: (runId, leaseToken, signal) => send('POST', `/api/runner/runs/${encodeURIComponent(runId)}/names`, answer => Array.isArray(answer?.files), { json: { leaseToken }, signal }),
    input(runId, fileId, signal) {
      const path = `/api/runner/runs/${encodeURIComponent(runId)}/inputs/${encodeURIComponent(fileId)}`
      const name = `GET ${path}`
      return ask(name, async base => {
        const res = await call(base, 'GET', path, { timeout: UPLOAD_TIMEOUT, signal })
        if (!res.ok) throw await refusal(base, res, signal)
        if (res.headers.get('content-type') !== 'application/octet-stream') {
          await res.body?.cancel()
          throw stranger(base, res)
        }
        return Readable.from(download(base, name, res, signal))
      }, signal, { streams: true })
    },
    async artifact(runId, leaseToken, path, file, sha256, signal, draft = false) {
      const form = new FormData()
      form.set('leaseToken', leaseToken)
      form.set('path', path)
      if (sha256) form.set('sha256', sha256)
      if (draft) form.set('draft', '1')
      form.set('file', await openAsBlob(file), path.split('/').at(-1))
      return send('POST', `/api/runner/runs/${encodeURIComponent(runId)}/artifacts`, answer => word(answer?.fileId), { form, timeout: UPLOAD_TIMEOUT, signal })
    },
  }
}
