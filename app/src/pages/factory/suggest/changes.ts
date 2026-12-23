import { contentMark } from '../mark.ts'

type Item = { id: string }
type Part = { title: string; body: readonly Item[]; criteria: readonly Item[] }
type ItemChange = { before: Item | null; after: Item | null; follows: string | null }
type Change = { id: string } & ({ part: 'title'; before: string; after: string } | ({ part: 'body' | 'criteria' } & ItemChange))

export type Fit = 'fits' | 'done' | 'stale'

const contentOf = (item: Item): string => contentMark({ ...item, id: null, by: null })

export const sameItem = (a: Item, b: Item): boolean => contentOf(a) === contentOf(b)

function whereIs(items: readonly Item[], wanted: Item): number {
  const at = items.findIndex(item => item.id === wanted.id)
  if (at >= 0) return at
  const alike = items.flatMap((item, i) => (sameItem(item, wanted) ? [i] : []))
  return alike.length === 1 ? (alike[0] ?? -1) : -1
}

function placeAfter(items: readonly Item[], follows: string | null, beside: readonly Change[]): number {
  let wanted = follows
  const seen = new Set<string>()
  while (wanted !== null && !seen.has(wanted)) {
    seen.add(wanted)
    const at = items.findIndex(item => item.id === wanted)
    if (at >= 0) return at + 1
    const added = beside.find(change => change.part !== 'title' && !change.before && change.after?.id === wanted)
    if (!added || added.part === 'title') return -1
    wanted = added.follows
  }
  return wanted === null ? 0 : -1
}

function applyItem(items: readonly Item[], { before, after, follows }: ItemChange, beside: readonly Change[]): { fit: Fit; items: readonly Item[] } {
  const left = (fit: Fit) => ({ fit, items })
  if (!before) {
    if (!after || items.some(item => item.id === after.id)) return left('done')
    const at = placeAfter(items, follows, beside)
    return at < 0 ? left('stale') : { fit: 'fits', items: items.toSpliced(at, 0, after) }
  }
  const at = whereIs(items, before)
  const now = items[at]
  if (!now) return left(after ? 'stale' : 'done')
  if (after && sameItem(now, after)) return left('done')
  if (!sameItem(now, before)) return left('stale')
  return { fit: 'fits', items: after ? items.with(at, { ...after, id: now.id }) : items.toSpliced(at, 1) }
}

export function applyChange<T extends Part>(value: T, change: Change, beside: readonly Change[] = []): { fit: Fit; value: T } {
  if (change.part === 'title') {
    const now = value.title.trim()
    if (now === change.after.trim()) return { fit: 'done', value }
    return now === change.before.trim() ? { fit: 'fits', value: { ...value, title: change.after } } : { fit: 'stale', value }
  }
  const { fit, items } = applyItem(value[change.part], change, beside.filter(other => other.part === change.part))
  return { fit, value: fit === 'fits' ? { ...value, [change.part]: items } : value }
}
