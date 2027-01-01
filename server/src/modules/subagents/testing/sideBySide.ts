import assert from 'node:assert/strict'
import type { TestContext } from 'node:test'
import type { Tx } from '../../../platform/index.ts'
import { inThisOrder, untilWaiting } from '../../../platform/testing/index.ts'
import { bench, open, type Bench } from './bench.ts'
import { turnsIn } from '../../runs/testing/turns.ts'
import { createAi } from '../ai.ts'
import { createStore } from '../store.ts'
import { createStillGoes } from '../stillGoes.ts'
import { createWakeUp } from '../wake.ts'

const ROUNDS = 5
const LANES = 4

export type Other = Awaited<ReturnType<typeof open>>

export async function beside(s: Bench): Promise<Other> {
  const other = await open({ database: s.platform.database })
  other.platform.clock.now = s.platform.clock.now
  return other
}

type Its = Pick<Other, 'platform' | 'records' | 'machines' | 'runs'>
const wakeUpOf = ({ platform, records, machines, runs }: Its) => createWakeUp({ platform, ai: createAi({ platform, machines, runs }), store: createStore(platform), records, machines, runs, askAgain: async () => {}, endNotTaken: async () => {}, endOver: async () => {}, mayRead: async () => {} })
export const lookerOf = (its: Its) => wakeUpOf(its).look
export const stillGoesOf = (its: Its) => createStillGoes({ read: wakeUpOf(its).read, runs: its.runs })

const holdOf = ({ platform, me }: Bench, session: string) => (tx: Tx) => createStore(platform).hold(tx, me, session)

export const inOrder = (s: Bench, session: string, jobs: ReadonlyArray<() => Promise<unknown>>) => inThisOrder(s.platform, holdOf(s, session), jobs)

export async function beforeItLooks<T>(s: Bench, session: string, act: () => Promise<T>, meanwhile: () => Promise<unknown>): Promise<T> {
  const acting: Promise<T>[] = []
  await s.platform.db.tx(async tx => {
    await holdOf(s, session)(tx)
    acting.push(act())
    await untilWaiting(s.platform, 1)
    await meanwhile()
  })
  return acting[0]!
}

const HOLDS = `select 1 from pg_locks where locktype = 'advisory' and granted and pid = pg_backend_pid()
  and ((classid::int8 << 32) | objid::int8) = hashtextextended('subagents:' || $1 || ':' || $2, 0)`

type IsIt = (tx: Tx) => Promise<boolean>

export const holdsIt = (s: Bench, session: string): IsIt => async tx => (await tx.query(HOLDS, [s.me, session])).rows.length > 0

export async function writesTurn(s: Bench, session: string): Promise<IsIt> {
  const { length } = await turnsIn(s.platform.db, s.me, session)
  return async tx => (await turnsIn(tx, s.me, session)).length > length
}

export async function firstThen<A, B>({ platform }: Pick<Other, 'platform'>, isIt: IsIt, first: () => Promise<A>, second: () => Promise<B>): Promise<[A, B]> {
  const { db } = platform
  const { tx } = db
  const seconds: Promise<B>[] = []
  db.tx = async <R>(...[work, ...more]: Parameters<typeof tx<R>>) => tx<R>(async held => {
    const answer = await work(held)
    if (!seconds.length && await isIt(held)) {
      seconds.push(second())
      await Promise.race([...seconds, untilWaiting(platform, 1)])
    }
    return answer
  }, ...more)
  try {
    const answer = await first()
    assert.ok(seconds[0], 'the first one never wrote')
    return [answer, await seconds[0]]
  } finally {
    db.tx = tx
  }
}

export async function meetAtWrite<A, B>({ platform }: Pick<Other, 'platform'>, writes: RegExp, first: () => Promise<A>, second: () => Promise<B>): Promise<[A, B]> {
  const { db } = platform
  const { tx } = db
  const seconds: Promise<B>[] = []
  db.tx = async <R>(...[work, ...more]: Parameters<typeof tx<R>>) => tx<R>(async held => {
    const query = held.query.bind(held)
    held.query = (async (sql: string, values?: unknown[]) => {
      const result = await query(sql, values)
      if (!seconds.length && writes.test(String(sql))) {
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

export async function meetAtQuery<A>({ platform }: Pick<Other, 'platform'>, [from, to]: readonly [RegExp, RegExp], nth: number, first: () => Promise<A>, second: () => Promise<unknown>): Promise<{ answer: A; isMet: boolean; wasFirst: boolean }> {
  const { db } = platform
  const { tx } = db
  let [at, isOver, isDone, wasFirst] = [-1, false, false, false]
  let other: Promise<unknown> | undefined
  db.tx = async <R>(...[work, ...more]: Parameters<typeof tx<R>>) => tx<R>(async held => {
    const query = held.query.bind(held)
    held.query = (async (sql: string, values?: unknown[]) => {
      if (to.test(String(sql))) isOver = true
      const result = await query(sql, values)
      if (at >= 0 || from.test(String(sql))) at++
      if (!other && !isOver && at === nth) {
        other = (async () => {
          await second()
          isDone = true
        })()
        await Promise.race([other, untilWaiting(platform, 1)])
        wasFirst = isDone
      }
      return result
    }) as typeof held.query
    return work(held)
  }, ...more)
  try {
    const answer = await first()
    await other
    return { answer, isMet: !!other, wasFirst }
  } finally {
    db.tx = tx
  }
}

export async function meetAtEvery(meets: (nth: number) => Promise<{ isMet: boolean; wasFirst: boolean; said: number }>): Promise<{ wasFirst: boolean; said: number }[]> {
  const all = await Promise.all([0, 1].map(async start => {
    const found: { wasFirst: boolean; said: number }[] = []
    for (let nth = start; ; nth += 2) {
      const one = await meets(nth)
      if (!one.isMet) return found
      found.push({ wasFirst: one.wasFirst, said: one.said })
    }
  }))
  return all.flat()
}

export function deadlocksIn(...servers: readonly Pick<Other, 'platform'>[]): string[] {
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

export async function sideBySide<Want extends string>(t: TestContext, wants: readonly Want[], round: (s: Bench, other: Other, want: Want) => Promise<Want>) {
  await Promise.all(Array.from({ length: LANES }, async () => {
    const s = await bench()
    const other = await beside(s)
    t.after(() => other.platform.close())
    for (let i = 0; i < ROUNDS; i++) for (const want of wants) assert.equal(await round(s, other, want), want)
  }))
}

export const settle = async (s: Bench, other: Other) => {
  for (let i = 0; i < 3; i++) await Promise.all([s.drain(), other.platform.outbox.drain()])
}

export const clear = async (s: Bench, session: string) => {
  for (const { id, state } of await turnsIn(s.platform.db, s.me, session)) if (state === 'queued' || state === 'running') await s.runs.stop(s.me, id)
  await s.poll(s.desk)
}

export function beforeQuery({ platform: { db } }: Pick<Other, 'platform'>, when: RegExp, act: () => Promise<unknown>): () => number {
  const { tx } = db
  let times = 0
  db.tx = <R>(...[work, ...more]: Parameters<typeof tx<R>>) => tx<R>(held => {
    const query = held.query.bind(held)
    held.query = (async (sql: string, values?: unknown[]) => {
      if (!times && when.test(String(sql))) {
        times++
        await act()
      }
      return query(sql, values)
    }) as typeof held.query
    return work(held)
  }, ...more)
  return () => times
}
