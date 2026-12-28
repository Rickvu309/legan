import { same } from '../../../lib/remote/index.ts'
import type { Fields } from './edits.ts'

export type Draft<E> = { title: string; text: string; project: string | null; requestId: string; extra: E }

type Opened = { title: string; text: string; extra: Fields }

const isBlank = (extra: Fields, given: Fields): boolean =>
  Object.entries(extra).every(([field, value]) => value == null || value === '' || (Array.isArray(value) && !value.length) || same(value, given[field]))

export function draftText<E extends Fields>(draft: Draft<E>, opened: Opened): string {
  const empty = (!draft.title.trim() || draft.title === opened.title) && (!draft.text.trim() || draft.text === opened.text) && isBlank(draft.extra, opened.extra)
  return empty ? '' : JSON.stringify(draft)
}
