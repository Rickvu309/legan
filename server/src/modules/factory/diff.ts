import type { Block, Criterion } from '../../../../shared/index.ts'
import { sameItem } from './changes.ts'

type Item = Block | Criterion

export type ItemChange<T> = { before: T | null; after: T | null; follows: string | null }

const ALIKE = 0.35

const textOf = (item: Item): string =>
  'text' in item && typeof item.text === 'string' && item.text ? item.text : 'rows' in item ? item.rows.flat().join(' ') : 'ref' in item ? item.ref : ''

const wordsOf = (item: Item): Set<string> => new Set(textOf(item).toLocaleLowerCase().match(/[\p{L}\p{N}]+/gu))

function alike(a: Item, b: Item): number {
  const [one, two] = [wordsOf(a), wordsOf(b)]
  if (!one.size || !two.size) return one.size === two.size ? 1 : 0
  return [...one].filter(word => two.has(word)).length / Math.min(one.size, two.size)
}

const withId = <T extends Item>(item: T, id: string): T => ({ ...item, id })

const typeOf = (item: Item): string => ('type' in item ? item.type : 'criterion')

function common(a: readonly string[], b: readonly string[]): Set<string> {
  const width = b.length + 1
  const best = new Uint32Array((a.length + 1) * width)
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      best[i * width + j] = a[i] === b[j] ? (best[(i + 1) * width + j + 1] ?? 0) + 1 : Math.max(best[(i + 1) * width + j] ?? 0, best[i * width + j + 1] ?? 0)
    }
  }
  const kept = new Set<string>()
  for (let i = 0, j = 0; i < a.length && j < b.length;) {
    if (a[i] === b[j]) {
      kept.add(a[i] ?? '')
      i++
      j++
    } else if ((best[(i + 1) * width + j] ?? 0) >= (best[i * width + j + 1] ?? 0)) i++
    else j++
  }
  return kept
}

function pairs<T extends Item>(removed: readonly T[], added: readonly T[]): Map<T, T> {
  const found = new Map<T, T>()
  let from = 0
  for (const [i, item] of added.entries()) {
    const at = removed.findIndex((old, n) => {
      if (n < from || typeOf(old) !== typeOf(item)) return false
      return alike(old, item) >= ALIKE || (removed.length === added.length && n === i)
    })
    const old = removed[at]
    if (!old) continue
    found.set(item, old)
    from = at + 1
  }
  return found
}

export function diffItems<T extends Item>(before: readonly T[], after: readonly T[], freshId: (old: string) => string): ItemChange<T>[] {
  const fixed = common(before.map(item => item.id), after.map(item => item.id))
  const known = new Set(before.map(item => item.id))
  const changes: ItemChange<T>[] = []
  let follows: string | null = null
  let i = 0
  let j = 0
  while (i < before.length || j < after.length) {
    const removed: T[] = []
    const added: T[] = []
    for (let item = before[i]; item && !fixed.has(item.id); item = before[++i]) removed.push(item)
    for (let item = after[j]; item && !fixed.has(item.id); item = after[++j]) added.push(item)
    const paired = pairs(removed, added)
    const replaced = new Set(paired.values())
    for (const old of removed) if (!replaced.has(old)) changes.push({ before: old, after: null, follows: null })
    for (const item of added) {
      const old: T | undefined = paired.get(item)
      const id: string = old ? old.id : known.has(item.id) ? freshId('') : freshId(item.id)
      if (!old) changes.push({ before: null, after: withId(item, id), follows })
      else if (!sameItem(old, item)) changes.push({ before: old, after: withId(item, id), follows: null })
      follows = id
    }
    const was = before[i]
    const now = after[j]
    if (was && now) {
      if (!sameItem(was, now)) changes.push({ before: was, after: now, follows: null })
      follows = was.id
      i++
      j++
    }
  }
  return changes
}
