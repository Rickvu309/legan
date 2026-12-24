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

const POLL_TIMEOUT = 40000
const BEAT_SLACK = 2000
const SPACE = 0x20
const QUIET_CUTS = 3
const TIMEOUT = 30000
const UPLOAD_TIMEOUT = 300000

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

export function createApi({ server, token, log = () => {} }) {
  const origin = checkServer(server)
  let quietMs = 0
  let unheard = 0

  async function call(method, path, { json, form, timeout = TIMEOUT, signal } = {}) {
    const headers = { accept: 'application/json' }
    if (token) headers.authorization = `Bearer ${token}`
    if (json) headers['content-type'] = 'application/json'
    const signals = [AbortSignal.timeout(timeout), signal].filter(Boolean)
    let res
    try {
      res = await fetch(origin + path, { method, headers, body: json ? JSON.stringify(json) : form, signal: AbortSignal.any(signals), redirect: 'manual' })
    } catch (error) {
      if (signal?.aborted) throw signal.reason
      throw new Unreachable(`Couldn't reach ${origin}: ${error.cause?.code || error.message}`)
    }
    if (res.status >= 300 && res.status < 400) throw new Unreachable(`${origin} answered ${res.status}, a redirect, and the runner never follows one.`, res.status)
    if (res.status === 401) throw new Revoked('The server no longer accepts this computer’s device token.')
    if (res.status >= 500) throw new Unreachable(`${origin} answered ${res.status}.`, res.status)
    return res
  }

  async function body(res) {
    const data = await res.json().catch(() => ({}))
    if (res.ok) return data
    const { code, message } = data?.error ?? {}
    if (res.status === 409 && code === 'lease_lost') throw new LeaseLost(message || 'The server gave this run up.')
    throw new Refused(res.status, code, message)
  }

  const send = async (method, path, options) => body(await call(method, path, options))

  const word = value => typeof value === 'string' && value !== ''

  async function grant(step, json, sound) {
    const answer = await send('POST', `/api/runner/grants/${step}`, { json })
    if (!sound(answer)) throw new Unreachable(`Something other than Legan answered at ${origin}.`)
    return answer
  }

  async function poll(report, signal) {
    const quiet = new AbortController()
    const patient = unheard >= QUIET_CUTS
    let heard = false
    let timer
    const listen = () => {
      clearTimeout(timer)
      if (quietMs && (heard || !patient)) timer = setTimeout(() => quiet.abort(), quietMs)
    }
    const signals = [quiet.signal, AbortSignal.timeout(POLL_TIMEOUT), signal].filter(Boolean)
    listen()
    try {
      const res = await call('POST', '/api/runner/poll', { json: report, timeout: POLL_TIMEOUT, signal: AbortSignal.any(signals) })
      heard = true
      unheard = 0
      if (!res.ok) return await body(res)
      const beatMs = Number(res.headers.get('x-legan-poll-beat'))
      if (!(beatMs > 0)) quietMs = 0
      listen()
      const chunks = []
      for await (const chunk of res.body) {
        chunks.push(chunk)
        if (beatMs > 0 && chunk.every(byte => byte === SPACE)) {
          const known = quietMs
          quietMs = 2 * beatMs + BEAT_SLACK
          if (!known) log(`${origin} sends a sign of life every ${beatMs / 1000} s while a poll waits. A poll that stays silent for ${quietMs / 1000} s is given up.`)
        }
        listen()
      }
      return JSON.parse(Buffer.concat(chunks).toString('utf8'))
    } catch (error) {
      if (signal?.aborted) throw signal.reason
      if (!heard) unheard = quiet.signal.aborted ? unheard + 1 : 0
      if (quiet.signal.aborted) throw new Unreachable(`${origin} went quiet.`)
      if (error instanceof Revoked || error instanceof Refused || error instanceof Unreachable) throw error
      throw new Unreachable(`The answer from ${origin} was cut off: ${error.cause?.code || error.message}`)
    } finally {
      clearTimeout(timer)
    }
  }

  return {
    origin,
    pair: ({ code, name, os, previousToken }) => send('POST', '/api/runner/pair', { json: { code, name, os, ...(previousToken && { previousToken }) } }),
    me: ({ timeout } = {}) => send('GET', '/api/runner/me', { timeout }),
    async forget() {
      const res = await call('DELETE', '/api/runner/me')
      if (!res.ok) await body(res)
    },
    poll,
    accounts: () => send('GET', '/api/runner/accounts'),
    async disconnectAccount(agent) {
      const res = await call('DELETE', `/api/runner/accounts/${encodeURIComponent(agent)}`)
      if (!res.ok) await body(res)
    },
    grants: {
      open: json => grant('open', json, answer => word(answer.proof) && word(answer.computer)),
      check: json => grant('redeem', json, answer => answer.ok === true),
      redeem: json => grant('redeem', json, answer => word(answer.proof) && word(answer.agent)),
      beat: json => grant('beat', json, answer => answer.ok === true),
      finish: json => send('POST', '/api/runner/grants/finish', { json }),
    },
    events: (runId, leaseToken, events, { timeout } = {}) => send('POST', `/api/runner/runs/${encodeURIComponent(runId)}/events`, { json: { leaseToken, events }, timeout }),
    async input(runId, fileId, signal) {
      const res = await call('GET', `/api/runner/runs/${encodeURIComponent(runId)}/inputs/${encodeURIComponent(fileId)}`, { timeout: UPLOAD_TIMEOUT, signal })
      if (!res.ok) await body(res)
      return res.body ?? Readable.from([])
    },
    async artifact(runId, leaseToken, path, file, sha256, signal, draft = false) {
      const form = new FormData()
      form.set('leaseToken', leaseToken)
      form.set('path', path)
      if (sha256) form.set('sha256', sha256)
      if (draft) form.set('draft', '1')
      form.set('file', await openAsBlob(file), path.split('/').at(-1))
      return send('POST', `/api/runner/runs/${encodeURIComponent(runId)}/artifacts`, { form, timeout: UPLOAD_TIMEOUT, signal })
    },
  }
}
