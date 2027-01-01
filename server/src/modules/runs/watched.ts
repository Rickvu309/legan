import type { SourceKind } from './latest.ts'

const WATCHED = 'watched'

export type NotedKinds = Readonly<Record<string, readonly (SourceKind | typeof WATCHED)[]>>
type Noted = { given: readonly string[]; kinds: NotedKinds | null }
type Added = { ids: readonly string[]; watched: ReadonlySet<string>; kinds?: Readonly<Record<string, readonly SourceKind[]>> }

export const isWatched = (kinds: NotedKinds | null | undefined, id: string): boolean => !!kinds?.[id]?.includes(WATCHED)

export const readAs = (kinds: NotedKinds | null | undefined, id: string): SourceKind[] | undefined =>
  kinds?.[id]?.filter((kind): kind is SourceKind => kind !== WATCHED)

export function onlyWatched(rows: readonly (Noted & { read: readonly string[] })[]): Set<string> {
  const had = new Set(rows.flatMap(({ given, kinds, read }) => [...read, ...given.filter(id => !isWatched(kinds, id))]))
  return new Set(rows.flatMap(({ given }) => given.filter(id => !had.has(id))))
}

export function notedWith({ given, kinds }: Noted, { ids, watched, kinds: found = {} }: Added): NotedKinds | null {
  const before = new Set(given)
  const changed = new Map(Object.entries(kinds ?? {}))
  for (const id of ids) {
    if (watched.has(id)) {
      if (!before.has(id)) changed.set(id, [...(readAs(kinds, id) ?? found[id] ?? []), WATCHED])
      continue
    }
    const known = readAs(kinds, id)
    const as = known?.length ? known : found[id]
    if (as) changed.set(id, as)
    else changed.delete(id)
  }
  return changed.size || kinds ? Object.fromEntries(changed) : null
}
