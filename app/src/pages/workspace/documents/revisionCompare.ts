import type { Block, Criterion } from '../../../../../shared/index.ts'
import { changeCount, diffBlocks, diffWords } from './docDiff.ts'
import type { BlockEntry } from './docDiff.ts'
import { nextNumber } from './docxText.ts'

export type RevisionContent = { title: string; body: Block[]; criteria: Criterion[] }

export type RevisionEntry = { n: number; at: string; note: string }

export type RevisionPick = number | 'now'

export type RevisionComparison = { title: BlockEntry; body: BlockEntry[]; criteria: BlockEntry[]; total: number; moved: boolean }

type Wording = { pick: RevisionPick; base: number | null; approved: number | null; highlight: boolean; total: number; moved: boolean }

const unchanged = (block: Block): BlockEntry => ({ kind: 'same', block })
const titleBlock = (text: string): Block => ({ id: 'title', type: 'h', text })
const criterionBlock = ({ id, text }: Criterion): Block => ({ id, type: 'ol', text })

const reworded = (before: string, block: Block, after: string): BlockEntry => before.normalize('NFC') === after.normalize('NFC') ? unchanged(block)
  : { kind: 'changed', block, parts: diffWords(before, after) }

export function comparedWith(pick: RevisionPick, revisions: readonly RevisionEntry[], approved: number | null): number | null {
  if (pick !== 'now') return revisions[revisions.findIndex(r => r.n === pick) + 1]?.n ?? null
  return (revisions.find(r => r.n === approved) ?? revisions[0])?.n ?? null
}

function diffCriteria(before: readonly Criterion[], after: readonly Criterion[]): BlockEntry[] {
  const old = new Map(before.map(c => [c.id, c.text]))
  const kept = new Set(after.map(c => c.id))
  const goneAfter = new Map<string | null, BlockEntry[]>()
  let last: string | null = null
  for (const c of before) {
    if (kept.has(c.id)) last = c.id
    else goneAfter.set(last, [...goneAfter.get(last) ?? [], { kind: 'removed', block: criterionBlock(c) }])
  }
  return [...goneAfter.get(null) ?? [], ...after.flatMap((c): BlockEntry[] => {
    const text = old.get(c.id)
    const entry: BlockEntry = text === undefined ? { kind: 'added', block: criterionBlock(c) } : reworded(text, criterionBlock(c), c.text)
    return [entry, ...goneAfter.get(c.id) ?? []]
  })]
}

function reordered(before: readonly Criterion[], after: readonly Criterion[]) {
  const shared = (list: readonly Criterion[], other: readonly Criterion[]) => {
    const ids = new Set(other.map(c => c.id))
    return list.filter(c => ids.has(c.id)).map(c => c.id)
  }
  const now = shared(after, before)
  return shared(before, after).some((id, i) => id !== now[i])
}

export function compareRevisions(before: RevisionContent | null, after: RevisionContent): RevisionComparison {
  if (!before) return { title: unchanged(titleBlock(after.title)), body: after.body.map(unchanged), criteria: after.criteria.map(criterionBlock).map(unchanged), total: 0, moved: false }
  const title = reworded(before.title, titleBlock(after.title), after.title)
  const body = diffBlocks(before.body, after.body)
  const criteria = diffCriteria(before.criteria, after.criteria)
  return { title, body, criteria, total: changeCount([title, ...body, ...criteria]), moved: reordered(before.criteria, after.criteria) }
}

export function numbersOf(entries: readonly BlockEntry[]): (number | undefined)[] {
  let count = 0
  return entries.map(({ kind, block }) => {
    if (kind === 'removed') return undefined
    count = nextNumber(count, block)
    return count || undefined
  })
}

export function comparisonSentence({ pick, base, approved, highlight, total, moved }: Wording): string {
  if (!highlight) return pick === 'now' ? 'The text as it is now.' : `The text of revision ${pick}.`
  if (base === null) return pick === 'now' ? 'No revision is saved yet.' : `Revision ${pick} is the first one.`
  const from = pick === 'now' && base === approved ? `revision ${base}, the approved one` : `revision ${base}`
  if (!total) return moved ? `Same words as ${from}. The criteria are in a new order.` : `Same words as ${from}.`
  const changed = pick === 'now' ? `What changed since ${from}.` : `What revision ${pick} changed from ${from}.`
  return moved ? `${changed} The criteria are also in a new order.` : changed
}
