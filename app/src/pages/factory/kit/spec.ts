import type { Block, Criterion, Requirement, SpecKind } from '../../../../../shared/index.ts'
import { contentMark } from '../mark.ts'

export type DocKind = SpecKind

export type DocContent = { title: string; body: Block[]; criteria: Criterion[] }

type Content = { title?: string | undefined; body?: unknown; criteria?: unknown; requirements?: unknown }

type Marked = { title: string; criteria: unknown; requirements: unknown; mark: string }

const marks = new WeakMap<object, Marked>()

export function markOf({ title: named, body, criteria, requirements }: Content): string {
  const title = (named ?? '').trim()
  const text = typeof body === 'object' && body !== null ? body : null
  const known = text && marks.get(text)
  if (known && known.title === title && known.criteria === criteria && known.requirements === requirements) return known.mark
  const mark = contentMark({ title, body: body ?? [], criteria: criteria ?? [], requirements: requirements ?? [] })
  if (text) marks.set(text, { title, criteria, requirements, mark })
  return mark
}

export type SpecState = { state: 'draft' | 'frozen' | 'edited'; revision: number | null; words: string }

export function specState(record: Requirement): SpecState {
  const { revision } = record
  if (revision == null) return { state: 'draft', revision: null, words: 'Draft' }
  return markOf(record) === record.revisionMark ? { state: 'frozen', revision, words: `Revision ${revision}` } : { state: 'edited', revision, words: `Edited since revision ${revision}` }
}
