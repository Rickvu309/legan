import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { appendFile, mkdir, open, readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { alive } from './home.mjs'
import { idsOf, windowOf } from './hub-limits.mjs'
import { isSame, isStill, recordOf } from './hub-service.mjs'
import { hubStore } from './hub-store.mjs'

const KEEP_DAYS = 7
const MAX_TOTALS = 500
const SAVE_ROUNDS = 3
const SAVE_MS = 2000
const OTHERS_MS = 60_000
const TIDY_MS = 60 * 60_000
const AGAIN_MS = 20
const GIVE_UP_MS = 1000
const HELD = ['EPERM', 'EACCES', 'EBUSY']
export const COUNTS = ['fresh', 'cached', 'written', 'output']
const NOTHING = { fresh: 0, cached: 0, written: 0, output: 0 }
const DAY = /^\d{4}-\d{2}-\d{2}$/

const dayOf = date => [String(date.getFullYear()).padStart(4, '0'), ...[date.getMonth() + 1, date.getDate()].map(part => String(part).padStart(2, '0'))].join('-')
export const firstOf = (days, date) => dayOf(new Date(date.getFullYear(), date.getMonth(), date.getDate() - days + 1, 12))
const firstKept = date => firstOf(KEEP_DAYS, date)

const isCount = value => Number.isSafeInteger(value) && value >= 0
const isText = value => typeof value === 'string' && value !== ''
const isRow = row => isText(row?.caller) && isText(row.account) && isText(row.model) && (row.kind === null || isText(row.kind)) && COUNTS.every(name => isCount(row[name]))
const isRecord = row => isRow(row) && typeof row.counted === 'boolean'
const isBegun = row => isText(row?.begun) && isRow({ ...NOTHING, ...row })
const isTotal = row => isRow(row) && isCount(row.requests) && isCount(row.notCounted)

const parsed = text => {
  try {
    return JSON.parse(text)
  } catch {
    return null
  }
}

export const missing = otherwise => error => {
  if (error.code === 'ENOENT') return otherwise
  throw error
}

export const pathsOf = home => {
  const folder = join(home.home, 'hub', 'usage')
  return { records: join(folder, 'records'), days: join(folder, 'days'), ledger: join(folder, 'ledger.json'), stopped: join(folder, 'stopped') }
}

function createLine() {
  let last = Promise.resolve()
  return act => {
    const done = last.then(act)
    last = done.catch(() => {})
    return done
  }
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

export function createLines(running = new Map()) {
  const ended = new Set()
  return line => {
    const row = line && parsed(line)
    if (isBegun(row)) running.set(row.begun, row)
    if (!isRecord(row) || ended.has(row.id)) return null
    if (isText(row.id)) {
      ended.add(row.id)
      running.delete(row.id)
    }
    return row
  }
}

const runs = async by => by?.start || Number.isFinite(by?.started) ? isStill(by) : Number.isInteger(by?.pid) && by.pid > 1 && by.pid !== process.pid && alive(by.pid)

function spend(sums, record) {
  sums.set(record.caller, (sums.get(record.caller) ?? 0) + sizeOf(record))
}

function sumOf(days, callers, { from, to }) {
  let sum = 0
  for (const [day, sums] of days) if (day >= from && day <= to) for (const caller of callers) sum += sums.get(caller) ?? 0
  return sum
}

const guessed = (rows, callers) => rows.reduce((sum, { caller, guess }) => sum + (isCount(guess) && callers.includes(caller) ? guess : 0), 0)

function createTally(folder) {
  const days = new Map()
  let working = Promise.resolve()

  async function readOn(day) {
    const file = await open(join(folder, `${day}.jsonl`))
    try {
      const { ino, size } = await file.stat()
      const before = days.get(day)
      const fresh = () => {
        const running = new Map()
        return { ino, at: 0, sums: new Map(), running, take: createLines(running) }
      }
      const known = before?.ino === ino && before.at <= size ? before : fresh()
      days.set(day, known)
      if (known.at === size) return
      let held = Buffer.alloc(0)
      for await (const piece of file.createReadStream({ start: known.at, end: size - 1, autoClose: false })) {
        const bytes = Buffer.concat([held, piece])
        const whole = bytes.lastIndexOf(10) + 1
        for (const line of bytes.toString('utf8', 0, whole).split('\n')) {
          const record = known.take(line)
          if (record) spend(known.sums, record)
        }
        known.at += whole
        held = bytes.subarray(whole)
      }
    } finally {
      await file.close()
    }
  }

  async function read(callers, { from, to }, hub) {
    const here = (await daysIn(folder, '.jsonl')).filter(day => day >= from && day <= to)
    for (const day of days.keys()) if (!here.includes(day)) days.delete(day)
    for (const day of here) await readOn(day)
    const open = [...days.values()].flatMap(({ running }) => [...running.values()]).filter(({ by }) => !isSame(by, hub))
    return sumOf([...days].map(([day, { sums }]) => [day, sums]), callers, { from, to }) + guessed(open, callers)
  }

  return (callers, span, hub) => {
    const asked = working.then(() => read(callers, span, hub))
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
    const used = await tallies.get(key)(idsOf(entry), { from, to }, hubStore(home).live())
    return { tokens: used, until: until.toISOString(), reached: used >= tokens.max }
  } catch {
    return null
  }
}

export function createUsage({ home, log, now = () => new Date(), saveMs = SAVE_MS, againMs = OTHERS_MS, move = rename, still = runs, myRecord = () => recordOf(process.pid) }) {
  const paths = pathsOf(home)
  const totals = new Map()
  const appended = new Set()
  const spent = new Map()
  const sizes = new Map()
  const unsaved = new Set()
  const begun = new Map()
  const mine = new Set()
  let ledger = null
  let ledgerSaved = false
  let me = null
  let waiting = []
  let flying = []
  let loading = null
  let writing = false
  let closing = false
  let halting = null
  let saving = null
  let tidying = null
  let looking = null
  let stopped = false
  let ready = null

  const inWork = createLine()
  const inWrites = createLine()
  const markStopped = () => Promise.race([writeFile(paths.stopped, '', { mode: 0o600 }).catch(() => {}), sleep(GIVE_UP_MS, null, { ref: false })])

  async function stopCounting(error) {
    stopped = true
    waiting = []
    for (const kept of [totals, spent, unsaved, begun, mine]) kept.clear()
    log(`hub: tokens are not counted until the hub starts again, because its count can’t be saved (${error.code ?? error.name}).`)
    await markStopped()
  }

  const halt = error => halting ??= stopCounting(error)

  const next = act => inWork(() => stopped || act()).catch(halt)

  function spentOn(day) {
    if (!spent.has(day)) spent.set(day, new Map())
    return spent.get(day)
  }

  const sizeNow = async day => (await stat(join(paths.records, `${day}.jsonl`)).catch(missing(null)))?.size ?? 0

  async function load(day) {
    const sums = new Map()
    const running = new Map()
    const take = createLines(running)
    const size = await inWrites(async () => {
      loading = { day, rows: [], bytes: 0 }
      return sizeNow(day)
    })
    const saved = (await readDay(paths.days, day))?.totals ?? []
    const made = new Map(saved.map(total => [keyOf(total), emptyTotal(total)]))
    const count = line => {
      const record = take(line)
      if (!record) return
      addTo(made, record)
      spend(sums, record)
    }
    const file = size ? await open(join(paths.records, `${day}.jsonl`)).catch(missing(null)) : null
    if (file) for await (const line of file.readLines({ end: size - 1 })) count(line)
    const { rows, bytes } = loading
    loading = null
    for (const row of rows) count(JSON.stringify(row))
    for (const total of saved) {
      const now = made.get(keyOf(total))
      for (const name of [...COUNTS, 'requests', 'notCounted']) now[name] = Math.max(now[name], total[name])
      now.notCounted = Math.min(now.notCounted, now.requests)
    }
    for (const row of [...flying, ...waiting]) if (row.day === day && isRecord(row)) spend(sums, row)
    sizes.set(day, size + bytes)
    spent.set(day, sums)
    totals.set(day, made)
    begun.set(day, [...running.values()].filter(row => !mine.has(row.begun)))
  }

  const isRead = day => inWrites(async () => totals.has(day) && await sizeNow(day) === sizes.get(day))

  async function saveDay(day) {
    for (let round = 0; round < SAVE_ROUNDS; round++) {
      if (!await isRead(day)) await load(day)
      unsaved.delete(day)
      if (totals.get(day).size) await replace(join(paths.days, `${day}.json`), { ledger, totals: [...totals.get(day).values()] }, move)
      if (await isRead(day)) return
    }
    unsaved.add(day)
    saveSoon()
  }

  async function append(day, rows) {
    const lines = (appended.has(day) ? '' : '\n') + rows.map(row => JSON.stringify(row) + '\n').join('')
    await appendFile(join(paths.records, `${day}.jsonl`), lines, { mode: 0o600 })
    appended.add(day)
    for (const { id } of rows) mine.delete(id)
    flying = flying.filter(row => row.day !== day)
    if (loading?.day === day) {
      loading.rows.push(...rows)
      loading.bytes += Buffer.byteLength(lines)
      return
    }
    if (!totals.has(day)) return
    sizes.set(day, sizes.get(day) + Buffer.byteLength(lines))
    for (const row of rows) if (isRecord(row)) addTo(totals.get(day), row)
  }

  async function findLost(day) {
    const living = new Map()
    const lives = async ({ by }) => {
      const key = JSON.stringify(by ?? null)
      if (!living.has(key)) living.set(key, await still(by ?? undefined))
      return living.get(key)
    }
    for (const row of begun.get(day)) await lives(row)
    if (![...living.values()].includes(false)) return false
    await load(day)
    const lost = []
    for (const row of begun.get(day)) if (!await lives(row)) lost.push(row)
    if (!lost.length) return true
    const rows = lost.map(({ begun: id, at, caller, account, model, kind, guess }) => ({ id, at, day, caller, account, model, kind, ...NOTHING, counted: false, guess, result: 'lost' }))
    await inWrites(() => append(day, rows))
    begun.set(day, begun.get(day).filter(row => !lost.includes(row)))
    for (const row of rows) spend(spent.get(day), row)
    return true
  }

  async function lookAgain() {
    for (const day of begun.keys()) if (await findLost(day)) await saveDay(day)
    lookSoon()
  }

  function lookSoon() {
    if (looking || ![...begun.values()].some(rows => rows.length)) return
    looking = setTimeout(() => {
      looking = null
      next(lookAgain)
    }, againMs)
    looking.unref()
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
    for (const kept of [totals, spent, sizes, begun]) for (const day of kept.keys()) if (day < first) kept.delete(day)
  }

  async function write() {
    writing = false
    const rows = waiting
    waiting = []
    flying = rows
    if (!rows.length) return
    await prepare()
    for (const [day, ofDay] of Object.entries(Object.groupBy(rows, ({ day }) => day))) {
      await append(day, ofDay.map(row => isBegun(row) ? { ...row, by: me } : row))
      if (ofDay.some(isRecord)) unsaved.add(day)
    }
    if (unsaved.size) saveSoon()
  }

  async function save() {
    for (const day of [...unsaved]) await saveDay(day)
    await tidy()
    lookSoon()
  }

  function put(row) {
    waiting.push(row)
    if (writing) return
    writing = true
    writeNow()
  }

  const writeNow = () => inWrites(() => stopped || write()).catch(halt)

  function saveSoon() {
    if (closing) return
    saving ??= setTimeout(() => {
      saving = null
      next(save)
    }, saveMs)
  }

  return {
    start() {
      tidying = setInterval(() => next(tidy), TIDY_MS)
      tidying.unref()
      const known = inWrites(async () => {
        me = await myRecord().catch(() => ({ pid: process.pid }))
        ledger = await findLedger()
        await tidy()
      }).catch(halt)
      ready = next(async () => {
        await known
        if (stopped) return
        for (const day of await daysIn(paths.records, '.jsonl')) {
          await load(day)
          await inWrites(prepare)
          await findLost(day)
          await saveDay(day)
        }
        lookSoon()
        if (stopped) return
        await rm(paths.stopped, { force: true })
        if (stopped) await markStopped()
      })
      return ready
    },
    async spent(callers, span) {
      await ready
      if (stopped) return null
      const open = [...begun].filter(([day]) => day >= span.from && day <= span.to).flatMap(([, rows]) => rows)
      return sumOf(spent, callers, span) + guessed(open, callers)
    },
    begin({ start, caller, account, model, kind, guess }) {
      if (stopped) return null
      const id = randomUUID()
      mine.add(id)
      put({ begun: id, at: start.toISOString(), day: dayOf(start), caller, account, model, kind, guess })
      return id
    },
    add({ id, start, caller, account, model, kind, fresh, cached, written, output, counted, guess, result }) {
      if (stopped) return
      const day = dayOf(start)
      const unwritten = id ? waiting.findIndex(({ begun }) => begun === id) : -1
      if (unwritten >= 0) waiting.splice(unwritten, 1)
      spend(spentOn(day), { caller, fresh, cached, written, output, guess })
      put({ id: id ?? undefined, at: start.toISOString(), day, caller, account, model, kind, fresh, cached, written, output, counted, guess, result })
    },
    async close() {
      closing = true
      clearInterval(tidying)
      clearTimeout(saving)
      clearTimeout(looking)
      await writeNow()
      await next(async () => {
        if (unsaved.size) await save()
        clearTimeout(looking)
      })
      await halting
    },
  }
}
