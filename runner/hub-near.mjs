import { randomBytes, timingSafeEqual } from 'node:crypto'
import { connect } from 'node:net'
import { setTimeout as sleep } from 'node:timers/promises'
import { MODEL } from './agents.mjs'
import { createHubCheck } from './hub-callers.mjs'
import { byCode, hubNamed, starting } from './hub-guest.mjs'
import { hubUse } from './hub-join.mjs'
import { NOT_A_PATH, OWN, askLife, askModel, formOf, forward, isOlder, isWaiting, newServer, pathFor, readPrompt, refuse, routeOf, searchOf } from './hub-wire.mjs'
import { LIMITS } from './hub.mjs'
import { plain } from './proxy-wire.mjs'
import { splitAddress, withPort } from './tailscale.mjs'

const AGAIN_MS = 250
const TELL_MS = 5000
const WORK = new Set(['/v1/messages', '/v1/responses', '/v1/responses/compact'])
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

async function within(ms, stopped, act) {
  const over = AbortSignal.any([AbortSignal.timeout(ms), stopped])
  const late = new Promise(ok => over.aborted ? ok(null) : over.addEventListener('abort', () => ok(null), { once: true }))
  return Promise.race([act(over).catch(() => null), late])
}

function createWatch({ askMs, lostMs, alive, lost }) {
  const open = new Set()
  let hub = null
  let heardAt = 0
  let stopping = null

  async function watch(stopped) {
    let due = heardAt + askMs
    while (!stopped.aborted) {
      const now = performance.now()
      if (now < due) {
        await sleep(due - now, null, { signal: stopped, ref: false }).catch(() => {})
        continue
      }
      if (now < heardAt + askMs) {
        due = heardAt + askMs
        continue
      }
      if (now - due > askMs) heardAt = now
      const sign = await alive(hub, stopped)
      if (stopped.aborted) return
      if (sign) heardAt = performance.now()
      else if (now - heardAt >= lostMs) return lost([...open])
      due = now + askMs
    }
  }

  function stop() {
    stopping?.abort()
    stopping = null
  }

  return {
    stop,
    heard: () => { heardAt = performance.now() },
    async during(res, at, act) {
      hub = at
      open.add(res)
      if (!stopping) {
        heardAt = performance.now()
        stopping = new AbortController()
        void watch(stopping.signal)
      }
      try {
        return await act()
      } finally {
        open.delete(res)
        if (!open.size) stop()
      }
    },
  }
}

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

function untilOf(headers) {
  const at = new Date(headers['x-legan-until'])
  return Number.isNaN(at.getTime()) ? null : at
}

const limitOf = (headers, hub) => {
  const until = untilOf(headers)
  return {
    reason: 'plan_limit',
    message: `You have used the tokens that the owner of ${hub} allows you${until ? `, until ${clock(until)}` : ''}. If you need more, ask them.`,
    until: until?.toISOString() ?? null,
    account: null,
  }
}

function restOf(headers, secrets) {
  const until = untilOf(headers)
  return {
    reason: 'plan_limit',
    message: `Every account on the hub that you may use rests${until ? ` until ${clock(until)}` : ''}.`,
    until: until?.toISOString() ?? null,
    account: labelIn(headers['x-legan-account'], secrets),
  }
}

export async function openNear({ home, join, kind, chosen = null, session = false, network, limits, onLimit = async () => {}, log = () => {} }) {
  const { askMs, body: maxBody, connectMs, idleMs, lingerMs, lostMs, modelMs, signMs, silentMs, tellMs } = { tellMs: TELL_MS, ...LIMITS, ...limits }
  const isHub = createHubCheck(network, { silentMs })
  const use = hubUse(home)
  const of = use.read()
  const hubName = of?.name ?? 'your other computer'
  const hub = hubNamed({ name: byCode(of) ? of.name : hubName }, byCode(of))
  const left = { reason: 'hub_left', message: `This computer no longer uses ${hub}.` }
  const key = `lgj_${randomBytes(32).toString('base64url')}`
  const keyBytes = Buffer.from(key)
  const { promise: ended, resolve: tell } = Promise.withResolvers()
  const facts = {
    off: { reason: 'hub_off', message: `${starting(hub)} doesn’t answer.` },
    refused: byCode(of) ? left : { reason: 'hub_refused', message: `The hub on ${hubName} turned this computer away.` },
    left,
    noAccount: { reason: 'hub_no_account', message: chosen ? `The account on ${hub} that this work was sent to is gone or off, or doesn’t answer this model.` : `No account on ${hub} answers this kind of request or this model.` },
    outdated: { reason: 'hub_outdated', message: `${starting(hub)} runs an older Legan that can’t take work for a chosen account yet. It updates itself when no answer is open there.` },
    accountRefused: { reason: 'hub_account_refused', message: `The provider refused the account that ${hub} used.` },
  }
  let over = null
  let noted = null
  let closing = null
  let passing = null

  const answerOf = (status, { message }) => ({ status, outcome: 'refused', message, headers: { 'x-should-retry': 'false' } })

  async function pass() {
    const { promise: late, resolve } = Promise.withResolvers()
    const timer = setTimeout(resolve, tellMs)
    await Promise.race([late, (async () => onLimit())().catch(error => log(`hub: what the hub said was not passed on: ${plain(error.code ?? error.name)}`))])
    clearTimeout(timer)
  }

  function end(fact, { first } = {}) {
    if (!over) {
      over = fact
      passing = first?.()
    }
    if (passing) void passing.then(() => tell(over))
    else tell(over)
    return answerOf(402, over)
  }

  const pause = (fact, then) => (session && !over ? answerOf(503, fact) : end(fact, then))

  function ofHub(answer, works) {
    if (!answer) return pause(facts.off)
    const { statusCode: status, headers } = answer
    if (status === 401) return end(facts.refused)
    if (isWaiting(answer)) return pause(facts.off)
    if (chosen !== null && isOlder(answer)) return end(facts.outdated)
    if (status === 503 && headers[OWN] === 'not_heard') return pause(facts.off, { first: pass })
    if (status === 429 && headers[OWN] === 'all_rest') return pause(restOf(headers, home.secrets()))
    if (status === 429 && headers[OWN] === 'person_limit') return pause(limitOf(headers, hub), { first: pass })
    if (status !== 403) {
      if (works) noted = null
      return null
    }
    const fact = headers[OWN] === 'account_refused' ? facts.accountRefused : facts.noAccount
    if (works) noted = fact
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

  async function asks(stopped, form = 'anthropic') {
    const until = performance.now() + lostMs
    for (;;) {
      const said = { waits: false }
      const told = await askOnce(stopped, form, said)
      if (told !== null || !said.waits || stopped.aborted || !going() || performance.now() >= until) return told
    }
  }

  const askOnce = (stopped, form, said) => within(modelMs, stopped, async over => {
    while (!over.aborted && going() && joined()) {
      const now = use.read()
      const at = splitAddress(now.address)
      if (!at || !await isHub(at.host, now.device, () => going() && !over.aborted) || over.aborted) return null
      try {
        const told = await askModel({ ...at, key: now.key, account: chosen, signal: over })
        if (told?.old) return { model: null, older: facts.outdated }
        const name = told?.[form === 'anthropic' ? 'model' : form]
        const model = told && name === undefined ? undefined : typeof name === 'string' && MODEL.test(name) ? name : null
        return { model, older: null }
      } catch (error) {
        if (!over.aborted) said.waits = error.waits === true
        await sleep(AGAIN_MS, null, { signal: over })
      }
    }
    return null
  })

  const watch = createWatch({
    askMs,
    lostMs,
    alive: ({ at, device, key }, stopped) => within(signMs, stopped, async over => await isHub(at.host, device, () => going() && !over.aborted) && !over.aborted && await askLife({ ...at, key, signal: over })),
    lost(open) {
      end(facts.off)
      for (const res of open) res.destroy()
    },
  })

  const holdsKey = ({ headers }) => [headers['x-api-key'], BEARER.exec(headers.authorization ?? '')?.[1]]
    .map(given => Buffer.from(given ?? ''))
    .some(given => given.length === keyBytes.length && timingSafeEqual(given, keyBytes))

  async function serve(req, res) {
    const known = routeOf(req)
    const route = known?.form === 'chat' ? null : known
    const no = ({ status, message, headers = {} }) => {
      for (const [name, value] of Object.entries(headers)) res.setHeader(name, value)
      return refuse(res, route?.form ?? formOf(req.headers), status, message, lingerMs)
    }
    if (!holdsKey(req) || req.headers.host !== new URL(address).host) return no({ status: 401 })
    if (!route) return no({ status: 404, message: NOT_A_PATH })
    if (over) return no(end(over))
    const prompt = await readPrompt(req, res, maxBody, idleMs)
    if (prompt.status === 499) return
    if (prompt.status) return no(prompt)
    const now = use.read()
    const at = splitAddress(now?.address)
    if (over || now?.join !== join || !at) return no(end(facts.left))
    const again = () => mayUse(res, at.host, now.device)
    if (!await again()) return (over || session) && no(pause(facts.off))
    const account = { form: route.form, label: hubName, address: `http://${withPort(at.host, at.port)}${chosen === null ? '' : pathFor(chosen)}`, key: now.key, headers: kind ? { 'x-legan-work': kind } : {} }
    const send = () => forward({ req, res, prompt, route, search: searchOf(req.url), account, connectMs, judge: answer => ofHub(answer, WORK.has(route.path)), again, heard: watch.heard, patienceMs: lostMs })
    const { outcome } = await (session ? send() : watch.during(res, { at, device: now.device, key: now.key }, send))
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
    asks,
    async answers() {
      const now = use.read()
      const at = splitAddress(now?.address)
      return !!at && await reached(at, now.device)
    },
    close() {
      closing ??= new Promise(ok => {
        watch.stop()
        server.close(async () => {
          await passing
          tell(noted)
          ok()
        })
        server.closeAllConnections()
      })
      return closing
    },
  }
}
