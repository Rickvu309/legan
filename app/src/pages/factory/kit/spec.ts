import type { Block, Blueprint, Criterion, Requirement, SpecKind } from '../../../../../shared/index.ts'
import { contentMark } from '../mark.ts'
import { byId } from './byId.ts'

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

export type SpecState = { state: 'draft' | 'approved' | 'frozen' | 'edited'; revision: number | null; words: string; short: string }

type Kept = { id: string; mark: string }

export function specState(record: Requirement | Blueprint, revisions: readonly Kept[] = []): SpecState {
  const approved = 'approved' in record ? record.approved : null
  const revision = approved?.revision ?? record.revision
  if (revision == null) return { state: 'draft', revision: null, words: 'Draft', short: 'Draft' }
  const kept = revision === record.revision ? record.revisionMark : byId(revisions).get(`${record.id}:${revision}`)?.mark
  if (markOf(record) !== kept) return { state: 'edited', revision, words: `Edited since revision ${revision}`, short: 'Edited' }
  return approved ? { state: 'approved', revision, words: 'Approved', short: 'Approved' } : { state: 'frozen', revision, words: `Revision ${revision}`, short: `Revision ${revision}` }
}
