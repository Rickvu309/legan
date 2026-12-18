import type { Mutation } from './index.ts'

export const ISSUES_COLLECTION = 'issues'
export const ACTIVITY_COLLECTION = 'activity'

export type ActivityFile = { fileId: string; name: string; path?: string }

export type MessageSource = { kind: 'email' | 'telegram'; from: string; name: string | null }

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

export const activityAdded = (write: Write<{ entry: ActivityEntry }>): Mutation =>
  ({ mutationId: write.mutationId, collection: ACTIVITY_COLLECTION, id: write.id, op: 'put', baseRev: 0, data: write.entry })

export const activityLinked = (write: Write<{ session: string; run: string }>): Mutation =>
  ({ mutationId: write.mutationId, collection: ACTIVITY_COLLECTION, id: write.id, op: 'patch', data: { session: write.session, run: write.run } })

export const issueCreated = (write: Write<{ issue: NewIssue }>): Mutation =>
  ({ mutationId: write.mutationId, collection: ISSUES_COLLECTION, id: write.id, op: 'put', baseRev: 0, data: write.issue })

export const issueDocumentSet = (write: Write<{ document: string }>): Mutation =>
  ({ mutationId: write.mutationId, collection: ISSUES_COLLECTION, id: write.id, op: 'patch', data: { document: write.document } })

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
