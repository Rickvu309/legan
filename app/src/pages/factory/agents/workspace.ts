import type { PullRequest, WorkAttempt, WorkOrder } from '../../../../../shared/index.ts'
import type { HomeFacts } from '../home/home.ts'

export type Built = { order: WorkOrder; attempt: WorkAttempt; result: WorkAttempt }

export type Pull = { order: WorkOrder; pull: PullRequest }

export type Shown = 'review' | 'files' | 'pulls' | 'requirements'

const endOf = ({ attempt }: Built): string => attempt.endedAt ?? attempt.startedAt

const latestOf = <T extends { order: string; n: number }>(list: readonly T[]): Map<string, T> => {
  const latest = new Map<string, T>()
  for (const one of list) if (one.n > (latest.get(one.order)?.n ?? 0)) latest.set(one.order, one)
  return latest
}

export function builtIn({ orders, attempts }: Pick<HomeFacts, 'orders' | 'attempts'>): Built[] {
  const results = latestOf(attempts.filter(one => one.evidence))
  const latest = latestOf(attempts)
  const waits = (one: Built) => Number(one.order.stage === 'review')
  return orders.flatMap(order => {
    const result = results.get(order.id)
    return result ? [{ order, attempt: latest.get(order.id)!, result }] : []
  }).toSorted((a, b) => waits(b) - waits(a) || endOf(b).localeCompare(endOf(a)))
}

export function pullsIn({ orders, deliveries }: Pick<HomeFacts, 'orders' | 'deliveries'>): Pull[] {
  const latest = latestOf(deliveries.filter(one => one.pullRequest))
  return orders.flatMap(order => {
    const pull = latest.get(order.id)?.pullRequest
    return pull ? [{ order, pull }] : []
  }).toSorted((a, b) => Number(b.pull.state === 'open') - Number(a.pull.state === 'open') || b.pull.number - a.pull.number)
}
