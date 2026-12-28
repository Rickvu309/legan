import { byId } from '../../kit/byId.ts'
import { byPlace } from '../../kit/fields.ts'

export type Placed = { id: string; key: string; section: string; parent?: string | null; order?: number; archivedAt?: string | null }

export type Branch<T extends Placed = Placed> = { id: string; record: T; children: Branch<T>[] }

export type PlacedSection<T extends Placed = Placed> = { id: string; items: Branch<T>[] }

export type Move = { id: string; section: string; parent: string | null; before: string | null }

export type PlaceFields = { parent?: string | null; section?: string; order?: number }

export type PlacePatch = { id: string; fields: PlaceFields }

function placesOf<T extends Placed>(records: readonly T[]) {
  const live = records.filter(one => !one.archivedAt)
  const byId = new Map(live.map(one => [one.id, one]))
  const up = (one: T | undefined) => one?.parent == null ? undefined : byId.get(one.parent)
  const circles = (one: T) => {
    const seen = new Set<T>()
    for (let at = up(one); at && !seen.has(at); at = up(at)) {
      if (at === one) return true
      seen.add(at)
    }
    return false
  }
  const under = new Map<string | null, T[]>()
  const holders = new Map<string, string | null>()
  for (const one of live) {
    const parent = up(one)
    const holder = parent && !circles(parent) ? parent.id : null
    holders.set(one.id, holder)
    const group = under.get(holder)
    if (group) group.push(one)
    else under.set(holder, [one])
  }
  for (const group of under.values()) group.sort(byPlace)
  const within = (id: string): T[] => (under.get(id) ?? []).flatMap(one => [one, ...within(one.id)])
  return { byId, holders, within, childrenOf: (id: string | null) => under.get(id) ?? [] }
}

export function holdersOf<T extends Placed>(records: readonly T[], id: string): T[] {
  const { byId, holders } = placesOf(records)
  const above: T[] = []
  for (let at = holders.get(id); at; at = holders.get(at)) above.unshift(byId.get(at)!)
  return above
}

export function placeInSections<T extends Placed>(records: readonly T[], sections: readonly string[]): PlacedSection<T>[] {
  const { childrenOf } = placesOf(records)
  const branch = (record: T): Branch<T> => ({ id: record.id, record, children: childrenOf(record.id).map(branch) })
  const home = (one: T) => sections.includes(one.section) ? one.section : sections.at(-1)
  return sections.map(id => ({ id, items: childrenOf(null).filter(one => home(one) === id).map(branch) }))
}

export function treeOrder(sections: readonly { items: readonly { id: string; children?: readonly Branch[] }[] }[]): string[] {
  const ids = (items: readonly { id: string; children?: readonly Branch[] }[]): string[] => items.flatMap(item => [item.id, ...ids(item.children ?? [])])
  return sections.flatMap(section => ids(section.items))
}

export function inTreeOrder<T extends { id: string }>(sections: Parameters<typeof treeOrder>[0], records: readonly T[]): T[] {
  const known = byId(records)
  return treeOrder(sections).flatMap(id => known.get(id) ?? [])
}

function orderBetween(before: Placed | undefined, after: Placed | undefined): number | null {
  if (!before) return after ? after.order === undefined ? null : after.order - 1 : 1
  if (before.order === undefined) return null
  if (after?.order === undefined) return before.order + 1
  const middle = (before.order + after.order) / 2
  return middle > before.order && middle < after.order ? middle : null
}

export function endOrder(records: readonly Placed[], section: string, parent: string | null): number | undefined {
  const siblings = placesOf(records).childrenOf(parent).filter(one => parent !== null || one.section === section)
  return orderBetween(siblings.at(-1), undefined) ?? undefined
}

export function moved(records: readonly Placed[], { id, section, parent, before }: Move): PlacePatch[] {
  const { byId, holders, within, childrenOf } = placesOf(records)
  const one = byId.get(id)
  const inside = within(id)
  if (!one || before === id || parent === id || (parent !== null && !byId.has(parent)) || inside.some(child => child.id === parent)) return []

  const group = childrenOf(parent).filter(other => parent !== null || other.section === section)
  const rest = group.filter(other => other !== one)
  const at = before === null ? rest.length : rest.findIndex(other => other.id === before)
  if (at < 0 || group.indexOf(one) === at) return []

  const patches = new Map<string, PlaceFields>()
  const set = (record: Placed, fields: PlaceFields) => {
    const changes = Object.fromEntries(Object.entries(fields).filter(([field, value]) => record[field as keyof PlaceFields] !== value))
    if (Object.keys(changes).length) patches.set(record.id, { ...patches.get(record.id), ...changes })
  }

  const order = orderBetween(rest[at - 1], rest[at])
  set(one, { ...((one.parent ?? null) !== parent && { parent }), section, ...(order !== null && { order }) })
  if (order === null) rest.toSpliced(at, 0, one).forEach((other, i) => set(other, { order: i + 1 }))
  for (const child of inside) set(child, { section })
  for (let holder = parent; holder !== null; holder = holders.get(holder) ?? null) {
    const record = byId.get(holder)!
    if (holders.get(holder) === null && record.parent != null && byId.has(record.parent)) set(record, { parent: null })
  }
  return [...patches].map(([key, fields]) => ({ id: key, fields }))
}

export type Spot = Move & { after: string | null }

export function placeOf(sections: readonly PlacedSection[], id: string): Spot | null {
  const find = (items: readonly Branch[], section: string, parent: string | null): Spot | null => {
    const at = items.findIndex(item => item.id === id)
    if (at >= 0) return { id, section, parent, before: items[at + 1]?.id ?? null, after: items[at - 1]?.id ?? null }
    for (const item of items) {
      const found = find(item.children, section, item.id)
      if (found) return found
    }
    return null
  }
  for (const section of sections) {
    const found = find(section.items, section.id, null)
    if (found) return found
  }
  return null
}

export function patched<T extends Placed>(records: readonly T[], patches: readonly PlacePatch[]): T[] {
  const fields = new Map(patches.map(patch => [patch.id, patch.fields]))
  return records.map(record => ({ ...record, ...fields.get(record.id) }))
}
