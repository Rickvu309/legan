const kept = new WeakMap<readonly { id: string }[], Map<string, { id: string }>>()

export function byId<T extends { id: string }>(list: readonly T[]): ReadonlyMap<string, T> {
  const known = kept.get(list)
  if (known) return known as Map<string, T>
  const made = new Map(list.map(one => [one.id, one]))
  kept.set(list, made)
  return made
}
