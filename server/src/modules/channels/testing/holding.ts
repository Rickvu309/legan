import assert from 'node:assert/strict'
import type { TestContext } from 'node:test'
import { setTimeout as sleep } from 'node:timers/promises'
import type { Platform, Tx } from '../../../platform/index.ts'
import type { WorkspaceHandle } from '../../workspace/index.ts'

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

async function untilWaiting({ db }: Pick<Platform, 'db'>, jobs: number): Promise<void> {
  const waiting = async () => (await db.query("select 1 from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'")).rowCount
  for (let tries = 0; (await waiting()) < jobs; tries++) {
    assert.ok(tries < 500, `${jobs} did not wait`)
    await sleep(10)
  }
}

export function whilePlaced({ platform, records }: { platform: Pick<Platform, 'db'>; records: Pick<WorkspaceHandle, 'createIssue'> }, act: () => Promise<unknown>, ends: 'well' | 'badly' = 'well'): void {
  const { db } = platform
  const { tx } = db
  const { createIssue } = records
  let going: Promise<unknown> | undefined
  db.tx = async fn => {
    const isLater = going !== undefined
    try {
      return await tx.call(db, fn) as Awaited<ReturnType<typeof fn>>
    } finally {
      if (!isLater && going) {
        db.tx = tx
        await going
      }
    }
  }
  records.createIssue = async (...args) => {
    records.createIssue = createIssue
    going = act()
    await Promise.race([going, untilWaiting(platform, 1)])
    if (ends === 'badly') throw new Error('No answer.')
    return createIssue(...args)
  }
}

export const failsOnce = ({ records }: { records: Pick<WorkspaceHandle, 'createIssue'> }) => {
  const { createIssue } = records
  records.createIssue = async () => {
    records.createIssue = createIssue
    throw new Error('No answer.')
  }
}
