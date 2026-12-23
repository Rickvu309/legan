import type { Plan } from './ComposePlan.tsx'

type Named = readonly { id: string }[]

export type Known = { phases: Named; people: Named; labels: Named; orders: Named }

const has = (list: Named, id: string): boolean => list.some(one => one.id === id)

export function fitting({ phase, assignee, labels, parent, blockedBy }: Plan, known: Known): Partial<Plan> | null {
  const kept = labels.filter(id => has(known.labels, id))
  const blockers = blockedBy.filter(id => has(known.orders, id))
  const change: Partial<Plan> = {
    ...(phase && !has(known.phases, phase) && { phase: null }),
    ...(assignee && !has(known.people, assignee) && { assignee: null }),
    ...(kept.length < labels.length && { labels: kept }),
    ...(parent && !has(known.orders, parent) && { parent: null }),
    ...(blockers.length < blockedBy.length && { blockedBy: blockers }),
  }
  return Object.keys(change).length ? change : null
}

export const planned = ({ phase, priority, assignee, labels, type, parent, blockedBy }: Plan): Partial<Plan> => ({
  ...(phase && { phase }),
  ...(priority && priority !== 'none' && { priority }),
  ...(assignee && { assignee }),
  ...(labels.length && { labels }),
  ...(type && { type }),
  ...(parent && { parent }),
  ...(blockedBy.length && { blockedBy }),
})
