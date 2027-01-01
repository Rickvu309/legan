import assert from 'node:assert/strict'
import type { Platform } from '../module.ts'
import { untilWaiting } from './holding.ts'

type Server = { platform: Pick<Platform, 'db'> }

export async function meetAtWrite<A, B>({ platform }: Server, writes: RegExp, first: () => Promise<A>, second: () => Promise<B>, { changes = false } = {}): Promise<[A, B]> {
  const { db } = platform
  const { tx } = db
  const seconds: Promise<B>[] = []
  db.tx = async <R>(...[work, ...more]: Parameters<typeof tx<R>>) => tx<R>(async held => {
    const query = held.query.bind(held)
    held.query = (async (sql: string, values?: unknown[]) => {
      const result = await query(sql, values)
      if (!seconds.length && writes.test(String(sql)) && (!changes || result.rowCount)) {
        seconds.push(second())
        await Promise.race([Promise.allSettled(seconds), untilWaiting(platform, 1)])
      }
      return result
    }) as typeof held.query
    return work(held)
  }, ...more)
  try {
    const answer = await first()
    assert.ok(seconds[0], `the first one never wrote what ${writes} finds`)
    return [answer, await seconds[0]]
  } finally {
    db.tx = tx
  }
}

export function deadlocksIn(...servers: readonly Server[]): string[] {
  const seen: string[] = []
  for (const { platform: { db } } of servers) {
    const { tx } = db
    db.tx = <R>(...asked: Parameters<typeof tx<R>>) => tx<R>(...asked).catch((error: unknown) => {
      if ((error as { code?: string }).code === '40P01') seen.push(String(error))
      throw error
    })
  }
  return seen
}
