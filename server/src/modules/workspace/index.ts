import type { FactoryLossHandler, TeamAccessHandler, TeamRenameNotice } from './rights.ts'
import { connectInvitations } from './invitations.ts'
import { historyMemoryFor } from './historyMemory.ts'
import type { DataOf, DocAccessRole } from '../../../../shared/index.ts'
import { HttpError, newId, type AccountId, type Module, type Queryable, type Tx } from '../../platform/index.ts'
import { identity, type IdentityHandle } from '../identity/index.ts'
import { fileLinksIn, noteLinked, type LinkedFiles } from './attaching.ts'
import { fileHoldersIn, type FileHolder } from './fileHolders.ts'
import { filesOf } from './recordFiles.ts'
import { WorkspaceError } from './grammar.ts'
import { LIMITS, recordTooLarge } from './limits.ts'
import { applyBatch, applyMutations, CHANNEL, fittedTitle, inTx, markInPlace, unmarkInPlace } from './mutate.ts'
import { canSharePersonRow, checkReason, type inventory, personCollections, readsFor, registeredReads, type Reads, type Reason, type WhenRead } from './policy.ts'
import { ownId, plainId } from './own.ts'
import { PERSON_KEYS, replayKey } from './replay.ts'
import type { PageAgents } from '../../platform/pageAgents/pageAgents.ts'
import { applyInParts } from './parts.ts'
import { nextIssueId, noteNumbers } from './issueNumbers.ts'
import { countVersions, idsFor, isTransaction, pastFor, readAnyOutside, readAtTake, readChangedByOthers, readChanges, readClosedDocuments, readClosedIssues, readClosedRefs, readFor, readIds, readKnown, readLastChanges, readList, readMadeAgain, readOldLinks, readOne, readOrigins, readPast, readProposalVersions, readSnapshot, readTrueSince, readValue, type ChangesSince, type ProposalSource, type Link, type Ref, type RefOptions, UNKNOWN_ORIGIN } from './read.ts'
import { placeRolesIn, readingIn, soleOwner, storedPerson } from './reading.ts'
import { workspaceRoutes } from './routes.ts'
import { createSubscriptions } from './subscribe.ts'
import { allowedWeb, withOwnWeb, PLACE_FIELDS } from './recordAccess.ts'
import { activitySources, fieldsSql, gateIn, openBeside, sourcesOpenIn, visibleIn, type Sources } from './visible.ts'
import { openTo } from './openTo.ts'
import { projectSource, readSourceKinds, rowsNamed, rowsThen, sourceId, type SourceKind } from './sources.ts'
import { noteTried, readHasWritten, readHasWrittenElsewhere, readIsFree, watchWrites } from './watched.ts'
import { writesInto, type Writes } from './writesInto.ts'
import { writeAs } from './writing.ts'
import { agentWrites, type AgentWrites } from './agent/index.ts'
import { milestoneNames } from './agent/projects.ts'
import { AGENT_WORDS, signatureOf, wordsSaid, type Agent } from './agent/signing.ts'
import { ACTIVITY_COLLECTION, INBOX_COLLECTION, ISSUES_COLLECTION, SETTINGS_RECORD, activityAdded, activityLinked, activityRemoved, activityWordsSet, readsOutside, issueCreated, issueDocumentSet, issueWordsSet, isOutside, leganMayRead, issueMarked, issueOf, issueWebSet, noticeAdded, noticeAdds, noticeRewrites, noticeRewritten, noticeWanted, type ActivityEntry, type Issue, type NewIssue, type RunNotice, type Write } from './work.ts'

export { WorkspaceError }
export { activeTeamIncludes } from './teamAccess.ts'
export { LIMITS as WORKSPACE_LIMITS } from './limits.ts'
export { ACTIVITY_COLLECTION, type ActivityEntry, type Issue, type RunOutcome } from './work.ts'

export type Reader = Awaited<ReturnType<IdentityHandle['requireReader']>>

type ServerOrigin = `server:${string}`

export type Origin = 'browser' | ServerOrigin

type Personal = { [K in keyof typeof inventory]: typeof inventory[K] extends { by: 'person' } ? K : never }[keyof typeof inventory]
type Ownership<C extends string> = string extends C ? { person?: AccountId | null } : C extends 'computers' ? { person: AccountId | null } : C extends Personal ? { person: AccountId } : { person?: never }

type MutationKey<C extends string> = { mutationId: string; collection: C; id: string; baseRev?: number; from?: Record<string, unknown>; fromLong?: Record<string, string> }

export type Mutation<C extends string = string> = MutationKey<C> & (
  | ({ op: 'put'; data?: DataOf<C> } & Ownership<C>)
  | ({ op: 'patch'; data?: Partial<DataOf<C>> } & Ownership<C>)
  | { op: 'delete'; data?: Record<string, unknown>; person?: string extends C ? AccountId | null : C extends Personal ? AccountId : never }
)

export type WorkspaceRecord<C extends string = string> = {
  collection: C
  id: string
  data: DataOf<C> | null
  rev: number
  deleted: boolean
}

export type RefusalReason = 'invalid_mutation' | 'invalid_collection' | 'invalid_id' | 'too_deep' | 'too_large' | 'not_found' | 'deleted' | 'server_owned' | 'switched_off' | 'taken_out' | 'forbidden' | 'identifier_taken' | 'agent_not_open' | 'order_refused'

export type Outcome =
  | { status: 'applied'; seq: number; record: WorkspaceRecord }
  | { status: 'conflict'; record: WorkspaceRecord | null }
  | { status: 'refused'; reason: RefusalReason; message: string; record?: WorkspaceRecord }

type Taken = Extract<Outcome, { status: 'applied' }> | { status: 'refused'; reason: RefusalReason }

export type MutationResult = { mutationId: string } & (Outcome | { status: 'duplicate'; first: Outcome })

export type Change = {
  seq: number
  collection: string
  id: string
  op: 'put' | 'patch' | 'delete'
  data: Record<string, unknown> | null
  rev: number
  deleted: boolean
  origin: Origin
  mutationId: string
}

export type Snapshot = { seq: number; records: WorkspaceRecord[]; numbers: Record<string, number> }


type WrittenRecord = { id: string; before: Readonly<Record<string, unknown>> | null; after: Readonly<Record<string, unknown>> }

type Author = Reader & { agent?: Agent }

type Written = (txForOwnerTablesOnly: Tx, author: Author, records: readonly WrittenRecord[]) => Promise<void>

type Marks = Readonly<Record<string, (data: Readonly<Record<string, unknown>>) => boolean>>

type Words = (data: Readonly<Record<string, unknown>>) => Readonly<Record<string, unknown>>

type Refuses = (tx: Tx, writer: Reader, id: string, before: Readonly<Record<string, unknown>> | null, next: Readonly<Record<string, unknown>>, guarded: ReadonlySet<string>) => Promise<{ reason: RefusalReason; text: string } | null>

export type Policy = { history?: (data: Record<string, unknown>) => Record<string, unknown>; owner: string; reads: Reads; refuses?: Refuses; whenRead?: WhenRead; titleField?: string; rewrite?: (change: { origin: Origin; id: string; before: Readonly<Record<string, unknown>> | null; next: Readonly<Record<string, unknown>>; read: (collection: string, id: string) => Promise<Readonly<Record<string, unknown>> | null>; past: (fields: readonly string[]) => Promise<readonly Readonly<Record<string, unknown>>[]> }) => Promise<Record<string, unknown>>; serverOwned?: boolean; serverCreated?: boolean; strictFields?: readonly string[]; serverOwnedFields?: readonly string[]; undeletedFields?: readonly string[]; undeleted?: (tx: Tx, accountId: AccountId, id: string, last: Readonly<Record<string, unknown>>) => Promise<Readonly<Record<string, unknown>>>; stampedFields?: readonly string[]; derived?: (data: Readonly<Record<string, unknown>>, before: Readonly<Record<string, unknown>> | null, author: Author) => Readonly<Record<string, unknown>>; marks?: Marks; listMarks?: Readonly<Record<string, Marks>>; words?: Words; signs?: string; signsIn?: { list: string; text: string }; openWhile?: (settings: unknown) => boolean; takes?: (tx: Tx, accountId: AccountId, mutation: Mutation, reader: Reader) => Promise<Taken>; written?: Written; removed?: (txForOwnerTablesOnly: Tx, accountId: AccountId, ids: readonly string[]) => Promise<void> }

type Options = { tx?: Tx }
type WriteOptions = Options & { whenShared?: () => readonly Mutation[]; page?: PageAgents; agent?: Agent; restoring?: boolean }
type Reading = { tx?: Queryable }

type IsSource = (id: string, ...as: readonly SourceKind[]) => boolean

export type WorkspaceHandle = {
  onNoticeSources(provider: NonNullable<Parameters<typeof gateIn>[3]>): void
  closedSources(reader: Reader, ids: readonly string[], options?: Reading): Promise<IsSource>
  closedThen<S extends { id: string; at: Date }>(reader: Reader, sources: readonly S[], options?: Reading): Promise<(source: S) => boolean>
  sourceKinds(accountId: AccountId, sources: readonly string[], options?: Reading): Promise<Record<string, SourceKind[]>>
  projectSource(id: string): string
  closedRunSources(tx: Tx, reader: Reader, ids: readonly string[]): Promise<IsSource>
  openRunSources(tx: Tx, reader: Reader, ids: readonly string[]): Promise<IsSource>
  isAlone(tx: Tx, reader: Reader): Promise<boolean>
  mayUseFactory(tx: Tx, reader: Reader, projects: readonly string[], options?: { settled?: boolean; order?: string }): Promise<boolean>
  replayKey(reader: Reader, id: string): string
  signatureOf(agent: Agent): Agent
  canReadProposedIssue(tx: Tx, reader: Reader, data: Pick<NewIssue, 'team' | 'project' | 'importedPrivate'>): Promise<boolean>
  openIssues(tx: Tx, reader: Reader, ids: readonly string[]): Promise<ReadonlySet<string>>
  openTeam(tx: Tx, reader: Reader, id: string): Promise<WorkspaceRecord<'teams'> | null>
  allowedWeb(reader: Reader, web: unknown, carried?: readonly { id: string; outside?: unknown; agentWords?: unknown }[]): boolean
  storedPerson(reader: Reader): string
  documentWriter(tx: Tx, reader: Reader, id: string, phase: 'check' | 'write'): Promise<DocAccessRole | null>
  mutate<C extends string>(writer: AccountId | Reader, origin: Origin, mutations: readonly Mutation<C>[], options?: { tx?: Tx; page?: PageAgents; agent?: Agent; restoring?: boolean }): Promise<MutationResult[]>
  mutateInParts(writer: AccountId | Reader, mutations: readonly Mutation[], page?: PageAgents): Promise<MutationResult[] | null>
  snapshot(accountId: AccountId, person?: AccountId): Promise<Snapshot>
  get<C extends string>(reader: AccountId | Reader, collection: C, id: string, options?: { tx?: Tx }): Promise<WorkspaceRecord<C> | null>
  everyId(reader: AccountId | Reader, collection: string, options?: Reading): Promise<string[]>
  proposalVersions(accountId: AccountId, issues: readonly string[], source: ProposalSource, options?: Reading): ReturnType<typeof readProposalVersions>
  versions(accountId: AccountId, collection: string, upTo: number, options?: Reading): Promise<number>
  list<C extends string>(reader: AccountId | Reader, collection: C, options?: { tx?: Queryable; ids?: readonly string[]; fields?: readonly string[]; issue?: string; testCases?: readonly string[] }): Promise<WorkspaceRecord<C>[]>
  issueCandidates(accountId: AccountId, options: { ids: readonly string[]; dueBy: string; closed: ReadonlySet<string | undefined>; fields: readonly string[] }): Promise<WorkspaceRecord<'issues'>[]>
  changesSince(accountId: AccountId, after: number, options?: { limit?: number; person?: AccountId; visibleSeq?: boolean }): Promise<ChangesSince>
  wakeReaders(tx: Tx, accountId: AccountId): Promise<void>
  watchWrites: typeof watchWrites
  hasWritten(tx: Tx, accountId: AccountId): Promise<boolean>
  hasWrittenElsewhere(tx: Tx, accountId: AccountId): Promise<boolean>
  isFree(tx: Tx, accountId: AccountId, collection: string, id: string): Promise<boolean>
  nextIssueId(tx: Tx, accountId: AccountId, team: string | null): Promise<string>
  subscribe(accountId: AccountId, onChange: () => void): Promise<() => void>
  forLegan(workspace: AccountId, reason: Reason): {
    get<C extends string>(collection: C, id: string, options?: Reading): Promise<WorkspaceRecord<C> | null>
    list<C extends string>(collection: C, options?: Reading): Promise<WorkspaceRecord<C>[]>
  }
  policy(collection: string, rules: Policy): void
  onProjectRemoval(handler: NonNullable<Policy['removed']>): void
  onProjectsDeleted(handler: (tx: Tx, workspace: AccountId, documents: readonly string[]) => Promise<void>): void
  onFactoryAccessLost(handler: FactoryLossHandler): void
  onTeamAccessMoved(handler: TeamAccessHandler): void
  onTeamRenameNotice(handler: TeamRenameNotice): void
  factoryWorkEnded: {
    mark(tx: Tx, workspace: AccountId, ids: readonly string[]): Promise<void>
    has(tx: Tx, workspace: AccountId, ids: readonly string[]): Promise<ReadonlySet<string>>
    clear(tx: Tx, workspace: AccountId, ids: readonly string[]): Promise<void>
  }
  onRightsMoved(handler: (tx: Tx, accountId: AccountId) => Promise<void>): void
  onIssuesDeleted(handler: (tx: Tx, accountId: AccountId, issues: readonly { id: string; isPrivate: boolean }[]) => Promise<void>): void
  issue(accountId: AccountId, id: string, options?: Options): Promise<Issue | null>
  addActivity(accountId: AccountId, origin: ServerOrigin, write: Write<{ entry: ActivityEntry; replaces?: boolean }>, options?: Options): Promise<MutationResult>
  linkActivity(accountId: AccountId, origin: ServerOrigin, write: Write<{ session: string; run: string }>, options?: Options): Promise<MutationResult>
  setActivityWords(accountId: AccountId, origin: ServerOrigin, write: Parameters<typeof activityWordsSet>[0], options?: Options): Promise<MutationResult>
  removeActivity(accountId: AccountId, origin: ServerOrigin, write: Write<{ baseRev: number }>, options?: Options): Promise<MutationResult>
  createIssue(accountId: AccountId, origin: ServerOrigin, write: Write<{ issue: NewIssue }>, options?: Options): Promise<MutationResult>
  setIssueDocument(accountId: AccountId, origin: ServerOrigin, write: Write<{ document: string }>, options?: Options): Promise<MutationResult>
  setIssueWords(accountId: AccountId, origin: ServerOrigin, write: Write<{ baseRev: number; words: Partial<Pick<NewIssue, 'title' | 'description'>> }>, options?: Options): Promise<MutationResult>
  fittedTitle(title: string, stored?: string): string
  isOutside(data: Readonly<Record<string, unknown>>): boolean
  leganMayRead(issue: Readonly<Record<string, unknown>>): boolean
  closedIssues(accountId: AccountId, ids: readonly string[], options?: Reading & { onlyKnown?: boolean }): Promise<ReadonlySet<string>>
  closedDocuments(accountId: AccountId, ids: readonly string[], options?: Reading): Promise<ReadonlyMap<string, string[]>>
  atTake(tx: Tx, accountId: AccountId, ids: readonly string[]): ReturnType<typeof readAtTake>
  anyOutside(q: Queryable, accountId: AccountId, ids: readonly string[]): Promise<boolean>
  closedRefs<R extends Ref>(accountId: AccountId, refs: readonly R[], options?: Reading & RefOptions): Promise<(R & { gone: boolean; again: boolean })[]>
  readonly unknownOrigin: string
  withOrigins(accountId: AccountId, ids: readonly string[], options?: Reading): Promise<string[]>
  oldLinks<L extends Link>(accountId: AccountId, collection: 'activity' | 'documents', links: readonly L[], options?: Reading): Promise<ReadonlySet<L>>
  lastChanges(tx: Tx, accountId: AccountId, collection: string, ids: readonly string[]): Promise<ReadonlyMap<string, { at: Date; seq: number }>>
  madeAgainAt(accountId: AccountId, issueIds: readonly string[], options?: Reading): Promise<ReadonlyMap<string, Date>>
  known(reader: AccountId | Reader, ids: readonly string[], options?: { tx?: Queryable }): Promise<string[]>
  past(reader: AccountId | Reader, collection: string, id: string, fields: readonly string[], options?: Options & { upTo?: number | null; lastOnly?: boolean }): Promise<Readonly<Record<string, unknown>>[]>
  trueSince(accountId: AccountId, collection: string, id: string, path: readonly string[], since: number | null, options?: Options): Promise<{ rev: number; now: boolean; from: number } | null>
  changedByOthers(accountId: AccountId, origin: ServerOrigin, collection: string, id: string, fields: readonly string[], options?: Options): Promise<ReadonlySet<string>>
  madeFor(tx: Tx, asker: Reader, place: Readonly<Record<string, unknown>>, sources: () => Promise<Sources | null>): Promise<{ owner: string; keepsPlace: boolean } | 'erased' | null>
  writesInto(tx: Tx, asker: Reader, documentId: string, sources: () => Promise<Sources | null>): Promise<Writes>
  openTo(reader: Reader, documentIds: readonly string[], options?: Options): Promise<ReadonlySet<string>>
  openBeside(tx: Tx, accountId: AccountId, issueId: string, documentIds: readonly string[]): Promise<ReadonlySet<string>>
  fileHolders(tx: Tx, reader: Reader, fileIds: readonly string[]): Promise<ReadonlyMap<string, FileHolder[]>>
  mayLinkFiles(tx: Tx, reader: Reader, collection: string, id: string, data: Record<string, unknown>): Promise<boolean>
  filesIn(collection: string, data: Readonly<Record<string, unknown>> | null): readonly string[]
  onFilesLinked(files: LinkedFiles): void
  markOutside(accountId: AccountId, origin: ServerOrigin, write: Write<object>, options?: Options): Promise<MutationResult>
  markInPlace(tx: Tx, accountId: AccountId, collection: string, ids: readonly string[]): Promise<void>
  unmarkInPlace(tx: Tx, accountId: AccountId, collection: string, clean: () => Promise<readonly string[]>): Promise<void>
  allowWeb(writer: AccountId | Reader, id: string, input: { requestId: string; allowed: boolean }): Promise<WorkspaceRecord<'issues'>>
  notify(accountId: AccountId, origin: ServerOrigin, write: Write<{ notice: RunNotice; person?: AccountId }>, options?: Options): Promise<MutationResult | null>
  readonly forAgents: AgentWrites
  listenerCount(): number
}

const note = (tx: Tx, accountId: AccountId, byPerson: boolean, mutations: readonly Pick<Mutation, 'collection' | 'id' | 'data'>[], results: readonly MutationResult[]) => {
  noteTried(tx, byPerson, mutations, results)
  noteNumbers(tx, accountId, mutations)
}

export const workspace: Module<WorkspaceHandle> = {
  name: 'workspace',
  migrations: new URL('./migrations/', import.meta.url),
  start(platform, use) {
    platform.shutdown.addEventListener('abort', historyMemoryFor(platform.db).close, { once: true })
    const movedHandlers: Parameters<WorkspaceHandle['onRightsMoved']>[0][] = []
    const moved = async (tx: Tx, accountId: AccountId): Promise<void> => {
      for (const handler of movedHandlers) await handler(tx, accountId)
    }
    const signedIn = use(identity)
    const factoryLossHandlers: FactoryLossHandler[] = []
    const teamAccessHandlers: TeamAccessHandler[] = []
    const factoryLost: FactoryLossHandler = async (tx, accountId, losses) => {
      for (const handler of factoryLossHandlers) await handler(tx, accountId, losses)
    }
    signedIn.onFactoryLost((tx, { workspace: accountId, person }) => factoryLost(tx, accountId, [{ person, projects: null }]))
    const people: Parameters<typeof writeAs>[3] = {
      membershipIn: (...asked) => signedIn.membershipIn(...asked),
      membersIn: (...asked) => signedIn.membersIn(...asked),
      advanceReaders: (...asked) => signedIn.advanceReaders(...asked),
      moved,
      async teamsMoved(tx, accountId, teams) {
        for (const handler of teamAccessHandlers) await handler(tx, accountId, teams)
      },
      factoryLost,
      factoryOpen: accountId => platform.config.factoryMembersFor === 'all' || platform.config.factoryMembersFor.has(accountId),
    }
    const rules = new Map<string, Policy>([
      [ISSUES_COLLECTION, { owner: 'workspace', reads: readsFor(ISSUES_COLLECTION), titleField: 'title', serverOwnedFields: ['web', AGENT_WORDS], undeletedFields: ['web', AGENT_WORDS], marks: { outside: isOutside }, words: ({ title, description }) => ({ title, description }) }],
      [ACTIVITY_COLLECTION, { owner: 'workspace', reads: readsFor(ACTIVITY_COLLECTION), marks: { outside: isOutside }, words: wordsSaid, signs: 'text' }],
      [INBOX_COLLECTION, { owner: 'workspace', reads: readsFor(INBOX_COLLECTION), signs: 'line' }],
      ['auditLog', { owner: 'workspace', reads: readsFor('auditLog'), signs: 'event' }],
      ['people', { owner: 'workspace', reads: readsFor('people') }],
      ['labels', { owner: 'workspace', reads: readsFor('labels'), marks: { outside: ({ outside }) => outside === true }, words: ({ name }) => ({ name }) }],
      ['teams', { owner: 'workspace', reads: readsFor('teams') }],
      ['projects', { owner: 'workspace', reads: readsFor('projects'), titleField: 'name', serverOwnedFields: [AGENT_WORDS], undeletedFields: [AGENT_WORDS], marks: { outside: ({ outside }) => outside === true }, listMarks: { files: { outside: file => file['outside'] === true } }, signsIn: { list: 'activity', text: 'text' }, words: ({ name, summary, description, descriptionBody, milestones }) => ({ name, summary, description, descriptionBody, ...milestoneNames(milestones) }) }],
      ['updates', { owner: 'workspace', reads: readsFor('updates'), marks: { outside: ({ outside }) => outside === true }, words: ({ lines, summary }) => ({ lines, summary }), signs: 'lines' }],
    ])
    let noticeSources: Parameters<typeof gateIn>[3]
    const sourcesFor: typeof activitySources = async (tx, scope, batch) => {
      const activity = await activitySources(tx, scope, batch)
      if (!noticeSources || !batch.some(row => row.collection === 'inbox' || row.collection === 'agentRuns' || row.collection === 'agentSessions')) return activity
      return new Map([...activity, ...await noticeSources(tx, scope, batch)])
    }
    const whenRead = new Map<string, WhenRead>()
    let detachDocuments: Parameters<WorkspaceHandle['onProjectsDeleted']>[0] | undefined
    const deletedHandlers: Parameters<WorkspaceHandle['onIssuesDeleted']>[0][] = []
    const subscriptions = createSubscriptions(platform.db, platform.log)
    const linkedFiles: LinkedFiles[] = []
    const noted = async (tx: Tx, accountId: AccountId, byPerson: boolean, mutations: readonly Pick<Mutation, 'collection' | 'id' | 'data'>[], results: MutationResult[]) => {
      note(tx, accountId, byPerson, mutations, results)
      await noteLinked(tx, accountId, linkedFiles, results)
      return results
    }
    const own = async (accountId: AccountId, origin: ServerOrigin, mutation: Mutation, options: Options = {}): Promise<MutationResult> => {
      const [result] = await inTx(platform.db, options.tx, async tx => noted(tx, accountId, false, [mutation], await applyBatch(tx, platform.clock, rules, people, accountId, origin, [mutation], 'workspace')))
      if (!result) throw new Error('A batch of one mutation returned no result.')
      return result
    }
    rules.set('updates', {
      owner: 'workspace',
      reads: readsFor('updates'),
      async written(tx, { workspace: accountId, person }, written) {
        for (const { before, after } of written) {
          const { kind, target, health } = after
          if (before || kind !== 'project' || typeof target !== 'string' ||
              (health !== 'On track' && health !== 'At risk' && health !== 'Off track')) continue
          const project = (await readOne(tx, accountId, 'projects', target))?.data
          if (!project) continue
          const who = typeof after['who'] === 'string' ? after['who'] : storedPerson(accountId, person)
          const now = platform.clock.now()
          const profile = (await readOne(tx, accountId, 'people', who))?.data
          const name = typeof profile?.['name'] === 'string' ? profile['name'].trim().split(/\s+/)[0] : null
          const activity = [
            { id: newId('act', now.getTime()), who, text: `${name || 'Someone'} posted a project update`, time: now.toISOString() },
            ...(Array.isArray(project['activity']) ? project['activity'] : []),
          ]
          const data = recordTooLarge({ ...project, health, activity }, project) ? { health } : { health, activity }
          const result = await own(accountId, 'server:workspace', {
            mutationId: 'workspace:update-health:' + newId('mut', now.getTime()),
            op: 'patch', collection: 'projects', id: target, data,
          }, { tx })
          if (result.status !== 'applied') throw new Error('The project health could not be saved with its update.')
        }
      },
    })
    const lockForWrite = (tx: Tx, accountId: AccountId) => applyBatch(tx, platform.clock, rules, people, accountId, 'server:workspace', [], 'workspace')
    async function sourceAccess(tx: Tx, reader: Reader, sources: readonly string[]) {
      const { rows: found } = await tx.query<WorkspaceRecord>(
        `select collection, id, ${fieldsSql(3)} as data, rev::int, deleted from workspace_records
         where account_id = $1 and collection in ('documents', 'issues', 'projects') and id = any($2::text[])`,
        [reader.workspace, sources.map(sourceId), [...PLACE_FIELDS, 'visibility', 'draft']],
      )
      const nameOf = ({ collection, id }: Pick<WorkspaceRecord, 'collection' | 'id'>) => `${collection}\0${id}`
      const visible = new Set((await visibleIn(tx, reader, signedIn.membershipIn, found.filter(row => !row.deleted))).map(nameOf))
      const rows = Map.groupBy(found, row => row.id)
      const areOpen = (named: readonly WorkspaceRecord[]) => named.every(row => visible.has(nameOf(row)))
      const isKnown: IsSource = (id, ...as) => rowsNamed(rows, id, as).length > 0
      const isOpen: IsSource = (id, ...as) => isKnown(id, ...as) && areOpen(rowsNamed(rows, id, as))
      return { rows, areOpen, isKnown, isOpen }
    }
    async function closedRunSources(tx: Tx, reader: Reader, ids: readonly string[]): Promise<IsSource> {
      const { isKnown, isOpen } = await sourceAccess(tx, reader, ids)
      return (id, ...as) => id === UNKNOWN_ORIGIN || (isKnown(id, ...as) && !isOpen(id, ...as))
    }
    async function seenBy<T>(reader: Reader, { tx }: Reading, none: T, read: (tx: Tx) => Promise<T>): Promise<T> {
      const check = async (now: Tx) => (reader.person === reader.workspace && !(await signedIn.isShared(now, reader.workspace)) ? none : read(now))
      if (tx && isTransaction(tx)) return check(tx)
      return platform.db.tx(async now => {
        await now.query('set transaction isolation level repeatable read, read only')
        return check(now)
      })
    }
    const handle: WorkspaceHandle = {
      async isAlone(tx, reader) {
        const member = await signedIn.membershipIn(tx, reader)
        return !!member && soleOwner(member)
      },
      async mayUseFactory(tx, reader, projects, { settled = false, order } = {}) {
        if (settled) await lockForWrite(tx, reader.workspace)
        const member = await signedIn.membershipIn(tx, reader)
        if (!member?.factory) return false
        if (order) {
          const found = await handle.get(reader.workspace, 'workOrders', order, { tx })
          if (!found?.data || found.deleted || (projects.length && !projects.includes(found.data.project))) return false
          const project = await handle.get(reader.workspace, 'projects', found.data.project, { tx })
          if (!project?.data || project.deleted) return false
          projects = [found.data.project]
        }
        if (soleOwner(member) || !projects.length) return true
        const places = await placeRolesIn(tx, reader.workspace)
        const { projectOpen } = places(reader, member.role, member.factory)
        return projects.every(projectOpen)
      },
      forAgents: agentWrites({ platform, people: signedIn, records: () => handle }),
      replayKey: (reader, id) => replayKey(reader, id).key,
      signatureOf,
      async canReadProposedIssue(tx, reader, data) {
        const member = await signedIn.membershipIn(tx, reader)
        if (!member) return false
        if (member.role === 'Owner') return true
        const roles = await placeRolesIn(tx, reader.workspace)
        return roles(reader, member.role).answerFor(ISSUES_COLLECTION, data) === true
      },
      onNoticeSources(provider) {
        noticeSources = provider
      },
      async openRunSources(tx, reader, ids) {
        if (!ids.length) return () => false
        return (await sourceAccess(tx, reader, ids)).isOpen
      },
      closedRunSources,
      closedSources: async (reader, ids, options = {}) => ids.length ? seenBy<IsSource>(reader, options, () => false, tx => closedRunSources(tx, reader, ids)) : () => false,
      closedThen: async (reader, sources, options = {}) => sources.length ? seenBy<(source: { id: string; at: Date }) => boolean>(reader, options, () => false, async tx => {
        const { rows, areOpen } = await sourceAccess(tx, reader, sources.map(({ id }) => id))
        const then = await rowsThen(tx, reader.workspace, rows, sources)
        return source => source.id === UNKNOWN_ORIGIN || !areOpen(then(source))
      }) : () => false,
      sourceKinds: (accountId, sources, options = {}) => readSourceKinds(options.tx ?? platform.db, accountId, sources),
      projectSource,
      async openTeam(tx, reader, id) {
        const rows = await readList(tx, reader.workspace, 'teams', { ids: [id] })
        const [open] = await visibleIn(tx, reader, signedIn.membershipIn, rows)
        return open as WorkspaceRecord<'teams'> | undefined ?? null
      },
      async openIssues(tx, reader, ids) {
        const rows = await readList(tx, reader.workspace, ISSUES_COLLECTION, { ids })
        const visible = await visibleIn(tx, reader, signedIn.membershipIn, rows)
        return new Set(visible.map(row => row.id))
      },
      allowedWeb,
      storedPerson: reader => storedPerson(reader.workspace, reader.person),
      async documentWriter(tx, reader, id, phase) {
        if (phase === 'write') await lockForWrite(tx, reader.workspace)
        const reading = await readingIn(tx, reader, signedIn.membershipIn)
        if (phase === 'check' && soleOwner(reading)) return 'Owner'
        const doc = await readOne(tx, reader.workspace, 'documents', id)
        return doc?.data ? reading.documentRole(doc.data) : null
      },
      mutate: async (writer, origin, mutations, options: WriteOptions = {}) => {
        const accountId = typeof writer === 'string' ? writer : writer.workspace
        const onDeleted = async (tx: Tx, issues: readonly { id: string; isPrivate: boolean }[]) => {
          for (const handler of deletedHandlers) await handler(tx, accountId, issues)
        }
        if (typeof writer !== 'string') {
          if (origin !== 'browser') throw new WorkspaceError('invalid_origin', 'A person writes only as browser.')
          return inTx(platform.db, options.tx, async tx => {
            const results = await writeAs(tx, platform.clock, rules, people, writer, mutations, issues => onDeleted(tx, issues), linkedFiles, sourcesFor, detachDocuments, options.whenShared, options.page, options.agent, options.restoring)
            note(tx, accountId, true, mutations, results)
            return results
          })
        }
        if (origin !== 'browser') {
          for (const m of mutations) {
            if (personCollections.includes(m.collection) && m.op !== 'delete' && !m.person && !(canSharePersonRow(m.collection) && m.person === null)) platform.log.warn('workspace.person_missing', { collection: m.collection })
          }
        }
        return inTx(platform.db, options.tx, async tx => noted(tx, accountId, origin === 'browser', mutations, await applyMutations(tx, platform.clock, rules, people, accountId, origin, mutations, issues => onDeleted(tx, issues), undefined, options.page, options.agent)))
      },
      mutateInParts: (writer, mutations, page) => applyInParts(platform.db, rules, writer, mutations, (part, whenShared) => {
        const options: WriteOptions = { ...(whenShared && { whenShared }), ...(page && { page }) }
        return handle.mutate(writer, 'browser', part, options)
      }),
      snapshot: (accountId, person) => readSnapshot(platform.db, accountId, person),
      get: async (reader, collection, id, options = {}) => typeof reader === 'string'
        ? readOne(options.tx ?? platform.db, reader, collection, id)
        : (await readFor(platform.db, signedIn, reader, collection, { ...options, ids: [id] }, whenRead))[0] ?? null,
      everyId: (reader, collection, options = {}) => typeof reader === 'string'
        ? readIds(options.tx ?? platform.db, reader, collection)
        : canSharePersonRow(collection) && whenRead.has(collection)
          ? readFor(platform.db, signedIn, reader, collection, options, whenRead).then(rows => rows.map(({ id }) => id))
          : idsFor(platform.db, signedIn, reader, options.tx, collection),
      proposalVersions: (accountId, issues, source, options = {}) => readProposalVersions(options.tx ?? platform.db, accountId, issues, source),
      versions: (accountId, collection, upTo, options = {}) => countVersions(options.tx ?? platform.db, accountId, collection, upTo),
      list: (reader, collection, options = {}) => typeof reader === 'string'
        ? readList(options.tx ?? platform.db, reader, collection, options)
        : readFor(platform.db, signedIn, reader, collection, options, whenRead),
      issueCandidates: (accountId, { ids, dueBy, closed, fields }) => readList(platform.db, accountId, ISSUES_COLLECTION, { ids, fields }, { by: dueBy, closed }),
      changesSince: (accountId, after, options = {}) => readChanges(platform.db, accountId, after, Math.min(options.limit ?? LIMITS.changesPerRead, LIMITS.changesPerRead), options.person, options.visibleSeq),
      async wakeReaders(tx, accountId) {
        await tx.query('select pg_notify($1, $2)', [CHANNEL, accountId])
        await moved(tx, accountId)
      },
      watchWrites,
      hasWritten: readHasWritten,
      hasWrittenElsewhere: readHasWrittenElsewhere,
      isFree: readIsFree,
      nextIssueId,
      subscribe: subscriptions.subscribe,
      listenerCount: subscriptions.count,
      forLegan(accountId, reason) {
        checkReason(reason)
        return {
          get: (collection, id, options = {}) => readOne(options.tx ?? platform.db, accountId, collection, id),
          list: (collection, options = {}) => readList(options.tx ?? platform.db, accountId, collection, {}),
        }
      },
      policy(collection, policy) {
        if (rules.has(collection)) throw new Error(`The workspace collection ${collection} already has a policy.`)
        if (policy.whenRead) whenRead.set(collection, policy.whenRead)
        rules.set(collection, { owner: policy.owner, reads: registeredReads(collection, policy.reads), ...(policy.refuses && { refuses: policy.refuses }), ...(policy.titleField && { titleField: policy.titleField }), serverOwned: policy.serverOwned === true, serverCreated: policy.serverCreated === true, strictFields: [...(policy.strictFields ?? [])], serverOwnedFields: [...(policy.serverOwnedFields ?? []), ...(policy.stampedFields ?? [])], stampedFields: [...(policy.stampedFields ?? [])], ...(policy.undeletedFields && { undeletedFields: [...policy.undeletedFields] }), ...(policy.undeleted && { undeleted: policy.undeleted }), ...(policy.derived && { derived: policy.derived }), ...(policy.marks && { marks: policy.marks }), ...(policy.listMarks && { listMarks: policy.listMarks }), ...(policy.words && { words: policy.words }), ...(policy.signs && { signs: policy.signs }), ...(policy.openWhile && { openWhile: policy.openWhile }), ...(policy.rewrite && { rewrite: policy.rewrite }), ...(policy.takes && { takes: policy.takes }) })
        if (policy.history) rules.get(collection)!.history = policy.history
        if (policy.written) rules.get(collection)!.written = policy.written
        if (policy.removed) rules.get(collection)!.removed = policy.removed
      },
      onProjectRemoval(handler) {
        rules.get('projects')!.removed = handler
      },
      onProjectsDeleted(handler) {
        detachDocuments = handler
      },
      onFactoryAccessLost: handler => void factoryLossHandlers.push(handler),
      onTeamAccessMoved: handler => void teamAccessHandlers.push(handler),
      onTeamRenameNotice(handler) { people.teamRenameNotice = handler },
      factoryWorkEnded: {
        async mark(tx, accountId, ids) {
          if (ids.length) await tx.query(
            'insert into workspace_factory_work_ended (account_id, id) select $1, unnest($2::text[]) on conflict do nothing',
            [accountId, ids],
          )
        },
        async has(tx, accountId, ids) {
          if (!ids.length) return new Set()
          const { rows } = await tx.query<{ id: string }>('select id from workspace_factory_work_ended where account_id = $1 and id = any($2)', [accountId, ids])
          return new Set(rows.map(({ id }) => id))
        },
        async clear(tx, accountId, ids) {
          if (ids.length) await tx.query('delete from workspace_factory_work_ended where account_id = $1 and id = any($2)', [accountId, ids])
        },
      },
      onRightsMoved: handler => void movedHandlers.push(handler),
      onIssuesDeleted: handler => void deletedHandlers.push(handler),
      async issue(accountId, id, options = {}) {
        const record = await readOne(options.tx ?? platform.db, accountId, ISSUES_COLLECTION, id)
        return record?.data ? issueOf(id, record.data) : null
      },
      addActivity: async (accountId, origin, write, options) => own(accountId, origin, activityAdded(write), options),
      linkActivity: (accountId, origin, write, options) => own(accountId, origin, activityLinked(write), options),
      setActivityWords: (accountId, origin, write, options) => own(accountId, origin, activityWordsSet(write), options),
      removeActivity: (accountId, origin, write, options) => own(accountId, origin, activityRemoved(write), options),
      createIssue: async (accountId, origin, write, options) => own(accountId, origin, issueCreated(write), options),
      setIssueDocument: (accountId, origin, write, options) => own(accountId, origin, issueDocumentSet(write), options),
      setIssueWords: (accountId, origin, write, options) => own(accountId, origin, issueWordsSet(write), options),
      fittedTitle,
      isOutside,
      leganMayRead,
      closedIssues: (accountId, ids, options = {}) => readClosedIssues(options.tx ?? platform.db, accountId, ids, options),
      closedDocuments: (accountId, ids, options = {}) => readClosedDocuments(options.tx ?? platform.db, accountId, ids),
      atTake: readAtTake,
      anyOutside: readAnyOutside,
      closedRefs: (accountId, refs, options = {}) => readClosedRefs(options.tx ?? platform.db, accountId, refs, options),
      unknownOrigin: UNKNOWN_ORIGIN,
      withOrigins: (accountId, ids, options = {}) => readOrigins(options.tx ?? platform.db, accountId, ids),
      oldLinks: (accountId, collection, links, options = {}) => readOldLinks(options.tx ?? platform.db, accountId, collection, links),
      lastChanges: (tx, accountId, collection, ids) => readLastChanges(tx, accountId, collection, ids),
      madeAgainAt: async (accountId, issueIds, { tx } = {}) => new Map((await readMadeAgain(tx ?? platform.db, accountId, issueIds)).toSorted((a, b) => a.seq - b.seq).map(({ id, at }) => [id, at])),
      known: (reader, ids, options = {}) => typeof reader === 'string'
        ? readKnown(options.tx ?? platform.db, reader, ids)
        : idsFor(platform.db, signedIn, reader, options.tx, ids),
      past: (reader, collection, id, fields, options = {}) => typeof reader === 'string'
        ? readPast(options.tx ?? platform.db, reader, collection, id, fields, options)
        : pastFor(platform.db, signedIn, reader, collection, id, fields, options, whenRead),
      trueSince: (accountId, collection, id, path, since, { tx } = {}) => readTrueSince(tx ?? platform.db, accountId, collection, id, path, since),
      changedByOthers: (accountId, origin, collection, id, fields, { tx } = {}) => readChangedByOthers(tx ?? platform.db, accountId, origin, collection, id, fields),
      async madeFor(tx, asker, place, sources) {
        const { workspace: accountId, person } = asker
        await lockForWrite(tx, accountId)
        const member = await signedIn.membershipIn(tx, asker)
        if (person === accountId && member && soleOwner(member)) return null
        if (!(await signedIn.holdAccount(tx, person))) return 'erased'
        const owner = storedPerson(accountId, person)
        const given = member && await sources()
        return { owner, keepsPlace: !!given && await sourcesOpenIn(tx, accountId, signedIn, { ...place, owner }, given) }
      },
      async writesInto(tx, asker, documentId, sources) {
        await lockForWrite(tx, asker.workspace)
        return writesInto(tx, signedIn, asker, documentId, sources)
      },
      openTo: async (reader, documentIds, { tx } = {}) => {
        if (!documentIds.length) return new Set()
        if (tx) return openTo(tx, signedIn, reader, documentIds)
        return platform.db.tx(async current => {
          await current.query('set transaction isolation level repeatable read, read only')
          return openTo(current, signedIn, reader, documentIds)
        })
      },
      openBeside: (tx, accountId, issueId, documentIds) => openBeside(tx, accountId, signedIn, issueId, documentIds),
      async mayLinkFiles(tx, reader, collection, id, data) {
        const decide = fileLinksIn(tx, reader, linkedFiles)
        return 'm' in await decide({ collection, id, mutationId: id, op: 'put', data }, { row: null, last: async () => null, pending: [] })
      },
      filesIn: (collection, data) => filesOf(collection, data).ids,
      fileHolders: (tx, reader, fileIds) => fileHoldersIn(tx, reader, signedIn, fileIds),
      onFilesLinked: files => void linkedFiles.push(files),
      markOutside: (accountId, origin, write, options) => own(accountId, origin, issueMarked(write), options),
      markInPlace,
      unmarkInPlace,
      allowWeb: (writer, id, { requestId, allowed }) => platform.db.tx(async tx => {
        const reader = typeof writer === 'string' ? { workspace: writer, person: writer } : writer
        const { workspace: accountId, person } = reader
        await lockForWrite(tx, accountId)
        const gate = await gateIn(tx, reader, signedIn.membershipIn)
        const current = await readOne(tx, accountId, ISSUES_COLLECTION, id)
        if (!gate || gate.membership.role === 'Guest' || !current?.data || !(await gate.filter([current])).length) throw new HttpError(404, 'not_found', 'Nothing is here.')
        const mark = allowed && !isOutside(current.data) && await readsOutside(current.data, async (collection, key) => (await readOne(tx, accountId, collection, key))?.data)
        const by = soleOwner(gate.membership) ? accountId : storedPerson(accountId, person)
        const web = allowed ? { by, at: platform.clock.now().toISOString() } : null
        const mutationId = person === accountId ? `workspace:web:${requestId}` : `workspace:web-person:${replayKey(reader, requestId).key.slice(PERSON_KEYS.length)}`
        const result = await own(accountId, 'server:workspace', issueWebSet({ mutationId, id, web, mark }), { tx })
        const issue = result.status === 'refused' ? null : await readOne(tx, accountId, ISSUES_COLLECTION, id)
        if (!issue?.data || !(await gate.filter([issue])).length) throw new HttpError(404, 'not_found', 'Nothing is here.')
        if (!isOutside(issue.data)) throw new HttpError(409, 'not_outside', 'Legan can already use the web for this issue.')
        return { ...issue, data: withOwnWeb(reader, issue.data) }
      }),
      async notify(accountId, origin, write, options = {}) {
        const { person } = write
        const choose = async (q: Queryable, idOf: (id: string) => string) => {
          if (noticeRewrites(write.notice.outcome)) {
            const row = await readOne(q, accountId, INBOX_COLLECTION, idOf(write.id))
            if (row?.data) return noticeRewritten(write)
            if (write.notice.quiet || !noticeAdds(write.notice.outcome)) return null
          }
          const settings = await readValue(q, accountId, SETTINGS_RECORD.id, idOf(SETTINGS_RECORD.id))
          return noticeWanted(settings?.data ?? null, write.notice.outcome) ? noticeAdded(write) : null
        }
        if (person === undefined) {
          const mutation = await choose(options.tx ?? platform.db, id => id)
          return mutation && own(accountId, origin, mutation, options)
        }
        return inTx(platform.db, options.tx, async tx => {
          await lockForWrite(tx, accountId)
          const reader = { workspace: accountId, person }
          const membership = await signedIn.membershipIn(tx, reader)
          if (!membership) return null
          const idOf = (id: string) => membership.role === 'Owner' ? id : ownId(id, person)
          const mutation = await choose(tx, idOf)
          if (!mutation) return null
          const [result] = await noted(tx, accountId, false, [mutation], await applyBatch(tx, platform.clock, rules, people, accountId, origin, [mutation], 'workspace', undefined, undefined, {
            keyOf: id => replayKey(reader, id).key,
            rule: async m => ({ m }),
            own: { person, idOf: m => idOf(m.id) },
          }))
          if (!result) throw new Error('A batch of one mutation returned no result.')
          const outcome = result.status === 'duplicate' ? result.first : result
          if (outcome.record) outcome.record = plainId(outcome.record)
          return { ...result, mutationId: write.mutationId }
        })
      },
    }
    connectInvitations(signedIn, handle, platform.clock, rules)
    return { ...handle, erase: { rows: { workspace_factory_work_ended: 'account_id = (select id from erasing)' } }, routes: app => workspaceRoutes(app, handle, platform, signedIn, whenRead, sourcesFor) }
  },
}
