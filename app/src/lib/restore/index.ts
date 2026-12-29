export function restoreOne<T>(before: readonly T[], removed: T, current: T[], key: (item: T) => string): T[] {
  const id = key(removed)
  if (current.some(item => key(item) === id)) return current
  const index = before.findIndex(item => key(item) === id)
  if (index < 0) return current
  const next = before[index + 1]
  const right = next === undefined ? -1 : current.findIndex(item => key(item) === key(next))
  if (right >= 0) return current.toSpliced(right, 0, removed)
  const previous = before[index - 1]
  const left = previous === undefined ? -1 : current.findIndex(item => key(item) === key(previous))
  return current.toSpliced(left >= 0 ? left + 1 : current.length, 0, removed)
}
