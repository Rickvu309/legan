import type { PlanWindow, PlansLeft } from '../../../../shared/index.ts'
import type { AccountId, Clock, Queryable } from '../../platform/index.ts'
import type { createPlansLeft } from './left.ts'

const WHOLE_PLAN = /^(?:five_hour|seven_day|\d+_minutes)$/

export const isWholePlan = (window: string): boolean => WHOLE_PLAN.test(window)

export type LimitEnd = { source: string; window: string | null; resetsAt: string; at: Date }
export type ReadLimitEnds = (q: Queryable, accountId: AccountId, since: Date) => Promise<readonly LimitEnd[]>
export type Rests = ReadonlyMap<string, string>

export const noLimitEnds: ReadLimitEnds = async () => []

const LIMIT_LASTS_MS = 8 * 24 * 60 * 60_000

type Word = { window: string; reached: boolean; until: string | null; at: number }

const saidOf = ({ window, used, reached, resetsAt, reportedAt }: PlanWindow): Word[] =>
  (reached === undefined && used === 100 ? [] : [{ window, reached: reached === true, until: resetsAt, at: Date.parse(reportedAt) }])

export const fullAsBefore = ({ plans }: PlansLeft, source: string, now: Date): boolean =>
  (plans.find(plan => plan.source === source)?.windows ?? []).some(({ window, used, reached, resetsAt }) => reached === undefined && isWholePlan(window) && used === 100 && resetsAt !== null && Date.parse(resetsAt) > now.getTime())

function restOf(words: readonly Word[], now: Date): string | null {
  const last = new Map<string, Word>()
  for (const word of words) if (isWholePlan(word.window) && word.at >= (last.get(word.window)?.at ?? -Infinity)) last.set(word.window, word)
  const ends = [...last.values()].flatMap(({ reached, until }) => (reached && until !== null && Date.parse(until) > now.getTime() ? [until] : []))
  return ends.toSorted((a, b) => (Date.parse(a) || 0) - (Date.parse(b) || 0)).at(-1) ?? null
}

export function restsFrom({ plans }: PlansLeft, limits: readonly LimitEnd[], now: Date): Rests {
  const words = new Map<string, Word[]>()
  const add = (source: string, more: Word[]) => words.set(source, [...words.get(source) ?? [], ...more])
  for (const { source, window, resetsAt, at } of limits) if (window !== null) add(source, [{ window, reached: true, until: resetsAt, at: at.getTime() }])
  for (const { source, windows } of plans) add(source, windows.flatMap(saidOf))
  return new Map([...words].flatMap(([source, all]) => {
    const until = restOf(all, now)
    return until === null ? [] : [[source, until] as const]
  }))
}

export const createRests = (clock: Clock, plansLeft: ReturnType<typeof createPlansLeft>, limitEnds: ReadLimitEnds) =>
  async (q: Queryable, accountId: AccountId, person: AccountId, plans?: PlansLeft): Promise<Rests> => {
    const now = clock.now()
    const [left, ends] = [plans ?? await plansLeft(accountId, person, undefined, q), await limitEnds(q, accountId, new Date(now.getTime() - LIMIT_LASTS_MS))]
    return restsFrom(left, ends, now)
  }
