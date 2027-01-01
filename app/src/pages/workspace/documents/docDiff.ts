import type { Block } from '../../../../../shared/index.ts'
import { blockRuns, tableOf, toHtml, type Run as TextRun } from './richText.ts'
import { cellsOf } from './tableCells.ts'

type WordPart = SameRun | { kind: 'del'; text: string } | { kind: 'ins'; text: string }

type SameRun = { kind: 'same'; text: string; before?: string }

type EditRun = { kind: 'edit'; del: string; ins: string }

type Run = SameRun | EditRun

type TableBlock = Extract<Block, { type: 'table' }>
type PictureVersion = { documentId: string; version: number }

export type BlockEntry = { pictureVersion?: PictureVersion } & ({ kind: 'same' | 'added' | 'removed' | 'moved'; block: Block } | { kind: 'changed'; block: Block; parts: WordPart[]; was?: TableBlock; moved?: true })

type Counted = { kind: string; moved?: true }

const TEXTUAL: readonly string[] = ['p', 'h', 'li', 'ol', 'check', 'quote', 'callout']

export const blockText = (b: Block): string => b.type === 'table' ? b.rows.map(r => r.join(' | ')).join('\n')
  : b.type === 'issue' || b.type === 'doc' ? b.ref || '' : b.type === 'picture' ? b.alt : b.text || ''
const comparisonText = (b: Block) => b.type === 'code' || b.type === 'doc' || b.type === 'issue' ? blockText(b) : blockText(b).normalize('NFC')
const comparisonRuns = (runs: TextRun[]) => runs.map(run => ({ ...run, text: run.text.normalize('NFC') }))
const signature = (b: Block): string => b.type + '\u0000' + comparisonText(b) + ('done' in b && b.done ? '\u0000done' : '') + (b.type === 'ol' && b.start ? '\u0000' + b.start : b.type === 'picture' ? '\u0000' + b.file : b.type === 'table' && b.chartKind ? '\u0000' + b.chartKind : '')
const cellForm = (b: TableBlock) => JSON.stringify(b.cellHtml && tableOf(cellsOf(b).map(row => row.map(comparisonRuns))).cellHtml)
const htmlOf = (b: Block) => 'html' in b ? b.html : undefined
function sameForm(a: Block, b: Block): boolean {
  if (a.type === 'table' && b.type === 'table') return cellForm(a) === cellForm(b)
  if (a.type === 'h' && b.type === 'h' && (a.level ?? 2) !== (b.level ?? 2)) return false
  return htmlOf(a) === htmlOf(b) || ('text' in a && 'text' in b && toHtml(comparisonRuns(blockRuns(a))) === toHtml(comparisonRuns(blockRuns(b))))
}
const matched = (old: Block, next: Block): BlockEntry => sameForm(old, next) ? { kind: 'same', block: next }
  : { kind: 'changed', block: next, parts: diffWords(blockText(old), blockText(next)) }
const samePicture = (a: Block, b: Block): boolean => a.type === 'picture' && b.type === 'picture' && a.file === b.file

export function common<T>(a: readonly T[], b: readonly T[], same: (p: T, q: T) => boolean): [number, number][] {
  const n = a.length, m = b.length
  const table = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1))
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      table[i]![j] = same(a[i]!, b[j]!) ? table[i + 1]![j + 1]! + 1 : Math.max(table[i + 1]![j]!, table[i]![j + 1]!)
    }
  }
  const pairs: [number, number][] = []
  let i = 0, j = 0
  while (i < n && j < m) {
    if (same(a[i]!, b[j]!)) { pairs.push([i, j]); i++; j++ }
    else if (table[i + 1]![j]! >= table[i]![j + 1]!) i++
    else j++
  }
  return pairs
}

function commonIds(left: readonly number[], right: readonly number[]): [number, number][] {
  if (!left.length || !right.length) return []
  if (left.length * right.length <= 4e6) return common(left, right, (p, q) => p === q)
  const positions = new Map<number, number[]>()
  for (let j = right.length - 1; j >= 0; j--) {
    const id = right[j]!
    const list = positions.get(id)
    if (list) list.push(j)
    else positions.set(id, [j])
  }
  let pairs = 0
  for (const id of left) {
    const list = positions.get(id)
    if (list) pairs += list.length
  }
  const leftCounts = pairs > 4e6 ? new Map<number, number>() : null
  if (leftCounts) for (const id of left) leftCounts.set(id, (leftCounts.get(id) ?? 0) + 1)
  const tailY: number[] = []
  const tailNode: number[] = []
  const nodeX: number[] = []
  const nodeY: number[] = []
  const nodePrev: number[] = []
  for (let i = 0; i < left.length; i++) {
    const id = left[i]!
    const list = positions.get(id)
    if (!list) continue
    if (leftCounts && (list.length !== 1 || leftCounts.get(id) !== 1)) continue
    for (const j of list) {
      let lo = 0, hi = tailY.length
      while (lo < hi) {
        const mid = (lo + hi) >>> 1
        if (tailY[mid]! < j) lo = mid + 1
        else hi = mid
      }
      const node = nodeX.length
      nodeX.push(i)
      nodeY.push(j)
      nodePrev.push(lo > 0 ? tailNode[lo - 1]! : -1)
      tailY[lo] = j
      tailNode[lo] = node
    }
  }
  const out: [number, number][] = []
  for (let cur = tailNode.length ? tailNode[tailNode.length - 1]! : -1; cur >= 0; cur = nodePrev[cur]!) {
    out.push([nodeX[cur]!, nodeY[cur]!])
  }
  return out.reverse()
}

const shared = (before: string, text: string): SameRun => before === text ? { kind: 'same', text } : { kind: 'same', text, before }

const merge = (parts: readonly WordPart[]): WordPart[] => {
  const items: Run[] = []
  for (const part of parts) {
    const last = items.at(-1)
    if (!part.text) continue
    if (part.kind === 'same') {
      if (last?.kind === 'same') {
        if (last.before !== undefined || part.before !== undefined) last.before = (last.before ?? last.text) + (part.before ?? part.text)
        last.text += part.text
      } else items.push({ ...part })
    } else if (last?.kind === 'edit') last[part.kind] += part.text
    else items.push({ kind: 'edit', del: '', ins: '', [part.kind]: part.text })
  }
  const replaced = (item: Run | undefined): item is EditRun => Boolean(item?.kind === 'edit' && item.del && item.ins)
  for (let k = items.length - 2; k > 0; k--) {
    const [prev, gap, next] = [items[k - 1], items[k]!, items[k + 1]]
    if (gap.kind === 'same' && !gap.text.trim() && replaced(prev) && replaced(next)) {
      items.splice(k - 1, 3, { kind: 'edit', del: prev.del + gap.text + next.del, ins: prev.ins + gap.text + next.ins })
      k--
    }
  }
  return items.flatMap((item): WordPart[] => item.kind === 'same' ? [item]
    : [item.del && { kind: 'del' as const, text: item.del }, item.ins && { kind: 'ins' as const, text: item.ins }].filter((part): part is Extract<WordPart, { kind: 'del' | 'ins' }> => Boolean(part)))
}

export function diffWords(before: string, after: string): WordPart[] {
  const words = before.match(/\s+|[^\s]+/g) || [], next = after.match(/\s+|[^\s]+/g) || []
  const left = words.map(word => word.normalize('NFC')), right = next.map(word => word.normalize('NFC'))
  let start = 0, end = 0
  while (start < words.length && start < next.length && left[start] === right[start]) start++
  while (end < words.length - start && end < next.length - start && left.at(-1 - end) === right.at(-1 - end)) end++
  const a = words.slice(start, words.length - end), b = next.slice(start, next.length - end)
  const pairs = a.length * b.length > 4e6 ? [] : common(left.slice(start, left.length - end), right.slice(start, right.length - end), (p, q) => p === q)
  const parts: WordPart[] = [shared(words.slice(0, start).join(''), next.slice(0, start).join(''))]
  let i = 0, j = 0
  for (const [x, y] of [...pairs, [a.length, b.length] as const]) {
    if (i < x) parts.push({ kind: 'del', text: a.slice(i, x).join('') })
    if (j < y) parts.push({ kind: 'ins', text: b.slice(j, y).join('') })
    if (x < a.length) parts.push(shared(a[x]!, b[y]!))
    i = x + 1; j = y + 1
  }
  parts.push(shared(words.slice(words.length - end).join(''), next.slice(next.length - end).join('')))
  return merge(parts)
}

export const wordsIn = (text: string): ReadonlySet<string> => new Set(text.normalize('NFC').toLowerCase().match(/[\p{L}\p{N}]+/gu) || [])

export function related(p: ReadonlySet<string>, q: ReadonlySet<string>): boolean {
  const shared = [...p].filter(word => q.has(word)).length
  return shared > 0 && 4 * shared >= p.size + q.size
}

const sameTable = (p: Block, q: Block): boolean => p.type === 'table' && q.type === 'table' && p.chartKind === q.chartKind
const rewritten = (old: Block, next: Block): BlockEntry => ({ kind: 'changed', block: next, parts: diffWords(blockText(old), blockText(next)), ...(old.type === 'table' && { was: old }) })

function rewrites(removed: readonly Block[], added: readonly Block[]): [number, number][] {
  if (removed.length * added.length > 40_000) return []
  const old = removed.map(block => ({ block, words: wordsIn(blockText(block)) })), next = added.map(block => ({ block, words: wordsIn(blockText(block)) }))
  return common(old, next, (p, q) => {
    if (samePicture(p.block, q.block)) return true
    if (sameTable(p.block, q.block)) return p.block.id === q.block.id || related(p.words, q.words)
    return p.block.type === q.block.type && TEXTUAL.includes(q.block.type) && related(p.words, q.words)
  })
}

function unambiguousSuffix(a: readonly string[], b: readonly string[], start: number) {
  let end = 0
  while (end < a.length - start && end < b.length - start && a.at(-1 - end) === b.at(-1 - end)) end++
  if (!end) return 0
  const middle = new Set([...a.slice(start, a.length - end), ...b.slice(start, b.length - end)])
  let first = a.length - end
  for (let k = first; k < a.length; k++) {
    if (!middle.has(a[k]!)) continue
    while (first <= k) middle.add(a[first++]!)
  }
  return a.length - first
}

type Gap = { old: number[]; next: number[]; until: number; anchor: number | null }
type Move = { from: number; entry: BlockEntry }

const range = (from: number, to: number) => Array.from({ length: to - from }, (_, k) => from + k)

const carried = (entry: BlockEntry): BlockEntry => entry.kind === 'changed' ? { ...entry, moved: true } : { kind: 'moved', block: entry.block }

function mostlySame(p: ReadonlySet<string>, q: ReadonlySet<string>): boolean {
  const shared = [...p].filter(word => q.has(word)).length
  return shared >= 3 && 8 * shared >= 3 * (p.size + q.size)
}

function movedBlocks(before: readonly Block[], after: readonly Block[], a: readonly string[], b: readonly string[], gaps: readonly Gap[]): ReadonlyMap<number, Move> {
  const moves = new Map<number, Move>()
  const waiting = new Map<string, number[]>()
  for (const x of gaps.flatMap(gap => gap.old)) {
    if (!blockText(before[x]!).trim() && before[x]!.type !== 'picture') continue
    const list = waiting.get(a[x]!)
    if (list) list.push(x)
    else waiting.set(a[x]!, [x])
  }
  for (const y of gaps.flatMap(gap => gap.next)) {
    const from = waiting.get(b[y]!)?.shift()
    if (from !== undefined) moves.set(y, { from, entry: carried(matched(before[from]!, after[y]!)) })
  }
  const gone = new Set([...moves.values()].map(move => move.from))
  const old: number[] = [], next: number[] = []
  for (const gap of gaps) {
    const removed = gap.old.filter(x => !gone.has(x)), added = gap.next.filter(y => !moves.has(y))
    const pairs = rewrites(removed.map(x => before[x]!), added.map(y => after[y]!))
    const [stay, came] = [new Set(pairs.map(pair => pair[0])), new Set(pairs.map(pair => pair[1]))]
    old.push(...removed.filter((_, k) => !stay.has(k)))
    next.push(...added.filter((_, k) => !came.has(k)))
  }
  if (old.length * next.length > 40_000) return moves
  const words = new Map(old.map(x => [x, wordsIn(blockText(before[x]!))]))
  for (const y of next) {
    const block = after[y]!, own = wordsIn(blockText(block))
    const from = [...words].find(([x, had]) => {
      const was = before[x]!
      if (samePicture(was, block)) return true
      return (sameTable(was, block) || (was.type === block.type && TEXTUAL.includes(block.type))) && (mostlySame(had, own) || (was.id === block.id && related(had, own)))
    })?.[0]
    if (from === undefined) continue
    words.delete(from)
    moves.set(y, { from, entry: carried(rewritten(before[from]!, block)) })
  }
  return moves
}

export function diffBlocks(before: readonly Block[] = [], after: readonly Block[] = [], history?: { documentId: string; before: number | undefined; after: number }): BlockEntry[] {
  const out: BlockEntry[] = []
  const a = before.map(signature), b = after.map(signature)
  let start = 0
  while (start < a.length && start < b.length && a[start] === b[start]) {
    out.push(matched(before[start]!, after[start]!))
    start++
  }
  const end = unambiguousSuffix(a, b, start)
  const ids = new Map<string, number>()
  const signatureId = (text: string) => {
    if (!ids.has(text)) ids.set(text, ids.size)
    return ids.get(text)!
  }
  const left = a.slice(start, a.length - end).map(signatureId), right = b.slice(start, b.length - end).map(signatureId)
  const gaps: Gap[] = []
  let i = start, j = start
  for (const [x, y] of [...commonIds(left, right).map(([p, q]) => [start + p, start + q] as const), [a.length - end, b.length - end] as const]) {
    gaps.push({ old: range(i, x), next: range(j, y), until: y, anchor: y < b.length - end ? x : null })
    i = x + 1; j = y + 1
  }
  const moved = movedBlocks(before, after, a, b, gaps)
  const gone = new Set([...moved.values()].map(move => move.from))
  let at = start
  const arrive = (until: number) => {
    for (; at < until; at++) {
      const move = moved.get(at)
      if (move) out.push(move.entry)
    }
  }
  const pair = (removed: readonly number[], added: readonly number[]) => {
    for (let k = 0; k < Math.max(removed.length, added.length); k++) {
      const old = before[removed[k]!], next = after[added[k]!]
      if (next) arrive(added[k]!)
      if (old && next && (samePicture(old, next) || (old.type === next.type && TEXTUAL.includes(next.type)))) {
        out.push(rewritten(old, next))
        continue
      }
      if (old) out.push({ kind: 'removed', block: old })
      if (next) out.push({ kind: 'added', block: next })
    }
  }
  for (const { old, next, until, anchor } of gaps) {
    const removed = old.filter(x => !gone.has(x)), added = next.filter(y => !moved.has(y))
    let from = 0, to = 0
    for (const [r, n] of rewrites(removed.map(x => before[x]!), added.map(y => after[y]!))) {
      pair(removed.slice(from, r), added.slice(to, n))
      arrive(added[n]!)
      out.push(rewritten(before[removed[r]!]!, after[added[n]!]!))
      from = r + 1; to = n + 1
    }
    pair(removed.slice(from), added.slice(to))
    arrive(until)
    if (anchor !== null) out.push(matched(before[anchor]!, after[until]!))
    at = until + 1
  }
  for (let k = end; k > 0; k--) out.push(matched(before.at(-k)!, after.at(-k)!))
  if (history) {
    for (const entry of out) {
      if (entry.block.type !== 'picture') continue
      const version = entry.kind === 'removed' ? history.before : history.after
      if (version !== undefined) entry.pictureVersion = { documentId: history.documentId, version }
    }
  }
  return out
}

export const changeCount = (entries: readonly Counted[]): number => entries.filter(e => e.kind !== 'same').length

export const hasMoved = (entry: Counted): boolean => entry.kind === 'moved' || !!entry.moved

export const movedAt = (entries: readonly Counted[]) => (at: number): boolean => entries.filter(entry => entry.kind !== 'same').slice(at, at + 1).some(hasMoved)

export function effectOf(entries: readonly Counted[]) {
  const count = (kind: string) => entries.filter(e => e.kind === kind).length
  return { takesOut: count('removed'), bringsBack: count('added'), rewrites: count('changed'), moves: entries.filter(hasMoved).length }
}

export const restoreEffect = (current: readonly Block[] = [], chosen: readonly Block[] = []) => effectOf(diffBlocks(current, chosen))
