import type { AccountId, Queryable, RunId, Tx } from '../../platform/index.ts'
import type { WorkDelivery } from '../../../../shared/index.ts'

const MINUTE = 60_000
const DAY = 24 * 60 * MINUTE
export const SOON_MS = 5 * MINUTE
export const LATER_MS = 30 * MINUTE
export const FIRST_MS = MINUTE / 2
const FRESH_MS = 25_000
export const LOOKS_A_MINUTE = 10
const SOON_FOR_MS = DAY
const ASKED_FOR_MS = 14 * DAY
const LONGEST_MS = 6 * 60 * MINUTE

export type Pull = { order_id: string; delivery: string; machine: string; asked_at: Date | null; seen_at: Date | null; next_at: Date | null; soon_until: Date; until: Date; run: RunId | null; misses: number }

const plus = (at: Date, ms: number): Date => new Date(at.getTime() + ms)

export async function pullOf(tx: Tx, accountId: AccountId, order: string): Promise<Pull | null> {
  const { rows } = await tx.query<Pull>('select * from factory_pulls where account_id = $1 and order_id = $2 for update', [accountId, order])
  return rows[0] ?? null
}

export async function follow(tx: Tx, accountId: AccountId, now: Date, { order, id, endedAt }: Pick<WorkDelivery, 'order' | 'id' | 'endedAt'>, machine: string): Promise<Pull> {
  const from = endedAt ? new Date(endedAt) : now
  const { rows } = await tx.query<Pull>(
    `insert into factory_pulls (account_id, order_id, delivery, machine, soon_until, until) values ($1, $2, $3, $4, $5, $6)
     on conflict (account_id, order_id) do update set seen_at = case when factory_pulls.delivery = excluded.delivery then factory_pulls.seen_at end, delivery = excluded.delivery, machine = excluded.machine, until = excluded.until,
       soon_until = case when factory_pulls.delivery = excluded.delivery then greatest(factory_pulls.soon_until, excluded.soon_until) else excluded.soon_until end
     returning *`,
    [accountId, order, id, machine, plus(from, SOON_FOR_MS), plus(from, ASKED_FOR_MS)],
  )
  return rows[0]!
}

export async function plan(tx: Tx, accountId: AccountId, now: Date, pull: Pull, every: number, change: { run: RunId | null; misses: number }): Promise<void> {
  const next = plus(now, change.misses ? Math.min(Math.max(every, SOON_MS) * 2 ** change.misses, LONGEST_MS) : every)
  await tx.query('update factory_pulls set asked_at = $3, next_at = $4, run = $5, misses = $6 where account_id = $1 and order_id = $2', [accountId, pull.order_id, now, next < pull.until ? next : pull.until, change.run, change.misses])
}

export async function othersAsked(tx: Tx, accountId: AccountId, order: string, now: Date): Promise<number> {
  const { rows } = await tx.query<{ count: number }>('select count(*)::int as count from factory_pulls where account_id = $1 and order_id <> $2 and asked_at > $3', [accountId, order, plus(now, -MINUTE)])
  return rows[0]!.count
}

export const freshFor = (others: number, misses: number): number => Math.min(Math.max(FRESH_MS, (others + 1) * MINUTE / LOOKS_A_MINUTE) * 2 ** misses, LATER_MS)

export const keepSeen = async (tx: Tx, accountId: AccountId, order: string, at: string): Promise<unknown> =>
  tx.query('update factory_pulls set seen_at = $3 where account_id = $1 and order_id = $2', [accountId, order, at])

export const postpone = async (q: Queryable, accountId: AccountId, order: string, now: Date, ms: number): Promise<unknown> =>
  q.query('update factory_pulls set next_at = $3 where account_id = $1 and order_id = $2 and next_at is not null', [accountId, order, plus(now, ms)])

export const letGo = async (q: Queryable, accountId: AccountId, order: string, run: RunId): Promise<unknown> =>
  q.query('update factory_pulls set run = null where account_id = $1 and order_id = $2 and run = $3', [accountId, order, run])

export const finish = async (q: Queryable, accountId: AccountId, order: string): Promise<unknown> =>
  q.query('update factory_pulls set next_at = null, run = null where account_id = $1 and order_id = $2', [accountId, order])

export async function waitedFor(tx: Tx, accountId: AccountId, now: Date, orders: readonly string[]): Promise<void> {
  if (!orders.length) return
  await tx.query(
    `update factory_pulls set soon_until = $3, next_at = case when misses = 0 then least(next_at, greatest(asked_at + $4 * interval '1 millisecond', $5)) else next_at end
     where account_id = $1 and order_id = any($2) and next_at is not null`,
    [accountId, orders, plus(now, SOON_FOR_MS), SOON_MS, now],
  )
}
