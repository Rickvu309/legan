// The runner's side of the runner protocol (LEGAN-BETA-ARCHITECTURE.md, "The runner protocol").
// Every call settles with a typed outcome instead of an HTTP status, so the loop decides on names:
//   Revoked     401: the device token no longer works. The runner stops.
//   LeaseLost   409 lease_lost: the server gave this run up. The runner ends the agent and sends nothing more for it.
//   Unreachable no answer, a dropped connection or a 5xx. Safe to try again with the same body.
//   Refused     any other 4xx, with the server's error code and message.
export class Revoked extends Error {}
export class LeaseLost extends Error {}
export class Unreachable extends Error {}
export class Refused extends Error {
  constructor(status, code, message) {
    super(message || `The server refused the request (${status}${code ? ` ${code}` : ''}).`)
    this.status = status
    this.code = code
  }
}

// The poll is held up to 25 seconds by the server, so it gets longer than that before it counts as dropped.
const POLL_TIMEOUT = 40000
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

export function createApi({ server, token }) {
  const origin = checkServer(server)

  async function call(method, path, { json, form, timeout = TIMEOUT, signal } = {}) {
    const headers = { accept: 'application/json' }
    if (token) headers.authorization = `Bearer ${token}`
    if (json) headers['content-type'] = 'application/json'
    const signals = [AbortSignal.timeout(timeout), signal].filter(Boolean)
    let res
    try {
      res = await fetch(origin + path, { method, headers, body: json ? JSON.stringify(json) : form, signal: AbortSignal.any(signals) })
    } catch (error) {
      if (signal?.aborted) throw signal.reason
      throw new Unreachable(`Couldn't reach ${origin}: ${error.cause?.code || error.message}`)
    }
    if (res.status === 401) throw new Revoked('The server no longer accepts this computer’s device token.')
    if (res.status >= 500) throw new Unreachable(`${origin} answered ${res.status}.`)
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

  return {
    origin,
    pair: ({ code, name, os }) => send('POST', '/api/runner/pair', { json: { code, name, os } }),
    me: () => send('GET', '/api/runner/me'),
    poll: ({ agents, running }, signal) => send('POST', '/api/runner/poll', { json: { agents, running }, timeout: POLL_TIMEOUT, signal }),
    events: (runId, leaseToken, events) => send('POST', `/api/runner/runs/${encodeURIComponent(runId)}/events`, { json: { leaseToken, events } }),
    async input(runId, fileId) {
      const res = await call('GET', `/api/runner/runs/${encodeURIComponent(runId)}/inputs/${encodeURIComponent(fileId)}`, { timeout: UPLOAD_TIMEOUT })
      if (!res.ok) await body(res)
      return Buffer.from(await res.arrayBuffer())
    },
    artifact(runId, leaseToken, path, bytes) {
      const form = new FormData()
      form.set('leaseToken', leaseToken)
      form.set('path', path)
      form.set('file', new Blob([bytes]), path.split('/').at(-1))
      return send('POST', `/api/runner/runs/${encodeURIComponent(runId)}/artifacts`, { form, timeout: UPLOAD_TIMEOUT })
    },
  }
}
