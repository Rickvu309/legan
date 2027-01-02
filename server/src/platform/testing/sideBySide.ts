import type { Db, Tx } from '../db.ts'

export function watchTransactions(db: Db): { db: Db; sideBySide: string[] } {
  const sideBySide: string[] = []
  const watched: Db = {
    ...db,
    tx: (fn, limits) => db.tx(async inside => {
      const ask = inside.query
      const running = new Set<{ sql: string }>()
      const starts = (what: string) => {
        if (running.size) sideBySide.push(`${what} started during ${[...running].map(one => one.sql).join(' and ')}`)
      }
      const query: Tx['query'] = async (sql, params) => {
        const asked = { sql: sql.trim().replace(/\s+/g, ' ').slice(0, 120) }
        starts(asked.sql)
        running.add(asked)
        try {
          return await ask(sql, params)
        } finally {
          running.delete(asked)
        }
      }
      try {
        return await fn(Object.assign(inside, { query }))
      } finally {
        starts('the end of the transaction')
      }
    }, limits),
  }
  return { db: watched, sideBySide }
}

export function assertOneAtATime(sideBySide: readonly string[]): void {
  if (sideBySide.length) throw new Error(`A transaction was asked while it still answered. Await each query before the next:\n${[...new Set(sideBySide)].join('\n')}`)
}
