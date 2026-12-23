import type { Block, Feedback, FeedbackTheme, WorkOrderType } from '../../../../../shared/index.ts'
import { getState, insert, patch, uid } from '../../../lib/store.ts'
import type { FeedbackWork } from '../calls.ts'
import { missing, nextKey } from '../demoStore.ts'
import { newestFirst } from './model.ts'
import { blocksOfWords, oneLine, quotedBody } from './words.ts'

type Fields = Record<string, unknown>
type From = FeedbackWork['from']

export function addFeedback({ text, title, from, ...fields }: Fields): Feedback {
  const at = new Date().toISOString()
  const record = {
    type: 'other', status: 'new', source: '', receivedAt: at, theme: null, quote: null, labels: [], files: [], requirements: [], workOrders: [], ...fields,
    title: oneLine(String(title)), from: oneLine(String(from ?? '')), body: blocksOfWords(String(text ?? '')), id: uid('fbk'), key: nextKey('FB', getState().feedback), createdAt: at, updatedAt: at,
  } as unknown as Feedback
  insert('feedback', record)
  return record
}

export function addTheme({ feedback = [], ...fields }: Fields): FeedbackTheme {
  const at = new Date().toISOString()
  const record = {
    body: [], type: 'other', status: 'new', priority: 'none', assignee: null, labels: [], requirements: [], workOrders: [], ...fields, statusAt: at, id: uid('thm'), key: nextKey('THM', getState().feedbackThemes), createdAt: at, updatedAt: at,
  } as unknown as FeedbackTheme
  insert('feedbackThemes', record)
  for (const id of feedback as string[]) patch('feedback', id, { theme: record.id, updatedAt: at })
  return record
}

function sourceOf({ kind, id }: From): Feedback | FeedbackTheme {
  const found = (kind === 'theme' ? getState().feedbackThemes : getState().feedback)?.find(one => one.id === id)
  if (!found) throw missing()
  return found
}

export function workTextOf(from: From): { body: Block[]; type: WorkOrderType } {
  const source = sourceOf(from)
  const said = from.kind === 'theme'
    ? (getState().feedback ?? []).filter(item => item.theme === from.id && item.status !== 'dismissed' && !item.archivedAt).toSorted(newestFirst)
    : [source as Feedback]
  return { body: quotedBody(from.kind === 'theme' ? source.body : [], said, source.key), type: source.type === 'bug' ? 'fix' : 'build' }
}

export function linkWork(from: From, make: FeedbackWork['make'], id: string): void {
  const source = sourceOf(from)
  const field = make === 'requirement' ? 'requirements' : 'workOrders'
  const now = source[field] ?? []
  if (now.includes(id)) return
  const at = new Date().toISOString()
  const planned = source.status === 'new' ? { status: 'planned' as const, ...(from.kind === 'theme' && { statusAt: at }) } : {}
  patch(from.kind === 'theme' ? 'feedbackThemes' : 'feedback', from.id, { [field]: [...now, id], ...planned, updatedAt: at })
}
