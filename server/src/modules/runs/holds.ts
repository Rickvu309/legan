import type { WorkSpec } from '../../../../shared/index.ts'
import type { AccountId, Platform, Queryable, RunId, Tx } from '../../platform/index.ts'
import type { Waiting } from './store.ts'

export type WaitingBuild = { run: RunId; order: string; attempt: number; account: string }
export type LimitedBuild = WaitingBuild & { endedAt: Date; resetsAt: string | null }
export type BuildHold = (q: Queryable, accountId: AccountId, builds: { waiting: readonly WaitingBuild[]; limited: readonly LimitedBuild[] }) => Promise<ReadonlyMap<RunId, string>>

export type Holds = ReadonlyMap<RunId, Waiting | null>

const LIMITED_FOR_MS = 10 * 60_000
const ANSWER_MS = 2000
const SAID_EVERY_MS = 60_000
const REST_MS = 10_000
const NONE: Holds = new Map()

type Build = { id: RunId; work: Extract<WorkSpec, { action: 'build' }> }

const WAITING = `select id, work from runs_runs where account_id = $1 and state = 'queued' and claimed_at is null and work->>'action' = 'build' order by n`

export const LIMITED = `select id, work, ended_at, plan_limit->>'resetsAt' as resets_at from runs_runs
  where account_id = $1 and ended_at > $2 and state = 'failed' and reason = 'plan_limit' and work->>'action' = 'build' order by ended_at`

async function inTime<T>(tx: Tx, ask: (q: Queryable) => Promise<T>): Promise<T> {
  const endsAt = performance.now() + ANSWER_MS
  let isOver = false
  const left = () => {
    const ms = Math.ceil(endsAt - performance.now())
    if (isOver || ms <= 0) throw new Error('The question is over.')
    return ms
  }
  let last: Promise<unknown> = Promise.resolve()
  const q: Queryable = {
    query(sql, params) {
      const answer = last.then(async () => {
        await tx.query(`set local statement_timeout = ${left()}`)
        left()
        return tx.query(sql, params) as never
      })
      last = answer.catch(() => {})
      return answer
    },
  }
  const { promise: timeIsUp, reject } = Promise.withResolvers<never>()
  const timer = setTimeout(reject, ANSWER_MS, new Error('The question took too long.'))
  try {
    return await Promise.race([ask(q), timeIsUp])
  } finally {
    clearTimeout(timer)
    isOver = true
    await last
  }
}

const buildOf = ({ id, work }: Build): WaitingBuild => ({ run: id, order: work.order, attempt: work.attempt, account: work.account })

export function createHolds({ db, clock, log }: Pick<Platform, 'db' | 'clock' | 'log'>, rules: { buildHold: BuildHold | null }) {
  const saidAt = new Map<AccountId, number>()
  const failedAt = new Map<AccountId, number>()

  const isWithin = (at: number, ms: number): boolean => Math.abs(clock.now().getTime() - at) < ms

  function rests(accountId: AccountId): boolean {
    for (const [account, at] of failedAt) if (!isWithin(at, REST_MS)) failedAt.delete(account)
    return failedAt.has(accountId)
  }

  function say(accountId: AccountId, builds: number, error: unknown) {
    for (const [account, at] of saidAt) if (!isWithin(at, SAID_EVERY_MS)) saidAt.delete(account)
    if (saidAt.has(accountId)) return
    saidAt.set(accountId, clock.now().getTime())
    log.warn('runs.build_hold_failed', { accountId, builds, error })
  }

  async function ask(tx: Tx, accountId: AccountId, hold: BuildHold): Promise<Holds> {
    const waiting = (await tx.query<Build>(WAITING, [accountId])).rows.map(buildOf)
    if (!waiting.length) return NONE
    const unanswered = new Map(waiting.map(({ run }) => [run, null]))
    if (rests(accountId)) return unanswered
    await tx.query('savepoint build_hold')
    try {
      const held = await inTime(tx, async q => {
        const { rows } = await q.query<Build & { ended_at: Date; resets_at: string | null }>(LIMITED, [accountId, new Date(clock.now().getTime() - LIMITED_FOR_MS)])
        return hold(q, accountId, { waiting, limited: rows.map(row => ({ ...buildOf(row), endedAt: row.ended_at, resetsAt: row.resets_at })) })
      })
      return new Map(waiting.flatMap(({ run }) => {
        const text = held.get(run)
        return text === undefined ? [] : [[run, { cause: 'plan_limit', text }]]
      }))
    } catch (error) {
      failedAt.set(accountId, clock.now().getTime())
      say(accountId, waiting.length, error)
      return unanswered
    } finally {
      await tx.query('rollback to savepoint build_hold')
    }
  }

  return {
    async forRequest(tx: Tx, accountId: AccountId): Promise<Holds> {
      return rules.buildHold ? ask(tx, accountId, rules.buildHold) : NONE
    },
    async forSweep(accountId: AccountId): Promise<Holds | null> {
      const hold = rules.buildHold
      if (!hold) return NONE
      try {
        return await db.tx(tx => ask(tx, accountId, hold))
      } catch (error) {
        say(accountId, 0, error)
        return null
      }
    },
  }
}
