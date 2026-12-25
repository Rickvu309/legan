import { randomBytes, timingSafeEqual } from 'node:crypto'
import { connect } from 'node:net'
import { setTimeout as sleep } from 'node:timers/promises'
import { MODEL } from './agents.mjs'
import { createHubCheck } from './hub-callers.mjs'
import { hubUse } from './hub-join.mjs'
import { OWN, askModel, formOf, forward, newServer, readPrompt, refuse, routeOf, searchOf } from './hub-wire.mjs'
import { LIMITS } from './hub.mjs'
import { plain } from './proxy-wire.mjs'
import { splitAddress, withPort } from './tailscale.mjs'

const AGAIN_MS = 250
const BEARER = /^Bearer +(\S+)$/i

const opens = ({ host, port }, connectMs) => new Promise(ok => {
  const socket = connect({ host, port })
  const over = open => {
    clearTimeout(waiting)
    socket.destroy()
    ok(open)
  }
  const waiting = setTimeout(over, connectMs, false)
  socket.once('connect', () => over(true)).on('error', () => over(false))
})

function clock(until) {
  const time = until.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })
  return until.toDateString() === new Date().toDateString() ? time : `${until.toLocaleDateString('en-GB', { day: 'numeric', month: 'long' })}, ${time}`
}

function labelIn(value, secrets) {
  try {
    return value ? plain(decodeURIComponent(value), 100, secrets) || null : null
  } catch {
    return null
  }
}

function restOf(headers, secrets) {
  const at = new Date(headers['x-legan-until'])
  const until = Number.isNaN(at.getTime()) ? null : at
  return {
    reason: 'plan_limit',
    message: `Every account on the hub that you may use rests${until ? ` until ${clock(until)}` : ''}.`,
    until: until?.toISOString() ?? null,
    account: labelIn(headers['x-legan-account'], secrets),
  }
}

export async function openNear({ home, join, kind, session = false, network, limits, log = () => {} }) {
  const { body: maxBody, connectMs, idleMs, lingerMs, modelMs, silentMs } = { ...LIMITS, ...limits }
  const isHub = createHubCheck(network, { silentMs })
  const use = hubUse(home)
  const hubName = use.read()?.name ?? 'your other computer'
  const key = `lgj_${randomBytes(32).toString('base64url')}`
  const keyBytes = Buffer.from(key)
  const { promise: ended, resolve: tell } = Promise.withResolvers()
  const facts = {
    off: { reason: 'hub_off', message: `The hub on ${hubName} doesn’t answer.` },
    refused: { reason: 'hub_refused', message: `The hub on ${hubName} turned this computer away.` },
    left: { reason: 'hub_left', message: `This computer no longer uses the hub on ${hubName}.` },
    noAccount: { reason: 'hub_no_account', message: `No account on the hub on ${hubName} answers this kind of request or this model.` },
    accountRefused: { reason: 'hub_account_refused', message: `The provider refused the account that the hub on ${hubName} used.` },
  }
  let over = null
  let noted = null
  let closing = null

  const answerOf = (status, { message }) => ({ status, outcome: 'refused', message, headers: { 'x-should-retry': 'false' } })

  function end(fact) {
    over ??= fact
    tell(over)
    return answerOf(402, over)
  }

  const pause = fact => (session && !over ? answerOf(503, fact) : end(fact))

  function ofHub(answer) {
    if (!answer) return pause(facts.off)
    const { statusCode: status, headers } = answer
    if (status === 401) return end(facts.refused)
    if (status === 429 && headers[OWN] === 'all_rest') return pause(restOf(headers, home.secrets()))
    if (status !== 403) {
      noted = null
      return null
    }
    const fact = headers[OWN] === 'account_refused' ? facts.accountRefused : facts.noAccount
    noted = fact
    return answerOf(402, fact)
  }

  const joined = () => use.read()?.join === join
  const going = () => !over && !closing
  const reached = async (at, device) => await isHub(at.host, device, going) && await opens(at, connectMs)

  async function mayUse(res, host, device) {
    const good = await isHub(host, device, () => going() && !res.destroyed && joined())
    if (!going() || res.destroyed) return false
    if (!joined()) end(facts.left)
    else if (!good) pause(facts.off)
    return good && !over
  }

  async function model(stopped) {
    const over = AbortSignal.any([AbortSignal.timeout(modelMs), stopped])
    const late = new Promise(ok => over.aborted ? ok(null) : over.addEventListener('abort', () => ok(null), { once: true }))
    async function ask() {
      while (!over.aborted && going() && joined()) {
        const now = use.read()
        const at = splitAddress(now.address)
        if (!at || !await isHub(at.host, now.device, () => going() && !over.aborted) || over.aborted) return null
        try {
          const name = (await askModel({ ...at, key: now.key, signal: over }))?.model
          return typeof name === 'string' && MODEL.test(name) ? name : null
        } catch {
          await sleep(AGAIN_MS, null, { signal: over })
        }
      }
      return null
    }
    return Promise.race([ask().catch(() => null), late])
  }

  const holdsKey = ({ headers }) => [headers['x-api-key'], BEARER.exec(headers.authorization ?? '')?.[1]]
    .map(given => Buffer.from(given ?? ''))
    .some(given => given.length === keyBytes.length && timingSafeEqual(given, keyBytes))

  async function serve(req, res) {
    const route = routeOf(req)
    const no = ({ status, message, headers = {} }) => {
      for (const [name, value] of Object.entries(headers)) res.setHeader(name, value)
      return refuse(res, route?.form ?? formOf(req.headers), status, message, lingerMs)
    }
    if (!holdsKey(req) || req.headers.host !== new URL(address).host) return no({ status: 401 })
    if (!route) return no({ status: 404, message: 'The hub doesn’t answer this address.' })
    if (over) return no(end(over))
    const prompt = await readPrompt(req, res, maxBody, idleMs)
    if (prompt.status === 499) return
    if (prompt.status) return no(prompt)
    const now = use.read()
    const at = splitAddress(now?.address)
    if (over || now?.join !== join || !at) return no(end(facts.left))
    const again = () => mayUse(res, at.host, now.device)
    if (!await again()) return (over || session) && no(pause(facts.off))
    const account = { form: route.form, label: hubName, address: `http://${withPort(at.host, at.port)}`, key: now.key, headers: kind ? { 'x-legan-work': kind } : {} }
    const { outcome } = await forward({ req, res, prompt, route, search: searchOf(req.url), account, connectMs, judge: ofHub, again })
    if (outcome === 'cut' && !session && !await reached(at, now.device)) end(facts.off)
  }

  const server = newServer(async (req, res) => {
    try {
      await serve(req, res)
    } catch (error) {
      log(`hub: a request of a job failed: ${plain(error.code ?? error.name)}`)
      if (res.headersSent) res.destroy()
      else await refuse(res, formOf(req.headers), 503, null, lingerMs)
    }
  })
  await new Promise((ok, no) => server.once('error', no).listen({ host: '127.0.0.1', port: 0 }, ok))
  server.on('error', error => log(`hub: ${plain(error.code ?? error.name)}`))
  const address = `http://127.0.0.1:${server.address().port}`

  return {
    address,
    key,
    ended,
    model,
    async answers() {
      const now = use.read()
      const at = splitAddress(now?.address)
      return !!at && await reached(at, now.device)
    },
    close() {
      closing ??= new Promise(ok => {
        server.close(() => ok())
        server.closeAllConnections()
        tell(noted)
      })
      return closing
    },
  }
}
