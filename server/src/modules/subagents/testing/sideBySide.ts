import assert from 'node:assert/strict'
import type { TestContext } from 'node:test'
import { bench, open, type Bench } from './bench.ts'
import { turnsIn } from '../../runs/testing/turns.ts'
import { createStore } from '../store.ts'
import { createWakeUp } from '../wake.ts'

const ROUNDS = 40
const LANES = 4

export type Other = Awaited<ReturnType<typeof open>>

export async function beside(s: Bench): Promise<Other> {
  const other = await open({ database: s.platform.database })
  other.platform.clock.now = s.platform.clock.now
  return other
}

export const lookerOf = ({ platform, records, machines, runs }: Pick<Other, 'platform' | 'records' | 'machines' | 'runs'>) => createWakeUp({ platform, store: createStore(platform), records, machines, runs }).look

export async function sideBySide(t: TestContext, round: (s: Bench, other: Other, i: number) => Promise<string>, wants: readonly string[]) {
  const seen: Record<string, number> = {}
  await Promise.all(Array.from({ length: LANES }, async (_, lane) => {
    const s = await bench()
    const other = await beside(s)
    t.after(() => other.platform.close())
    for (let i = lane; i < ROUNDS; i += LANES) {
      const what = await round(s, other, i)
      seen[what] = (seen[what] ?? 0) + 1
    }
  }))
  t.diagnostic(JSON.stringify(seen))
  for (const want of wants) assert.ok(seen[want], `${want} was never seen: ${JSON.stringify(seen)}`)
}

export const settle = async (s: Bench, other: Other) => {
  for (let i = 0; i < 3; i++) await Promise.all([s.drain(), other.platform.outbox.drain()])
}

export const clear = async (s: Bench, session: string) => {
  for (const { id, state } of await turnsIn(s.platform.db, s.me, session)) if (state === 'queued' || state === 'running') await s.runs.stop(s.me, id)
  await s.poll(s.desk)
}
