function position(order: string[], id: string, current: string[]): number {
  const index = order.indexOf(id)
  const positions = new Map(current.map((key, i) => [key, i]))
  for (const key of order.slice(index + 1)) {
    const right = positions.get(key)
    if (right !== undefined) return right
  }
  for (const key of order.slice(0, index).reverse()) {
    const left = positions.get(key)
    if (left !== undefined) return left + 1
  }
  return current.length
}

export function removals<T>(key: (item: T) => string, prepare?: (item: T, current: T[]) => T) {
  const open = new Map<string, Set<{ id: string; order: string[] }>>()
  return (list: string, before: T[], removed: T) => {
    const id = key(removed)
    const order = before.map(key)
    for (const prior of open.get(list) ?? []) {
      if (!order.includes(prior.id)) order.splice(position(prior.order, prior.id, order), 0, prior.id)
    }
    const entry = { id, order }
    return {
      onShow() {
        const notices = open.get(list) ?? new Set<typeof entry>()
        open.set(list, notices)
        notices.add(entry)
        return () => {
          notices.delete(entry)
          if (!notices.size) open.delete(list)
        }
      },
      restore(current: T[]): T[] {
        const ids = current.map(key)
        if (!order.includes(id) || ids.includes(id)) return current
        return current.toSpliced(position(order, id, ids), 0, prepare ? prepare(removed, current) : removed)
      },
    }
  }
}
