import type { Collection, SyncedKey } from '../../../../shared/index.ts'
import type { Tx } from '../../platform/index.ts'
import type { Reader, WorkspaceRecord } from './index.ts'

const person = Object.freeze({ by: 'person' } as const)
export type Reads = 'owner' | 'workspace' | 'document' | 'sources' | 'place' | 'projectFiles' | typeof person

export type WhenRead = (tx: Tx, reader: Pick<Reader, 'workspace' | 'person'>, records: readonly WorkspaceRecord[], reading: { alone: boolean; projectOpen(id: string): boolean }) => Promise<ReadonlyMap<WorkspaceRecord, Readonly<Record<string, unknown>>>>

export const inventory = Object.freeze({
  people: 'place',
  teams: 'place',
  labels: 'place',
  projects: 'projectFiles',
  initiatives: 'owner',
  issues: 'place',
  documents: 'document',
  savedViews: 'place',
  inbox: 'sources',
  runs: 'sources',
  agentSessions: 'sources',
  invites: 'owner',
  orgViews: 'place',
  automations: 'place',
  computers: person,
  agentRuns: 'sources',
  documentVersions: 'document',
  channelMessages: 'sources',
  reviews: 'sources',
  sessions: 'owner',
  connections: 'owner',
  labelGroups: 'place',
  templates: 'place',
  invoices: 'owner',
  auditLog: 'owner',
  documentTemplates: 'workspace',
  documentGuidelines: 'workspace',
  deckTemplates: 'workspace',
  deletedDocuments: 'document',
  library: 'document',
  updates: 'place',
  requirements: 'place',
  blueprints: 'place',
  factoryRevisions: 'place',
  workOrders: 'place',
  workAttempts: 'place',
  workReviews: 'place',
  specProposals: 'place',
  guidanceNotes: 'place',
  workDeliveries: 'place',
  checkTries: 'place',
  agentAccounts: person,
  hubs: person,
  aiSources: person,
  hubUses: person,
  hubPlans: person,
  factoryPhases: 'place',
  factoryComments: 'place',
  factorySuggestions: 'place',
  testCases: 'place',
  testRuns: 'place',
  testResults: 'place',
  feedback: 'place',
  feedbackThemes: 'place',
  workspace: 'owner',
  agent: 'owner',
  favorites: 'owner',
  issuesList: 'owner',
  inboxView: 'owner',
  searchView: 'owner',
  projectsView: 'owner',
  initiativesView: 'owner',
  viewsView: 'owner',
  recents: 'owner',
  workView: 'owner',
  documentView: 'owner',
  agentModel: 'owner',
  agentStarred: 'owner',
  sidebar: 'owner',
  computer: 'owner',
  channels: 'owner',
  reviewsPending: 'owner',
  settings: 'owner',
  importJob: 'owner',
  pins: 'owner',
  factoryViews: 'owner',
  activity: 'sources',
  homeDocumentViews: 'owner',
  orgPeople: 'owner',
  accessRequests: 'owner',
  automationRuns: 'owner',
  teamActivity: 'place',
  labelMeta: 'place',
  drafts: 'owner',
  storeValues: 'place',
  storeOrder: 'owner',
} satisfies Record<Collection | SyncedKey, Reads>)

export function readsFor(collection: string): Reads {
  return Object.hasOwn(inventory, collection) ? inventory[collection as keyof typeof inventory] : 'owner'
}

export function registeredReads(collection: string, reads: Reads): Reads {
  const expected = readsFor(collection)
  if (expected === reads || (expected === person && typeof reads === 'object' && reads?.by === 'person')) return expected
  throw new Error(`The workspace collection ${collection} needs its declared read policy.`)
}

export const personCollections = Object.freeze(Object.keys(inventory).filter(key => readsFor(key) === person))

const sharedPersonRows = new WeakSet<WorkspaceRecord>()
export const canSharePersonRow = (collection: string): boolean => collection === 'computers'

export function markSharedPersonRow<R extends WorkspaceRecord>(record: R, owner: string | null | undefined): R {
  if (owner === null && canSharePersonRow(record.collection)) sharedPersonRows.add(record)
  return record
}

export const completesRead = (record: WorkspaceRecord, policies: ReadonlyMap<string, WhenRead>): boolean =>
  policies.has(record.collection) && (!canSharePersonRow(record.collection) || sharedPersonRows.has(record))

export const completesDeletion = (record: WorkspaceRecord): boolean => sharedPersonRows.has(record)

export function personSql(collectionsParameter: number, personParameter: number, alias?: 'r' | 'c'): string {
  const prefix = alias === 'r' ? 'r.' : alias === 'c' ? 'c.' : ''
  return `(${prefix}collection <> all($${collectionsParameter}::text[]) or coalesce(${prefix}person, ${prefix}account_id) = $${personParameter})`
}

export function projectFiles(data: Readonly<Record<string, unknown>>, readable: ReadonlySet<string>) {
  if (!Array.isArray(data['files'])) return data
  const files = data['files'].map((file: unknown) => {
    if (!file || typeof file !== 'object' || Array.isArray(file)) return file
    const { text: _text, excerpt: _excerpt, ...rest } = file as Record<string, unknown>
    const id = rest['fileId']
    return typeof id === 'string' && id && readable.has(id) ? file : rest
  })
  return { ...data, files }
}

const reasons = ['outside', 'samples', 'repair'] as const
export type Reason = typeof reasons[number]

export function checkReason(reason: Reason) {
  if (!reasons.includes(reason)) throw new Error('Internal reads need a known reason.')
}
