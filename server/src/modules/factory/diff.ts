import type { Block, Criterion } from '../../../../shared/index.ts'
import { contentOf, sameItem } from './changes.ts'

type Item = Block | Criterion

export type ItemChange<T> = { before: T | null; after: T | null; follows: string | null }

const ALIKE = 0.35

const textOf = (item: Item): string =>
  'text' in item && typeof item.text === 'string' && item.text ? item.text : 'rows' in item ? item.rows.flat().join(' ') : 'alt' in item ? item.alt : 'ref' in item ? item.ref : ''

const wordsOf = (item: Item): Set<string> => new Set(textOf(item).toLocaleLowerCase().match(/[\p{L}\p{N}]+/gu))

function likenessTo(items: readonly Item[]): (item: Item) => (n: number) => number {
  const sizes: number[] = []
  const holding = new Map<string, number[]>()
  for (const [n, item] of items.entries()) {
    const words = wordsOf(item)
    sizes.push(words.size)
    for (const word of words) {
      const known = holding.get(word)
      if (known) known.push(n)
      else holding.set(word, [n])
    }
  }
  return item => {
    const words = wordsOf(item)
    const shared = new Uint32Array(items.length)
    for (const word of words) for (const n of holding.get(word) ?? []) shared[n] = (shared[n] ?? 0) + 1
    return n => {
      const size = sizes[n] ?? 0
      if (!size || !words.size) return size === words.size ? 1 : 0
      return (shared[n] ?? 0) / Math.min(size, words.size)
    }
  }
}

const withId = <T extends Item>(item: T, id: string): T => ({ ...item, id })

const typeOf = (item: Item): string => ('type' in item ? item.type : 'criterion')

function common(a: readonly string[], b: readonly string[]): { before: Set<number>; after: Set<number> } {
  const width = b.length + 1
  const best = new Uint32Array((a.length + 1) * width)
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      best[i * width + j] = a[i] === b[j] ? (best[(i + 1) * width + j + 1] ?? 0) + 1 : Math.max(best[(i + 1) * width + j] ?? 0, best[i * width + j + 1] ?? 0)
    }
  }
  const kept = { before: new Set<number>(), after: new Set<number>() }
  for (let i = 0, j = 0; i < a.length && j < b.length;) {
    if (a[i] === b[j]) {
      kept.before.add(i)
      kept.after.add(j)
      i++
      j++
    } else if ((best[(i + 1) * width + j] ?? 0) >= (best[i * width + j + 1] ?? 0)) i++
    else j++
  }
  return kept
}

function pairs<T extends Item>(removed: readonly T[], added: readonly T[]): Map<T, T> {
  const found = new Map<T, T>()
  if (!removed.length || !added.length) return found
  const likeness = likenessTo(removed)
  let from = 0
  for (const [i, item] of added.entries()) {
    const alike = likeness(item)
    const at = removed.findIndex((old, n) => {
      if (n < from || typeOf(old) !== typeOf(item)) return false
      return alike(n) >= ALIKE || (removed.length === added.length && n === i)
    })
    const old = removed[at]
    if (!old) continue
    found.set(item, old)
    from = at + 1
  }
  return found
}

function notIn(items: readonly Item[], others: readonly Item[]): number {
  const there = new Set(others.map(contentOf))
  return items.filter(item => !there.has(contentOf(item))).length
}

const KEPT = 0.5

const hasContent = (item: Block): boolean => item.type === 'picture' || !!textOf(item).trim()

function keepsWords(old: Block, now: Block): boolean {
  const [words, next] = [wordsOf(old), wordsOf(now)]
  const most = Math.max(words.size, next.size)
  return most > 0 && [...words].filter(word => next.has(word)).length / most >= KEPT
}

export function isReplaced(before: readonly Block[], after: readonly Block[]): boolean {
  const there = new Map(after.map(item => [item.id, item]))
  const contents = new Set(after.map(contentOf))
  return after.some(hasContent) && before.filter(hasContent).every(old => {
    const now = there.get(old.id)
    return !contents.has(contentOf(old)) && !(now && keepsWords(old, now))
  })
}

export const fewestChanges = (before: readonly Item[], after: readonly Item[]): number => Math.max(notIn(before, after), notIn(after, before))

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
    for (let item = before[i]; item && !fixed.before.has(i); item = before[++i]) removed.push(item)
    for (let item = after[j]; item && !fixed.after.has(j); item = after[++j]) added.push(item)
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
