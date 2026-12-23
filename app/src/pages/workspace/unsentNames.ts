import type { AppState } from '../../lib/store.ts'

type Unsaved = NonNullable<AppState['leaving']>['left'][number]
type Known = Pick<AppState, 'documents' | 'issues' | 'projects'> & Partial<Record<(typeof FACTORY)[number], readonly { id: string; key: string }[]>>

const FACTORY = ['requirements', 'blueprints', 'workOrders', 'testCases', 'testRuns', 'feedback', 'feedbackThemes'] as const

const quoted = (text: unknown) => `“${String(text ?? '').trim() || 'Untitled'}”`

const keyIn = (state: Known, id: string): string => FACTORY.flatMap(collection => state[collection] ?? []).find(record => record.id === id)?.key ?? 'a Factory record'

function draftName(id: string, state: Known): string {
  const [first = '', kind = '', , record = ''] = id.split(':')
  if (first === 'comment') return `A comment on ${kind}`
  if (first === 'reply') return 'A reply to a comment'
  if (first === 'attempt') return 'An answer to Legan'
  if (first !== 'factory') return ['work', 'session', 'factory-chat'].includes(first) ? 'A message to Legan' : 'A review'
  if (kind === 'comment') return `A comment on ${keyIn(state, record)}`
  if (kind === 'reply') return 'A reply to a comment'
  if (kind === 'edit') return `An edit to ${keyIn(state, record)}`
  if (kind === 'result') return 'A test result'
  return kind === 'review' ? 'A review' : 'A message to Legan'
}

export function unsentName({ collection, id }: Unsaved, state: Known): string | null {
  if (collection === 'documents') return quoted(state.documents.find(d => d.id === id)?.title)
  if (collection === 'issues') return `${id} ${state.issues.find(i => i.id === id)?.title ?? ''}`.trim()
  if (collection === 'projects') return quoted(state.projects.find(p => p.id === id)?.name)
  if (collection === 'messages') return 'A message to Legan'
  if (collection === 'unsent') return draftName(id, state)
  if (collection === 'stops') return 'A stop for a run'
  if (collection === 'tabs') return 'Changes in another tab'
  return null
}
