import type { Block, DecideAsk, DecideResult, FactorySuggestion, SuggestedChange } from '../../../../../../shared/index.ts'
import type { DocContent } from '../content.ts'

export type Decision = 'accept' | 'reject'

export type Offered = { suggestion: Pick<FactorySuggestion, 'id'>; change: SuggestedChange }

export type Place = { id: string | null; at: number }

export function placeIn(ids: readonly string[], last: Place): Place {
  const found = last.id === null ? -1 : ids.indexOf(last.id)
  const at = found >= 0 ? found : Math.max(0, Math.min(last.at, ids.length - 1))
  return { id: ids[at] ?? null, at }
}

export const stepTo = (ids: readonly string[], at: number, step: number): Place => {
  if (!ids.length) return { id: null, at: 0 }
  const next = (((at + step) % ids.length) + ids.length) % ids.length
  return { id: ids[next] ?? null, at: next }
}

export function asksFor(changes: readonly Offered[]): DecideAsk[] {
  const asks = new Map<string, string[]>()
  for (const { suggestion, change } of changes) asks.set(suggestion.id, [...(asks.get(suggestion.id) ?? []), change.id])
  return [...asks].map(([suggestion, ids]) => ({ suggestion, changes: ids }))
}

const PARTS = ['title', 'body', 'criteria'] as const

type Same = (a: unknown, b: unknown) => boolean

export function written(before: DocContent, after: DocContent, same: Same): (typeof PARTS)[number][] {
  return PARTS.filter(part => !same(before[part], after[part]))
}

export const partsOf = (value: DocContent, parts: readonly (typeof PARTS)[number][]): Partial<DocContent> => Object.fromEntries(parts.map(part => [part, value[part]]))

const BLOCKS: Record<Block['type'], string> = {
  p: 'paragraph', h: 'heading', li: 'list item', ol: 'list item', check: 'to-do', quote: 'quote', callout: 'callout', code: 'code block', table: 'table', issue: 'issue link', doc: 'document link',
}

function nounOf(change: SuggestedChange): string {
  if (change.part === 'title') return 'title'
  if (change.part === 'criteria') return 'criterion'
  const block = change.after ?? change.before
  return block ? BLOCKS[block.type] : 'paragraph'
}

export function wordsFor(change: SuggestedChange): Record<Decision, string> {
  const noun = nounOf(change)
  if (change.part === 'title' || (change.before && change.after)) return { accept: `Accept: replaces the ${noun}`, reject: `Reject: keeps the ${noun} as it is` }
  return change.after ? { accept: `Accept: adds this ${noun}`, reject: `Reject: leaves this ${noun} out` } : { accept: `Accept: removes this ${noun}`, reject: `Reject: keeps this ${noun}` }
}

const blockWords = (block: Block): string => block.type === 'table' ? block.rows.map(row => row.join(', ')).join('; ') : 'text' in block ? block.text ?? '' : 'ref' in block ? block.ref : ''

export function textOf(change: SuggestedChange): string {
  if (change.part === 'title') return change.after
  const item = change.after ?? change.before
  if (!item) return ''
  return 'type' in item ? blockWords(item) : item.text
}

const CUT = 80
const short = (text: string): string => text.length > CUT ? `${text.slice(0, CUT).trimEnd()}…` : text

export function readOut(change: SuggestedChange, at: number, total: number): string {
  const verb = change.part === 'title' || (change.before && change.after) ? 'Replaces' : change.after ? 'Adds' : 'Removes'
  return `${at + 1} of ${total}. ${verb} the ${nounOf(change)}: ${short(textOf(change))}`
}

export const counted = (n: number, noun: string): string => `${n} ${noun}${n === 1 ? '' : 's'}`

export const DONE = { accept: 'accepted', reject: 'rejected' } as const

const CHANGED_SINCE = 'The text changed since. Nothing was replaced.'

export type Said = { done: number; words: string; failed: boolean }

export function saidFor(decision: Decision, results: readonly DecideResult[]): Said {
  const done = results.filter(({ outcome }) => outcome === DONE[decision]).length
  const left = results.filter(({ outcome }) => outcome === 'stale' || outcome === 'blocked')
  const first = left[0]
  if (!first) return { done, words: done === 1 ? `Change ${DONE[decision]}` : `${counted(done, 'change')} ${DONE[decision]}`, failed: false }
  if (done) return { done, words: `${done} ${DONE[decision]}, ${left.length} couldn’t be`, failed: false }
  return { done, words: first.message ?? CHANGED_SINCE, failed: true }
}

type Waiting = { id: string; key: string; title: string }

export function nextWaiting<T extends Waiting>(records: readonly T[], current: string, counts: ReadonlyMap<string, number>): T | null {
  const at = records.findIndex(record => record.id === current)
  return [...records.slice(at + 1), ...records.slice(0, Math.max(at, 0))].find(record => counts.has(record.id)) ?? null
}
