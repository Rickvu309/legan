import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { Refused, Revoked } from './api.mjs'
import { firstPart } from './cut.mjs'
import { writePrivate } from './home.mjs'
import { hubStore } from './hub-store.mjs'
import { readHours } from './hub-hours.mjs'
import { firstOf, readTotals } from './hub-usage.mjs'
import { plain } from './proxy-wire.mjs'
import { redact } from './redact.mjs'
import { hubCount, unnamed } from './report.mjs'

const EVERY_MS = 5 * 60_000
const AGAIN_MS = 60 * 60_000
const DAY_MS = 24 * 60 * 60_000
const KEPT_DAYS = 398
const RECENT_DAYS = 8
const MAX_DAYS = 31
const MAX_TOTALS = 2000
const MAX_QUARTERS = 200
const MAX_NAME = 100
const COUNTS = ['fresh', 'cached', 'written', 'output', 'requests', 'notCounted']
const NO_DAY = '9999-12-31'
const A_KEY = /lg[a-z]_[\w-]{20}|sk-[\w-]{16}/

const markOf = totals => createHash('sha256').update(JSON.stringify(totals)).digest('hex').slice(0, 16)
const daysAgo = days => new Date(Date.now() - days * DAY_MS).toISOString().slice(0, 10)

function nameOf(text, secrets) {
  const whole = plain(text)
  const name = firstPart(whole, MAX_NAME).trim()
  return name.isWellFormed() && !A_KEY.test(whole) && redact(String(text ?? ''), secrets) === String(text ?? '') ? name : ''
}

function inCalls(days) {
  const calls = []
  let size = Infinity
  for (const day of days) {
    if (size + day.totals.length > MAX_TOTALS || calls.at(-1).length === MAX_DAYS) {
      calls.push([])
      size = 0
    }
    calls.at(-1).push(day)
    size += day.totals.length
  }
  return calls
}

export function summed(totals) {
  const all = new Map()
  for (const total of totals) {
    const key = JSON.stringify([total.caller, total.account, total.model, total.kind])
    const same = all.get(key)
    if (same) for (const count of COUNTS) same[count] += total[count]
    else all.set(key, total)
  }
  return [...all.values()]
}

export function sendHubUsage({ home, api, log, signal, everyMs = EVERY_MS, againMs = AGAIN_MS, read = readTotals, hoursOf = readHours }) {
  const store = hubStore(home)
  const file = join(store.folder, 'usage-sent.json')
  const { callers, accounts } = store.lists(log)
  const refused = new Map()
  const told = new Set()
  let open = false
  let everything = true
  let quiet = false
  let running = false

  function sentTo(machine, ledger) {
    let saved = null
    try { saved = JSON.parse(readFileSync(file, 'utf8')) } catch {}
    return saved?.machine === machine && saved.ledger === ledger && saved.days ? saved : null
  }

  function namesOf(days) {
    const secrets = home.secrets()
    const used = new Set(days.flatMap(({ totals }) => totals.flatMap(({ caller, account }) => [caller, account])))
    const known = [...callers().map(({ id, name }) => [id, name]), ...accounts().map(({ id, label }) => [id, label])]
    return Object.fromEntries(known.filter(([id]) => used.has(id)).map(([id, name]) => [id, nameOf(name, secrets)]).filter(([, name]) => name))
  }

  async function send(ledger, days, done, hours = []) {
    try {
      const count = hubCount({ ledger, names: namesOf(days), days, ...(hours.length && { hours }) }, home.secrets(), unnamed(log))
      await api.hub.usage({ ...count, days: count.days.map(({ day, totals }) => ({ day, totals: summed(totals) })) })
    } catch (error) {
      if (!(error instanceof Refused) || ![400, 413].includes(error.status)) throw error
      if (days.length > 1) {
        for (const [at, day] of days.entries()) await send(ledger, [day], done, at ? [] : hours)
        return
      }
      const [{ day }] = days
      refused.set(day, performance.now())
      if (!told.has(day)) log(`hub: Legan didn’t take the count of ${day}: ${error.message}`)
      told.add(day)
      return
    }
    done(days, hours)
  }

  async function round() {
    if (!open) {
      if (!await read(home, { from: NO_DAY })) return
      open = (await api.me())?.hub === true
      if (!open) return
    }
    const waits = day => performance.now() - refused.get(day) < againMs
    const again = [...refused.keys()].filter(day => !waits(day))
    const oldest = daysAgo(KEPT_DAYS)
    const from = everything ? oldest : [daysAgo(RECENT_DAYS), ...again.filter(day => day >= oldest)].toSorted()[0]
    const totals = await read(home, { from })
    if (!totals) return
    const machine = home.readConfig()?.machineId
    const known = sentTo(machine, totals.ledger)
    if (!known && !everything) {
      everything = true
      refused.clear()
      return round()
    }
    for (const day of again) refused.delete(day)
    const sent = known ?? { machine, ledger: totals.ledger, days: {} }
    const ready = Object.entries(totals.days).filter(([day, all]) => all.length && !waits(day)).map(([day, all]) => ({ day, totals: all }))
      .toSorted((a, b) => b.day.localeCompare(a.day))
    const hours = (await hoursOf(home, [firstOf(2, new Date()), firstOf(1, new Date())])).slice(-MAX_QUARTERS)
    const newHours = hours.length && sent.hours !== markOf(hours) ? hours : []
    const changed = ready.filter(({ day, totals: all }) => sent.days[day] !== markOf(all))
    if (newHours.length && !changed.length) changed.push(...ready.slice(0, 1))
    everything = true
    for (const [at, days] of inCalls(changed).entries()) {
      if (signal.aborted) return
      await send(totals.ledger, days, (taken, takenHours) => {
        if (takenHours.length) sent.hours = markOf(takenHours)
        for (const { day, totals: all } of taken) sent.days[day] = markOf(all)
        for (const day of Object.keys(sent.days)) if (day < daysAgo(KEPT_DAYS)) delete sent.days[day]
        if (existsSync(store.folder)) writePrivate(file, sent)
      }, at ? [] : newHours)
    }
    everything = false
  }

  async function look() {
    if (running || signal.aborted) return
    running = true
    try {
      await round()
      quiet = false
    } catch (error) {
      if (error instanceof Refused) open = false
      if (!quiet && !signal.aborted && !(error instanceof Revoked)) log(`hub: the count waits: ${error.message}`)
      quiet = true
    } finally {
      running = false
    }
  }

  const timer = setInterval(() => void look(), everyMs).unref()
  signal.addEventListener('abort', () => clearInterval(timer), { once: true })
  return look()
}
