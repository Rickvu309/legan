import type { WorkAttempt, WorkOrder } from '../../../../../shared/index.ts'

type Tried = Pick<WorkAttempt, 'id' | 'order' | 'project' | 'n' | 'startedAt' | 'endedAt'> & { evidence: { head: string | null } | null }
type Order = Pick<WorkOrder, 'id' | 'key' | 'title' | 'archivedAt'>

export type Testable = { id: string; order: string; key: string; title: string; n: number }

export const attemptName = ({ key, n }: Pick<Testable, 'key' | 'n'>): string => `${key} attempt ${n}`

export function testableIn(project: string | null, attempts: readonly Tried[], orders: readonly Order[]): Testable[] {
  const byId = new Map(orders.map(one => [one.id, one]))
  return attempts
    .filter(one => one.project === project && !!one.endedAt && !!one.evidence?.head)
    .toSorted((a, b) => b.startedAt.localeCompare(a.startedAt))
    .flatMap(({ id, order: of, n }) => {
      const order = byId.get(of)
      return order && !order.archivedAt ? [{ id, order: order.id, key: order.key, title: order.title, n }] : []
    })
}
