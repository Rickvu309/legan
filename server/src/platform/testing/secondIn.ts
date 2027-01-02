import { AsyncLocalStorage } from 'node:async_hooks'
import type { Platform } from '../index.ts'

export async function secondIn({ platform: { db } }: { platform: Pick<Platform, 'db'> }, work: () => Promise<unknown>): Promise<string[]> {
  const { tx, query } = db
  const inside = new AsyncLocalStorage<true>()
  const second: string[] = []
  db.tx = ((run, limits) => {
    if (inside.getStore()) second.push('a second transaction')
    return tx.call(db, inner => inside.run(true, () => run(inner)), limits)
  }) as typeof db.tx
  db.query = ((sql: string, params?: unknown[]) => {
    if (inside.getStore()) second.push(sql)
    return query.call(db, sql, params)
  }) as typeof db.query
  try {
    await work()
  } finally {
    Object.assign(db, { tx, query })
  }
  return second
}
