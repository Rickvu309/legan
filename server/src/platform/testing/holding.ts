import assert from 'node:assert/strict'
import { setTimeout as sleep } from 'node:timers/promises'
import type { Tx } from '../db.ts'
import type { Platform } from '../module.ts'

export async function untilWaiting({ db }: Pick<Platform, 'db'>, jobs: number): Promise<void> {
  const waiting = async () => Number((await db.query<{ n: string }>("select count(*) as n from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'")).rows[0]?.n)
  for (let tries = 0; (await waiting()) < jobs; tries++) {
    assert.ok(tries < 500, `job ${jobs} did not wait`)
    await sleep(10)
  }
}

export async function inThisOrder(platform: Pick<Platform, 'db'>, hold: (tx: Tx) => Promise<unknown>, jobs: ReadonlyArray<() => Promise<unknown>>): Promise<unknown[]> {
  const running: Promise<unknown>[] = []
  await platform.db.tx(async tx => {
    await hold(tx)
    for (const job of jobs) {
      running.push(job())
      await untilWaiting(platform, running.length)
    }
  })
  return Promise.all(running)
}
