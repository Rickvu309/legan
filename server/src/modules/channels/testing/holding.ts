import type { TestContext } from 'node:test'
import type { Platform, Tx } from '../../../platform/index.ts'

export { inThisOrder, untilWaiting } from '../../../platform/testing/index.ts'

export function answerLost(t: TestContext, { db }: Pick<Platform, 'db'>, saving: RegExp): () => number {
  const tx = db.tx.bind(db)
  let lost = 0
  t.mock.method(db, 'tx', async <T>(fn: (tx: Tx) => Promise<T>): Promise<T> => {
    let saves = false
    const done = await tx(inside => fn({
      ...inside,
      async query<R extends Record<string, unknown>>(sql: string, params?: readonly unknown[]) {
        const result = await inside.query<R>(sql, params)
        saves ||= saving.test(sql) && result.rowCount > 0
        return result
      },
    }))
    if (!saves) return done
    lost++
    throw new Error('Connection terminated unexpectedly')
  })
  return () => lost
}
