import { request } from 'node:http'
import { setTimeout as sleep } from 'node:timers/promises'
import { isDeepStrictEqual } from 'node:util'
import { createHubCheck, newKey } from './hub-callers.mjs'
import { JOIN, ME, readCode, TOLD_DAYS } from './hub-invite.mjs'
import { hubUse } from './hub-join.mjs'
import { createTelling } from './hub-used-send.mjs'
import { plain } from './proxy-wire.mjs'
import { splitAddress } from './tailscale.mjs'

const ANSWER_MS = 10_000
const MOST_BYTES = 4 * 1024 * 1024
const TRIES = 3
const AGAIN_MS = 1000
const LOOK_MS = 2000
const ASK_MS = 5 * 60_000
const SILENT_MS = 30_000
const REFUSED_MS = 60 * 60_000
const REFUSALS = 3
const FORMS = ['anthropic', 'responses', 'chat']
const KINDS = ['key', 'local']
const COUNTS = ['fresh', 'cached', 'written', 'output', 'requests', 'notCounted']

export const byCode = use => use?.by === 'code'
const SOMEBODY = 'another person'
export const hubNamed = ({ name }, guest) => guest ? `${name || SOMEBODY}’s hub` : `the hub on ${name}`
export const hubOf = use => hubNamed(use, true)
export const starting = text => /^(?:the hub on|another person’s hub)/.test(text) ? text[0].toUpperCase() + text.slice(1) : text

const matches = (shape, value) => typeof value === 'string' && shape.test(value)

function call(address, { method = 'GET', path, key, json, timeoutMs = ANSWER_MS }) {
  return new Promise((ok, no) => {
    const body = json && JSON.stringify(json)
    const req = request(`http://${address}${path}`, {
      method, agent: false, signal: AbortSignal.timeout(timeoutMs),
      headers: { ...(key && { authorization: `Bearer ${key}` }), ...(body && { 'content-type': 'application/json', 'content-length': Buffer.byteLength(body) }) },
    })
    req.on('error', no)
    req.once('response', res => {
      const pieces = []
      let size = 0
      res.on('error', no)
      res.on('data', piece => {
        size += piece.length
        if (size > MOST_BYTES) return req.destroy(new Error('The answer of the hub is too large.'))
        pieces.push(piece)
      })
      res.on('end', () => {
        let said = null
        try { said = JSON.parse(Buffer.concat(pieces)) } catch {}
        ok({ status: res.statusCode, said })
      })
    })
    req.end(body)
  })
}

async function hubAt(network, host) {
  if (!network.allowed(host)) throw new Error('This code doesn’t lead to a computer in Tailscale, so it isn’t from a hub. Ask for a new one.')
  if (network.held(host)) throw new Error('This code is for the hub on this computer. Use it on the other person’s computer.')
  let who
  try {
    who = await network.whois(host)
  } catch {
    throw new Error('Tailscale didn’t answer on this computer. Check that it is running and signed in, then try again.')
  }
  if (!who || who.routes.length || !who.addresses.includes(host)) throw new Error('Tailscale on this computer doesn’t know the hub’s computer. Ask its owner to share it with you in Tailscale, then try again with the same code.')
  return { id: who.id, user: who.user, ...(who.tagged && { tag: true }) }
}

export async function useCode(home, network, text, { againMs = AGAIN_MS } = {}) {
  const { secret, host, address } = readCode(text)
  const device = await hubAt(network, host)
  const { key, hash } = newKey()
  let answer = null
  for (let tries = 0; !answer && tries < TRIES; tries++) {
    if (tries) await sleep(againMs)
    answer = await call(address, { method: 'POST', path: JOIN, json: { secret, hash } }).catch(() => null)
    if (answer?.status === 503) answer = null
  }
  if (!answer) throw new Error('The hub doesn’t answer. Check that its computer is on, then try again with the same code. If the hub refuses it then, ask for a new one.')
  if (answer.status === 429) throw new Error('The hub takes no more tries from this computer right now. Wait a minute, then try again.')
  const { mark, name } = answer.said ?? {}
  if (answer.status !== 200 || !matches(/^guest_[\w-]{1,58}$/, mark)) throw new Error('The hub refused this code. A code works once, for 24 hours, until its sender cancels it. Ask for a new one.')
  const use = { join: mark, by: 'code', name: plain(typeof name === 'string' ? name : '', 60), address, device, key }
  hubUse(home).save(use)
  return use
}

const isThere = ({ address, device }, isHub) => {
  const at = splitAddress(address)
  return !!at && isHub(at.host, device)
}

export async function leaveHub(use, network) {
  try {
    if (!await isThere(use, createHubCheck(network))) return false
    const { address, key } = use
    return [200, 401].includes((await call(address, { method: 'DELETE', path: ME, key })).status)
  } catch {
    return false
  }
}

const isTime = value => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T[\d:.]+Z$/.test(value) && !Number.isNaN(Date.parse(value))
const isCount = value => Number.isSafeInteger(value) && value >= 0
const isTotal = total => typeof total?.model === 'string' && total.model.length <= 100 && (total.kind === null || matches(/^[a-z_]{1,40}$/, total.kind)) && COUNTS.every(name => isCount(total[name])) && total.requests > 0 && total.notCounted <= total.requests
const list = value => Array.isArray(value) ? value : []

function readTotals(all) {
  const totals = list(all).filter(isTotal).slice(0, 500).map(({ model, kind, ...counts }) => ({ model: plain(model, 100).toWellFormed().trim(), kind, ...Object.fromEntries(COUNTS.map(name => [name, counts[name]])) }))
  return [...new Map(totals.filter(({ model }) => model).map(total => [JSON.stringify([total.model, total.kind]), total])).values()]
}

function readFacts(said) {
  const days = list(said?.days).filter(one => matches(/^\d{4}-\d{2}-\d{2}$/, one?.day)).slice(0, TOLD_DAYS)
  return {
    forms: list(said?.forms).filter(one => FORMS.includes(one?.form) && KINDS.includes(one.kind)).slice(0, FORMS.length * KINDS.length).map(({ form, kind }) => ({ form, kind })),
    ledger: matches(/^[\w-]{8,64}$/, said?.ledger) ? said.ledger : null,
    limited: isTime(said?.limited?.until) ? { until: said.limited.until } : null,
    days: days.map(({ day, totals }) => ({ day, totals: readTotals(totals) })),
  }
}

export async function askHub(use, isHub) {
  try {
    if (!await isThere(use, isHub)) return { state: 'silent' }
    const { status, said } = await call(use.address, { path: ME, key: use.key })
    if (status === 200) return { state: 'answers', ...readFacts(said) }
    return { state: status === 401 ? 'refused' : 'silent' }
  } catch {
    return { state: 'silent' }
  }
}

export function createVisit({ home, network, api, log, signal, onChange = () => {}, lookMs = LOOK_MS, everyMs = ASK_MS, silentMs = SILENT_MS, refusedMs = REFUSED_MS }) {
  const file = hubUse(home)
  const isHub = createHubCheck(network)
  const tell = createTelling({ home, api, log })
  let mark
  let facts = null
  let refusals = 0
  let refusedAt = -Infinity
  let asked = -Infinity
  let looking = null
  let telling = Promise.resolve()
  let last = {}

  function uses() {
    if (mark === null) return { uses: null }
    if (!facts) return {}
    const { name, state, forms, limited } = facts
    return { uses: { mark, name, state, ...(forms && { forms }), ...(limited && { limited }) } }
  }

  function changed() {
    const now = uses()
    if (isDeepStrictEqual(now, last)) return
    last = now
    onChange()
  }

  const soonMs = Math.min(silentMs, everyMs)
  const isOut = () => refusals >= REFUSALS
  const waitMs = () => {
    if (isOut()) return refusedMs
    return facts?.state === 'silent' ? soonMs : everyMs
  }

  function stateAfter({ state }) {
    if (state === 'answers') {
      if (isOut()) log('hub: this computer uses a teammate’s hub again.')
      refusals = 0
      refusedAt = -Infinity
      return state
    }
    if (state === 'refused' && !isOut() && asked - refusedAt >= soonMs) {
      refusedAt = asked
      if (++refusals === REFUSALS) log('hub: this computer no longer uses a teammate’s hub.')
    }
    return isOut() ? 'refused' : 'silent'
  }

  function look() {
    if (signal.aborted) return null
    return looking ??= ask().finally(() => { looking = null })
  }

  async function askNow() {
    await looking
    asked = -Infinity
    await look()
  }

  async function ask() {
    const use = file.read()
    const now = byCode(use) ? use.join : null
    if (now !== mark) {
      mark = now
      facts = null
      refusals = 0
      refusedAt = -Infinity
      asked = -Infinity
    }
    changed()
    if (!mark || performance.now() - asked < waitMs()) return
    asked = performance.now()
    const heard = await askHub(use, isHub)
    if (signal.aborted || file.read()?.join !== mark) return
    facts = { mark, name: use.name, ...heard, state: stateAfter(heard) }
    changed()
    if (heard.state === 'answers') telling = telling.then(() => tell(use, heard))
  }

  const timer = setInterval(() => void look(), lookMs).unref()
  signal.addEventListener('abort', () => clearInterval(timer), { once: true })
  void look()
  return { facts: () => facts, uses, askNow }
}
