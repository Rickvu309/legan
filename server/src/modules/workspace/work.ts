import type { Mutation } from './index.ts'
import { WorkspaceError } from './mutate.ts'

export const ISSUES_COLLECTION = 'issues'
export const ACTIVITY_COLLECTION = 'activity'
export const INBOX_COLLECTION = 'inbox'
export const SETTINGS_RECORD = { collection: 'storeValues', id: 'settings' }

export type ActivityFile = { fileId: string; name: string; path?: string }

export const SOURCE_KIND: RegExp = /^[a-z][a-z0-9-]{1,30}$/

export type MessageSource = { kind: string; from: string; name: string | null }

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
  source?: MessageSource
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
  source: MessageSource & { message: string; at: string }
}

export type Write<T> = { mutationId: string; id: string } & T

export const activityAdded = (write: Write<{ entry: ActivityEntry }>): Mutation => {
  checkSource(write.entry.source)
  return { mutationId: write.mutationId, collection: ACTIVITY_COLLECTION, id: write.id, op: 'put', baseRev: 0, data: write.entry }
}

export const activityLinked = (write: Write<{ session: string; run: string }>): Mutation =>
  ({ mutationId: write.mutationId, collection: ACTIVITY_COLLECTION, id: write.id, op: 'patch', data: { session: write.session, run: write.run } })

export const issueCreated = (write: Write<{ issue: NewIssue }>): Mutation => {
  checkSource(write.issue.source)
  return { mutationId: write.mutationId, collection: ISSUES_COLLECTION, id: write.id, op: 'put', baseRev: 0, data: write.issue }
}

export const issueDocumentSet = (write: Write<{ document: string }>): Mutation =>
  ({ mutationId: write.mutationId, collection: ISSUES_COLLECTION, id: write.id, op: 'patch', data: { document: write.document } })

export type RunOutcome = 'queued' | 'working' | 'waiting_input' | 'done' | 'failed' | 'stopped' | 'lost'

export type RunNotice = { outcome: RunOutcome; session: string; issue: string | null; run: string; at: string }

type NoticeRule = { line: string } & ({ adds: string } | { rewrites: 'read' | 'unread' })

const NOTICES: Record<RunOutcome, NoticeRule> = {
  queued: { line: 'Waiting to start', rewrites: 'read' },
  working: { line: 'Legan is working on this', rewrites: 'read' },
  waiting_input: { line: 'Legan needs your input', adds: 'agentInput' },
  done: { line: 'Legan finished working on this', adds: 'draftReady' },
  failed: { line: 'Legan couldn’t finish', adds: 'agentInput' },
  stopped: { line: 'You stopped Legan', rewrites: 'read' },
  lost: { line: 'Legan lost contact with the computer', rewrites: 'unread' },
}

export const noticeRewrites = (outcome: RunOutcome): boolean => 'rewrites' in NOTICES[outcome]

const objectOf = (value: unknown): Record<string, unknown> | null =>
  value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null

export const noticeRewritten = (write: Write<{ notice: RunNotice }>): Mutation => {
  const rule = NOTICES[write.notice.outcome]
  const unread = 'rewrites' in rule && rule.rewrites === 'unread'
  return {
    mutationId: write.mutationId,
    collection: INBOX_COLLECTION,
    id: write.id,
    op: 'patch',
    data: { run: write.notice.run, outcome: write.notice.outcome, line: rule.line, read: !unread, ...(unread && { at: write.notice.at }) },
  }
}

export const noticeWanted = (settings: Record<string, unknown> | null, outcome: RunOutcome): boolean => {
  const rule = NOTICES[outcome]
  return !('adds' in rule) || objectOf(objectOf(settings?.['value'])?.['notifications'])?.[rule.adds] !== false
}

export const noticeAdded = (write: Write<{ notice: RunNotice }>): Mutation => ({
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
    line: NOTICES[write.notice.outcome].line,
    at: write.notice.at,
    read: false,
    archived: false,
    snoozed: null,
  },
})

export type Issue = {
  id: string
  title: string | null
  status: string | null
  team: string | null
  project: string | null
  assignee: string | null
  creator: string | null
  document: string | null
}

const text = (value: unknown) => (typeof value === 'string' ? value : null)

export const issueOf = (id: string, data: Record<string, unknown>): Issue => ({
  id,
  title: text(data['title']),
  status: text(data['status']),
  team: text(data['team']),
  project: text(data['project']),
  assignee: text(data['assignee']),
  creator: text(data['creator']),
  document: text(data['document']),
})
