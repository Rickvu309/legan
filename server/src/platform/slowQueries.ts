import type { Log } from './log.ts'

const SLOW_MS = 1000
const QUIET_MS = 60_000
const MOST_TEXTS = 200
const START_CHARS = 200
const END_CHARS = 120
const MOST_READ = 20_000
const OTHERS = '[other queries]'

const UNSURE = /\\|\$(?!\d)|--|\/\*/
const PARTS = /"[^"]*(?:"|$)|'(?:[^']|'')*(?:'|$)|(?<![\w$])\d[\w.]*/g

export function withoutValues(sql: string): string {
  const read = sql.slice(0, MOST_READ)
  const unsure = read.search(UNSURE)
  const cut = unsure < 0 && sql.length > MOST_READ ? MOST_READ : unsure
  const known = cut < 0 ? read : read.slice(0, cut)
  const text = known.replace(PARTS, part => (part.startsWith('"') ? part : '?')).replace(/\s+/g, ' ').trim()
  return cut < 0 ? text : `${text} [cut]`.trim()
}

const short = (text: string): string => (text.length <= START_CHARS + END_CHARS ? text : `${text.slice(0, START_CHARS).toWellFormed()} … ${text.slice(-END_CHARS).toWellFormed()}`)

export type SlowQueries = { waited(ms: number, counts: () => Fields): void; failed(reason: string, fields: Fields): void; ended(sql: string, ms: number): void; close(): void }

type Fields = Record<string, unknown>
type Rest = { fields?: Fields; leftOut: number; longest: number; timer: NodeJS.Timeout }

const quietly = (say: () => void): void => {
  try {
    say()
  } catch {}
}

export function createSlowQueries(log: Pick<Log, 'warn'>, slowMs: number = SLOW_MS): SlowQueries {
  const connections = new Map<string, Rest>()
  const queries = new Map<string, Rest>()

  const tell = (query: string, { leftOut, longest, fields }: Omit<Rest, 'timer'>) => {
    if (fields && query === 'wait') log.warn('db.slow_connection', { ms: longest, ...fields, leftOut })
    else if (fields) log.warn('db.no_connection', { reason: query, ...fields, leftOut })
    else log.warn('db.slow_query', { ms: longest, query: short(query), leftOut })
  }

  const rest = (query: string, said: Map<string, Rest>) => {
    const timer = setTimeout(() => {
      const last = said.get(query)
      said.delete(query)
      if (!last?.leftOut) return
      rest(query, said)
      quietly(() => tell(query, last))
    }, QUIET_MS)
    timer.unref()
    said.set(query, { leftOut: 0, longest: 0, timer })
  }

  const slow = (sql: string, ms: number, fields?: Fields) => {
    const said = fields ? connections : queries
    const text = fields ? sql : withoutValues(sql)
    const query = said.has(text) || said.size < MOST_TEXTS ? text : OTHERS
    const last = said.get(query)
    if (last) {
      last.leftOut++
      if (ms >= last.longest) Object.assign(last, { longest: ms, fields })
      return
    }
    rest(query, said)
    tell(query, { leftOut: 0, longest: ms, fields })
  }

  return {
    waited: (ms, counts) => ms >= slowMs && quietly(() => slow('wait', Math.round(ms), counts())),
    failed: (reason, fields) => quietly(() => slow(reason, 0, fields)),
    ended(sql, took) {
      if (took >= slowMs) quietly(() => slow(sql, Math.round(took)))
    },
    close() {
      for (const [query, last] of [...queries, ...connections]) {
        clearTimeout(last.timer)
        if (last.leftOut) quietly(() => tell(query, last))
      }
      queries.clear()
      connections.clear()
    },
  }
}
