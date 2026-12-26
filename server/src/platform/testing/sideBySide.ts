import type { TestContext } from 'node:test'
import type { Platform, Tx } from '../index.ts'

export function sideBySide(t: TestContext, { db }: Pick<Platform, 'db'>): string[] {
  const tx = db.tx.bind(db)
  const found: string[] = []
  t.mock.method(db, 'tx', <T>(fn: (tx: Tx) => Promise<T>): Promise<T> => tx(inside => {
    const running = new Set<{ sql: string }>()
    return fn({
      ...inside,
      async query<R extends Record<string, unknown>>(sql: string, params?: readonly unknown[]) {
        const asked = { sql: sql.replace(/\s+/g, ' ').slice(0, 120) }
        if (running.size) found.push(`${asked.sql} started during ${[...running].map(one => one.sql).join(' and ')}`)
        running.add(asked)
        try {
          return await inside.query<R>(sql, params)
        } finally {
          running.delete(asked)
        }
      },
    })
  }))
  return found
}
