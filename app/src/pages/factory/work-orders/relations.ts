import type { WorkOrder } from '../../../../../shared/index.ts'

type Linked = Pick<WorkOrder, 'id' | 'key' | 'parent' | 'blockedBy'>

function reaches(orders: ReadonlyMap<string, Linked>, from: string, to: string, next: (one: Linked) => readonly string[]): boolean {
  const seen = new Set<string>()
  const waiting = [from]
  for (let id = waiting.pop(); id !== undefined; id = waiting.pop()) {
    if (id === to) return true
    if (seen.has(id)) continue
    seen.add(id)
    const one = orders.get(id)
    if (one) waiting.push(...next(one))
  }
  return false
}

const parentOf = (one: Linked): readonly string[] => one.parent ? [one.parent] : []
const blockersOf = (one: Linked): readonly string[] => one.blockedBy ?? []

const mapOf = (orders: readonly Linked[]): Map<string, Linked> => new Map(orders.map(one => [one.id, one]))

export const canBeParent = (orders: readonly Linked[], child: string): (parent: string) => boolean => {
  const map = mapOf(orders)
  return parent => !reaches(map, parent, child, parentOf)
}

export const canBlock = (orders: readonly Linked[], waiting: string): (blocker: string) => boolean => {
  const map = mapOf(orders)
  return blocker => !reaches(map, blocker, waiting, blockersOf)
}

export function linkProblem(orders: readonly Linked[], order: Linked, { parent, blockedBy }: { parent?: string | null; blockedBy?: readonly string[] }): string | null {
  if (parent && !canBeParent(orders, order.id)(parent)) return parent === order.id ? `${order.key} can’t be its own parent.` : `That work order already sits under ${order.key}. Choose another parent.`
  const added = (blockedBy ?? []).filter(id => !order.blockedBy?.includes(id))
  const loop = added.find(id => !canBlock(orders, order.id)(id))
  if (!loop) return null
  return loop === order.id ? `${order.key} can’t block itself.` : `That work order already waits for ${order.key}, so both would wait forever. Choose another one.`
}
