import type { ActivityFile, DataOf, Delivery, WebAnswer, MessageSource, RunOutcome, ValueRecord } from '../../../../shared/index.ts'
import { WorkspaceError } from './grammar.ts'
import type { Mutation } from './index.ts'

export const ISSUES_COLLECTION = 'issues'
export const ACTIVITY_COLLECTION = 'activity'
export const INBOX_COLLECTION = 'inbox'
export const SETTINGS_RECORD = { collection: 'storeValues', id: 'settings' } as const

export const SOURCE_KIND: RegExp = /^[a-z][a-z0-9-]{1,30}$/

function checkSource(source: MessageSource | undefined): void {
  if (source && !SOURCE_KIND.test(source.kind)) throw new WorkspaceError('invalid_source', 'A source kind is a channel id: a lower-case slug of 2 to 31 letters, digits and dashes.')
}

export type ActivityEntry = {
  issue: string
  kind: 'comment' | 'event'
  who: string | null
  text: string
  at: string
  attach: ActivityFile[]
  replies?: []
  session?: string
  run?: string
  unsent?: true
  delivery?: Delivery
  source?: MessageSource
  outside?: boolean
  document?: string
  version?: number
}

export type NewIssue = {
  team: string | null
  title: string
  description: string
  status: string
  priority: string
  assignee: string | null
  creator: string | null
  labels: string[]
  project: string | null
  due: null
  dueFull: null
  dueSort: null
  dueDate: null
  parent: string | null
  subscribed: boolean
  createdAt: string
  source?: MessageSource & { message: string; at: string }
  outside: boolean
  importedPrivate?: true
}

export type Write<T> = { mutationId: string; id: string } & T

export const activityAdded = (write: Write<{ entry: ActivityEntry; replaces?: boolean }>): Mutation<'activity'> => {
  checkSource(write.entry.source)
  return { mutationId: write.mutationId, collection: ACTIVITY_COLLECTION, id: write.id, op: 'put', ...(!write.replaces && { baseRev: 0 }), data: write.entry }
}

export const activityLinked = (write: Write<{ session: string; run: string }>): Mutation<'activity'> =>
  ({ mutationId: write.mutationId, collection: ACTIVITY_COLLECTION, id: write.id, op: 'patch', data: { session: write.session, run: write.run, unsent: null } })

export const activityWordsSet = ({ mutationId, id, baseRev, words }: Write<{ baseRev: number; words: Pick<ActivityEntry, 'text' | 'attach' | 'outside'> }>): Mutation<'activity'> =>
  ({ mutationId, collection: ACTIVITY_COLLECTION, id, op: 'patch', baseRev, data: words })

export const activityRemoved = (write: Write<{ baseRev: number }>): Mutation<'activity'> =>
  ({ mutationId: write.mutationId, collection: ACTIVITY_COLLECTION, id: write.id, op: 'delete', baseRev: write.baseRev })

export const issueCreated = (write: Write<{ issue: NewIssue }>): Mutation<'issues'> => {
  checkSource(write.issue.source)
  return { mutationId: write.mutationId, collection: ISSUES_COLLECTION, id: write.id, op: 'put', baseRev: 0, data: write.issue }
}

export const issueDocumentSet = (write: Write<{ document: string }>): Mutation<'issues'> =>
  ({ mutationId: write.mutationId, collection: ISSUES_COLLECTION, id: write.id, op: 'patch', data: { document: write.document } })

export const issueWordsSet = ({ mutationId, id, baseRev, words }: Write<{ baseRev: number; words: Partial<Pick<NewIssue, 'title' | 'description'>> }>): Mutation<'issues'> =>
  ({ mutationId, collection: ISSUES_COLLECTION, id, op: 'patch', baseRev, data: words })

export const issueMarked = (write: Write<object>): Mutation<'issues'> =>
  ({ mutationId: write.mutationId, collection: ISSUES_COLLECTION, id: write.id, op: 'patch', data: { outside: true, web: null } })

export const issueWebSet = (write: Write<{ web: WebAnswer | null; mark: boolean }>): Mutation<'issues'> =>
  ({ mutationId: write.mutationId, collection: ISSUES_COLLECTION, id: write.id, op: 'patch', data: { web: write.web, ...(write.mark && { outside: true }) } })

const objectOf = (value: unknown): Record<string, unknown> | null =>
  value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null

export const isOutside = (data: Readonly<Record<string, unknown>>): boolean =>
  data['outside'] === true || (data['outside'] !== false && objectOf(data['source']) !== null)

export async function readsOutside(issue: DataOf<'issues'>, read: (collection: string, id: string) => Promise<Record<string, unknown> | null | undefined>): Promise<boolean> {
  const { document, files, project } = issue
  const around = typeof project === 'string' ? await read('projects', project) : null
  if (around?.['outside'] === true) return true
  if (typeof document === 'string' && (await read('documents', document))?.['outside'] === true) return true
  if (!Array.isArray(files) || !files.length) return false
  const listed = around?.['files']
  const kept = new Set<string>()
  if (Array.isArray(listed)) for (const item of listed) {
    const file = objectOf(item)
    const id = file?.['fileId'] ?? file?.['id']
    if (file?.['outside'] !== true && file?.['usedByLegan'] !== false && typeof id === 'string') kept.add(id)
  }
  return files.some(item => {
    const id = objectOf(item)?.['fileId']
    return typeof id === 'string' && id.length > 0 && !kept.has(id)
  })
}

export const leganMayRead = (issue: Readonly<Record<string, unknown>>): boolean => !issue['importedPrivate'] || !!issue['project']

export type { RunOutcome }

export type RunNotice = { outcome: RunOutcome; session: string; issue: string | null; run: string; at: string; computer?: string | null; detail?: string | null; says?: string; quiet?: boolean }

type NoticeRule = { line: (notice: RunNotice) => string; adds?: string; rewrites?: 'read' | 'unread' }

const said = (line: string) => () => line

const NOTICES: Record<RunOutcome, NoticeRule> = {
  queued: { line: said('Waiting to start'), rewrites: 'read' },
  working: { line: said('Legan is working on this'), rewrites: 'read' },
  waiting_input: { line: said('Legan needs your input'), adds: 'agentInput' },
  done: { line: said('Legan finished working on this'), adds: 'draftReady' },
  failed: { line: said('Legan couldn’t finish'), adds: 'agentInput' },
  stopped: { line: said('You stopped Legan'), rewrites: 'read' },
  interrupted: { line: said('Legan stopped before finishing'), adds: 'agentInput', rewrites: 'unread' },
  lost: { line: n => `Legan lost contact with ${n.computer ? `“${n.computer}”` : 'the computer'}`, adds: 'agentInput', rewrites: 'unread' },
}

const lineOf = (notice: RunNotice): string => notice.says ?? NOTICES[notice.outcome].line(notice)

export const noticeRewrites = (outcome: RunOutcome): boolean => NOTICES[outcome].rewrites !== undefined

export const noticeAdds = (outcome: RunOutcome): boolean => NOTICES[outcome].adds !== undefined

export const noticeRewritten = (write: Write<{ notice: RunNotice }>): Mutation<'inbox'> => {
  const rule = NOTICES[write.notice.outcome]
  const unread = rule.rewrites === 'unread' && !write.notice.quiet
  return {
    mutationId: write.mutationId,
    collection: INBOX_COLLECTION,
    id: write.id,
    op: 'patch',
    data: { run: write.notice.run, outcome: write.notice.outcome, line: lineOf(write.notice), detail: write.notice.detail ?? null, read: !unread, ...(unread && { at: write.notice.at }) },
  }
}

export const noticeWanted = (settings: ValueRecord<'settings'> | null, outcome: RunOutcome): boolean => {
  const setting = NOTICES[outcome].adds
  return !setting || objectOf(objectOf(settings?.value)?.['notifications'])?.[setting] !== false
}

export const noticeAdded = (write: Write<{ notice: RunNotice }>): Mutation<'inbox'> => ({
  mutationId: write.mutationId,
  collection: INBOX_COLLECTION,
  id: write.id,
  op: 'put',
  data: {
    issue: write.notice.issue,
    session: write.notice.session,
    run: write.notice.run,
    who: 'legan',
    kind: 'agent',
    outcome: write.notice.outcome,
    line: lineOf(write.notice),
    detail: write.notice.detail ?? null,
    at: write.notice.at,
    read: false,
    archived: false,
    snoozed: null,
  },
})

export type Issue = {
  id: string
  title: string | null
  description: string | null
  status: string | null
  team: string | null
  project: string | null
  assignee: string | null
  creator: string | null
  document: string | null
}

const text = (value: unknown) => (typeof value === 'string' ? value : null)

export const issueOf = (id: string, data: DataOf<'issues'>): Issue => ({
  id,
  title: text(data['title']),
  description: text(data['description']),
  status: text(data['status']),
  team: text(data['team']),
  project: text(data['project']),
  assignee: text(data['assignee']),
  creator: text(data['creator']),
  document: text(data['document']),
})
