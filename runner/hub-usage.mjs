import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { appendFile, mkdir, open, readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { idsOf, windowOf } from './hub-limits.mjs'

const KEEP_DAYS = 7
const MAX_TOTALS = 500
const SAVE_MS = 2000
const TIDY_MS = 60 * 60_000
const AGAIN_MS = 20
const GIVE_UP_MS = 1000
const HELD = ['EPERM', 'EACCES', 'EBUSY']
const COUNTS = ['fresh', 'cached', 'written', 'output']
const DAY = /^\d{4}-\d{2}-\d{2}$/

const dayOf = date => [String(date.getFullYear()).padStart(4, '0'), ...[date.getMonth() + 1, date.getDate()].map(part => String(part).padStart(2, '0'))].join('-')
const firstKept = date => dayOf(new Date(date.getFullYear(), date.getMonth(), date.getDate() - KEEP_DAYS + 1, 12))

const isCount = value => Number.isSafeInteger(value) && value >= 0
const isText = value => typeof value === 'string' && value !== ''
const isRow = row => isText(row?.caller) && isText(row.account) && isText(row.model) && (row.kind === null || isText(row.kind)) && COUNTS.every(name => isCount(row[name]))
const isRecord = row => isRow(row) && typeof row.counted === 'boolean'
const isTotal = row => isRow(row) && isCount(row.requests) && isCount(row.notCounted)

const parsed = text => {
  try {
    return JSON.parse(text)
  } catch {
    return null
  }
}

const missing = otherwise => error => {
  if (error.code === 'ENOENT') return otherwise
  throw error
}

const pathsOf = home => {
  const folder = join(home.home, 'hub', 'usage')
  return { records: join(folder, 'records'), days: join(folder, 'days'), ledger: join(folder, 'ledger.json'), stopped: join(folder, 'stopped') }
}

async function replace(file, value, move) {
  const temp = `${file}.${process.pid}.tmp`
  await writeFile(temp, JSON.stringify(value), { mode: 0o600 })
  for (const end = performance.now() + GIVE_UP_MS; ; await sleep(AGAIN_MS)) {
    try {
      return await move(temp, file)
    } catch (error) {
      if (HELD.includes(error.code) && performance.now() < end) continue
      await rm(temp, { force: true })
      throw error
    }
  }
}

const daysIn = async (folder, ending) => (await readdir(folder).catch(missing([]))).filter(name => name.endsWith(ending) && DAY.test(name.slice(0, -ending.length))).map(name => name.slice(0, -ending.length)).sort()

async function readDay(folder, day) {
  const saved = parsed(await readFile(join(folder, `${day}.json`), 'utf8').catch(missing('')))
  return isText(saved?.ledger) && Array.isArray(saved.totals) ? { ledger: saved.ledger, totals: saved.totals.filter(isTotal) } : null
}

export async function readTotals(home, { from = '' } = {}) {
  const { days: folder } = pathsOf(home)
  const days = {}
  let ledger = null
  try {
    for (const day of (await daysIn(folder, '.json')).toReversed()) {
      if (ledger && day < from) break
      const saved = await readDay(folder, day).catch(() => null)
      if (!saved || saved.ledger !== (ledger ??= saved.ledger)) continue
      if (day >= from) days[day] = saved.totals
    }
  } catch {
    return null
  }
  return ledger && { ledger, days }
}

const OTHERS = { caller: 'other', account: 'other', model: 'other', kind: null }
const emptyTotal = ({ caller, account, model, kind }) => ({ caller, account, model, kind, fresh: 0, cached: 0, written: 0, output: 0, requests: 0, notCounted: 0 })
const keyOf = ({ caller, account, model, kind }) => JSON.stringify([caller, account, model, kind])

function addTo(totals, { caller, account, model, kind, counted, ...record }) {
  let names = { caller, account, model, kind }
  if (!totals.has(keyOf(names)) && totals.size >= MAX_TOTALS - 1) names = OTHERS
  const key = keyOf(names)
  if (!totals.has(key)) totals.set(key, emptyTotal(names))
  const total = totals.get(key)
  for (const name of COUNTS) total[name] += record[name]
  total.requests++
  if (!counted) total.notCounted++
}

const sizeOf = record => COUNTS.reduce((sum, name) => sum + record[name], isCount(record.guess) ? record.guess : 0)

function spend(sums, record) {
  sums.set(record.caller, (sums.get(record.caller) ?? 0) + sizeOf(record))
}

function sumOf(days, callers, { from, to }) {
  let sum = 0
  for (const [day, sums] of days) if (day >= from && day <= to) for (const caller of callers) sum += sums.get(caller) ?? 0
  return sum
}

function createTally(folder) {
  const days = new Map()
  let working = Promise.resolve()

  async function readOn(day) {
    const file = await open(join(folder, `${day}.jsonl`))
    try {
      const { ino, size } = await file.stat()
      const before = days.get(day)
      const known = before?.ino === ino && before.at <= size ? before : { ino, at: 0, sums: new Map() }
      days.set(day, known)
      if (known.at === size) return
      let held = Buffer.alloc(0)
      for await (const piece of file.createReadStream({ start: known.at, end: size - 1, autoClose: false })) {
        const bytes = Buffer.concat([held, piece])
        const whole = bytes.lastIndexOf(10) + 1
        for (const line of bytes.toString('utf8', 0, whole).split('\n')) {
          const record = line && parsed(line)
          if (isRecord(record)) spend(known.sums, record)
        }
        known.at += whole
        held = bytes.subarray(whole)
      }
    } finally {
      await file.close()
    }
  }

  async function read(callers, { from, to }) {
    const here = (await daysIn(folder, '.jsonl')).filter(day => day >= from && day <= to)
    for (const day of days.keys()) if (!here.includes(day)) days.delete(day)
    for (const day of here) await readOn(day)
    return sumOf([...days].map(([day, { sums }]) => [day, sums]), callers, { from, to })
  }

  return (callers, span) => {
    const asked = working.then(() => read(callers, span))
    working = asked.catch(() => days.clear())
    return asked
  }
}

const tallies = new Map()

export async function usedOf(home, entry, { now = new Date() } = {}) {
  const { tokens } = entry.limit ?? {}
  if (!tokens) return null
  const { from, to, until } = windowOf(tokens.per, now)
  const { records, stopped } = pathsOf(home)
  if (existsSync(stopped)) return null
  const key = `${records} ${tokens.per}`
  if (!tallies.has(key)) tallies.set(key, createTally(records))
  try {
    const used = await tallies.get(key)(idsOf(entry), { from, to })
    return { tokens: used, until: until.toISOString(), reached: used >= tokens.max }
  } catch {
    return null
  }
}

export function createUsage({ home, log, now = () => new Date(), saveMs = SAVE_MS, move = rename }) {
  const paths = pathsOf(home)
  const totals = new Map()
  const appended = new Set()
  const spent = new Map()
  const sizes = new Map()
  let ledger = null
  let ledgerSaved = false
  let waiting = []
  let working = Promise.resolve()
  let saving = null
  let tidying = null
  let stopped = false
  let ready = null

  function next(act) {
    working = working.then(() => stopped || act()).catch(async error => {
      stopped = true
      waiting = []
      totals.clear()
      spent.clear()
      log(`hub: tokens are not counted until the hub starts again, because its count can’t be saved (${error.code ?? error.name}).`)
      await writeFile(paths.stopped, '', { mode: 0o600 }).catch(() => {})
    })
    return working
  }

  function spentOn(day) {
    if (!spent.has(day)) spent.set(day, new Map())
    return spent.get(day)
  }

  const sizeNow = async day => (await stat(join(paths.records, `${day}.jsonl`)).catch(missing(null)))?.size ?? 0

  async function load(day, rows = []) {
    const sums = new Map()
    sizes.set(day, await sizeNow(day))
    const saved = (await readDay(paths.days, day))?.totals ?? []
    const made = new Map(saved.map(total => [keyOf(total), emptyTotal(total)]))
    const file = await open(join(paths.records, `${day}.jsonl`)).catch(missing(null))
    if (file) {
      for await (const line of file.readLines()) {
        const record = parsed(line)
        if (!isRecord(record)) continue
        addTo(made, record)
        spend(sums, record)
      }
    }
    for (const total of saved) {
      const now = made.get(keyOf(total))
      for (const name of [...COUNTS, 'requests', 'notCounted']) now[name] = Math.max(now[name], total[name])
      now.notCounted = Math.min(now.notCounted, now.requests)
    }
    for (const row of [...rows, ...waiting.filter(one => one.day === day)]) spend(sums, row)
    spent.set(day, sums)
    totals.set(day, made)
  }

  async function saveDay(day) {
    await replace(join(paths.days, `${day}.json`), { ledger, totals: [...totals.get(day).values()] }, move)
  }

  async function prepare() {
    for (const folder of [paths.records, paths.days]) await mkdir(folder, { recursive: true, mode: 0o700 })
    if (ledgerSaved) return
    await replace(paths.ledger, { ledger }, move)
    ledgerSaved = true
  }

  async function findLedger() {
    const saved = parsed(await readFile(paths.ledger, 'utf8').catch(missing('')))?.ledger
    if (isText(saved)) {
      ledgerSaved = true
      return saved
    }
    for (const day of (await daysIn(paths.days, '.json')).toReversed()) {
      const named = (await readDay(paths.days, day))?.ledger
      if (named) return named
    }
    for (const day of await daysIn(paths.records, '.jsonl')) await rm(join(paths.records, `${day}.jsonl`), { force: true })
    return randomUUID()
  }

  async function tidy() {
    const first = firstKept(now())
    for (const day of await daysIn(paths.records, '.jsonl')) if (day < first) await rm(join(paths.records, `${day}.jsonl`), { force: true })
    for (const kept of [totals, spent, sizes]) for (const day of kept.keys()) if (day < first) kept.delete(day)
  }

  async function save() {
    const records = Object.groupBy(waiting, ({ day }) => day)
    waiting = []
    await prepare()
    for (const [day, rows] of Object.entries(records)) {
      if (!totals.has(day) || await sizeNow(day) !== sizes.get(day)) await load(day, rows)
      const lines = (appended.has(day) ? '' : '\n') + rows.map(row => JSON.stringify(row) + '\n').join('')
      await appendFile(join(paths.records, `${day}.jsonl`), lines, { mode: 0o600 })
      sizes.set(day, sizes.get(day) + Buffer.byteLength(lines))
      appended.add(day)
      for (const row of rows) addTo(totals.get(day), row)
      await saveDay(day)
    }
    await tidy()
  }

  const saveSoon = () => {
    saving ??= setTimeout(() => {
      saving = null
      next(save)
    }, saveMs)
  }

  return {
    start() {
      tidying = setInterval(() => next(tidy), TIDY_MS)
      tidying.unref()
      ready = next(async () => {
        ledger = await findLedger()
        await tidy()
        for (const day of await daysIn(paths.records, '.jsonl')) {
          await load(day)
          await prepare()
          await saveDay(day)
        }
        await rm(paths.stopped, { force: true })
      })
      return ready
    },
    async spent(callers, span) {
      await ready
      return stopped ? null : sumOf(spent, callers, span)
    },
    add({ start, caller, account, model, kind, fresh, cached, written, output, counted, guess, result }) {
      if (stopped) return
      const day = dayOf(start)
      spend(spentOn(day), { caller, fresh, cached, written, output, guess })
      waiting.push({ at: start.toISOString(), day, caller, account, model, kind, fresh, cached, written, output, counted, guess, result })
      saveSoon()
    },
    close() {
      clearInterval(tidying)
      clearTimeout(saving)
      saving = null
      return next(() => waiting.length ? save() : null)
    },
  }
}
