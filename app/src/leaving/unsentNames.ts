import type { AppState } from '../lib/store.ts'

type Named = { id: string; name: string }
type Unsaved = NonNullable<AppState['leaving']>['left'][number]
export type Known = Pick<AppState, 'documents' | 'issues'> & { projects: readonly Named[]; initiatives?: readonly Named[] } & Partial<Record<(typeof FACTORY)[number], readonly { id: string; key: string }[]>>

const FACTORY = ['requirements', 'blueprints', 'workOrders', 'testCases', 'testRuns', 'feedback', 'feedbackThemes'] as const

const RIGHT_TO_LEFT = /[\u0590-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFC]/
const inItsOwnDirection = (text: string) => (RIGHT_TO_LEFT.test(text) ? `\u2068${text}\u2069` : text)
const FEEDBACK = /^factory:new:feedback(?:-many)?/
const quoted = (text: unknown) => `“${inItsOwnDirection(String(text ?? '').replace(/\s+/g, ' ').trim()) || 'Untitled'}”`
const BEGUN = new Map([['requirement', 'requirement'], ['blueprint', 'blueprint'], ['workOrder', 'work order'], ['testCase', 'test case'], ['testRun', 'test run'], ['feedback', 'feedback'], ['theme', 'theme']])

const keyIn = (state: Known, id: string): string => FACTORY.flatMap(collection => state[collection] ?? []).find(record => record.id === id)?.key ?? 'a Factory record'

const projectIn = (state: Known, id: string): string => {
  const project = state.projects.find(p => p.id === id)
  return project ? quoted(project.name) : 'a project'
}

function draftName(id: string, state: Known): string {
  const [first = '', kind = '', part = '', record = ''] = id.split(':')
  if (first === 'activity') {
    const label = kind === 'comment' ? 'Comment (draft)' : 'Update (draft)'
    const name = (part === 'project' ? state.projects : state.initiatives)?.find(item => item.id === record)?.name
    return name ? `${label} ${quoted(name)}` : label
  }
  if (first === 'issue') return 'A new issue'
  if (first === 'comment') return part === 'tool' ? `Inputs for a tool on ${kind}` : `An unfinished comment on ${kind}`
  if (first === 'reply') return 'An unfinished reply to a comment'
  if (first === 'attempt') return 'An answer to Legan'
  if (first === 'bot' && kind === 'fact') return 'An unfinished correction of something Legan remembers'
  if (first !== 'factory') return ['work', 'bot', 'session', 'factory-chat'].includes(first) ? 'A message to Legan' : id.includes(':') ? 'Unsent text' : 'A review'
  if (kind === 'comment') return `An unfinished comment on ${keyIn(state, record)}`
  if (kind === 'reply') return 'An unfinished reply to a comment'
  if (kind === 'edit') return `An unfinished edit to ${keyIn(state, record)}`
  if (kind === 'field') return part === 'projects' ? `An unfinished edit to ${projectIn(state, record)}` : 'An unfinished edit to a phase'
  if (kind === 'comment-edit') return 'An unfinished edit to a comment'
  if (kind === 'title') return 'An unfinished title'
  if (kind === 'feedback-form') return 'New feedback'
  if (kind.startsWith('result')) return 'A test result'
  return kind === 'review' ? 'A review' : 'A message to Legan'
}

function startedName(id: string, title: string | undefined): string {
  const kind = /^factory:new:(\w*)/.exec(id)?.[1]
  const what = kind === undefined ? 'issue' : BEGUN.get(kind) ?? 'item'
  if (title) return `New ${what} ${quoted(title)}`
  return what === 'feedback' ? 'New feedback' : `A new ${what}`
}

export function unsentName(item: Unsaved, state: Known): string | null {
  const name = nameOf(item, state)
  if (!name || !item.where) return name
  return name.replace(/ (?:on|to) a Factory record$/, '') + ` in ${item.where}`
}

function nameOf({ collection, id, title }: Unsaved, state: Known): string | null {
  if (collection === 'documents') {
    const document = state.documents.find(d => d.id === id)
    return document ? quoted(document.title) : 'A document'
  }
  if (collection === 'issues') return `${id} ${inItsOwnDirection(state.issues.find(i => i.id === id)?.title ?? '')}`.trim()
  if (collection === 'projects') {
    const project = state.projects.find(p => p.id === id)
    return project ? quoted(project.name) : 'A project'
  }
  if (collection === 'comments') return `A comment on ${id}`
  if (collection === 'deletedComments') return `A deleted comment on ${id}`
  if (collection === 'reactions') return `A reaction on ${id}`
  if (collection === 'messages') return 'A message to Legan'
  if (collection === 'unsent') return draftName(id, state)
  if (collection === 'stops') return 'A stop for a run'
  if (collection === 'tabs') return 'Changes in another tab'
  if (collection === 'started') return startedName(id, title)
  return null
}

export function toTell(left: Unsaved[]): Unsaved[] {
  const listed = new Set(left.filter(({ collection }) => ['issues', 'comments', 'deletedComments'].includes(collection)).map(({ id }) => id))
  const begun = new Set(left.filter(({ collection }) => collection === 'started').map(({ id, app }) => `${FEEDBACK.test(id) ? id.replace(FEEDBACK, 'factory:feedback-form') : `issue:${id}`} ${app ?? ''}`))
  const told = left.filter(({ collection, id, app, history }) => collection !== 'storeOrder' && !(history && listed.has(id)) && !(collection === 'unsent' && begun.has(`${id} ${app ?? ''}`)))
  return told.length ? told : left
}
