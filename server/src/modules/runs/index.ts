import { lastRead } from './lastRead.ts'
import { createHash, randomUUID } from 'node:crypto'
import { Readable } from 'node:stream'
import { setTimeout as sleep } from 'node:timers/promises'
import type { ReadableStream as WebReadableStream } from 'node:stream/web'
import { Busboy, type BusboyInstance } from '@fastify/busboy'
import type { Context } from 'hono'
import { z } from 'zod'
import { AGENT_IDS } from '../../platform/agents/agentList.ts'
import { cut, HttpError, newId, parseId, takesUpTo, type AccountId, type Env, type FileId, type MachineId, type Module, type ModuleHandle, type Queryable, type RunId, whole, type Tx } from '../../platform/index.ts'
import type { IssueRead, OrderAccounts, PullFeedback, SourcePick, WaitingAnswer, WaitingText, WorkAnswer, WorkKind } from '../../../../shared/index.ts'
import { files } from '../files/index.ts'
import { identity } from '../identity/index.ts'
import { machines, modelName } from '../machines/index.ts'
export { FACTORY_ACCESS_LOST } from './store.ts'
import { workspace, WORKSPACE_LIMITS, type Reader } from '../workspace/index.ts'
import { CHAT_REMOVED_TOPIC, chats, MESSAGE_LIMIT, planLimit, type Chats } from './chats.ts'
import { runsHolding } from './fileHolders.ts'
import { filesBehind, runReader } from './reader.ts'
import { targetClosed } from './waitingSend.ts'
import { createOwnLine, lineIn, type OwnLine, type Sent } from './ownLine.ts'
import { createLine, forgetLine, NEXT_TOPIC, type Line, type StartNext, type Stops } from './waiting.ts'
import { LOOK_TOPIC, type Brings, type SubagentsLook } from './brings.ts'
import { documentsOf, inputPath, safeName, type RunFile } from './context.ts'
import { cannotSee } from './pictures.ts'
import { issueInputs, readIssueInputs } from './issueInputs.ts'
import { whoMay, type HeldText, type WhoMay } from './reach.ts'
import { readPick } from './choose.ts'
import { accountsToOrder, holds as holdsSource, withCosts, type Mark } from './accountOrder.ts'
import { closedChoice } from './closedChoice.ts'
import { holdsFor } from '../../platform/holders/holders.ts'
import { eachOf, orderChoice } from './orderChoice.ts'
import { latestRuns, type SessionLatest } from './latest.ts'
import { withoutEdges } from './outsideText.ts'
import { pickedSince } from './ownChoice.ts'
import { QUESTION_PREFIX } from './prompt.ts'
import { unfinishedBody } from './unfinished.ts'
import { createHandOver } from './handOver.ts'
import { ANSWER_AGAIN_TOPIC, type AnswerAgain } from './answered.ts'
import { BUILD_MOVE_TOPIC, type BuildMoves } from './buildMoves.ts'
import { MOVE_TOPIC, shownState, type MoveAsked } from './moves.ts'
import {
  alreadyStarted,
  requireStarter,
  ACCOUNT_ENDED_TOPIC,
  createStore,
  workOn,
  lockSession,
  FILES_LOOKED_TOPIC,
  HUB_MOVED_TOPIC,
  ISSUES_GONE_TOPIC,
  SOURCE_MOVED_TOPIC,
  RUNS_COLLECTION,
  SESSION_SERVER_FIELDS,
  SESSIONS_COLLECTION,
  linkedSince,
  storedSession,
  type AccountEnded,
  type Agent,
  type BuildGate,
  type EventPage,
  type FilesLooked,
  type HubMoved,
  type IssuesGone,
  type SourceMoved,
  type IncomingEvent,
  type Material,
  type DeletedMessages,
  type Standing,
  type StartedIn,
  type PromptRules,
  type PromptRulesRun,
  type RunEvent,
  type RunExplain,
  type RunSettled,
  type RunState,
  type Resolve,
  type Store,
  type RunView,
  type StartInput,
  type Also,
  type Judged,
  type QuoteSource,
  type Handed,
  type WebBehind,
  type NamedFiles,
  type OpenSources,
  type Written,
  type HasMoreResults,
  type SlidesReady,
  type BuildAsk, type BuildSession, buildSessions,
  type HeldBuilds,
  type ToolCheck,
  type ToolsMissing,
  type ToolsProvider,
  type WorkAttemptRef,
  type WorkGrants,
  type WorkInput,
  type WorkRunChanged,
  WORK_TOPIC,
  neverOpen,
  githubCutoff,
} from './store.ts'
import { createOtherChats, type OtherChats } from './otherChats.ts'
import { chatName, createSearch, type Search } from './search.ts'
import { sweepQuiet } from './sweepQuiet.ts'
import { limitEnds } from './limitEnds.ts'
import { jobHours, tokenWeek } from './tokens.ts'
import { answerForPage, mustKnow, weekForPage, type Knows } from './forPage.ts'
import { pageAgents } from '../../platform/pageAgents/pageAgents.ts'
import type { BuildHold, HeldFor } from './holds.ts'
import { createToolSets, type ToolSet } from './toolSets.ts'
import { CHAT_TOOLS_PATH } from './toolWords.ts'
import type { Asks } from './asks.ts'
import { TURN_QUESTION, type ChatTurns, type TurnKeeper } from './turn.ts'
import type { AddsInside, CostsOf } from './insideTurn.ts'
import { createWake } from './wake.ts'

export { MAX_BUILD_PROMPT } from './answered.ts'
export { MESSAGE_LIMIT } from './chats.ts'
export { cleaned } from './outsideText.ts'
export { awayFromPage } from './editToChoose.ts'
export { cannotSee, safeName }
export type { Agent, PromptRules, PromptRulesRun, RunEvent, RunFile, RunSettled, RunState, RunView, StartInput }

export type SessionView = { id: string; title: string; issueId: string | null; documentId: string | null; documentIds: string[]; projectId: string | null }

type Settings = Readonly<Record<string, unknown>>
type SettingsWritten = (tx: Tx, accountId: AccountId, before: Settings | null, after: Settings) => Promise<void>
type LatestOptions = { tx?: Tx } & ({ startedBy?: AccountId; ownOnly?: false } | { startedBy: AccountId; ownOnly: true })
type LinkOptions = { tx?: Tx; behind?: boolean; beside?: boolean; live?: (documentId: string) => Promise<boolean> }

type LatestRun = { sessionId: string; runId: string | null; state: string | null }

type AnswerInput = { knows?: Knows; writtenBy?: StartInput['writtenBy']; startedBy: AccountId; text: string; quoted?: Array<[from: number, to: number]>; answer?: [from: number, to: number] | null; quote?: readonly QuoteSource[] | null; startedFrom?: string | null; insteadOf?: readonly string[] | undefined; requestId?: string | null; pick?: SourcePick | null; whenHeld?: StartInput['whenHeld']; inputs?: RunFile[]; sources?: string[]; tooLong?: StartInput['tooLong']; chosen?: StartInput['chosen']; addedByHand?: string[] }
type RerunInput = { knows?: Knows; startedBy: AccountId; requestId?: string | null; pick?: SourcePick | null; agent?: Agent; model?: string | null; startedFrom?: string | null; unlessMoved?: boolean; ifWaiting?: boolean; moved?: { begun: string | null; mark?: Mark; also: Also } }

export type RunsHandle = {
  start(accountId: AccountId, input: StartInput, options?: { tx?: Tx; replyToRun?: string; hasChecked?: boolean; also?: Also; background?: boolean } & Judged): Promise<RunView>
  chats: Chats
  issueInputs(accountId: AccountId, issueId: string, options?: { person?: AccountId; projects?: readonly string[] }): Promise<{ sources: string[]; inputs: RunFile[]; leftOut: number } | null>
  resolve: Resolve
  choices: Store['choices']
  outsideFor(accountId: AccountId): { holds(agent: string): boolean; who(agent: string): WhoMay }
  checkStart(accountId: AccountId, body: { requestId: string; sessionId: string }): Promise<void>
  readPick(value: unknown): SourcePick | null
  answer(accountId: AccountId, runId: RunId, input: AnswerInput, options?: Judged): Promise<RunView>
  rerun(accountId: AccountId, runId: RunId, input: RerunInput): Promise<RunView>
  stop(accountId: AccountId, runId: RunId, options?: Judged): Promise<RunView | null>
  stopTogether(tx: Tx, accountId: AccountId, runIds: readonly RunId[], stops: (work: { asked: RunId; runs: RunId[]; alreadyStopping: boolean }) => Stops | Promise<Stops>, alsoHeld?: readonly RunId[]): Promise<Array<{ asked: RunId; state: RunState; stopped: boolean }>>
  holdBuilds(tx: Tx, accountId: AccountId, person: AccountId, sessionIds: readonly (string | BuildSession)[], builds: () => Promise<readonly BuildAsk[]>, options?: { background?: boolean }): Promise<Pick<HeldBuilds, 'resolve' | 'target' | 'owns'> & { start(input: StartInput): Promise<RunView> }>
  going(accountId: AccountId, runIds: readonly RunId[]): Promise<RunId[]>
  waitingForHub(accountId: AccountId, hub: string): Promise<number>
  buildStarters(tx: Tx, accountId: AccountId, attempts: readonly string[]): Promise<ReadonlyMap<string, AccountId>>
  buildOf(tx: Tx, accountId: AccountId, attempt: WorkAttemptRef): Promise<RunView | null>
  keptCode(tx: Tx, accountId: AccountId, attempt: WorkAttemptRef, commit: string): Promise<RunView['unfinished']>
  stillSaves(tx: Tx, accountId: AccountId, attempt: WorkAttemptRef): Promise<boolean>
  buildSessions(tx: Tx, accountId: AccountId, person: AccountId, orders: string[]): Promise<Map<string, BuildSession>>
  answersOf(tx: Tx, accountId: AccountId, order: string, person: AccountId): Promise<WorkAnswer[]>
  textAbove(accountId: AccountId, runId: RunId, options?: { tx?: Tx }): Promise<string | null>
  workGrants(grants: WorkGrants): void
  buildGate(gate: BuildGate): void
  buildHold(hold: BuildHold, accounts: ReadonlySet<AccountId>): void
  onWorkChange(handler: (accountId: AccountId, run: RunView) => Promise<void>): void
  buildMoves: BuildMoves<RunView> & { on(handler: (asked: MoveAsked) => Promise<void>): void }
  questionPrefix: string
  mayReadSharedIssue(accountId: AccountId, runId: RunId): Promise<boolean>
  startedBy(accountId: AccountId, runId: RunId, person: AccountId, tx?: Tx): Promise<boolean>
  openToStarter(accountId: AccountId, runId: RunId, person: AccountId): Promise<boolean>
  removeOrderWork(tx: Tx, accountId: AccountId, orders: readonly string[], removed?: 'project' | 'order'): Promise<void>
  pullFeedback(tx: Tx, accountId: AccountId, person: AccountId, id: RunId): Promise<PullFeedback | null>
  get(accountId: AccountId, runId: RunId, options?: { tx?: Tx }): Promise<RunView | null>
  shownState(run: Pick<RunView, 'state' | 'moving'>): RunState
  issueRead(accountId: AccountId, person: AccountId, runId: RunId, tx?: Tx): Promise<{ state: RunState; error: string | null; result: IssueRead | null } | null>
  usedWeb(accountId: AccountId, runIds: readonly RunId[]): Promise<ReadonlyMap<RunId, boolean | null>>
  wroteOutside(accountId: AccountId, runId: RunId, options?: { afresh?: boolean; held?: HeldText }): Promise<boolean>
  cleanSessions(accountId: AccountId, sessionIds: readonly string[], options?: { tx?: Tx }): Promise<ReadonlySet<string>>
  givenTo(accountId: AccountId, runIds: RunId | readonly string[], options?: { tx?: Tx; currentOnly?: boolean }): Promise<string[]>
  filesBehind(tx: Tx, accountId: AccountId, runId: RunId): Promise<FileId[]>
  askedBy(tx: Tx, accountId: AccountId, runId: RunId): Promise<Reader | null>
  issueOf(accountId: AccountId, run: { issueId: string | null; createdAt: string | Date }, options?: { tx?: Tx }): Promise<string | null>
  outsideFiles(accountId: AccountId, files: readonly RunFile[]): Promise<ReadonlySet<FileId>>
  closedRuns(accountId: AccountId, runIds: readonly string[], options?: { asked?: string | null; tx?: Tx }): Promise<ReadonlySet<string>>
  openRuns(tx: Tx, reader: Reader, runIds: readonly RunId[], within?: OpenSources): Promise<ReadonlySet<string>>
  holdRunning(tx: Tx, accountId: AccountId, runId: RunId): Promise<boolean>
  events(accountId: AccountId, runId: RunId, after?: number, wait?: AbortSignal): Promise<EventPage | null>
  sweep(): Promise<{ lost: number; shown: number; reasons: number; saving: number; compacted: number }>
  brings(provider: Brings): void
  onSettings(handler: SettingsWritten): void
  asks: Asks
  line: Line
  askPerson(tx: Tx, accountId: AccountId, runId: RunId): Promise<void>
  reportEnd(tx: Tx, accountId: AccountId, runId: RunId, says?: string, asks?: boolean): Promise<void>
  promptRules(provider: PromptRules): void
  addsInside(adds: AddsInside): void
  tools(provider: ToolsProvider, set: ToolSet, without?: ToolsMissing): void
  chatToolsPath: string
  chatTools(provider: ToolsProvider): void
  slidesReady(listener: SlidesReady): void
  handed(provider: Handed, webBehind?: WebBehind): void
  written(provider: Written): void
  checkTool(check: ToolCheck, file?: string): void
  chatTurns(keeper: TurnKeeper): ChatTurns
  material(provider: Material): void
  deletedMessages(provider: DeletedMessages): void
  standing(provider: Standing): void
  namedFiles(names: NamedFiles): void
  startedIn(provider: StartedIn): void
  session(accountId: AccountId, sessionId: string, options?: { tx?: Tx }): Promise<SessionView | null>
  linkDocument(accountId: AccountId, sessionId: string, documentId: string, options?: LinkOptions): Promise<void>
  latestForIssue(accountId: AccountId, issueId: string, options?: LatestOptions): Promise<LatestRun | null>
  workOn: typeof workOn
  latest(accountId: AccountId, options?: { tx?: Tx; startedBy?: AccountId }): Promise<SessionLatest[]>
  newestOn(accountId: AccountId, issueId: string, person?: AccountId): Promise<RunView | null>
  keepResults(hasMore?: HasMoreResults): void
  resultsKept(accountId: AccountId, runId: RunId, result?: { noDocument: boolean }): Promise<void>
  explain: RunExplain
  search: Pick<Search, 'openFor' | 'look'> & OtherChats & { nameOf(sessionId: string): string; onlyNamed(tx: Tx, accountId: AccountId): Promise<boolean> }
}

const SWEEP_EVERY_MS = 1000
const EVENTS_HOLD_MS = 25_000
const REASONS_EVERY = 5
const START_TRIES = 3
const EVENT_TYPES = ['started', 'step', 'stepDone', 'text', 'textDelta', 'writeDelta', 'plan', 'testPlan', 'code', 'testResult', 'message', 'done', 'failed', 'stopped', 'question'] as const
const MAX_MESSAGE_BODY = 1_000_000
const MAX_EVENT_BYTES = 256 * 1024
const MAX_EVENTS_BODY = 4 * 1024 * 1024
const MAX_ARTIFACT_BYTES = 50 * 1024 * 1024

const TOO_LARGE = 'A result file may be at most 50 MB.'
const tooLarge = () => new HttpError(413, 'file_too_large', TOO_LARGE)
const invalidArtifact = () => new HttpError(400, 'invalid_artifact', 'Send leaseToken, a path inside the task folder, and the file.')

const cutOff = () => new HttpError(503, 'upload_cut_off', 'The file was cut off on its way here. Send it again.')

function receiveArtifact<T>(c: Context<Env>, take: (fields: Map<string, string>, body: Readable) => Promise<T>): Promise<T> {
  const type = c.req.header('content-type') ?? ''
  const raw = c.req.raw.body
  if (!/^multipart\/form-data\s*;/i.test(type) || !raw) throw invalidArtifact()
  return new Promise<T>((resolve, reject) => {
    const input = Readable.fromWeb(raw as WebReadableStream<Uint8Array>)
    let parser: BusboyInstance
    try {
      parser = new Busboy({ headers: { 'content-type': type }, defCharset: 'utf8', limits: { files: 1, fileSize: MAX_ARTIFACT_BYTES, fields: 10, fieldSize: 4096, parts: 20 } })
    } catch {
      throw invalidArtifact()
    }
    const fields = new Map<string, string>()
    let taken: Promise<T> | null = null
    let file: Readable | null = null
    let refusal: { error: unknown } | null = null
    const fail = (error: unknown) => {
      reject(refusal ? refusal.error : error)
      input.unpipe(parser)
      input.destroy()
      file?.destroy(new Error('The upload ended early.'))
    }
    parser.on('field', (name, value) => {
      if (!taken) fields.set(name, value)
    })
    parser.on('file', (_field, stream) => {
      if (taken) {
        stream.resume()
        return
      }
      file = stream
      stream.on('error', () => fail(cutOff()))
      stream.on('limit', () => fail(tooLarge()))
      taken = Promise.resolve().then(() => take(fields, stream))
      taken.catch((error: unknown) => {
        refusal ??= { error }
        if (stream.destroyed) fail(error)
        else stream.resume()
      })
    })
    parser.on('error', () => fail(cutOff()))
    parser.on('finish', () => {
      if (!taken) return fail(invalidArtifact())
      taken.then(resolve, fail)
    })
    input.on('error', () => fail(cutOff()))
    input.pipe(parser)
  })
}

const recordId = z.string().regex(/^(?!\s)\P{Cc}{1,128}$/u)
const requestId = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/)
const pageRequest = requestId.refine(id => !/^(?:(?:attempt|test|press|try|deliver|refresh|timer|channels|tap|subagents|mcp|move):|(?:turn|req)_)/.test(id), 'Legan uses this ID. Choose another request ID.')
const serverSession = /^(?:wo|test|press|try|fits|pull|ch|sub)-/
const agent = z.enum(AGENT_IDS)
const machineId = z.string().refine(value => parseId('mach', value) !== null, 'Not a computer id.').transform(value => value as MachineId)
const fileId = z.string().refine(value => parseId('file', value) !== null, 'Not a file id.').transform(value => value as FileId)
const path = z
  .string()
  .max(240)
  .refine(value => {
    const parts = value.split('/')
    return parts.every(p => p.length > 0 && !p.startsWith('.') && !/[\\\p{Cc}]/u.test(p)) && !value.startsWith('/')
  }, 'A path must stay inside the task folder, and no part of it may start with a dot.')

const pick = z.unknown().optional().transform(readPick)
const sources = z.array(recordId).max(50).optional()
const carried = {
  sources,
  files: z.array(z.object({ fileId })).max(50).optional(),
}
const about = {
  issueId: recordId.nullish(),
  documentId: recordId.nullish(),
  projectId: recordId.nullish(),
  ...carried,
}
const quoteSource = z.object({ run: z.string().max(200).nullish(), document: recordId.nullish() }).nullish().catch(null).transform((from): QuoteSource => ({ run: from?.run ?? null, document: from?.document ?? null }))
const quote = z.unknown().optional().transform(from => (Array.isArray(from) && from.length > 0 ? from : [from])).pipe(z.array(quoteSource).max(50))
const resolveBody = z.object({ quote: quote.optional(), kind: z.enum(['chat', 'document', 'message', 'thread', 'factory_chat', 'build', 'test']), sessionId: recordId.nullish(), repository: z.string().max(300).nullish(), pick, ...about })

const sendBody = z.union([z.object({ state: z.string(), reason: z.string().optional(), revision: z.string().optional() }), z.strictObject({}).transform(() => undefined)])
const seenByPage = async (c: Context) => {
  const raw = await c.req.text()
  return raw ? sendBody.parse(JSON.parse(raw)) : undefined
}
const startBody = z.object({
  requestId,
  insteadOf: z.array(requestId).max(100).optional(),
  waits: z.boolean().optional(),
  duringRun: recordId.optional(),
  now: z.boolean().optional(),
  sessionId: recordId,
  ...about,
  addedByHand: sources,
  title: z.string().transform(title => cut(title, WORKSPACE_LIMITS.titleChars)).nullish(),
  message: z.string().max(MESSAGE_LIMIT).nullish(),
  quote,
  pick,
  agent: agent.optional(),
  model: modelName.nullish(),
  machineId: machineId.nullish(),
  factory: z.object({ record: recordId.nullable() }).nullish(),
  tool: z.object({ id: z.string().regex(/^[a-z][a-z0-9-]{0,63}$/), template: recordId.optional() }).nullish(),
})
const answerBody = z.object({ requestId: pageRequest, insteadOf: z.array(requestId).max(100).optional(), pick, quote, text: z.string().trim().min(1).max(MESSAGE_LIMIT), ...carried, addedByHand: sources })
const moveBody = z.object({ pick })
const webBody = z.object({ requestId, allowed: z.boolean() })
const rerunBody = z.object({ requestId: pageRequest, pick, agent: agent.optional(), model: modelName.nullish(), ifWaiting: z.boolean().optional() }).refine(body => body.pick || !body.ifWaiting, 'ifWaiting needs a pick.')
const namesBody = z.object({ leaseToken: z.string().min(1).max(200) })
const eventsBody = z.object({
  leaseToken: z.string().min(1).max(200),
  events: z.array(z.looseObject({ seq: z.number().int().min(1).max(10_000_000), type: z.enum(EVENT_TYPES), usedWeb: z.boolean().optional() })).max(200),
})

const text = (value: unknown) => (typeof value === 'string' && value ? value : null)

const kindOf = (run: Pick<RunView, 'choice' | 'factory' | 'documentId'>): WorkKind => run.choice?.kind ?? (run.factory ? 'factory_chat' : run.documentId ? 'document' : 'chat')

const notFound = () => new HttpError(404, 'not_found', 'Nothing is here.')

function runParam(c: Context<Env>): RunId {
  const id = parseId('run', c.req.param('id'))
  if (!id) throw notFound()
  return id
}

function validInputs(inputs: readonly RunFile[]): RunFile[] {
  const seen = new Set<string>()
  return inputs.map(input => {
    const id = parseId('file', input.fileId)
    const ok = path.safeParse(input.path)
    if (!id || !ok.success || seen.has(input.path)) throw new HttpError(400, 'invalid_input', 'Each input needs a file id and a distinct path inside the task folder.')
    seen.add(input.path)
    return { fileId: id, path: input.path, ...(input.document && { document: input.document }) }
  })
}

const workOf = (input: StartInput): WorkInput => {
  const { work, machineId: computer } = input
  const { message } = withoutEdges(input.message ?? '')
  if (!work || !message || !computer) throw new Error('A work run needs a message and a computer.')
  return {
    sessionId: input.sessionId, requestId: input.requestId ?? null, projectId: input.projectId ?? null, title: input.title ?? null, message, prompt: input.prompt ?? '', otherPrompt: input.otherPrompt,
    agent: input.agent ?? null, model: input.model ?? null, machineId: computer, work, ...(input.inputs?.length && { inputs: input.inputs }), ...(input.writtenBy && { writtenBy: input.writtenBy }), openBuilds: input.openBuilds, pick: input.pick ?? null, startedBy: input.startedBy,
  }
}

export const runs: Module<RunsHandle> = {
  name: 'runs',
  migrations: new URL('./migrations/', import.meta.url),
  start(platform, use) {
    const accounts = use(identity)
    const computers = use(machines)
    const records = use(workspace)
    const stored = use(files)
    const accountsOf = async (q: Queryable, accountId: AccountId) => {
      const all = await computers.list(accountId, q)
      const signIns = await computers.signIns(q, accountId)
      return {
        places: withCosts(computers, [...computers.sources(all, signIns).places, ...await computers.addresses.places(q, accountId, all)], signIns),
        named: withCosts(computers, (await computers.hubs.all(q, accountId, all)).accounts, signIns),
      }
    }
    const costsOf: CostsOf = async (q, accountId, source) => {
      if (!source) return null
      const { places, named } = await accountsOf(q, accountId)
      const found = [...places, ...named].filter(place => holdsSource(place, source))
      return found.length ? found.some(place => place.costs !== false) : null
    }
    const settingsHandlers: SettingsWritten[] = []
    const chosenIn = (settingsOf: Parameters<typeof closedChoice>[1], field: string) => eachOf(closedChoice(accounts, settingsOf), orderChoice(accountsOf, settingsOf, field))
    records.policy('settings', { owner: 'runs', reads: 'owner', refuses: chosenIn(next => next, 'order'), async written(tx, { workspace: accountId }, changes) {
      for (const { id, before, after } of changes) if (id === 'computer') for (const handler of settingsHandlers) await handler(tx, accountId, before, after)
    } })
    records.policy('storeValues', {
      owner: 'runs', reads: 'place', refuses: chosenIn(next => next['value'], 'value'),
      async written(tx, { workspace: accountId }, rows) {
        if (rows.some(row => row.id === 'settings')) await store.stopGithubReads(tx, accountId)
      },
      async removed(tx, accountId, ids) {
        if (ids.includes('settings')) await store.stopGithubReads(tx, accountId)
      },
    })
    records.policy(RUNS_COLLECTION, { owner: 'runs', reads: 'sources', serverOwned: true })
    const written: Written[] = []
    const search = createSearch(platform, records, accounts)
    records.policy(SESSIONS_COLLECTION, {
      written: search.changed,
      async removed(tx, accountId, ids) {
        await search.removed(tx, accountId, ids)
        await forgetLine(tx, platform, lineIn(records, platform), accountId, ids)
        for (const sessionId of ids) await platform.outbox.add(tx, CHAT_REMOVED_TOPIC, newId('req'), { accountId, sessionId })
      },
      owner: 'runs', reads: 'sources', titleField: 'title', serverOwnedFields: SESSION_SERVER_FIELDS, undeletedFields: [...SESSION_SERVER_FIELDS, 'document'],
      whenRead: async (tx, reader, rows) => {
        const shared = await accounts.isShared(tx, reader.workspace)
        return new Map(rows.flatMap(row => (row.data ? [[row, shared ? { ...row.data, mine: true } : row.data]] : [])))
      },
      undeleted: async (tx, accountId, sessionId, last) => ({ ...('moveSuggestion' in last && { moveSuggestion: null }), ...('wishes' in last && { wishes: [] }), ...('line' in last && { line: [] }), ...('fromMain' in last && { fromMain: null }), ...('talks' in last && { talks: [] }), ...await storedSession(tx, accountId, sessionId), ...await linkedSince(tx, records, written, accountId, sessionId, last) }),
    })
    const wake = createWake(platform.db, platform.log)
    const toolSets = createToolSets(platform.db, accounts)
    const rules: { providers: PromptRules[]; tools: ToolsProvider[]; chatTools: ToolsProvider[]; toolsMissing: ToolsMissing[]; slidesReady: SlidesReady | null; namedFiles: NamedFiles | null; handed: Handed[]; webBehind?: WebBehind; hasMoreResults: HasMoreResults | null; grants: WorkGrants | null; buildGate: BuildGate; buildHold: HeldFor | null; toolCheck: ToolCheck | null; toolFile: string | null; turns: TurnKeeper | null; material: Material | null; deletedMessages: DeletedMessages | null; standing: Standing | null; startedIn: StartedIn | null; addsInside: AddsInside; costsOf: CostsOf; brings?: Brings } = { costsOf, providers: [], tools: [toolSets.provide], chatTools: [], toolsMissing: [], slidesReady: null, namedFiles: null, handed: [], hasMoreResults: null, grants: null, buildGate: neverOpen, buildHold: null, toolCheck: null, toolFile: null, turns: null, material: null, deletedMessages: null, standing: null, startedIn: null, addsInside: async () => null }
    const store = createStore(platform, accounts, records, computers, stored, wake, rules, search)
    records.onNoticeSources(store.noticeSources)
    records.onRightsMoved(wake.notify)
    stored.heldBy((tx, reader, ids) => runsHolding(tx, reader, ids,
      async id => await store.accessFor(reader, id, false, tx) === 'starter',
      async (id, attempt) => {
        const row = await records.get(reader, 'workAttempts', attempt, { tx })
        return !row?.deleted && row?.data?.['run'] === id
      },
    ))
    computers.departure.withRuns()
    accounts.departures(store.departure)
    computers.code.mayPassCode(store.mayPassCode)
    computers.grants.readSource(async (tx, run, owner) => {
      const { rows: [row] } = await tx.query<{ source: string | null; started_by: AccountId | null }>('select source, started_by from runs_runs where id = $1 and account_id = $2', [run, owner])
      if (row?.started_by && row.started_by !== owner && await store.factoryAccessEnded(tx, owner, run)) return undefined
      return row?.source
    })
    computers.grants.mayHandOver(createHandOver(records, () => rules.grants?.keeps))
    computers.jobHours((accountId, ask) => jobHours(platform.db, accountId, ask))
    computers.limitEnds(limitEnds)
    computers.onPoll(poll => store.onPoll(poll))
    computers.onChange((tx, machine, change) => store.computerChanged(tx, machine, change))
    computers.onJoining((tx, joining) => store.computersJoin(tx, joining))
    computers.hubFollowers(store.hubFollowers)
    computers.onReplaced((tx, before, after) => store.computerReplaced(tx, before, after))
    platform.outbox.on<HubMoved>(HUB_MOVED_TOPIC, ({ payload }) => store.hubMoved(payload))
    records.onIssuesDeleted((tx, accountId, issues) => store.issuesDeleted(tx, accountId, issues))
    platform.outbox.on<IssuesGone>(ISSUES_GONE_TOPIC, ({ payload }) => store.issuesGone(payload))
    platform.outbox.on<SourceMoved>(SOURCE_MOVED_TOPIC, ({ payload }) => store.sourceMoved(payload))
    platform.outbox.on<AccountEnded>(ACCOUNT_ENDED_TOPIC, ({ payload }) => store.accountEnded(payload))
    platform.outbox.on<AnswerAgain>(ANSWER_AGAIN_TOPIC, ({ payload }) => store.answerAgain(payload))
    platform.outbox.on<FilesLooked>(FILES_LOOKED_TOPIC, ({ payload }) => store.filesLooked(payload))

    let sweeps = 0
    let repairing = false
    const sweepOnce = async () => {
      if (!repairing) {
        repairing = true
        await store.repairSessions().catch(error => platform.log.warn('runs.repair_failed', { error }))
      }
      await store.sweepGithubReads()
      const lost = await store.sweepLeases()
      await store.sweepMoves()
      const shown = await store.sweepCounters()
      const fifth = sweeps++ % REASONS_EVERY === 0
      const reasons = fifth ? (await store.sweepSwitchedOff()) + (await store.sweepReasons()) : 0
      const saving = fifth ? await store.sweepSaving() : 0
      const compacted = fifth ? await store.sweepStreamed() : 0
      if (fifth) {
        await sweepQuiet(platform.db)
      }
      if (fifth) await line.own.tidy()
      if (fifth) await line.own.leftInside()
      if (fifth) await line.startsLeft()
      return { lost, shown, reasons, saving, compacted }
    }
    let sweeping: Promise<unknown> = Promise.resolve()
    let pending = 0
    const sweep = () => {
      pending++
      const running = sweeping.then(sweepOnce).finally(() => {
        pending--
      })
      sweeping = running.catch(() => null)
      return running
    }
    platform.every(SWEEP_EVERY_MS, () => {
      if (pending || platform.shutdown.aborted) return
      sweep().catch(error => platform.log.warn('runs.sweep_failed', { error }))
    })

    platform.every(SWEEP_EVERY_MS, () => search.fill().catch(error => platform.log.warn('runs.search_fill_failed', { error })))

    const attached = async (accountId: AccountId, listed: readonly { fileId: FileId }[] = []) => {
      const taken = new Set<string>()
      const names = new Map((await stored.origins(accountId, listed.map(file => file.fileId))).map(file => [file.id, file.name]))
      return { inputs: listed.map(({ fileId: id }): RunFile => ({ fileId: id, path: inputPath(names.get(id) ?? 'file', taken) })), missing: listed.some(file => !names.has(file.fileId)) }
    }

    const ownInputs = async (accountId: AccountId, listed: readonly RunFile[] = []): Promise<RunFile[]> => {
      const inputs = validInputs(listed)
      for (const { fileId: id } of inputs) {
        if (!(await stored.meta(accountId, id))) throw new HttpError(404, 'file_not_found', 'One of the files is gone. Attach it again.')
      }
      return inputs
    }

    const start = async (accountId: AccountId, input: StartInput, options: { tx?: Tx; replyToRun?: string; fromLine?: string; restart?: RunId; unlessMoved?: boolean; hasChecked?: boolean; also?: Also; background?: boolean } & Judged = {}): Promise<RunView> => {
      const { message, shift } = withoutEdges(input.message ?? '')
      if (input.work) {
        const queueWork = async (tx: Tx) => {
          await options.still?.(tx)
          return store.queueWork(tx, accountId, workOf(input), options)
        }
        return options.tx ? queueWork(options.tx) : platform.db.tx(queueWork)
      }
      if (options.tx) throw new Error('Only a work run can start inside a transaction.')
      if (!message && !input.issueId && !input.documentId) throw new HttpError(400, 'message_required', 'Say what Legan should do.')
      const inputs = await ownInputs(accountId, input.inputs)
      return store.queue(accountId, {
        ...(input.knows && { knows: input.knows }),
        sessionId: input.sessionId,
        requestId: input.requestId ?? null,
        insteadOf: input.insteadOf ?? [],
        ...(options.restart && { restart: options.restart, unlessMoved: !!options.unlessMoved }),
        issueId: input.issueId ?? null,
        documentId: input.documentId ?? null,
        projectId: input.projectId ?? null,
        title: input.title ?? null,
        message,
        quoted: (input.quoted ?? []).map(shift),
        quote: input.quote ?? null,
        ask: message.length > 0,
        kind: input.kind ?? (input.factory ? 'factory_chat' : input.documentId ? 'document' : 'chat'),
        pick: input.pick ?? null,
        agent: input.agent ?? null,
        model: input.model ?? null,
        ...(input.mark && { mark: input.mark }),
        ...(input.spread && { spread: true }),
        whenHeld: input.whenHeld ?? null,
        machineId: input.machineId ?? null,
        sources: input.sources ?? [],
        ...(options.replyToRun && { replyToRun: options.replyToRun }),
        ...(options.still && { still: options.still, hasChecked: !!options.hasChecked }),
        ...(options.done && { done: options.done }),
        ...(options.fromLine && { fromLine: options.fromLine }),
        ...(options.also && { also: options.also }),
        ...(input.parent && { parent: input.parent }),
        ...((input.carries || input.writtenBy?.by === 'agent') && { carries: [...input.carries ?? [], ...(input.writtenBy?.by === 'agent' ? [input.writtenBy.run] : [])] }),
        ...(input.writtenBy && { writtenBy: input.writtenBy }),
        tooLong: input.tooLong ?? [],
        ...(input.chosen && { chosen: input.chosen }),
        addedByHand: input.addedByHand ?? [],
        inputs,
        retry: false,
        previous: null,
        factory: input.factory ?? null,
        chat: input.mode === 'chat',
        tool: input.tool ?? null,
        startedBy: input.startedBy,
        startedFrom: input.startedFrom ?? null,
      })
    }

    const inputOf = async (accountId: AccountId, sent: Omit<Sent, 'costs'>, insteadOf: readonly string[] = []): Promise<Partial<StartInput>> => {
      const { inputs, missing } = await attached(accountId, sent.files)
      if (missing) throw new HttpError(404, 'file_not_found', 'One of the files is gone. Attach it again.')
      return {
        insteadOf,
        issueId: sent.issueId ?? null,
        documentId: sent.documentId ?? null,
        projectId: sent.projectId ?? null,
        quote: sent.quote,
        pick: sent.pick,
        ...(sent.agent && { agent: sent.agent }),
        model: sent.model ?? null,
        machineId: sent.machineId ?? null,
        sources: sent.sources ?? [],
        chosen: 'by the person in the app',
        addedByHand: sent.addedByHand ?? [],
        inputs,
        factory: sent.factory ?? null,
        tool: sent.tool ?? null,
      }
    }

    const hasChat = async (tx: Tx, accountId: AccountId, id: string) => !!(await records.get(accountId, SESSIONS_COLLECTION, id, { tx }))?.data

    const behindQuotes = async (tx: Tx, accountId: AccountId, sent: Sent | null) => {
      const quoted = sent?.quote ?? []
      const runIds = quoted.flatMap(from => from.run ?? [])
      const named = [...new Set([...quoted.flatMap(from => from.document ?? []), ...[sent?.issueId, sent?.documentId, ...sent?.sources ?? []].filter(id => typeof id === 'string')])]
      return { runIds, named, ids: [...new Set([...named, ...await store.givenTo(accountId, runIds, { tx })])] }
    }
    const isIssue = async (tx: Tx, accountId: AccountId, id: string) => !!(await records.get(accountId, 'issues', id, { tx }))?.data

    const ownLine = (deps: Pick<Parameters<typeof createOwnLine>[0], 'hold' | 'goesOn'>): OwnLine => createOwnLine({
      platform, ...deps, hasChat, targetClosed: targetClosed(records), show: lineIn(records, platform), member: store.holdStarter, costs: costsOf, startGivesLess: store.startGivesLess, wake: (tx, accountId) => wake.notify(tx, accountId),
      async hasLeft(tx, accountId, person) {
        const members = await accounts.membersIn(tx, accountId)
        return members.length > 0 && !members.some(one => one.person === person)
      },
      factorySession: store.factorySession,
      async mayOpen(accountId, person, sessionId) {
        const { rows: [last] } = await platform.db.query<{ id: RunId }>('select id from runs_runs where account_id = $1 and session_id = $2 and turn is null order by n desc limit 1', [accountId, sessionId])
        return !!last && await store.accessFor({ workspace: accountId, person }, last.id) === 'starter'
      },
      async issuesBehind(tx, accountId, sent) {
        const { ids } = await behindQuotes(tx, accountId, sent)
        const issues: string[] = []
        for (const id of ids) if (await isIssue(tx, accountId, id)) issues.push(id)
        return issues
      },
      async closed(tx, accountId, { sent, sentAt, person }) {
        const { runIds, named, ids } = await behindQuotes(tx, accountId, sent)
        for (const id of sent?.issues ?? []) if (!await isIssue(tx, accountId, id)) return true
        if ((await records.closedRefs(accountId, ids.map(id => ({ id, at: sentAt })), { includeDeletedDocuments: true, tx })).length) return true
        if (runIds.length && (await store.closedRuns(accountId, runIds, { tx })).size) return true
        if (!await accounts.isShared(tx, accountId)) return false
        const reader = { workspace: accountId, person }
        const isShut = await records.closedSources(reader, named, { tx })
        if (named.some(id => isShut(id))) return true
        const openRuns = await store.openRuns(tx, reader, runIds as RunId[])
        return runIds.some(id => !openRuns.has(id))
      },
      async resolves(accountId, person, sessionId, sent) {
        const { inputs, missing } = await attached(accountId, sent.files)
        if (missing) throw new HttpError(404, 'file_not_found', 'One of the files is gone. Attach it again.')
        const { chosen, refused } = await store.resolve(accountId, {
          sessionId, kind: sent.factory ? 'factory_chat' : sent.documentId ? 'document' : 'chat', pick: sent.pick ?? null, quote: sent.quote ?? undefined,
          issueId: sent.issueId ?? null, documentId: sent.documentId ?? null, projectId: sent.projectId ?? null, sources: sent.sources ?? [], inputs, chosen: 'by the person in the app',
        }, { person })
        if (refused) throw new HttpError(409, refused.reason, refused.text)
        return costsOf(platform.db, accountId, chosen?.source ?? null)
      },
      named: (accountId, listed) => Promise.all(listed.map(async ({ fileId: id }) => {
        const meta = await stored.meta(accountId, id)
        return { fileId: id, ...(meta && { name: meta.name, size: meta.size }) }
      })),
      async tellRefused(tx, accountId, sessionId, { id, says }) {
        const { rows: [last] } = await tx.query<{ id: RunId; issueId: string | null; createdAt: Date; person: AccountId }>(
          'select id, issue_id as "issueId", created_at as "createdAt", coalesce(started_by, account_id) as person from runs_runs where account_id = $1 and session_id = $2 and turn is null order by n desc limit 1', [accountId, sessionId])
        if (!last) return
        await records.notify(accountId, 'server:runs', {
          ...(last.person !== accountId && { person: last.person }),
          mutationId: `runs:${id}:refused:${platform.clock.now().getTime()}`, id: sessionId,
          notice: { outcome: 'failed', session: sessionId, issue: await store.issueOf(accountId, last, { tx }), run: last.id, at: platform.clock.now().toISOString(), says },
        }, { tx })
      },
    })

    const line = createLine({ platform, inside: { ...store.fromChat, wake: (tx, accountId) => wake.notify(tx, accountId) }, show: lineIn(records, platform), own: ownLine, input: inputOf, hasChat, lock: lockSession, holdWorkspace: (tx, accountId) => records.mutate(accountId, 'server:runs', [], { tx }), start })
    platform.outbox.on<StartNext>(NEXT_TOPIC, ({ payload }) => line.begin(payload))

    const answer = async (accountId: AccountId, runId: RunId, input: AnswerInput, { still, done }: Judged = {}): Promise<RunView> => {
      const person = input.startedBy
      const asked = still ? await store.find(accountId, runId) : null
      const hadProject = asked?.projectId && (await records.get(accountId, 'projects', asked.projectId))?.data ? asked.projectId : null
      if (still) await platform.db.tx(tx => still(tx, { runs: [runId] }))
      const { run, starter } = await store.forAction(accountId, runId, person)
      requireStarter(starter, person, 'answer')
      mustKnow(input.knows, run.agent)
      if (run.work && input.quoted?.length) throw new HttpError(422, 'build_takes_no_quotes', 'A build can’t read text from someone else with an answer. Write the answer in your own words.')
      if (run.work && input.inputs?.length) throw new HttpError(422, 'build_takes_no_files', 'A build can’t read files with an answer. Write the answer as text.')
      if (run.work && input.sources?.length) throw new HttpError(422, 'build_takes_no_sources', 'A build can’t read documents or issues with an answer. Write the answer as text.')
      if (run.work) return store.answerWork(accountId, person, runId, { text: input.text.trim(), requestId: input.requestId ?? null, ...(input.writtenBy && { writtenBy: input.writtenBy }) }, { still, done })
      if (run.state !== 'waiting_input') throw new HttpError(409, 'not_waiting', 'This run is not waiting for an answer.')
      const { message, shift } = withoutEdges(input.text)
      const inputs = await ownInputs(accountId, input.inputs)
      return store.queue(accountId, {
        ...(input.knows && { knows: input.knows }),
        ...(still && { still }),
        ...(done && { done }),
        ...(input.requestId && input.insteadOf?.length && {
          insteadOf: input.insteadOf,
          also: line.own.direct(accountId, { session: run.sessionId, person, requestId: input.requestId, insteadOf: input.insteadOf }, false),
        }),
        sessionId: run.sessionId,
        requestId: input.requestId ?? null,
        issueId: run.issueId,
        documentId: run.documentId,
        projectId: null,
        title: null,
        message,
        quoted: (input.quoted ?? []).map(shift),
        quote: input.quote ?? null,
        ...(input.writtenBy && { writtenBy: input.writtenBy }),
        answer: input.answer ? shift(input.answer) : null,
        ask: true,
        kind: kindOf(run),
        pick: input.pick ?? null,
        agent: run.agent,
        model: run.model,
        whenHeld: input.whenHeld ?? null,
        machineId: run.requestedMachineId,
        sources: input.sources ?? [],
        tooLong: input.tooLong ?? [],
        ...(input.chosen && { chosen: input.chosen }),
        addedByHand: input.addedByHand ?? [],
        stillChosen: run.chosen,
        inputs,
        retry: false,
        previous: run.id,
        hadProject,
        factory: run.factory,
        chat: run.mode === 'chat',
        tool: run.tool,
        startedBy: person,
        startedFrom: input.startedFrom ?? null,
      })
    }

    const rerun = async (accountId: AccountId, runId: RunId, input: RerunInput): Promise<RunView> => {
      const person = input.startedBy
      const { run, starter } = await store.forAction(accountId, runId, person)
      mustKnow(input.knows, run.agent)
      if (run.work) throw new HttpError(409, 'work_order_run', 'This belongs to a work order. Open the work order to build it again.')
      if (input.pick && !platform.config.router) throw new HttpError(409, 'accounts_not_chosen', 'Legan can’t send work to another account right now. Try it again where it was.')
      const busy = run.state === 'queued' || run.state === 'running' || run.state === 'stopping'
      if (input.pick && (input.ifWaiting || (!input.unlessMoved && busy))) {
        requireStarter(starter, person, 'move')
        return store.move(accountId, person, runId, input.pick, input.ifWaiting)
      }
      if (!input.unlessMoved && busy) {
        throw new HttpError(409, 'session_busy', 'Legan is still working on this. Stop it or wait for it to finish, then try again.')
      }
      if (input.pick && (run.state === 'done' || run.state === 'waiting_input')) throw alreadyStarted()
      if (starter !== person) {
        if (!run.issueId) throw new HttpError(409, 'issue_required', 'Only the person who started this work can try it again. You can send a new request instead.')
        return start(accountId, {
          ...(input.knows && { knows: input.knows }),
          sessionId: randomUUID(), issueId: run.issueId, startedBy: person, requestId: input.requestId ?? null,
          pick: input.pick ?? null, ...(input.agent && { agent: input.agent }), model: input.model ?? null, startedFrom: input.startedFrom ?? null,
        }, { restart: run.id, unlessMoved: !!input.unlessMoved })
      }
      const sameAgent = !input.agent || input.agent === run.agent
      const named = !platform.config.router || input.pick || input.agent || input.model !== undefined
      const since = named ? null : await pickedSince(platform.db, { accountId, person, settings: (await records.get(accountId, 'settings', 'computer'))?.data ?? null }, { id: run.id, sessionId: run.sessionId, kind: kindOf(run), outside: run.mode === 'outside' ? holdsFor(platform.config, accountId) : null })
      return store.queue(accountId, {
        sessionId: run.sessionId,
        requestId: input.requestId ?? null,
        issueId: run.issueId,
        documentId: run.documentId,
        projectId: null,
        title: null,
        message: run.message,
        quoted: null,
        ask: false,
        kind: kindOf(run),
        pick: input.pick ?? since,
        byHand: !!input.pick,
        agent: input.agent ?? run.agent,
        model: input.model !== undefined ? input.model : sameAgent ? run.model : null,
        whenHeld: null,
        machineId: run.requestedMachineId,
        sources: run.sources,
        stillChosen: run.chosen,
        inputs: await store.ownFiles(accountId, run.id),
        quote: await store.quoteOf(accountId, run.id),
        retry: run.state !== 'done',
        previous: run.id,
        repeats: run.id,
        ...(input.unlessMoved && { unlessMoved: true }),
        ...input.moved,
        factory: run.factory,
        chat: run.mode === 'chat',
        tool: run.tool,
        startedBy: person,
        startedFrom: input.startedFrom ?? null,
        ...(input.knows && { knows: input.knows }),
      })
    }

    platform.outbox.on<MoveAsked>(MOVE_TOPIC, ({ payload }) => store.startMoved(payload, ({ accountId, runId, begun, mark, started, ...asked }) =>
      rerun(accountId, runId, { requestId: `move:${runId}`, pick: asked.pick, startedBy: asked.person, moved: { begun, ...(mark && { mark }), also: (tx, next) => started(tx, next.id) } })))

    const session = async (accountId: AccountId, sessionId: string, options: { tx?: Tx } = {}): Promise<SessionView | null> => {
      const record = await records.get(accountId, SESSIONS_COLLECTION, sessionId, options)
      if (!record?.data || record.deleted) return null
      const data = record.data
      return { id: sessionId, title: text(data['title'])?.trim() ?? '', issueId: text(data['issue']), documentId: text(data['document']), documentIds: documentsOf(data), projectId: text(data['project']) }
    }

    const linkDocument = async (accountId: AccountId, sessionId: string, documentId: string, options: LinkOptions = {}) => {
      const record = await records.get(accountId, SESSIONS_COLLECTION, sessionId, { ...(options.tx && { tx: options.tx }) })
      if (!record?.data || record.deleted) return
      const listed = documentsOf(record.data)
      const documents: string[] = []
      for (const id of listed) if (id === documentId || !options.live || (await options.live(id))) documents.push(id)
      if (!documents.includes(documentId)) documents.push(documentId)
      const held = record.data['documents']
      const current = text(record.data['document'])
      const document = options.beside ? current : options.behind && current && documents.includes(current) ? current : documentId
      if (current === document && Array.isArray(held) && held.join('\n') === documents.join('\n')) return
      const key = createHash('sha256').update(`${sessionId}\n${documentId}\n${record.rev}`).digest('hex').slice(0, 40)
      await records.mutate(accountId, 'server:runs', [{ mutationId: `runs:document:${key}`, collection: SESSIONS_COLLECTION, id: sessionId, op: 'patch', data: { document, documents } }], { ...(options.tx && { tx: options.tx }) })
    }

    const showMoveSuggestion: Chats['showMoveSuggestion'] = async (tx, accountId, sessionId, moveSuggestion) => {
      await records.mutate(accountId, 'server:runs', [{ mutationId: `runs:moveSuggestion:${newId('req')}`, collection: SESSIONS_COLLECTION, id: sessionId, op: 'patch', data: { moveSuggestion } }], { tx })
    }

    const showWishes: Chats['showWishes'] = async (tx, accountId, sessionId, wishes, key) => {
      if ((await records.get(accountId, SESSIONS_COLLECTION, sessionId, { tx }))?.data) await records.mutate(accountId, 'server:runs', [{ mutationId: `runs:wishes:${key}`, collection: SESSIONS_COLLECTION, id: sessionId, op: 'patch', data: { wishes: [...wishes] } }], { tx })
    }

    const showTalks: Chats['showTalks'] = async (tx, accountId, sessionId, talks) => {
      if ((await records.get(accountId, SESSIONS_COLLECTION, sessionId, { tx }))?.data) await records.mutate(accountId, 'server:runs', [{ mutationId: `runs:talks:${newId('req')}`, collection: SESSIONS_COLLECTION, id: sessionId, op: 'patch', data: { talks: [...talks] } }], { tx })
    }

    const latestForIssue = async (accountId: AccountId, issueId: string, options?: LatestOptions): Promise<LatestRun | null> => {
      const named = await records.list(accountId, SESSIONS_COLLECTION, { ...options, issue: issueId })
      const closed = await records.closedRefs(accountId, named.map(s => ({ id: issueId, at: new Date(text(s.data?.['createdAt']) ?? 0), session: s.id })), options)
      const before = new Set(closed.flatMap(({ again, session: old }) => (again ? [old] : [])))
      const sessions = named.filter(s => !before.has(s.id))
      const choices = sessions.map(s => {
        const runList = Array.isArray(s.data?.['runs']) ? (s.data['runs'] as Array<{ id?: string; state?: string; startedAt?: string }>) : []
        const last = runList.at(-1)
        const at = last?.startedAt ?? String(s.data?.['createdAt'] ?? '')
        return { sessionId: s.id, runId: last?.id ?? null, state: last?.state ?? null, at }
      })
      const own = options?.startedBy && (options.ownOnly || choices.length > 1) ? await store.ownRuns(accountId, options.startedBy, choices.flatMap(c => c.runId ? [c.runId] : []), options.tx) : null
      let best: (LatestRun & { at: string }) | null = null
      for (const choice of choices) {
        if (own && (options?.ownOnly || own.size) && (!choice.runId || !own.has(choice.runId))) continue
        if (!best || choice.at > best.at) best = choice
      }
      return best && { sessionId: best.sessionId, runId: best.runId, state: best.state }
    }

    const handle: RunsHandle & ModuleHandle = {
      start,
      chats: { ...chats, lastRead: (q, id, sessionId, before) => platform.config.messagesNow ? lastRead(q, id, sessionId, before) : Promise.resolve(null), limit: planLimit(computers.limits), outsideNow: store.outsideNow, closedFor: store.closedFor, openChats: store.openChats, showMoveSuggestion, showWishes, showTalks },
      resolve: store.resolve,
      choices: store.choices,
      outsideFor(accountId) {
        const holds = holdsFor(platform.config, accountId)
        return { holds, who: id => whoMay(id, holds) }
      },
      readPick,
      async checkStart(accountId, { requestId: id, sessionId }) {
        pageRequest.parse(id)
        if (!serverSession.test(sessionId) || await session(accountId, sessionId)) return
        const arrived = await platform.db.query('select 1 from runs_runs where account_id = $1 and session_id = $2 and request_id = $3', [accountId, sessionId, id])
        if (!arrived.rowCount) throw new HttpError(400, 'invalid_request', 'Invalid input')
      },
      async issueInputs(accountId, issueId, options = {}) {
        const chosen = issueInputs(await readIssueInputs(records, accountId, issueId, options.person ?? accountId), issueId, options.projects)
        if (!chosen) return null
        const { inputs } = await attached(accountId, chosen.files.flatMap(file => parseId('file', file.fileId) ?? []).map(id => ({ fileId: id })))
        return { sources: chosen.sources, inputs, leftOut: chosen.leftOut }
      },
      answer,
      rerun,
      stop: (accountId, runId, judged) => store.stop(accountId, runId, null, judged),
      stopTogether: store.stopTogether,
      async holdBuilds(tx, accountId, person, sessionIds, builds, options) {
        const { resolve, target, owns, queue } = await store.holdBuilds(tx, accountId, person, sessionIds, builds, options)
        return { resolve, target, owns, start: input => queue(workOf(input)) }
      },
      going: store.going,
      mayReadSharedIssue: async (accountId, runId) => await store.accessFor({ workspace: accountId, person: accountId }, runId, true) === 'source',
      waitingForHub: store.waitingForHub,
      startedBy: async (accountId, runId, person, tx) => (await store.ownRuns(accountId, person, [runId], tx)).has(runId),
      openToStarter: async (accountId, runId, person) => await store.accessFor({ workspace: accountId, person }, runId) === 'starter',
      removeOrderWork: store.removeOrderWork,
      async pullFeedback(tx, accountId, person, id) {
        if ((await records.factoryWorkEnded.has(tx, accountId, [id])).has(id)) return null
        const { rows } = await tx.query<{ feedback: PullFeedback | null }>("select feedback from runs_runs where account_id = $1 and id = $2 and coalesce(started_by, account_id) = $3 and state = 'done' and ended_at > $4", [accountId, id, person, githubCutoff(platform.clock.now())])
        return rows[0]?.feedback ?? null
      },
      get: (accountId, runId, options = {}) => store.find(accountId, runId, options.tx),
      shownState,
      async issueRead(accountId, person, runId, tx) {
        const { rows } = await (tx ?? platform.db).query<{ state: RunState; error: string | null; result: IssueRead | null }>(
          `select state, error, issue_read as result from runs_runs where account_id = $1 and started_by = $2 and id = $3 and work->>'action' = 'issues' and (ended_at is null or ended_at > $4)`,
          [accountId, person, runId, githubCutoff(platform.clock.now())],
        )
        return rows[0] ?? null
      },
      erase: {
        async stop(accountId, waitMs) {
          for (const runId of await store.unfinished(accountId)) await store.stop(accountId, runId, null)
          for (const end = performance.now() + waitMs; performance.now() < end && (await store.unfinished(accountId)).length; ) await sleep(500)
        },
        lock: 'select 1 from runs_runs where account_id = (select id from erasing) order by n for update',
        empties: [{ table: 'runs_runs', where: "started_by = (select id from erasing) and work->>'action' = 'issues' and (issue_read is not null or work ? 'query')", set: { issue_read: null, work: { from: "work - 'query'" } } }],
        personal: {
          runs_search: { person: 'person_id' },
          runs_waiting: { person: 'person_id' },
        },
        rows: {
          runs_events: 'run_id in (select id from runs_runs where account_id = (select id from erasing))',
          runs_artifacts: 'run_id in (select id from runs_runs where account_id = (select id from erasing))',
        },
      },
      usedWeb: store.usedWeb,
      wroteOutside: store.wroteOutside,
      cleanSessions: store.cleanSessions,
      givenTo: store.givenTo,
      filesBehind: async (tx, accountId, runId) => (await filesBehind(tx, accountId, [runId])).get(runId) ?? [],
      askedBy: (tx, accountId, runId) => runReader(tx, accountId, runId),
      issueOf: store.issueOf,
      closedRuns: store.closedRuns,
      outsideFiles: store.outsideFiles,
      openRuns: store.openForConnection,
      holdRunning: store.holdRunning,
      events: (accountId, runId, after = 0, wait) => store.eventPage(accountId, runId, after, wait),
      buildStarters: store.buildStarters,
      buildOf: (tx, accountId, attempt) => store.buildOf(tx, accountId, attempt),
      keptCode: (tx, accountId, attempt, commit) => store.keptCode(tx, accountId, attempt, commit),
      stillSaves: (tx, accountId, attempt) => store.stillSaves(tx, accountId, attempt),
      buildSessions,
      answersOf: store.answersOf,
      textAbove: (accountId, runId, { tx } = {}) => store.textAbove(tx ?? platform.db, accountId, runId),
      workGrants(grants) {
        rules.grants = grants
      },
      buildGate(gate) {
        rules.buildGate = gate
      },
      buildHold(ask, heldFor) {
        rules.buildHold = { ask, accounts: heldFor }
      },
      onWorkChange(handler) {
        platform.outbox.on<WorkRunChanged>(WORK_TOPIC, async ({ payload }) => {
          const run = await store.find(payload.accountId, payload.runId)
          if (run) await handler(payload.accountId, run)
        })
      },
      buildMoves: { ...store.buildMoves, on: handler => platform.outbox.on<MoveAsked>(BUILD_MOVE_TOPIC, ({ payload }) => handler(payload)) },
      questionPrefix: QUESTION_PREFIX,
      sweep,
      session,
      linkDocument,
      latestForIssue,
      workOn,
      latest: (accountId, { tx, startedBy } = {}) => latestRuns(tx ?? platform.db, accountId, startedBy),
      newestOn: store.newestOn,
      keepResults(hasMore = async () => false) {
        rules.hasMoreResults = hasMore
      },
      resultsKept: (accountId, runId, result) => store.kept(accountId, runId, result),
      explain: store.explain,
      search: {
        openFor: search.openFor,
        async look(reader, words, among, most, options) {
          const closed = await platform.db.tx(tx => store.closedFactoryChats(tx, reader, among))
          return search.look(reader, words, among, most, { ...options, exclude: [...closed] })
        },
        onlyNamed: async (tx, accountId) => (await records.get(accountId, 'settings', 'computer', { tx }))?.data?.['otherChats'] !== undefined,
        nameOf: chatName, ...createOtherChats(records, store, rules),
      },
      onSettings: handler => void settingsHandlers.push(handler),
      brings(provider) {
        rules.brings = provider
        platform.outbox.on<SubagentsLook>(LOOK_TOPIC, ({ payload }) => provider.looks(payload))
      },
      asks: store.asks,
      line,
      askPerson: store.askPerson,
      reportEnd: store.reportEnd,
      promptRules(provider) {
        rules.providers.push(provider)
      },
      addsInside(adds) {
        rules.addsInside = adds
      },
      tools(provider, set, without) {
        toolSets.add(provider, set)
        if (without) rules.toolsMissing.push(without)
      },
      chatToolsPath: CHAT_TOOLS_PATH,
      chatTools(provider) {
        rules.chatTools.push(provider)
      },
      checkTool(check, file) {
        rules.toolCheck = check
        rules.toolFile = file ?? null
      },
      handed(provider, webBehind) {
        if (webBehind) rules.webBehind = webBehind
        rules.handed.push(provider)
      },
      written(provider) {
        written.push(provider)
      },
      slidesReady(listener) {
        if (rules.slidesReady) throw new Error('runs already has a slides listener')
        rules.slidesReady = listener
      },
      material(provider) {
        if (rules.material) throw new Error('runs already has a provider of material')
        rules.material = provider
      },
      deletedMessages(provider) {
        if (rules.deletedMessages) throw new Error('runs already has a provider of deleted messages')
        rules.deletedMessages = provider
      },
      standing(provider) {
        if (rules.standing) throw new Error('runs already has a provider of standing')
        rules.standing = provider
      },
      startedIn(provider) {
        if (rules.startedIn) throw new Error('runs already knows who tells where a run started')
        rules.startedIn = provider
      },
      chatTurns(keeper) {
        if (rules.turns) throw new Error('runs already has a keeper of chat turns')
        rules.turns = keeper
        return { questionPrefix: TURN_QUESTION, choice: store.turnChoice, waits: store.turnWaits, queue: store.queueTurn, stop: store.stopTurn, working: store.workingTurns, run: store.turnRun }
      },
      namedFiles(names) {
        rules.namedFiles = names
      },
    }

    return {
      ...handle,
      routes(app) {
        toolSets.routes(app)
        app.post('/runs', takesUpTo(MAX_MESSAGE_BODY), async c => {
          const { workspace: accountId, person } = await accounts.requireReader(c)
          const body = startBody.parse(whole(await c.req.json()))
          const page = pageAgents(c)
          const { requestId: id, sessionId, waits = false, duringRun, now = false, insteadOf = [], title = null, message, ...sent } = body
          await platform.db.tx(tx => store.factorySession(tx, { workspace: accountId, person }, sessionId, sent.projectId, !!sent.factory))
          await handle.checkStart(accountId, body)
          const own = { session: sessionId, person, requestId: id, insteadOf, ...(waits && duringRun && { duringRun }) }
          const answered = async (known: WaitingAnswer | null) => {
            const run = known?.state === 'started' && known.run ? await store.repeated(accountId, person, id) : null
            return run ? { run: page.run(run) } : known && { waiting: known }
          }
          for (let tries = 1; ; tries++) {
            const known = await answered(await line.own.known(accountId, person, id))
            if (known) return c.json(known)
            try {
              const run = await start(accountId, { ...await inputOf(accountId, sent, insteadOf), knows: page.knows, requestId: id, sessionId, title, message: message ?? '', startedBy: person }, { also: line.own.direct(accountId, own, waits) })
              return c.json({ run: page.run(run) })
            } catch (error) {
              const queued = await answered(await line.own.known(accountId, person, id))
              if (queued) return c.json(queued)
              if (!waits || !(error instanceof HttpError) || error.code !== 'session_busy') throw error
              const put = await answered(await line.own.put(accountId, { ...own, now, message: message ?? '', sent }))
              if (put) return c.json(put)
              if (tries === START_TRIES) throw error
            }
          }
        })
        app.get('/runs/waiting/:id', async c => {
          const { workspace: accountId, person } = await accounts.requireReader(c)
          return c.json(await line.own.read(accountId, person, c.req.param('id')) satisfies WaitingText, 200, { 'cache-control': 'no-store' })
        })
        app.post('/runs/waiting/:id/send', async c => {
          const { workspace: accountId, person } = await accounts.requireReader(c)
          const seen = await seenByPage(c)
          return c.json(await line.own.send(accountId, person, c.req.param('id'), seen) satisfies WaitingAnswer)
        })
        app.post('/runs/waiting/:id/now', async c => {
          const { workspace: accountId, person } = await accounts.requireReader(c)
          const seen = await seenByPage(c)
          return c.json(await line.own.now(accountId, person, c.req.param('id'), seen) satisfies WaitingAnswer)
        })
        app.post('/runs/waiting/:id/remove', async c => {
          const { workspace: accountId, person } = await accounts.requireReader(c)
          return c.json(await line.own.remove(accountId, person, c.req.param('id')) satisfies WaitingText, 200, { 'cache-control': 'no-store' })
        })
        app.post('/runs/resolve', async c => {
          const { workspace: accountId, person } = await accounts.requireReader(c)
          const { files: listed, ...ask } = resolveBody.parse(whole(await c.req.json()))
          const { inputs } = await attached(accountId, listed)
          return c.json(answerForPage(await store.resolve(accountId, { ...ask, inputs, chosen: 'by the person in the app' }, { person }), pageAgents(c)))
        })
        app.get('/runs/tokens', async c => c.json(weekForPage(await tokenWeek(platform.db, await accounts.requireReader(c), c.req.query()), pageAgents(c))))
        app.get('/runs/order/accounts', async c => {
          const { workspace: accountId, person } = await accounts.requireReader(c)
          const page = pageAgents(c)
          const [found, rests] = await Promise.all([accountsOf(platform.db, accountId), computers.rests(platform.db, accountId, person)])
          return c.json({ accounts: accountsToOrder({ ...found, starter: person }, rests).filter(one => page.knows(one.agent)) } satisfies OrderAccounts)
        })
        app.get('/runs/:id', async c => {
          const reader = await accounts.requireReader(c)
          const id = runParam(c)
          const access = await store.accessFor(reader, id)
          if (!access) throw notFound()
          const run = await store.find(reader.workspace, id)
          if (!run) throw notFound()
          if (access === 'starter') return c.json({ run: pageAgents(c).run(run) })
          const { state, message, question } = run
          if (access === 'state') return c.json({ run: { id, state } })
          return c.json({ run: { id, state, message, question, text: run.text, files: run.files.map(file => ({ path: file.path })) } })
        })
        app.get('/runs/:id/events', async c => {
          const reader = await accounts.requireReader(c)
          const rawAfter = c.req.query('after')
          const parsedAfter = rawAfter && /^\d+$/.test(rawAfter) ? Number(rawAfter) : 0
          const after = Number.isSafeInteger(parsedAfter) && parsedAfter <= 2_147_483_647 ? parsedAfter : 0
          const runId = runParam(c)
          const wait = c.req.query('wait') === '1' ? AbortSignal.any([AbortSignal.timeout(EVENTS_HOLD_MS), c.req.raw.signal, platform.shutdown]) : undefined
          if (!await store.accessFor(reader, runId)) throw notFound()
          const page = await store.eventPage(reader.workspace, runId, after, wait, reader)
          if (!page) throw notFound()
          const access = await store.accessFor(reader, runId)
          if (!access) throw notFound()
          if (access === 'starter') return c.json(page)
          const events = access === 'state' ? [] : page.events.flatMap(({ seq, type, at, text: words }) =>
            type === 'text' && typeof words === 'string' ? [{ seq, type, at, text: words }] : [])
          return c.json({ ...page, events })
        })
        app.post('/runs/chats/:id/web', async c => {
          await store.allowWeb(await accounts.requireReader(c), recordId.parse(c.req.param('id')), webBody.parse(await c.req.json()))
          return c.json({})
        })
        app.post('/runs/:id/stop', async c => {
          const { workspace: accountId, person } = await accounts.requireReader(c)
          const run = await store.stop(accountId, runParam(c), person)
          if (!run) throw notFound()
          return c.json({ run: pageAgents(c).run(run) })
        })
        app.post('/runs/:id/move', async c => {
          const { workspace: accountId, person } = await accounts.requireReader(c)
          const { pick: to } = moveBody.parse(whole(await c.req.json()))
          if (!to) throw new HttpError(422, 'invalid_request', 'Say where this should go.')
          if (!platform.config.router) throw new HttpError(409, 'accounts_not_chosen', 'Legan can’t send work to another account right now. Try it again where it was.')
          return c.json({ run: pageAgents(c).run(await store.moveWork(accountId, person, runParam(c), to)) })
        })
        app.post('/runs/:id/move/cancel', async c => {
          const { workspace: accountId, person } = await accounts.requireReader(c)
          const body = await c.req.text()
          const { moveId } = z.object({ moveId: z.string().optional() }).parse(body ? JSON.parse(body) : {})
          return c.json({ run: pageAgents(c).run(await store.cancelMove(accountId, person, runParam(c), moveId)) })
        })
        app.post('/runs/:id/answer', takesUpTo(MAX_MESSAGE_BODY), async c => {
          const { workspace: accountId, person } = await accounts.requireReader(c)
          const { files: listed, ...body } = answerBody.parse(whole(await c.req.json()))
          const { inputs } = await attached(accountId, listed)
          const page = pageAgents(c)
          return c.json({ run: page.run(await answer(accountId, runParam(c), { ...body, knows: page.knows, chosen: 'by the person in the app', inputs, startedBy: person })) })
        })
        app.post('/runs/:id/rerun', async c => {
          const { workspace: accountId, person } = await accounts.requireReader(c)
          const body = rerunBody.parse(whole(await c.req.json()))
          const page = pageAgents(c)
          return c.json({ run: page.run(await rerun(accountId, runParam(c), { ...body, knows: page.knows, startedBy: person })) })
        })
        app.get('/runner/runs/:id/inputs/:fileId', async c => {
          const machine = await computers.requireMachine(c)
          const id = parseId('file', c.req.param('fileId'))
          if (!id) throw notFound()
          const { meta, stream } = await store.inputFile(machine, runParam(c), id)
          return new Response(Readable.toWeb(stream) as ReadableStream, {
            headers: { 'content-type': 'application/octet-stream', 'content-length': String(meta.size), 'cache-control': 'no-store' },
          })
        })
        app.post('/runner/runs/:id/artifacts', takesUpTo(MAX_ARTIFACT_BYTES + 64 * 1024, TOO_LARGE, 'file_too_large'), async c => {
          const machine = await computers.requireMachine(c)
          const runId = runParam(c)
          return c.json(await receiveArtifact(c, (fields, body) => {
            const target = path.safeParse(fields.get('path'))
            const leaseToken = fields.get('leaseToken')
            if (typeof leaseToken !== 'string' || !target.success) throw invalidArtifact()
            return store.artifact(machine, runId, leaseToken, target.data, body, fields.get('sha256') ?? null, fields.get('draft') === '1')
          }))
        })
        app.post('/runner/runs/:id/names', async c => {
          const machine = await computers.requireMachine(c)
          const { leaseToken } = namesBody.parse(whole(await c.req.json()))
          return c.json({ files: await store.namesFor(machine, runParam(c), leaseToken) })
        })
        app.post('/runner/runs/:id/factory-access', async c => {
          const machine = await computers.requireMachine(c)
          const { leaseToken } = namesBody.parse(whole(await c.req.json()))
          return c.json(await store.checkFactoryAccess(machine, runParam(c), leaseToken))
        })
        app.post('/runner/runs/:id/code', async c => {
          const machine = await computers.requireMachine(c)
          const { leaseToken } = namesBody.parse(whole(await c.req.json()))
          return c.json(await store.codeFor(machine, runParam(c), leaseToken))
        })
        app.post('/runner/runs/:id/unfinished', async c => {
          const machine = await computers.requireMachine(c)
          const { leaseToken, ...told } = unfinishedBody.parse(whole(await c.req.json()))
          return c.json(await store.keepsCode(machine, runParam(c), leaseToken, told))
        })
        app.post('/runner/runs/:id/events', takesUpTo(MAX_EVENTS_BODY, 'Send fewer events at once.', 'events_too_large'), async c => {
          const machine = await computers.requireMachine(c)
          const runId = runParam(c)
          const body = eventsBody.parse(whole(await c.req.json()))
          for (const event of body.events) {
            if (Buffer.byteLength(JSON.stringify(event)) > MAX_EVENT_BYTES) throw new HttpError(413, 'event_too_large', 'One event is too large.')
          }
          return c.json(await store.report(machine, runId, body.leaseToken, body.events as IncomingEvent[]))
        })
      },
    }
  },
}
