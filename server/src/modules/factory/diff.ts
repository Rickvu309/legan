import type { Block, Criterion } from '../../../../shared/index.ts'
import { nfc } from '../../platform/whole.ts'
import { contentOf, sameItem } from './changes.ts'

type Item = Block | Criterion

export type ItemChange<T> = { before: T | null; after: T | null; follows: string | null }

const ALIKE = 0.35

const textOf = (item: Item): string =>
  'text' in item && typeof item.text === 'string' && item.text ? item.text : 'rows' in item && Array.isArray(item.rows) ? item.rows.flat().join(' ') : 'alt' in item ? item.alt : 'ref' in item ? item.ref : ''

const wordsOf = (item: Item): Set<string> => new Set(textOf(item).toLocaleLowerCase().match(/[\p{L}\p{N}]+/gu))

function sharedWith(sets: readonly ReadonlySet<string>[]): (units: ReadonlySet<string>) => Uint32Array {
  const holding = new Map<string, number[]>()
  for (const [n, units] of sets.entries()) for (const unit of units) {
    const known = holding.get(unit)
    if (known) known.push(n)
    else holding.set(unit, [n])
  }
  return units => {
    const shared = new Uint32Array(sets.length)
    for (const unit of units) for (const n of holding.get(unit) ?? []) shared[n] = (shared[n] ?? 0) + 1
    return shared
  }
}

function likenessTo(items: readonly Item[]): (item: Item) => (n: number) => number {
  const sets = items.map(wordsOf)
  const counted = sharedWith(sets)
  return item => {
    const words = wordsOf(item)
    const shared = counted(words)
    return n => {
      const size = sets[n]?.size ?? 0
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
const FEWEST = 3

const segmenter = new Intl.Segmenter(undefined, { granularity: 'word' })

type Units = { words: Set<string>; pairs: Set<string> }

function unitsOf(item: Block): Units {
  const text = nfc(textOf(item)).toLowerCase()
  const said = [...segmenter.segment(text)].flatMap(one => (one.isWordLike ? [one.segment] : []))
  const list = said.length ? said : [...text.replaceAll(/\s/gu, '')]
  return { words: new Set(list), pairs: new Set(list.slice(1).map((word, i) => `${list[i]} ${word}`)) }
}

const hasContent = (item: Block): boolean => item.type === 'picture' || !!textOf(item).trim()

function wordsKeptIn(after: readonly Block[]): (old: Block) => boolean {
  const pictures = new Set(after.flatMap(item => (item.type === 'picture' ? [item.file] : [])))
  const texts = after.filter(item => item.type !== 'picture' && hasContent(item))
  const units = texts.map(unitsOf)
  const wordsIn = sharedWith(units.map(one => one.words))
  const pairsIn = sharedWith(units.map(one => one.pairs))
  return old => {
    if (old.type === 'picture') return pictures.has(old.file)
    const own = unitsOf(old)
    const [sharedWords, sharedPairs] = [wordsIn(own.words), pairsIn(own.pairs)]
    return units.some((now, n) => {
      const [word, pair] = [sharedWords[n] ?? 0, sharedPairs[n] ?? 0]
      const most = Math.max(own.words.size, now.words.size)
      if (word === most || (word === own.words.size && texts[n]?.id === old.id)) return true
      if (word >= FEWEST && word / most >= KEPT) return true
      const fewest = Math.min(own.pairs.size, now.pairs.size)
      return pair >= Math.max(2, Math.min(FEWEST, fewest)) && pair / fewest >= KEPT
    })
  }
}

export function isReplaced(before: readonly Block[], after: readonly Block[]): boolean {
  if (!after.some(hasContent)) return false
  const earlier = before.filter(hasContent)
  const contents = new Set(after.map(contentOf))
  return !earlier.some(old => contents.has(contentOf(old))) && !earlier.some(wordsKeptIn(after))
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
