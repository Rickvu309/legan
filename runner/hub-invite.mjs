import { randomBytes, randomUUID, timingSafeEqual } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { hashOf } from './hub-callers.mjs'
import { byCommand, formsOf, stillHere } from './hub-store.mjs'
import { readPrompt, refuse } from './hub-wire.mjs'
import { plain } from './proxy-wire.mjs'
import { splitAddress, withPort } from './tailscale.mjs'

export const JOIN = '/hub/join'
export const ME = '/hub/me'
export const MOST_OPEN = 20
export const GUEST_KINDS = new Set(['key', 'local'])

const LASTS_MS = 24 * 60 * 60_000
const SLIP_MS = 5 * 60_000
const DAY_MS = 24 * 60 * 60_000
const TOLD_DAYS = 31
const MOST_BEFORE = 5
const MAX_BODY = 4096
const WAIT_MS = 5000
const CODE = /^lgi_([\w-]{43})_([\w-]{1,80})$/
const COUNTS = ['fresh', 'cached', 'written', 'output', 'requests', 'notCounted']

export function newInvitation({ name, address, now = Date.now() }) {
  const secret = randomBytes(32).toString('base64url')
  return {
    code: `lgi_${secret}_${Buffer.from(address).toString('base64url')}`,
    invitation: { id: `invite_${randomUUID()}`, name, hash: hashOf(secret), made: new Date(now).toISOString(), until: new Date(now + LASTS_MS).toISOString() },
  }
}

export function readCode(text) {
  const [, secret, place] = CODE.exec(text.trim()) ?? []
  const at = place && splitAddress(Buffer.from(place, 'base64url').toString())
  if (!at) throw new Error('That is not a whole code. It starts with lgi_. Copy it again, or ask for a new one.')
  return { secret, host: at.host, address: withPort(at.host, at.port) }
}

const inTime = ({ made, until }, now = Date.now()) => Date.parse(made) - SLIP_MS <= now && now < Date.parse(until)

export const SOON = { waitMs: 200 }

export const openInvitations = store => {
  const [gone, used] = [store.forgotten(), new Set(store.guests().map(({ invite }) => invite))]
  return store.invitations().filter(one => inTime(one) && !gone.includes(one.id) && !used.has(one.id))
}

export function cancelUnused(store) {
  const used = new Set(store.guests().map(({ invite }) => invite))
  const unused = store.invitations().map(({ id }) => id).filter(id => !used.has(id))
  store.cancel(unused)
  return unused.length
}

function askedIn(body) {
  try {
    const { secret, hash } = JSON.parse(body)
    return typeof secret === 'string' && /^[\w-]{43}$/.test(secret) && typeof hash === 'string' && /^[0-9a-f]{64}$/.test(hash) ? { secret, hash } : null
  } catch {
    return null
  }
}

function send(res, body) {
  const text = JSON.stringify(body)
  res.writeHead(200, { 'content-type': 'application/json', 'content-length': Buffer.byteLength(text), 'cache-control': 'no-store' })
  res.end(text)
}

export function createGuests({ store, unsure = () => false, stranger, accounts, totals, limited = async () => null, log, waitMs = WAIT_MS }) {
  const nameOfHub = () => plain(store.settings().owner ?? '', 60) || null
  const welcomed = ({ id }) => ({ mark: id, name: nameOfHub() })

  function earlierOf(guests, device) {
    const had = guests.toReversed()
    return had.find(one => one.device.id === device.id) ?? had.find(one => one.left && !device.tag && !one.device.tag && one.device.user === device.user) ?? null
  }

  function letIn({ secret, hash }, who) {
    if (!store.settings().on) return null
    const wanted = Buffer.from(hashOf(secret), 'hex')
    const invitation = store.invitations().filter(one => timingSafeEqual(Buffer.from(one.hash, 'hex'), wanted))[0]
    const gone = store.forgotten()
    if (!invitation || !inTime(invitation) || gone.includes(invitation.id)) return null
    const guests = store.guests()
    const device = { id: who.id, user: who.user, ...(who.tagged && { tag: true }) }
    const used = guests.find(({ invite }) => invite === invitation.id)
    if (used) return !used.left && !gone.includes(used.id) && used.hash === hash && isDeepStrictEqual(used.device, device) ? welcomed(used) : null
    if ([...store.callers(), ...store.joined(), ...guests].some(one => one.hash === hash)) return null
    const known = guests.filter(one => !byCommand(one) && !gone.includes(one.id) && !gone.includes(one.invite))
    const last = earlierOf(known, device)
    const before = last && [last.id, ...last.before ?? []].slice(0, MOST_BEFORE)
    const guest = { id: `guest_${randomUUID()}`, name: invitation.name, computer: plain(who.name ?? '', 100) || null, hash, device, invite: invitation.id, addedAt: new Date().toISOString(), ...(before && { before }) }
    const limited = new Set(store.limits().map(({ guest }) => guest))
    const earlier = earlierOf(known.filter(({ id }) => limited.has(id)), device)
    if (earlier) store.copyLimit(earlier.id, guest.id, SOON)
    store.changeGuests(now => [...now.map(one => !one.left && !byCommand(one) && one.device.id === device.id ? { ...one, left: guest.addedAt } : one), guest], SOON)
    try {
      if (earlier) store.dropLimits([earlier.id], SOON)
    } catch {}
    log(`hub: ${plain(guest.name, 80)} joined with a code.`)
    return welcomed(guest)
  }

  async function join(req, res, lingerMs) {
    const late = setTimeout(() => req.destroy(), waitMs)
    try {
      const { status, who, wrong, done } = await stranger(req)
      if (!who) return await refuse(res, null, status, null, lingerMs)
      try {
        const prompt = await readPrompt(req, res, MAX_BODY, waitMs)
        if (prompt.status === 499) return wrong()
        const asked = prompt.body && askedIn(prompt.body)
        const answer = asked && !unsure() && letIn(asked, who)
        if (answer) return send(res, answer)
        await refuse(res, null, wrong(), null, lingerMs)
      } finally {
        done()
      }
    } finally {
      clearTimeout(late)
    }
  }

  async function tell(res, caller) {
    const { id } = caller
    const from = new Date(Date.now() - TOLD_DAYS * DAY_MS).toISOString().slice(0, 10)
    const { ledger = null, days = {} } = await totals({ from }) ?? {}
    const own = Object.entries(days).flatMap(([day, all]) => {
      const sums = new Map()
      for (const { caller: by, model, kind, ...counts } of all) {
        if (by !== id) continue
        const key = JSON.stringify([model, kind])
        const sum = sums.get(key) ?? { model, kind, ...Object.fromEntries(COUNTS.map(name => [name, 0])) }
        for (const name of COUNTS) sum[name] += counts[name]
        sums.set(key, sum)
      }
      return sums.size ? [{ day, totals: [...sums.values()] }] : []
    })
    const forms = accounts().filter(({ on, kind }) => on && GUEST_KINDS.has(kind)).flatMap(account => formsOf(account).map(form => `${form} ${account.kind}`))
    send(res, { name: nameOfHub(), forms: [...new Set(forms)].sort().map(one => ({ form: one.split(' ')[0], kind: one.split(' ')[1] })), ledger, days: own, limited: await limited(caller) })
  }

  function leave(res, { id }) {
    store.changeGuests(guests => guests.map(one => one.id === id ? { ...one, left: new Date().toISOString() } : one), SOON)
    log('hub: a guest left this hub.')
    send(res, {})
  }

  return {
    join,
    async me(req, res, caller) {
      if (req.method === 'GET') return tell(res, caller)
      return leave(res, caller)
    },
    tidy() {
      try {
        const held = new Set(store.invitations().map(({ id }) => id))
        const limited = new Set(store.limits().filter(({ limit }) => limit).map(({ guest }) => guest))
        const stays = guests => {
          const here = new Set(stillHere(guests, store.forgotten()))
          return guests.filter(one => here.has(one) || held.has(one.invite) || limited.has(one.id))
        }
        const guests = store.guests()
        if (stays(guests).length < guests.length) store.changeGuests(stays, SOON)
      } catch {}
    },
  }
}
