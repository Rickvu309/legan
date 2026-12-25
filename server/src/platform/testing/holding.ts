import assert from 'node:assert/strict'
import { setTimeout as sleep } from 'node:timers/promises'
import type { Tx } from '../db.ts'
import type { Platform } from '../module.ts'

export async function inThisOrder({ db }: Pick<Platform, 'db'>, hold: (tx: Tx) => Promise<unknown>, jobs: ReadonlyArray<() => Promise<unknown>>): Promise<unknown[]> {
  const waiting = async () => Number((await db.query<{ n: string }>("select count(*) as n from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'")).rows[0]?.n)
  const running: Promise<unknown>[] = []
  await db.tx(async tx => {
    await hold(tx)
    for (const job of jobs) {
      running.push(job())
      for (let tries = 0; (await waiting()) < running.length; tries++) {
        assert.ok(tries < 500, `job ${running.length} did not wait`)
        await sleep(10)
      }
    }
  })
  return Promise.all(running)
}
