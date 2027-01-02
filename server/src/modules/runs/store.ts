import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { AGENT_IDS, can, isAgent, listed as listedAgent, nameOf, namesOf } from '../../platform/agents/agentList.ts'
import { cut, HttpError, newId, retryLocks, type AccountId, type FileId, type Log, type MachineId, type Platform, type Queryable, type RunId, type Tx } from '../../platform/index.ts'
import type { Readable } from 'node:stream'
import type { FileKind, FileMeta, FilesHandle, TextLine } from '../files/index.ts'
import { computerCredential, isHubKey, mayUseComputer as mayUse, sharedRuns, type Computer, type ComputerAgent, type MachineChange, type MachineRef, type MachinesHandle, type PollRequest, type RunnerCommand, type RunSpec } from '../machines/index.ts'
import type { SourceKind } from './latest.ts'
import type { Mutation, Reader, WorkspaceHandle, WorkspaceRecord } from '../workspace/index.ts'
import type { AgentId, AgentRun, AgentSession, AgentSignature, CheckedCommit, ComparedResult, Computer as SharedComputer, FilesRead, IssueRead, JobTokens, PlanLimit, PullFeedback, PullRequest, QueuedCause, RunChoice, RunRead, RanTests, SaidByNumber, SourceAnswer, SourcePick, SourcePlace, Stored, TargetAnswer, TargetAsk, WorkAnswer, WorkCodeStart, WorkUnfinished, WorkEvidence, WorkFailure, WorkKind, WorkProxy, WorkSpec } from '../../../../shared/index.ts'
import { closedAmong, closedTo, namedAgent, type Door } from './closedAgent.ts'
import { namedModel, withUsual } from './chosenModel.ts'
import { pickFromPage } from './earlierPage.ts'
import { answerFor, choose, namesItsOwn, nextFor, NOT_YOUR_SOURCE, orderIn, placeAgain, mayWorkNow, waitsForChoice, type Asked, type Choice, type Known, type TooOld } from './choose.ts'
import { buildsWith, mustKnow, type Knows } from './forPage.ts'
import { bringing, isHindered, isSame, saysBefore, saysBrought, LOOK_TOPIC, NoWebToKeep, WITHDRAWN, type BringHow, type Brings, type BringTo, type BroughtPart, type SubagentsLook } from './brings.ts'
import { AGENT_SAID, behindRead, carriedBy, carriedIn, passOnChats, withQuoted, writerOf, type Writer, type WrittenBy, type WrittenPlace } from './carried.ts'
import { chats as chatStore, planLimit, RUN_STOPPED_TOPIC, type RunStopped } from './chats.ts'
import { INPUT_FOLDER, documentsOf, readContext, type RunFile } from './context.ts'
import { hubRefusal } from './hubUse.ts'
import { accountOf, isBrought, markOf, type Marked } from './marks.ts'
import { forgetPerson, lineIn } from './ownLine.ts'
import { HAS_WAITING, lineAfter, messageOf, pauseLate, stopLine, tellWriterOf, tellWriters, type MayRead, type Stops, takeOut } from './waiting.ts'
import { backInLine, forgetReasons, hasOldReasons, heardMessages, mayTakeMessages, noList, noListBefore, sayTo, type AddsInside, type CostsOf, type Giving } from './insideTurn.ts'
import { compactEvents } from './compact.ts'
import { KEPT_MS, keptCodeOf, type Told } from './unfinished.ts'
import { awaitingPickup, chosenByHand, DECK_CHECK_NOTE, movedAnswer, removedPlace, savedDraft } from './moveContext.ts'
import { afterEnd, beginMove, cancelMove, closed as closeMove, createMoved, endMoved, hearsStop, isMoving, isMovingIn, LEFT_MOVING, markIn, MOVE_TOPIC, samePlace, saysMoved, shownMove, shownState, stopsMove, type MoveAsked, type Moving, type StartMoved, withAccount } from './moves.ts'
import { BUILD_MOVE_TOPIC, createBuildMoves, currentBuild, type BuildMoves } from './buildMoves.ts'
import { countedCode, lacksUnfinished, NOT_HERE, permitCode, startAtClaim, startedFrom, takesUnfinished, usesEarlier, withCode, type CodeAsk } from './codeStart.ts'
import { forReplay } from './eventValues.ts'
import { asSignedIn, ownOnly, standIns } from './hub.ts'
import { ANSWER_AGAIN_TOPIC, awaitsCode, goesOnFromOwn, newestSaved, resumedIn, resumeFrom, savingWords, startsAgain, STARTS_AGAIN, stillSaves, waitedOn, type AnswerAgain } from './answered.ts'
import { createHolds, isHeldBy, type Answer, type HeldFor } from './holds.ts'
import { choicesOf, fullPlans, unaskedAgents, type Choices } from './choices.ts'
import { firstFor, lineUp, loadOf, UNTAKEN_MS, type AnyOf, type InLine, type Job, type Line } from './line.ts'
import { LIVE, foldMore, inLeganWords, shownFold, startFold, updateStep, withRunActivities, type Activity, type LostContact, type PlanItem, type RunFold, type StoredEvent } from './fold.ts'
import { laterIn, laterWords, shownLater, withLater, type LaterMessage } from './laterMessages.ts'
import { AGREED_UNKNOWN, MESSAGE_CHARS, OMITTED, PROMPT_BREAK, QUESTION_PREFIX, advisesNewChat, agreedBefore, buildPrompt, withEarlierFiles, withEarlierMessages, withoutGoingOn, type PromptMessage } from './prompt.ts'
import { aboveQuestion, lastPart } from './question.ts'
import { saysGap, type Lacks } from './gaps.ts'
import { needsCommand } from '../../platform/updates/updates.ts'
import { heardToolsOff, saysToolsOff, wasClosed, type ToolsOff } from './toolsOff.ts'
import { gapAt, holdsFor, isAtLeast, type Gap, type Holds } from '../../platform/holders/holders.ts'
import { toolsGapAt, type ToolsGap } from '../../platform/holders/toolsGap.ts'
import { quoteSpans, withoutQuotes, type Span } from './outsideText.ts'
import { askedFirst, asksFirst, NOT_CHOSEN } from './ownChoice.ts'
import type { Search } from './search.ts'
import { allowQuiet, isGated, isQuiet } from './quiet.ts'
import { CHAT_NOTE, WEB_HELD, WEB_HELD_RULE, cleanRuns, heldReach, isOutsideFile, leftOutNote, losesWeb, outsideAmong, notReadNote, needsClaude, needsModes, notHeldBy, outsideRules, reachOf, refusesOutside, unreadWithoutNames, whoMay, type FileOrigin, type HeldText, type RunMode } from './reach.ts'
import type { IdentityHandle } from '../identity/index.ts'
import { departure } from './departure.ts'
import { CLOSE_LATE, hasCaughtUp, isOpen, KEEP_LATE, LATE_OPEN, lateAnswer, worksInVain, type Late, type Newer } from './late.ts'
import { hasUpTo } from './turnsBefore.ts'
import { isWatched, notedWith, onlyWatched, readAs as readAsIn, type NotedKinds } from './watched.ts'
import { createOutsideNow, createStartGivesLess, type OutsideNow, type StartGivesLess } from './judged.ts'
import { createFromChat, type FromChat } from './fromChat.ts'
import { heardFiles, heardRead, readElsewhere, readRules, reads, repositoryOf } from './read.ts'
import { linkRuns, type RunLink } from './runLinks.ts'
import { shortReason } from './reason.ts'
import { reportCheckRules } from './reportCheck.ts'
import { isPicked, withCosts, type Mark, type PickedAccount } from './accountOrder.ts'
import { createHubMoving, renameEnded } from './hubMove.ts'
import { hubBecause, notYours, waitAt, type Bound, type Earlier as Before } from './rule.ts'
import { agentFor, defaultAgent, movedComputer, movedHub, movedSource, readOrder, savedFor, settingFor } from './setting.ts'
import { filesBehind, type ClosedFor, type OpenChats } from './reader.ts'
import { RUN_NOTICE, type RunState } from './states.ts'
import { fitSession, SESSION_BYTES, sessionForWrite } from './fit.ts'
import { skillsFor } from './skills.ts'
import { turnsBefore } from './reachBefore.ts'
import { cleanPage, readyForTurn, TURN_CLEARED, TURN_TEXT_TYPES, turnOutcome, turnWait, writtenIn, type TurnChoice, type TurnKeeper, type TurnRefusal, type TurnText, type TurnWait } from './turn.ts'
import { askSpec, createAsks, endedAsk, type AskOf, type Asks } from './asks.ts'
import { afterSearch, buildsSlides, chatsRule, CHAT_TOOLS_PATH, findsChats, namedToolsRule, picturesRule, searchRule, suggestsInFactory, toolsNamedFor } from './toolWords.ts'
import { BEGAN, heldBefore, ownTokens, reportedTokens, shownTokens, type JobBefore, type Reported, type StoredTokens } from './tokens.ts'
import { AGENT_UNKNOWN, COMPUTERS_PAGES, buildsAgain, computersPage, endsUnnamed, isAddress, onlyWith, saysChoose, saysLine, saysWaiting, waitsForAgent, waitsForClosed, waitsOnWindows, waitsUnnamed } from './waits.ts'
import { EVENTS_CHANNEL, type Wake } from './wake.ts'
import { UNREADABLE, answeredPrompt, hasAgent, plannedBy, ranBy, saidBy, workResult, type BuildSpec } from './work.ts'
import { cannotSee } from './pictures.ts'

export type Agent = AgentId
export type { RunState }
export type { QueuedCause }
export type Waiting = { cause: QueuedCause; text: string }

export type RunView = {
  id: RunId
  sessionId: string
  requestId: string | null
  issueId: string | null
  documentId: string | null
  projectId: string | null
  state: RunState
  agent: Agent
  model: string | null
  requestedModel: string | null
  machineId: MachineId | null
  requestedMachineId: MachineId | null
  choice: RunChoice | null
  startedFrom: string | null
  message: string
  writtenBy: Writer | null
  sources: string[]
  chosen: string[]
  inputs: RunFile[]
  queuedReason: string | null
  queuedCause: QueuedCause | null
  stopRequested: boolean
  interrupted: boolean
  lostWhile: 'running' | 'stopping' | null
  agentSessionId: string | null
  question: string | null
  text: string | null
  error: string | null
  reason: string | null
  limit: PlanLimit | null
  files: RunFile[]
  toolFile: RunFile | null
  templateFile: RunFile | null
  costUsd: number | null
  tokens: JobTokens[] | null
  durationMs: number | null
  agentDurationMs: number | null
  lastSeq: number
  createdAt: string
  claimedAt: string | null
  lostAt: string | null
  endedAt: string | null
  saving: boolean
  notKept: boolean
  draft: RunFile | null
  unchecked: boolean
  work: WorkSpec | null
  evidence: WorkEvidence | null
  codeStart: WorkCodeStart | null
  moving: ReturnType<typeof shownMove>
  unfinished: WorkUnfinished | null
  said: SaidByNumber | null
  pullRequest: PullRequest | null
  checked: CheckedCommit | null
  compared: ComparedResult[] | null
  tests: RanTests | null
  factory: FactoryPlace | null
  mode: RunMode | null
  web: boolean
  tool: RunTool | null
  read: RunRead | null
}

export type FactoryPlace = { record: string | null }
export type RunTool = { id: string; template?: string | undefined }
export type ToolCheck = (accountId: AccountId, tool: RunTool, options: { tx: Tx }) => Promise<void>

export type RunEvent = { seq: number; type: string; at: string } & Record<string, unknown>
export type EventPage = { events: RunEvent[]; lastSeq: number; more: boolean; live: boolean }

export type Program = { agent: Agent; model: string | null }

export type QuoteSource = { run: string | null; document: string | null; carried?: true } & Partial<Pick<WrittenPlace, 'wrote'>>

export type Chosen = 'by the person in the app' | readonly string[]

export type StartInput = {
  knows?: Knows
  openBuilds?: OpenBuild[]
  sessionId: string
  requestId?: string | null
  parent?: string
  carries?: readonly RunId[]
  writtenBy?: WrittenBy
  insteadOf?: readonly string[]
  issueId?: string | null
  documentId?: string | null
  projectId?: string | null
  title?: string | null
  message?: string | null
  quoted?: Array<[from: number, to: number]>
  quote?: readonly QuoteSource[] | null
  kind?: WorkKind
  pick?: SourcePick | null
  agent?: Agent
  model?: string | null
  mark?: Mark
  spread?: boolean
  whenHeld?: Program | null
  machineId?: MachineId | null
  sources?: string[]
  tooLong?: readonly { id: string; title: string; outside: boolean }[]
  chosen?: Chosen
  addedByHand?: readonly string[]
  inputs?: RunFile[]
  prompt?: string | null
  otherPrompt?: string | null
  factory?: FactoryPlace | null
  mode?: 'chat'
  tool?: RunTool | null
  startedFrom?: string | null
  startedBy: AccountId
  work?: WorkSpec | null
}

export type IncomingEvent = { seq: number; type: string } & Record<string, unknown>

export type RunRow = {
  shared_computer: boolean
  id: RunId
  account_id: AccountId
  session_id: string
  request_id: string | null
  issue_id: string | null
  document_id: string | null
  project_id: string | null
  sources: string[]
  chosen: string[] | null
  agent: Agent
  model: string | null
  message: string
  prompt: string
  inputs: RunFile[]
  resume_session_id: string | null
  folder: string
  machine_id: MachineId | null
  claimed_by: MachineId | null
  state: RunState
  lost_while: 'running' | 'stopping' | null
  stop_requested_at: Date | null
  stop_sent_at: Date | null
  lease_hash: string | null
  lease_expires_at: Date | null
  last_seq: number
  agent_session_id: string | null
  agent_model: string | null
  question: string | null
  result_text: string | null
  error: string | null
  reason: string | null
  plan_limit: PlanLimit | null
  result_files: RunFile[]
  cost_usd: number | null
  tokens: StoredTokens | null
  duration_ms: string | number | null
  queued_reason: string | null
  queued_cause: QueuedCause | null
  rev: number
  shown_seq: number
  shown_at: Date | null
  created_at: Date
  claimed_at: Date | null
  ended_at: Date | null
  saving_since: Date | null
  not_kept_at: Date | null
  no_document: boolean
  streamed: boolean
  confirmed_at: Date | null
  offered_at: Date | null
  held_since: Date | null
  draft: RunFile | null
  unchecked: boolean
  check_rules: string | null
  work: WorkSpec | null
  evidence: WorkEvidence | null
  said: SaidByNumber | null
  pull_request: PullRequest | null
  checked: CheckedCommit | null
  compared: ComparedResult[] | null
  feedback: PullFeedback | null
  issue_read: IssueRead | null
  tests: RanTests | null
  slides_check: string | null
  factory: FactoryPlace | null
  continued: boolean
  mode: RunMode | null
  web: boolean
  note: string | null
  sign_in: string | null
  on_plan: boolean | null
  kind: WorkKind | null
  source: string | null
  source_label: string | null
  source_reason: RunChoice['reason']
  computer_reason: RunChoice['computer']
  started_by: AccountId
  started_from: string | null
  bound: Bound | null
  picked_account: PickedAccount | null
  tool: RunTool | null
  turn: string | null
  ask: AskOf | null
  repeats: string | null
  without: RunId[]
  read: RunRead | null
  late: Late | null
  agreed: 'own' | 'held' | 'asked' | null
  agreed_from: string | null
  instead_of: string[] | null
  used_web: boolean | null
  chats: string[]
  read_runs: RunId[]
  given_again: boolean
  written_by: Writer | null
  other_prompt: string | null
  code_start: WorkCodeStart | null
  build_lease: string | null
  takes_messages: boolean | null
  messages_stay: boolean | null
  moving: Moving | null
  unfinished: WorkUnfinished | null
  tools_off: ToolsOff | null
  code_at?: string | null
}

export const RUNS_COLLECTION = 'agentRuns'
export const SESSIONS_COLLECTION = 'agentSessions'
export const SESSION_SERVER_FIELDS = ['runs', 'activities', 'plan', 'sessionId', 'folder', 'documents', 'moveSuggestion', 'wishes', 'brought', 'outside', 'web', 'line', 'fromMain', 'talks'] as const
export const SETTLED_TOPICS = ['runs.settled.documents', 'runs.settled.channels'] as const
type Attached = NonNullable<Activity['attach']>
export type RunExplain = (tx: Tx, accountId: AccountId, runId: RunId, id: string, say: (earlier: Attached) => Promise<{ text: string; attach: Attached }>) => Promise<void>
export type RunSettled = { runId: RunId; accountId: AccountId; sessionId: string; state: RunState; issueId: string | null; documentId: string | null; converts?: boolean }
const SOURCE_CLOSED = { reason: 'source_closed', error: 'A source is no longer available.' } as const
export const FACTORY_ACCESS_LOST = { reason: 'factory_access_lost', error: 'The person who started this work can’t use Factory in this project any more.' } as const
const FACTORY_ACCESS_TOPIC = 'runs.factory_access_lost'
const COMPUTER_ACCESS_LOST = { reason: 'computer_access_lost', error: 'The person who started this work can no longer use this computer. Choose another computer and run it again.' } as const
const COMPUTER_BECAME_SHARED = { reason: 'shared_work', error: 'This computer is now shared. Run this work again to start it in shared mode.' } as const
const COMPUTER_ACCESS_TOPIC = 'runs.computer_access_lost'
const factoryTracked = (workspace: AccountId, person: AccountId) => person !== workspace
const asksFactory = (workspace: AccountId, person: AccountId, background: boolean) => !background || factoryTracked(workspace, person)
export const WORK_TOPIC = 'runs.changed.factory'
export type WorkRunChanged = { runId: RunId; accountId: AccountId }
export const NOTICES_TOPIC = 'runs.changed.bot'
export const WAITING_TOPICS = ['runs.waiting.channels'] as const
export type RunWaiting = { runId: RunId; accountId: AccountId; cause: QueuedCause; gone?: true }

export const LEASE_MS = 60_000
export const SHOW_EVERY_MS = 1000
const CLAIM_ORDER = `work->>'action' in ('feedback', 'issues') is true, work->>'quiet' is not null, n`
const READ_WAIT_MS = 60_000
const READ_RUN_MS = 3 * 60_000
const githubRead = (work: WorkSpec | null) => work?.action === 'feedback' || work?.action === 'issues'
const readsForAnother = (row: Pick<RunRow, 'work' | 'started_by'>, owner: string | undefined): boolean => githubRead(row.work) && owner !== row.started_by

export const githubCutoff = (now: Date): Date => new Date(now.getTime() - 24 * 60 * 60_000)
const readTimeout = { reason: 'read_timeout', error: 'The computer didn’t finish reading GitHub in time. Check the computer and try again.' }
const SAVING_GIVE_UP_MS = 5 * 60_000
const STOP_RESEND_MS = 10_000
const CLAIM_BATCH = 5
const MOVED_FILES = 200
const EVENTS_PAGE = 500
const EVENTS_LIMIT = 100_000
const departureKey = (workspace: AccountId, person: AccountId) => `leave:${workspace}:${person}`
const CONVERSATION_GONE = 'conversation_gone'
const HUB_OUTDATED = 'hub_outdated'
const HUB_AGAIN_MS = 60_000
const FOLDS_KEPT = 200
const ENDS = new Set(['done', 'failed', 'stopped', 'question'])
const DELTAS = new Set(['textDelta', 'writeDelta'])
const HELD_AFTER_MS = 40_000
const UNREAD_GIVE_UP_MS = 10 * 60_000
const REWRITE_PAUSE_MS = 10_000
const MAX_PREPARATIONS = 60
const TEXTS_WAIT_MS = 10 * 60_000
const TEXTS_LOOK_MS = 1000
const knewWhat = ({ agreed }: Pick<RunRow, 'agreed'>): boolean => agreed === 'own' || agreed === 'held'
const NOT_SURE_WHAT = { question: 'I’m not sure what we agreed for this. Please write the whole request in one sentence.' }
const MATERIAL_NOT_READ = { reason: 'material_not_read', error: 'Legan couldn’t read what you agreed to, so this did not start. Send it again.' }
const CONFIRM_MS = 1000
const RUNS_WHEN_SHORT = 20
const STORED_BYTES = 900_000
const REPAIR_FROM_BYTES = 20_000
const UNHEARD_WAIT_MS = 1000
const ORIGIN = 'server:runs'
const ASKS_THE_PERSON = 'inbox-asks'
const FINAL = new Set<RunState>(['done', 'failed', 'stopped', 'waiting_input'])
const ENDED_UNDONE = new Set<RunState>(['failed', 'lost', 'stopped'])
const ITEM_CLOSED = new Set(['done', 'canceled', 'duplicate'])
const isOver = (row: Pick<RunRow, 'state' | 'turn'>): boolean => FINAL.has(row.state) || (row.turn !== null && row.state === 'lost')
const FACTORY_NAME = namesOf('factoryChat')
const READ_BEFORE_STOP = AGENT_IDS.filter(agent => listedAgent(agent)?.readBeforeStop)
const AGENT_SESSION = /^[A-Za-z0-9][A-Za-z0-9-]{7,63}$/
const REASON = /^[a-z][a-z0-9_]{0,31}$/

const PLAN_LIMIT = 'plan_limit'
const WINDOW = /^[a-z0-9_]{1,40}$/

const sha256 = (value: string) => createHash('sha256').update(value).digest('hex')
const newLease = () => 'lease_' + randomBytes(32).toString('base64url')
const iso = (date: Date | null) => (date ? date.toISOString() : null)
const str = (value: unknown, max: number) => (typeof value === 'string' ? cut(value, max) : null)
const num = (value: unknown) => (typeof value === 'number' && Number.isFinite(value) ? value : null)

function soundLimit(value: unknown): PlanLimit {
  const { window, resetsAt } = value && typeof value === 'object' ? value as Record<string, unknown> : {}
  const at = new Date(typeof resetsAt === 'string' ? resetsAt : NaN)
  return { ...(typeof window === 'string' && WINDOW.test(window) && { window }), ...(Number.isFinite(at.getTime()) && { resetsAt: at.toISOString() }) }
}

const SHA256 = /^[0-9a-f]{64}$/

function sameHash(stored: string | null, token: string): boolean {
  if (!stored) return false
  const a = Buffer.from(stored, 'hex')
  const b = Buffer.from(sha256(token), 'hex')
  return a.length === b.length && timingSafeEqual(a, b)
}

const FRESH_NOTE = 'Legan started fresh here, because this chat used something that is private now.'
const LEFT_BEHIND = 'Something attached to this work was deleted or is private now, so Legan worked without it.'
const FILES_NOTE = ' Attach your earlier files again if you need them.'

export const folderWithout = (sessionId: string, without: readonly string[]): string => folderFor(without.length ? `${sessionId} without ${without.toSorted().join(' ')}` : sessionId)

export function folderFor(sessionId: string): string {
  const slug = sessionId.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40)
  return `${slug || 'session'}-${sha256(sessionId).slice(0, 8)}`
}

export function requireStarter(starter: AccountId, person: AccountId, action: 'answer' | 'move'): void {
  if (starter === person) return
  if (action === 'move') throw new HttpError(403, 'starter_moves', 'Only the person who started this work can send it to another account.')
  throw new HttpError(403, 'starter_answers', 'Not sent. Only the person who started this work can answer.')
}

const notYourSource = () => new HttpError(403, 'not_your_source', NOT_YOUR_SOURCE)
const notFound = () => new HttpError(404, 'not_found', 'Nothing is here.')
const noTool = () => new HttpError(422, 'tool_unknown', 'Legan can’t start this tool. Describe what you need in a message instead.')
const superseded = () => new HttpError(409, 'run_superseded', 'A newer run has started here since. Answer or run that one instead.')
const movedOn = () => new HttpError(409, 'work_moved_on', 'This work has moved on since, so it was not started again.')
const arrivedBefore = () => new HttpError(409, 'start_arrived', 'Legan already has this message. This chat shows it in a moment.')
const notWaiting = () => new HttpError(409, 'not_waiting', 'This run is not waiting for an answer.')
const busy = () => new HttpError(409, 'session_busy', 'Legan is still working on this. Stop it or wait for it to finish, then try again.')
export const alreadyStarted = (): HttpError => new HttpError(409, 'already_started', 'This has already started, so it stays with its account.')
const notMoved = ({ state }: Pick<RunRow, 'state'>): HttpError => {
  if (state === 'stopped') return new HttpError(409, 'already_stopped', 'This was stopped before it could move. To run it, send it to the account again.')
  if (state === 'failed') return new HttpError(409, 'already_ended', 'This ended before it could move. To run it, send it to the account again.')
  return alreadyStarted()
}
const alreadyMoved = (row: RunRow, { source, account, pickedAccount, model, machine }: SourcePick & { account?: string | undefined }): boolean =>
  row.source_reason === 'sent_by_hand' && (!pickedAccount || (!!source && isPicked(row.picked_account, { source, account }, { places: [] }))) && row.bound?.source === source && row.bound?.account === account && (model === undefined || model === row.model) && (!machine || machine === row.bound?.only)
const agentUnknown = () => new HttpError(409, AGENT_UNKNOWN.reason, AGENT_UNKNOWN.error)
const notHeld = (holds: Holds) => { const { reason, error } = notHeldBy(holds); return new HttpError(409, reason, error) }
const leaseLost = () => new HttpError(409, 'lease_lost', 'This run is no longer yours to report on. Stop the agent.')

const MOVED = 'The computer chosen for this work was removed, so it runs on another of your computers.'

function targetOf(computers: readonly Computer[], machineId: MachineId | null): { machineId: MachineId | null; moved: boolean } {
  if (!machineId || computers.some(c => c.id === machineId)) return { machineId, moved: false }
  return { machineId: null, moved: true }
}

function goneTarget(computers: readonly Computer[], row: Pick<RunRow, 'work' | 'machine_id' | 'source_reason' | 'started_by'> & { missing?: boolean }): { name: string; change: MachineChange } | null {
  const chosen = computers.find(c => c.id === row.machine_id && (row.missing || mayUse(c, row.started_by)))
  if (chosenByHand(row) && !chosen) return { name: 'The computer you chose', change: 'revoked' }
  if (!row.work) return null
  if (!chosen) return { name: 'The computer chosen for this work', change: 'revoked' }
  return chosen.pausedAt ? { name: `“${chosen.name}”`, change: 'paused' } : null
}

const endedBy = (name: string, change: MachineChange): { reason: string; error: string } =>
  change === 'paused'
    ? { reason: 'machine_paused', error: `${name} is paused, so this work did not start. Resume it in ${COMPUTERS_PAGES.factory}, or choose another computer, then run it again.` }
    : { reason: 'machine_revoked', error: `${name} is no longer linked to Legan, so this work ended. Connect it again, or choose another computer, then run it again.` }

export const ACCOUNT_ENDED_TOPIC = 'machines.account.ended'
export type AccountEnded = { account: string; accountId: AccountId; machine: MachineId; agent?: Agent; state: 'signed_out' | 'expired' | 'changed' | 'disconnected' | 'unnamed'; unnamed?: SourcePlace['unnamed']; onlyBuilds?: boolean; at: string }

export const HUB_MOVED_TOPIC = 'runs.hub.moved'
export const FILES_LOOKED_TOPIC = 'runs.files.looked'
export type FilesLooked = { order: 'none'; account: AccountId; run: RunId }
export type HubMoved = { accountId: AccountId; from: MachineId; to: MachineId }
export const ISSUES_GONE_TOPIC = 'runs.issues.gone'
export type IssuesGone = { owner: AccountId; issues: string[] }
export const SOURCE_MOVED_TOPIC = 'machines.source.moved'
export type SourceMoved = { accountId: AccountId; from: string; to: string }
const HUB_MOVED_BATCH = 500
const HUB_MOVED_RETRY_MS = 1000
type Joining = Parameters<Parameters<MachinesHandle['onJoining']>[0]>[1]
const hubMoveLater = (error: string) => Object.assign(new Error(error), { retryAfterMs: HUB_MOVED_RETRY_MS })

const ACCOUNT_ENDED: Record<SignInEnded, (name: string, what: string, again: string, page: string) => string> = {
  signed_out: (name, what, again) => `${name} was signed out, so this ${what} ended. Sign in there again, then ${again}.`,
  expired: (name, what, again) => `The sign-in of ${name} expired, so this ${what} ended. Sign in there again, then ${again}.`,
  changed: (name, what, again, page) => `Another account signed in to ${name}, so this ${what} ended. Connect it in ${page} if Legan may use it, then ${again}.`,
  disconnected: (name, what, again, page) => `${name} was disconnected from Legan, so this ${what} ended. Connect it again in ${page}, or choose another one, then ${again}.`,
}

function accountEnding({ state, unnamed }: Pick<AccountEnded, 'state' | 'unnamed'>, name: string, row: KindRow) {
  const [what, again] = row.work ? ['build', 'build again'] as const : ['work', 'try again'] as const
  return { reason: `account_${state}`, error: state === 'unnamed' ? endsUnnamed(unnamed, name, what, again) : ACCOUNT_ENDED[state](name, what, again, computersPage(kindOf(row))) }
}

type SignIns = Awaited<ReturnType<MachinesHandle['signIns']>>

type SignInEnded = Exclude<AccountEnded['state'], 'unnamed'>
const ENDED_STATE: Partial<Record<string, SignInEnded>> = { account_signed_out: 'signed_out', account_expired: 'expired', account_changed: 'changed', account_disconnected: 'disconnected' }

const SIGN_IN_WAITS: Record<SignInEnded, (agent: Agent, computer: string, page: string) => string> = {
  signed_out: (agent, computer) => `${nameOf(agent)} is signed out on “${computer}”. Run ~/.legan/bin/legan account login ${agent} there, and the work begins.`,
  expired: (agent, computer) => `The ${nameOf(agent)} sign-in on “${computer}” has expired. Run ~/.legan/bin/legan account login ${agent} there, and the work begins.`,
  changed: (agent, computer, page) => `Another account is signed in to ${nameOf(agent)} on “${computer}” now. Connect it in ${page}, and the work begins.`,
  disconnected: (agent, computer, page) => `${nameOf(agent)} on “${computer}” is disconnected in Legan. Connect it in ${page}, and the work begins.`,
}

function waitingForSignIn(signIns: SignIns, agent: Agent, computer: Computer, page: string): Waiting | null {
  const signIn = signIns.find(s => s.machine === computer.id && s.agent === agent)
  if (signIn?.refusal === 'account_unnamed') return waitsUnnamed(agent, `“${computer.name}”`, signIn.unnamed ?? undefined)
  const state = ENDED_STATE[signIn?.refusal ?? '']
  return state ? { cause: 'sign_in', text: SIGN_IN_WAITS[state](agent, computer.name, page) } : null
}

type Settings = { settings: unknown }

const KIND_OF: Record<WorkSpec['action'], WorkKind> = { build: 'build', deliver: 'delivery', checks: 'checks', test: 'test', compare: 'delivery', feedback: 'delivery', issues: 'delivery' }

const hasSession = (work: WorkSpec | null): boolean => work?.action !== 'checks' && work?.action !== 'test' && work?.action !== 'compare' && work?.action !== 'issues'

type KindRow = Pick<RunRow, 'kind' | 'work' | 'factory' | 'document_id'>

const kindOf = (row: KindRow): WorkKind =>
  row.kind ?? (row.work ? KIND_OF[row.work.action] : row.factory ? 'factory_chat' : row.document_id ? 'document' : 'chat')

const pickedColumn = (picked: PickedAccount | null) => picked && JSON.stringify(picked)

const choiceColumns = (chosen: Choice | null, { without }: { without: PickedAccount | null }) =>
  [chosen?.source ?? null, chosen?.label ?? null, chosen?.reason ?? null, chosen?.because ?? null, chosen?.bound ? JSON.stringify(chosen.bound) : null, chosen ? pickedColumn(chosen.picked) : pickedColumn(without)] as const

const TOO_OLD_TO: Record<WorkSpec['action'], string> = { build: 'build', deliver: 'use these pull request options', checks: 'run these checks', test: 'test', compare: 'compare', feedback: 'read a pull request', issues: 'read GitHub issues' }
const tooOldFor = (work: WorkSpec | null, { name, lends }: TooOld): Waiting => ({ cause: 'chosen_not_ready', text: `Legan on “${name}” is too old to ${lends ? `lend its ${nameOf(lends)} account to a build` : work?.action === 'deliver' && work.needsTarget ? 'check this pull request' : work && 'onto' in work && work.onto ? 'update this pull request' : TOO_OLD_TO[work?.action ?? 'build']}. It updates itself when it is idle, or you can update it there, and the work begins.` })

type Brought = KindRow & Pick<RunRow, 'agent' | 'source' | 'bound' | 'started_by' | 'picked_account'>

const mayBegin = (row: Brought, known: Known | null): boolean =>
  known === null ? !isBrought(row) : mayWorkNow(kindOf(row), row.started_by, { agent: row.agent, source: row.source, account: row.bound?.account, ...markOf(row) }, known)

const outOfOrder = (row: Brought & Pick<RunRow, 'source_label'>, known: Known | null): Waiting | null =>
  row.work && !mayBegin(row, known) ? saysWaiting({ state: 'not_in_order', computer: null, ...(row.source_label && { name: row.source_label }) }, { kind: kindOf(row), agent: row.agent, source: row.source, computers: [] }) : null

const barredBy = (row: RunRow, closed: ReadonlySet<string>, known: Known | null): Waiting | null => (closed.has(row.id) ? waitsForClosed(row.agent, kindOf(row)) : waitsForAgent(row.agent, kindOf(row)) ?? outOfOrder(row, known))

function boundChange(known: Known, row: RunRow & { bound: Bound }, turn: Waiting | null, barred: Waiting | null) {
  const look = placeAgain(kindOf(row), row, row.started_by, known, { modes: needsModes(row), outside: needsClaude(row), label: row.source_label, reason: row.source_reason, model: row.model })
  const computer = known.computers.find(c => c.id === row.machine_id)
  const held = computer?.state === 'ready' ? known.held(computer.id, row.work) : null
  const behind = held === null ? null : tooOldFor(row.work, held)
  const waiting = barred ?? behind ?? look.waiting ?? turn ?? (row.queued_cause === 'still_held' ? { cause: row.queued_cause, text: row.queued_reason ?? '' } : null)
  const removed = row.machine_id !== null && !known.computers.some(c => c.id === row.machine_id)
  const same = !removed && look.model === undefined && (waiting?.text ?? null) === row.queued_reason && (waiting?.cause ?? null) === row.queued_cause && look.source === row.source
  const heldThere = row.queued_cause === 'still_held' && look.machine === row.claimed_by
  return same && (barred || behind || look.waits || turn || heldThere) ? null : { look, waiting, same, removed }
}

const STARTER = 'coalesce(started_by, account_id) as started_by'
type Placed = Pick<RunRow, 'id' | 'source' | 'session_id' | 'agent' | 'kind' | 'work' | 'factory' | 'document_id' | 'bound' | 'machine_id' | 'state' | 'claimed_by' | 'claimed_at' | 'queued_cause' | 'mode' | 'started_by' | 'source_reason' | 'picked_account' | 'model' | 'ask' | 'created_at'>
const PLACED = `created_at, source, id, session_id, agent, kind, work, factory, document_id, bound, machine_id, state, claimed_by, claimed_at, queued_cause, mode, source_reason, picked_account, model, ask, ${STARTER}`
const TAKES_NO_PLACE: ReadonlySet<WorkKind> = new Set(['delivery', 'thread'])

const homeOf = (work: WorkSpec | null, { places }: Known): string | null =>
  (hasAgent(work) && places.find(place => place.own.split('/')[0] === work.account)?.machine) || null

type At = { machine: string | null; anyOf?: AnyOf }
const NOWHERE: At = { machine: null }

const jobOf = (row: Pick<Placed, 'id' | 'kind' | 'work' | 'factory' | 'document_id' | 'started_by' | 'ask'>, { machine, anyOf }: At, known: Known): Job => {
  const kind = kindOf(row)
  return { id: row.id, machine, lender: homeOf(row.work, known), counts: !TAKES_NO_PLACE.has(kind), turn: kind === 'thread' ? row.started_by : null, ...(row.ask && { extra: true }), ...(anyOf && { anyOf }) }
}

function placedAt(row: Placed, known: Known): At {
  if (awaitsCode(row) || waitsForAgent(row.agent, kindOf(row)) || (row.work && !mayBegin(row, known))) return NOWHERE
  if (row.bound) {
    const look = placeAgain(kindOf(row), { ...row, bound: row.bound }, row.started_by, known, { modes: needsModes(row), outside: needsClaude(row), reason: row.source_reason, model: row.model })
    return look.waits || known.held(look.machine, row.work) ? NOWHERE : { machine: look.machine, ...(look.anyOf && { anyOf: look.anyOf }) }
  }
  const ready = known.computers.find(c => c.id === row.machine_id)?.state === 'ready' && (!row.work || known.builders.has(String(row.machine_id))) && !known.held(row.machine_id, row.work)
  return ready ? { machine: row.machine_id } : NOWHERE
}

function settleAt(row: Pick<RunRow, 'bound' | 'computer_reason'>, machine: string, chosen: string | null): void {
  const { set, ...bound } = row.bound!
  const { spread: _spread, ...asSet } = row.bound!
  Object.assign(row, { bound: set && bound.prefer === machine ? asSet : { ...bound, prefer: machine }, ...(machine !== chosen && { computer_reason: 'same_source' }) })
}

const turnOf = (line: InLine | undefined, { computers }: Known): Waiting | null =>
  line ? saysLine(line, line.machine === null ? null : computers.find(c => c.id === line.machine)?.name ?? 'your computer') : null

const saidNow = ({ queued_cause: cause, queued_reason: text }: RunRow): Waiting | null => (cause && text ? { cause, text } : null)

const isBound = (row: RunRow): row is RunRow & { bound: Bound } => row.bound !== null

function reasonChange(computers: readonly Computer[], signIns: SignIns, places: readonly SourcePlace[], row: RunRow, triesWindows: boolean, turn: Waiting | null, held: TooOld | null, barred: Waiting | null, holds: Holds) {
  const target = targetOf(computers, row.machine_id)
  const moved = target.moved || (row.machine_id === null && row.queued_cause === 'chosen_removed')
  const kind = kindOf(row)
  const waiting = barred ?? (row.work ? waitingForWork(computers.find(c => c.id === row.machine_id), row.work, held) ?? turn ?? savingFor(computers.find(c => c.id === row.machine_id), row) : waitingWithHubs(computers.filter(c => mayUse(c, row.started_by)), signIns, places, row, target.machineId, moved, triesWindows, kind, holds))
  if (!target.moved && !waiting && row.queued_cause === 'still_held') return null
  if (!target.moved && (waiting?.text ?? null) === row.queued_reason && (waiting?.cause ?? null) === row.queued_cause) return null
  return { target, waiting }
}

type Builder = Pick<SharedComputer, 'name' | 'status' | 'repos' | 'commands'>

const canBuild = (computer: Builder): boolean => !!computer.repos && typeof computer.commands === 'boolean'

function waitingForWork(computer: Builder | undefined, work: WorkSpec, held: TooOld | null): Waiting | null {
  if (!computer) return null
  if (computer.status !== 'online') return offline(computer.name)
  if (held !== null) return tooOldFor(work, held)
  return canBuild(computer) ? null : tooOldFor(null, { name: computer.name, lends: null })
}

const savingFor = (computer: { name: string } | undefined, row: Pick<RunRow, 'work' | 'claimed_by'>): { cause: null; text: string } | null => (computer && awaitsCode(row) ? { cause: null, text: savingWords(computer.name) } : null)

const offline = (name: string): Waiting => ({ cause: 'chosen_offline', text: `“${name}” is offline. Wake it up. If it’s on already, start Legan again there, and the work begins.` })

function waitingForRun(computers: readonly Computer[], signIns: SignIns, run: Pick<RunRow, 'agent' | 'work' | 'mode'>, machineId: MachineId | null, moved: boolean, triesWindows: boolean, kind: WorkKind, holds: Holds): Waiting | null {
  const page = computersPage(kind)
  const only = needsClaude(run) ? holds : null
  const waitsHere = (id: string) => waitsForChoice(id, kind, only)
  const waiting = waitingFor(computers, [], run.agent, page, machineId, moved, only, waitsHere)
  if (waiting) return waiting
  const chosen = computers.find(c => c.id === machineId)
  const ready = (may: (c: Computer) => boolean) => !waitingFor((chosen ? [chosen] : computers).filter(may), [], run.agent, page, null)
  const takes = (c: Computer) => mayTake(run, c, triesWindows, holds)
  const short = only?.(run.agent) && (chosen ? [chosen] : computers).find(c => c.status === 'online' && !c.pausedAt && c.agents.some(a => a.id === run.agent && !a.problem) && holdsRuns(run.agent, c, triesWindows))
  const gap = short && gapOn(run.agent, short)
  if (ready(takes)) return waitingFor(computers.filter(takes), signIns, run.agent, page, machineId, moved, only, waitsHere)
  if (short && gap) return { cause: 'chosen_not_ready', text: saysGap(gap, run.agent, `“${short.name}”`) }
  if (ready(c => startsWork(c, triesWindows))) return { cause: 'chosen_not_ready', text: `Legan on ${chosen ? `“${chosen.name}”` : 'your computer'} is too old. It updates itself when it is idle, and the work begins.` }
  return waitsOnWindows(chosen ? `“${chosen.name}”` : 'Your computer', chosen ? 'Choose a Mac or a Linux computer, then send this again' : 'Use a Mac or a Linux computer, and the work begins')
}

function waitingWithHubs(computers: readonly Computer[], allSignIns: SignIns, allPlaces: readonly SourcePlace[], run: Pick<RunRow, 'agent' | 'work' | 'mode' | 'started_by'>, machineId: MachineId | null, moved: boolean, triesWindows: boolean, kind: WorkKind, holds: Holds): Waiting | null {
  const { places, signIns } = ownOnly(run.started_by, computers, allPlaces, allSignIns)
  const through = standIns(places, signIns, machineId)
  const all = asSignedIn(computers, signIns, through, places.some(place => place.hub !== undefined))
  const waiting = waitingForRun(all.computers, all.signIns, run, machineId, moved, triesWindows, kind, holds)
  if (waiting) return waiting
  const able = all.computers.filter(c => (machineId === null || c.id === machineId) && !waitingForRun([c], all.signIns, run, c.id, false, triesWindows, kind, holds))
  const stopped = able.map(c => through.find(place => place.machine === c.id && place.agent === run.agent && place.state !== 'ready'))
  const [first] = stopped
  return first && stopped.every(Boolean) ? saysWaiting(waitAt(first), { kind, agent: run.agent, source: first.source, computers: [] }) : null
}

export function waitingFor(computers: readonly Computer[], signIns: SignIns, agent: Agent, page: string, machineId: MachineId | null, moved = false, only: Holds | null = null, waitsHere: (id: string) => boolean = () => false): Waiting | null {
  const name = nameOf(agent)
  const ready = (c: Computer) => c.agents.some(a => a.id === agent && !a.problem)
  const old = (c: Computer) => c.agents.find(a => a.id === agent && a.problem === 'outdated')
  if (machineId) {
    const chosen = computers.find(c => c.id === machineId)
    if (!chosen) return waitingFor(computers, signIns, agent, page, null, true, only, waitsHere)
    if (chosen.pausedAt) return { cause: 'chosen_paused', text: `“${chosen.name}” is paused. Resume it in ${page}, and the work begins.` }
    if (chosen.status !== 'online') return offline(chosen.name)
    if (old(chosen)) return { cause: 'chosen_not_ready', text: tooOld(agent, old(chosen)?.version, chosen.name) }
    if (!ready(chosen)) return { cause: 'chosen_not_ready', text: `${name} is not ready on “${chosen.name}”. Install it or fix it there, and the work begins.` }
    return waitingForSignIn(signIns, agent, chosen, page)
  }
  const any = waitingForAny(computers, signIns, agent, page, ready, old, only, waitsHere)
  return any && moved ? { cause: 'chosen_removed', text: `${MOVED} ${any.text}` } : any
}

function tooOld(agent: Agent, version: string | null | undefined, computer: string): string {
  return `${nameOf(agent)} ${version ?? ''} on “${computer}” is too old for Legan. ${updateStep(agent)}, and the work begins.`
}

function waitingForAny(computers: readonly Computer[], signIns: SignIns, agent: Agent, page: string, ready: (c: Computer) => boolean, old: (c: Computer) => ComputerAgent | undefined, only: Holds | null, waitsHere: (id: string) => boolean): Waiting | null {
  if (!computers.length) return { cause: 'no_computer', text: `No computer is connected yet. Connect one in ${page}, and the work begins.` }
  const reachable = computers.filter(c => c.status === 'online')
  const online = reachable.filter(c => !c.pausedAt)
  if (reachable.length && !online.length) return { cause: 'all_paused', text: `Your online computers are paused. Resume one in ${page}, and the work begins.` }
  if (!online.length) return { cause: 'all_offline', text: `None of your computers is online. Wake one up. If one is on already, start Legan again there, and the work begins.` }
  const outdated = online.find(old)
  if (!online.some(ready) && outdated) return { cause: 'agent_not_ready', text: tooOld(agent, old(outdated)?.version, outdated.name) }
  const others = online.flatMap(c => c.agents.flatMap(({ id, problem }) => (isAgent(id) && !problem ? [{ agent: id, computer: c.name }] : [])))
  if (others[0] && others.every(one => waitsHere(one.agent)) && !online.some(c => c.agents.some(a => a.id === agent))) return saysChoose(others[0])
  if (!online.some(ready)) {
    const name = nameOf(agent)
    const { why, step } = only ? whoMay(agent, only) : { why: 'Install it on one, or run this with another agent.', step: null }
    const next = step ? `${why} ${step} on one, and the work begins.` : why
    return { cause: 'agent_not_ready', text: `No online computer has ${name} ready. ${next}` }
  }
  const refused = online.filter(ready).map(c => waitingForSignIn(signIns, agent, c, page))
  return refused.includes(null) ? null : refused[0] ?? null
}

const templateFile = ({ result_files: files }: Pick<RunRow, 'result_files'>): RunFile | null => (files.some(file => file.path === 'report.md') && files.find(file => file.path === 'template.json')) || null
export const shownFiles = (row: Pick<RunRow, 'result_files'>): RunFile[] => {
  const template = templateFile(row)
  return row.result_files.filter(file => !file.aside && !file.textLater && file !== template)
}

function view(row: RunRow): RunView {
  return {
    id: row.id,
    sessionId: row.session_id,
    requestId: row.request_id,
    issueId: row.issue_id,
    documentId: row.document_id,
    projectId: row.project_id,
    state: row.state,
    agent: row.agent,
    model: row.agent_model ?? row.model,
    requestedModel: row.model,
    machineId: row.state === 'queued' ? null : row.claimed_by,
    requestedMachineId: row.machine_id,
    choice: row.kind && { kind: row.kind, source: row.source, label: row.source_label, reason: row.source_reason, computer: row.computer_reason, ...(row.bound?.hubBecause && isHubKey(row.source) && row.source_reason !== 'continues' && { hubBecause: row.bound.hubBecause }), ...((row.bound?.model !== undefined || keptModel(row)) && { modelChosen: true as const }), ...(row.work?.action === 'build' && row.work.byOrder?.skipped.length ? { order: row.work.byOrder } : orderIn(row.bound)), ...(row.work?.action === 'build' && row.work.noneWith !== undefined && { noneWith: row.work.noneWith }) },
    startedFrom: row.started_from,
    message: row.message,
    writtenBy: row.written_by,
    sources: row.sources ?? [],
    chosen: row.chosen ?? [],
    inputs: row.inputs.filter(f => !f.textLater).map(shownInput),
    queuedReason: row.state === 'queued' ? row.queued_reason ?? (row.inputs.some(file => file.text === 'waiting') ? 'Reading files.' : null) : null,
    queuedCause: row.state === 'queued' ? row.queued_cause : null,
    stopRequested: row.stop_requested_at !== null,
    interrupted: row.state === 'stopped' && (row.stop_requested_at === null || endedByIssue(row) || row.reason === FACTORY_ACCESS_LOST.reason),
    lostWhile: row.state === 'lost' ? row.lost_while : null,
    agentSessionId: row.agent_session_id,
    question: row.question,
    text: row.result_text,
    error: row.error,
    reason: row.reason,
    limit: row.plan_limit,
    files: shownFiles(row),
    toolFile: row.result_files.find(file => file.aside) ?? null,
    templateFile: templateFile(row),
    costUsd: row.cost_usd,
    tokens: shownTokens(row.tokens),
    durationMs: workedMs(row),
    agentDurationMs: row.duration_ms === null ? null : Number(row.duration_ms),
    lastSeq: row.last_seq,
    createdAt: row.created_at.toISOString(),
    claimedAt: row.state === 'queued' ? null : iso(row.claimed_at),
    lostAt: lostAt(row),
    endedAt: iso(endedAt(row)),
    saving: row.saving_since !== null,
    notKept: row.not_kept_at !== null,
    draft: row.draft && row.draft.path !== DECK_CHECK_NOTE ? row.draft : null,
    unchecked: row.unchecked,
    work: row.work,
    evidence: row.evidence,
    codeStart: row.code_start,
    unfinished: row.unfinished,
    moving: shownMove(row.moving),
    said: row.said,
    pullRequest: row.pull_request,
    checked: row.checked,
    compared: row.compared,
    tests: row.tests,
    factory: row.factory,
    mode: row.mode,
    web: row.web,
    tool: row.tool,
    read: row.read,
  }
}

function lostAt(row: RunRow): string | null {
  return row.state === 'lost' ? iso(row.lease_expires_at) : null
}

const endedAt = (row: RunRow): Date | null => (row.late?.end ? null : row.ended_at)

function workedMs(row: RunRow): number | null {
  const until = endedAt(row) ?? (row.state === 'lost' ? row.lease_expires_at : null)
  if (!row.claimed_at || !until) return null
  return Math.max(0, until.getTime() - row.claimed_at.getTime())
}

const RECORD_INPUT_BYTES = 64_000
const NOT_KEPT = 'not_kept' as FileId

function shownInput({ fileId, path, text, document, withheld }: RunFile): RunFile {
  return { fileId, path, ...(text && { text }), ...(document && { document }), ...(withheld && { withheld }) }
}

function recordInputs(inputs: RunFile[]): { inputs?: RunFile[] } {
  return Buffer.byteLength(JSON.stringify(inputs)) > RECORD_INPUT_BYTES ? {} : { inputs }
}

function mayHaveArrived(row: RunRow, at: Date, now: Date): boolean {
  if (!row.claimed_at || !row.offered_at || !row.lease_expires_at || row.claimed_at < at) return false
  const given = row.lease_expires_at.getTime() - LEASE_MS
  return at.getTime() - row.offered_at.getTime() < CONFIRM_MS && now.getTime() - given < CONFIRM_MS
}

const usesOwn = ({ source }: Pick<RunRow, 'source'>): boolean => isAddress(source)
const sourceGone = (row: RunRow) => ({ reason: 'source_missing' as const, error: `“${row.source_label ?? 'The AI chosen for this work'}” can’t be used on its computer now. Send this again, or ${buildsAgain(kindOf(row)) ? 'choose another account' : 'send it to another account'}.` })

const signInUsed = (row: RunRow, own: SignIns[number] | null): string | null => (isHubKey(row.source) ? null : row.work ? (hasAgent(row.work) ? row.work.account : null) : own?.id ?? null)

const unconfirmed = (row: RunRow): boolean => row.state === 'running' && !row.confirmed_at && row.last_seq === 0

function recordData(row: RunRow): Stored<AgentRun> {
  const v = view(row)
  return {
    session: v.sessionId,
    requestId: v.requestId,
    issue: v.issueId,
    document: v.documentId,
    state: shownState(v),
    agent: v.agent,
    model: v.model,
    requestedModel: v.requestedModel,
    machine: v.machineId,
    requestedMachine: v.requestedMachineId,
    ...((v.choice?.reason || v.choice?.hubBecause) && { choice: v.choice }),
    queuedReason: v.queuedReason,
    queuedCause: v.queuedCause,
    stopRequested: v.stopRequested,
    interrupted: v.interrupted,
    ...(v.moving && { moving: v.moving }),
    ...(row.takes_messages && row.state === 'running' && { takesMessages: true as const }),
    ...(row.messages_stay && { messagesStay: true as const }),
    lostWhile: v.lostWhile,
    ...(v.writtenBy && { writtenBy: v.writtenBy }),
    sources: v.sources,
    ...recordInputs(v.inputs),
    agentSessionId: v.agentSessionId,
    question: v.question,
    text: v.text,
    error: v.error,
    reason: v.reason,
    files: v.files,
    costUsd: v.costUsd,
    ...(v.tokens && { tokens: v.tokens }),
    durationMs: v.durationMs,
    agentDurationMs: v.agentDurationMs,
    events: v.lastSeq,
    createdAt: v.createdAt,
    claimedAt: v.claimedAt,
    ...(unconfirmed(row) && { unconfirmed: true as const }),
    lostAt: v.lostAt,
    endedAt: v.endedAt,
    saving: v.saving,
    notKept: v.notKept,
    unchecked: v.unchecked,
    ...(row.read && { read: row.read }),
    ...lateAnswer(row.late),
    ...(row.work && { work: { action: row.work.action, order: row.work.order, key: row.work.key, attempt: row.work.attempt, ...(row.work.action === 'checks' && { repository: row.work.repository }) } }),
  }
}

type SessionRun = { id: RunId; requestId?: string; state: RunState; startedAt: string; claimedAt?: string; lostAt?: string; endedAt?: string; agent: Agent; model?: string; sessionId?: string; error?: string; reason?: string; limit?: PlanLimit; costUsd?: number; durationMs?: number; moving?: NonNullable<ReturnType<typeof shownMove>>; interrupted?: true; agentDurationMs?: number; saving?: true; notKept?: true; noDocument?: true; unchecked?: true; continued?: true; startedFrom?: string; startedAgain?: 'mail'; startedIn?: string; startedBy?: AgentSignature; read?: RunRead; toolsOff?: string }

function sessionRun(row: RunRow, startedIn: string | null | undefined): SessionRun {
  const v = view(row)
  const toolsOff = saysToolsOff(row.tools_off, row.agent)
  return {
    id: v.id,
    ...(v.requestId && { requestId: v.requestId }),
    state: shownState(v),
    startedAt: v.createdAt,
    agent: v.agent,
    ...(v.claimedAt && { claimedAt: v.claimedAt }),
    ...(v.lostAt && { lostAt: v.lostAt }),
    ...(v.endedAt && { endedAt: v.endedAt }),
    ...(v.model && { model: v.model }),
    ...(v.agentSessionId && { sessionId: v.agentSessionId }),
    ...(v.error && { error: v.error }),
    ...(v.reason && { reason: v.reason }),
    ...(v.limit && { limit: v.limit }),
    ...(v.costUsd !== null && { costUsd: v.costUsd }),
    ...(v.durationMs !== null && { durationMs: v.durationMs }),
    ...(v.interrupted && { interrupted: true as const }),
    ...(v.agentDurationMs !== null && { agentDurationMs: v.agentDurationMs }),
    ...(v.saving && { saving: true as const }),
    ...(v.notKept && { notKept: true as const }),
    ...(row.no_document && { noDocument: true as const }),
    ...(v.unchecked && { unchecked: true as const }),
    ...(v.moving && { moving: v.moving }),
    ...(row.continued && { continued: true as const }),
    ...(v.startedFrom && (!row.repeats ? { startedFrom: v.startedFrom } : v.startedFrom.includes('@') ? { startedAgain: 'mail' as const } : { startedIn: v.startedFrom })),
    ...(startedIn && { startedIn }),
    ...(v.writtenBy?.by === 'connection' && !row.message && !row.repeats && { startedBy: v.writtenBy.agent }),
    ...(row.read && { read: row.read }),
    ...(row.chats.length > 0 && { chats: row.chats }),
    ...(toolsOff && { toolsOff }),
  }
}

const COLUMNS = `id, account_id, session_id, request_id, issue_id, document_id, project_id, sources, chosen, agent, model, message, prompt, inputs, resume_session_id, folder, shared_computer,
  machine_id, claimed_by, state, lost_while, stop_requested_at, stop_sent_at, lease_hash, lease_expires_at, last_seq, agent_session_id, agent_model,
  question, result_text, error, reason, plan_limit, result_files, cost_usd, tokens, duration_ms, queued_reason, queued_cause, rev, shown_seq, shown_at, created_at, claimed_at, ended_at, saving_since, not_kept_at, no_document, streamed, confirmed_at, offered_at, held_since, draft, unchecked, check_rules, slides_check, work, evidence, said, pull_request, checked, compared, feedback, issue_read, factory, continued, mode, web, note, sign_in, on_plan, kind, source, source_label, source_reason, computer_reason, bound, picked_account, ${STARTER}, started_from, tool, turn, ask, repeats, without, read, tests, late, agreed, agreed_from, instead_of, used_web, given_again, chats, read_runs, other_prompt, code_start, build_lease, unfinished, tools_off, moving, takes_messages, messages_stay, jsonb_path_query_first(quote, '$[*].wrote') as written_by`

const MUTABLE = [
  'machine_id', 'claimed_by', 'state', 'lost_while', 'stop_requested_at', 'stop_sent_at', 'lease_hash', 'lease_expires_at', 'last_seq', 'agent_session_id', 'agent_model', 'shared_computer',
  'question', 'result_text', 'error', 'reason', 'plan_limit', 'result_files', 'cost_usd', 'tokens', 'duration_ms', 'queued_reason', 'queued_cause', 'rev', 'shown_seq', 'shown_at', 'claimed_at', 'ended_at', 'saving_since', 'not_kept_at', 'no_document', 'streamed', 'confirmed_at', 'offered_at', 'held_since', 'unchecked', 'evidence', 'said', 'pull_request', 'checked', 'compared', 'feedback', 'issue_read', 'continued', 'sign_in', 'on_plan', 'model', 'source', 'source_label', 'source_reason', 'computer_reason', 'bound', 'picked_account', 'read', 'tests', 'late', 'agreed', 'agreed_from', 'used_web', 'given_again', 'code_start', 'build_lease', 'unfinished', 'tools_off', 'moving', 'takes_messages', 'messages_stay',
] as const

const JSON_COLUMNS: ReadonlySet<string> = new Set(['result_files', 'evidence', 'said', 'pull_request', 'checked', 'compared', 'feedback', 'issue_read', 'bound', 'picked_account', 'plan_limit', 'read', 'tokens', 'tests', 'late', 'code_start', 'unfinished', 'tools_off', 'moving'])

function toEvent(row: { seq: number; type: string; data: Record<string, unknown>; created_at: Date }): StoredEvent {
  return { seq: row.seq, type: row.type, at: row.created_at.toISOString(), data: row.data }
}

const one = async (q: Queryable, sql: string, params: unknown[]) => (await q.query<RunRow>(sql, params)).rows[0] ?? null

const takenBack = ({ inputs }: RunRow, { path }: RunFile): boolean => inputs.some(input => input.aside && input.path === path)

const CONVERTED = new Set(['report.md', 'deck.json'])

const settledOf = (row: RunRow): RunSettled => ({ runId: row.id, accountId: row.account_id, sessionId: row.session_id, state: row.state, issueId: row.issue_id, documentId: row.document_id, converts: [...row.result_files, ...(row.draft ? [row.draft] : [])].some(file => CONVERTED.has(file.path) || takenBack(row, file)) })

type NewAsk = Pick<QueueInput, 'ask' | 'message' | 'quoted' | 'answer' | 'inputs' | 'title' | 'parent'>
type Opened = { before?: readonly Mutation[]; asked?: readonly Activity[] }

const shownRun = (row: RunRow): Mutation => ({ mutationId: `runs:${row.id}:${row.rev}`, collection: RUNS_COLLECTION, id: row.id, op: 'put', data: recordData(row) })

function askedIn(row: RunRow, { ask, message, quoted, answer, inputs }: NewAsk): Activity[] {
  if (!ask || !message.trim()) return []
  const files = inputs.map(f => f.path.split('/').at(-1) ?? f.path)
  return [{ id: `${row.id}-ask`, runId: row.id, ...(row.request_id && { requestId: row.request_id }), at: row.created_at.toISOString(), type: 'prompt', body: message, ...(quoted?.length && { quoted }), ...(answer && { answer }), ...(row.written_by && { by: row.written_by }), ...(files.length > 0 && { files }) }]
}

const newSession = (row: RunRow, { title, parent }: NewAsk, live: boolean): Mutation => ({
  mutationId: `runs:${row.id}:session`,
  collection: SESSIONS_COLLECTION,
  id: row.session_id,
  op: 'put',
  baseRev: 0,
  data: {
    issue: row.issue_id,
    document: row.document_id,
    documents: row.document_id && live ? [row.document_id] : [],
    project: row.project_id,
    title: title ?? '',
    ...(parent && { parent }),
    agent: row.agent,
    createdAt: row.created_at.toISOString(),
    sources: row.sources,
    activities: [],
    runs: [],
    plan: null,
    sessionId: null,
    folder: row.folder,
  },
})

async function save(tx: Tx, row: RunRow) {
  if (row.work?.action === 'build') row.build_lease = row.lease_hash ?? row.build_lease
  const values = MUTABLE.map(column => {
    const value = row[column]
    return JSON_COLUMNS.has(column) && value !== null ? JSON.stringify(value) : value
  })
  await tx.query(`update runs_runs set ${MUTABLE.map((column, i) => `${column} = $${i + 2}`).join(', ')} where id = $1`, [row.id, ...values])
}

async function readEvents(tx: Queryable, runId: RunId, after: number, limit = EVENTS_LIMIT): Promise<StoredEvent[]> {
  const { rows } = await tx.query<{ seq: number; type: string; data: Record<string, unknown>; created_at: Date }>(
    'select seq, type, data, created_at from runs_events where run_id = $1 and seq > $2 order by seq limit $3',
    [runId, after, limit],
  )
  return rows.map(toEvent)
}

async function turnTextBefore(tx: Queryable, runId: RunId, after: number): Promise<TurnText[]> {
  const { rows } = await tx.query<TurnText>(
    `select type, data from (
       select seq, type, data from runs_events where run_id = $1 and seq > 0 and seq <= $2 order by seq limit $3
     ) earlier where type = any($4) order by seq`,
    [runId, after, EVENTS_LIMIT, TURN_TEXT_TYPES],
  )
  return rows
}

const OWN_DEFAULT = 'default'

const keptModel = ({ bound, work, model }: Partial<Pick<RunRow, 'bound' | 'work'>> & Pick<RunRow, 'model'>): boolean =>
  model !== null && (bound?.model === model || (work?.action === 'build' && !!work.modelChosen))

export function sentModel(row: Pick<RunRow, 'agent' | 'model' | 'source'> & Partial<Pick<RunRow, 'bound' | 'work'>>, agents: readonly ComputerAgent[]): string | null {
  if (listedAgent(row.agent)?.models === 'any' || row.model === null || usesOwn(row) || keptModel(row)) return row.model
  return agents.find(a => a.id === row.agent)?.models?.includes(row.model) ? row.model : null
}

const droppedModel = (row: RunRow, agents: readonly ComputerAgent[]): string | null =>
  row.model !== null && sentModel(row, agents) === null ? OWN_DEFAULT : null

const FACTORY_ACCESS_FROM = [0, 2, 266]
const CHECKS_FROM = [0, 2, 14]
const READS_FROM = [0, 2, 105]
export const FACTORY_CHARS = 160_000

const keepsDrafts = (version: string | null): boolean => isAtLeast(version, CHECKS_FROM)

type Held = { runnerVersion?: string | null; os: string | null; agents?: readonly Pick<ComputerAgent, 'id' | 'version'>[] }

const startsWork = (computer: Pick<Held, 'os'>, triesWindows: boolean): boolean => computer.os !== null && (triesWindows || !/^windows/i.test(computer.os))

function runsIt(agent: Agent, version: string | null): boolean {
  const from = listedAgent(agent)?.runsFrom
  return from !== undefined && isAtLeast(version, from.split('.').map(Number))
}

export const holdsRuns = (agent: Agent, computer: Held, triesWindows = false): boolean =>
  runsIt(agent, computer.runnerVersion ?? null) && startsWork(computer, triesWindows)
function knowsModes(agent: Agent, { runnerVersion = null }: Pick<Held, 'runnerVersion'>): boolean {
  const from = listedAgent(agent)?.modesFrom
  return from !== undefined && isAtLeast(runnerVersion, from.split('.').map(Number))
}

const gapOn = (agent: Agent, { os, runnerVersion = null, agents = [] }: Held): Gap | null => gapAt(agent, { os, runnerVersion, version: agents.find(a => a.id === agent)?.version ?? null })

const mayTake = (run: Pick<RunRow, 'agent' | 'work' | 'mode'>, computer: Held, triesWindows: boolean, holds: Holds): boolean =>
  isAgent(run.agent) && (run.work !== null || (holdsRuns(run.agent, computer, triesWindows) && (!needsModes(run) || knowsModes(run.agent, computer)) && (!needsClaude(run) || !holds(run.agent) || !gapOn(run.agent, computer))))

export function searchOf(row: Pick<RunRow, 'agent' | 'prompt' | 'read'>, tools: RunTools | null): string | null {
  const agent = listedAgent(row.agent)
  if (!agent || !tools) return null
  if (!row.read && tools.path === `/api${CHAT_TOOLS_PATH}`) {
    const example = tools.allow[0]?.replace(/^mcp__legan__/, '')
    return example ? namedToolsRule(agent, example, 20) : null
  }
  if (!row.prompt.includes(PROMPT_BREAK)) return null
  if (suggestsInFactory(tools)) return namedToolsRule(agent, 'read_record')
  if (agent.can.slideTools && buildsSlides(tools)) return searchRule(agent)
  return findsChats(tools) ? chatsRule(agent) : null
}

export function promptOf(row: Pick<RunRow, 'agent' | 'prompt' | 'check_rules' | 'slides_check' | 'read' | 'tool'>, version: string | null, tools: RunTools | null): string {
  const agent = listedAgent(row.agent)
  if (!row.read && tools?.path === `/api${CHAT_TOOLS_PATH}`) {
    const rule = searchOf(row, tools)
    return rule ? `${rule}\n${row.prompt}` : row.prompt
  }
  const end = row.prompt.indexOf(PROMPT_BREAK)
  if (end < 0) return row.prompt
  const slides = agent?.can.slideTools ? agent : null
  const given = slides !== null && buildsSlides(tools)
  const checks = slides
    ? keepsDrafts(version) ? [row.check_rules, tools && row.slides_check] : []
    : agent?.can.documents && row.check_rules ? [reportCheckRules(row.tool ? 'list' : 'reply')] : []
  const forSlides = given ? [searchRule(slides), picturesRule(slides.picturesAtOnce)] : []
  const forNamed = suggestsInFactory(tools) || !given ? searchOf(row, tools) : null
  const rules = [...checks, forNamed, row.read && readRules(row.read, row.agent), ...forSlides].filter(Boolean).map(rule => `\n${rule}`)
  const written = row.prompt.slice(0, end)
  const own = slides ? toolsNamedFor(given && slides.searchesTools ? afterSearch(written) : written, slides.toolPrefix) : written
  return own + rules.join('') + row.prompt.slice(end)
}

function withoutOrder(work: Extract<WorkSpec, { proxy: unknown }>) {
  if (work.action !== 'build') return work
  const { byOrder: _byOrder, noneWith: _noneWith, modelChosen: _modelChosen, resumed: _resumed, ...told } = work
  return told
}

type SharedRun = { shared: { starter: string }; requestedBy?: string }

function withheldNote(inputs: readonly RunFile[]): string | null {
  const names = inputs.flatMap(file => (file.withheld ? [file.path.split('/').at(-1)!] : []))
  return names.length ? `These files under pictures were not sent with this build, so don’t guess what they show: ${names.join(', ')}.` : null
}

function spec(row: RunRow, leaseToken: string, moved: readonly RunFile[], agents: readonly ComputerAgent[], version: string | null, { tools, proxy, signIn, hub, own, material, later, checkFactoryAccess, shared }: { checkFactoryAccess?: boolean; later: readonly LaterMessage[]; tools: RunTools | null; proxy: WorkProxy | null; signIn: RunSpec['signIn']; hub: Omit<NonNullable<RunSpec['hub']>, 'kind'> | null; own: string | null; material: string | null; shared?: SharedRun | null }): RunSpec {
  const search = searchOf(row, tools)
  const unsent = withheldNote(row.inputs)
  const prompt = [promptOf(row, version, tools), material, unsent].filter(Boolean).join('\n\n')
  const otherPrompt = row.other_prompt && unsent ? `${row.other_prompt}\n\n${unsent}` : row.other_prompt
  return {
    id: row.id,
    leaseToken,
    sessionId: row.session_id,
    agent: row.agent,
    model: sentModel(row, agents),
    prompt,
    ...skillsFor(row, prompt, later.flatMap(({ by, message }) => (by ? [] : message))),
    ...(row.resume_session_id && { resumeSessionId: row.resume_session_id }),
    folder: row.folder,
    inputs: [...row.inputs.filter(file => !file.withheld), ...moved].map(({ fileId, path, sha256: sha, size }) => ({ fileId, path, ...(sha && size !== undefined && { sha256: sha, size }) })),
    streams: ['textDelta', 'writeDelta'],
    ...(tools && { tools: { ...tools, ...(search && { search }) } }),
    ...(signIn && { signIn }),
    ...(!row.work && { mode: row.mode ?? 'outside', web: row.web && !row.read }),
    ...(row.factory && { closed: true as const }),
    ...(own && { source: own }),
    ...(row.read && reads(row.read) && { read: { repository: row.read.repository } }),
    ...(row.work && { work: shared || hasAgent(row.work) ? { ...(hasAgent(row.work) ? { ...withCode(withoutOrder(row.work), otherPrompt), proxy } : row.work), ...shared } : row.work }),
    ...(hub && { hub: { ...hub, kind: kindOf(row) } }),
    ...((shared || checkFactoryAccess) && { checkFactoryAccess: true as const }),
    ...askSpec(row),
    ...(row.takes_messages && { opens: true as const }),
  }
}

function apply(row: RunRow, event: IncomingEvent, files: Map<string, RunFile>, now: Date, aside: string | null = null): { ended: boolean; significant: boolean } {
  const end = (state: RunState) => {
    Object.assign(row, { state, ended_at: now, lease_expires_at: null })
    return { ended: true, significant: true }
  }
  const listed = (ids: unknown): RunFile[] => {
    const results: RunFile[] = []
    for (const id of Array.isArray(ids) ? ids : []) {
      const file = typeof id === 'string' ? files.get(id) : undefined
      if (!file) throw new HttpError(422, 'unknown_file', 'The run lists a result file it did not upload.')
      if (file.path !== DECK_CHECK_NOTE && !results.some(r => r.fileId === file.fileId)) results.push(file.path === aside ? { ...file, aside: true } : file)
    }
    return results
  }
  switch (event.type) {
    case 'started': {
      const sessionId = str(event['sessionId'], 64)
      if (sessionId && AGENT_SESSION.test(sessionId)) row.agent_session_id = sessionId
      row.agent_model = str(event['model'], 100) ?? row.agent_model
      row.read = heardRead(row.read, event['read'])
      row.tools_off = heardToolsOff(row.tools_off, event['toolsOff'])
      return { ended: false, significant: true }
    }
    case 'done': {
      if (row.reason === ISSUE_GONE.reason) Object.assign(row, { reason: null, error: null })
      Object.assign(row, { result_text: str(event['text'], 200_000) ?? '', result_files: listed(event['files']), unchecked: event['unchecked'] === true, cost_usd: num(event['costUsd']), duration_ms: num(event['durationMs']) })
      const result = row.work && workResult(row.work, event, id => files.has(id), now)
      if (result && !('tested' in result)) Object.assign(row, 'evidence' in result ? { evidence: result.evidence, said: row.work && saidBy(row.work, event) } : 'checked' in result ? { checked: result.checked } : 'compared' in result ? { compared: result.compared } : 'feedback' in result ? { feedback: result.feedback } : 'issueRead' in result ? { issue_read: result.issueRead } : { pull_request: result.pullRequest })
      return end('done')
    }
    case 'question':
      Object.assign(row, { question: str(event['text'], 10_000) ?? '', cost_usd: num(event['costUsd']) })
      return end('waiting_input')
    case 'failed': {
      const reason = str(event['reason'], 32)
      Object.assign(row, { error: str(event['error'], 10_000) || 'The run failed.', reason: reason && REASON.test(reason) ? reason : null, plan_limit: reason === PLAN_LIMIT ? soundLimit(event['limit']) : null, cost_usd: num(event['costUsd']), ...savedDraft(row.draft) })
      return end('failed')
    }
    case 'stopped':
      Object.assign(row, { cost_usd: num(event['costUsd']), ...savedDraft(row.draft) })
      return end('stopped')
    case 'code':
      return { ended: false, significant: true }
    case 'testPlan':
      row.tests = row.work && plannedBy(row.work, row.tests, event)
      return { ended: false, significant: true }
    case 'testResult':
      row.tests = ranBy(row.tests, event, id => files.has(id))
      return { ended: false, significant: true }
    default:
      return { ended: false, significant: false }
  }
}

const CHOICES = 4

function withChoices(event: IncomingEvent): IncomingEvent {
  const [text = '', ...choices] = (str(event['text'], 10_000) ?? '').split('||').map(part => part.trim())
  const listed = [...new Set(choices.filter(Boolean).map(choice => cut(choice, 200)))].slice(0, CHOICES)
  return { ...event, text, ...(listed.length > 1 && { choices: listed }) }
}

function readable(row: RunRow, event: IncomingEvent, files: Map<string, RunFile>, now: Date): IncomingEvent {
  const isUploaded = (id: string) => files.has(id)
  const unreadable = (row.work && event.type === 'done' && !workResult(row.work, event, isUploaded, now))
    || (event.type === 'testPlan' && !(row.work && plannedBy(row.work, row.tests, event)))
    || (event.type === 'testResult' && !ranBy(row.tests, event, isUploaded))
  const cost = num(event['costUsd']) !== null && { costUsd: event['costUsd'] }
  if (row.stop_requested_at && (unreadable || event.type === 'failed' || event.type === 'question')) return { seq: event.seq, type: 'stopped', ...cost }
  if (event.type === 'code' && !row.stop_requested_at && lacksUnfinished(row)) return { seq: event.seq, type: 'failed', ...(goesOnFromOwn(row.work) && row.work?.action === 'build' && !row.work.onto?.resolve ? STARTS_AGAIN : NOT_HERE) }
  if (row.factory && event.type === 'question') return withChoices(event)
  if (row.note && event.type === 'done') return { ...event, text: [str(event['text'], 199_000)?.trim(), row.note].filter(Boolean).join('\n\n') }
  return unreadable ? { seq: event.seq, type: 'failed', ...UNREADABLE, ...cost } : event
}

function heardOrDone(heard: Promise<void>, signal: AbortSignal): Promise<void> {
  if (signal.aborted) return Promise.resolve()
  const { promise: ended, resolve } = Promise.withResolvers<void>()
  signal.addEventListener('abort', () => resolve(), { once: true })
  return Promise.race([heard, ended])
}

async function asideFor(tx: Tx, row: RunRow, name: string | null, files: Map<string, RunFile>): Promise<string | null> {
  if (!name || ![...files.values()].some(file => file.path === name)) return null
  if (row.tool) return name
  const { rows } = await tx.query('select 1 from runs_runs where account_id = $1 and session_id = $2 and tool is not null and n < (select n from runs_runs where id = $3) limit 1', [row.account_id, row.session_id, row.id])
  return rows.length ? name : null
}

export const sessionKey = (account: string, session: string): string => `hashtextextended('runs:' || ${account} || ':' || ${session}, 0)`
export const lockSession = (tx: Tx, accountId: AccountId, sessionId: string): Promise<unknown> => tx.query(`select pg_advisory_xact_lock(${sessionKey('$1', '$2')})`, [accountId, sessionId])
const lockSessions = async (tx: Tx, accountId: AccountId, sessionIds: readonly string[]) => {
  const { rows } = await tx.query<{ id: string }>('select distinct id from unnest($1::text[]) id order by id', [sessionIds])
  for (const { id } of rows) await lockSession(tx, accountId, id)
}
const earlierOf = (row: Pick<RunRow, 'source' | 'agent' | 'model' | 'claimed_by' | 'machine_id'> & Marked & Partial<Pick<RunRow, 'code_at' | 'work'>>): Before => ({ source: isHubKey(row.source) && isHubKey(row.bound?.source) ? row.bound.source : row.source, agent: row.agent, model: row.model, machine: row.claimed_by ?? row.machine_id, ...(row.code_at && { code: row.code_at }), ...(row.bound?.hubBecause && { hubBecause: row.bound.hubBecause }), ...accountOf(row), ...markOf(row), ...(keptModel(row) && { modelChosen: true }) })
const latestOf = (tx: Queryable, accountId: AccountId, sessionId: string, lock = false) => one(tx, `select ${COLUMNS} from runs_runs where account_id = $1 and session_id = $2 order by n desc limit 1${lock ? ' for update' : ''}`, [accountId, sessionId])

const sessionsFree = `select s.id from unnest($2::text[]) s(id) where not exists (select 1 from runs_runs r where r.account_id = $1 and r.session_id = s.id and r.turn is null
  and (r.source_reason is null or (r.source_reason in ('picked', 'sent_by_hand') and not coalesce(r.bound ? 'free', false))))`

async function freeSessions(q: Queryable, accountId: AccountId, sessionIds: readonly string[], { order }: Pick<Known, 'order'>): Promise<ReadonlySet<string>> {
  if (!order || !sessionIds.length) return new Set()
  return new Set((await q.query<{ id: string }>(sessionsFree, [accountId, sessionIds])).rows.map(({ id }) => id))
}

const isFree = async (q: Queryable, accountId: AccountId, sessionId: string | undefined, known: Pick<Known, 'order'> | null): Promise<boolean> =>
  !!known && sessionId !== undefined && (await freeSessions(q, accountId, [sessionId], known)).has(sessionId)

const stillAsks = async (q: Queryable, row: RunRow): Promise<boolean> => row.state === 'waiting_input' && (await latestOf(q, row.account_id, row.session_id))?.id === row.id

const UNFINISHED = `(state in ('queued', 'running', 'waiting_input') or ${isMovingIn('moving')} or (state = 'lost' and lease_hash is not null and stop_requested_at is null))`

export type Going = { asked: RunId; runs: RunId[] }

async function goingOf(q: Queryable, accountId: AccountId, runIds: readonly RunId[], lock = false, alsoHeld: readonly RunId[] = []): Promise<Array<Going & { row: RunRow }>> {
  const { rows: links } = await q.query<RunLink>(
    `select id, session_id, coalesce(repeats, id) as root, state, tool::text as tool, work->>'action' = 'build' as build from runs_runs
     where account_id = $1 and turn is null and session_id in (select session_id from runs_runs where account_id = $1 and id = any($2)) order by n`,
    [accountId, runIds],
  )
  const sameWork = linkRuns(links)
  const works = runIds.map(asked => ({ asked, runs: sameWork(asked) }))
  const { rows } = await q.query<RunRow>(`select ${COLUMNS} from runs_runs where account_id = $1 and id = any($2) order by n${lock ? ' for update' : ''}`, [accountId, [...works.flatMap(({ runs }) => runs.at(-1) ?? []), ...alsoHeld]])
  const byId = new Map(rows.map(row => [row.id, row]))
  const going: Array<Going & { row: RunRow }> = []
  for (const work of works) {
    const last = work.runs.at(-1)
    const found = last && byId.get(last)
    const row = found?.work?.action === 'build' ? await currentBuild(q, COLUMNS, found, lock, work.runs) : found
    if (row && (LIVE.includes(row.state) || row.state === 'lost' || isMoving(row) || (await stillAsks(q, row)))) going.push({ ...work, row })
  }
  return going
}

async function newerThan(q: Queryable, row: RunRow): Promise<Newer> {
  const { rows } = await q.query<Pick<RunRow, 'state' | 'claimed_by' | 'stop_requested_at'>>(
    'select state, claimed_by, stop_requested_at from runs_runs where account_id = $1 and session_id = $2 and n > (select n from runs_runs where id = $3) order by n desc',
    [row.account_id, row.session_id, row.id],
  )
  return { queued: rows[0]?.state === 'queued', stopped: !!rows[0]?.stop_requested_at, here: rows.some(newer => newer.claimed_by === row.claimed_by) }
}

async function artifactsOf(q: Queryable, row: RunRow): Promise<Map<string, RunFile>> {
  const { rows } = await q.query<{ file_id: FileId; path: string }>('select file_id, path from runs_artifacts where run_id = $1', [row.id])
  return new Map(rows.map(file => [file.file_id, { fileId: file.file_id, path: file.path }]))
}

const CODE_AT = `(select built.claimed_by from runs_runs built where built.account_id = runs_runs.account_id and built.session_id = runs_runs.session_id and built.work->>'action' = 'build' and built.evidence->>'head' is not null order by built.n desc limit 1) as code_at`

const latestBuildOf = (q: Queryable, accountId: AccountId, sessionId: string) => one(q, `select ${COLUMNS}, ${CODE_AT} from runs_runs where account_id = $1 and session_id = $2 and work->>'action' = 'build' order by n desc limit 1`, [accountId, sessionId])

async function newestOn(q: Queryable, accountId: AccountId, issueId: string, person?: AccountId): Promise<RunView | null> {
  const row = await one(q, `select ${COLUMNS} from runs_runs where account_id = $1 and issue_id = $2 and turn is null and kind is distinct from 'checks' and ($3::text is null or coalesce(started_by, account_id) = $3) order by n desc limit 1`, [accountId, issueId, person ?? null])
  return row && view(row)
}

async function buildStarters(q: Queryable, accountId: AccountId, attempts: readonly string[] | null): Promise<ReadonlyMap<string, AccountId>> {
  if (attempts?.length === 0) return new Map()
  const { rows } = await q.query<{ attempt: string; build_starter: AccountId | null }>(
    `with requested as (
       select unnest(coalesce($2::text[], array(
         select (work->>'order') || ':' || (work->>'attempt') from runs_runs
         where account_id = $1 and started_by is null and work is not null and state in ('queued', 'running', 'stopping')
       ))) as id
     )
     select distinct on (work->>'order', work->>'attempt') (work->>'order') || ':' || (work->>'attempt') as attempt, started_by as build_starter
     from runs_runs where account_id = $1 and work is not null and work->>'action' = 'build'
       and work->>'order' = any(array(select regexp_replace(id, ':[^:]+$', '') from requested))
       and (work->>'order') || ':' || (work->>'attempt') = any(array(select id from requested))
     order by work->>'order', work->>'attempt', n`, [accountId, attempts],
  )
  return new Map(rows.flatMap(row => row.build_starter ? [[row.attempt, row.build_starter] as const] : []))
}

async function buildOf(q: Queryable, accountId: AccountId, { order, attempt }: WorkAttemptRef, now: Date): Promise<RunView | null> {
  const row = await one(q, `select ${COLUMNS} from runs_runs where account_id = $1 and work is not null and work->>'order' = $2 and (work->>'attempt')::int = $3 and work->>'action' = 'build' order by n desc limit 1`, [accountId, order, attempt])
  if (!row) return null
  const shown = view(row)
  if (startsAgain(row)) return { ...shown, state: 'queued', error: null, reason: null, endedAt: null }
  if (!resumedIn(row.work) || LIVE.includes(row.state) || row.state === 'done' || isMoving(row) || (row.unfinished && 'commit' in row.unfinished)) return shown
  return { ...shown, unfinished: newestSaved(await attemptRuns(q, row), now) ?? shown.unfinished }
}

async function attemptRuns(q: Queryable, { account_id: accountId, work, id }: Pick<RunRow, 'account_id' | 'work' | 'id'>): Promise<RunRow[]> {
  if (work?.action !== 'build') return []
  const { rows } = await q.query<RunRow>(
    `select ${COLUMNS} from runs_runs where account_id = $1 and work is not null and work->>'order' = $2 and (work->>'attempt')::int = $3 and work->>'action' = 'build' and n <= (select n from runs_runs where id = $4) order by n`,
    [accountId, work.order, work.attempt, id],
  )
  return rows
}

async function keptCode(q: Queryable, accountId: AccountId, { order, attempt }: WorkAttemptRef, commit: string): Promise<RunView['unfinished']> {
  const { rows } = await q.query<Pick<RunRow, 'unfinished'>>(
    `select unfinished from runs_runs where account_id = $1 and work is not null and work->>'order' = $2 and (work->>'attempt')::int = $3 and work->>'action' = 'build' and unfinished->>'commit' = $4 order by n desc limit 1`,
    [accountId, order, attempt, commit],
  )
  return rows[0]?.unfinished ?? null
}

async function textAbove(q: Queryable, accountId: AccountId, runId: RunId): Promise<string | null> {
  const { rows } = await q.query<{ question: string; said: string }>(
    `select r.question, e.data->>'text' as said from runs_runs r join runs_events e on e.run_id = r.id and e.type = 'text' and strpos(e.data->>'text', $3) > 0
     where r.account_id = $1 and r.id = $2 and r.question is not null order by e.seq desc limit 1`,
    [accountId, runId, QUESTION_PREFIX],
  )
  return (rows[0] && aboveQuestion(rows[0].said, rows[0].question)) || null
}

type OpenBuild = { id: string; session: string }
export type BuildSession = { sessionId: string; person: AccountId; last: number; openBuilds: OpenBuild[] }
export async function buildSessions(tx: Tx, accountId: AccountId, person: AccountId, orders: string[]): Promise<Map<string, BuildSession>> {
  const sessions = new Map<string, BuildSession>(orders.map(id => [id, { sessionId: `wo-${id}`, person, last: 0, openBuilds: [] }]))
  const { rows } = await tx.query<{ id: string; session_id: string; own: boolean; attempt: number; openBuilds: OpenBuild[] | null }>(
    `select distinct on (work->>'order') work->>'order' as id, session_id, coalesce(started_by, account_id) = $3 as own, (work->>'attempt')::int as attempt,
       json_agg(json_build_object('id', id, 'session', session_id)) filter (where state = any($4) or (state = 'lost' and lease_hash is not null)
         or (state = 'waiting_input' and not exists (select 1 from runs_runs later where later.account_id = r.account_id and later.session_id = r.session_id and later.n > r.n))
       ) over (partition by work->>'order') as "openBuilds"
     from runs_runs r where account_id = $1 and work->>'order' = any($2) and work->>'action' = 'build' order by work->>'order', own desc, n desc`, [accountId, orders, person, LIVE])
  for (const row of rows) sessions.set(row.id, { sessionId: row.own ? row.session_id : newId('ses'), person, last: row.own ? row.attempt : 0, openBuilds: row.openBuilds ?? [] })
  return sessions
}

async function answersOf(q: Queryable, accountId: AccountId, order: string, person: AccountId): Promise<WorkAnswer[]> {
  const { rows } = await q.query<{ attempt: number; question: string | null; message: string; wrote: Writer | null }>(
    `select (work->>'attempt')::int as attempt, question, message, jsonb_path_query_first(quote, '$[*].wrote') as wrote from runs_runs where account_id = $1 and work is not null and work->>'order' = $2 and work->>'action' = 'build' and coalesce(started_by, account_id) = $3 order by n`,
    [accountId, order, person],
  )
  return rows.flatMap(({ attempt, question }, i) => {
    const next = rows[i + 1]
    return question && next?.attempt === attempt ? [{ attempt, question, answer: next.message, ...(next.wrote?.by === 'connection' && { agent: next.wrote.agent }) }] : []
  })
}

export type WebBehind = (tx: Tx, accountId: AccountId, documents: ReadonlyMap<string, number>, issues: readonly string[]) => Promise<boolean>
export type PromptRulesRun = { readDocument?: (doc: { id: string; rev: number }) => void; retained?: { inputs: readonly RunFile[]; removed: readonly string[] }; runId: RunId; sessionId: string; requestId: string | null; issueId: string | null; documentId: string | null; projectId: string | null; sources: readonly string[]; given: readonly string[]; chosen: readonly string[]; factory: FactoryPlace | null; tool: RunTool | null; hasSources: boolean; message: string; startedBy: AccountId }
export type Written = (tx: Tx, accountId: AccountId, runIds: readonly RunId[]) => Promise<string[]>
export type Handed = (accountId: AccountId, runIds: readonly RunId[], tx: Queryable) => Promise<{ run: string; id: string }[]>
export type NamedFiles = {
  ask(accountId: AccountId, run: RunId): Promise<{ path: string; isNew: boolean }[]>
  hear(tx: Tx, accountId: AccountId, run: RunId, read: FilesRead): Promise<void>
}

export type HasMoreResults = (tx: Tx, accountId: AccountId, runId: RunId) => Promise<boolean>

export type SlidesReady = (accountId: AccountId, runId: RunId) => Promise<void>

export type PromptRules = (accountId: AccountId, run: PromptRulesRun) => Promise<{ instructions: string; narrow?: (tx: Tx) => Promise<void>; context?: string | null; opened?: readonly string[]; inputs?: RunFile[]; check?: string | null; slidesCheck?: string | null; note?: string | null } | null>
type RunTools = NonNullable<RunSpec['tools']>
export type ToolsRun = { readDocument(id: string, rev: number): Promise<void>; runId: RunId; accountId: AccountId; sessionId: string; issueId: string | null; documentId: string | null; projectId: string | null; factory: FactoryPlace | null; mode: RunMode; tool: RunTool | null; message: string; agent: Agent; agentVersion: string | null; runnerVersion: string | null; os: string | null; startedBy: AccountId; startedFrom: string | null; web: boolean; tell(text: string): void; expects(what: Lacks, isClosed?: boolean): void }
type Requested = { accountId: AccountId; runId: RunId; requestId: string }
export type Material = (tx: Tx, run: Requested) => Promise<{ text: string; given: string[]; watched?: readonly string[] } | 'gone' | 'alone' | null>
export type StartedIn = (tx: Tx, run: Requested) => Promise<string | null>
export type Agreement = { id: RunId; agreed: boolean }
export type DeletedMessages = (tx: Tx, accountId: AccountId, runs: readonly RunId[]) => Promise<ReadonlySet<RunId>>
export type Standing = (tx: Tx, accountId: AccountId, runs: readonly Agreement[]) => Promise<boolean>
export type ToolsProvider = (tx: Tx, run: ToolsRun) => Promise<RunTools | null>
export type ToolsMissing = (tx: Tx, run: ToolsRun, gap: ToolsGap) => Promise<void>

export type BuildGate = (tx: Tx, accountId: AccountId) => Promise<{ reason: WorkFailure; error: string } | null>

export const neverOpen: BuildGate = async () => ({ reason: 'build_not_open', error: 'Nothing here can start a build.' })

export type WorkGrants = {
  issue(tx: Tx, grant: { run: RunId; owner: AccountId; startedBy: AccountId; caller: MachineId; account: string; source: string | null }): Promise<{ proxy: WorkProxy } | { reason: string; error: string }>
  code?(tx: Tx, ask: CodeAsk): Promise<{ grant: string } | { reason: string; error: string }>
  keeps?(tx: Tx, who: { owner: AccountId; person: AccountId; machine: MachineId }): Promise<{ reason: string; error: string } | null>
  end(tx: Tx, run: RunId): Promise<void>
}

export type WorkInput = {
  openBuilds?: OpenBuild[] | undefined
  sessionId: string
  requestId: string | null
  projectId: string | null
  title: string | null
  message: string
  prompt: string
  otherPrompt?: string | null | undefined
  inputs?: RunFile[] | undefined
  agent: Agent | null
  model: string | null
  machineId: MachineId
  work: WorkSpec
  pick: SourcePick | null
  startedBy: AccountId
  writtenBy?: WrittenBy
}

type Resumed = Pick<WorkInput, 'work' | 'prompt' | 'otherPrompt'>

export type WorkAttemptRef = Pick<BuildSpec, 'order' | 'attempt'>

export type Still = (tx: Tx, about?: Readonly<Record<string, readonly string[]>>) => Promise<void>
export type Also = (tx: Tx, run: RunView) => Promise<void>
export type Done = (tx: Tx, touched: readonly { kind: 'run'; id: RunId; before: number | null; after: number }[]) => Promise<void>
export type Judged = { still?: Still | undefined; done?: Done | undefined }

export type QueueInput = {
  fromLine?: string
  still?: Still
  done?: Done
  hasChecked?: boolean
  also?: Also
  begun?: string | null
  parent?: string
  carries?: readonly RunId[]
  writtenBy?: WrittenBy
  knows?: Knows
  sessionId: string
  requestId: string | null
  insteadOf?: readonly string[]
  issueId: string | null
  documentId: string | null
  projectId: string | null
  title: string | null
  message: string
  quoted: Array<[from: number, to: number]> | null
  quote?: readonly QuoteSource[] | null
  answer?: [from: number, to: number] | null
  ask: boolean
  kind: WorkKind
  pick: SourcePick | null
  mark?: Mark
  spread?: boolean
  byHand?: boolean
  agent: Agent | null
  model: string | null
  whenHeld: Program | null
  machineId: MachineId | null
  sources: string[]
  replyToRun?: string
  tooLong?: StartInput['tooLong']
  chosen?: Chosen
  addedByHand?: readonly string[]
  stillChosen?: readonly string[]
  inputs: RunFile[]
  retry: boolean
  previous: RunId | null
  hadProject?: string | null
  repeats?: RunId
  restart?: RunId
  unlessMoved?: boolean
  factory: FactoryPlace | null
  chat: boolean
  tool: RunTool | null
  startedBy: AccountId
  startedFrom: string | null
}

const NOT_SHARED = { reason: 'issue_private', text: 'Share it with Legan first.' }
const DELETED = { reason: 'issue_private', text: 'Its issue was deleted, so Legan can’t work on it.' }
type WorkAbout = { issue: string; project?: never } | { project: string; issue?: never }

const ISSUE_GONE = { reason: 'issue_gone', error: 'Its issue was deleted before the work started.' }
const PROJECT_GONE = { reason: 'project_gone', error: 'Its project was deleted before the work started.' }
const ISSUE_GONE_SINCE = { ...ISSUE_GONE, error: 'Its issue was deleted, so this work ended.' }
const endedByIssue = (row: Pick<RunRow, 'state' | 'reason'>): boolean => row.state === 'stopped' && row.reason === ISSUE_GONE.reason

const MISSING_MENTION = 'Legan couldn’t open something you mentioned, so this work went ahead without it.'

function missingMention(input: Pick<QueueInput, 'repeats' | 'chosen' | 'issueId' | 'sources'>, record: string | null, read: readonly WorkspaceRecord[], projectId: string | null, opened: readonly string[] = []): boolean {
  if (!input.repeats && !input.chosen) return false
  const issue = read.find(r => r.collection === 'issues' && r.id === input.issueId)?.data
  const resources = read.find(r => r.collection === 'projects' && r.id === projectId)?.data?.['resources']
  const received = new Set([...opened, ...read.filter(r => r.collection !== 'projects' && !r.deleted && r.data).map(r => r.id)])
  return [...(record ? [record] : []), ...(isList(input.chosen) ? input.chosen : input.sources)].some(id => !received.has(id) && id !== issue?.['document'] && !(Array.isArray(resources) && resources.includes(id)))
}

function chosenNow({ sources, chosen = [], addedByHand = [], issueId }: Pick<QueueInput, 'sources' | 'chosen' | 'addedByHand' | 'issueId'>, read: readonly WorkspaceRecord[]): string[] {
  if (chosen !== 'by the person in the app') return sources.filter(id => chosen.includes(id))
  const data = (collection: string, id: unknown) => read.find(record => record.collection === collection && record.id === id)?.data
  const issue = issueId === null ? null : data('issues', issueId)
  const projectId = issue?.['project'] || null
  const project = projectId === null ? null : data('projects', projectId)
  const resources = project?.['resources']
  return sources.filter(id => {
    const document = data('documents', id)
    if (!document) return false
    if (addedByHand.includes(id)) return true
    if (issue === undefined || project === undefined) return false
    const cameWithIssue = issueId !== null && document['issue'] === issueId
    const cameWithProject = projectId !== null && (document['project'] === projectId || (Array.isArray(resources) && resources.includes(id)))
    return !cameWithIssue && !cameWithProject
  })
}

const canContinue = (run: Pick<RunRow, 'id' | 'state' | 'stop_requested_at'>, replyToRun?: string): boolean => ENDED_UNDONE.has(run.state) && (run.stop_requested_at === null || run.id === replyToRun)

const isList = (chosen: Chosen | undefined): chosen is readonly string[] => chosen !== undefined && chosen !== 'by the person in the app'

type EndedRun = Pick<RunRow, 'id' | 'state' | 'stop_requested_at' | 'chosen' | 'started_by' | 'issue_id'> & { written?: boolean }

function leftByFailed(input: Pick<QueueInput, 'replyToRun' | 'previous' | 'chosen' | 'startedBy' | 'issueId' | 'quoted' | 'sources' | 'kind'>, before: EndedRun | undefined): string[] {
  if (!before || before.written || input.previous || isList(input.chosen) || !canContinue(before, input.replyToRun)) return []
  if (before.started_by !== input.startedBy || before.issue_id !== input.issueId || input.quoted?.length) return []
  return (before.chosen ?? []).filter(id => input.kind === 'message' || !input.sources.includes(id))
}

function unfinishedOf<R extends EndedRun & Pick<RunRow, 'sources'>>(input: Pick<QueueInput, 'replyToRun' | 'previous' | 'startedBy' | 'issueId' | 'sources' | 'tooLong'>, earlier: readonly R[]): R | undefined {
  if (input.tooLong?.length || input.sources.some(id => !earlier.some(run => run.sources.includes(id)))) return undefined
  const known = input.previous ?? input.replyToRun
  if (known) return earlier.find(run => run.id === known)
  const last = earlier.at(-1)
  return last && last.started_by === input.startedBy && last.issue_id === input.issueId && (last.state === 'waiting_input' || canContinue(last)) ? last : undefined
}

const ANY_SOURCE = ['documents', 'issues'] as const
export type OpenSources = WorkspaceHandle['openRunSources']

type WaitingRow = RunRow & { given: string[] | null; kinds: NotedKinds | null; quote: QuoteSource[] | null }
type Rewrite = { row: WaitingRow; removed: string[]; gone?: readonly string[]; without: RunId[]; outside: boolean; web: boolean }
type StartProjects = { there: Set<string>; gone: Set<string> }
type About = { rewrite?: Rewrite; left?: ReadonlySet<string>; messageCarries?: readonly RunId[]; wasBrought?: boolean } & Pick<QueueInput, 'chosen' | 'sessionId' | 'issueId' | 'documentId' | 'projectId' | 'sources' | 'inputs' | 'previous' | 'repeats' | 'quote' | 'factory' | 'chat' | 'startedBy' | 'carries' | 'writtenBy'> & Partial<Pick<QueueInput, 'message'>>

export type ResolveAsk = Pick<Asked, 'kind' | 'pick' | 'repository' | 'machine'> & { starts?: true; sessionId?: string | null; quote?: readonly QuoteSource[] | undefined; carries?: readonly RunId[] } & Partial<Pick<About, 'issueId' | 'documentId' | 'projectId' | 'sources' | 'inputs' | 'chosen'>>
export type BuildAsk = { projectId?: string; starts?: true; openBuilds?: OpenBuild[]; sessionId: string; repository: string; pick: SourcePick | null }
type BuildEntries = ReturnType<MachinesHandle['buildEntries']>
type Looks = {
  pick(asked: SourcePick, person: AccountId): Promise<SourcePick>
  computers(): Promise<Computer[]>
  signIns(): Promise<SignIns>
  known(): Promise<Known>
  mayClaim(machineId: MachineId): ReturnType<MachinesHandle['mayClaim']>
  shown(machineId: MachineId): Promise<WorkspaceRecord<'computers'> | null>
  refusal(gated: boolean): Promise<{ reason: string; error: string } | null>
  target(ask: TargetAsk): Promise<TargetAnswer>
}
export type HeldBuilds = {
  owns(machine: string): Promise<boolean>
  resolve(ask: BuildAsk): Promise<SourceAnswer>
  target(ask: TargetAsk): Promise<TargetAnswer>
  queue(input: WorkInput): Promise<RunView>
}
export type Resolve = {
  (accountId: AccountId, ask: ResolveAsk, options: { tx?: undefined; person: AccountId }): Promise<SourceAnswer>
  (accountId: AccountId, ask: ResolveAsk & { kind: 'build' | 'test' }, options: { tx: Tx; person: AccountId; background?: boolean }): Promise<SourceAnswer>
}

type Machine = { machineId: MachineId; accountId: AccountId; shared?: boolean }

export type Store = {
  asks: Asks
  noticeSources: Parameters<WorkspaceHandle['onNoticeSources']>[0]
  departure: ReturnType<typeof departure>
  holdStarter(tx: Tx, workspace: AccountId, person: AccountId): Promise<void>
  queue(accountId: AccountId, input: QueueInput): Promise<RunView>
  factorySession(tx: Tx, reader: Reader, session: string | null | undefined, project?: string | null, factory?: boolean): Promise<void>
  queueWork(tx: Tx, accountId: AccountId, input: WorkInput, options?: Pick<Judged, 'done'> & { background?: boolean; also?: Also | undefined }): Promise<RunView>
  resolve: Resolve
  choices(accountId: AccountId, person: AccountId, outside: boolean): Promise<Choices>
  answerWork(accountId: AccountId, person: AccountId, runId: RunId, answer: { text: string; requestId: string | null; writtenBy?: WrittenBy }, judged?: Judged): Promise<RunView>
  buildStarters: typeof buildStarters
  buildOf(q: Queryable, accountId: AccountId, attempt: WorkAttemptRef): Promise<RunView | null>
  keptCode(q: Queryable, accountId: AccountId, attempt: WorkAttemptRef, commit: string): Promise<RunView['unfinished']>
  stillSaves(q: Queryable, accountId: AccountId, attempt: WorkAttemptRef): Promise<boolean>
  answerAgain(asked: AnswerAgain): Promise<void>
  accessFor(reader: Reader, runId: RunId, issueOnly?: boolean, tx?: Tx): Promise<'starter' | 'source' | 'state' | null>
  ownRuns(accountId: AccountId, person: AccountId, ids: string[], tx?: Tx): Promise<Set<string>>
  answersOf(q: Queryable, accountId: AccountId, order: string, person: AccountId): Promise<WorkAnswer[]>
  textAbove(q: Queryable, accountId: AccountId, runId: RunId): Promise<string | null>
  forAction(accountId: AccountId, runId: RunId, person: AccountId): Promise<{ run: RunView; starter: AccountId }>
  repeated(accountId: AccountId, startedBy: AccountId, requestId: string): Promise<RunView | null>
  find(accountId: AccountId, runId: RunId, tx?: Tx): Promise<RunView | null>
  allowWeb(reader: Reader, sessionId: string, answer: { requestId: string; allowed: boolean }): Promise<void>
  usedWeb(accountId: AccountId, runIds: readonly RunId[]): Promise<ReadonlyMap<RunId, boolean | null>>
  wroteOutside(accountId: AccountId, runId: RunId, options?: { afresh?: boolean; held?: HeldText }): Promise<boolean>
  cleanSessions(accountId: AccountId, sessionIds: readonly string[], options?: { tx?: Tx }): Promise<ReadonlySet<string>>
  sawChats(tx: Tx, accountId: AccountId, runId: RunId, saw: { shown: boolean; given: readonly string[]; texts: readonly RunId[]; chats: readonly string[] }): Promise<boolean>
  givenTo(accountId: AccountId, runIds: RunId | readonly string[], options?: { tx?: Tx; currentOnly?: boolean }): Promise<string[]>
  newestOn(accountId: AccountId, issueId: string, person?: AccountId): Promise<RunView | null>
  issueOf(accountId: AccountId, run: { issueId: string | null; createdAt: string | Date }, options?: { tx?: Tx }): Promise<string | null>
  ownFiles(accountId: AccountId, runId: RunId): Promise<RunFile[]>
  quoteOf(accountId: AccountId, runId: RunId): Promise<QuoteSource[] | null>
  outsideFiles(accountId: AccountId, files: readonly RunFile[]): Promise<ReadonlySet<FileId>>
  closedRuns(accountId: AccountId, runIds: readonly string[], options?: { tx?: Tx }): Promise<ReadonlySet<string>>
  outsideNow: OutsideNow
  fromChat: FromChat & { mayRead: MayRead }
  startGivesLess: StartGivesLess
  closedFor: ClosedFor
  openRuns(tx: Tx, reader: Reader, ids: readonly RunId[]): Promise<ReadonlySet<string>>
  openForConnection(tx: Tx, reader: Reader, runIds: readonly RunId[], within?: OpenSources): Promise<ReadonlySet<string>>
  openChats: OpenChats
  closedFactoryChats(tx: Tx, reader: Reader, sessions: readonly string[] | null): Promise<ReadonlySet<string>>
  holdRunning(tx: Tx, accountId: AccountId, runId: RunId): Promise<boolean>
  holdBuilds(tx: Tx, accountId: AccountId, person: AccountId, sessionIds: readonly (string | BuildSession)[], builds: () => Promise<readonly BuildAsk[]>, options?: { background?: boolean }): Promise<HeldBuilds>
  unfinished(accountId: AccountId): Promise<RunId[]>
  move(accountId: AccountId, person: AccountId, runId: RunId, pick: SourcePick, ifWaiting?: boolean): Promise<RunView>
  moveWork(accountId: AccountId, person: AccountId, runId: RunId, pick: SourcePick): Promise<RunView>
  cancelMove(accountId: AccountId, person: AccountId, runId: RunId, moveId?: string): Promise<RunView>
  startMoved(asked: MoveAsked, start: StartMoved): Promise<void>
  buildMoves: BuildMoves<RunView>
  stop(accountId: AccountId, runId: RunId, person: AccountId | null, judged?: Judged): Promise<RunView | null>
  stopTogether(tx: Tx, accountId: AccountId, runIds: readonly RunId[], stops: (work: Going & { alreadyStopping: boolean }) => Stops | Promise<Stops>, alsoHeld?: readonly RunId[]): Promise<Array<{ asked: RunId; state: RunState; stopped: boolean }>>
  going(accountId: AccountId, runIds: readonly RunId[]): Promise<RunId[]>
  waitingForHub(accountId: AccountId, hub: string): Promise<number>
  turnChoice(accountId: AccountId, tx?: Tx): Promise<TurnChoice>
  turnWaits(accountId: AccountId): Promise<TurnWait | null>
  queueTurn(accountId: AccountId, turn: string): Promise<TurnWait | null>
  stopTurn(accountId: AccountId, turn: string): Promise<void>
  workingTurns(accountId?: AccountId): Promise<Array<{ accountId: AccountId; turn: string }>>
  turnRun(accountId: AccountId, turn: string): Promise<RunId | null>
  onPoll(poll: PollRequest): Promise<RunnerCommand[]>
  report(machine: Machine, runId: RunId, leaseToken: string, events: IncomingEvent[]): Promise<{ stop?: true }>
  inputFile(machine: Machine, runId: RunId, fileId: FileId): Promise<{ meta: FileMeta; stream: Readable }>
  factoryAccessEnded(tx: Tx, workspace: AccountId, run: RunId): Promise<typeof FACTORY_ACCESS_LOST | null>
  mayPassCode(tx: Tx, workspace: AccountId, run: RunId, credentialOn?: MachineId): Promise<typeof FACTORY_ACCESS_LOST | typeof computerCredential.PERSONAL_PLAN | null>
  checkFactoryAccess(machine: Machine, runId: RunId, leaseToken: string): Promise<{ allowed: true }>
  codeFor(machine: Machine, runId: RunId, leaseToken: string): Promise<{ grant: string }>
  keepsCode(machine: Machine, runId: RunId, leaseToken: string, told: Told): Promise<{ keep: true }>
  namesFor(machine: Machine, runId: RunId, leaseToken: string): Promise<{ path: string; isNew: boolean }[]>
  artifact(machine: Machine, runId: RunId, leaseToken: string, path: string, body: Readable, hint: string | null, draft: boolean): Promise<{ fileId: FileId; sha256: string }>
  eventPage(accountId: AccountId, runId: RunId, after: number, wait?: AbortSignal, reader?: Reader): Promise<EventPage | null>
  sweepLeases(): Promise<number>
  sweepGithubReads(): Promise<void>
  removeOrderWork(tx: Tx, accountId: AccountId, orders: readonly string[], removed?: 'project' | 'order'): Promise<void>
  sweepMoves(): Promise<number>
  sweepCounters(): Promise<number>
  sweepReasons(): Promise<number>
  stopGithubReads(tx: Tx, workspace: AccountId): Promise<void>
  sweepSwitchedOff(): Promise<number>
  sweepSaving(): Promise<number>
  sweepStreamed(): Promise<number>
  repairSessions(): Promise<number>
  kept(accountId: AccountId, runId: RunId, result?: { noDocument: boolean }): Promise<void>
  explain: RunExplain
  askPerson(tx: Tx, accountId: AccountId, runId: RunId): Promise<void>
  reportEnd(tx: Tx, accountId: AccountId, runId: RunId, says?: string, asks?: boolean): Promise<void>
  computerChanged(tx: Tx, machine: MachineRef, change: MachineChange): Promise<void>
  computersJoin(tx: Tx, joining: Joining): Promise<{ busy: boolean }>
  hubFollowers: Parameters<MachinesHandle['hubFollowers']>[0]
  computerReplaced(tx: Tx, before: MachineRef, after: MachineRef): Promise<void>
  hubMoved(move: HubMoved): Promise<void>
  sourceMoved(move: SourceMoved): Promise<void>
  accountEnded(ended: AccountEnded): Promise<void>
  issuesDeleted(tx: Tx, accountId: AccountId, deleted: readonly { id: string; isPrivate: boolean }[]): Promise<void>
  issuesGone(gone: IssuesGone): Promise<void>
  filesLooked(looked: FilesLooked): Promise<void>
}

const READ_AS_TEXT: ReadonlySet<FileKind> = new Set(['docx', 'pptx', 'xlsx', 'pdf'])

function textLine(line: TextLine): string {
  const where = line.page ? `page ${line.page}` : line.slide ? `slide ${line.slide}` : line.sheet ? `${line.sheet}, row ${line.row ?? ''}`.trim() : null
  return where ? `[${where}] ${line.text}` : line.text
}

export function agentsOwn(text: string, added: string | null | undefined): string | null {
  if (added === null) return text
  return added && text.endsWith(added) ? text.slice(0, -added.length).trimEnd() : null
}

const wordsIn = (text: string): string => text.replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ').trim()

function isPassageOf(quote: string, own: string | null): boolean {
  if (own === null) return false
  const [label = '', ...lines] = quote.split('\n').map(line => line.replace(/^> ?/, ''))
  return [label, lines.join('\n')].every(part => wordsIn(own).includes(wordsIn(part)))
}

type Attempt = Pick<RunRow, 'id' | 'repeats' | 'state' | 'stop_requested_at' | 'reason'> & { began: boolean; never: boolean }

function beforeStart(runs: readonly Attempt[]) {
  const latest = new Map<string, Attempt>()
  for (const run of runs) {
    const id = run.repeats ?? run.id
    if (!latest.get(id)?.began) latest.set(id, run)
  }
  return (id: string | undefined): PromptMessage['unstarted'] => {
    const run = id && latest.get(id)
    if (!run || run.began || !ENDED_UNDONE.has(run.state)) return
    if (run.state === 'lost') return run.stop_requested_at ? 'lost' : run.never ? 'other' : undefined
    return run.stop_requested_at && !endedByIssue(run) ? 'stopped' : 'other'
  }
}

async function saidBefore(tx: Tx, accountId: AccountId, input: Pick<QueueInput, 'sessionId' | 'ask' | 'message' | 'quoted' | 'answer'>, { without, groundless, clean, notes, run, include, attempts }: { attempts: readonly Attempt[]; include: (activity: Activity) => boolean; without: readonly string[]; groundless: ReadonlySet<string>; clean: ReadonlySet<string> | null; notes: ReadonlyMap<string, string | null>; run?: RunRow | undefined }): Promise<{ earlier: PromptMessage[]; groundless: number } & Pick<Activity, 'quoted' | 'answer'>> {
  const { rows } = await tx.query<{ activities: Activity[] }>('select activities from runs_sessions where account_id = $1 and session_id = $2', [accountId, input.sessionId])
  const activities = rows[0]?.activities ?? []
  const status = beforeStart(attempts)
  const questions = new Set(activities.flatMap(a => (a.type === 'elicitation' && a.runId ? [a.runId] : [])))
  const asked = input.ask ? -1 : activities.findLastIndex(a => a.type === 'prompt' && !a.inside && (run ? a.runId === (run.repeats ?? run.id) : a.body === input.message))
  let dropped = 0
  const earlier = (asked < 0 ? activities : activities.slice(0, asked)).flatMap((a): PromptMessage[] => {
    if (!a.body?.trim() || a.signal || a.about === 'result' || !include(a)) return []
    const isLeftOut = !!a.runId && without.includes(a.runId)
    if (a.type === 'prompt') {
      if (a.by?.by === 'legan' || (a.by && isLeftOut)) return []
      const { text, quoted } = isLeftOut ? withoutQuotes(a.body, a.quoted) : { text: a.body, quoted: a.quoted }
      const unstarted = status(a.runId)
      return text.trim() ? [{ from: a.by ? 'agent' : 'person', text, ...(unstarted && { unstarted }), ...(quoted && { quoted }) }] : []
    }
    if (isLeftOut) return []
    const asks = a.type === 'elicitation'
    if (!asks && a.type !== 'response') return []
    if (a.runId && groundless.has(a.runId)) {
      dropped += 1
      return []
    }
    const own = asks ? a.body : agentsOwn(a.body, notes.get(a.runId ?? ''))
    if (own === '') return []
    const body = own ?? a.body
    const text = !asks && a.runId && questions.has(a.runId) ? lastPart(body, MESSAGE_CHARS) : body
    return [{ from: 'legan', text, asks, ...((own === null || (clean && !(a.runId && clean.has(a.runId)))) && { quoted: [[0, text.length]] }) }]
  })
  const isCut = !!run && input.message.length > 0 && activities[asked]?.body !== input.message
  const quoted = isCut ? [[0, input.message.length] satisfies Span] : input.quoted ?? activities[asked]?.quoted
  const answer = isCut ? null : input.answer ?? activities[asked]?.answer
  return { earlier, groundless: dropped, ...(quoted && { quoted }), ...(answer && { answer }) }
}

type Based = Pick<RunRow, 'id' | 'repeats' | 'agreed' | 'agreed_from' | 'agent_session_id' | 'resume_session_id'>

export const agreementOf = ({ id, repeats, agreed, agreed_from: from }: Based): RunId | null =>
  (agreed === 'own' ? repeats ?? id : agreed === 'held' ? from : null) as RunId | null

export function basedOn(runs: readonly Based[], gone: ReadonlySet<RunId>): Set<string> {
  const based = new Set<string>()
  const conversations = new Set<string>()
  const known = new Set<string>()
  for (const run of runs) {
    const agreement = agreementOf(run)
    const from = run.agreed === 'asked' ? null : run.resume_session_id
    const goesOn = from !== null && (conversations.has(from) || (based.size > 0 && !known.has(from)))
    if (goesOn || (agreement && gone.has(agreement))) {
      based.add(run.id)
      for (const conversation of [from, run.agent_session_id]) if (conversation) conversations.add(conversation)
    }
    if (run.agent_session_id) known.add(run.agent_session_id)
  }
  return based
}

const notRead = ({ text }: RunFile): boolean => text === 'waiting' || text === 'unread'

function documentPaths(inputs: readonly RunFile[], removed?: readonly string[]) {
  return new Set(inputs.flatMap(({ document, path }) => document && (!removed || removed.includes(document)) ? [path, path + '.txt'] : []))
}

const NEVER_BEGAN = "coalesce((late->>'seq')::int = 1 and late->'end'->>'type' in ('failed', 'stopped'), false)"

type SessionRow = { activities: Activity[]; runs: SessionRun[]; plan: PlanItem[] | null; agent_session_id: string | null }

export async function storedSession(tx: Tx, accountId: AccountId, sessionId: string): Promise<Partial<AgentSession>> {
  const { rows: [row] } = await tx.query<SessionRow>('select activities, runs, plan, agent_session_id from runs_sessions where account_id = $1 and session_id = $2', [accountId, sessionId])
  if (!row) return {}
  const whole = { activities: fitSession(row.activities), runs: row.runs, plan: row.plan }
  return { ...(Buffer.byteLength(JSON.stringify(whole)) > STORED_BYTES ? inShort(row.activities, row.runs) : whole), sessionId: row.agent_session_id }
}

export async function linkedSince(tx: Tx, records: Pick<WorkspaceHandle, 'get' | 'list'>, written: readonly Written[], accountId: AccountId, sessionId: string, last: Readonly<Record<string, unknown>>): Promise<{ document?: string; documents?: string[] }> {
  const { rows } = await tx.query<{ id: RunId }>('select id from runs_runs where account_id = $1 and session_id = $2 and turn is null order by n', [accountId, sessionId])
  const runIds = rows.map(({ id }) => id)
  const live: string[] = []
  for (const provider of written) {
    const ids = await provider(tx, accountId, runIds)
    if (ids.length <= 1) {
      const [id] = ids
      if (id !== undefined && (await records.get(accountId, 'documents', id, { tx }))?.data) live.push(id)
      continue
    }
    const documents = await records.list(accountId, 'documents', { ids, fields: [], tx })
    const found = new Set(documents.filter(record => record.data).map(record => record.id))
    for (const id of ids) if (found.has(id)) live.push(id)
  }
  const before = new Set(documentsOf(last))
  const missed = live.filter(id => !before.has(id))
  const newest = live.at(-1)
  return missed.length ? { documents: [...before, ...missed], ...(newest && !before.has(newest) && { document: newest }) } : {}
}

const inShort = (activities: readonly Activity[], runs: readonly SessionRun[]) => ({ activities: fitSession(activities, SESSION_BYTES / 10), runs: runs.slice(-RUNS_WHEN_SHORT), plan: null })

async function sessionHadFiles(q: Queryable, accountId: AccountId, sessionId: string): Promise<boolean> {
  const { rowCount } = await q.query(
    `select 1 from runs_runs r, jsonb_array_elements(r.inputs) i where r.account_id = $1 and r.session_id = $2 and not i ? 'document' limit 1`,
    [accountId, sessionId],
  )
  return !!rowCount
}

async function continuesThere(tx: Tx, row: RunRow, machineId: MachineId): Promise<boolean> {
  const { rowCount } = await tx.query(
    `select 1 from runs_runs r where r.id = $1 and (r.fresh_prompt is null or exists (select 1 from runs_runs e
       where e.account_id = r.account_id and e.session_id = r.session_id and e.agent_session_id = r.resume_session_id and e.claimed_by = $2))`,
    [row.id, machineId],
  )
  return rowCount > 0
}

async function chooseSession(tx: Tx, row: RunRow, machineId: MachineId) {
  const { rows } = await tx.query<{ prompt: string; resume_session_id: string | null }>(
    `with chosen as (select r.id, exists (select 1 from runs_runs e where e.account_id = r.account_id and e.session_id = r.session_id
         and e.agent_session_id = r.resume_session_id and e.claimed_by = $2) as held from runs_runs r where r.id = $1 and r.fresh_prompt is not null)
     update runs_runs r set prompt = case when held then prompt else fresh_prompt end, resume_session_id = case when held then resume_session_id end,
       fresh_prompt = case when held then fresh_prompt end from chosen where r.id = chosen.id returning r.prompt, r.resume_session_id`,
    [row.id, machineId],
  )
  const anew = row.resume_session_id !== null && rows[0]?.resume_session_id === null && row.bound?.byOrder
  Object.assign(row, rows[0], anew && { bound: { ...row.bound, byOrder: { ...anew, anew: true } } })
}

async function wasPlacedFor(tx: Tx, accountId: AccountId, sessionId: string, repository: string): Promise<boolean> {
  const { rows } = await tx.query(`select 1 from runs_runs where account_id = $1 and session_id = $2 and read->>'repository' = $3 and (read->>'reason' is null or read->>'reason' in ('old_runner', 'too_large', 'not_ready', 'failed')) and claimed_by is not null limit 1`, [accountId, sessionId, repository])
  return rows.length > 0
}

function readHere(repository: string, version: string | null, computer: Pick<Builder, 'repos'> | null, known: Known | null, starter: string, agent: Agent): RunRead {
  if (!computer?.repos?.some(repo => repo.key === repository && !repo.problem)) return readElsewhere(repository, known, starter, agent)
  return isAtLeast(version, READS_FROM) ? { repository } : { repository, reason: 'old_runner' }
}

const conversationGone = (row: RunRow, [first, ...rest]: readonly IncomingEvent[]): boolean =>
  row.resume_session_id !== null && first?.type === 'failed' && first['reason'] === CONVERSATION_GONE && !rest.length

const hubTooOld = (row: RunRow, [first, ...rest]: readonly IncomingEvent[]): boolean =>
  !row.turn && !row.stop_requested_at && isHubKey(row.source) && first?.type === 'failed' && first['reason'] === HUB_OUTDATED && !rest.length

async function forgetConversation(tx: Tx, records: WorkspaceHandle, row: RunRow) {
  const dead = [row.account_id, row.session_id, row.resume_session_id]
  await tx.query('update runs_runs set agent_session_id = null where id in (select id from runs_runs where account_id = $1 and session_id = $2 and agent_session_id = $3 order by n for update)', dead)
  await records.mutate(row.account_id, ORIGIN, [], { tx })
  await tx.query('update runs_sessions set agent_session_id = null where account_id = $1 and session_id = $2 and agent_session_id = $3', dead)
  await tx.query('update runs_runs set resume_session_id = null where id = $1', [row.id])
  row.resume_session_id = null
}

class EarlierInUse extends Error {}

const EARLIER_ORDER = "state = 'lost' and lease_hash is null, n"

const holdEarlier = (tx: Tx, accountId: AccountId, sessionIds: readonly string[], job: RunId | null = null) => tx.query(
  `select id from runs_runs where account_id = $1 and session_id = any($2) and (id = $4 or (not (state = any($3)) and (agent_session_id is not null or state = 'lost')))
   order by ${EARLIER_ORDER} for update`,
  [accountId, sessionIds, LIVE, job],
)

async function forgetConversations(tx: Tx, records: WorkspaceHandle, row: RunRow) {
  const { rows: [all] } = await tx.query<{ all: boolean }>(
    `with named as materialized (select id from runs_runs where account_id = $1 and session_id = $2 and agent_session_id is not null),
       free as materialized (select r.id from runs_runs r join named using (id) for update of r skip locked),
       forgotten as (update runs_runs r set agent_session_id = null from free where r.id = free.id returning 1)
     select (select count(*) from named) = (select count(*) from forgotten) as all`,
    [row.account_id, row.session_id],
  )
  if (!all?.all) throw new EarlierInUse()
  await records.mutate(row.account_id, ORIGIN, [], { tx })
  await tx.query('update runs_sessions set agent_session_id = null where account_id = $1 and session_id = $2 and agent_session_id is not null', [row.account_id, row.session_id])
  row.agent_session_id = null
}

async function startAnew(tx: Tx, records: WorkspaceHandle, row: RunRow) {
  await forgetConversations(tx, records, row)
  await tx.query('update runs_runs set resume_session_id = null where id = $1', [row.id])
  row.resume_session_id = null
  await takeFreshPrompt(tx, row)
}

async function takeFreshPrompt(tx: Tx, row: RunRow): Promise<boolean> {
  const { rows } = await tx.query<{ prompt: string }>('update runs_runs set prompt = fresh_prompt, fresh_prompt = null where id = $1 and fresh_prompt is not null returning prompt', [row.id])
  Object.assign(row, rows[0])
  return rows.length > 0
}

const isUnreadMessage = (event: IncomingEvent | StoredEvent): boolean => event.type === 'message' && ('data' in event ? (event as StoredEvent).data : event)['state'] !== 'read'

async function heardOnlyUnread(tx: Tx, { id, last_seq: last }: RunRow): Promise<boolean> {
  return last === 0 || !(await tx.query("select 1 from runs_events where run_id = $1 and (type <> 'message' or data->>'state' = 'read') limit 1", [id])).rowCount
}

const dropFreshPrompt = (tx: Tx, row: RunRow) => tx.query('update runs_runs set fresh_prompt = null where id = $1 and fresh_prompt is not null', [row.id])

async function jobsBefore(tx: Tx, row: RunRow): Promise<JobBefore[]> {
  if (!row.agent_session_id) return []
  const { rows } = await tx.query<JobBefore>(
    `select r.resume_session_id is null as began, coalesce(e.data->>'finished' = 'true' or (e.type = 'done' and e.data->>'unchecked' is distinct from 'true'), false) as finished, r.tokens->'total' as total,
       case when jsonb_typeof(e.data->'costUsd') = 'number' then (e.data->>'costUsd')::float8 end as cost
     from runs_runs r left join lateral (select type, data from runs_events where run_id = r.id and type in ('done', 'question', 'failed', 'stopped') order by seq desc limit 1) e on true
     where r.account_id = $1 and r.session_id = $2 and r.claimed_by is not null and (r.agent_session_id = $3 or r.resume_session_id = $3) and r.n < (select n from runs_runs where id = $4)
     order by r.n desc`,
    [row.account_id, row.ask?.way === 'fork' ? row.ask.of : row.session_id, row.ask?.way === 'fork' ? row.resume_session_id : row.agent_session_id, row.id],
  )
  return rows
}

function ownCost(cost: number | null, reported: Reported | null, before: readonly JobBefore[], resumed: boolean): number | null {
  const [last] = before
  const byTokens = reported && last?.total
  if (cost === null || (last && !last.finished && !byTokens)) return null
  const earlier = byTokens ? heldBefore(reported, before)?.cost ?? null : last ? last.cost : resumed ? null : 0
  if (earlier === null) return null
  return cost < earlier ? cost : Number((cost - earlier).toFixed(8))
}

async function markedResults(tx: Tx, accountId: AccountId, runs: string[], files: FileId[]) {
  if (!runs.length && !files.length) return false
  const { rows } = await tx.query<{ marked: boolean }>(
    `with sources as (
       select session_id, max(n) as last from runs_runs where account_id = $1 and claimed_by is not null
         and id in (select unnest($2::text[]) union all select run_id from runs_artifacts where file_id = any($3)) group by session_id
     )
     select exists(select 1 from sources s join runs_runs r on r.session_id = s.session_id and r.n <= s.last
       where r.account_id = $1 and r.claimed_by is not null and r.used_web) as marked`,
    [accountId, runs, files],
  )
  return rows[0]?.marked === true
}

const usedWebIn = (row: Pick<RunRow, 'given_again'>, event: IncomingEvent | undefined): boolean | null => {
  const said = event?.['usedWeb']
  return said === true || (said === false && !row.given_again) ? said : null
}

async function takeSpent(tx: Tx, row: RunRow, tokens: unknown) {
  const reported = reportedTokens(tokens)
  if (row.cost_usd === null && !reported) return
  const before = await jobsBefore(tx, row)
  const goesOn = row.resume_session_id !== null && (row.agent_session_id ?? row.resume_session_id) === row.resume_session_id
  if (listedAgent(row.agent)?.tokens !== 'of_one_run') row.cost_usd = ownCost(row.cost_usd, reported, before, goesOn)
  if (reported) row.tokens = { total: reported.total, own: ownTokens(reported, { agent: row.agent, resumed: row.resume_session_id !== null, before }) }
}

export async function runsRead(tx: Tx, accountId: AccountId, sessionId: string, agentSessionId: string): Promise<Pick<RunRow, 'id' | 'prompt'>[]> {
  const { rows } = await tx.query<Pick<RunRow, 'id' | 'prompt'>>(
    `select id, prompt from runs_runs r where account_id = $1 and session_id = $2 and agent_session_id = $3
       and exists (select 1 from runs_events e where e.run_id = r.id and (e.type not in ('started', 'failed', 'stopped', 'message') or (e.type = 'stopped' and r.agent = any($4)))) order by n desc`,
    [accountId, sessionId, agentSessionId, READ_BEFORE_STOP],
  )
  return rows
}

async function agreementsIn(tx: Tx, row: RunRow): Promise<(Agreement & { open: boolean })[]> {
  const { rows } = await tx.query<Agreement & { open: boolean }>(
    `with heard as (select id, repeats, agreed, agreed_from, state <> 'done' and coalesce(agreed in ('own', 'held'), false) and n = max(n) over () as open from runs_runs
       where account_id = $1 and session_id = $2 and n < (select n from runs_runs where id = $3) and claimed_by is not null and (agent_session_id = $4 or resume_session_id = $4))
     select x.id, bool_or(x.agreed) as agreed, bool_or(h.open) as open from heard h
       cross join lateral (values (coalesce(h.repeats, h.id), h.agreed is not distinct from 'own'), (h.agreed_from, true)) x(id, agreed) where x.id is not null group by x.id`,
    [row.account_id, row.session_id, row.id, row.resume_session_id],
  )
  return rows
}

async function unfinishedBefore(tx: Tx, row: RunRow, machineId: MachineId): Promise<{ before: RunRow; read: boolean } | null> {
  const before = await one(tx, `select ${COLUMNS} from runs_runs where account_id = $1 and session_id = $2 and n < (select n from runs_runs where id = $3) order by n desc limit 1`, [row.account_id, row.session_id, row.id])
  if (!before || before.started_by !== row.started_by || before.state === 'done') return null
  const continued = row.resume_session_id !== null && (await continuesThere(tx, row, machineId)) ? row.resume_session_id : null
  return { before, read: continued !== null && (await runsRead(tx, row.account_id, row.session_id, continued)).some(run => run.id === before.id) }
}

async function stoppedAt(tx: Tx, before: RunRow): Promise<{ question: string; isOwn: boolean } | null> {
  if (before.state !== 'waiting_input') return null
  const { rows } = await tx.query<Pick<RunRow, 'id' | 'mode' | 'factory'>>('select id, mode, factory from runs_runs where account_id = $1 and session_id = $2 and n <= (select n from runs_runs where id = $3) order by n', [before.account_id, before.session_id, before.id])
  return { question: before.question ?? '', isOwn: !outsideRules.on || cleanRuns(rows).has(before.id) }
}

async function firstOf<P, T>(providers: readonly P[], ask: (provider: P) => Promise<T | null>): Promise<T | null> {
  for (const provider of providers) {
    const answer = await ask(provider)
    if (answer) return answer
  }
  return null
}

async function holdRunning(tx: Tx, accountId: AccountId, runId: RunId): Promise<boolean> {
  const row = await one(tx, `select ${COLUMNS} from runs_runs where account_id = $1 and id = $2 for update`, [accountId, runId])
  return row?.state === 'running'
}

async function holdWithLate(tx: Tx, live: string, late: string, values: unknown[]): Promise<RunRow[]> {
  const { rows } = await tx.query<RunRow & { is_live: boolean }>(
    `select ${COLUMNS}, coalesce(${live}, false) as is_live from runs_runs where account_id = $1 and (${live} or (${LATE_OPEN} and ${late})) order by n for update`, values)
  return rows.flatMap(({ is_live: isLive, ...row }) => (isLive ? [row] : []))
}

const holdOn = (tx: Tx, { accountId, machineId }: MachineRef, questions = false): Promise<RunRow[]> => holdWithLate(
  tx,
  `((claimed_by = $2 and (state in ('running', 'stopping') or (state = 'lost' and lease_hash is not null)${questions ? " or state = 'waiting_input'" : ''})) or (machine_id = $2 and state = 'queued'))`,
  'claimed_by = $2',
  [accountId, machineId],
)

function mayChat(computers: readonly Computer[], machineId: string | null, input: QueueInput) {
  if (input.inputs.length) throw new HttpError(422, 'chat_takes_no_files', 'A chat turn takes no files.')
  if (computers.some(c => (!machineId || c.id === machineId) && AGENT_IDS.some(agent => knowsModes(agent, c)))) return
  throw new HttpError(409, 'computer_too_old', 'Legan on your computer is too old for this chat. It updates itself when it is idle, then try again.')
}

const QUEUE_TRIES = 3
const NEWS_TRIES = 12
const MOST_LOOKS = 3
const NO_CHOICE: SourceAnswer = { chosen: null, waiting: null, refused: null }

function readOnce<Ask extends unknown[], T>(read: (...ask: Ask) => Promise<T>): (...ask: Ask) => Promise<T> {
  const known = new Map<string, Promise<T>>()
  return (...ask) => {
    const key = JSON.stringify(ask)
    const answer = known.get(key) ?? read(...ask)
    known.set(key, answer)
    return answer
  }
}

type Found = Record<string, unknown> | null

const saysHeld = (row: Placed): boolean => row.queued_cause === 'plan_limit' && !!row.work

type InLineAsk = { isHeld?: (row: Placed) => boolean; listed?: readonly RunId[]; waitedFor?: ReadonlySet<string>; next?: Job | null; asking?: { machine: string; now: Date } }

async function jobsNow(q: Queryable, accountId: AccountId, known: Known, unread: ReadonlyMap<string, unknown>, { isHeld = saysHeld, listed = [], waitedFor, next = null, asking }: InLineAsk = {}): Promise<Parameters<typeof lineUp>> {
  const { rows } = await q.query<Placed>(
    `select ${PLACED} from runs_runs where account_id = $1 and (state in ('queued', 'running', 'stopping') or (state = 'lost' and id = any($2))) order by n`,
    [accountId, listed],
  )
  const waits = (row: Placed) => row.state === 'queued' && !listed.includes(row.id)
  const started = rows.filter(row => !waits(row)).map(row => ({ ...jobOf(row, { machine: row.claimed_by }, known), ...(row.state === 'lost' && { lender: null, turn: null }) }))
  const goesTo = (row: Placed): At => {
    const at = isHeld(row) ? NOWHERE : placedAt(row, known)
    return asking && at.anyOf ? { ...at, anyOf: firstFor(at.anyOf, asking.machine, asking.now.getTime() - row.created_at.getTime()) } : at
  }
  const queued = rows.filter(row => waits(row) && !waitedFor?.has(row.session_id)).map(row => jobOf(row, goesTo(row), known))
  const jobs = next ? [...queued, next] : queued
  return [[...jobs.filter(job => !unread.has(job.id)), ...jobs.filter(job => unread.has(job.id))], started, machine => known.limits.get(machine) ?? 1]
}

const wholeLine = async (...ask: Parameters<typeof jobsNow>): Promise<Line> => lineUp(...await jobsNow(...ask))
const inLine = async (...ask: Parameters<typeof jobsNow>): Promise<Line['waits']> => (await wholeLine(...ask)).waits

const choiceFor = (accountId: AccountId, { pick, repository }: BuildAsk, latest: Parameters<typeof earlierOf>[0] | null | undefined, known: Known, free: boolean): SourceAnswer =>
  answerFor({ kind: 'build', pick, repository, starter: accountId, modes: false, outside: false, earlier: latest ? earlierOf(latest) : null, free }, known)

async function lockPlaces(tx: Tx, machineIds: readonly (string | null)[]) {
  for (const id of [...new Set(machineIds)].filter(at => at !== null).toSorted()) await tx.query(`select pg_advisory_xact_lock(hashtextextended('runs:places:' || $1, 0))`, [id])
}

class AnswerEnded extends Error {}

type Place = Pick<RunRow, 'issue_id' | 'document_id' | 'project_id'>

type WebAsk = { reader: Reader; sessionId: string | null; now: Place; earlier: readonly Place[]; barred: boolean; isSaidNow: boolean; ids: readonly string[]; arrived: readonly string[] }

async function retryRun(once: () => Promise<RunView | 'news' | null>): Promise<RunView> {
  for (let tries = 0, news = 0; tries < QUEUE_TRIES && news < NEWS_TRIES;) {
    const run = await once()
    if (run === 'news') news++
    else if (run) return run
    else tries++
  }
  throw busy()
}

const SHOWN_HOURS_MS = 3 * 24 * 60 * 60_000

async function computersJoin(tx: Tx, { accountId, from, to, kept: pairs }: Joining, now: Date): Promise<{ busy: boolean }> {
  const ids = [...pairs.keys()]
  const { rows: [using] } = await tx.query(
    `select 1 from runs_runs where account_id = $1
       and ((claimed_by = $2 and state in ('running', 'stopping'))
         or (work is not null and (claimed_by = $2 or split_part(work->>'account', '/', 1) = any($3)) and state = 'lost' and lease_hash is not null)
         or (work is not null and split_part(work->>'account', '/', 1) = any($3) and state in ('queued', 'running', 'stopping'))) limit 1`,
    [accountId, to, ids],
  )
  if (using) return { busy: true }
  const { rows: held } = await tx.query<{ id: RunId; sign_in: string | null }>(
    `select id, sign_in from runs_runs where account_id = $1
       and ((claimed_by = any($2) and (state in ('running', 'stopping') or (state = 'lost' and lease_hash is not null) or ${LATE_OPEN}))
         or (machine_id = $3 and state = 'queued') or (sign_in = any($4) and ended_at >= $5))
     order by ${EARLIER_ORDER} for update`,
    [accountId, [from, to], from, ids, new Date(now.getTime() - SHOWN_HOURS_MS)],
  )
  for (const [dropped, id] of pairs) {
    const mine = held.filter(row => row.sign_in === dropped).map(row => row.id)
    if (mine.length) await tx.query('update runs_runs set sign_in = $2 where id = any($1)', [mine, id])
  }
  return { busy: false }
}

const cannotConverse = ({ mode, agent }: Pick<RunRow, 'mode' | 'agent'>): { reason: string; error: string } | null =>
  mode === 'chat' && isAgent(agent) && !can(agent, 'botConversation')
    ? { reason: 'agent_not_for_conversation', error: `This conversation can’t use ${nameOf(agent)} yet. Choose another agent, then send this again.` }
    : null

const talksWith = ({ settings }: { settings: unknown }): AgentId => settingFor('thread', settings).agent

async function holdWeb(tx: Tx, row: RunRow): Promise<void> {
  if (!losesWeb(row, true)) return
  const { rowCount } = await tx.query('select 1 from runs_runs where account_id = $1 and session_id = $2 and saw_chats limit 1', [row.account_id, row.session_id])
  if (!rowCount) return
  Object.assign(row, { web: false, note: [row.note, WEB_HELD].filter(Boolean).join('\n\n'), prompt: `${row.prompt}\n\n${WEB_HELD_RULE}` })
  await tx.query('update runs_runs set web = false, note = $2 where id = $1', [row.id, row.note])
}

export async function workOn(tx: Tx, accountId: AccountId, about: WorkAbout): Promise<{ id: RunId; order: string | null }[]> {
  const { rows } = await tx.query<{ id: RunId; order: string | null }>(
    `select id, work->>'order' as "order" from runs_runs r where account_id = $1 and (${UNFINISHED} or state = 'stopping')
       and (issue_id = $2 or project_id = $3 or exists (select 1 from runs_runs about where about.account_id = $1 and about.session_id = r.session_id and about.issue_id = $2)) order by n`,
    [accountId, about.issue ?? null, about.project ?? null],
  )
  return rows
}

async function textsFrom(accountId: AccountId, turns: readonly RunId[], tx: Queryable): Promise<{ run: RunId; behind: RunId }[]> {
  return (await tx.query<{ run: RunId; behind: RunId }>(
    `select r.id as run, came.behind from runs_runs r cross join lateral (
       select unnest(r.read_runs) as behind
       union select place ->> 'run' from jsonb_array_elements(r.quote) as place
       union select input ->> 'broughtBy' from jsonb_array_elements(r.inputs) as input
       union select input ->> 'textFrom' from jsonb_array_elements(r.inputs) as input
       union select made.run_id from jsonb_array_elements(r.inputs) as input join runs_artifacts made on made.file_id = input ->> 'fileId' where not input ?| array['document', 'project']
     ) as came where r.account_id = $1 and r.id = any($2) and came.behind is not null`,
    [accountId, turns],
  )).rows
}

export function createStore(platform: Platform, accounts: Pick<IdentityHandle, 'membershipIn' | 'membersIn' | 'isShared'> & Door, records: WorkspaceHandle, machines: MachinesHandle, stored: FilesHandle, wake: Wake, rules: { providers: PromptRules[]; tools: ToolsProvider[]; chatTools: ToolsProvider[]; toolsMissing: readonly ToolsMissing[]; slidesReady: SlidesReady | null; namedFiles: NamedFiles | null; handed: Handed[]; webBehind?: WebBehind; hasMoreResults: HasMoreResults | null; grants: WorkGrants | null; buildGate: BuildGate; buildHold: HeldFor | null; toolCheck: ToolCheck | null; toolFile: string | null; turns: TurnKeeper | null; material: Material | null; deletedMessages: DeletedMessages | null; standing: Standing | null; startedIn: StartedIn | null; addsInside: AddsInside; costsOf: CostsOf; brings?: Brings }, search: Pick<Search, 'put'>): Store {
  const door: Door = accounts
  const { db, clock } = platform
  const buildHolds = createHolds(platform, rules)
  const triesWindows = (accountId: AccountId): boolean => platform.config.windowsTries.has(accountId)
  const holdsIn = (accountId: AccountId): Holds => holdsFor(platform.config, accountId)
  const heldBy = (computer: Parameters<MachinesHandle['tooOldFor']>[0] | null | undefined, asked: WorkSpec | null, computers: readonly Computer[], signIns: SignIns): TooOld | null => (computer && asked ? machines.tooOldFor(computer, asked, computers, signIns) : null)
  const logFor = (row: Pick<RunRow, 'id' | 'account_id' | 'claimed_by'>): Log =>
    platform.log.child({ runId: row.id, accountId: row.account_id, ...(row.claimed_by && { machineId: row.claimed_by }) })

  const settingsOf = async (accountId: AccountId, tx?: Tx): Promise<Settings> => ({ settings: (await records.get(accountId, 'settings', 'computer', tx ? { tx } : {}))?.data ?? null })

  async function chooserFacts(q: Queryable, accountId: AccountId, listed: readonly Computer[], { settings }: Settings, found?: SignIns): Promise<Known> {
    const { state, uses } = await machines.hubs.others(q, accountId)
    const refresh = uses.some(use => !listed.some(c => c.id === use.machine_id))
    const computers = refresh ? await machines.list(accountId, q) : listed
    const signIns = found && !refresh ? found : await machines.signIns(q, accountId)
    const own = machines.sources(computers, signIns)
    const holds = holdsIn(accountId)
    const hubs = await machines.hubs.all(q, accountId, computers, uses)
    const order = platform.config.router ? readOrder(settings) : {}
    const inOrder = Object.keys(order).length > 0
    const judged = (places: readonly SourcePlace[]) => withCosts(machines, places, signIns)
    return {
      ...own,
      sharedAddresses: machines.addresses.inUse(accountId),
      ...(inOrder && { orderOf: accountId, order, rests: await machines.rests(q, accountId, accountId) }),
      ...(hubs.accounts.length > 0 && { named: judged(hubs.accounts) }),
      places: judged([...own.places, ...hubs.places, ...await machines.addresses.places(q, accountId, computers)]),
      settings,
      blocked: new Map(computers.flatMap(c => AGENT_IDS.filter(agent => !holdsRuns(agent, c, triesWindows(accountId))).map(agent =>
        [`${c.id}/${agent}`, startsWork(c, triesWindows(accountId)) ? 'runner_outdated' : 'windows'] as const))),
      knowModes: new Set(computers.flatMap(c => AGENT_IDS.filter(agent => knowsModes(agent, c)).map(agent => `${c.id}/${agent}`))),
      holds,
      gaps: new Map(computers.flatMap(c => AGENT_IDS.filter(holds).flatMap(agent => { const gap = gapOn(agent, c); return gap ? [[`${c.id}/${agent}`, gap] as const] : [] }))),
      limits: new Map(computers.map(c => [c.id, c.atOnce])),
      builders: new Set(computers.filter(canBuild).map(c => c.id)),
      held: (machine, asked) => heldBy(computers.find(c => c.id === machine), asked, computers, signIns),
      ...state,
    }
  }

  function looksIn(tx: Tx, accountId: AccountId, person: AccountId, entries?: BuildEntries): Looks {
    const computers = readOnce(() => machines.list(accountId, tx))
    const signIns = readOnce(() => machines.signIns(tx, accountId))
    return {
      pick: async (asked, starter) => entries && starter === person ? entries.follow(asked) : machines.followed(tx, accountId, starter, asked, await computers()),
      computers,
      signIns,
      known: readOnce(async () => chooserFacts(tx, accountId, await computers(), await settingsOf(accountId, tx), await signIns())),
      mayClaim: readOnce(machineId => machines.mayClaim(tx, machineId)),
      shown: readOnce(machineId => records.get(accountId, 'computers', machineId, { tx })),
      refusal: readOnce(gated => refusal(tx, accountId, gated)),
      target: readOnce(ask => machines.target(tx, accountId, person, ask, entries)),
    }
  }

  const closedAnswer = async (q: Queryable, who: { accountId: AccountId; person: AccountId }, ask: Omit<Parameters<typeof namedAgent>[0], 'starter'>, known: Known): Promise<SourceAnswer | null> => {
    const closed = await closedTo(q, { ...who, door }, namedAgent({ ...ask, starter: who.person }, known.settings, known.places))
    return closed && { chosen: null, waiting: null, refused: { ...closed, machine: null, account: null } }
  }

  const closedOf = (q: Queryable, accountId: AccountId, rows: readonly (KindRow & Pick<RunRow, 'id' | 'agent' | 'started_by'>)[]) => closedAmong(q, accountId, door, rows.map(row => ({ id: row.id, agent: row.agent, started_by: row.started_by, kind: kindOf(row) })))

  async function notClosed(tx: Tx, who: { accountId: AccountId; person: AccountId }, agent: string | null): Promise<void> {
    const closed = await closedTo(tx, { ...who, door }, agent)
    if (closed) throw new HttpError(409, closed.reason, closed.text)
  }

  async function askedAhead(accountId: AccountId, person: AccountId, { pick, starts }: Pick<BuildAsk, 'pick' | 'starts'>, tx?: Tx, signIns = () => machines.signIns(tx ?? db, accountId)): Promise<SourceAnswer> {
    if (!pick || starts) return NO_CHOICE
    const [first] = pick.source?.split('/') ?? []
    const found = first && !isAgent(first) ? (await signIns()).find(signIn => signIn.id === first) : null
    if (![found?.agent, pick.agent].some(agent => listedAgent(agent)?.byChoice)) return NO_CHOICE
    const account = found && (await machines.list(accountId, tx)).some(computer => computer.id === found.machine && mayUse(computer, person)) ? found : null
    const agent = account?.agent ?? pick.agent ?? null
    if (!listedAgent(agent)?.byChoice) return NO_CHOICE
    const { settings } = await settingsOf(accountId, tx)
    const refused = await asksFirst(tx ?? db, { accountId, person, settings, door }, agent, pick)
    if (refused?.reason !== NOT_CHOSEN) return { ...NO_CHOICE, refused: refused && { ...refused, machine: null, account: null } }
    const { machine = null } = await machines.followed(tx ?? db, accountId, person, pick)
    return { ...NO_CHOICE, refused: { ...refused, machine, account: account?.id ?? null } }
  }

  type FactoryRun = Pick<RunRow, 'project_id' | 'work' | 'factory'>
  const liveOrderOf = (row: FactoryRun) => row.work?.action === 'feedback' ? row.work.order : undefined
  const factoryPlaceKey = (row: FactoryRun) => row.work?.action === 'compare'
    ? JSON.stringify(row.work.results.map(({ order }) => order))
    : liveOrderOf(row) ? JSON.stringify({ project: row.project_id, order: row.work?.order }) : row.project_id ?? row.work?.order ?? ''
  const factoryRunProjects = async (tx: Tx, workspace: AccountId, row: FactoryRun) => {
    if (row.work?.action === 'compare') {
      const ids = row.work.results.map(({ order }) => order)
      const orders = await records.list(workspace, 'workOrders', { tx, ids, fields: ['project'] })
      const projects = [...new Set(orders.flatMap(({ data }) => data?.project ? [data.project] : []))]
      return { projects, valid: orders.length === new Set(ids).size && orders.every(({ data }) => !!data?.project) }
    }
    const order = !row.project_id && row.work?.order ? await records.get(workspace, 'workOrders', row.work.order, { tx }) : null
    const project = row.project_id ?? order?.data?.project
    return { projects: project ? [project] : [], valid: !order?.deleted && (!!project || !row.work?.order) }
  }

  const factoryRunOpen = async (tx: Tx, reader: Reader, row: FactoryRun, settled = false): Promise<boolean> => {
    if (!row.factory && !row.work) return true
    if (row.work?.action === 'compare' && reader.person === reader.workspace && await records.isAlone(tx, reader)) return true
    const { projects, valid } = await factoryRunProjects(tx, reader.workspace, row)
    if (!valid && (reader.person !== reader.workspace || row.work?.action === 'compare')) return false
    return records.mayUseFactory(tx, reader, projects, { settled, order: liveOrderOf(row) })
  }

  type FactoryStarter = FactoryRun & Pick<RunRow, 'account_id' | 'started_by'>
  const checksFactoryAccess = (row: FactoryStarter) => githubRead(row.work) || factoryTracked(row.account_id, row.started_by) &&
    (row.work?.action === 'build' || (row.work?.action === 'deliver' && (!row.work.pullRequest || !!row.work.onto)))

  const factoryRunClosed = async (tx: Tx, row: FactoryStarter & Pick<RunRow, 'id'>, settled = false) => {
    if (!row.work && !row.factory) return false
    if (!factoryTracked(row.account_id, row.started_by) && !githubRead(row.work)) return false
    if (githubRead(row.work) && await machines.switchedOff(tx, row.account_id)) return true
    const open = await factoryRunOpen(tx, { workspace: row.account_id, person: row.started_by }, row, settled)
    return !open || (await records.factoryWorkEnded.has(tx, row.account_id, [row.id])).has(row.id)
  }

  type Revoked = { accountId: AccountId; runs: RunId[]; messages: string[] }
  records.onFactoryAccessLost(async (tx, workspace, losses) => {
    const by = new Map(losses.map(loss => [loss.person, loss.projects && new Set(loss.projects)]))
    const { rows } = await tx.query<FactoryRun & { id: RunId; started_by: AccountId; session_id: string; active: boolean; messages: string[] }>(
      `select id, started_by, session_id, project_id, work, factory,
          (state in ('queued', 'running', 'stopping', 'waiting_input') or (state = 'failed' and reason = $3) or (state = 'lost' and (lease_hash is not null or late->>'lease' is not null)) or ${isMovingIn('moving')}) as active,
          array(select w.id from runs_waiting w where w.account_id = r.account_id and w.session_id = r.session_id and w.person_id = r.started_by
            and w.from_session is null and w.state in ('own_waiting', 'handed', 'unclear')) as messages
        from runs_runs r where account_id = $1 and started_by = any($2) and (factory is not null or work is not null)
          and (state in ('queued', 'running', 'stopping', 'waiting_input') or (state = 'failed' and reason = $3) or (state = 'lost' and (lease_hash is not null or late->>'lease' is not null))
            or feedback is not null or issue_read is not null or ${isMovingIn('moving')} or (factory is not null and exists (select 1 from runs_waiting w where w.account_id = r.account_id and w.session_id = r.session_id
              and w.person_id = r.started_by and w.from_session is null and w.state in ('own_waiting', 'handed', 'unclear'))))`,
      [workspace, [...by.keys()], STARTS_AGAIN.reason],
    )
    const payload: Revoked = { accountId: workspace, runs: [], messages: [] }
    for (const row of rows) {
      const projects = by.get(row.started_by)
      if (projects && !(await factoryRunProjects(tx, workspace, row)).projects.some(project => projects.has(project))) continue
      if (row.active || githubRead(row.work)) payload.runs.push(row.id)
      if (row.factory) payload.messages.push(...row.messages)
    }
    await revokeFactoryWork(tx, payload)
  })

  async function stopGithubReads(tx: Tx, workspace: AccountId) {
    if (!await machines.switchedOff(tx, workspace)) return
    const { rows } = await tx.query<{ id: RunId }>(
      `select id from runs_runs where account_id = $1 and work->>'action' in ('issues', 'feedback') and (state in ('queued', 'running') or issue_read is not null or feedback is not null)`,
      [workspace],
    )
    await revokeFactoryWork(tx, { accountId: workspace, runs: rows.map(row => row.id), messages: [] })
  }

  async function revokeFactoryWork(tx: Tx, payload: Revoked) {
    const ids = [...payload.runs, ...payload.messages]
    if (ids.length) {
      await records.factoryWorkEnded.mark(tx, payload.accountId, ids)
      await platform.outbox.add(tx, FACTORY_ACCESS_TOPIC, newId('req'), payload)
    }
  }
  platform.outbox.on<Revoked>(FACTORY_ACCESS_TOPIC, ({ payload }) => db.tx(async tx => {
    const { accountId: workspace, runs, messages } = payload
    if (runs.length) {
      const { rows } = await tx.query<RunRow>(`select ${COLUMNS} from runs_runs where account_id = $1 and id = any($2) order by n for update`, [workspace, runs])
      for (const row of rows) {
        if (githubRead(row.work)) await tx.query(`update runs_runs set feedback = null, issue_read = null, work = work - 'query' where id = $1`, [row.id])
        if (LIVE.includes(row.state) || row.state === 'lost' || startsAgain(row) || isMoving(row) || await stillAsks(tx, row)) await endAccess(tx, row, FACTORY_ACCESS_LOST)
      }
    }
    if (messages.length) {
      await records.mutate(workspace, ORIGIN, [], { tx })
      const { rows } = await tx.query<{ session_id: string }>(
        `update runs_waiting set state = 'stopped', reason = $3, ended_at = $4, message = '', sent = null, said = null, starts_after = null
         where account_id = $1 and id = any($2) and state in ('own_waiting', 'handed', 'unclear') returning session_id`,
        [workspace, messages, FACTORY_ACCESS_LOST.reason, clock.now()],
      )
      for (const session of new Set(rows.map(row => row.session_id))) await showLine(tx, { account_id: workspace, session_id: session })
    }
    await records.factoryWorkEnded.clear(tx, workspace, [...runs, ...messages])
    await wake.notify(tx, workspace)
  }))

  type ComputerEnding = { reason: string; error: string }
  type ComputerWork = KindRow & Pick<RunRow, 'id' | 'started_by' | 'shared_computer' | 'resume_session_id' | 'state'>
  function endsOnComputer(row: ComputerWork, computer: Parameters<typeof mayUse>[0], checkMode: boolean) {
    if (!mayUse(computer, row.started_by)) return COMPUTER_ACCESS_LOST
    if (!checkMode || !sharedRuns.sharedComputer(computer)) return null
    const mode = sharedRuns.sharedKindBlock({ kind: kindOf(row), session: !!row.resume_session_id, ...sharedRuns.sharedJob(row.work) })
    if (mode) return { reason: mode.reason, error: mode.text }
    return !row.shared_computer && row.state !== 'queued' ? COMPUTER_BECAME_SHARED : null
  }

  type ComputerLoss = { accountId: AccountId; candidates: { id: RunId; computer: MachineId }[]; checkMode: boolean }
  async function computerAccessMoved(tx: Tx, workspace: AccountId, id: MachineId | null, teams: readonly string[] = []) {
    const computers = new Map((await machines.affectedAudiences(tx, workspace, id ? [id] : [], teams)).map(computer => [computer.id, computer]))
    if (!computers.size) return
    const target = "coalesce(case when r.state <> 'queued' then r.claimed_by end, r.machine_id, r.bound->>'only')"
    const { rows } = await tx.query<ComputerWork & { computer: MachineId }>(
      `select r.id, r.kind, r.work, r.factory, r.document_id, r.shared_computer, r.resume_session_id, r.state,
              coalesce(r.started_by, r.account_id) as started_by, ${target} as computer
       from runs_runs r where account_id = $1 and ${target} = any($2)
         and (r.state in ('queued', 'running', 'stopping', 'waiting_input') or (r.state = 'lost' and (r.lease_hash is not null or r.late->>'lease' is not null)) or ${isMovingIn('r.moving')})`,
      [workspace, [...computers.keys()]],
    )
    const candidates: ComputerLoss['candidates'] = []
    const checkMode = id !== null
    for (const row of rows) {
      const computer = computers.get(row.computer)
      if (computer && endsOnComputer(row, computer, checkMode)) candidates.push({ id: row.id, computer: row.computer })
    }
    if (candidates.length) await platform.outbox.add(tx, COMPUTER_ACCESS_TOPIC, newId('req'), { accountId: workspace, candidates, checkMode } satisfies ComputerLoss)
  }
  records.onTeamAccessMoved((tx, workspace, teams) => computerAccessMoved(tx, workspace, null, teams))
  machines.onAudienceChange((tx, workspace, id) => computerAccessMoved(tx, workspace, id))
  platform.outbox.on<ComputerLoss>(COMPUTER_ACCESS_TOPIC, ({ payload: { accountId: workspace, candidates, checkMode } }) => db.tx(async tx => {
    const byId = new Map(candidates.map(({ id, computer }) => [id, computer]))
    const computers = new Map((await machines.affectedAudiences(tx, workspace, [...new Set(byId.values())], [], true)).map(computer => [computer.id, computer]))
    const { rows } = await tx.query<RunRow>(
      `select ${COLUMNS} from runs_runs where account_id = $1 and id = any($2) order by n for update`, [workspace, [...byId.keys()]],
    )
    for (const row of rows) {
      const id = (row.state === 'queued' ? null : row.claimed_by) ?? row.machine_id ?? row.bound?.only
      const computer = id && id === byId.get(row.id) ? computers.get(id) : null
      const problem = computer && endsOnComputer(row, computer, checkMode)
      if (problem && (LIVE.includes(row.state) || row.state === 'lost' || isMoving(row) || await stillAsks(tx, row))) await endAccess(tx, row, problem)
    }
    await wake.notify(tx, workspace)
  }))

  const factorySession: Store['factorySession'] = async (tx, reader, session, project, factory = false) => {
    const last = session ? await latestOf(tx, reader.workspace, session) : null
    if (!factory && !last?.factory) return
    if (last?.factory && factoryTracked(reader.workspace, reader.person) && (await records.factoryWorkEnded.has(tx, reader.workspace, [last.id])).has(last.id)) throw notFound()
    const projects = [...new Set([project, last?.factory ? last.project_id : null].filter(id => typeof id === 'string'))]
    if ((!projects.length && reader.person !== reader.workspace) || !await records.mayUseFactory(tx, reader, projects)) throw notFound()
  }

  async function resolve(accountId: AccountId, { sessionId, kind, pick: asked, repository, machine: named, starts, ...about }: ResolveAsk, { tx, person, background = false }: { tx?: Tx; person: AccountId; background?: boolean }): Promise<SourceAnswer> {
    const builds = kind === 'build' || kind === 'test'
    const last = sessionId && kind !== 'test' ? await (kind === 'build' ? latestBuildOf : latestOf)(tx ?? db, accountId, sessionId) : null
    const reader = { workspace: accountId, person }
    if (asksFactory(accountId, person, background) && (builds || kind === 'factory_chat' || last?.factory || last?.work)) {
      const check = async (now: Tx) => {
        const projects = [...new Set([about.projectId, last?.project_id].filter(id => typeof id === 'string'))]
        if (!await records.mayUseFactory(now, reader, projects)) throw notFound()
        if (last?.work && !last.project_id && !await factoryRunOpen(now, reader, last)) throw notFound()
      }
      if (tx) await check(tx)
      else await db.tx(check)
    }
    if (!platform.config.router) return kind === 'build' ? askedAhead(accountId, person, { pick: asked ?? null, ...(starts && { starts }) }, tx) : NO_CHOICE
    const computers = await machines.list(accountId, tx)
    const sent = asked && await machines.followed(tx ?? db, accountId, person, asked, computers)
    const { machine } = await machines.followed(tx ?? db, accountId, person, { machine: named }, computers)
    const settings = await settingsOf(accountId, tx)
    const latest = about.chosen === 'by the person in the app' && last?.started_by !== person ? null : last
    const pick = about.chosen === 'by the person in the app' ? pickFromPage(sent, { kind, settings: settings.settings, computers, latest }) : sent
    const [known, judged] = await Promise.all([chooserFacts(tx ?? db, accountId, computers, settings), builds ? null : wouldReach(accountId, { ...about, kind, latest, startedBy: person })])
    if (judged?.refused) return { chosen: null, waiting: null, refused: { ...judged.refused, machine: null, account: null } }
    const closed = await closedAnswer(tx ?? db, { accountId, person }, { kind: judged?.factory ? 'factory_chat' : kind, pick, earlier: latest && earlierOf(latest) }, known)
    if (closed) return closed
    const run = { work: builds || null, mode: judged?.reach.mode ?? null }
    const stopped = latest && known.order && (latest.state === 'queued' || (latest.state === 'failed' && latest.reason === PLAN_LIMIT)) ? nextFor(kind, person, earlierOf(latest), known, needsModes(run)) : {}
    const answer = { ...answerFor({ kind: judged?.factory ? 'factory_chat' : kind, pick, repository, machine, starter: person, modes: needsModes(run), outside: needsClaude(run), earlier: latest && earlierOf(latest), free: await isFree(tx ?? db, accountId, latest?.session_id, known) }, known), ...stopped }
    const agent = answer.chosen?.agent
    return agent && refusesOutside({ ...run, agent }, known.holds) ? { chosen: null, waiting: null, refused: { reason: notHeldBy(known.holds).reason, text: notHeldBy(known.holds).error, machine: null, account: null } } : askedFirst(tx ?? db, { accountId, person, settings: settings.settings, door }, answer, pick ?? null)
  }

  async function choices(accountId: AccountId, person: AccountId, outside: boolean): Promise<Choices> {
    const [computers, signIns, settings, left] = await Promise.all([machines.list(accountId), machines.signIns(db, accountId), settingsOf(accountId), machines.left(accountId, person)])
    const known = await chooserFacts(db, accountId, computers, settings, signIns)
    const who = { accountId, person, settings: settings.settings, door }
    const now = clock.now()
    const [jobs, unasked, full] = await Promise.all([
      jobsNow(db, accountId, known, unreadSince),
      unaskedAgents(agent => asksFirst(db, who, agent, null)),
      fullPlans(known, async source => (await machines.fullUntil(db, accountId, { source, model: null }, now))?.toISOString() ?? (await planLimit(machines.limits)(db, accountId, source, 'every model', now))?.resetsAt),
    ])
    return choicesOf({ known, computers, costs: place => machines.costsMoney(place, signIns), full, person, outside, left, unasked, load: loadOf(...jobs) })
  }

  async function computerName(tx: Tx, row: RunRow): Promise<string | null> {
    if (!row.claimed_by) return null
    return (await machines.get(row.account_id, row.claimed_by, tx))?.name ?? null
  }

  async function lostContact(tx: Tx, row: RunRow): Promise<LostContact | null> {
    const at = view(row).lostAt
    return at ? { at, computer: await computerName(tx, row) } : null
  }

  const folds = new Map<RunId, RunFold>()
  const unreadSince = new Map<RunId, number>()
  const oldHubs = new Map<RunId, { source: string | null; retryAt: number }>()

  function hubAgainAt({ id, source }: Pick<RunRow, 'id' | 'source'>): number | null {
    const held = oldHubs.get(id)
    if (held && held.source === source && held.retryAt > clock.now().getTime()) return held.retryAt
    oldHubs.delete(id)
    return null
  }

  const preparations = new Map<RunId, { tries: number; retryAt: number; paused: boolean }>()

  function keepFold(runId: RunId, fold: RunFold) {
    folds.delete(runId)
    folds.set(runId, fold)
    const oldest = folds.size > FOLDS_KEPT ? folds.keys().next().value : undefined
    if (oldest) folds.delete(oldest)
  }

  function followFold(runId: RunId, events: readonly StoredEvent[]) {
    const first = events[0]?.seq
    const fold = folds.get(runId) ?? (first === 1 ? startFold(runId) : null)
    if (!fold || first !== fold.seq + 1 || (!folds.has(runId) && events.every(isUnreadMessage))) return
    foldMore(fold, events)
    keepFold(runId, fold)
  }

  async function foldedRun(tx: Tx, row: RunRow): Promise<RunFold> {
    let fold = folds.get(row.id) ?? startFold(row.id)
    let isKept = folds.delete(row.id)
    if (fold.seq < row.last_seq) {
      let events = await readEvents(tx, row.id, fold.seq)
      if (fold.seq > 0 && events.length !== row.last_seq - fold.seq) {
        fold = startFold(row.id)
        events = await readEvents(tx, row.id, 0)
      }
      isKept ||= !events.every(isUnreadMessage)
      foldMore(fold, events)
    }
    if (isKept) tx.afterCommit(() => keepFold(row.id, fold))
    return fold
  }

  async function showSession(tx: Tx, row: RunRow, { before = [], asked = [] }: Opened = {}) {
    const folded = shownFold(await foldedRun(tx, row), row.state, iso(endedAt(row)), await lostContact(tx, row))
    const { rows } = await tx.query<SessionRow>(
      'select activities, runs, plan, agent_session_id from runs_sessions where account_id = $1 and session_id = $2 for update',
      [row.account_id, row.session_id],
    )
    const current = rows[0] ?? { activities: [], runs: [], plan: null, agent_session_id: null }
    const isGone = row.reason === WITHDRAWN
    const later = (await laterIn(tx, row.account_id, { runs: [row.id] })).map(shownLater)
    const activities = isGone ? current.activities.filter(a => a.runId !== row.id) : withRunActivities([...current.activities, ...asked], row.id, folded.activities, later)
    const known = current.runs.find(r => r.id === row.id)
    const summary = sessionRun(row, known ? known.startedIn : row.request_id && (await rules.startedIn?.(tx, { accountId: row.account_id, runId: row.id, requestId: row.request_id })))
    const runs = isGone ? current.runs.filter(r => r.id !== row.id) : known ? current.runs.map(r => (r.id === row.id ? summary : r)) : [...current.runs, summary]
    const plan = folded.plan === undefined ? current.plan : folded.plan
    const agentSessionId = row.agent_session_id ?? current.agent_session_id
    const { stored: encoded, shown } = sessionForWrite(activities)
    await tx.query(
      `insert into runs_sessions (account_id, session_id, activities, runs, plan, agent_session_id) values ($1, $2, $3, $4, $5, $6)
       on conflict (account_id, session_id) do update set activities = excluded.activities, runs = excluded.runs, plan = excluded.plan, agent_session_id = excluded.agent_session_id`,
      [row.account_id, row.session_id, encoded, JSON.stringify(runs), JSON.stringify(plan), agentSessionId],
    )
    const write = async (mutationId: string, data: Pick<AgentSession, 'activities' | 'runs' | 'plan'>, first: readonly Mutation[] = []) => {
      const results = await records.mutate(row.account_id, ORIGIN, [
        ...first,
        { mutationId, collection: SESSIONS_COLLECTION, id: row.session_id, op: 'patch', data: { ...data, sessionId: agentSessionId, folder: row.folder, ...(row.mode === 'outside' && !row.issue_id && { outside: true }) } },
      ], { tx })
      const result = results.at(-1)
      if (result?.status !== 'refused') return null
      logFor(row).warn('runs.session_record_refused', { sessionId: row.session_id, reason: result.reason })
      return result.reason
    }
    const refused = await write(`runs:${row.id}:s${row.rev}`, { activities: shown, runs, plan }, before)
    if (refused === 'too_large') await write(`runs:${row.id}:s${row.rev}:short`, inShort(activities, runs))
  }

  async function show(tx: Tx, row: RunRow, session: boolean) {
    row.rev += 1
    row.shown_seq = row.last_seq
    row.shown_at = clock.now()
    await save(tx, row)
    if (row.turn) return
    const quiet = isQuiet(row.work)
    if (!quiet) await records.mutate(row.account_id, ORIGIN, [shownRun(row)], { tx })
    if (session && !quiet && hasSession(row.work)) await showSession(tx, row)
    if (session || row.work?.action === 'test') await tellWork(tx, row)
  }

  async function tellWork(tx: Tx, row: RunRow) {
    if (row.work) await platform.outbox.add(tx, WORK_TOPIC, `${row.id}:${row.rev}`, { runId: row.id, accountId: row.account_id } satisfies WorkRunChanged)
  }

  async function announceWaiting(tx: Tx, row: RunRow) {
    if (!row.queued_cause || row.queued_cause === 'computer_full' || isQuiet(row.work) || row.written_by?.chat) return
    const payload: RunWaiting = { runId: row.id, accountId: row.account_id, cause: row.queued_cause }
    for (const topic of WAITING_TOPICS) await platform.outbox.add(tx, topic, row.id, payload)
    await tellBot(tx, row)
  }

  async function announceGone(tx: Tx, row: RunRow) {
    const payload: RunWaiting = { runId: row.id, accountId: row.account_id, cause: 'source_gone', gone: true }
    for (const topic of WAITING_TOPICS) await platform.outbox.add(tx, topic, `${row.id}:gone`, payload)
  }

  const kinOf = async (tx: Tx, row: RunRow) => (row.work ? null : await rules.brings?.concerns(tx, row.account_id, row.session_id) ?? null)

  async function addLook(tx: Tx, row: RunRow, waits = false) {
    await platform.outbox.add(tx, LOOK_TOPIC, `${row.id}:${row.rev}`, { accountId: row.account_id, sessionId: row.session_id, ...(waits && { waits: { run: row.id, since: clock.now().toISOString() } }) } satisfies SubagentsLook)
    await tx.query('select pg_notify($1, $2)', [EVENTS_CHANNEL, row.session_id])
  }

  async function tellGiven(tx: Tx, row: RunRow, given: Date) {
    if (row.ask) await platform.outbox.add(tx, LOOK_TOPIC, `${row.id}:given:${given.getTime()}`, { accountId: row.account_id, sessionId: row.ask.by, given: { run: row.id, at: given.toISOString() } } satisfies SubagentsLook)
  }

  async function tellSubagents(tx: Tx, row: RunRow, waits = false) {
    if (await kinOf(tx, row)) await addLook(tx, row, waits)
    if (!row.work) await tellWriters(tx, platform, row)
  }

  async function tellBot(tx: Tx, row: RunRow) {
    if (row.mode !== 'chat' && !isQuiet(row.work)) await platform.outbox.add(tx, NOTICES_TOPIC, `${row.id}:${row.rev}`, { runId: row.id, accountId: row.account_id } satisfies WorkRunChanged)
  }

  async function askPerson(tx: Tx, accountId: AccountId, runId: RunId): Promise<void> {
    const row = await find(accountId, runId, tx)
    if (row?.state === 'waiting_input') await notice(tx, row, ASKS_THE_PERSON)
  }

  async function reportEnd(tx: Tx, accountId: AccountId, runId: RunId, says?: string, asks = false): Promise<void> {
    const row = await find(accountId, runId, tx)
    const now = clock.now()
    if (row) await notice(tx, row, `inbox-rest-${now.getTime()}`, now, says, asks)
  }

  async function notice(tx: Tx, row: RunRow, key: string, reportedAt: Date | null = null, says?: string, asks = false) {
    if (row.ask || (row.written_by?.chat && key !== ASKS_THE_PERSON && !asks)) return
    if (row.state !== 'running' && (row.state !== 'queued' || row.queued_cause)) await tellBot(tx, row)
    if (row.turn || (row.work && row.work.action !== 'build')) return
    const quiet = endedByIssue(row)
    if (quiet && !row.stop_requested_at) return
    const outcome = asks ? 'waiting_input' : view(row).interrupted ? 'interrupted' : RUN_NOTICE[row.state]
    if (!outcome) return
    const at = reportedAt ?? endedAt(row) ?? (row.state === 'lost' ? row.lease_expires_at : null) ?? clock.now()
    const computer = row.state === 'lost' ? await computerName(tx, row) : null
    const detail = row.state === 'failed' ? shortReason(row.error) : null
    await records.notify(row.account_id, ORIGIN, {
      ...(row.started_by !== row.account_id && { person: row.started_by }),
      mutationId: `runs:${row.id}:${key}`,
      id: row.session_id,
      notice: { outcome, session: row.session_id, issue: await issueOf(row.account_id, { issueId: row.issue_id, createdAt: row.created_at }, { tx }), run: row.id, at: at.toISOString(), computer, detail, quiet, ...(says && { says }) },
    }, { tx })
  }

  async function issueOf(accountId: AccountId, run: { issueId: string | null; createdAt: string | Date }, { tx }: { tx?: Tx } = {}): Promise<string | null> {
    const refs = run.issueId === null ? [] : await records.closedRefs(accountId, [{ id: run.issueId, at: new Date(run.createdAt) }], { ...(tx && { tx }) })
    return refs.some(({ again }) => again) ? null : run.issueId
  }

  async function tellStopped(tx: Tx, row: RunRow): Promise<void> {
    if (row.work || row.turn || row.reason === WITHDRAWN) return
    await platform.outbox.add(tx, RUN_STOPPED_TOPIC, row.id, { runId: row.id, accountId: row.account_id, sessionId: row.session_id } satisfies RunStopped)
  }

  const showLine = (tx: Tx, { account_id: accountId, session_id: session }: Pick<RunRow, 'account_id' | 'session_id'>) => lineIn(records, platform)(tx, accountId, session)

  const holdWorkspace = (tx: Tx, { account_id: accountId }: Pick<RunRow, 'account_id'>) => records.mutate(accountId, ORIGIN, [], { tx })

  async function settle(tx: Tx, row: RunRow, announce = true, isHeld = false) {
    unreadSince.delete(row.id)
    preparations.delete(row.id)
    oldHubs.delete(row.id)
    if (row.turn) return endTurn(tx, row, row.turn)
    if (!row.work) {
      if (!isHeld) await holdWorkspace(tx, row)
      if (await noList(tx, platform, [row.id])) await showLine(tx, row)
    }
    if (row.reason === NOT_HERE.reason && row.work?.action === 'build') {
      const previous = await one(tx, `select ${COLUMNS} from runs_runs where account_id = $1 and session_id = $2 and moving->>'state' = 'moved' and moving->>'next' = $3 for update`, [row.account_id, row.session_id, row.id])
      if (previous?.moving) {
        previous.moving = closeMove(previous.moving, 'refused', { text: NOT_HERE.error })
        delete previous.moving.next
        await show(tx, previous, true)
      }
    }
    if (!announce) stopsMove(row)
    if (row.moving && afterEnd(row, row.work ? '' : writtenIn([], await turnTextBefore(tx, row.id, row.last_seq)))) {
      if (row.work) await rules.grants?.end(tx, row.id)
      await show(tx, row, true)
      if (row.claimed_by) await wake.notify(tx, row.account_id)
      return platform.outbox.add(tx, row.work ? BUILD_MOVE_TOPIC : MOVE_TOPIC, row.id, { accountId: row.account_id, runId: row.id } satisfies MoveAsked)
    }
    if (row.state === 'stopped') await tellStopped(tx, row)
    await show(tx, row, true)
    await search.put(tx, row)
    if (row.claimed_by && platform.config.router) await wake.notify(tx, row.account_id)
    const issue = row.state === 'done' ? await issueOf(row.account_id, { issueId: row.issue_id, createdAt: row.created_at }, { tx }) : null
    if (issue) {
      await records.addActivity(row.account_id, ORIGIN, {
        mutationId: `runs:${row.id}:activity`,
        id: `act-${row.id}`,
        entry: {
          issue,
          kind: 'comment',
          who: 'legan',
          text: row.result_text?.trim() ? row.result_text : 'Done.',
          at: (row.ended_at ?? row.created_at).toISOString(),
          replies: [],
          attach: shownFiles(row).filter(f => !takenBack(row, f)).map(f => ({ fileId: f.fileId, path: f.path, name: f.path.split('/').at(-1) ?? f.path })),
          session: row.session_id,
          run: row.id,
        },
      }, { tx })
    }
    const kin = await kinOf(tx, row)
    const isQuietEnd = kin === 'main' && (row.state === 'done' || (row.written_by?.by === 'legan' && row.reason === 'plan_limit'))
    if (announce && !isQuietEnd) await notice(tx, row, 'inbox')
    if (row.work) await rules.grants?.end(tx, row.id)
    else for (const topic of SETTLED_TOPICS) await platform.outbox.add(tx, topic, row.id, settledOf(row))
    if (kin) await addLook(tx, row)
    if (!row.work) await lineAfter(tx, platform, lineIn(records, platform), row, rules.brings?.unreadAfter(row.session_id, row) ?? null)
    logFor(row).info('runs.settled', { state: row.state, events: row.last_seq, files: row.result_files.length, ...(row.reason && { reason: row.reason }) })
  }

  async function showNew(tx: Tx, row: RunRow, input: NewAsk, live: boolean) {
    if (!isQuiet(row.work)) {
      await records.mutate(row.account_id, ORIGIN, hasSession(row.work) ? [] : [shownRun(row)], { tx })
      if (hasSession(row.work)) await showSession(tx, row, { before: [newSession(row, input, live), shownRun(row)], asked: askedIn(row, input) })
    }
    await search.put(tx, row)
    await tellWork(tx, row)
  }


  async function attachedBefore(accountId: AccountId, sessionId: string, runIds: readonly RunId[]): Promise<boolean> {
    const { rowCount } = await db.query("select 1 from runs_sessions, jsonb_array_elements(activities) as said where account_id = $1 and session_id = $2 and said ->> 'type' = 'prompt' and said ->> 'runId' = any($3) and jsonb_array_length(coalesce(said -> 'files', '[]')) > 0 limit 1", [accountId, sessionId, runIds])
    return !!rowCount
  }

  async function runsBefore(accountId: AccountId, sessionId: string, { last = null, afresh = false }: { last?: RunId | null; afresh?: boolean } = {}) {
    const { rows } = await db.query<Pick<RunRow, 'id' | 'without' | 'created_at' | 'sources' | 'project_id' | 'factory' | 'mode' | 'state' | 'note' | 'issue_id' | 'document_id' | 'chosen' | 'started_by' | 'stop_requested_at' | 'reason' | 'read_runs'> & Based & { moved: boolean; last_seq: number; began: boolean; never: boolean; inputs: RunFile[] | null; marked: boolean; kinds: NotedKinds | null; given: string[] | null; carried: boolean; written: boolean; said: boolean }>(`select id, coalesce(moving->>'state' in ('moved', 'refused'), false) as moved, last_seq, kinds, without, coalesce(quote @> '[{"carried":true}]', false) as carried, coalesce(jsonb_path_exists(quote, '$[*].wrote'), false) as written, ${AGENT_SAID} is true as said, ${NEVER_BEGAN} as never, ${BEGAN} as began, used_web is true as marked, chosen, ${STARTER}, stop_requested_at, reason, created_at, sources, project_id, factory, case when $4 and mode = 'work' then null else mode end as mode, state, note, issue_id, document_id, given, read_runs, repeats, agreed, agreed_from, agent_session_id, resume_session_id, case when mode is null or $4 then inputs end as inputs from runs_runs where account_id = $1 and session_id = $2 and ($3::text is null or n <= (select n from runs_runs where id = $3)) order by n`, [accountId, sessionId, last, afresh])
    return rows
  }

  async function sessionContext(accountId: AccountId, input: About) {
    const { rewrite } = input
    const history = await runsBefore(accountId, input.sessionId, { last: rewrite?.row.id ?? null })
    const rows = rewrite ? history.slice(0, -1) : history
    const access = (rows.length || input.documentId || input.sources.length) && await accounts.isShared(db, accountId) ? await db.tx(async tx => {
      await tx.query('set transaction isolation level repeatable read, read only')
      const ids = input.documentId ? [input.documentId, ...input.sources] : input.sources
      return readableRuns(tx, { workspace: accountId, person: input.startedBy }, new Set(rows.map(row => row.id)), ids)
    }) : null
    const omitted = new Set(rows.at(-1)?.without)
    const cutoff = access ? rows.findLastIndex(row => omitted.has(row.id) || !access.allowed.has(row.id)) + 1 : 0
    const kinds = new Map<string, SourceKind[]>()
    const visible = (id: string, open: readonly SourceKind[]) => {
      if (access && open.length) kinds.set(id, [...new Set([...(kinds.get(id) ?? []), ...open])])
      return !access || open.length > 0
    }
    const stillOpen = (id: string, as: readonly SourceKind[] = ANY_SOURCE) => (access?.open(id, ...as) ? as.filter(kind => access.open(id, kind)) : [])
    const own = rewrite?.row.kinds ?? rows.find(row => row.id === input.previous)?.kinds
    const earlier = rows.flatMap(row => row.sources.filter(id => id !== input.issueId && id !== input.documentId && visible(id, stillOpen(id, readAsIn(row.kinds, id)))))
    const sources = input.sources.filter(id => visible(id, own?.[id] ? stillOpen(id, readAsIn(own, id)) : ANY_SOURCE.filter(kind => access?.open(id, kind))))
    const documentId = input.documentId && access && !access.open(input.documentId, 'documents') ? null : input.documentId
    const last = input.previous ? rows.find(row => row.id === input.previous) : rows.at(-1)
    const factory = input.factory ?? last?.factory ?? null
    const all = [...new Set([...earlier, ...sources])]
    const sourceIds = rewrite ? all.filter(id => !rewrite.removed.includes(id) && (rewrite.row.given?.includes(id) ?? true)) : all
    const projectId = input.projectId ?? (input.previous || factory ? last?.project_id : null) ?? null
    return { sources, documentId, sourceIds, kinds, projectId: projectId && input.left?.has(projectId) ? null : projectId, factory, earlier: rows, cutoff }
  }

  async function readRecords(accountId: AccountId, input: About, projectOfSession: string | null, sourceIds: string[], kinds: ReadonlyMap<string, readonly SourceKind[]>): Promise<WorkspaceRecord[]> {
    const get = (collection: string, id: string | null) => (id ? records.get(accountId, collection, id) : Promise.resolve(null))
    const issue = await get('issues', input.issueId)
    const projectId = (typeof issue?.data?.['project'] === 'string' ? issue.data['project'] : null) || projectOfSession
    const sources = (collection: SourceKind) => {
      const ids = sourceIds.filter(id => kinds.get(id)?.includes(collection) ?? true)
      return ids.length > 1 ? records.list(accountId, collection, { ids }) : Promise.all(ids.map(id => get(collection, id)))
    }
    const [document, project, documents, issues] = await Promise.all([
      get('documents', input.documentId),
      get('projects', projectId),
      sources('documents'),
      sources('issues'),
    ])
    return [issue, document, project, ...documents, ...issues].filter((r): r is WorkspaceRecord => r !== null)
  }

  async function originsOf(accountId: AccountId, inputs: readonly RunFile[]): Promise<Map<FileId, FileOrigin>> {
    const ids = [...new Set(inputs.map(f => f.fileId))]
    return new Map((await stored.origins(accountId, ids)).map(origin => [origin.id, origin]))
  }

  async function sameMarks(accountId: AccountId, judged: ReadonlyMap<FileId, FileOrigin>): Promise<boolean> {
    const now = await stored.origins(accountId, [...judged.keys()])
    return now.length === judged.size && now.every(({ id, outside }) => judged.get(id)?.outside === outside)
  }

  async function withText(accountId: AccountId, inputs: readonly RunFile[], isLast = false): Promise<{ inputs: RunFile[]; damaged: string[]; cutShort: string[] }> {
    const taken = new Set(inputs.map(f => f.path))
    const isCopy = ({ path }: RunFile) => path.endsWith('.txt') && taken.has(path.slice(0, -4))
    const ready = inputs.length > 1 ? await stored.readyUploads(accountId, inputs.map(input => input.fileId)) : null
    const first = await stored.firstRead(accountId, inputs.flatMap(input => (ready?.has(input.fileId) ? [] : input.fileId)))
    const asked = await Promise.all(inputs.map(async input => ({
      input,
      known: ready?.get(input.fileId) ?? await stored.meta(accountId, input.fileId),
    })))
    const added: RunFile[] = []
    const sent: RunFile[] = []
    const damaged: string[] = []
    const cutShort: string[] = []
    for (const { input, known } of asked) {
      const copy = isCopy(input)
      const { text: _was, sha256: _sha, size: _size, ...file } = input
      const path = `${input.path}.txt`
      const isCopied = !!known && !copy && !taken.has(path) && READ_AS_TEXT.has(known.kind)
      const isRead = isCopied && known.text.status === 'ok'
      const text = isRead ? await stored.text(accountId, input.fileId) : null
      const meta = isRead && !text ? null : known
      const bytes = meta ? { sha256: meta.sha256, size: meta.size } : {}
      const status = text?.status ?? meta?.text.status
      const shown = status !== 'waiting' ? status : isCopied ? (first.get(input.fileId) && !isLast ? 'waiting' : 'unread') : undefined
      sent.push({ ...file, ...bytes, ...(shown && !copy && { text: shown }) })
      const read = text ?? meta?.text
      if (read?.damaged && read.status !== 'failed') damaged.push(input.path)
      if (read?.truncated) cutShort.push(input.path)
      if (!meta || !isCopied || text?.status !== 'ok') continue
      const body = new TextEncoder().encode(text.lines.map(textLine).join('\n') + '\n')
      const outside = meta.source === 'upload' ? null : ((await stored.origins(accountId, [input.fileId]))[0]?.outside ?? meta.outside)
      const ref = await stored.put(accountId, { name: `${meta.name}.txt`, body, source: 'export', outside, idempotencyKey: `runs:text:${input.fileId}` })
      taken.add(path)
      added.push({ fileId: ref.id, path, sha256: ref.sha256, size: ref.size, ...(input.broughtBy && { broughtBy: input.broughtBy }), ...(input.project && { project: true }), ...(input.textLater && { textLater: true, textFrom: input.textFrom }) })
    }
    return { inputs: [...sent, ...added], damaged, cutShort }
  }

  type Earlier = Awaited<ReturnType<typeof sessionContext>>['earlier']

  async function loadOutsideMap(accountId: AccountId, collection: 'issues' | 'documents', ids: readonly string[], fields: readonly string[]): Promise<Map<string, Found>> {
    const unique = [...new Set(ids)]
    if (!unique.length) return new Map()
    const list = await records.list(accountId, collection, { ids: unique, fields })
    return new Map(list.map(row => [row.id, row.data]))
  }

  async function anyOutside(ids: readonly string[], look: (id: string) => Promise<Found[]>): Promise<boolean> {
    const judged = await Promise.all([...new Set(ids)].map(async id => {
      const found = (await look(id)).filter(data => data !== null)
      return !found.length || found.some(data => records.isOutside(data))
    }))
    return judged.includes(true)
  }

  async function mayUseWeb({ reader, sessionId, now, earlier, barred, isSaidNow, ids, arrived }: WebAsk, tx?: Tx): Promise<boolean> {
    const { workspace } = reader
    const read = async (collection: string, id: unknown) => (typeof id === 'string' ? await records.get<string>(workspace, collection, id, tx ? { tx } : {}) : null)
    const issue = await read('issues', now.issue_id)
    const document = await read('documents', now.document_id)
    const around = await read('projects', document?.data?.['project'])
    const carried: WorkspaceRecord[] = []
    const held = sessionId ? await carriedIn(tx ?? db, workspace, sessionId) : { ids: [], files: [], runs: [], agentWords: null }
    const asked = [...new Set([...ids, ...held.ids, now.issue_id, now.document_id, now.project_id, issue?.data?.['project'], issue?.data?.['document']].filter(id => typeof id === 'string'))]
    for (const collection of ['issues', 'documents', 'projects']) carried.push(...await records.list<string>(workspace, collection, { ids: asked, fields: ['outside', 'source', 'agentWords'], ...(tx && { tx }) }))
    const marked = (list: readonly (WorkspaceRecord | null)[]) => list.flatMap(record => (record?.data ? [{ id: record.id, outside: records.isOutside(record.data), agentWords: record.data['agentWords'] }] : []))
    const said = { id: '', outside: false, agentWords: isSaidNow ? clock.now().toISOString() : held.agentWords }
    const all = [...marked(carried), said]
    const words = all.map(({ id, agentWords }) => ({ id, agentWords }))
    if (now.issue_id) return !barred && records.allowedWeb(reader, issue?.data?.['web'], words)
    const place = marked([document, around])
    const isOnlyAbout = !!document?.data && !document.data['issue'] && [...earlier, now].every(run => !run.issue_id && run.document_id === document.id && (!run.project_id || run.project_id === around?.id))
    if (!barred && isOnlyAbout && place.some(item => item.outside) && records.allowedWeb(reader, document?.data?.['web'], [...place, ...words])) return true
    const chat = await read(SESSIONS_COLLECTION, sessionId)
    if (!chat?.data?.['web']) return false
    const files = held.files.length ? (await stored.origins(workspace, held.files, tx ? { tx } : {})).flatMap(file => (file.outside ? [file.id] : [])) : []
    return records.allowedWeb(reader, chat.data['web'], [...all, ...[...arrived, ...held.runs, ...files].map(id => ({ id, outside: true }))])
  }

  const isAllowedInNewChat = (reader: Reader, documentId: string | null, tx?: Tx): Promise<boolean> | false =>
    !!documentId && mayUseWeb({ reader, sessionId: null, now: { issue_id: null, document_id: documentId, project_id: null }, earlier: [], barred: false, isSaidNow: false, ids: [], arrived: [] }, tx)

  const allowWeb: Store['allowWeb'] = (reader, sessionId, { requestId, allowed }) => db.tx(async tx => {
    const { workspace, person } = reader
    await lockSession(tx, workspace, sessionId)
    const latest = await latestOf(tx, workspace, sessionId)
    const chat = await records.get(workspace, SESSIONS_COLLECTION, sessionId, { tx })
    if (!latest || !chat?.data || latest.started_by !== person || latest.turn || latest.work || latest.factory || latest.mode === 'chat' || await sourceClosed(tx, latest)) throw notFound()
    if (latest.issue_id) throw new HttpError(409, 'issue_decides', 'Allow the web on the issue of this chat.')
    const { ids, files, runs } = await carriedIn(tx, workspace, sessionId)
    const outside: string[] = []
    for (const collection of ['issues', 'documents', 'projects']) {
      const list = await records.list<string>(workspace, collection, { ids: [...ids, ...documentsOf(chat.data)], fields: ['outside', 'source'], tx })
      outside.push(...list.flatMap(({ id, data }) => (data && records.isOutside(data) ? [id] : [])))
    }
    if (allowed && !chat.data['outside'] && !outside.length) throw new HttpError(409, 'not_outside', 'Legan can already use the web in this chat.')
    const key = records.replayKey(reader, requestId)
    const mutationId = person === workspace ? `runs:web:${key}` : `runs:web-person:${key.slice(key.indexOf(':') + 1)}`
    const web = allowed ? { by: person, at: clock.now().toISOString(), covers: [...new Set([...outside, ...files, ...runs])] } : null
    const [result] = await records.mutate(workspace, ORIGIN, [{ mutationId, collection: SESSIONS_COLLECTION, id: sessionId, op: 'patch', data: { web } }], { tx })
    if (result?.status === 'refused') throw new HttpError(409, result.reason, result.message)
  })

  const outsideFiles: Store['outsideFiles'] = async (accountId, files) => outsideAmong(files, await originsOf(accountId, files))

  async function markedOf(accountId: AccountId, { quoted = false, read, own, asked, before, projectFiles, held: heldText }: { quoted?: boolean; read: readonly WorkspaceRecord[]; own: readonly unknown[]; asked: readonly RunFile[]; before: Earlier; projectFiles: readonly RunFile[]; held?: HeldText | undefined }): Promise<{ outside: boolean; arrived: string[]; projectFiles: Set<string>; origins: ReadonlyMap<FileId, FileOrigin> }> {
    const held = before.flatMap(run => run.inputs ?? [])
    const documents = [...new Set([...asked, ...held].flatMap(f => f.document ?? []).concat(own.filter((id): id is string => typeof id === 'string')))]
    const older = before.filter(run => run.mode === null)
    const olderIssueIds = older.flatMap(run => run.issue_id ?? [])
    const olderSources = older.flatMap(run => run.sources)
    const olderGiven = older.flatMap(run => [run.document_id, ...(run.inputs ?? []).map(f => f.document)]).filter((id): id is string => typeof id === 'string')
    const [origins, issuesMap] = await Promise.all([
      originsOf(accountId, [...asked, ...held, ...projectFiles]),
      loadOutsideMap(accountId, 'issues', [...olderIssueIds, ...olderSources], ['outside', 'source', 'document']),
    ])
    const linkedDocs = olderIssueIds.flatMap(id => {
      const doc = issuesMap.get(id)?.['document']
      return typeof doc === 'string' ? [doc] : []
    })
    const docsMap = await loadOutsideMap(accountId, 'documents', [...documents, ...olderGiven, ...olderSources, ...linkedDocs], ['outside', 'source'])
    const cleanMemo = new Map<string, Promise<boolean>>()
    const heldDoc = async (id: string): Promise<Found> => {
      const data = docsMap.get(id) ?? null
      if (!data || !heldText) return data
      let check = cleanMemo.get(id)
      if (!check) {
        check = heldText.clean(id)
        cleanMemo.set(id, check)
      }
      return { ...data, outside: !(await check) }
    }
    const [given, olderMarked] = await Promise.all([
      Promise.all(documents.map(heldDoc)),
      Promise.all([
        anyOutside(olderIssueIds, async id => {
          const issue = issuesMap.get(id) ?? null
          return [issue, issue && typeof issue['document'] === 'string' ? await heldDoc(issue['document']) : null]
        }),
        anyOutside(olderGiven, async id => [await heldDoc(id)]),
        anyOutside(olderSources, async id => [await heldDoc(id), issuesMap.get(id) ?? null]),
      ]),
    ])
    const olderOut = olderMarked.includes(true)
    const inProject = new Set<string>(projectFiles.map(f => f.fileId))
    const arrived = asked.flatMap(file => (isOutsideFile(file, asked, origins, inProject) ? [file.document ?? file.fileId] : []))
    const outside = quoted || olderOut || [...read.map(record => record.data), ...given].some(data => data && records.isOutside(data))
      || before.some(run => run.mode === 'outside')
      || arrived.length > 0 || held.some(file => isOutsideFile(file, held, origins, inProject))
    return { outside, arrived, projectFiles: outsideAmong(projectFiles, origins), origins }
  }

  const usedWeb: Store['usedWeb'] = async (accountId, runIds) => {
    const { rows } = await db.query<Pick<RunRow, 'id' | 'used_web'>>(
      `select r.id, case when bool_or(e.used_web) then true when bool_and(e.used_web is not null) then false end as used_web
       from runs_runs r join runs_runs e on e.account_id = r.account_id and e.session_id = r.session_id and e.n <= r.n and (e.id = r.id or e.claimed_by is not null)
       where r.account_id = $1 and r.id = any($2) group by r.id`,
      [accountId, runIds],
    )
    return new Map(rows.map(row => [row.id, row.used_web]))
  }

  async function wroteOutside(accountId: AccountId, runId: RunId, { afresh = false, held }: { afresh?: boolean; held?: HeldText } = {}): Promise<boolean> {
    const run = await find(accountId, runId)
    if (!run) return true
    if (run.mode && !(afresh && run.mode === 'work')) return run.mode !== 'work'
    const rows = await runsBefore(accountId, run.session_id, { last: runId, afresh })
    const earlier = held ? [] : rows
    if (held) for (const row of rows) earlier.push({ ...row, inputs: await held.named(row.id, row.inputs ?? []) })
    const issue = run.issue_id ? await records.get(accountId, 'issues', run.issue_id) : null
    const projectId = (typeof issue?.data?.['project'] === 'string' ? issue.data['project'] : null) ?? run.project_id
    const project = projectId ? await records.get(accountId, 'projects', projectId) : null
    const { projectFiles } = readContext(project ? [project] : [], { issueId: null, documentId: null, projectId, sourceIds: [] })
    return (await markedOf(accountId, { read: [], own: [], asked: [], before: earlier, projectFiles, held })).outside
  }

  const cleanSessions: Store['cleanSessions'] = async (accountId, sessionIds, { tx } = {}) => {
    if (!sessionIds.length) return new Set()
    const { rows } = await (tx ?? db).query<Pick<RunRow, 'id' | 'session_id' | 'mode' | 'factory'> & { has_file: boolean }>("select id, session_id, mode, factory, exists (select 1 from jsonb_array_elements(inputs) i where not i ? 'document') as has_file from runs_runs where account_id = $1 and session_id = any($2) order by n", [accountId, [...new Set(sessionIds)]])
    return new Set([...Map.groupBy(rows, run => run.session_id)].flatMap(([id, runs]) => (cleanRuns(runs).size === runs.length && !runs.some(run => run.has_file) ? [id] : [])))
  }

  type Given = Pick<RunRow, 'started_by' | 'project_id' | 'issue_id' | 'id' | 'session_id' | 'created_at' | 'without' | 'document_id' | 'read_runs' | 'work' | 'factory'> & { n: string; saw_chats: boolean; isAsk: boolean; given: string[]; named: string[]; documents: string[]; sources: string[]; kinds: NotedKinds | null; read: string[]; files: string[] }

  const handedTo = async (accountId: AccountId, runIds: readonly RunId[], tx: Queryable = db) => {
    const out: Awaited<ReturnType<(typeof rules.handed)[number]>> = []
    for (const provider of rules.handed) out.push(...(await provider(accountId, runIds, tx)))
    return out
  }

  async function givenIn(accountId: AccountId, runIds: readonly string[], tx: Queryable = db): Promise<Given[]> {
    if (!runIds.length) return []
    const { rows } = await tx.query<Given>(
      `select id, session_id, n, created_at, without, document_id, read_runs, saw_chats, ask is not null as "isAsk", ${STARTER}, project_id, issue_id, work, factory, array(select input ->> 'fileId' from jsonb_array_elements(inputs) as input) as files, coalesce(given, named) as given, named, documents, sources, kinds
       from runs_runs cross join lateral (select array(
         select document_id where document_id is not null and (given is null or document_id = any(given))
         union select input ->> 'document' from jsonb_array_elements(inputs) as input where input ->> 'document' is not null
         union select place ->> 'document' from jsonb_array_elements(quote) as place where place ->> 'document' is not null
       ) as documents) as pages cross join lateral (select array(
         select issue_id where issue_id is not null union select unnest(documents) union select jsonb_array_elements_text(sources)
       ) as named) as directly where account_id = $1 and session_id in (select session_id from runs_runs where account_id = $1 and id = any($2)) order by n`,
      [accountId, [...new Set(runIds)]],
    )
    const also = Map.groupBy(await handedTo(accountId, rows.map(({ id }) => id), tx), ({ run }) => run)
    return rows.map(row => {
      const handed = (also.get(row.id) ?? []).map(({ id }) => id)
      return { ...row, read: [...row.named, ...handed], given: [...new Set([...row.given, ...handed])], kinds: handed.length ? { ...Object.fromEntries(handed.map(id => [id, ['documents' as const]])), ...row.kinds } : row.kinds }
    })
  }

  type Behind = Given & { behind: readonly string[] }

  async function withBehind(accountId: AccountId, runIds: readonly string[], tx: Queryable): Promise<Behind[]> {
    const rows: Behind[] = []
    const asked = new Set<string>()
    for (let next = [...runIds]; next.length;) {
      for (const id of next) asked.add(id)
      const held = new Set(rows.map(({ id }) => id))
      const more = (await givenIn(accountId, next, tx)).filter(({ id }) => !held.has(id))
      const texts = Map.groupBy(await textsFrom(accountId, more.map(({ id }) => id), tx), ({ run }) => run)
      const found = more.map(row => ({ ...row, behind: (texts.get(row.id) ?? []).map(({ behind }) => behind) }))
      rows.push(...found)
      next = [...new Set(found.flatMap(row => row.behind))].filter(id => !asked.has(id))
    }
    return rows
  }

  function kindsOf(row: Given, id: string): readonly SourceKind[] {
    const noted = readAsIn(row.kinds, id)
    if (!noted && row.sources.includes(id)) return ANY_SOURCE
    const kinds = new Set<SourceKind>(noted)
    if (id === row.issue_id) kinds.add('issues')
    if (row.documents.includes(id)) kinds.add('documents')
    return kinds.size ? [...kinds] : ANY_SOURCE
  }

  async function readableRuns(tx: Tx, reader: Reader, ids: ReadonlySet<string>, extra: readonly string[] = [], editing?: string | null, within?: OpenSources) {
    const followed = within ? await withBehind(reader.workspace, [...ids], tx) : null
    const rows = followed ?? await givenIn(reader.workspace, [...ids], tx)
    const refs = rows.flatMap(row => [...row.given, ...row.named, ...(row.project_id ? [row.project_id] : [])])
    const open = await (within ?? records.openRunSources)(tx, reader, [...new Set([...refs, ...extra])])
    const sourceOpen = (row: Given, id: string) => open(id, ...kindsOf(row, id))
    const origins = editing && open(editing, 'documents') && rows.some(row => row.given.some(id => !sourceOpen(row, id)))
      ? new Set(await records.withOrigins(reader.workspace, [editing], { tx })) : null
    const hasPlace = (row: Given) => row.isAsk || row.project_id !== null || row.named.length > 0 || row.given.length > 0
    const sourcesOpen = (row: Given) =>
      (!within || (hasPlace(row) && (!row.saw_chats || row.read_runs.length > 0))) &&
      (row.project_id === null || open(row.project_id, 'projects')) &&
      (row.issue_id === null || open(row.issue_id, 'issues')) &&
      row.documents.every(id => open(id, 'documents')) &&
      row.named.every(id => sourceOpen(row, id)) &&
      row.given.every(id => sourceOpen(row, id) || (row.document_id === editing && origins?.has(id)))
    const factoryAccess = new Map<string, boolean>()
    for (const row of rows) {
      if (!row.factory && !row.work) continue
      const key = factoryPlaceKey(row)
      if (!factoryAccess.has(key)) factoryAccess.set(key, await factoryRunOpen(tx, reader, row))
    }
    const closed = (turn: Given) => !sourcesOpen(turn) || ((!!turn.work || !!turn.factory) && factoryAccess.get(factoryPlaceKey(turn)) === false)
    const behind = new Map(followed?.map(row => [row.id, row.behind]))
    const refused = followed ? turnsBefore(rows).reaching(closed, row => behind.get(row.id) ?? []) : null
    const isBehindShut = refused ? (id: string) => refused.has(id) : hasUpTo(rows, closed)
    const allowed = new Map<string, Given>(rows.flatMap(row => (ids.has(row.id) && !row.without.includes(row.id) && !isBehindShut(row.id) ? [[row.id, row] as const] : [])))
    return { allowed, open }
  }

  type AccessRow = Pick<RunRow, 'id' | 'account_id' | 'started_by' | 'issue_id' | 'document_id' | 'turn' | 'work' | 'factory' | 'project_id'>
  type Access = Awaited<ReturnType<Store['accessFor']>>

  async function openToStarter(tx: Tx, reader: Reader, rows: readonly AccessRow[], allowed: ReadonlyMap<string, Given>): Promise<ReadonlySet<string>> {
    const isOwnKind = (row: AccessRow) => !!(row.work || row.turn || row.factory) || allowed.has(row.id)
    const open = new Set<string>()
    for (const row of rows) {
      if (!isOwnKind(row) || (row.factory && !allowed.has(row.id))) continue
      if (!row.work || allowed.has(row.id) || await factoryRunOpen(tx, reader, row)) open.add(row.id)
    }
    const ofDocument = Map.groupBy(rows.filter(row => !isOwnKind(row) && row.document_id), row => row.document_id)
    for (const [document, waiting] of ofDocument) {
      const again = await readableRuns(tx, reader, new Set(waiting.map(({ id }) => id)), [], document)
      for (const id of again.allowed.keys()) open.add(id)
    }
    return open
  }

  async function accessesIn(tx: Tx, reader: Reader, runIds: readonly RunId[], issueOnly = false): Promise<ReadonlyMap<string, Access>> {
    const member = await accounts.membershipIn(tx, reader)
    if (!member || member.role === 'Guest' || !runIds.length) return new Map()
    const { workspace, person } = reader
    const { rows: all } = await tx.query<AccessRow>(
      `select id, account_id, ${STARTER}, issue_id, document_id, turn, work, factory, project_id from runs_runs where account_id = $1 and id = any($2)`,
      [workspace, runIds],
    )
    const rows = issueOnly ? all.filter(row => row.issue_id) : all
    const [own, others] = [rows.filter(row => row.started_by === person), rows.filter(row => row.started_by !== person && !row.turn && !row.work && !row.factory)]
    const isShared = await accounts.isShared(tx, workspace)
    const asked = [...(isShared ? own : []), ...others].map(({ id }) => id)
    const allowed = asked.length ? (await readableRuns(tx, reader, new Set(asked))).allowed : new Map<string, Given>()
    const started = isShared ? await openToStarter(tx, reader, own, allowed) : new Set(own.map(({ id }) => id))
    const behind = await filesBehind(tx, workspace, others.flatMap(({ id }) => (allowed.get(id)?.named.length ? [id] : [])))
    const files = [...new Set([...behind.values()].flat())]
    const open = files.length ? await stored.openIn(tx, reader, files) : new Set<FileId>()
    const accessOf = (id: RunId): Access => {
      const source = allowed.get(id)
      if (!source) return null
      if (!source.named.length) return 'state'
      return (behind.get(id) ?? []).every(file => open.has(file)) ? 'source' : null
    }
    return new Map([...own.map(({ id }) => [id, started.has(id) ? 'starter' : null] as const), ...others.map(({ id }) => [id, accessOf(id)] as const)])
  }

  const accessIn = async (tx: Tx, reader: Reader, runId: RunId, issueOnly?: boolean): Promise<Access> => (await accessesIn(tx, reader, [runId], issueOnly)).get(runId) ?? null

  const accessFor: Store['accessFor'] = (reader, runId, issueOnly, tx) => tx ? accessIn(tx, reader, runId, issueOnly) : db.tx(now => accessIn(now, reader, runId, issueOnly))

  const openRuns: Store['openRuns'] = async (tx, reader, ids) => {
    if (!(await accounts.isShared(tx, reader.workspace))) return new Set(ids)
    const member = await accounts.membershipIn(tx, reader)
    return !member || member.role === 'Guest' ? new Set() : new Set((await readableRuns(tx, reader, new Set(ids))).allowed.keys())
  }

  const openForConnection: Store['openForConnection'] = async (tx, reader, asked, within) => {
    const { rows: asks } = await tx.query<{ id: RunId }>('select id from runs_runs where account_id = $1 and id = any($2) and ask is not null', [reader.workspace, asked])
    const runIds = asked.filter(id => !asks.some(ask => ask.id === id))
    const isAlone = !(await accounts.isShared(tx, reader.workspace))
    const open = isAlone
      ? new Set<string>(reader.person === reader.workspace ? runIds : [])
      : new Set<string>([...(await accessesIn(tx, reader, runIds))].flatMap(([id, access]) => (access === 'starter' || access === 'source' ? [id] : [])))
    return within ? new Set((await readableRuns(tx, reader, open, [], null, within)).allowed.keys()) : open
  }

  const requireAccess = async (tx: Tx, reader: Reader, runId: RunId) => {
    if (await accounts.isShared(tx, reader.workspace) && !(await accessIn(tx, reader, runId))) throw notFound()
  }

  const noticeSources: Store['noticeSources'] = async (tx, reader, batch) => {
    const notices = batch.flatMap(row => {
      const run = row.data?.['run']
      return row.collection === 'inbox' && typeof run === 'string' && run ? [{ row, run }] : []
    })
    const runRows = batch.filter(row => row.collection === RUNS_COLLECTION)
    const sessionRows = batch.filter(row => row.collection === SESSIONS_COLLECTION)
    const bySession = sessionRows.length
      ? Map.groupBy(
          (await tx.query<{ id: RunId; session_id: string; started_by: AccountId }>(
            `select id, session_id, ${STARTER} from runs_runs where account_id = $1 and session_id = any($2)`,
            [reader.workspace, sessionRows.map(row => row.id)],
          )).rows,
          row => row.session_id,
        )
      : new Map<string, { id: RunId; session_id: string; started_by: AccountId }[]>()
    const ownSessionRuns = sessionRows.flatMap(row => {
      const sessionRuns = bySession.get(row.id) ?? []
      return sessionRuns.length && sessionRuns.every(item => item.started_by === reader.person) ? sessionRuns.map(item => item.id) : []
    })
    const ids = new Set<string>([
      ...notices.map(({ run }) => run),
      ...runRows.map(row => row.id),
      ...ownSessionRuns,
    ])
    if (!ids.size) return new Map()
    const { allowed } = await readableRuns(tx, reader, ids)
    const shown: WorkspaceRecord[] = [
      ...notices.filter(({ row, run }) => {
        const source = allowed.get(run)
        return source && source.started_by === reader.person && source.session_id === row.data?.['session'] && source.issue_id === row.data?.['issue']
      }).map(({ row }) => row),
      ...runRows.filter(row => allowed.get(row.id)?.started_by === reader.person),
      ...sessionRows.filter(row => {
        const sessionRuns = bySession.get(row.id) ?? []
        return sessionRuns.length > 0 && sessionRuns.every(item => item.started_by === reader.person && allowed.has(item.id))
      }),
    ]
    return new Map(shown.map(row => [row, { documents: [], allowWithoutDocuments: true }]))
  }

  const outsideNow = createOutsideNow(records, stored.origins, async (accountId, runIds, tx) => {
    const rows = await givenIn(accountId, runIds, tx)
    const turns = runIds.map(turnsBefore(rows).upTo)
    const behind = await behindRead(tx ?? db, accountId, turns.map(before => before.flatMap(turn => turn.read_runs)))
    return new Map(runIds.map((id, at) => [id, [
      ...turns[at]!.map(({ read, given, kinds, files, project_id }) => ({ read, files, given: given.filter(source => !isWatched(kinds, source)), projects: project_id ? [project_id] : [] })),
      { read: [], given: [], ...behind[at]! },
    ]]))
  })

  async function watchedIn(accountId: AccountId, runIds: readonly RunId[], tx?: Tx): Promise<ReadonlySet<string>> {
    if (!runIds.length) return new Set()
    const rows = await givenIn(accountId, runIds, tx)
    return onlyWatched(runIds.flatMap(turnsBefore(rows).upTo))
  }

  async function withoutWatched(accountId: AccountId, ids: readonly string[], watched: ReadonlySet<string>, tx?: Tx): Promise<ReadonlySet<string>> {
    if (!ids.some(id => watched.has(id))) return new Set()
    const had = new Set(await records.withOrigins(accountId, ids.filter(id => !watched.has(id)), tx ? { tx } : {}))
    return new Set((await records.withOrigins(accountId, ids, tx ? { tx } : {})).filter(id => !had.has(id)))
  }

  async function passedOn(accountId: AccountId, runIds: readonly RunId[], tx?: Tx): Promise<string[]> {
    if (!runIds.length) return []
    const ids = await givenTo(accountId, runIds, { ...(tx && { tx }) })
    const shut = new Set((await records.closedRefs(accountId, ids.map(id => ({ id, at: clock.now() })), { includeDeletedDocuments: true, ...(tx && { tx }) })).map(({ id }) => id))
    return ids.filter(id => !shut.has(id))
  }

  const startGivesLess = createStartGivesLess(outsideNow)
  const fromChat = createFromChat({ outsideNow, startGivesLess, passGiven })

  const mayRead: MayRead = async (tx, accountId, message, run) => {
    const { rows: [turn] } = await tx.query<{ id: RunId; model: string | null }>('select id, model from runs_runs where account_id = $1 and id = $2', [accountId, run])
    if (!turn || !rules.brings) throw new HttpError(409, 'not_ready', 'This message can’t be given now.')
    await rules.brings.mayRead(tx, accountId, message, turn)
  }

  const giving = (accountId: AccountId): Giving => ({
    adds: rules.addsInside,
    givesLess: (tx, run) => startGivesLess(tx, accountId, run),
    async costs(tx, run) {
      const { rows: [turn] } = await tx.query<{ source: string | null }>('select source from runs_runs where account_id = $1 and id = $2', [accountId, run])
      return await rules.costsOf(tx, accountId, turn?.source ?? null) === true
    },
    async may(tx, id) {
      const message = await messageOf(tx, accountId, id)
      if (!message?.run || message.from === null || message.writtenBy?.by !== 'agent') return false
      await mayRead(tx, accountId, message, message.run)
      return !!await fromChat.fits(tx, accountId, { turn: message.run, from: message.from, person: message.person, writer: message.writtenBy.run })
    },
    ended: (tx, id) => tellWriterOf(tx, platform, accountId, id),
    hold: tx => records.mutate(accountId, 'server:runs', [], { tx }),
    show: (tx, session) => lineIn(records, platform)(tx, accountId, session),
  })

  const givenTo: Store['givenTo'] = async (accountId, runIds, { tx, currentOnly } = {}) => {
    const asked = typeof runIds === 'string' ? [runIds] : runIds
    if (currentOnly) {
      const { rows } = await (tx ?? db).query<{ id: string }>('select distinct unnest(given) as id from runs_runs where account_id = $1 and id = any($2)', [accountId, asked])
      return rows.map(row => row.id)
    }
    const { upTo } = turnsBefore(await givenIn(accountId, asked, tx))
    return [...new Set(asked.flatMap(upTo).flatMap(({ given }) => given))]
  }

  async function readDeleted(accountId: AccountId, runs: readonly Pick<RunRow, 'id' | 'read_runs'>[], tx?: Tx): Promise<RunId[]> {
    const read = [...new Set(runs.flatMap(run => run.read_runs))]
    const ask = rules.deletedMessages
    if (!read.length || !ask) return []
    const deleted = tx ? await ask(tx, accountId, read) : await db.tx(own => ask(own, accountId, read))
    return runs.flatMap(run => (run.read_runs.some(id => deleted.has(id)) ? [run.id] : []))
  }

  async function closedRuns(accountId: AccountId, runIds: readonly string[], { asked = null, tx }: { asked?: string | null; tx?: Tx } = {}): Promise<ReadonlySet<string>> {
    const rows = await givenIn(accountId, runIds, tx)
    const onPage = new Set(asked === null ? [] : await records.withOrigins(accountId, [asked], { ...(tx && { tx }) }))
    const isOfPage = (row: Given, id: string): boolean => id === asked || (row.document_id === asked && onPage.has(id) && !row.named.includes(id))
    const refs = rows.flatMap(row => row.given.filter(id => !isOfPage(row, id)).map(id => ({ run: row.id, id, at: row.created_at })))
    const closed = new Set([...(await records.closedRefs(accountId, refs, { ...(tx && { tx }) })).map(({ run }) => run), ...await readDeleted(accountId, rows, tx)])
    const known = new Set<string>(rows.map(({ id }) => id))
    const isBehindClosed = hasUpTo(rows, ({ id }) => closed.has(id))
    return new Set(runIds.filter(id => !known.has(id) || isBehindClosed(id)))
  }

  async function refusedFor(accountId: AccountId, about: readonly { id: string | null; at: Date }[], tx?: Tx): Promise<typeof NOT_SHARED | null> {
    const closed = await records.closedRefs(accountId, about.flatMap(({ id, at }) => (id === null ? [] : [{ id, at }])), tx ? { tx } : {})
    if (!closed.length) return null
    return closed.some(({ gone }) => gone) ? DELETED : NOT_SHARED
  }

  async function readableIssue(accountId: AccountId, id: string, tx?: Tx) {
    const issue = await records.get(accountId, 'issues', id, tx ? { tx } : {})
    const refused = !issue?.data || issue.deleted ? DELETED : await refusedFor(accountId, [{ id, at: clock.now() }], tx)
    return { issue, refused }
  }

  async function refusedAgain(accountId: AccountId, { repeats, documentId, quote }: About): Promise<typeof NOT_SHARED | null> {
    const about = repeats ? [documentId, ...(quote ?? []).map(from => from.document)].filter(id => typeof id === 'string') : []
    const behind = about.length > 0 ? [...(await records.closedDocuments(accountId, about)).values()] : []
    return behind.length > 0 ? (await refusedFor(accountId, behind.flat().map(id => ({ id, at: clock.now() })))) ?? NOT_SHARED : null
  }

  async function groundlessOf(accountId: AccountId, earlier: Earlier): Promise<ReadonlySet<string>> {
    const ask = rules.standing
    const agreements = [...new Set(earlier.flatMap(run => agreementOf(run) ?? []))]
    if (!ask || !agreements.length) return new Set()
    return db.tx(async tx => {
      const stand = (ids: readonly RunId[]) => ask(tx, accountId, ids.map(id => ({ id, agreed: true })))
      if (await stand(agreements)) return new Set()
      if (agreements.length === 1) return basedOn(earlier, new Set(agreements))
      const gone = new Set<RunId>()
      for (const id of agreements) if (!(await stand([id]))) gone.add(id)
      return basedOn(earlier, gone)
    })
  }

  async function deniedSources(tx: Tx, accountId: AccountId, input: About, read: readonly WorkspaceRecord[] = []) {
    if (input.chosen !== 'by the person in the app') return null
    const reader = { workspace: accountId, person: input.startedBy }
    const member = await accounts.membershipIn(tx, reader)
    if (!member) return notFound()
    if (member.sole) return null
    const files = input.inputs.map(file => file.fileId)
    if (files.length) {
      const open = await stored.openIn(tx, reader, files)
      if (files.some(id => !open.has(id))) return new HttpError(404, 'file_not_found', 'One of the files is gone. Attach it again.')
    }
    const { issueId, projectId } = input
    const pages = (input.quote ?? []).flatMap(from => from.document ?? [])
    const ids = [issueId, projectId, ...pages, ...read.map(row => row.id)].filter(id => id !== null)
    const open = await records.openRunSources(tx, reader, [...new Set(ids)])
    if (issueId && !open(issueId, 'issues')) return notFound()
    if (projectId && !open(projectId, 'projects')) return notFound()
    if (pages.some(id => !open(id, 'documents'))) return notFound()
    if (read.some(row => !open(row.id, row.collection as 'documents' | 'issues' | 'projects'))) return notFound()
    return null
  }

  async function readBefore(accountId: AccountId, earlier: Earlier): Promise<boolean> {
    if (earlier.some(run => run.read_runs.length)) return true
    const ids = earlier.flatMap(run => [...run.given ?? [], ...(run.project_id ? [run.project_id] : [])])
    return ids.length > 0 && records.anyOutside(db, accountId, [...new Set(ids)])
  }

  async function gather(accountId: AccountId, sent: About) {
    const { sourceIds, kinds, projectId, factory, earlier, cutoff, sources, documentId } = await sessionContext(accountId, sent)
    const input = { ...sent, documentId, sources }
    const chat = input.chat || earlier.some(run => run.mode === 'chat')
    const [carried, writer, refused, again, issues, documents, found, talk] = await Promise.all([
      carriedBy(db, accountId, input.startedBy ?? accountId, input.carries, runIds => outsideNow(accountId, runIds)),
      writerOf(db, accountId, input.writtenBy),
      refusedFor(accountId, [{ id: input.issueId, at: clock.now() }, ...earlier.map(run => ({ id: run.issue_id, at: run.created_at }))]),
      refusedAgain(accountId, input),
      records.closedIssues(accountId, sourceIds, { onlyKnown: true }),
      records.closedDocuments(accountId, sourceIds.filter(id => id !== input.documentId)),
      chat ? [] : readRecords(accountId, input, projectId, sourceIds, kinds),
      chat || !earlier.length ? null : records.get(accountId, SESSIONS_COLLECTION, input.sessionId),
    ])
    const hidden = new Set([...issues, ...documents.keys(), ...(input.rewrite?.removed ?? [])])
    const present = new Set(found.filter(record => record.collection !== 'projects').map(record => record.id))
    const missing = sourceIds.filter(id => !present.has(id))
    const deleted = new Set(chat || !missing.length ? [] : await records.known(accountId, missing))
    const issue = found.find(record => record.collection === 'issues' && record.id === input.issueId && !hidden.has(record.id))?.data
    const reached = talk?.data ? documentsOf(talk.data) : []
    const asked = [...new Set([...found.flatMap(({ collection, id }) => (collection === 'documents' ? [id] : [])), ...reached, ...(typeof issue?.['document'] === 'string' ? [issue['document']] : [])])]
    const reader = { workspace: accountId, person: input.startedBy }
    const { open, denied } = input.chosen === 'by the person in the app' ? await db.tx(async tx => {
      await tx.query('set transaction isolation level repeatable read, read only')
      return { open: await records.openTo(reader, asked, { tx }), denied: await deniedSources(tx, accountId, input) }
    }) : { open: await records.openTo(reader, asked), denied: null }
    const read = found.filter(({ collection, id }) => collection === 'projects' || (!hidden.has(id) && (collection !== 'documents' || open.has(id))))
    const context = readContext(read, { issueId: input.issueId, documentId: input.documentId, projectId, sourceIds })
    const written = writer ?? input.quote?.find(place => place.wrote) ?? null
    const brought = [...(carried.outside ? input.carries ?? [] : []), ...(input.rewrite?.row.quote ?? []).flatMap(place => (place.carried && place.run) || [])]
    const byConnection = written?.wrote?.by === 'connection' && !!input.message
    const barred = brought.length > 0 || earlier.some(run => run.carried)
    const web = { reader, sessionId: earlier.length ? input.sessionId : null, now: { issue_id: input.issueId, document_id: input.documentId, project_id: projectId }, earlier, barred, isSaidNow: byConnection && !input.repeats && !input.rewrite, arrived: brought, ids: [...asked, ...read.map(({ id }) => id)] }
    const last = earlier.at(-1)
    const isJudged = chat || factory !== null || earlier.some(run => run.mode === 'outside')
    const hadOutside = !!last && (input.wasBrought || earlier.some(run => run.written) || (!isJudged && await readBefore(accountId, earlier))) && (await outsideNow(accountId, [last.id])).size > 0
    const isOutside = !!written && (input.messageCarries ? await carriedBy(db, accountId, input.startedBy ?? accountId, input.messageCarries, runIds => outsideNow(accountId, runIds)) : carried).outside
    const document = found.find(record => record.collection === 'documents' && record.id === input.documentId)?.data
    const isAnswered = [issue, document, talk?.data].some(data => data?.['web'])
    return {
      carried, hadOutside: hadOutside || byConnection, barred, isOnIssue: !!issue && !barred && (records.isOutside(issue) || !(byConnection || earlier.some(run => run.said))), web, isAnswered, written, wroteOutside: isOutside, denied, documentId, sources, kinds, refused: refused ?? again, cutoff,
      given: sourceIds.filter(id => !hidden.has(id) && !deleted.has(id)), leftOut: sourceIds.filter(id => hidden.has(id)).length, factory, earlier, chat, read, context, reached: reached.filter(id => open.has(id)),
      issue: issue && typeof issue['document'] === 'string' && !open.has(issue['document']) ? { ...issue, document: null } : issue,
    }
  }

  async function judge(accountId: AccountId, { carried, hadOutside, factory, earlier, chat, read, context, reached, issue, web, isAnswered }: Awaited<ReturnType<typeof gather>>, asked: readonly RunFile[], pages: Awaited<ReturnType<typeof quotedPages>>, quoted = false) {
    const marked = await markedOf(accountId, { quoted: quoted || pages.outside || carried.outside || hadOutside, read, own: [issue?.['document'], ...reached], asked, before: earlier, projectFiles: context.projectFiles })
    const isAllowed = (tx?: Tx) => mayUseWeb({ ...web, ids: [...web.ids, ...pages.ids, ...asked.flatMap(file => file.document ?? [])], arrived: [...web.arrived, ...marked.arrived] }, tx)
    const allowed = !chat && !factory && isAnswered && marked.outside && await isAllowed()
    return { marked, isAllowed, reach: reachOf({ chat, factory: factory !== null, outside: marked.outside, allowed }) }
  }

  async function quotedPages(accountId: AccountId, from: readonly QuoteSource[]) {
    const pages = [...new Set(from.flatMap(({ document }) => document ?? []))]
    const read = (pages.length ? await records.list(accountId, 'documents', { ids: pages, fields: ['source', 'outside'] }) : []).flatMap(record => (record?.data ? [{ id: record.id, rev: record.rev, outside: records.isOutside(record.data) }] : []))
    return { read, ids: read.map(({ id }) => id), outside: read.some(({ outside }) => outside) }
  }

  async function wouldReach(accountId: AccountId, { kind, latest, carries, quote = [], issueId, documentId, projectId, sources = [], inputs = [], startedBy, chosen }: Omit<ResolveAsk, 'sessionId'> & { latest: RunRow | null; startedBy: AccountId }) {
    const about: About = {
      sessionId: latest?.session_id ?? '', issueId: issueId ?? latest?.issue_id ?? null, documentId: documentId ?? latest?.document_id ?? null, projectId: projectId ?? null,
      ...(carries && { carries }), sources, inputs, chosen, quote, previous: latest?.id ?? null, factory: kind === 'factory_chat' ? { record: null } : null, chat: kind === 'thread', startedBy,
      wasBrought: !!latest && await rules.brings?.concerns(db, accountId, latest.session_id) === 'main',
    }
    const asked = await withQuoted(db, accountId, about)
    const [gathered, pages] = await Promise.all([gather(accountId, asked), quotedPages(accountId, quote)])
    if (gathered.denied) throw gathered.denied
    return { refused: gathered.refused, factory: gathered.factory, ...(await judge(accountId, gathered, inputs, pages)) }
  }

  async function stillToDo(tx: Tx, run: RunRow, reply = false): Promise<void> {
    if (!ENDED_UNDONE.has(run.state)) throw movedOn()
    if (!run.issue_id) return
    const issue = await records.issue(run.account_id, run.issue_id, { tx })
    if (!issue || ITEM_CLOSED.has(String(issue.status))) throw movedOn()
    if (reply) return
    const newer = await tx.query('select 1 from runs_runs where account_id = $1 and issue_id = $2 and turn is null and n > (select n from runs_runs where id = $3) and not (state = any($4)) limit 1', [run.account_id, run.issue_id, run.id, [...ENDED_UNDONE]])
    if (newer.rowCount) throw superseded()
  }

  const queue = (accountId: AccountId, input: QueueInput): Promise<RunView> => {
    const projects: StartProjects = { there: new Set(input.hadProject ? [input.hadProject] : []), gone: new Set() }
    return rules.brings ? bringing(input.writtenBy?.by === 'legan', how => retryRun(() => queueOnce(accountId, input, projects, how))) : retryRun(() => queueOnce(accountId, input, projects))
  }

  async function withdraw(tx: Tx, row: RunRow): Promise<'news'> {
    Object.assign(row, { state: 'stopped', reason: WITHDRAWN, ended_at: clock.now(), queued_reason: null, queued_cause: null })
    await dropFreshPrompt(tx, row)
    await settle(tx, row, false)
    return 'news'
  }

  async function whereNow(accountId: AccountId, { startedBy, pick, machineId, previous }: QueueInput, computers: readonly Computer[]): Promise<Pick<QueueInput, 'pick' | 'machineId'>> {
    const follow = <T extends { machine?: string | null; source?: string | null }>(asked: T) => machines.followed(db, accountId, startedBy, asked, computers)
    return { pick: pick && await follow(pick), machineId: previous ? machineId : (await follow({ machine: machineId })).machine }
  }

  async function earlierFiles(tx: Tx, run: { accountId: AccountId; sessionId: string; before: RunId | null; after?: RunId; inputs: readonly RunFile[]; without: readonly string[]; overflow?: () => void }, origins = new Map<RunFile, RunId>()): Promise<RunFile[]> {
    const { rows } = await tx.query<{ id: RunId; state: RunState; began: boolean; result_files: RunFile[]; inputs: RunFile[] }>(
      `select id, state, ${BEGAN} as began, result_files, inputs from runs_runs where account_id = $1 and session_id = $2 and id <> all($4) and ($3::text is null or n < (select n from runs_runs where id = $3))
         and ($5::text is null or n > (select n from runs_runs where id = $5)) order by n desc`,
      [run.accountId, run.sessionId, run.before, run.without, run.after ?? null],
    )
    const found = new Map<string, RunFile>()
    const given = new Set(run.inputs.map(f => f.path))
    for (const row of rows) {
      const handed = documentPaths(row.inputs)
      const here = new Set([...row.result_files, ...row.inputs].map(file => file.path))
      const isOfAnother = ({ path, textLater }: RunFile): boolean => {
        const original = path.endsWith('.txt') ? path.slice(0, -4) : ''
        const newer = found.get(original)
        return (textLater || here.has(original)) && (given.has(original) || (!!newer && origins.get(newer) !== row.id))
      }
      for (const file of [...row.result_files, ...row.inputs]) {
        if (isOfAnother(file)) continue
        if (file.broughtBy && row.state !== 'done' && row.state !== 'waiting_input' && row.state !== 'lost') continue
        if (file.textLater && (!row.began || !file.textFrom || run.without.includes(file.textFrom))) continue
        if (handed.has(file.path) || file.document || file.aside || given.has(file.path) || found.has(file.path)) continue
        found.set(file.path, file)
        origins.set(file, row.id)
      }
    }
    const files = [...found.values()].slice(0, MOVED_FILES)
    if (found.size > MOVED_FILES) run.overflow?.()
    const { deletedMessages } = rules
    if (!deletedMessages) return files
    const source = (file: RunFile) => file.textFrom ?? origins.get(file)!
    const candidates = files.filter(file => file.textLater || (!file.project && notRead(file)))
    if (!candidates.length) return files
    const reading = await stored.firstRead(run.accountId, candidates.filter(notRead).map(file => file.fileId), tx)
    const check = candidates.filter(file => !reading.has(file.fileId))
    if (!check.length) return files
    const deleted = await deletedMessages(tx, run.accountId, [...new Set(check.map(source))])
    return files.filter(file => !deleted.has(source(file)) || (!file.textLater && !notRead(file)))
  }

  async function movedFiles(tx: Tx, row: RunRow) {
    const { rows: [last] } = await tx.query<Pick<RunRow, 'id' | 'claimed_by' | 'folder'>>(
      `select id, claimed_by, folder from runs_runs where account_id = $1 and session_id = $2 and n < (select n from runs_runs where id = $3)
       and ${BEGAN} order by n desc limit 1`, [row.account_id, row.session_id, row.id])
    const after = last?.claimed_by === row.claimed_by && last.folder === row.folder ? last.id : undefined
    let overflow = false
    const moved = await earlierFiles(tx, { overflow: () => { overflow = true }, accountId: row.account_id, sessionId: row.session_id, before: row.id, after, inputs: row.inputs, without: row.without })
    const files = await stillThere(tx, row.account_id, moved)
    return { files, missing: files.length < moved.length, overflow }
  }

  async function stillThere(tx: Tx, accountId: AccountId, files: readonly RunFile[]): Promise<RunFile[]> {
    const there = await stored.present(tx, accountId, files.map(f => f.fileId))
    const gone = new Set(files.flatMap(f => (there.has(f.fileId) ? [] : [f.path, `${f.path}.txt`])))
    return files.filter(f => !gone.has(f.path))
  }

  async function retainedTexts(tx: Tx, accountId: AccountId, files: readonly RunFile[]): Promise<RunFile[]> {
    const from = [...new Set(files.flatMap(file => file.textFrom ?? []))]
    const deleted = await rules.deletedMessages?.(tx, accountId, from)
    return stillThere(tx, accountId, files.filter(file => file.textFrom && !deleted?.has(file.textFrom)))
  }

  async function deletedBefore(tx: Tx, account: AccountId, runs: readonly Pick<RunRow, 'id'>[]): Promise<ReadonlySet<string>> {
    const messages = runs.map(run => run.id)
    return messages.length && rules.deletedMessages ? rules.deletedMessages(tx, account, messages) : new Set()
  }

  async function stoppedWords(tx: Tx, row: RunRow): Promise<PromptMessage[]> {
    const { rows } = await tx.query<Attempt & { elsewhere: boolean }>(
      `select id, repeats, state, stop_requested_at, reason, ${NEVER_BEGAN} as never, ${BEGAN} as began,
         state = 'lost' and agent_session_id is null and coalesce(late->>'session', resume_session_id) is distinct from $4 as elsewhere from runs_runs
       where account_id = $1 and session_id = $2 and n < (select n from runs_runs where id = $3) order by n`,
      [row.account_id, row.session_id, row.repeats ?? row.id, row.resume_session_id],
    )
    const stopped = rows.slice(rows.findLastIndex(run => run.began && !run.elsewhere) + 1)
    if (!stopped.length) return []
    const deleted = await deletedBefore(tx, row.account_id, stopped)
    const keep = new Set<string>(stopped.filter(run => !deleted.has(run.id)).map(run => run.id))
    const { earlier } = await saidBefore(tx, row.account_id, { sessionId: row.session_id, ask: true, message: row.message, quoted: null }, {
      attempts: rows, without: row.without, groundless: new Set(), clean: null, notes: new Map(),
      include: activity => activity.type === 'prompt' && !!activity.runId && keep.has(activity.runId),
    })
    return earlier
  }

  async function handOver(tx: Tx, row: RunRow, proposed: boolean): Promise<RunFile[]> {
    if (row.ask || row.work) return []
    const { files, missing, overflow } = await movedFiles(tx, row)
    if (proposed) row.prompt = withoutGoingOn(row.prompt, row.message)
    if (row.resume_session_id) {
      if (files.length) row.prompt = withEarlierFiles(row.prompt, files.map(file => file.path))
      const words = await stoppedWords(tx, row)
      if (words.length) row.prompt = withEarlierMessages(row.prompt, words, row.message, proposed)
    }
    if (overflow) row.prompt = row.prompt.replace(PROMPT_BREAK, () => `${PROMPT_BREAK}Some older files from this chat were left out because there are too many. If you need one, ask for it.\n\n`)
    if (!missing) return files
    if (!row.prompt.includes(OMITTED)) row.prompt = row.prompt.replace(PROMPT_BREAK, () => `${PROMPT_BREAK}${OMITTED}\n\n`)
    const { rowCount: heard } = await tx.query("select 1 from runs_runs where account_id = $1 and session_id = $2 and n < (select n from runs_runs where id = $3) and state = 'done' and position($4 in note) > 0 limit 1", [row.account_id, row.session_id, row.id, LEFT_BEHIND])
    if (!heard && !row.note?.includes(LEFT_BEHIND)) {
      row.note = [row.note, LEFT_BEHIND].filter(Boolean).join('\n\n')
      await tx.query('update runs_runs set note = $2 where id = $1', [row.id, row.note])
    }
    return files
  }

  async function readSince(accountId: AccountId, run: Pick<Parameters<typeof earlierFiles>[1], 'sessionId' | 'inputs' | 'without'>, repeats?: RunId): Promise<RunFile[]> {
    const origins = new Map<RunFile, RunId>()
    const before = await db.tx(tx => earlierFiles(tx, { accountId, before: null, ...run }, origins))
    const paths = new Set([...before, ...run.inputs].map(f => f.path))
    const found = await Promise.all(before.map(async file => {
      const from = origins.get(file)
      const retry = file.textLater && from === repeats && !file.path.endsWith('.txt')
      if (!retry && (!notRead(file) || file.project || paths.has(`${file.path}.txt`))) return []
      if ((await stored.meta(accountId, file.fileId))?.text.status !== 'ok') return []
      return [{ ...file, textLater: true as const, textFrom: file.textFrom ?? from }]
    }))
    return found.flat()
  }

  async function ownFiles(accountId: AccountId, runId: RunId): Promise<RunFile[]> {
    const { rows } = await db.query<{ inputs: RunFile[]; noted: boolean }>('select inputs, given is not null as noted from runs_runs where account_id = $1 and id = $2', [accountId, runId])
    const { inputs, noted } = rows[0] ?? { inputs: [], noted: true }
    const handed = documentPaths(inputs)
    return inputs.filter(({ path, project, textLater, broughtBy }) => !textLater && !project && !broughtBy && !handed.has(path) && (noted || path.startsWith(INPUT_FOLDER)))
  }

  async function quoteOf(accountId: AccountId, runId: RunId): Promise<QuoteSource[] | null> {
    return (await db.query<{ quote: QuoteSource[] | null }>('select quote from runs_runs where account_id = $1 and id = $2', [accountId, runId])).rows[0]?.quote ?? null
  }

  async function agreementStands(tx: Tx, accountId: AccountId, sessionId: string): Promise<boolean> {
    const { rows } = await tx.query<Pick<RunRow, 'id' | 'repeats' | 'kind' | 'state' | 'stop_requested_at' | 'chosen'>>('select id, repeats, kind, state, stop_requested_at, chosen from runs_runs where account_id = $1 and session_id = $2 and turn is null order by n desc', [accountId, sessionId])
    const before = rows.findIndex((run, i) => i > 0 && (run.state === 'done' || run.stop_requested_at !== null || !run.chosen?.length))
    const led = before < 0 ? rows : rows.slice(0, before)
    if (!rules.standing || !led.some(run => run.kind === 'message')) return true
    const ids = [...new Set(led.map(run => (run.repeats ?? run.id) as RunId))]
    if (!(await rules.standing(tx, accountId, ids.map(id => ({ id, agreed: false }))))) return false
    for (const id of ids) if (await rules.standing(tx, accountId, [{ id, agreed: true }])) return true
    return false
  }

  type PrepareInput = About & { brought?: { parts: readonly BroughtPart[]; before: readonly BroughtPart[]; notes: readonly string[]; files: readonly RunFile[] } } & Pick<QueueInput, 'replyToRun' | 'startedBy' | 'tooLong' | 'title' | 'tool' | 'message' | 'requestId' | 'quoted' | 'answer' | 'ask' | 'retry' | 'chosen' | 'begun'>

  async function prepare(accountId: AccountId, id: RunId, input: PrepareInput, gathered: Awaited<ReturnType<typeof gather>>, mayChange: string[], hasSources: boolean, groundless: ReadonlySet<string>) {
    const { carried, isOnIssue, written, factory, earlier, chat, read, context } = gathered
    const { rewrite } = input
    const revisions = new Map<string, number>()
    const readDocument = ({ id: document, rev }: { id: string; rev: number }) => revisions.set(document, Math.max(rev, revisions.get(document) ?? 0))
    const attempt = rewrite ? rewrite.row.repeats && rewrite.row.id : input.repeats
    const later = attempt ? await laterIn(db, accountId, { attemptsOf: attempt }) : []
    const about: PromptRulesRun = { readDocument, ...(rewrite && { retained: { inputs: input.inputs, removed: rewrite.removed } }), runId: id, sessionId: input.sessionId, requestId: input.requestId, issueId: input.issueId, documentId: input.documentId, projectId: context.projectId, sources: input.sources, given: gathered.given, chosen: mayChange, factory, tool: input.tool, hasSources, message: withLater(input.message, later), startedBy: input.startedBy }
    const added = chat ? null : await firstOf(rules.providers, provider => provider(accountId, about))
    const fresh = [...(added?.inputs ?? []), ...(input.brought?.files ?? [])]
    const closed = rewrite ? new Set(rewrite.without) : await closedRuns(accountId, earlier.map(run => run.id), { asked: input.documentId })
    const without = earlier.slice(0, Math.max(gathered.cutoff, earlier.findLastIndex(run => closed.has(run.id)) + 1)).map(run => run.id)
    const folder = folderWithout(input.sessionId, without)
    const attached = rewrite ? input.inputs : [...input.inputs.map(f => fresh.find(a => a.path === f.path) ?? f), ...fresh.filter(f => !input.inputs.some(i => i.path === f.path))]
    const asked = rewrite || !earlier.length ? attached : [...attached, ...await readSince(accountId, { sessionId: input.sessionId, inputs: attached, without }, input.repeats)]
    const given = new Set(asked.flatMap(f => (f.project ? [] : f.path)))
    const omitQuote = rewrite && input.quote?.some(place => (place.document && (rewrite.removed.includes(place.document) || !rewrite.row.given?.includes(place.document))) || (place.run && without.some(runId => runId === place.run)))
    const from = omitQuote ? [] : (input.quote ?? []).filter(place => !place.carried && !place.wrote)
    const quotes = from.length > 0 ? quoteSpans(input.message, from.some(({ run, document }) => run || document)) : []
    const pages = await quotedPages(accountId, quotes.length > 0 ? from : [])
    if (!rewrite) for (const page of pages.read) readDocument(page)
    const { marked, reach, isAllowed } = await judge(accountId, gathered, asked, pages, !!input.quoted?.length)
    if (rewrite && (rewrite.outside || reach.mode === 'outside')) {
      reach.mode = 'outside'
      reach.web = rewrite.web && await isAllowed()
    }
    const held = heldReach(reach)
    const leftOut = held.projectFiles === 'all' ? [] : context.projectFiles.filter(f => marked.projectFiles.has(f.fileId))
    const leftNotes = held.projectFiles === 'all' && rewrite?.row.mode !== 'work' ? [] : [...context.outsideNotes]
    const project = context.project && { ...context.project, notes: context.project.notes.filter(note => !leftNotes.includes(note.name)) }
    const told = held.mode === 'outside' && !held.web && !isOnIssue ? CHAT_NOTE : leftOutNote([...leftOut.map(f => f.name), ...leftNotes], input.issueId)
    const heard = (runs: typeof earlier) => runs.flatMap(run => (run.state === 'done' && run.note ? run.note.split('\n\n') : []))
    const isFresh = without.length > 0 && !heard(earlier.slice(without.length)).some(text => text.startsWith(FRESH_NOTE))
    const hadFiles = isFresh && (await attachedBefore(accountId, input.sessionId, without))
    const omitted = !!rewrite && (rewrite.removed.length > 0 || rewrite.without.length > rewrite.row.without.length || rewrite.row.prompt.includes(OMITTED))
    const leftBehind = omitted ? LEFT_BEHIND : null
    const news = [told, added?.note, leftBehind, ...input.brought?.notes ?? []].filter(text => text && !heard(earlier).includes(text))
    const missing = rewrite ? !!rewrite.row.note?.split('\n\n').includes(MISSING_MENTION) : !chat && missingMention(input, factory?.record ?? null, read, context.projectId, added?.opened)
    const shut = await records.closedDocuments(accountId, (input.tooLong ?? []).map(({ id: long }) => long))
    const tooLong = (input.tooLong ?? []).filter(({ id: long }) => !shut.has(long) && !read.some(record => record.id === long))
    const unread = unreadWithoutNames(rewrite ? rewrite.row.note : unfinishedOf(input, earlier)?.note ?? null)
    const note = [isFresh && FRESH_NOTE + (hadFiles ? FILES_NOTE : ''), ...news, missing && MISSING_MENTION, unread, notReadNote(tooLong.map(({ title }) => title))].filter(Boolean).join('\n\n') || null
    const listed = new Set(context.projectFiles.flatMap(f => (leftOut.includes(f) ? [] : f.fileId)))
    const dropped = new Set(asked.flatMap(f => (f.project && !listed.has(f.fileId) && !asked.some(of => `${of.path}.txt` === f.path) ? [f.path, `${f.path}.txt`] : [])))
    const selected = rewrite ? asked.filter(f => !f.project || !dropped.has(f.path)) : [...asked, ...context.projectFiles.filter(f => !given.has(f.path) && !leftOut.includes(f)).map(({ name: _name, ...file }): RunFile => ({ ...file, project: true }))]
    const { inputs, damaged, cutShort } = await withText(accountId, selected, !!rewrite)
    const textLater = inputs.filter(f => f.textLater && !f.path.endsWith('.txt')).map(f => f.path)
    const explicit = inputs.filter(f => given.has(f.path) || given.has(f.path.replace(/\.txt$/, '')))
    const handed = await handedTo(accountId, [id])
    const taken = rewrite?.row.read_runs ?? []
    const stays = (await passedOn(accountId, taken)).filter(known => rewrite?.row.given?.includes(known) && !rewrite.removed.includes(known))
    const passed = [...new Set([...await passedOn(accountId, input.carries ?? []), ...stays])]
    const own = [input.issueId, input.documentId, ...pages.ids, ...gathered.given, ...tooLong.map(({ id: long }) => long), ...inputs.map(file => file.document), ...handed.map(document => document.id)].filter(known => typeof known === 'string')
    const noted = await records.withOrigins(accountId, [...passed, ...own])
    const behind = passed.length ? await watchedIn(accountId, [...input.carries ?? [], ...taken]) : new Set<string>()
    const watched = await withoutWatched(accountId, [...passed, ...own], new Set([...behind].filter(source => !own.includes(source))))
    const readAs = new Map<string, Set<SourceKind>>([...gathered.kinds].map(([source, as]) => [source, new Set(as)]))
    const names = (source: string | null | undefined, kind: SourceKind) => {
      if (source) readAs.set(source, (readAs.get(source) ?? new Set()).add(kind))
    }
    names(input.issueId, 'issues')
    for (const source of [input.documentId, ...pages.ids, ...tooLong.map(({ id: long }) => long), ...inputs.map(file => file.document), ...handed.map(document => document.id)]) names(source, 'documents')
    for (const { collection, id: source } of gathered.read) if (collection === 'documents' || collection === 'issues') names(source, collection)
    const kinds = notedWith({ given: [], kinds: null }, { ids: [...new Set([...noted, ...input.sources, ...readAs.keys()])], watched, kinds: {
      ...await records.sourceKinds(accountId, [...new Set([...noted, ...input.sources])].filter(source => !readAs.has(source))),
      ...Object.fromEntries([...readAs].map(([source, as]) => [source, [...as]])),
    } }) ?? {}
    const instructionsFor = (isKept: boolean) => [added?.instructions, written?.wrote?.chat && rules.brings?.rules(input.sessionId, written.wrote, isKept ? earlier.at(-1) : undefined)].filter(Boolean).join('\n') || null
    const inNewChat = held.mode === 'outside' && !held.web && !input.issueId && await isAllowedInNewChat(gathered.web.reader, input.documentId)
    const outsideIds = new Set(read.filter(record => record.data && records.isOutside(record.data)).map(record => record.id))
    for (const name of context.outsideNotes) outsideIds.add(`project ${context.projectId}/${name}`)
    const prompts = async (tx: Tx, resume: string | null) => {
      const clean = cleanRuns(earlier)
      const wrote = from[0]?.run
      const single = from.length === 1 && quotes.length === 1 && quotes[0]![0] === 0
      const notes = new Map<string, string | null>(earlier.map(run => [run.id, run.note]))
      const isOwn = async (run: string) => {
        if (!clean.has(run)) return false
        const line = notes.get(run)
        if (!line) return true
        const { rows: [answered] } = await tx.query<Pick<RunRow, 'result_text' | 'question'>>('select result_text, question from runs_runs where account_id = $1 and id = $2', [accountId, run])
        const words = answered?.result_text ? agentsOwn(answered.result_text, line) : answered?.question ?? null
        return isPassageOf(input.message.slice(...quotes[0]!), words)
      }
      const plain = single && !pages.outside && (wrote ? await isOwn(wrote) : pages.ids.length > 0)
      const asking = gathered.wroteOutside && input.message ? { ...input, quoted: [[0, input.message.length] satisfies Span] } : quotes.length > 0 && !plain ? { ...input, quoted: quotes } : input
      const skip = await deletedBefore(tx, accountId, earlier.filter(run => !run.began))
      const said = await saidBefore(tx, accountId, asking, {
        attempts: earlier, without, groundless, clean: outsideRules.on ? clean : null, notes, run: rewrite?.row,
        include: activity => !activity.runId || !skip.has(activity.runId),
      })
      const message = omitQuote ? withoutQuotes(input.message, said.quoted) : { text: input.message, quoted: said.quoted }
      const shown = { documents: new Set<string>(), issues: new Set<string>() }
      const used = await earlierFiles(tx, { accountId, sessionId: input.sessionId, before: rewrite?.row.id ?? null, inputs, without })
      const before = await stillThere(tx, accountId, used)
      const inFolder = new Set([...inputs, ...before].map(f => f.path))
      const begun = await movedAnswer(earlier, rewrite?.row.repeats ?? input.repeats, input.begun, without,
        async (run, seq) => writtenIn([], await turnTextBefore(tx, run, seq)), rows => deletedBefore(tx, accountId, rows))
      const promptFor = async (session: string | null) => buildPrompt({
        shown,
        issue: context.issue,
        document: context.document,
        project,
        sources: context.sources,
        inFolder: new Set(asked.flatMap(f => f.document ?? [])),
        leftOut: gathered.leftOut,
        tooLong,
        unreadWithoutNames: !!unread,
        omitted: omitted || (!session && before.length < used.length),
        attached: input.sources,
        held: session ? (await runsRead(tx, accountId, input.sessionId, session)).map(run => run.prompt) : [],
        earlier: session ? [] : said.earlier,
        groundless: said.groundless,
        files: (session && !input.retry ? explicit : inputs).map(f => f.path),
        textLater,
        earlierFiles: session ? [] : before.map(f => f.path),
        notReadNow: inputs.filter(notRead).map(f => f.path),
        earlierNotRead: before.filter(f => notRead(f) && !inFolder.has(`${f.path}.txt`)).map(f => f.path),
        damaged,
        cutShort,
        message: message.text,
        later: later.map(laterWords).map(({ quoted, ...words }) => ({ ...words, ...(outsideRules.on && quoted && { quoted }) })),
        writer: input.message ? written?.wrote ?? null : null,
        ...(outsideRules.on && { quoted: message.quoted ?? [], answer: omitQuote ? null : said.answer ?? null }),
        ...(held.mode === 'outside' && { outside: outsideIds }),
        resuming: session !== null,
        retry: input.retry,
        instructions: instructionsFor(session !== null),
        context: [added?.context, begun !== undefined && saysMoved(begun, input.begun !== undefined || !!rewrite?.row.request_id?.startsWith('move:'))].filter(Boolean).join('\n\n') || null,
        brought: [!session && saysBefore((input.brought?.before ?? []).filter(({ words }) => !words || held.mode === 'outside')), saysBrought(input.brought?.parts ?? [])].filter(Boolean).join('\n\n') || null,
        ...(factory && { limit: FACTORY_CHARS }),
        noWeb: held.mode === 'outside' && !held.web ? { allowOn: isOnIssue ? input.issueId : null, inNewChat } : null,
      })
      const prompt = await promptFor(resume)
      const freshPrompt = resume ? await promptFor(null) : null
      for (const record of read) if (record.collection === 'documents' && shown.documents.has(record.id)) readDocument(record)
      const quotedRuns = quotes.length ? from.flatMap(place => place.run ?? []) : []
      const results = inputs.filter(file => !file.document).map(file => file.fileId)
      const fromWeb = carried.usedWeb || earlier.some(run => run.marked) || ((revisions.size || shown.issues.size) && await rules.webBehind?.(tx, accountId, revisions, [...shown.issues])) || await markedResults(tx, accountId, quotedRuns, results)
      return { asking, prompt, freshPrompt, snapshot: fromWeb ? true : null }
    }
    const places = [...(quotes.length > 0 ? from : from.filter(place => place.run)), ...(carried.outside ? input.carries ?? [] : []).map(run => ({ run, document: null, carried: true as const })), ...(written ? [written] : [])]
    return { marked, reach, isAllowed, held, folder, inputs, note, added, without, noted, kinds, prompts, places }
  }

  async function holdStarter(tx: Tx, workspace: AccountId, person: AccountId) {
    if (workspace === person) return
    const membership = await accounts.membershipIn(tx, { workspace, person }, { forUpload: true })
    if (membership ? membership.role === 'Guest' : (await accounts.membersIn(tx, workspace)).length > 0) throw notFound()
  }

  async function byRequest(tx: Tx, accountId: AccountId, input: Pick<QueueInput, 'requestId' | 'startedBy' | 'fromLine'> & { work?: WorkSpec }, answer = false, background = false): Promise<RunRow | null> {
    const { requestId, startedBy, work: job } = input
    if (!requestId) return null
    const { rows: [found] } = await tx.query<RunRow & { reserved: boolean }>(
      `select r.*, k.reserved from (select exists(select 1 from runs_waiting where account_id = $1 and request_key = $2
         and from_session is null and state <> 'started' and id is distinct from $3) as reserved) k
       left join (select ${COLUMNS} from runs_runs where account_id = $1 and request_id = $2) r on true`, [accountId, requestId, input.fromLine ?? null])
    if (found?.reserved) throw new HttpError(409, 'message_in_line', 'This request belongs to a message in the chat. Send a new message instead.')
    const row = found?.id ? found : null
    if (row && job && (row.work?.action !== job.action || row.work.order !== job.order || row.work.attempt !== job.attempt)) {
      if (answer || requestId.includes('/')) throw notFound()
      input.requestId = requestId + '/' + job.action
      return byRequest(tx, accountId, input, false, background)
    }
    if (row) {
      await holdStarter(tx, accountId, startedBy)
      if (row.started_by !== startedBy || await sourceClosed(tx, row)) throw notFound()
      if (asksFactory(accountId, startedBy, background) && !await factoryRunOpen(tx, { workspace: accountId, person: startedBy }, row)) throw notFound()
    }
    return row
  }

  async function doneWith(tx: Tx, row: RunRow, done: Done | undefined, before: number | null = row.rev): Promise<RunView> {
    await done?.(tx, [{ kind: 'run', id: row.id, before, after: row.rev }])
    return view(row)
  }

  const sentBefore = (accountId: AccountId, input: QueueInput) => db.tx(async tx => {
    await input.still?.(tx)
    const repeat = await byRequest(tx, accountId, input)
    return repeat && doneWith(tx, repeat, input.done)
  })

  async function queueOnce(accountId: AccountId, given: QueueInput, projects: StartProjects, how: BringHow = 'all'): Promise<RunView | 'news' | null> {
    if (given.still && !given.hasChecked) await db.tx(given.still)
    const reader = { workspace: accountId, person: given.startedBy }
    await db.tx(tx => factorySession(tx, reader, given.sessionId, given.projectId, !!given.factory))
    const to: BringTo = { accountId, sessionId: given.sessionId, person: given.startedBy, documentId: given.documentId, repeats: given.repeats ?? null }
    const brought = await rules.brings?.ready(to, how) ?? null
    const unquoted = brought ? { ...given, brought, wasBrought: true, messageCarries: given.carries ?? [], carries: [...(given.carries ?? []), ...brought.carries] } : given
    const sent = await withQuoted(db, accountId, unquoted)
    if (!sent.previous) {
      const { rows: [last] } = await db.query<Pick<RunRow, 'state' | 'started_by'>>(
        `select state, ${STARTER} from runs_runs where account_id = $1 and session_id = $2 order by n desc limit 1`, [accountId, sent.sessionId])
      if (last && last.started_by !== sent.startedBy) {
        const repeat = await sentBefore(accountId, sent)
        if (repeat) return repeat
        if (last.state === 'waiting_input') requireStarter(last.started_by, sent.startedBy, 'answer')
        throw notFound()
      }
    }
    const [gathered, computers, settings] = await Promise.all([gather(accountId, { ...sent, left: projects.gone }), machines.list(accountId), settingsOf(accountId)])
    const input = { ...sent, documentId: gathered.documentId, sources: gathered.sources, ...await whereNow(accountId, sent, computers) }
    const { factory, earlier, chat, read, context, issue } = gathered
    for (const record of read) if (record.collection === 'projects' && record.data) projects.there.add(record.id)
    const refused = gathered.refused ?? (input.restart && input.issueId ? (await readableIssue(accountId, input.issueId)).refused : null)
    const denied = gathered.denied ?? (refused && new HttpError(409, refused.reason, refused.text))
    if (denied) {
      const repeat = await sentBefore(accountId, input)
      if (repeat) return repeat
      throw denied
    }
    const groundless = await groundlessOf(accountId, earlier)
    if (input.tool && (chat || factory)) throw new HttpError(422, 'chat_takes_no_tool', 'A tool can’t start in this chat. Open an issue and choose the tool there.')
    if (factory && !platform.config.router && input.agent && !can(input.agent, 'factoryChat')) throw new HttpError(422, 'factory_needs_claude', onlyWith(FACTORY_NAME, 'A Factory chat'))
    const kind: WorkKind = factory ? 'factory_chat' : input.kind
    if (chat) {
      const named = platform.config.router || (input.pick && namesItsOwn({ ...input, kind }, settings.settings)) ? input.pick?.machine ?? null : targetOf(computers, input.machineId).machineId
      mayChat(named ? computers : computers.filter(c => mayUse(c, input.startedBy)), named, input)
    }
    const id = newId('run', clock.now().getTime())
    const hasSources = input.inputs.length > 0 || context.projectFiles.length > 0 || context.sources.documents.length > 0 || (await sessionHadFiles(db, accountId, input.sessionId))
    const left = (gathered.written ? [] : leftByFailed(input, earlier.at(-1))).filter(doc => (!input.replyToRun && !input.sources.includes(doc)) || read.some(record => record.collection === 'documents' && record.id === doc && record.data && (!record.data['issue'] || record.data['issue'] === input.issueId)))
    const isLeft = left.length > 0 && ![...(await originsOf(accountId, input.inputs)).values()].some(file => file.outside)
    const handedOn = isList(input.chosen) ? [] : [...(input.stillChosen ?? []), ...(isLeft ? left : [])].filter(chosenId => earlier.at(-1)?.chosen?.includes(chosenId))
    const still = handedOn.length > 0 && (await db.tx(tx => agreementStands(tx, accountId, input.sessionId))) ? handedOn : []
    const mayChange = [...new Set([...still, ...chosenNow(input, read)])]
    const prepared = await prepare(accountId, id, input, gathered, mayChange, hasSources, groundless)
    const { marked, reach, isAllowed, held, folder, inputs, note, added, without, noted, kinds, prompts, places } = prepared
    if (brought?.heldBack && how === 'keep_the_web' && !reach.web) throw new NoWebToKeep()
    if (!(await sameMarks(accountId, marked.origins))) return null
    return db.tx(async tx => {
      await input.still?.(tx)
      if (brought) {
        await rules.brings?.hold(tx, to)
        if (!isSame(brought, await rules.brings?.ready(to, how, tx))) return 'news'
      }
      if (!(await machines.holdsStill(tx, accountId, [{ machine: input.machineId }, input.pick ?? {}], computers))) return null
      await holdStarter(tx, accountId, input.startedBy)
      await lockSession(tx, accountId, input.sessionId)
      if (factory && factoryTracked(accountId, input.startedBy)) {
        if (!await records.mayUseFactory(tx, reader, context.projectId ? [context.projectId] : [], { settled: true })) throw notFound()
        if (input.fromLine && (await records.factoryWorkEnded.has(tx, accountId, [input.fromLine])).has(input.fromLine)) throw notFound()
      }
      if (factory || earlier.length) await factorySession(tx, reader, input.sessionId, context.projectId, !!factory)
      const repeat = await byRequest(tx, accountId, input)
      if (repeat) return doneWith(tx, repeat, input.done)
      const deniedNow = await deniedSources(tx, accountId, input, read)
      if (deniedNow) throw deniedNow
      if (input.previous) await requireAccess(tx, { workspace: accountId, person: input.startedBy }, input.previous as RunId)
      if (input.restart && input.issueId) {
        const original = await find(accountId, input.restart, tx)
        if (!original || original.issue_id !== input.issueId || original.started_by === input.startedBy) throw notFound()
        await requireAccess(tx, { workspace: accountId, person: input.startedBy }, original.id)
        if (input.unlessMoved) await stillToDo(tx, original)
        if (LIVE.includes(original.state)) throw busy()
        const basis = await readableIssue(accountId, input.issueId, tx)
        if (basis.refused) throw new HttpError(409, basis.refused.reason, basis.refused.text)
        if (!(await records.openIssues(tx, { workspace: accountId, person: input.startedBy }, [input.issueId])).has(input.issueId)) throw notFound()
        if (basis.issue?.rev !== read.find(record => record.collection === 'issues' && record.id === input.issueId)?.rev) return null
      }
      if (input.insteadOf?.length && await one(tx, `select ${COLUMNS} from runs_runs where account_id = $1 and session_id = $2 and request_id = any($3) limit 1`, [accountId, input.sessionId, input.insteadOf])) throw arrivedBefore()
      const requireSwitchedOn = async () => {
        const off = factory && (await machines.switchedOff(tx, accountId))
        if (off) throw new HttpError(403, off.reason, off.error)
      }
      await requireSwitchedOn()
      const { rows: [before] } = await tx.query<RunRow & { waiting: boolean }>(
        `select r.*, k.waiting from (select ${HAS_WAITING} as waiting) k left join
           (select ${COLUMNS} from runs_runs where account_id = $1 and session_id = $2 order by n desc limit 1 for update) r on true`, [accountId, input.sessionId])
      const latest = before?.id ? before : null
      if (latest?.turn) throw notFound()
      if (latest?.work) throw new HttpError(409, 'work_order_run', 'This belongs to a work order. Open the work order to build it again.')
      if (latest?.state === 'queued' && latest.written_by?.by === 'legan') return withdraw(tx, latest)
      mustKnow(input.knows, latest?.agent, latest ? null : await buildsWith(tx, accountId, { id: input.issueId, data: issue }))
      if (!input.previous && latest?.state === 'waiting_input') requireStarter(latest.started_by, input.startedBy, 'answer')
      if (input.previous && latest?.id !== input.previous) throw superseded()
      if (latest && latest.started_by !== input.startedBy) {
        if (input.ask) requireStarter(latest.started_by, input.startedBy, 'answer')
        throw notFound()
      }
      if (input.previous && input.ask && latest?.state !== 'waiting_input') throw notWaiting()
      if (input.unlessMoved && latest) await stillToDo(tx, latest)
      if (latest && (LIVE.includes(latest.state) || (isMoving(latest) && input.begun === undefined))) throw busy()
      if (input.requestId && await one(tx, `select id from runs_runs where account_id = $1 and session_id = $2 and $3 = any(instead_of) and coalesce(started_by, account_id) = $4 limit 1`, [accountId, input.sessionId, input.requestId, input.startedBy])) throw arrivedBefore()
      if (latest?.id !== earlier.at(-1)?.id || latest?.state !== earlier.at(-1)?.state || (isLeft && latest && !canContinue(latest, input.replyToRun))) return null
      if (input.replyToRun) {
        if (latest?.id !== input.replyToRun || !input.issueId || (await newestOn(tx, accountId, input.issueId, input.startedBy))?.id !== latest.id) throw movedOn()
        await stillToDo(tx, latest, true)
      }
      if (still.some(chosenId => !latest?.chosen?.includes(chosenId)) || (still.length > 0 && !(await agreementStands(tx, accountId, input.sessionId)))) return null
      if (input.tool && !rules.toolCheck) throw noTool()
      if (input.tool) await rules.toolCheck?.(accountId, input.tool, { tx })
      const signIns = await machines.signIns(tx, accountId)
      const owner = factory && read.find(record => record.collection === 'projects' && record.id === context.projectId)
      const repository = owner ? repositoryOf(owner.data) : null
      const known = platform.config.router || namesItsOwn({ ...input, kind }, settings.settings, latest) ? await chooserFacts(tx, accountId, computers, settings) : null
      const picked = input.pick ?? (!known && input.agent ? { agent: input.agent } : null)
      await notClosed(tx, { accountId, person: input.startedBy }, namedAgent({ kind, starter: input.startedBy, pick: picked, earlier: known || factory ? latest && earlierOf(latest) : null }, settings.settings, known?.places))
      const chosen = known && choose({ kind, starter: input.startedBy, repository: repository && (input.byHand || !(await wasPlacedFor(tx, accountId, input.sessionId, repository))) ? repository : null, pick: input.chosen === 'by the person in the app' ? pickFromPage(input.pick, { kind, settings: settings.settings, computers, latest }) : input.pick, ...(input.mark && { mark: input.mark }), ...(input.spread && { spread: true }), earlier: latest && earlierOf(latest), modes: needsModes({ work: null, mode: reach.mode }), outside: needsClaude({ work: null, mode: reach.mode }), ...(input.byHand && { byHand: true }), free: await isFree(tx, accountId, latest?.session_id, known) }, known)
      if (input.byHand && chosen?.agent && refusesOutside({ work: null, mode: reach.mode, agent: chosen.agent }, holdsIn(accountId))) throw notHeld(holdsIn(accountId))
      const own = factory ? { ...defaultAgent(settings.settings, latest && can(latest.agent, 'factoryChat') ? latest.agent : agentFor(kind, settings.settings)), model: null } : defaultAgent(settings.settings)
      if (!chosen && notYours({ source: null, only: input.machineId }, { computers, places: [], starter: input.startedBy })) throw notYourSource()
      const named = (held.mode === 'work' ? null : input.whenHeld) ?? (input.agent ? { agent: input.agent, model: input.model } : own)
      const agent = chosen?.agent ?? named.agent
      if (!isAgent(agent) || (!chosen && !input.agent && latest && !isAgent(latest.agent))) throw agentUnknown()
      const direct = !chosen && input.machineId && computers.find(computer => computer.id === input.machineId)
      const shared = direct && sharedRuns.sharedWorkBlock(direct, { kind, addresses: machines.addresses.inUse(accountId) })
      if (shared) throw new HttpError(422, shared.reason, shared.text)
      if (direct && direct.owner !== input.startedBy) {
        const signIn = signIns.find(reported => reported.machine === direct.id && reported.agent === agent)
        if (!computerCredential.mayUseComputerCredential(direct, input.startedBy, signIn?.credential ?? 'personal')) throw new HttpError(422, computerCredential.PERSONAL_PLAN.reason, computerCredential.PERSONAL_PLAN.error)
      }
      mustKnow(input.knows, agent)
      const cannot = cannotConverse({ mode: reach.mode, agent })
      if (cannot) throw new HttpError(422, cannot.reason, cannot.error)
      const unasked = await asksFirst(tx, { accountId, person: input.startedBy, settings: settings.settings, door }, agent, input.pick ?? (!chosen && input.agent ? { agent: input.agent, chosen: true } : null))
      if (unasked) throw new HttpError(409, unasked.reason, unasked.text)
      const model = chosen ? chosen.model : named.model
      const resume = chat || (input.retry && latest?.state === 'lost') ? null : (
        await tx.query<{ agent_session_id: string }>(
          `select agent_session_id from runs_runs where account_id = $1 and session_id = $2 and agent = $3 and folder = $4 and agent_session_id is not null and not coalesce(late ? 'end', false)
             and n > all(select n from runs_runs where account_id = $1 and session_id = $2 and folder <> $4) order by n desc limit 1`,
          [accountId, input.sessionId, agent, folder],
        )
      ).rows[0]?.agent_session_id ?? null
      await tx.query(`update runs_runs set ${KEEP_LATE}, lease_hash = null, fresh_prompt = null where id in (select id from runs_runs where account_id = $1 and session_id = $2 and state = 'lost' order by n for update)`, [accountId, input.sessionId, clock.now().toISOString(), input.retry])
      const { asking, prompt, freshPrompt, snapshot } = await prompts(tx, resume)
      const now = clock.now()
      const target = targetOf(computers, chosen ? chosen.bound?.only as MachineId | null : input.machineId)
      const next: Job = { id, machine: chosen?.machine ?? null, lender: null, counts: !TAKES_NO_PLACE.has(kind), turn: kind === 'thread' ? input.startedBy : null, ...(chosen?.anyOf && { anyOf: chosen.anyOf }) }
      const waiting = chosen ? chosen.waiting ?? (platform.config.router ? turnOf((await inLine(tx, accountId, known, unreadSince, { next })).get(id), known) : null) : waitingWithHubs(computers.filter(c => mayUse(c, input.startedBy)), signIns, await machines.hubs.places(tx, accountId, computers), { agent, work: null, mode: reach.mode, started_by: input.startedBy }, target.machineId, target.moved, triesWindows(accountId), kind, holdsIn(accountId))
      const inserted = await one(
        tx,
        `insert into runs_runs (id, account_id, session_id, request_id, issue_id, document_id, project_id, sources, agent, model, message, prompt, inputs,
           resume_session_id, folder, machine_id, state, queued_reason, queued_cause, created_at, fresh_prompt, check_rules, slides_check, factory,
           kind, source, source_label, source_reason, computer_reason, bound, picked_account, mode, web, note, tool, started_by, started_from, without, given, repeats, read, quote, chosen, rev, shown_at, instead_of, used_web, kinds)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, 'queued', $17, $18, $19, $20, $21, $22, $23, $24, $25, $26, $27, $28, $29, $30, $31, $32, $33, $34, $35, $36, $37, $38, coalesce((select repeats from runs_runs where account_id = $2 and id = $39), $39), $40, $41, $42, 1, $19, $43, $44, $45)
         on conflict (account_id, request_id) do nothing returning ${COLUMNS}`,
        [id, accountId, input.sessionId, input.requestId, input.issueId, sent.documentId, context.projectId, JSON.stringify(input.sources),
          agent, model, input.message, prompt, JSON.stringify(inputs), resume, folder, target.machineId,
          waiting?.text ?? null, waiting?.cause ?? null, now, freshPrompt, added?.check ?? null, added?.slidesCheck ?? null, factory && JSON.stringify(factory), kind, ...choiceColumns(chosen, { without: latest?.picked_account ?? null }), reach.mode, reach.web && !repository, note, input.tool && JSON.stringify(input.tool), input.startedBy, input.startedFrom, without, noted, input.repeats ?? null, repository && JSON.stringify({ repository }), places.length > 0 ? JSON.stringify(places) : null, JSON.stringify(mayChange), input.insteadOf?.length ? input.insteadOf : null, snapshot, JSON.stringify(kinds)],
      )
      if (!inserted) {
        const first = await byRequest(tx, accountId, input)
        if (!first) throw new Error('A run with this request id vanished.')
        return doneWith(tx, first, input.done)
      }
      const byPerson = input.chosen === 'by the person in the app' || !!input.repeats || !!input.previous
      if (byPerson && await sourceClosed(tx, inserted)) throw notFound()
      const isWork = input.writtenBy?.by === 'agent' && !await rules.brings?.isSubagent(tx, accountId, input.sessionId)
      await passOnChats(tx, accountId, id, { carries: input.carries ?? [], quotes: (input.quote ?? []).map(place => place.run), isWork })
      if ((latest?.state === 'waiting_input' || input.repeats === latest?.id) && earlier.some(turn => turn.written)) await rules.brings?.answered?.(tx, accountId, input.sessionId)
      if (brought) await rules.brings?.told(tx, to, inserted.id, brought.rows)
      await showNew(tx, inserted, asking, context.document !== null)
      const issueNow = input.issueId && issue ? (await records.get(accountId, 'issues', input.issueId, { tx }))?.data : null
      if (input.issueId && issue && !issueNow) throw new HttpError(409, ISSUE_GONE.reason, ISSUE_GONE.error)
      const { projectId } = context
      const hasGone = !!projectId && projects.there.has(projectId) && !(await records.get(accountId, 'projects', projectId, { tx }))?.data
      const staysBehind = hasGone && !!input.issueId && issueNow?.['project'] !== projectId
      if (staysBehind) projects.gone.add(projectId)
      if (staysBehind || (issue && issueNow && (issueNow['project'] || null) !== (issue['project'] || null))) throw new AnswerEnded()
      if (hasGone) throw new HttpError(409, PROJECT_GONE.reason, PROJECT_GONE.error)
      await requireSwitchedOn()
      if (reach.mode === 'outside' && reach.web && !(await isAllowed(tx))) throw new AnswerEnded()
      if (reach.mode === 'outside' && !input.issueId) {
        const chatNow = (await records.get(accountId, SESSIONS_COLLECTION, input.sessionId, { tx }))?.data
        const changes: Record<string, unknown> = { ...(gathered.carried.outside && !chatNow?.['brought'] && { brought: true }), ...(!reach.web && chatNow?.['web'] && { web: null }) }
        if (Object.keys(changes).length) await records.mutate(accountId, ORIGIN, [{ mutationId: `runs:${id}:web-ended`, collection: SESSIONS_COLLECTION, id: input.sessionId, op: 'patch', data: changes }], { tx })
      }
      if (reach.mode === 'outside' && input.issueId && issue && !records.isOutside(issue) && !records.isOutside((await records.get(accountId, 'issues', input.issueId, { tx }))?.data ?? {})) {
        await records.markOutside(accountId, ORIGIN, { mutationId: `runs:${id}:outside`, id: input.issueId }, { tx })
      }
      await notice(tx, inserted, 'inbox-start')
      if (refusesOutside(inserted, holdsIn(accountId)) && unquoted.carries?.length) throw notHeld(holdsIn(accountId))
      if (refusesOutside(inserted, holdsIn(accountId))) await endWithoutRunner(tx, inserted, notHeldBy(holdsIn(accountId)))
      else await wake.notify(tx, accountId)
      await input.also?.(tx, view(inserted))
      const paused = before?.waiting && await pauseLate(tx, platform, accountId, input.sessionId, latest?.ended_at ?? null)
      const isForgotten = await forgetReasons(tx, accountId, input.sessionId)
      if (await noListBefore(tx, platform, accountId, input.sessionId, inserted.id) || isForgotten || paused) await showLine(tx, inserted)
      logFor(inserted).info('runs.queued', { sessionId: input.sessionId, agent, mode: reach.mode, web: reach.web, inputs: inputs.length, resuming: resume !== null, ...(input.previous && { previousRunId: input.previous }) })
      return doneWith(tx, inserted, input.done, null)
    }).catch((error: unknown) => {
      if (error instanceof AnswerEnded) return null
      throw error
    })
  }

  async function queueWork(tx: Tx, accountId: AccountId, input: WorkInput, { answers = null, again = null, resume, looks = looksIn(tx, accountId, input.startedBy), sessionsHeld = false, background = false, done, also }: { answers?: RunId | null; again?: RunId | null; resume?: (latest: RunRow) => Promise<Resumed>; looks?: Looks; sessionsHeld?: boolean; background?: boolean; done?: Done | undefined; also?: Also | undefined } = {}): Promise<RunView> {
    const reader = { workspace: accountId, person: input.startedBy }
    if (asksFactory(accountId, input.startedBy, background) && !await factoryRunOpen(tx, reader, { project_id: input.projectId, work: input.work, factory: null })) throw notFound()
    const held = await looks.mayClaim(input.machineId)
    await holdStarter(tx, accountId, input.startedBy)
    const openBuilds = input.openBuilds ?? []
    if (!sessionsHeld && openBuilds.some(run => run.session !== input.sessionId)) await lockSessions(tx, accountId, [input.sessionId, ...openBuilds.map(run => run.session)])
    else await lockSession(tx, accountId, input.sessionId)
    if (!sessionsHeld && !answers && !again && input.work.action === 'build') {
      const last = await latestOf(tx, accountId, input.sessionId)
      if (last && (!last.work || last.work.order !== input.work.order || (last.work.action === 'build' && last.started_by !== input.startedBy))) {
        for (;;) {
          const id = newId('ses', clock.now().getTime())
          const { rows } = await tx.query<{ free: boolean }>(`select pg_try_advisory_xact_lock(${sessionKey('$1', '$2')}) as free`, [accountId, id])
          if (!rows[0]?.free || await latestOf(tx, accountId, id)) continue
          input.sessionId = id
          break
        }
      }
    }
    if (answers) {
      const asked = await one(tx, `select ${COLUMNS} from runs_runs where account_id = $1 and id = $2 for update`, [accountId, answers])
      if (!asked || await factoryRunClosed(tx, asked, true)) throw notFound()
      requireStarter(asked.started_by, input.startedBy, 'answer')
    }
    const repeat = await byRequest(tx, accountId, input, answers !== null, background)
    if (repeat) return doneWith(tx, repeat, done)
    const computers = await looks.computers()
    const removed = () => new HttpError(409, machines.removed.reason, answers ? 'The computer this build ran on was removed from Legan. Stop this build, then build again on another computer.' : machines.removed.text)
    if (!held || !mayUse(held, input.startedBy) || !computers.some(c => c.id === input.machineId)) throw removed()
    await allowQuiet(tx, accountId, input.work, input.machineId)
    const requireAllowed = async (look: Looks['refusal']) => {
      const off = await look(isGated(input.work))
      if (off) throw new HttpError(403, off.reason, off.error)
    }
    await requireAllowed(looks.refusal)
    const shown = await looks.shown(input.machineId)
    const computer = shown && !shown.deleted ? shown.data : null
    if (!computer) throw removed()
    if (!held.open) {
      const { reason, error } = endedBy(`“${computer.name}”`, 'paused')
      throw new HttpError(409, reason, error)
    }
    const others = openBuilds.filter(run => run.session !== input.sessionId)
    if (others.length && input.work.action === 'build') {
      const { rows } = await tx.query<RunRow>(
        `select ${COLUMNS} from runs_runs where account_id = $1 and (id = any($2) or id = (select id from runs_runs where account_id = $1 and session_id = $3 order by n desc limit 1)) order by n for update`,
        [accountId, others.map(run => run.id), input.sessionId])
      for (const row of rows) {
        if (row.session_id === input.sessionId) continue
        if (row.state !== 'lost' || row.work?.action !== 'build' || row.work.order !== input.work.order) throw busy()
        await endWithoutRunner(tx, row, { reason: 'build_replaced', error: 'This build ended because a new build of this work order started.' }, false)
      }
    }
    const latest = await latestOf(tx, accountId, input.sessionId, true)
    if (input.work.action === 'feedback' && latest?.work?.action === 'feedback' && latest.started_by === input.startedBy && latest.work.order === input.work.order && latest.work.attempt === input.work.attempt && latest.work.pullRequest === input.work.pullRequest && latest.work.repository === input.work.repository && (latest.state === 'queued' || latest.state === 'running')) return view(latest)
    if (latest && (LIVE.includes(latest.state) || (!latest.work && latest.state === 'waiting_input'))) throw busy()
    if (input.work.action === 'feedback') {
      await tx.query(`update runs_runs set feedback = null where account_id = $1 and started_by = $2 and work->>'order' = $3 and feedback is not null`, [accountId, input.startedBy, input.work.order])
    }
    if (answers && (latest?.id !== answers || latest.state !== 'waiting_input')) throw notWaiting()
    if (again && (latest?.id !== again || !startsAgain(latest) || await factoryRunClosed(tx, latest, true))) throw notWaiting()
    if (resume && latest) Object.assign(input, await resume(latest))
    if (latest?.state === 'lost') {
      await tx.query(`update runs_runs set lease_hash = null where account_id = $1 and session_id = $2 and state = 'lost'`, [accountId, input.sessionId])
      await rules.grants?.end(tx, latest.id)
      if (isQuiet(latest.work)) await endWithoutRunner(tx, latest, { reason: 'machine_offline', error: 'The computer went away during this check.' })
    }
    if (input.work.action === 'issues') {
      const previous = await tx.query<RunRow>(
        `select ${COLUMNS} from runs_runs where account_id = $1 and started_by = $2 and machine_id = $3 and state in ('queued', 'running') and work->>'action' = 'issues' order by n for update`,
        [accountId, input.startedBy, input.machineId],
      )
      for (const row of previous.rows) await stopRow(tx, row)
    }
    const kind = KIND_OF[input.work.action]
    const sharing = sharedRuns.sharedComputer(held)
    if (sharing) {
      await holdWorkspace(tx, { account_id: accountId })
      if (!await machines.usableComputer(tx, accountId, input.startedBy, input.machineId)) throw removed()
    }
    const sharedAddress = sharing && hasAgent(input.work) ? await machines.addresses.sharedAddress(tx, input.machineId, input.work.account) : null
    const shared = sharing ? sharedRuns.sharedWorkBlock(held, { kind, addresses: machines.addresses.inUse(accountId), source: sharedAddress, ...sharedRuns.sharedJob(input.work) }) : null
    if (shared) throw new HttpError(422, shared.reason, shared.text)
    const sharedCode = sharing && await sharedCodeBlock(tx, { account_id: accountId, started_by: input.startedBy, work: input.work }, input.machineId)
    if (sharedCode) throw new HttpError(422, sharedCode.reason, sharedCode.error)
    const answered = (answers || again) && latest ? latest : null
    const before = answered ?? (kind === 'build' && (platform.config.router || !input.pick) ? await latestBuildOf(tx, accountId, input.sessionId) : null)
    const hub = hasAgent(input.work) && isHubKey(input.work.account) ? input.work.account : null
    if (hasAgent(input.work) && held.owner !== input.startedBy && !hub && !isAddress(input.work.account)) {
      const { account } = input.work
      const signIn = (await looks.signIns()).find(reported => reported.id === account && reported.machine === input.machineId)
      if (!computerCredential.mayUseComputerCredential(held, input.startedBy, signIn?.credential ?? 'personal')) throw new HttpError(422, computerCredential.PERSONAL_PLAN.reason, computerCredential.PERSONAL_PLAN.error)
    }
    const pick = input.pick ? await looks.pick(input.pick, input.startedBy) : (platform.config.router || !hub ? null : { source: hub, model: input.model, machine: input.machineId })
    const known = platform.config.router || hub || kind === 'test' ? await looks.known() : null
    if (known) await notClosed(tx, { accountId, person: input.startedBy }, namedAgent({ kind, starter: input.startedBy, pick: answered ? null : pick, earlier: before && earlierOf(before) }, known.settings, known.places))
    const chosen = known && choose(
      { kind, starter: input.startedBy, pick: sharedAddress ? { source: sharedAddress.source, machine: input.machineId, model: input.model, ...withUsual(input.model, answered ? (answered.work?.action === 'build' && !!answered.work.modelChosen) || !known.places.some(place => place.source === sharedAddress.source && place.custom?.model) : !!pick && namedModel(pick) !== undefined) } : answered ? null : pick, earlier: before && earlierOf(before), repository: input.work.repository, machine: sharing || answered || kind !== 'build' ? input.machineId : null, free: !answered && kind === 'build' && await isFree(tx, accountId, before?.session_id, known), ...sharedRuns.sharedJob(input.work) },
      known,
    )
    if (chosen && !answered && hasAgent(input.work) && (chosen.machine !== input.machineId || (chosen.account !== null && chosen.account !== input.work.account))) throw new HttpError(409, 'target_changed', kind === 'test' ? 'What this test runs on has changed. Look at it again, then try again.' : 'What this build runs on has changed. Look at it again, then press Build.')
    const agent = sharedAddress?.agent ?? chosen?.agent ?? answered?.agent ?? input.agent ?? 'claude'
    if (!isAgent(agent)) throw agentUnknown()
    if (!known && hasAgent(input.work)) await notClosed(tx, { accountId, person: input.startedBy }, agent)
    const working = hasAgent(input.work) ? agent : null
    const settings = known?.settings ?? (listedAgent(working)?.byChoice ? (await settingsOf(accountId, tx)).settings : null)
    const unasked = await asksFirst(tx, { accountId, person: input.startedBy, settings, door }, working, pick)
    if (unasked) throw new HttpError(409, unasked.reason, unasked.text)
    const model = chosen ? chosen.model : input.model
    const id = newId('run', clock.now().getTime())
    const next = platform.config.router && known ? jobOf({ id, kind, work: input.work, factory: null, document_id: null, started_by: input.startedBy, ask: null }, { machine: input.machineId ?? null }, known) : null
    const byOrder = chosen?.bound?.brought ? orderIn(chosen.bound).order ?? { skipped: [] } : undefined
    const bound = hub && chosen?.bound ? { ...chosen.bound, only: input.machineId } : null
    const [source, label, reason, because, , picked] = choiceColumns(chosen, { without: before?.picked_account ?? null })
    const waiting = waitingForWork(computer, input.work, heldBy({ ...computer, id: input.machineId }, input.work, computers, await looks.signIns())) ?? (bound || chosen?.waits?.state === 'not_in_order' ? chosen?.waiting : null) ?? (next && known ? turnOf((await inLine(tx, accountId, known, unreadSince, { next })).get(id), known) : null) ?? savingFor(computer, { work: input.work, claimed_by: null })
    const writer = await writerOf(tx, accountId, input.writtenBy)
    const inserted = await one(
      tx,
      `insert into runs_runs (id, account_id, session_id, request_id, project_id, agent, model, message, prompt, inputs, folder, machine_id, state, queued_reason, queued_cause, created_at, work,
         kind, source, source_label, source_reason, computer_reason, bound, started_by, other_prompt, rev, shown_at, picked_account, quote)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $26, $10, $11, 'queued', $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, $22, $23, 1, $14, $24, $25) returning ${COLUMNS}`,
      [id, accountId, input.sessionId, input.requestId, input.projectId, agent, model, input.message, input.prompt,
        folderFor(input.sessionId), input.machineId, waiting?.text ?? null, waiting?.cause ?? null, clock.now(), JSON.stringify({ ...input.work, ...(byOrder && { byOrder }), ...(chosen?.bound?.noneWith !== undefined && { noneWith: chosen.bound.noneWith }), ...(kind === 'build' && model !== null && chosen?.bound?.model === model && { modelChosen: true }) }), kind, sharedAddress?.source ?? source, label, reason, because, bound && JSON.stringify(bound), input.startedBy, input.otherPrompt ?? null, picked, writer && JSON.stringify([writer]), JSON.stringify(input.inputs ?? [])],
    )
    if (!inserted) throw new Error('A work run was not written.')
    await showNew(tx, inserted, { ask: true, message: input.message, quoted: null, inputs: [], title: input.title }, false)
    if ((factoryTracked(accountId, input.startedBy) || githubRead(input.work)) && !await factoryRunOpen(tx, reader, inserted, true)) throw notFound()
    await requireAllowed(gated => refusal(tx, accountId, gated))
    await notice(tx, inserted, 'inbox-start')
    await wake.notify(tx, accountId)
    await also?.(tx, view(inserted))
    logFor(inserted).info('runs.queued', { sessionId: input.sessionId, agent, work: input.work.action, attempt: input.work.attempt, ...(answers && { previousRunId: answers }) })
    return doneWith(tx, inserted, done, null)
  }

  async function answerWork(accountId: AccountId, person: AccountId, runId: RunId, answer: { text: string; requestId: string | null; writtenBy?: WrittenBy }, { still, done }: Judged = {}): Promise<RunView> {
    return db.tx(async tx => {
      await still?.(tx, { runs: [runId] })
      const asked = await one(tx, `select ${COLUMNS} from runs_runs where account_id = $1 and id = $2`, [accountId, runId])
      if (!asked?.work || !asked.machine_id) throw notFound()
      requireStarter(asked.started_by, person, 'answer')
      if (!await factoryRunOpen(tx, { workspace: accountId, person }, asked)) throw notFound()
      return goOn(tx, accountId, person, asked, answer, { answers: asked.id, done })
    })
  }

  async function goOn(tx: Tx, accountId: AccountId, person: AccountId, last: RunRow, answer: { text: string; requestId: string | null; writtenBy?: WrittenBy }, from: { answers: RunId; done?: Done | undefined } | { again: RunId }): Promise<RunView> {
    if (!last.work || !last.machine_id) throw notFound()
    const { machine, source } = await machines.followed(tx, accountId, person, { machine: last.machine_id, source: hasAgent(last.work) ? last.work.account : null })
    const at = hasAgent(last.work) && source ? { account: source } : {}
    const same = { ...last.work, ...at }
    const resume = async (latest: RunRow): Promise<Resumed> => {
      if (latest.work?.action === 'build') {
        const place = await codeOn(tx, accountId, machine, latest.work.onto?.resolve)
        if (latest.work.onto?.resolve && place.old) throw new HttpError(409, 'runner_outdated', place.old)
        const next = resumeFrom(await attemptRuns(tx, latest), answer.text, { ...place, connected: answer.writtenBy?.by === 'connection', now: clock.now(), without: null })
        return { ...next, work: { ...next.work, ...at } }
      }
      const talk = [{ connected: answer.writtenBy?.by === 'connection', question: latest.question ?? '', answer: answer.text }]
      return { work: same, prompt: answeredPrompt(latest.prompt, talk, 'lost'), otherPrompt: latest.other_prompt && answeredPrompt(latest.other_prompt, talk, 'lost') }
    }
    return queueWork(tx, accountId, {
      ...(answer.writtenBy && { writtenBy: answer.writtenBy }),
      sessionId: last.session_id, requestId: answer.requestId, projectId: last.project_id, title: null, message: answer.text,
      prompt: last.prompt, inputs: last.inputs, agent: last.agent, model: last.model, machineId: machine, work: same, pick: null, startedBy: person,
    }, { ...from, resume })
  }

  async function codeOn(tx: Tx, accountId: AccountId, machine: string, resolving = false) {
    const found = (await records.get(accountId, 'computers', machine, { tx }))?.data
    const computer = found?.name ?? 'The computer'
    const old = machines.tooOldToFollow(computer, found, true, resolving)
    return { computer, old, carriesPull: !old }
  }

  async function answerAgain({ accountId, runId }: AnswerAgain): Promise<void> {
    try {
      await db.tx(async tx => {
        const row = await find(accountId, runId, tx)
        if (row && startsAgain(row)) await goOn(tx, accountId, row.started_by, row, { text: row.message, requestId: `again:${row.id}` }, { again: row.id })
      })
    } catch (error) {
      if (!(error instanceof HttpError) || error.status >= 500) throw error
      await db.tx(async tx => {
        const row = await heldBuild(tx, accountId, runId)
        if (!startsAgain(row) || await stoppedByAccess(tx, row)) return
        Object.assign(row, { reason: error.code, error: error.message })
        await show(tx, row, true)
        await notice(tx, row, 'inbox')
      })
    }
  }

  async function takeUp(tx: Tx, row: RunRow, without: string | null): Promise<void> {
    if (row.work?.action !== 'build' || !row.machine_id) return
    const { account, byOrder, noneWith, modelChosen } = row.work
    const runs = (await attemptRuns(tx, row)).filter(run => run.id !== row.id)
    const place = await codeOn(tx, row.account_id, row.machine_id, row.work.onto?.resolve)
    if (row.work.onto?.resolve && place.old) return
    const next = resumeFrom(runs, row.message, { ...place, connected: row.written_by?.by === 'connection', now: clock.now(), without }, row.work.resumed)
    const { byOrder: _byOrder, noneWith: _noneWith, modelChosen: _modelChosen, ...start } = next.work
    Object.assign(row, { work: { ...start, account, ...(byOrder && { byOrder }), ...(noneWith !== undefined && { noneWith }), ...(modelChosen && { modelChosen }) }, prompt: next.prompt, other_prompt: next.otherPrompt })
    await tx.query('update runs_runs set work = $2, prompt = $3, other_prompt = $4 where id = $1', [row.id, JSON.stringify(row.work), row.prompt, row.other_prompt])
  }

  async function keptStill(tx: Tx, row: RunRow, now: Date): Promise<boolean> {
    if (row.work?.action !== 'build' || !row.work.code) return true
    const saved = await keptCode(tx, row.account_id, { order: row.work.order, attempt: row.work.attempt }, row.work.code.commit)
    return !!saved && 'commit' in saved && new Date(saved.until) > now
  }

  const heldAnswer = (tx: Tx, asked: RunRow): Promise<RunRow | null> =>
    one(tx, `select ${COLUMNS} from runs_runs where account_id = $1 and session_id = $2 and work->'resumed'->>'run' = $3 and work->'resumed' ? 'waits' and claimed_by is null order by n desc limit 1 for update`, [asked.account_id, asked.session_id, asked.id])

  async function codeCame(tx: Tx, row: RunRow): Promise<void> {
    if (isMoving(row)) return askBuildMove(tx, row, 'code')
    if (row.state !== 'queued' || await stoppedByAccess(tx, row)) return
    await takeUp(tx, row, null)
    if (!row.queued_cause) row.queued_reason = null
    await show(tx, row, true)
    await wake.notify(tx, row.account_id)
  }

  async function waitHere(tx: Tx, runId: RunId, version: string | null, now: Date): Promise<boolean> {
    const row = await one(tx, `select ${COLUMNS} from runs_runs where id = $1 and state = 'queued' for update skip locked`, [runId])
    const resumed = resumedIn(row?.work ?? null)
    if (!row || !resumed?.waits || !awaitsCode(row) || await stoppedByAccess(tx, row)) return false
    const { waits, isLate } = waitedOn(resumed.waits, now)
    const asked = await find(row.account_id, resumed.run as RunId, tx)
    const without = !takesUnfinished(version) ? 'runner_outdated' : isLate ? 'no_word' : null
    if (without || asked?.unfinished || !asked?.ended_at || now.getTime() - asked.ended_at.getTime() >= KEPT_MS) {
      await takeUp(tx, row, without)
      if (!row.queued_cause) row.queued_reason = null
      await show(tx, row, true)
      return false
    }
    await tx.query('update runs_runs set work = $2 where id = $1', [row.id, JSON.stringify({ ...row.work, resumed: { ...resumed, waits } })])
    return true
  }

  async function find(accountId: AccountId, runId: RunId, q: Queryable = db): Promise<RunRow | null> {
    return one(q, `select ${COLUMNS} from runs_runs where account_id = $1 and id = $2 and turn is null`, [accountId, runId])
  }

  async function endLine(tx: Tx, row: RunRow, keepsMessages: boolean, at: Date): Promise<void> {
    await records.mutate(row.account_id, ORIGIN, [], { tx })
    await stopLine(tx, platform, lineIn(records, platform), row, keepsMessages, at)
  }

  async function stopAsking(tx: Tx, row: RunRow, keepsMessages = false): Promise<void> {
    const now = clock.now()
    await tellStopped(tx, row)
    await endLine(tx, row, keepsMessages, now)
    Object.assign(row, { state: 'stopped', stop_requested_at: now, ended_at: now })
    await show(tx, row, true)
    await notice(tx, row, 'inbox-stopped')
    await tellSubagents(tx, row)
    logFor(row).info('runs.question_stopped', {})
  }

  async function stopRow(tx: Tx, row: RunRow, keepsMessages = false): Promise<void> {
    const now = clock.now()
    const wasMoving = stopsMove(row)
    if (!row.work && !row.turn) await endLine(tx, row, keepsMessages, now)
    if (wasMoving && row.state === 'stopped') return settle(tx, row)
    if (!row.stop_requested_at || wasMoving) await tellStopped(tx, row)
    if (row.state === 'queued') {
      Object.assign(row, { state: 'stopped', stop_requested_at: now, ended_at: now, queued_reason: null, queued_cause: null })
      await dropFreshPrompt(tx, row)
      await settle(tx, row)
    } else if (row.state === 'running') {
      Object.assign(row, { state: 'stopping', stop_requested_at: now })
      if (row.work) await rules.grants?.end(tx, row.id)
      await show(tx, row, true)
      await wake.notify(tx, row.account_id)
      logFor(row).info('runs.stop_asked', {})
    } else if (row.state === 'lost' && !row.stop_requested_at) {
      Object.assign(row, { stop_requested_at: now, lost_while: 'stopping' })
      if (row.work) await rules.grants?.end(tx, row.id)
      await show(tx, row, true)
      logFor(row).info('runs.stop_asked', { lost: true })
    } else if (startsAgain(row) || (row.work && (await stillAsks(tx, row)))) {
      Object.assign(row, { state: 'stopped', stop_requested_at: now, ended_at: now })
      await settle(tx, row)
    } else if (wasMoving) await show(tx, row, true)
  }

  async function unfinished(accountId: AccountId): Promise<RunId[]> {
    const { rows } = await db.query<{ id: RunId }>(`select id from runs_runs where account_id = $1 and (state in ('queued', 'running', 'stopping') or ${isMovingIn('moving')}) order by n`, [accountId])
    return rows.map(row => row.id)
  }

  const move = (accountId: AccountId, person: AccountId, runId: RunId, pick: SourcePick, ifWaiting = false): Promise<RunView> => retryRun(() => moveOnce(accountId, person, runId, pick, ifWaiting))

  async function placeFor(tx: Tx, row: RunRow, person: AccountId, pick: SourcePick, computers: readonly Computer[], settings: Settings, marked: { mark?: Mark } = {}) {
    const accountId = row.account_id
    const known = await chooserFacts(tx, accountId, computers, settings)
    const kind = kindOf(row)
    const project = row.factory && row.project_id ? await records.get(accountId, 'projects', row.project_id, { tx }) : null
    await notClosed(tx, { accountId, person }, namedAgent({ kind, starter: person, pick }, settings.settings, known.places))
    const chosen = choose({ kind, starter: row.started_by, repository: repositoryOf(project?.data), pick, ...marked, earlier: { ...earlierOf(row), machine: row.bound?.set ? null : row.bound?.prefer ?? null }, modes: needsModes(row), outside: needsClaude(row), byHand: true }, known)
    const agent = chosen.agent ?? row.agent
    if (refusesOutside({ ...row, agent }, known.holds)) throw notHeld(known.holds)
    const unasked = await asksFirst(tx, { accountId, person, settings: settings.settings, door }, chosen.agent, pick)
    if (unasked) throw new HttpError(409, unasked.reason, unasked.text)
    return { chosen, known }
  }

  async function moveOnce(accountId: AccountId, person: AccountId, runId: RunId, asked: SourcePick, ifWaiting: boolean): Promise<RunView | null> {
    const [computers, settings] = await Promise.all([machines.list(accountId), settingsOf(accountId)])
    const pick = await machines.followed(db, accountId, person, asked, computers)
    return db.tx(async tx => {
      if (!(await machines.holdsStill(tx, accountId, [pick], computers))) return null
      const row = await one(tx, `select ${COLUMNS} from runs_runs where account_id = $1 and id = $2 and turn is null and work is null for update`, [accountId, runId])
      if (!row) throw notFound()
      requireStarter(row.started_by, person, 'move')
      if (await sourceClosed(tx, row) || !await factoryRunOpen(tx, { workspace: accountId, person }, row)) throw notFound()
      if (alreadyMoved(row, pick) && (ifWaiting || LIVE.includes(row.state))) return view(row)
      if (row.state !== 'queued' || row.held_since) throw notMoved(row)
      const { chosen, known } = await placeFor(tx, row, person, pick, computers, settings)
      const agent = chosen.agent ?? row.agent
      const moved = (await one(
        tx,
        `update runs_runs set agent = $2, model = $3, source = $4, source_label = $5, source_reason = $6, computer_reason = $7, bound = $8, picked_account = $9, machine_id = $10, claimed_by = null, lease_hash = null,
           prompt = case when agent = $2 then prompt else coalesce(fresh_prompt, prompt) end, resume_session_id = case when agent = $2 then resume_session_id end, fresh_prompt = case when agent = $2 then fresh_prompt end
         where id = $1 returning ${COLUMNS}`,
        [row.id, agent, chosen.model, ...choiceColumns(chosen, { without: null }), chosen.bound?.only ?? null],
      ))!
      const waiting = chosen.waiting ?? turnOf((await inLine(tx, accountId, known, unreadSince)).get(row.id), known)
      Object.assign(moved, { queued_reason: waiting?.text ?? null, queued_cause: waiting?.cause ?? null })
      await show(tx, moved, true)
      await wake.notify(tx, accountId)
      logFor(moved).info('runs.sent_by_hand', { from: row.agent, to: agent })
      return view(moved)
    })
  }

  const heldRow = (tx: Tx, accountId: AccountId, runId: RunId) => one(tx, `select ${COLUMNS} from runs_runs where account_id = $1 and id = $2 and turn is null and work is null for update`, [accountId, runId])

  async function moveWork(accountId: AccountId, person: AccountId, runId: RunId, asked: SourcePick): Promise<RunView> {
    const [computers, settings, session] = await Promise.all([machines.list(accountId), settingsOf(accountId), find(accountId, runId)])
    const to = await machines.followed(db, accountId, person, asked, computers)
    const answer = await db.tx(async tx => {
      if (session) await lockSession(tx, accountId, session.session_id)
      const row = await heldRow(tx, accountId, runId)
      if (!row || await sourceClosed(tx, row) || !await factoryRunOpen(tx, { workspace: accountId, person }, row)) throw notFound()
      requireStarter(row.started_by, person, 'move')
      const pick = withAccount(row, to)
      if (row.moving && !['canceled', 'refused'].includes(row.moving.state) && samePlace(row.moving.pick, { ...pick, machine: pick.machine ?? row.moving.machine })) return row.moving.next ? await find(accountId, row.moving.next, tx) ?? row : row
      if (row.state === 'queued') return null
      const off = row.factory && await machines.switchedOff(tx, accountId)
      if (off) throw new HttpError(403, off.reason, off.error)
      if (!isMoving(row) && row.state !== 'running' && row.state !== 'stopping' && (row.state !== 'lost' || !row.lease_hash)) throw notMoved(row)
      const { chosen } = await placeFor(tx, row, person, pick, computers, settings, markIn(row, pick))
      beginMove(row, pick, person, { ...chosen, computer: computers.find(computer => computer.id === chosen.machine)?.name ?? null }, clock.now())
      if (row.state === 'stopped') await settle(tx, row)
      else {
        await show(tx, row, true)
        await wake.notify(tx, accountId)
      }
      logFor(row).info('runs.move_asked', { from: row.claimed_by, to: chosen.machine })
      return row
    })
    return answer ? view(answer) : move(accountId, person, runId, asked, true)
  }

  async function cancelMoveOf(accountId: AccountId, person: AccountId, runId: RunId, moveId?: string): Promise<RunView> {
    return db.tx(async tx => {
      const row = await one(tx, `select ${COLUMNS} from runs_runs where account_id = $1 and id = $2 and turn is null and (work is null or work->>'action' = 'build') for update`, [accountId, runId])
      if (!row || await sourceClosed(tx, row) || !await factoryRunOpen(tx, { workspace: accountId, person }, row)) throw notFound()
      requireStarter(row.started_by, person, 'move')
      if (moveId !== undefined && moveId !== (row.moving?.id ?? row.moving?.at)) return view(row)
      if (row.moving?.state === 'canceled' && row.state === 'running') return view(row)
      cancelMove(row)
      await show(tx, row, true)
      return view(row)
    })
  }

  const askBuildMove = (tx: Tx, row: RunRow, key: string) => platform.outbox.add(tx, BUILD_MOVE_TOPIC, `${row.id}:${key}`, { accountId: row.account_id, runId: row.id } satisfies MoveAsked)

  async function heldBuild(tx: Tx, accountId: AccountId, runId: RunId): Promise<RunRow> {
    const found = await find(accountId, runId, tx)
    if (found?.work?.action !== 'build') throw notFound()
    await lockSession(tx, accountId, found.session_id)
    return (await one(tx, `select ${COLUMNS} from runs_runs where account_id = $1 and id = $2 for update`, [accountId, runId]))!
  }

  const buildMoves = createBuildMoves<RunRow, RunView>({
    db, now: () => clock.now(), read: (tx, accountId, runId) => find(accountId, runId, tx), build: heldBuild,
    async asked(tx, row) {
      const asked = awaitsCode(row) ? await find(row.account_id, resumedIn(row.work)!.run as RunId, tx) : null
      return asked && (asked.unfinished || (asked.ended_at && clock.now().getTime() - asked.ended_at.getTime() < KEPT_MS)) ? asked : null
    },
    settle, view, ask: askBuildMove,
    mayMove: (row, person) => requireStarter(row.started_by, person, 'move'),
    show: (tx, row) => show(tx, row, true),
    wake: (tx, accountId) => wake.notify(tx, accountId),
    async endQueued(tx, row) {
      Object.assign(row, { state: 'stopped', ended_at: clock.now(), queued_reason: null, queued_cause: null })
      await dropFreshPrompt(tx, row)
      await settle(tx, row)
    },
    async tell(tx, row, key, says, detail) {
      await records.notify(row.account_id, ORIGIN, {
        ...(row.started_by !== row.account_id && { person: row.started_by }),
        mutationId: `runs:${row.id}:${key}`,
        id: row.session_id,
        notice: { outcome: 'interrupted', session: row.session_id, issue: null, run: row.id, at: clock.now().toISOString(), computer: null, detail, says },
      }, { tx })
    },
  })

  const startMoved = createMoved<RunRow>({ now: () => clock.now(), inTx: job => db.tx(job), hold: heldRow, settle, show: (tx, row) => show(tx, row, true) })

  const stop = (...asked: Parameters<typeof stopOnce>): Promise<RunView | null> =>
    retryLocks(2, () => stopOnce(...asked), () => new HttpError(503, 'database_busy', 'Legan is taking too long to answer. Try again in a minute.'))

  async function stopOnce(accountId: AccountId, runId: RunId, person: AccountId | null, { still, done }: Judged = {}): Promise<RunView | null> {
    return db.tx(async tx => {
      await still?.(tx, { runs: [runId] })
      const row = await one(tx, `select ${COLUMNS} from runs_runs where account_id = $1 and id = $2 and turn is null for update`, [accountId, runId])
      if (!row || (person !== null && (row.started_by !== person || await sourceClosed(tx, row) || !await factoryRunOpen(tx, { workspace: accountId, person }, row)))) return null
      if (row.work?.action === 'build') {
        const current = await currentBuild(tx, COLUMNS, row, true)
        if (!current || (person !== null && current !== row && await sourceClosed(tx, current))) return null
        if (current.id !== row.id) await still?.(tx, { runs: [current.id] })
        const { rev } = current
        await stopRow(tx, current)
        await doneWith(tx, current, done, rev)
        return view(current)
      }
      let last = row
      while (last.moving?.next) last = await heldRow(tx, accountId, last.moving.next) ?? { ...last, moving: null }
      if (last.id !== row.id) await still?.(tx, { runs: [last.id] })
      const { rev } = last
      await stopRow(tx, last)
      await doneWith(tx, last, done, rev)
      return view(row)
    })
  }

  async function computersFor(tx: Tx, accountId: AccountId, person: AccountId, builds: readonly BuildAsk[], looks: Looks, entries: BuildEntries): Promise<string[]> {
    const picks = builds.flatMap(build => build.pick ?? [])
    if (picks.length) await entries.read(picks, await looks.computers())
    const signIns = await looks.signIns()
    const known = platform.config.router ? await looks.known() : null
    const sessionIds = builds.flatMap(({ sessionId, openBuilds = [] }) => [sessionId, ...openBuilds.map(run => run.session)])
    const lost = await tx.query<{ machine: string }>(`select distinct claimed_by as machine from runs_runs where account_id = $1 and session_id = any($2) and state = 'lost' and lease_hash is not null and claimed_by is not null`, [accountId, sessionIds])
    const { rows } = await tx.query<Pick<RunRow, 'session_id' | 'source' | 'agent' | 'model' | 'claimed_by' | 'machine_id' | 'bound' | 'work' | 'picked_account' | 'code_at'>>(
      `select distinct on (session_id) session_id, source, agent, model, claimed_by, machine_id, bound, work, picked_account, ${CODE_AT}
       from runs_runs where account_id = $1 and session_id = any($2) and work->>'action' = 'build' order by session_id, n desc`,
      [accountId, sessionIds],
    )
    const free = known ? await freeSessions(tx, accountId, rows.map(row => row.session_id), known) : new Set<string>()
    const used = builds.flatMap(asked => {
      const build = { ...asked, pick: asked.pick && entries.follow(asked.pick) }
      const { chosen, refused } = known ? choiceFor(person, build, rows.find(row => row.session_id === build.sessionId), known, free.has(build.sessionId)) : NO_CHOICE
      const at = chosen ?? refused
      const source = build.pick?.source
      return [at?.machine, build.pick?.machine, at?.account && machines.behind(at.account, signIns), source && machines.behind(source, signIns)]
    })
    return [...new Set([...lost.rows.map(({ machine }) => machine), ...used])].filter(id => typeof id === 'string')
  }

  async function holdBuilds(tx: Tx, accountId: AccountId, person: AccountId, sessionIds: readonly (string | BuildSession)[], builds: () => Promise<readonly BuildAsk[]>, { background = false } = {}): Promise<HeldBuilds> {
    await tx.query('savepoint runs_builds')
    const entries = machines.buildEntries(tx, accountId, person)
    let ids = await computersFor(tx, accountId, person, await builds(), looksIn(tx, accountId, person, entries), entries)
    for (let round = 1; ; round++) {
      const isLast = round > MOST_LOOKS
      if (!await holdAt(tx, accountId, isLast ? null : ids, sessionIds)) {
        await tx.query('rollback to savepoint runs_builds')
        continue
      }
      const looks = looksIn(tx, accountId, person, entries)
      const now = await computersFor(tx, accountId, person, await builds(), looks, entries)
      if (isLast || now.every(id => ids.includes(id))) {
        await tx.query('release savepoint runs_builds')
        if (round > 1) platform.log.info('runs.builds_held_again', { accountId, rounds: round })
        return {
          resolve: async ask => {
            if (person !== accountId && !await records.mayUseFactory(tx, { workspace: accountId, person }, ask.projectId ? [ask.projectId] : [])) throw notFound()
            if (!platform.config.router) return askedAhead(accountId, person, ask, tx, looks.signIns)
            const pick = ask.pick && entries.follow(ask.pick)
            const known = await looks.known()
            const latest = await latestBuildOf(tx, accountId, ask.sessionId)
            return await closedAnswer(tx, { accountId, person }, { kind: 'build', pick, earlier: latest && earlierOf(latest) }, known) ?? askedFirst(tx, { accountId, person, settings: known.settings, door }, choiceFor(person, { ...ask, pick }, latest, known, await isFree(tx, accountId, latest?.session_id, known)), pick)
          },
          owns: async asked => {
            const { machine } = entries.follow({ machine: asked })
            return (await looks.computers()).some(c => c.id === machine && mayUse(c, person))
          },
          target: looks.target,
          queue: input => queueWork(tx, accountId, input, { looks, sessionsHeld: true, background }),
        }
      }
      await tx.query('rollback to savepoint runs_builds')
      ids = [...new Set([...ids, ...now])]
    }
  }

  async function holdAt(tx: Tx, accountId: AccountId, machineIds: readonly string[] | null, sessions: readonly (string | BuildSession)[]): Promise<boolean> {
    await machines.holdAll(tx, accountId, machineIds)
    const sessionIds = sessions.flatMap(session => typeof session === 'string' ? [session] : [session.sessionId, ...session.openBuilds.map(run => run.session)])
    await lockSessions(tx, accountId, sessionIds)
    const fresh = sessions.filter((session): session is BuildSession => typeof session !== 'string' && !session.last)
    const { rows } = await tx.query<{ session_id: string }>('select distinct session_id from runs_runs where account_id = $1 and session_id = any($2)', [accountId, fresh.map(session => session.sessionId)])
    for (const session of fresh) if (rows.some(row => row.session_id === session.sessionId)) session.sessionId = newId('ses', clock.now().getTime())
    if (rows.length) return false
    await tx.query(
      `select id from runs_runs r where account_id = $1 and session_id = any($2)
         and (state = 'lost' or moving->>'state' = 'starting' or not exists (select 1 from runs_runs later where later.account_id = r.account_id and later.session_id = r.session_id and later.n > r.n)) order by n for update`,
      [accountId, sessionIds],
    )
    await records.mutate(accountId, ORIGIN, [], { tx })
    return true
  }

  const waitingForHub = async (accountId: AccountId, hub: string): Promise<number> =>
    (await db.query<{ n: number }>("select count(*)::int as n from runs_runs where account_id = $1 and state = 'queued' and queued_cause = 'hub_off' and split_part(source, '/hub/', 2) = $2", [accountId, hub])).rows[0]?.n ?? 0

  const going = async (accountId: AccountId, runIds: readonly RunId[]): Promise<RunId[]> => (await goingOf(db, accountId, runIds)).map(({ asked }) => asked)

  async function stopTogether(tx: Tx, accountId: AccountId, runIds: readonly RunId[], stops: (work: Going & { alreadyStopping: boolean }) => Stops | Promise<Stops>, alsoHeld: readonly RunId[] = []): Promise<Array<{ asked: RunId; state: RunState; stopped: boolean }>> {
    if (!runIds.length) return []
    const { rows: sessions } = await tx.query<{ id: string }>('select distinct session_id as id from runs_runs where account_id = $1 and id = any($2) and turn is null order by id', [accountId, runIds])
    for (const { id } of sessions) await lockSession(tx, accountId, id)
    const together = await goingOf(tx, accountId, runIds, true, alsoHeld)
    const ended = runIds.filter(id => !together.some(({ asked }) => asked === id))
    const { rows: mayStillChange } = await tx.query<{ id: string }>(
      `select r.id from runs_runs r where r.account_id = $1 and r.session_id = any($3) and r.state <> 'done' and r.chosen <> '[]' and exists (
         select 1 from runs_runs asked where asked.account_id = $1 and asked.id = any($2) and asked.turn is null and asked.session_id = r.session_id and asked.n <= r.n) order by r.n for update`,
      [accountId, ended, sessions.map(({ id }) => id)],
    )
    if (mayStillChange.length) await tx.query(`update runs_runs set chosen = '[]' where id = any($1)`, [mayStillChange.map(({ id }) => id)])
    const done = []
    for (const { asked, runs, row } of together) {
      const answer = await stops({ asked, runs, alreadyStopping: !!row.stop_requested_at && !isMoving(row) })
      const stopped = !!answer
      if (stopped) await (row.state === 'waiting_input' && !row.work ? stopAsking : stopRow)(tx, row, answer === 'keeps_messages')
      done.push({ asked, state: row.state, stopped })
    }
    return done
  }

  async function turnRefusal(accountId: AccountId, agent: AgentId, tx?: Tx, known?: Settings): Promise<TurnRefusal | null> {
    if (!listedAgent(agent)?.byChoice) return null
    const { settings } = known ?? await settingsOf(accountId, tx)
    const refused = await asksFirst(tx ?? db, { accountId, person: accountId, settings, door }, agent, null)
    return refused && { refused }
  }

  const turnComputers = async (accountId: AccountId, tx?: Tx) => (await machines.list(accountId, tx)).filter(c => mayUse(c, accountId))

  async function turnChoice(accountId: AccountId, tx?: Tx): Promise<TurnChoice> {
    const known = await settingsOf(accountId, tx)
    const { settings } = known
    const { agent, source } = settingFor('thread', settings)
    if (isHubKey(source)) {
      const hubs = await machines.hubs.others(tx ?? db, accountId)
      const state = hubs.state.forComputers(new Set((await turnComputers(accountId, tx)).flatMap(c => c.owner === accountId ? [c.id] : [])))
      if (state.ended(source)) {
        const next = settingFor('thread', settings, null, state.ended).agent
        return await turnRefusal(accountId, next, tx, known) ?? { agent: next, routed: false }
      }
    }
    return await turnRefusal(accountId, agent, tx, known) ?? { agent, routed: savedFor('thread', settings)?.agent === agent }
  }

  async function placeTurn(accountId: AccountId): Promise<{ agent: AgentId; waits: TurnWait; chosen: null } | { agent: AgentId; waits: null; chosen: Choice | null }> {
    const computers = await turnComputers(accountId)
    const settings = await settingsOf(accountId)
    const agent = talksWith(settings)
    if (!platform.config.router && !namesItsOwn({ kind: 'thread' }, settings.settings)) {
      const refused = await turnRefusal(accountId, agent, undefined, settings)
      if (refused) return { agent, waits: refused, chosen: null }
      const own = ownOnly(accountId, computers, await machines.hubs.places(db, accountId, computers), await machines.signIns(db, accountId))
      const through = standIns(own.places, own.signIns, null)
      const all = asSignedIn(computers, own.signIns, through, own.places.some(place => place.hub !== undefined))
      const able = all.computers.filter(c => readyForTurn(c, agent) && mayTake({ agent, work: null, mode: 'chat' }, c, triesWindows(accountId), holdsIn(accountId)))
      const [first] = able
      if (!first) return { agent, waits: { agent, state: 'runner_outdated', computer: null }, chosen: null }
      const reached = through.filter(place => able.some(c => c.id === place.machine))
      const places = [...reached, ...machines.sources(able, all.signIns).places].filter(place => place.agent === agent)
      if (places.some(place => place.state === 'ready')) return { agent, waits: null, chosen: null }
      const [nearest] = places
      return { agent, waits: nearest ? turnWait(waitAt(nearest), agent) : { agent, state: 'agent_not_ready', computer: first.name }, chosen: null }
    }
    const chosen = choose({ kind: 'thread', starter: accountId, modes: true }, await chooserFacts(db, accountId, computers, settings))
    const by = chosen.agent ?? agent
    const refused = await turnRefusal(accountId, by, undefined, settings)
    if (refused) return { agent: by, waits: refused, chosen: null }
    return chosen.waits ? { agent: by, waits: turnWait(chosen.waits, by), chosen: null } : { agent: by, waits: null, chosen }
  }

  async function queueTurn(accountId: AccountId, turn: string): Promise<TurnWait | null> {
    const { agent, waits, chosen } = await placeTurn(accountId)
    if (waits) return waits
    return db.tx(async tx => {
      const refused = await turnRefusal(accountId, agent, tx)
      if (refused) return refused
      await tx.query('update runs_runs set request_id = null where account_id = $1 and request_id = $2 and turn is not null and not (state = any($3))', [accountId, turn, LIVE])
      const inserted = await one(
        tx,
        `insert into runs_runs (id, account_id, session_id, request_id, agent, message, prompt, inputs, folder, state, created_at, mode, web, turn, kind, model, source, source_label, source_reason, computer_reason, bound, picked_account, started_by)
         values ($1, $2, $3, $3, $13, '', '', '[]', $4, 'queued', $5, 'chat', false, $3, 'thread', $6, $7, $8, $9, $10, $11, $12, $2) on conflict (account_id, request_id) do nothing returning ${COLUMNS}`,
        [newId('run', clock.now().getTime()), accountId, turn, folderFor(turn), clock.now(), chosen?.model ?? null, ...choiceColumns(chosen, { without: null }), agent],
      )
      const placed = inserted ?? await one(
        tx,
        `update runs_runs set agent = $10, model = $3, source = $4, source_label = $5, source_reason = $6, computer_reason = $7, bound = $8, picked_account = $9
         where account_id = $1 and request_id = $2 and turn is not null and state = 'queued'
           and claimed_at is null and claimed_by is null and agent_session_id is null
           and (agent, model, bound, picked_account) is distinct from ($10::text, $3::text, $8::jsonb, $9::jsonb) returning ${COLUMNS}`,
        [accountId, turn, chosen?.model ?? null, ...choiceColumns(chosen, { without: null }), agent],
      )
      if (!placed) return null
      await wake.notify(tx, accountId)
      logFor(placed).info(inserted ? 'runs.turn_queued' : 'runs.turn_placed_again', { turn })
      return null
    })
  }

  async function stopTurn(accountId: AccountId, turn: string): Promise<void> {
    await db.tx(async tx => {
      const row = await one(tx, `select ${COLUMNS} from runs_runs where account_id = $1 and request_id = $2 and turn is not null for update`, [accountId, turn])
      if (row && LIVE.includes(row.state)) await stopRow(tx, row)
    })
  }

  async function workingTurns(accountId?: AccountId): Promise<Array<{ accountId: AccountId; turn: string }>> {
    const { rows } = await db.query<{ accountId: AccountId; turn: string }>(`select account_id as "accountId", turn from runs_runs where turn is not null and ask is null and state in ('queued', 'running') and ($1::text is null or account_id = $1)`, [accountId ?? null])
    return rows
  }

  async function turnRun(accountId: AccountId, turn: string): Promise<RunId | null> {
    const { rows } = await db.query<{ id: RunId }>("select id from runs_runs where account_id = $1 and request_id = $2 and turn is not null and state = any($3)", [accountId, turn, LIVE])
    return rows[0]?.id ?? null
  }

  async function beginTurn(tx: Tx, row: RunRow, turn: string): Promise<boolean> {
    if (row.ask) return true
    await tx.query('savepoint turn')
    try {
      const prompt = await rules.turns?.begin(tx, row.account_id, turn)
      if (!prompt) {
        await tx.query('delete from runs_runs where id = $1', [row.id])
        logFor(row).info('runs.turn_dropped', { turn })
        return false
      }
      row.prompt = prompt
      return true
    } catch (error) {
      await tx.query('rollback to savepoint turn')
      logFor(row).warn('runs.turn_not_begun', { turn, error })
      return false
    }
  }

  async function endAsk(tx: Tx, row: RunRow, by: string): Promise<void> {
    endedAsk(row)
    await tx.query('delete from runs_events where run_id = $1', [row.id])
    await tx.query(`update runs_runs set prompt = '' where id = $1`, [row.id])
    await save(tx, row)
    await wake.notify(tx, row.account_id)
    await tx.query('select pg_notify($1, $2)', [EVENTS_CHANNEL, row.id])
    await platform.outbox.add(tx, LOOK_TOPIC, `${row.id}:ended`, { accountId: row.account_id, sessionId: by } satisfies SubagentsLook)
    logFor(row).info('runs.ask_ended', { state: row.state, way: row.ask?.way, ...(row.reason && { reason: row.reason }) })
  }

  async function endTurn(tx: Tx, row: RunRow, turn: string): Promise<void> {
    if (row.ask) return endAsk(tx, row, row.ask.by)
    const outcome = turnOutcome(row)
    await tx.query('delete from runs_events where run_id = $1', [row.id])
    Object.assign(row, TURN_CLEARED, { prompt: '', streamed: false, shown_seq: row.last_seq })
    await tx.query(`update runs_runs set prompt = '' where id = $1`, [row.id])
    await save(tx, row)
    if (row.claimed_by && platform.config.router) await wake.notify(tx, row.account_id)
    await tx.query('select pg_notify($1, $2)', [EVENTS_CHANNEL, row.id])
    const heard = (await rules.turns?.ended(tx, row.account_id, turn, outcome, row.agent, row.used_web)) ?? false
    logFor(row).info('runs.turn_ended', { turn, state: row.state, heard, ...(row.reason && { reason: row.reason }) })
  }

  async function loseTurn(tx: Tx, row: RunRow, turn: string): Promise<void> {
    Object.assign(row, { state: 'lost', lease_hash: null, ended_at: clock.now() })
    await endTurn(tx, row, turn)
  }

  const sawChats: Store['sawChats'] = async (tx, accountId, runId, { shown, given, texts, chats }) => {
    const row = await one(tx, `select ${COLUMNS} from runs_runs where account_id = $1 and id = $2 for update`, [accountId, runId])
    if (row?.state !== 'running') return false
    const all = [...new Set([...row.chats, ...chats])]
    const { rows: [now] } = await tx.query<Pick<RunRow, 'used_web'>>(
      `update runs_runs set chats = $2, saw_chats = saw_chats or $5 or exists (select 1 from runs_runs f join runs_runs e on e.account_id = f.account_id and e.session_id = f.session_id and e.n <= f.n where f.account_id = $4 and f.id = any($3) and e.saw_chats), read_runs = array(
           select unnest(read_runs) union select unnest($3::text[]) union select f.repeats from runs_runs f where f.account_id = $4 and f.id = any($3) and f.repeats is not null
           union select one from runs_runs f join runs_runs e on e.account_id = f.account_id and e.session_id = f.session_id and e.n <= f.n cross join unnest(e.read_runs) as one where f.account_id = $4 and f.id = any($3)
         ), used_web = case when exists (select 1 from runs_runs e where e.account_id = $4 and e.used_web and e.session_id in (select session_id from runs_runs where account_id = $4 and id = any($3))) then true else used_web end where id = $1 returning used_web`,
      [runId, all, texts, accountId, shown],
    )
    if (given.length) await addGiven(tx, row, given, await withoutWatched(accountId, given, await watchedIn(accountId, texts, tx), tx))
    if (all.length > row.chats.length) await show(tx, Object.assign(row, { ...now, chats: all }), true)
    return true
  }

  const startOf = async (tx: Tx, row: RunRow): Promise<string | null> =>
    row.started_from ?? (row.repeats && (await one(tx, `select ${COLUMNS} from runs_runs where account_id = $1 and id = $2`, [row.account_id, row.repeats]))?.started_from) ?? (row.written_by?.by === 'connection' ? 'connection' : null)

  const takes = async (tx: Tx, row: RunRow, { agents }: PollRequest) => {
    const opens = platform.config.messagesNow && mayTakeMessages(row, agents, await startOf(tx, row))
    const stays = opens && agents.some(agent => agent.id === row.agent && agent.takesMessages && agent.messagesStay)
    return { takes_messages: opens || null, messages_stay: stays || null }
  }

  async function sendable(tx: Tx, row: RunRow, { agents, version }: PollRequest, os: string | null, elsewhere: boolean) {
    if (row.work?.action !== 'build' || !row.inputs.length) return
    const why = cannotSee(holdsIn(row.account_id), row.agent, { agents, os, runnerVersion: version }, elsewhere)
    row.inputs = row.inputs.map(({ fileId, path }) => ({ fileId, path, ...(why && { withheld: why }) }))
    await tx.query('update runs_runs set inputs = $2 where id = $1', [row.id, JSON.stringify(row.inputs)])
  }

  const laterOf = async (tx: Tx, row: RunRow): Promise<LaterMessage[]> => (row.repeats ? laterIn(tx, row.account_id, { attemptsOf: row.id }) : [])

  async function toolsFor(tx: Tx, row: RunRow, poll: PollRequest, computer: Partial<Pick<Computer, 'name' | 'os' | 'notTaken' | 'updateCommand'>> | null, later: readonly LaterMessage[]): Promise<RunTools | null> {
    if (row.work || row.ask) return null
    await holdWeb(tx, row)
    const os = computer?.os ?? null
    const off: ToolsOff = { lacks: [], computer: computer?.name ? `“${computer.name}”` : 'your computer', ...(computer && needsCommand(computer) && { command: true as const }) }
    const run: ToolsRun = {
      async readDocument(id, rev) {
        if (!row.used_web && await rules.webBehind?.(tx, row.account_id, new Map([[id, rev]]), [])) {
          row.used_web = true
          await tx.query('update runs_runs set used_web = true where id = $1', [row.id])
        }
      },
      runId: row.id,
      accountId: row.account_id,
      sessionId: row.session_id,
      issueId: row.issue_id,
      documentId: row.document_id,
      projectId: row.project_id,
      factory: row.factory,
      mode: row.mode ?? 'outside',
      tool: row.tool,
      message: withLater(row.message, later),
      agent: row.agent,
      agentVersion: poll.agents.find(a => a.id === row.agent)?.version ?? null,
      runnerVersion: poll.version,
      os,
      startedBy: row.started_by,
      startedFrom: await startOf(tx, row),
      web: row.web && !row.read,
      tell(text) {
        row.prompt += `\n\n${text}`
      },
      expects(what, isClosed = false) {
        if (isClosed) off.closed = 'now'
        else off.lacks.push(what)
      },
    }
    const gap = toolsGapAt(run.agent, { os, runnerVersion: run.runnerVersion, version: run.agentVersion })
    const tools = gap ? null : await firstOf(run.mode === 'chat' ? rules.chatTools : rules.tools, provider => provider(tx, run))
    if (gap && run.mode !== 'chat') for (const without of rules.toolsMissing) await without(tx, run, gap)
    if (off.closed && await wasClosed(tx, row.id)) off.closed = 'before'
    const before = row.tools_off
    row.tools_off = off.lacks.length || off.closed ? { ...off, ...(gap && { gap }) } : null
    if (!isDeepStrictEqual(row.tools_off, before)) await tx.query('update runs_runs set tools_off = $2 where id = $1', [row.id, row.tools_off && JSON.stringify(row.tools_off)])
    return tools
  }

  type Agreed = { text: string | null; given: string[]; watched?: readonly string[] }
  type Left = { rewrites: Rewrite[]; unsure: RunRow[]; sessions: string[]; records: Map<RunId, string[]>; permissions: Map<RunId, WebAsk>; retryAt: number; paused?: boolean }
  type Heard = { knows: boolean; lost: boolean }
  type Begins = Agreed & Pick<RunRow, 'agreed' | 'agreed_from'> & { decides?: boolean; anew?: boolean }

  async function agreedIn(tx: Tx, row: RunRow, ask: Material): Promise<Agreed & { own: boolean; held: boolean; alone: boolean }> {
    const first = row.repeats ? await one(tx, `select ${COLUMNS} from runs_runs where account_id = $1 and id = $2`, [row.account_id, row.repeats]) : row
    if (!first || first.started_by !== row.started_by) return { text: null, given: [], own: false, held: false, alone: false }
    const read = first.request_id ? await ask(tx, { accountId: row.account_id, runId: first.id, requestId: first.request_id }) : null
    const { text, given, watched = [] } = read === null || typeof read === 'string' ? { text: null, given: [] } : read
    const own = read === 'gone' || first.agreed === 'own' || row.agreed === 'own'
    return { text, given, watched, own, held: own || text !== null || first.agreed === 'held' || row.agreed === 'held', alone: read === 'alone' }
  }

  async function agreedFor(tx: Tx, row: RunRow, machineId: MachineId, ask: Material, heard: Heard): Promise<Begins> {
    const own = await agreedIn(tx, row, ask)
    if (own.text !== null) return { ...own, agreed: 'own', agreed_from: null, decides: true }
    const asked: Begins = { text: null, given: [], agreed: 'asked', agreed_from: null }
    if (own.own) return asked
    const { before, read } = (await unfinishedBefore(tx, row, machineId)) ?? { before: null, read: false }
    const isUnknown = before?.agreed === 'asked'
    const without = { text: isUnknown ? AGREED_UNKNOWN : null, given: [], agreed: null, agreed_from: null, decides: isUnknown }
    if (own.alone) return { ...without, anew: heard.knows }
    if (read && before && knewWhat(before)) {
      const from = before.agreed === 'held' ? before.agreed_from : (before.repeats ?? before.id)
      const source = from && (await one(tx, `select ${COLUMNS} from runs_runs where account_id = $1 and id = $2`, [row.account_id, from]))
      return !row.written_by && source && source.started_by === row.started_by && (await agreedIn(tx, source, ask)).text !== null ? { text: null, given: [], agreed: 'held', agreed_from: from } : asked
    }
    const isLeftOut = before !== null && row.without.includes(before.id)
    const earlier = before && !read && !isLeftOut && before.agreed !== 'asked' ? await agreedIn(tx, before, ask) : null
    if (before && earlier?.text && !row.written_by && !row.repeats && row.mode === 'work' && before.mode === 'work') {
      const stopped = await stoppedAt(tx, before)
      return { text: agreedBefore({ words: before.message, asked: stopped && { ...stopped, answer: row.message } }, earlier.text), given: earlier.given, watched: earlier.watched, agreed: 'held', agreed_from: before.repeats ?? before.id }
    }
    if (own.held || earlier?.held || (isLeftOut && knewWhat(before)) || (before && heard.lost)) return asked
    return without
  }

  async function heardIn(tx: Tx, row: RunRow, machineId: MachineId): Promise<Heard> {
    if (row.resume_session_id === null || !(await continuesThere(tx, row, machineId))) return { knows: false, lost: false }
    const agreements = await agreementsIn(tx, row)
    if (!agreements.length || !rules.standing || (await rules.standing(tx, row.account_id, agreements))) return { knows: agreements.some(({ agreed }) => agreed), lost: false }
    await startAnew(tx, records, row)
    return { knows: false, lost: agreements.some(({ open }) => open) }
  }

  async function addGiven(tx: Tx, row: Pick<RunRow, 'id'>, ids: readonly string[], watched: ReadonlySet<string>, kinds: Record<string, SourceKind[]> = {}): Promise<void> {
    const { rows: [now] } = await tx.query<{ given: string[] | null; kinds: NotedKinds | null }>('select given, kinds from runs_runs where id = $1 for update', [row.id])
    if (!now?.given) return
    const noted = notedWith({ given: now.given, kinds: now.kinds }, { ids, watched, kinds })
    await tx.query('update runs_runs set given = array(select distinct unnest(given || $2::text[])), kinds = $3 where id = $1', [row.id, ids, noted && JSON.stringify(noted)])
  }

  async function passGiven(tx: Tx, accountId: AccountId, from: RunId, to: RunId): Promise<void> {
    const passed = await passedOn(accountId, [from], tx)
    if (!passed.length) return
    const noted = await records.withOrigins(accountId, passed, { tx })
    await addGiven(tx, { id: to }, noted, await withoutWatched(accountId, passed, await watchedIn(accountId, [from], tx), tx), await records.sourceKinds(accountId, noted, { tx }))
  }

  async function materialFor(tx: Tx, row: RunRow, machineId: MachineId, left: Left, checking = false): Promise<{ text: string | null; decides: boolean } | null> {
    if (row.work || row.turn || !rules.material) return { text: null, decides: false }
    await tx.query('savepoint material')
    try {
      const heard = await heardIn(tx, row, machineId)
      const { text, given, watched = [], agreed, agreed_from, decides = false, anew } = await agreedFor(tx, row, machineId, rules.material, heard)
      if (!checking && given.length) {
        const noted = await records.withOrigins(row.account_id, given, { tx })
        left.records.get(row.id)?.push(...noted)
        await addGiven(tx, row, noted, await withoutWatched(row.account_id, given, new Set(watched), tx), await records.sourceKinds(row.account_id, noted, { tx }))
      }
      if (!checking && anew) await startAnew(tx, records, row)
      await tx.query(checking || agreed === 'asked' ? 'rollback to savepoint material' : 'release savepoint material')
      unreadSince.delete(row.id)
      Object.assign(row, { agreed, agreed_from })
      if (agreed !== 'asked') return { text, decides }
      left.unsure.push(row)
      return null
    } catch (error) {
      await tx.query('rollback to savepoint material')
      if (error instanceof EarlierInUse) {
        left.sessions.push(row.session_id)
        return null
      }
      logFor(row).warn('runs.material_not_read', {})
      const now = clock.now().getTime()
      const since = unreadSince.get(row.id) ?? now
      unreadSince.set(row.id, since)
      if (now - since > UNREAD_GIVE_UP_MS) await endWithoutRunner(tx, row, MATERIAL_NOT_READ)
      return null
    }
  }

  async function holdsOutside(tx: Tx, row: RunRow, left: Left): Promise<boolean> {
    const ids = row.mode === 'work' ? left.records.get(row.id) ?? [] : []
    return ids.length > 0 && await records.anyOutside(tx, row.account_id, ids) && (await outsideNow(row.account_id, [row.id], { tx })).has(row.id)
  }

  async function changedAtStart(tx: Tx, row: RunRow, left: Left): Promise<boolean> {
    if (!row.prompt.trim() && row.work && !hasAgent(row.work)) row.prompt = row.message
    if (!row.prompt.trim()) {
      await endAccess(tx, row, { reason: 'prompt_missing', error: 'The instructions for this run are missing.' })
      return true
    }
    const permission = left.permissions.get(row.id)
    if (!permission && (row.mode !== 'work' || !left.records.get(row.id)?.length)) return false
    await holdWorkspace(tx, row)
    return permission ? !(await mayUseWeb(permission, tx)) : holdsOutside(tx, row, left)
  }

  async function askWhat(asked: RunRow): Promise<void> {
    await db.tx(async tx => {
      await holdEarlier(tx, asked.account_id, [asked.session_id], asked.id)
      const row = await one(tx, `select ${COLUMNS} from runs_runs where id = $1 for update`, [asked.id])
      if (!row || row.state !== asked.state || row.rev !== asked.rev || row.lease_hash !== asked.lease_hash || row.last_seq !== asked.last_seq) return
      await (asked.resume_session_id === row.resume_session_id ? forgetConversations : startAnew)(tx, records, row)
      Object.assign(row, { agreed: asked.agreed, agreed_from: asked.agreed_from })
      await endWithoutRunner(tx, row, NOT_SURE_WHAT)
    }).catch(error => logFor(asked).warn('runs.question_not_asked', { error }))
  }

  async function grantFor(tx: Tx, row: RunRow, caller: MachineId): Promise<{ proxy: WorkProxy } | { reason: string; error: string } | null> {
    if (refusesOutside(row, holdsIn(row.account_id))) return notHeldBy(holdsIn(row.account_id))
    if (!hasAgent(row.work) || isHubKey(row.source) || usesOwn(row) || !rules.grants) return null
    return rules.grants.issue(tx, { run: row.id, owner: row.account_id, startedBy: row.started_by, caller, account: row.work.account, source: row.source })
  }

  async function ownSourceFor(tx: Tx, row: RunRow, poll: PollRequest, computer: Awaited<ReturnType<MachinesHandle['mayClaim']>>): Promise<{ local: string; used: string } | null | undefined> {
    if (!usesOwn(row)) return null
    const source = await machines.addresses.held(tx, poll, row.source)
    return source && computer && computerCredential.mayUseComputerCredential(computer, row.started_by, source.credential) ? source : undefined
  }

  async function sharedAt(tx: Tx, row: RunRow, machine: MachineId, computer: sharedRuns.SharedComputer | null) {
    if (!computer || !sharedRuns.sharedComputer(computer)) return null
    const source = hasAgent(row.work) ? await machines.addresses.sharedAddress(tx, machine, row.source) : null
    return sharedRuns.sharedWorkBlock(computer, { kind: kindOf(row), addresses: machines.addresses.inUse(row.account_id), session: !!row.resume_session_id, source: source?.agent === row.agent ? source : null, ...sharedRuns.sharedJob(row.work) })
  }

  const NO_SHARED_CODE = { reason: 'shared_code', error: 'This work can only use code saved for its starter on this shared computer.' }

  async function sharedCodeBlock(tx: Tx, row: Pick<RunRow, 'account_id' | 'started_by' | 'work'>, machine: MachineId) {
    const job = row.work
    const readingPull = job?.action === 'deliver' && !!job.pullRequest && !job.onto
    const commit = job?.action === 'build' ? job.code?.commit ?? job.from : job?.action === 'deliver' ? (readingPull ? job.acceptedHead ?? job.head : job.head) : job?.action === 'checks' ? job.commit : null
    if (!commit || !job) return job?.action === 'build' ? null : NO_SHARED_CODE
    const earlier = await one(tx, `select ${COLUMNS} from runs_runs where account_id = $1 and work->>'order' = $2 and work->>'action' = 'build' and shared_computer and claimed_by = $4 and coalesce(started_by, account_id) = $5
      and (evidence->>'head' = $3 or unfinished->>'commit' = $3) order by n desc limit 1`, [row.account_id, job.order, commit, machine, row.started_by])
    if (!earlier || !await factoryRunOpen(tx, { workspace: row.account_id, person: row.started_by }, earlier, true)) return NO_SHARED_CODE
    if (job.action === 'deliver' && !readingPull && earlier.evidence?.files.some(({ path, from }) => [path, from].some(name => name === '.github' || name?.startsWith('.github/')))) {
      return { reason: 'shared_workflows', error: 'This change edits the repository’s GitHub workflows. Deliver it from your own computer.' }
    }
    return null
  }

  async function placeFacts(poll: PollRequest) {
    const { rows } = await db.query<{ places: boolean | null }>(`select bool_or($2 or bound is not null or read is not null) as places from runs_runs where account_id = $1 and state = 'queued'`, [poll.accountId, platform.config.router])
    const places = rows[0]?.places ?? null
    if (places === null) return null
    const [computers, settings] = await Promise.all([machines.list(poll.accountId), places ? settingsOf(poll.accountId) : null])
    const computer = computers.find(c => c.id === poll.machineId)
    if (computer) computer.agents = poll.agents
    return { computers, settings }
  }

  async function work(poll: PollRequest, at: Date, { sessions, given, holds }: { sessions: ReadonlySet<string>; given: readonly RunnerCommand[]; holds: Answer }): Promise<{ commands: RunnerCommand[]; lookAgain: boolean; left: Left }> {
    const facts = await placeFacts(poll)
    return db.tx(async tx => {
      const asking = await machines.mayClaim(tx, poll.machineId)
      const sharing = !!asking && sharedRuns.sharedComputer(asking)
      const scope = readOnce((person: AccountId) => sharedRuns.sharedScope(tx, poll.accountId, person))
      const sharedFor = async (row: RunRow): Promise<SharedRun | null> => {
        if (!sharing) return null
        const profile = row.work?.action === 'deliver' ? await records.get(row.account_id, 'people', records.storedPerson({ workspace: row.account_id, person: row.started_by }), { tx }) : null
        const display = profile?.data?.name?.trim() || 'a workspace member'
        return { shared: { starter: await scope(row.started_by) }, ...(row.work?.action === 'deliver' && { requestedBy: display }) }
      }
      const waitForShared = async (row: RunRow, offered = false): Promise<boolean> => {
        if (!sharing) return false
        const problem = await sharedAt(tx, row, poll.machineId, asking)
        if (!problem) return false
        if (row.work?.action === 'compare' || githubRead(row.work) || (problem.reason === 'shared_work' && row.machine_id === poll.machineId)) {
          await endWithoutRunner(tx, row, { reason: problem.reason, error: problem.text })
          return true
        }
        const changed = row.queued_reason !== problem.text
        Object.assign(row, { queued_cause: 'chosen_not_ready', queued_reason: problem.text })
        if (offered) await requeue(tx, row)
        else if (changed) await show(tx, row, true)
        return true
      }
      const owner = asking?.owner
      const mayClaim = !!asking?.open
      const removed = { reason: machines.removed.reason, error: machines.removed.text }
      const legacy = new Map<RunId, AccountId>()
      const oldStarters = readOnce(() => buildStarters(tx, poll.accountId, null))
      const recover = async (rows: Array<Pick<RunRow, 'id' | 'work' | 'started_by'> & { missing: boolean }>) => {
        const old = rows.filter(row => row.work && row.missing)
        if (!old.length) return
        const starters = await oldStarters()
        for (const row of old) {
          const starter = legacy.get(row.id) ?? starters.get(`${row.work?.order}:${row.work?.attempt}`)
          if (!starter) platform.log.info('runs.starter_unknown', { runId: row.id })
          row.started_by = starter ?? owner ?? poll.accountId
          legacy.set(row.id, row.started_by)
        }
      }
      const joined = await machines.hubs.hold(tx, poll.accountId, poll.machineId)
      const hubFor = (row: RunRow) => (joined && owner === row.started_by && row.source === `${row.agent}/hub/${joined.hub}` ? { join: joined.join, name: joined.name, ...(row.bound?.account !== undefined && { account: row.bound.account }) } : null)
      const atHandOver = readOnce(async () => chooserFacts(tx, poll.accountId, facts?.computers ?? await machines.list(poll.accountId, tx), await settingsOf(poll.accountId, tx)))
      const hasOrder = readOnce(async () => platform.config.router && Object.keys(readOrder((await settingsOf(poll.accountId, tx)).settings)).length > 0)
      const mayBeginNow = async (row: Brought, seen?: Known | null) =>
        !isBrought(row) && !(seen ? seen.order : await hasOrder()) || mayBegin(row, await atHandOver())
      const now = clock.now()
      const commands: RunnerCommand[] = []
      const left: Left = { rewrites: [], unsure: [], sessions: [], records: new Map(), permissions: new Map(), retryAt: Infinity }
      let lookAgain = mayClaim && [...holds.held.values()].includes(null)
      const builder = await records.get(poll.accountId, 'computers', poll.machineId, { tx })
      const caller: Held = { runnerVersion: poll.version, os: builder?.data?.os ?? null, agents: poll.agents }
      const me = { id: poll.machineId, name: builder?.data?.name ?? 'your computer', repos: builder?.data?.repos ?? null, runnerVersion: poll.version }
      let around: [readonly Computer[], SignIns] | null = null
      const heldHere = async ({ work: asked }: Pick<RunRow, 'work'>): Promise<TooOld | null> => {
        if (asked?.action !== 'build') return heldBy(me, asked, [], [])
        around ??= [facts?.computers ?? await machines.list(poll.accountId, tx), await machines.signIns(tx, poll.accountId)]
        return heldBy(me, asked, ...around)
      }
      const lease = () => {
        const token = newLease()
        return { token, hash: sha256(token), expires: new Date(now.getTime() + LEASE_MS) }
      }
      const signIns = await machines.signIns(tx, poll.accountId, poll.machineId)
      const signInOf = (row: RunRow) => (row.work || isHubKey(row.source) || usesOwn(row) ? null : signIns.find(s => s.agent === row.agent) ?? null)
      const mayTakeSignIn = (row: RunRow) => {
        if (!asking) return false
        if (asking.owner === row.started_by || isHubKey(row.source) || usesOwn(row) || (row.work && !hasAgent(row.work))) return true
        const signIn = row.work ? signIns.find(s => s.id === signInUsed(row, null)) : signInOf(row)
        return computerCredential.mayUseComputerCredential(asking, row.started_by, signIn?.credential ?? 'personal')
      }
      const expects = (row: RunRow) => (isHubKey(row.source) || usesOwn(row) ? undefined : (row.work ? signIns.find(s => s.id === signInUsed(row, null)) : signInOf(row))?.expects)
      const signedIn = signIns.filter(s => !s.refusal && poll.agents.some(a => a.id === s.agent && !a.problem)).map(s => s.agent)
      const reached = joined && facts ? (await machines.hubs.places(tx, poll.accountId, facts.computers)).filter(place => place.machine === poll.machineId && place.state === 'ready') : []
      const everySignIn = reached.length ? await machines.signIns(tx, poll.accountId) : []
      const through = ({ agent, machine_id, started_by }: Pick<RunRow, 'agent' | 'machine_id' | 'started_by'>) => {
        if (owner !== started_by) return null
        const own = ownOnly(started_by, facts?.computers.filter(c => mayUse(c, started_by)) ?? [], reached, everySignIn)
        return standIns(own.places, own.signIns, machine_id).find(place => place.agent === agent) ?? null
      }
      const usable = [...signedIn, ...reached.map(place => place.agent)]
      const builds = builder?.data ? canBuild(builder.data) : false
      const takeable = async (before: Known | null = null) => {
        const { rows } = await tx.query<Pick<RunRow, 'id' | 'source' | 'session_id' | 'kind' | 'work' | 'factory' | 'document_id' | 'bound' | 'mode' | 'agent' | 'machine_id' | 'started_by' | 'claimed_by' | 'claimed_at' | 'source_reason' | 'picked_account' | 'model' | 'created_at'> & { missing: boolean }>(
          `select id, created_at, source, session_id, kind, work, factory, document_id, bound, mode, agent, machine_id, claimed_by, claimed_at, source_reason, picked_account, model, started_by is null as missing, ${STARTER} from runs_runs where account_id = $1 and state = 'queued' and not (id = any($4))
             and (bound is not null or ((machine_id is null or machine_id = $3) and case when work is null then agent = any($2) else $5 end)) order by turn is null, ${CLAIM_ORDER}`,
          [poll.accountId, usable, poll.machineId, poll.running, builds],
        )
        await recover(rows)
        const known = before ?? (facts?.settings && rows.length > 0 ? await chooserFacts(tx, poll.accountId, facts.computers, facts.settings) : null)
        const looks = new Map(rows.map(row => [row.id, row.bound && known ? placeAgain(kindOf(row), { ...row, bound: row.bound }, row.started_by, known, { modes: needsModes(row), outside: needsClaude(row), reason: row.source_reason, model: row.model }) : null]))
        const asker = asking
        const refused = rows.filter(row => hubRefusal(row.bound?.source) ? true : row.work ? row.machine_id === poll.machineId && (!asker || !mayUse(asker, row.started_by)) : facts && notYours({ source: row.bound?.source ?? null, only: row.bound ? row.bound.only : row.machine_id }, { computers: facts.computers, places: known?.places ?? [], starter: row.started_by }))
        const others = new Set(rows.filter(row => !asker || !mayUse(asker, row.started_by) || refused.includes(row)).map(row => row.id))
        const waits = new Set(rows.filter(row => isHeldBy(holds, row)).map(row => row.id))
        lookAgain ||= [...waits].some(id => !holds.held.has(id))
        for (const row of rows) if (await heldHere(row) !== null || (row.work && !mayBegin(row, known))) waits.add(row.id)
        const closed = await closedOf(tx, poll.accountId, rows)
        const placed = rows.filter(row => {
          if (waitsForAgent(row.agent, kindOf(row)) || others.has(row.id) || (row.work && !builds) || awaitsCode(row) || waits.has(row.id) || closed.has(row.id)) return false
          const look = looks.get(row.id)
          if (look) return !look.waits && (look.machine === poll.machineId || !!look.anyOf?.all.includes(poll.machineId))
          return !row.bound && (!!row.work || signedIn.includes(row.agent) || !!through(row))
        })
        return { rows, known, looks, refused, others, closed, placed }
      }
      const early = platform.config.router && mayClaim ? await takeable() : null
      const places = new Set<string>()
      if (early?.known && early.placed.length > 0) for (const place of [poll.machineId, ...early.placed.map(row => homeOf(row.work, early.known!))]) if (place) places.add(place)
      if (places.size) await lockPlaces(tx, [...places])
      if (sessions.size) {
        await lockSessions(tx, poll.accountId, [...sessions])
        await holdEarlier(tx, poll.accountId, [...sessions])
      }
      const unsent = await tx.query<WaitingRow & { missing: boolean }>(
        `select started_by is null as missing, ${COLUMNS}, given, kinds, quote from runs_runs where account_id = $1 and claimed_by = $2 and state in ('running', 'stopping') and last_seq = 0
           and (claimed_at < $3 or (confirmed_at is null and offered_at < $3)) and not (id = any($4)) for update skip locked`,
        [poll.accountId, poll.machineId, at, [...poll.running, ...given.flatMap(command => (command.type === 'run' ? [command.run.id] : []))]],
      )
      await recover(unsent.rows)
      for (const row of unsent.rows) {
        if (mayHaveArrived(row, at, now)) {
          lookAgain = true
          continue
        }
        if (row.state === 'stopping') {
          Object.assign(row, { state: 'stopped', ended_at: now })
          await dropFreshPrompt(tx, row)
          await settle(tx, row)
          continue
        }
        if (await stoppedBySwitch(tx, row)) continue
        const shut = (await closedOf(tx, poll.accountId, [row])).has(row.id)
        if (shut ? await endForIssue(tx, row, await closedInSession(tx, row)) : await checkAtTake(tx, row, poll.machineId, left)) continue
        if (await stoppedByAccess(tx, row)) continue
        if (row.shared_computer !== sharing) {
          await endAccess(tx, row, FACTORY_ACCESS_LOST)
          continue
        }
        if (checksFactoryAccess(row) && !isAtLeast(poll.version, FACTORY_ACCESS_FROM)) continue
        if (!asking || !mayUse(asking, row.started_by) || readsForAnother(row, owner)) {
          await endWithoutRunner(tx, row, removed)
          continue
        }
        if (await waitForShared(row, true)) continue
        const sharedCode = sharing && await sharedCodeBlock(tx, row, poll.machineId)
        if (sharedCode) {
          await endWithoutRunner(tx, row, sharedCode)
          continue
        }
        if (!mayTakeSignIn(row)) {
          Object.assign(row, { queued_cause: 'sign_in', queued_reason: computerCredential.PERSONAL_PLAN.error })
          await requeue(tx, row)
          continue
        }
        if (waitsForAgent(row.agent, kindOf(row)) || shut) {
          await requeue(tx, row)
          continue
        }
        if (!await mayBeginNow(row)) {
          await requeue(tx, row)
          continue
        }
        const noHub = hubRefusal(row.source)
        if (noHub) {
          await endWithoutRunner(tx, row, noHub)
          continue
        }
        const signIn = signInOf(row)
        if (!signIn && row.source && !row.work && !isHubKey(row.source) && !usesOwn(row)) {
          const reason = SIGN_IN_WAITS.signed_out(row.agent, me.name, computersPage(kindOf(row)))
          Object.assign(row, { queued_cause: 'sign_in', queued_reason: reason })
          await requeue(tx, row)
          continue
        }
        const changed = signIn && row.source && !machines.holdsSource(signIn, row.source)
        const ended = changed ? 'changed' : signIn?.lostName ? 'unnamed' : ENDED_STATE[signIn?.refusal ?? '']
        if (ended) {
          await endWithoutRunner(tx, row, accountEnding({ state: ended, unnamed: signIn?.unnamed ?? undefined }, `${nameOf(row.agent)} on “${await computerName(tx, row) ?? 'its computer'}”`, row))
          continue
        }
        if (listedAgent(row.agent)?.needsFingerprint && (signIn?.refusal === 'account_unnamed' || !poll.agents.some(a => a.id === row.agent && !a.problem))) {
          await requeue(tx, row)
          continue
        }
        const older = await heldHere(row)
        if (older !== null) {
          const { cause, text } = tooOldFor(row.work, older)
          Object.assign(row, { queued_cause: cause, queued_reason: text })
          await requeue(tx, row)
          continue
        }
        if (needsModes(row) && !mayTake(row, caller, triesWindows(poll.accountId), holdsIn(poll.accountId))) {
          await requeue(tx, row)
          continue
        }
        const hub = hubFor(row)
        if (isHubKey(row.source) && !machines.hubs.open(poll.accountId)) {
          await requeue(tx, row)
          continue
        }
        if (isHubKey(row.source) && !hub) {
          await endWithoutRunner(tx, row, { reason: 'hub_left', error: `“${await computerName(tx, row) ?? 'The computer'}” no longer uses ${row.source_label ?? 'the hub'}, so this work did not start. Choose where it runs, then send it again.` })
          continue
        }
        const grant = await grantFor(tx, row, poll.machineId)
        if (grant && 'reason' in grant) {
          await endWithoutRunner(tx, row, grant)
          continue
        }
        const own = await ownSourceFor(tx, row, poll, asking)
        if (own === undefined) {
          await endWithoutRunner(tx, row, sourceGone(row))
          continue
        }
        const failedBefore = unreadSince.has(row.id)
        const material = await materialFor(tx, row, poll.machineId, left)
        if (!material) {
          lookAgain ||= !failedBefore
          continue
        }
        const taking = await takes(tx, row, poll)
        await sendable(tx, row, poll, builder?.data?.os ?? null, !!grant?.proxy.address)
        await holdWorkspace(tx, row)
        if (taking.takes_messages ? await forgetReasons(tx, row.account_id, row.session_id) : await backInLine(tx, platform, row.id)) await showLine(tx, row)
        if (await changedAtStart(tx, row, left)) {
          lookAgain = true
          continue
        }
        const next = lease()
        const shown = unconfirmed(row)
        Object.assign(row, { lease_hash: next.hash, lease_expires_at: next.expires, confirmed_at: null, offered_at: at, given_again: true, agent_model: droppedModel(row, poll.agents), ...taking, ...(own && { sign_in: own.used }) })
        if (shown) await save(tx, row)
        else await show(tx, row, false)
        await tellGiven(tx, row, now)
        const later = await laterOf(tx, row)
        commands.push({ type: 'run', run: spec(row, next.token, await handOver(tx, row, material.decides), poll.agents, poll.version, { tools: await toolsFor(tx, row, poll, builder?.data ?? null, later), later, checkFactoryAccess: checksFactoryAccess(row), proxy: grant?.proxy ?? null, signIn: expects(row), hub, own: own?.local ?? null, material: material.text, shared: await sharedFor(row) }) })
        logFor(row).info('runs.redelivered', {})
      }
      if (poll.running.length) {
        const shared = await accounts.isShared(tx, poll.accountId)
        const active = await tx.query<RunRow>(
          `select ${COLUMNS} from runs_runs where account_id = $1 and claimed_by = $2 and id = any($3)
           and state = 'running' and ($4 or work->>'action' in ('feedback', 'issues')) order by n for update skip locked`, [poll.accountId, poll.machineId, poll.running, shared],
        )
        for (const row of active.rows) {
          if (await stoppedByAccess(tx, row)) continue
          if (row.shared_computer !== sharing) {
            await endAccess(tx, row, FACTORY_ACCESS_LOST)
            continue
          }
          if (!sharing) continue
          if (!asking || !mayUse(asking, row.started_by)) await endAccess(tx, row, FACTORY_ACCESS_LOST)
          else {
            const problem = await sharedAt(tx, row, poll.machineId, asking)
            if (problem) await endAccess(tx, row, { reason: problem.reason, error: problem.text })
          }
        }
      }
      const stopping = await tx.query<RunRow>(
        `update runs_runs set stop_sent_at = $4 where id in (
           select id from runs_runs where account_id = $1 and claimed_by = $2 and id = any($3) and not (id = any($6))
             and (state = 'stopping' or (state in ('failed', 'stopped') and lease_hash is null))
             and (stop_sent_at is null or stop_sent_at <= $5) for update skip locked) returning ${COLUMNS}`,
        [poll.accountId, poll.machineId, poll.running, poll.stopping ? at : now, new Date(poll.stopping ? at.getTime() - 1 : now.getTime() - STOP_RESEND_MS), poll.stopping ?? []],
      )
      for (const row of stopping.rows) {
        commands.push({ type: 'stop', runId: row.id })
        if (hearsStop(row)) await show(tx, row, true)
      }
      const held = await tx.query<RunRow>(
        `select ${COLUMNS} from runs_runs where account_id = $1 and claimed_by = $2 and state = 'queued' and id = any($3)
           and (held_since is null or (held_since <= $4 and queued_cause is distinct from 'still_held')) for update skip locked`,
        [poll.accountId, poll.machineId, poll.running, new Date(now.getTime() - HELD_AFTER_MS)],
      )
      for (const row of held.rows) {
        if (!row.held_since) {
          row.held_since = now
          await save(tx, row)
          continue
        }
        const name = await computerName(tx, row)
        Object.assign(row, { queued_cause: 'still_held', queued_reason: `${name ? `“${name}”` : 'A computer'} took this work but hasn’t reported back. Stop it, then send it again.` })
        await show(tx, row, false)
        logFor(row).warn('runs.still_held', {})
      }
      if (mayClaim) {
        const { rows: queuedHere, known, looks, refused, others, closed, placed } = early && !unsent.rows.length && !held.rows.length ? early : await takeable(early?.known)
        for (const row of queuedHere) {
          if (!awaitsCode(row) || row.machine_id !== poll.machineId || others.has(row.id)) continue
          if (!await waitHere(tx, row.id, poll.version, now)) lookAgain = true
        }
        const askedOf = (row: Pick<RunRow, 'bound' | 'picked_account'>) => JSON.stringify([row.bound, row.picked_account])
        const looked = new Map(queuedHere.map(row => [row.id, { agent: row.agent, asked: askedOf(row) }]))
        const asLooked = (row: RunRow) => {
          const before = looked.get(row.id)
          return before && (!row.turn || row.agent === before.agent) && askedOf(row) === before.asked
        }
        const endings = await tx.query<RunRow>(`select ${COLUMNS} from runs_runs where id = any($1) and state = 'queued' order by n for update skip locked`, [refused.map(row => row.id)])
        for (const row of endings.rows) if (asLooked(row)) await endWithoutRunner(tx, row, hubRefusal(row.bound?.source) ?? (row.work ? removed : { reason: 'not_your_source', error: NOT_YOUR_SOURCE }))
        const limited = platform.config.router && placed.length > 0 ? known : null
        const free = limited ? placed.filter(row => [poll.machineId, homeOf(row.work, limited)].every(place => place === null || places.has(place))) : placed
        lookAgain ||= free.length < placed.length
        const stillHere = await tx.query<{ id: string }>(`select session_id as id from runs_runs where account_id = $1 and claimed_by = $2 and id = any($3) and state = 'lost' and ${LATE_OPEN} and not late ? 'end'`, [poll.accountId, poll.machineId, poll.running])
        const busyHere = new Set(stillHere.rows.map(({ id }) => id))
        const paused = (id: RunId) => {
          const pending = preparations.get(id)
          return pending?.paused && pending.retryAt > now.getTime() ? pending.retryAt : null
        }
        const line = limited && await wholeLine(tx, poll.accountId, limited, unreadSince, { isHeld: row => isHeldBy(holds, row) || paused(row.id) !== null || hubAgainAt(row) !== null || closed.has(row.id), listed: poll.running, waitedFor: busyHere, asking: { machine: poll.machineId, now } })
        const goesHere = ({ id, created_at }: { id: RunId; created_at: Date }) => {
          const look = looks.get(id)
          if (!look?.anyOf || (line ? line.goes.get(id) : look.machine) === poll.machineId) return true
          const until = created_at.getTime() + UNTAKEN_MS
          if (until > now.getTime()) left.retryAt = Math.min(left.retryAt, until)
          return false
        }
        const here = free.filter(row => {
          const retryAt = paused(row.id) ?? hubAgainAt(row)
          if (retryAt !== null) left.retryAt = Math.min(left.retryAt, retryAt)
          return retryAt === null && !line?.waits.has(row.id) && goesHere(row) && !busyHere.has(row.session_id)
        }).slice(0, CLAIM_BATCH)
        const queued = await tx.query<WaitingRow>(`select ${COLUMNS}, given, kinds, quote from runs_runs where id = any($1) and state = 'queued' order by turn is null, ${CLAIM_ORDER} for update skip locked`, [here.map(row => row.id)])
        lookAgain ||= queued.rows.length < here.length
        for (const row of queued.rows) {
          if (githubRead(row.work) && row.created_at.getTime() + READ_WAIT_MS <= now.getTime()) {
            await expireRead(tx, row)
            continue
          }
          row.started_by = legacy.get(row.id) ?? row.started_by
          if (readsForAnother(row, owner)) {
            await endWithoutRunner(tx, row, { reason: 'machine_revoked', error: 'Only the computer’s owner can read GitHub from it. Choose your own computer.' })
            continue
          }
          if ((await stoppedBySwitch(tx, row)) || (await checkAtTake(tx, row, poll.machineId, left)) || (await stoppedByAccess(tx, row)) || (await stoppedBeforeEarlierCode(tx, row))) continue
          if (await waitForShared(row)) continue
          const sharedCode = sharing && await sharedCodeBlock(tx, row, poll.machineId)
          if (sharedCode) {
            await endWithoutRunner(tx, row, sharedCode)
            continue
          }
          if (checksFactoryAccess(row) && !isAtLeast(poll.version, FACTORY_ACCESS_FROM)) {
            const text = 'Legan on this computer needs to update before this work can start.'
            if (row.queued_reason !== text) await show(tx, Object.assign(row, { queued_reason: text, queued_cause: 'chosen_not_ready' }), true)
            continue
          }
          if (!asLooked(row) || (chosenByHand(row) && row.machine_id !== poll.machineId)) continue
          const cannot = cannotConverse(row)
          if (cannot) {
            await endWithoutRunner(tx, row, cannot)
            continue
          }
          if (row.turn && !row.ask && !row.claimed_at) {
            const current = await turnChoice(row.account_id, tx)
            if ('refused' in current || row.agent !== current.agent) continue
          }
          if (!mayTake(row, caller, triesWindows(poll.accountId), holdsIn(poll.accountId))) continue
          if (row.factory && !poll.closes) continue
          const look = looks.get(row.id)
          const place = look || row.work || signedIn.includes(row.agent) ? null : through(row)
          if (look && !row.work) Object.assign(row, { source: look.source, source_label: look.label, computer_reason: row.read && row.computer_reason === 'has_repository' && look.machine === row.bound?.prefer ? row.computer_reason : look.because, ...(look.model !== undefined && { model: look.model, bound: look.bound }), picked_account: look.picked, ...look.ended, ...(look.ended && { machine_id: null }), ...((look.ended || look.hubBecause) && { bound: { ...look.bound, source: look.source, ...(look.hubBecause && { hubBecause: look.hubBecause }) } }) })
          if (row.bound?.spread) settleAt(row, poll.machineId, look?.machine ?? null)
          if (place) Object.assign(row, { source: place.source, source_label: place.label, bound: { agent: row.agent, source: place.source, only: row.machine_id, prefer: poll.machineId, repository: null, lent: false, hubBecause: hubBecause(row.machine_id) } satisfies Bound })
          if (!mayTakeSignIn(row)) {
            if (row.queued_reason !== computerCredential.PERSONAL_PLAN.error) await show(tx, Object.assign(row, { queued_cause: 'sign_in', queued_reason: computerCredential.PERSONAL_PLAN.error }), true)
            continue
          }
          if (!await mayBeginNow(row, known)) {
            lookAgain = true
            continue
          }
          const hub = hubFor(row)
          if (isHubKey(row.source) && !hub) continue
          if (goesOnFromOwn(row.work)) {
            if (!takesUnfinished(poll.version)) await takeUp(tx, row, 'runner_outdated')
            else if (!await keptStill(tx, row, now)) await takeUp(tx, row, null)
          }
          row.code_start = startAtClaim(row.work, poll.version)
          if (lacksUnfinished(row)) {
            await endWithoutRunner(tx, row, NOT_HERE)
            continue
          }
          const grant = await grantFor(tx, row, poll.machineId)
          if (grant && 'reason' in grant) {
            await endWithoutRunner(tx, row, grant)
            continue
          }
          const own = await ownSourceFor(tx, row, poll, asking)
          if (own === undefined) {
            if (row.work) await endWithoutRunner(tx, row, sourceGone(row))
            continue
          }
          if (row.turn && !(await beginTurn(tx, row, row.turn))) continue
          const failedBefore = unreadSince.has(row.id)
          const material = await materialFor(tx, row, poll.machineId, left)
          if (!material) {
            lookAgain ||= !failedBefore
            continue
          }
          if (row.factory && row.project_id) {
            const repository = repositoryOf((await records.get(row.account_id, 'projects', row.project_id, { tx }))?.data)
            row.read = repository ? readHere(repository, poll.version, builder?.data ?? null, known, row.started_by, row.agent) : null
          }
          const taking = await takes(tx, row, poll)
          if (taking.takes_messages && await hasOldReasons(tx, row.account_id, row.session_id)) {
            await holdWorkspace(tx, row)
            if (await forgetReasons(tx, row.account_id, row.session_id)) await showLine(tx, row)
          }
          if (await changedAtStart(tx, row, left)) {
            lookAgain = true
            continue
          }
          await sendable(tx, row, poll, builder?.data?.os ?? null, !!grant?.proxy.address)
          const next = lease()
          const signIn = signInUsed(row, signInOf(row))
          const onPlan = own ? false : signIn && (await machines.account(tx, row.account_id, signIn))?.plan
          Object.assign(row, { state: 'running', sign_in: own?.used ?? signIn, on_plan: onPlan ?? null, claimed_by: poll.machineId, claimed_at: now, offered_at: at, given_again: row.given_again || row.claimed_at !== null, confirmed_at: null, agent_model: droppedModel(row, poll.agents), ...taking, held_since: null, lease_hash: next.hash, lease_expires_at: next.expires, queued_reason: null, queued_cause: null, shared_computer: sharing })
          if (row.turn) await tx.query(`update runs_runs set state = 'running', prompt = $2 where id = $1`, [row.id, row.prompt])
          await chooseSession(tx, row, poll.machineId)
          await show(tx, row, true)
          await notice(tx, row, `inbox-claim-${row.rev}`)
          await tellGiven(tx, row, now)
          const later = await laterOf(tx, row)
          commands.push({ type: 'run', run: spec(row, next.token, await handOver(tx, row, material.decides), poll.agents, poll.version, { tools: await toolsFor(tx, row, poll, builder?.data ?? null, later), later, checkFactoryAccess: checksFactoryAccess(row), proxy: grant?.proxy ?? null, signIn: expects(row), hub, own: own?.local ?? null, material: material.text, shared: await sharedFor(row) }) })
          if (row.code_start) logFor(row).info('runs.code_started', countedCode(row.code_start))
          logFor(row).info('runs.claimed', { agent: row.agent, resuming: row.resume_session_id !== null })
        }
      }
      const said = await sayTo(tx, platform, platform.config.messagesNow, poll.accountId, poll.machineId, poll.running, giving(poll.accountId))
      commands.push(...said.commands)
      left.retryAt = Math.min(left.retryAt, now.getTime() + said.againMs)
      if (commands.length) await wake.notify(tx, poll.accountId)
      return { commands, lookAgain, left }
    })
  }

  async function workOnce(poll: PollRequest, at: Date): Promise<{ commands: RunnerCommand[]; retryAt?: number }> {
    const sessions = new Set<string>()
    const commands: RunnerCommand[] = []
    const holds = await buildHolds.ask(poll.accountId)
    for (;;) {
      const found = await work(poll, at, { sessions, given: commands, holds }).catch(error => {
        if (!commands.length) throw error
        platform.log.warn('runs.not_looked_again', { accountId: poll.accountId, error })
        return null
      })
      if (!found) return { commands }
      commands.push(...found.commands)
      for (const row of found.left.unsure) await askWhat(row)
      if (found.left.rewrites.length || found.left.paused) {
        let prepared = false
        for (const change of found.left.rewrites) if (await rewriteWaiting(change)) prepared = true
        if (prepared || commands.length || poll.signal.aborted) return { commands }
        continue
      }
      const more = found.left.sessions.filter(id => !sessions.has(id))
      if (!more.length) return { commands, retryAt: Math.min(found.left.retryAt, found.lookAgain ? clock.now().getTime() + CONFIRM_MS : Infinity) }
      for (const id of more) sessions.add(id)
    }
  }

  async function onPoll(poll: PollRequest): Promise<RunnerCommand[]> {
    await wake.ready().catch(() => {})
    const at = clock.now()
    for (;;) {
      const waiter = wake.wait(poll.accountId, poll.signal)
      let commands: RunnerCommand[]
      let timer: NodeJS.Timeout | undefined
      try {
        const found = await workOnce(poll, at)
        commands = found.commands
        if (found.retryAt === undefined || commands.length || poll.signal.aborted) {
          waiter.cancel()
          return commands
        }
        if (Number.isFinite(found.retryAt)) timer = setTimeout(waiter.cancel, Math.max(0, found.retryAt - clock.now().getTime()))
      } catch (error) {
        waiter.cancel()
        throw error
      }
      await waiter.promise
      clearTimeout(timer)
      if (poll.signal.aborted) return []
    }
  }

  async function openLate(tx: Tx, row: RunRow, leaseToken: string): Promise<Late | null> {
    const { late, account_id: accountId } = row
    if (!late || !sameHash(late.lease, leaseToken) || !isOpen(late, clock.now()) || row.state !== 'lost' || row.stop_requested_at) return null
    if (await factoryRunClosed(tx, row) || (row.factory && await machines.switchedOff(tx, accountId))) return null
    if (!(await records.get(accountId, SESSIONS_COLLECTION, row.session_id, { tx }))) return null
    if (row.issue_id && !(await records.get(accountId, 'issues', row.issue_id, { tx }))) return null
    return (await closedInSession(tx, row)).some(ref => ref.gone) || (await sourceClosed(tx, row)) ? null : late
  }

  async function takeLate(tx: Tx, row: RunRow, late: Late, events: IncomingEvent[]): Promise<{ stop?: true }> {
    const now = clock.now()
    const heard = events.filter(e => e.seq > late.seq)
    if (heard.length && heard[0]?.seq !== late.seq + 1) throw new HttpError(422, 'events_gap', `The next event must have seq ${late.seq + 1}.`)
    if (late.end) {
      if (heard.length) throw leaseLost()
      return {}
    }
    const next: Late = { ...late, seq: heard.at(-1)?.seq ?? late.seq, heard: late.heard ?? now.toISOString(), ...(hasCaughtUp(events.length) && { caught: true }) }
    const started = heard.find(e => e.type === 'started')
    const session = str(started?.['sessionId'], 64)
    if (session && AGENT_SESSION.test(session)) next.session = session
    else if (started) next.began = true
    const read = heardRead(row.read, started?.['read'])
    if (read) next.read = read
    row.late = next
    const last = heard.findIndex(e => ENDS.has(e.type))
    const end = heard[last]
    if (end || heard.some(event => event.type === 'message')) await records.mutate(row.account_id, ORIGIN, [], { tx })
    if (!end) {
      if (await heardMessages(tx, platform, row.id, heard)) {
        await showLine(tx, row)
        await show(tx, row, false)
        await search.put(tx, row)
      } else await save(tx, row)
      return worksInVain(late, heard.length, await newerThan(tx, row), now) ? { stop: true } : {}
    }
    if (last !== heard.length - 1) throw new HttpError(422, 'events_after_end', 'A batch may not carry events after the run ended.')
    next.end = { type: end.type as 'done', at: now.toISOString() }
    if (end.type === 'question') next.end.text = str(readable(row, end, new Map(), now)['text'], 10_000) ?? ''
    if (end.type === 'done') {
      const files = await artifactsOf(tx, row)
      const aside = await asideFor(tx, row, rules.toolFile, files)
      const ids = [...new Set(Array.isArray(end['files']) ? end['files'] : [])]
      const listed = ids.flatMap(id => files.get(String(id)) ?? [])
      next.end.text = str(readable(row, end, files, now)['text'], 200_000) ?? ''
      next.end.files = shownFiles({ ...row, result_files: listed.filter(file => file.path !== DECK_CHECK_NOTE && file.path !== aside) })
      if (listed.length < ids.length) next.end.missing = true
    }
    const spent = { ...row, agent_session_id: next.session ?? row.agent_session_id, cost_usd: num(end['costUsd']) }
    await takeSpent(tx, spent, end['tokens'])
    Object.assign(row, { cost_usd: spent.cost_usd, tokens: spent.tokens, ended_at: now })
    if (!row.used_web) row.used_web = usedWebIn(row, end)
    const isBack = await heardMessages(tx, platform, row.id, heard, true)
    if (isBack) await showLine(tx, row)
    await noList(tx, platform, [row.id])
    await show(tx, row, false)
    if (isBack && await kinOf(tx, row) === 'subagent') await addLook(tx, row)
    await search.put(tx, row)
    await wake.notify(tx, row.account_id)
    logFor(row).info('runs.late_taken', { type: end.type, files: next.end.files?.length ?? 0 })
    return {}
  }

  type ReportingComputer = Awaited<ReturnType<MachinesHandle['mayClaim']>>
  async function withReportingRun<T>(machine: Machine, runId: RunId, handleReport: (tx: Tx, row: RunRow, computer: ReportingComputer) => Promise<T>): Promise<T> {
    const lockFirst = Symbol()
    let hold = machine.shared === true
    for (;;) {
      const result = await db.tx(async tx => {
        const computer = hold ? await machines.mayClaim(tx, machine.machineId) : null
        const row = await one(tx, `select ${COLUMNS} from runs_runs where id = $1 and account_id = $2 and claimed_by = $3 for update`, [runId, machine.accountId, machine.machineId])
        if (!row) throw notFound()
        if (row.shared_computer && !hold) return lockFirst
        return handleReport(tx, row, computer)
      })
      if (result !== lockFirst) return result
      hold = true
    }
  }

  async function report(machine: Machine, runId: RunId, leaseToken: string, events: IncomingEvent[]): Promise<{ stop?: true }> {
    for (let i = 1; i < events.length; i++) {
      if (events[i]?.seq !== (events[0]?.seq ?? 0) + i) throw new HttpError(422, 'events_out_of_order', 'Send the events of a batch in order, with no seq missing.')
    }
    return withReportingRun<{ stop?: true }>(machine, runId, async (tx, row, computer) => {
      const log = logFor(row)
      if (row.state === 'stopped' && (row.reason === SOURCE_CLOSED.reason || row.reason === FACTORY_ACCESS_LOST.reason || row.reason === COMPUTER_ACCESS_LOST.reason || row.reason === COMPUTER_BECAME_SHARED.reason)) return { stop: true }
      if (!sameHash(row.lease_hash, leaseToken)) {
        const late = await openLate(tx, row, leaseToken)
        if (late) return takeLate(tx, row, late, events)
        log.info('runs.report_refused', { state: row.state })
        throw leaseLost()
      }
      if (!FINAL.has(row.state) || row.state === 'waiting_input') {
        if (await stoppedByComputer(tx, row, computer) || await stoppedByAccess(tx, row, machine.machineId)) return { stop: true }
      }
      const now = clock.now()
      const confirms = unconfirmed(row)
      row.confirmed_at ??= now
      const named = events.some(e => e.type === 'failed') ? await computerName(tx, row) : null
      const heard = events.filter(e => e.seq > row.last_seq).map(e => inLeganWords(forReplay(e), named))
      if (heard.length && heard[0]?.seq !== row.last_seq + 1) throw new HttpError(422, 'events_gap', `The next event must have seq ${row.last_seq + 1}.`)
      if (FINAL.has(row.state)) {
        if (row.state === 'stopped' && row.last_seq === 0) return { stop: true }
        if (heard.length) throw leaseLost()
        return {}
      }
      const started = heard.find(e => e.type === 'started')
      const ends = heard.some(e => ENDS.has(e.type))
      const tookMessages = !!row.takes_messages
      const opening = heard.filter(event => !isUnreadMessage(event))
      if (!row.ask && conversationGone(row, opening) && await heardOnlyUnread(tx, row)) {
        await forgetConversation(tx, records, row)
        if (!row.stop_requested_at && (await takeFreshPrompt(tx, row))) {
          Object.assign(row, { continued: true, lease_hash: null, lost_while: null, confirmed_at: null })
          log.info('runs.conversation_gone', {})
          await beginAgain(tx, row)
          return {}
        }
      }
      const isClosed = tookMessages && !!started && started['opens'] !== true
      const isHeld = tookMessages && (isClosed || ends || heard.some(e => e.type === 'message'))
      if (isHeld) await holdWorkspace(tx, row)
      const isChanged = !row.work && !row.turn && await heardMessages(tx, platform, row.id, heard)
      if (isClosed) Object.assign(row, { takes_messages: false, messages_stay: null })
      if ((isClosed && await backInLine(tx, platform, row.id)) || isChanged) await showLine(tx, row)
      if (isChanged) await search.put(tx, row)
      if (hubTooOld(row, opening) && await heardOnlyUnread(tx, row)) {
        const text = str(opening[0]?.['error'], 1000) ?? ''
        Object.assign(row, { lease_hash: null, lost_while: null, confirmed_at: null, queued_cause: 'chosen_not_ready', queued_reason: `${text} Then the work begins.` })
        oldHubs.set(row.id, { source: row.source, retryAt: now.getTime() + HUB_AGAIN_MS })
        log.info('runs.hub_outdated', {})
        await beginAgain(tx, row)
        return {}
      }
      if (opening.length && (row.last_seq === 0 || (tookMessages && (started || ends)))) await dropFreshPrompt(tx, row)
      const before = row.state
      if (row.state === 'lost') {
        Object.assign(row, { state: row.lost_while ?? 'running', lost_while: null, unchecked: false })
        log.info('runs.back', { state: row.state })
      } else if (row.state === 'queued') {
        Object.assign(row, { state: 'running', queued_reason: null, queued_cause: null, held_since: null })
        log.info('runs.back', { state: row.state, queued: true })
      }
      const files = heard.some(e => e.type === 'done' || e.type === 'testResult') ? await artifactsOf(tx, row) : new Map<string, RunFile>()
      const aside = await asideFor(tx, row, rules.toolFile, files)
      const fresh: IncomingEvent[] = []
      let ended = false
      let closed = false
      let significant = before !== row.state || isChanged
      for (const given of heard) {
        if (closed) break
        if (ended) throw new HttpError(422, 'events_after_end', 'A batch may not carry events after the run ended.')
        if (given.type === 'code') row.code_start = startedFrom(row.work, given) ?? row.code_start
        const { usedWeb: _usedWeb, ...event } = readable(row, given, files, now)
        const outcome = apply(row, event, files, now, aside)
        const { feedback: _feedback, issueRead: _issueRead, ...publicEvent } = event
        fresh.push(publicEvent)
        if (given.type === 'code' && row.code_start) log.info('runs.code_started', countedCode(row.code_start))
        ended = outcome.ended
        closed = ended && !ENDS.has(given.type)
        significant ||= outcome.significant
        if (event.type === 'failed' && row.reason === 'source_refused' && row.claimed_by && usesOwn(row)) await machines.addresses.keyRefused(tx, row.claimed_by, row.sign_in)
      }
      if (fresh.length) {
        await tx.query(
          `with added as (insert into runs_events (run_id, seq, type, data, created_at)
           select $1, e.seq, e.type, e.data, $5 from unnest($2::int[], $3::text[], $4::jsonb[]) as e(seq, type, data) on conflict do nothing)
           select pg_notify($6, $1)`,
          [row.id, fresh.map(e => e.seq), fresh.map(e => e.type), fresh.map(({ seq: _seq, type: _type, at: _at, tokens: _tokens, ...data }) => JSON.stringify(data)), now, EVENTS_CHANNEL],
        )
        row.last_seq = (closed ? heard : fresh).at(-1)?.seq ?? row.last_seq
        row.streamed ||= fresh.some(e => DELTAS.has(e.type))
        const at = now.toISOString()
        if (!row.turn) tx.afterCommit(() => followFold(row.id, fresh.map(({ seq, type, at: _at, ...data }) => ({ seq, type, at, data }))))
      }
      if (!ended) row.lease_expires_at = new Date(now.getTime() + LEASE_MS)
      if (row.state === 'stopping' && isMoving(row)) row.stop_sent_at ??= now
      if (!ended && hearsStop(row)) significant = true
      if (ended) await takeSpent(tx, row, heard.at(-1)?.['tokens'])
      if (ended && !row.used_web) row.used_web = usedWebIn(row, heard.at(-1))
      if (ended && row.state === 'done' && rules.hasMoreResults && !row.work && !row.turn && (row.result_files.length || (await rules.hasMoreResults(tx, row.account_id, row.id)))) row.saving_since = now
      const looked = ended && (row.state === 'done' || row.state === 'waiting_input') && rules.namedFiles && heardFiles(row.read, heard.at(-1)?.['read'])
      if (looked) await platform.outbox.add(tx, FILES_LOOKED_TOPIC, row.id, { order: 'none', account: row.account_id, run: row.id } satisfies FilesLooked)
      if (ended && startsAgain(row)) {
        await settle(tx, row, false, isHeld)
        await platform.outbox.add(tx, ANSWER_AGAIN_TOPIC, row.id, { accountId: row.account_id, runId: row.id } satisfies AnswerAgain)
      } else if (ended) await settle(tx, row, true, isHeld)
      else if (before === 'lost' || before === 'queued') {
        await show(tx, row, true)
        await notice(tx, row, `inbox-back-${row.rev}`)
      } else if (significant) await show(tx, row, true)
      else if (confirms) await show(tx, row, false)
      else if (row.last_seq > row.shown_seq && (!row.shown_at || now.getTime() - row.shown_at.getTime() >= SHOW_EVERY_MS)) await show(tx, row, false)
      else await save(tx, row)
      return row.state === 'stopping' || closed ? { stop: true as const } : {}
    })
  }

  async function claimedRun(machine: { machineId: MachineId; accountId: AccountId }, runId: RunId) {
    return db.tx(async tx => {
      const row = await one(tx, `select ${COLUMNS} from runs_runs where id = $1 and account_id = $2 and claimed_by = $3`, [runId, machine.accountId, machine.machineId])
      return row && !await factoryRunClosed(tx, row) && !await sourceClosed(tx, row) ? row : null
    })
  }

  async function inputFile(machine: { machineId: MachineId; accountId: AccountId }, runId: RunId, fileId: FileId) {
    const row = await claimedRun(machine, runId)
    if (!row || FINAL.has(row.state)) throw notFound()
    const [input] = row.inputs.filter(file => file.fileId === fileId)
    if (input?.broughtBy && (await closedRuns(row.account_id, [input.broughtBy], { asked: row.document_id })).size) throw notFound()
    if (!input && !(await db.tx(tx => movedFiles(tx, row))).files.some(i => i.fileId === fileId)) throw notFound()
    const opened = await stored.open(row.account_id, fileId)
    if (!opened) throw notFound()
    logFor(row).info('runs.input_sent', { fileId, size: opened.meta.size })
    return opened
  }

  async function namesFor(machine: { machineId: MachineId; accountId: AccountId }, runId: RunId, leaseToken: string) {
    const row = await claimedRun(machine, runId)
    if (!row) throw notFound()
    if (!sameHash(row.lease_hash, leaseToken) || FINAL.has(row.state)) throw leaseLost()
    return row.read?.commit && rules.namedFiles ? rules.namedFiles.ask(row.account_id, runId) : []
  }

  async function checkFactoryAccess(machine: Machine, runId: RunId, leaseToken: string): Promise<{ allowed: true }> {
    const refused = await withReportingRun<ComputerEnding | null>(machine, runId, async (tx, row, computer) => {
      if (!row.work) throw notFound()
      if (row.reason === FACTORY_ACCESS_LOST.reason) return FACTORY_ACCESS_LOST
      if (row.reason === COMPUTER_ACCESS_LOST.reason) return COMPUTER_ACCESS_LOST
      if (!sameHash(row.lease_hash, leaseToken) || row.state !== 'running') throw leaseLost()
      const ended = await stoppedByComputer(tx, row, computer)
      if (ended) return ended
      if (await stoppedByAccess(tx, row, machine.machineId)) return FACTORY_ACCESS_LOST
      if (row.shared_computer) {
        if (!computer || !sharedRuns.sharedComputer(computer) || !await factoryRunOpen(tx, { workspace: row.account_id, person: row.started_by }, row, true)) return FACTORY_ACCESS_LOST
        const problem = await sharedAt(tx, row, machine.machineId, computer)
        if (problem) return { reason: problem.reason, error: problem.text }
        return await sharedCodeBlock(tx, row, machine.machineId)
      }
      return null
    })
    if (refused) throw new HttpError(403, refused.reason, refused.error)
    return { allowed: true }
  }

  async function codeFor(machine: Machine, runId: RunId, leaseToken: string): Promise<{ grant: string }> {
    const answer = await db.tx(async tx => {
      const row = await one(tx, `select ${COLUMNS} from runs_runs where id = $1 and account_id = $2 and claimed_by = $3 for update`, [runId, machine.accountId, machine.machineId])
      if (!row) throw notFound()
      if (!sameHash(row.lease_hash, leaseToken) || FINAL.has(row.state)) throw leaseLost()
      if (await factoryRunClosed(tx, row, true)) return FACTORY_ACCESS_LOST
      return permitCode(tx, row, machine.machineId, { grants: rules.grants, followed: named => machines.followed(tx, row.account_id, row.started_by, named), isClosed: () => earlierClosed(tx, row) })
    })
    if ('reason' in answer) throw new HttpError(403, answer.reason, answer.error)
    return answer
  }

  async function keepsCode(machine: Machine, runId: RunId, leaseToken: string, told: Told): Promise<{ keep: true }> {
    return db.tx(async tx => {
      const row = await one(tx, `select ${COLUMNS} from runs_runs where id = $1 and account_id = $2 and claimed_by = $3 for update`, [runId, machine.accountId, machine.machineId])
      if (!row) throw notFound()
      if (!sameHash(row.build_lease, leaseToken)) throw leaseLost()
      const found = keptCodeOf(row, told, clock.now())
      const answer = found && !row.unfinished && row.state === 'waiting_input' ? await heldAnswer(tx, row) : null
      if (await factoryRunClosed(tx, row, true)) throw new HttpError(403, FACTORY_ACCESS_LOST.reason, FACTORY_ACCESS_LOST.error)
      const closed = await rules.grants?.keeps?.(tx, { owner: row.account_id, person: row.started_by, machine: machine.machineId })
      if (closed) throw new HttpError(403, closed.reason, closed.error)
      const order = row.work?.action === 'build' ? await records.get(row.account_id, 'workOrders', row.work.order, { tx }) : null
      if (!order?.data || order.deleted || !await records.get(row.account_id, 'projects', order.data.project, { tx })) throw notFound()
      if (found && !row.unfinished) {
        row.unfinished = found
        await show(tx, row, true)
        if (isMoving(row)) await askBuildMove(tx, row, 'code')
        if (answer) await codeCame(tx, answer)
        logFor(row).info('runs.unfinished_code', 'commit' in found ? { kept: true, files: found.files ?? 0 } : { kept: false, reason: found.why })
      }
      return { keep: true }
    })
  }

  async function artifact(machine: { machineId: MachineId; accountId: AccountId }, runId: RunId, leaseToken: string, path: string, body: Readable, hint: string | null, draft: boolean): Promise<{ fileId: FileId; sha256: string }> {
    const row = await claimedRun(machine, runId)
    if (!row) throw notFound()
    const late = sameHash(row.lease_hash, leaseToken) ? null : await db.tx(tx => openLate(tx, row, leaseToken))
    if (late ? late.end : !sameHash(row.lease_hash, leaseToken) || FINAL.has(row.state)) throw leaseLost()
    if (row.turn) throw new HttpError(409, 'chat_makes_no_files', 'A chat turn makes no files.')
    if (isQuiet(row.work)) throw new HttpError(409, 'check_makes_no_files', 'This check makes no files.')
    if (late) {
      const open = await db.query(`update runs_runs set late = case when $4 then late else late || jsonb_build_object('uploading', $3::text) end where id = $1 and late->>'lease' = $2 and not late ? 'end'`, [runId, late.lease, clock.now().toISOString(), draft])
      if (!open.rowCount) throw leaseLost()
    }
    if (late && (await newerThan(db, row)).here) {
      body.resume()
      return { fileId: NOT_KEPT, sha256: '' }
    }
    const gotAt = `greatest($4::timestamptz, (select max(created_at) + interval '1 microsecond' from runs_artifacts where run_id = $1))`
    const saved = async (content: string) => (await db.query<{ file_id: FileId }>(`update runs_artifacts set created_at = ${gotAt} where run_id = $1 and path = $2 and sha256 = $3 returning file_id`, [runId, path, content, clock.now()])).rows[0]?.file_id
    const first = hint && SHA256.test(hint) ? await saved(hint) : undefined
    const remember = async (fileId: FileId) => {
      if (!draft || late) return
      const note = path === DECK_CHECK_NOTE
      if (note) await rules.slidesReady?.(row.account_id, runId)
      await db.query(`update runs_runs set draft = $2 where id = $1 and lease_hash = $3 and (not $4 or draft is null)`, [runId, JSON.stringify({ fileId, path }), row.lease_hash, note])
    }
    if (first && hint) {
      body.resume()
      await remember(first)
      return { fileId: first, sha256: hint }
    }
    const ref = await stored.put(row.account_id, { name: path.split('/').at(-1) ?? path, body, source: 'run', outside: row.mode !== 'work', idempotencyKey: content => `runs:artifact:${runId}:${sha256(path)}:${content}` })
    await db.query('insert into runs_artifacts (run_id, path, sha256, file_id, created_at) select id, $2, $3, $4, $5 from runs_runs where id = $1 for key share on conflict do nothing', [runId, path, ref.sha256, ref.id, clock.now()])
    const fileId = await saved(ref.sha256)
    if (!fileId) {
      await stored.remove(row.account_id, ref.id)
      throw notFound()
    }
    await remember(fileId)
    logFor(row).info('runs.artifact_saved', { fileId, size: ref.size, ...(fileId !== ref.id && { duplicate: ref.id }) })
    return { fileId, sha256: ref.sha256 }
  }

  const tails = new Map<string, Set<() => void>>()
  let tailing: Promise<boolean> | null = null

  function hearAll() {
    for (const set of tails.values()) for (const hear of set) hear()
  }

  function tailReady(): Promise<boolean> {
    tailing ??= db
      .listen(EVENTS_CHANNEL, payload => {
        if (payload === null) return hearAll()
        for (const hear of tails.get(payload) ?? []) hear()
      })
      .then(
        () => true,
        error => {
          tailing = null
          platform.log.warn('runs.events_listen_failed', { error })
          return false
        },
      )
    return tailing
  }

  function tail(runId: string): { heard: Promise<void>; off(): void } {
    const { promise: heard, resolve: hear } = Promise.withResolvers<void>()
    const set = tails.get(runId) ?? new Set()
    tails.set(runId, set.add(hear))
    return {
      heard,
      off() {
        set.delete(hear)
        if (!set.size && tails.get(runId) === set) tails.delete(runId)
      },
    }
  }

  async function eventPage(accountId: AccountId, runId: RunId, after: number, wait?: AbortSignal, reader?: Reader): Promise<EventPage | null> {
    const listener = wait ? tail(runId) : null
    const leaving = wait && reader && reader.person !== accountId ? tail(departureKey(accountId, reader.person)) : null
    try {
      const followed = async () => (await db.query<Pick<RunRow, 'state' | 'turn' | 'last_seq'>>(
        'select state, turn, last_seq from runs_runs where account_id = $1 and id = $2',
        [accountId, runId],
      )).rows[0]
      const heard = listener ? await tailReady() : false
      if (reader && wait && !await accessFor(reader, runId)) return null
      let row = await followed()
      if (!row) return null
      const since = async () => {
        const events = await readEvents(db, runId, after, EVENTS_PAGE + 1)
        return after === 0 && events.every(isUnreadMessage) ? [] : events
      }
      let list = await since()
      if (listener && wait && !list.length && !isOver(row) && !wait.aborted) {
        const changed = leaving ? Promise.race([listener.heard, leaving.heard]) : listener.heard
        await heardOrDone(changed, heard ? wait : AbortSignal.any([wait, AbortSignal.timeout(UNHEARD_WAIT_MS)]))
        row = await followed()
        if (!row) return null
        list = await since()
      }
      const read = list.slice(0, EVENTS_PAGE)
      const before = row.turn && after && rules.turns?.cleaner ? await turnTextBefore(db, runId, after) : []
      const clean = row.turn ? await rules.turns?.cleaner?.(accountId, row.turn, writtenIn(read, before)) : undefined
      if (clean === null) return { events: [], lastSeq: row.last_seq, more: false, live: row.state === 'queued' }
      const page = clean ? cleanPage(read, before, clean) : read
      return { events: page.map(e => ({ ...e.data, seq: e.seq, type: e.type, at: e.at })), lastSeq: row.last_seq, more: list.length > EVENTS_PAGE, live: !isOver(row) }
    } finally {
      leaving?.off()
      listener?.off()
    }
  }

  const askRuns = createAsks({
    platform, outsideNow, folderFor, givenTo, watchedIn, notClosed, tail, tailReady, heardOrDone,
    computers: accountId => machines.list(accountId),
    computer: (tx, accountId, machine) => machines.get(accountId, machine, tx),
    facts: async (accountId, computers) => chooserFacts(db, accountId, computers, await settingsOf(accountId)),
    holds: holdsIn,
    closedRuns, openRuns,
    lock: async (tx, accountId, session) => void await lockSession(tx, accountId, session),
    added: (tx, accountId) => wake.notify(tx, accountId),
    async stopRun(tx, accountId, id) {
      const row = await one(tx, `select ${COLUMNS} from runs_runs where account_id = $1 and id = $2 for update`, [accountId, id])
      if (row) await stopRow(tx, row)
    },
    locked: (tx, accountId, id) => one(tx, `select ${COLUMNS} from runs_runs where account_id = $1 and id = $2 for update`, [accountId, id]),
    endRun: (tx, row, ending) => endWithoutRunner(tx, row, ending),
  })

  async function sweepOne(sql: string, params: unknown[], act: (tx: Tx, row: RunRow) => Promise<void>): Promise<number> {
    let count = 0
    if (!(await one(db, sql, params))) return count
    for (let i = 0; i < 100; i++) {
      const done = await db.tx(async tx => {
        const row = await one(tx, sql, params)
        if (!row) return true
        await act(tx, row)
        return false
      })
      if (done) break
      count++
    }
    return count
  }

  async function sweepLeases(): Promise<number> {
    return sweepOne(
      `select ${COLUMNS} from runs_runs where state in ('running', 'stopping') and lease_expires_at <= $1 order by lease_expires_at limit 1 for update skip locked`,
      [clock.now()],
      async (tx, row) => {
        if (row.turn) return loseTurn(tx, row, row.turn)
        if (await stoppedByAccess(tx, row)) return
        if (isMoving(row)) {
          endMoved(row, clock.now())
          return settle(tx, row)
        }
        if (!row.confirmed_at && row.last_seq === 0 && !row.draft) return requeue(tx, row)
        Object.assign(row, { lost_while: row.state, state: 'lost', unchecked: row.draft !== null })
        await show(tx, row, true)
        if (row.draft) await platform.outbox.add(tx, SETTLED_TOPICS[0], `${row.id}:draft`, settledOf(row))
        await notice(tx, row, `inbox-lost-${row.rev}`)
        await tellSubagents(tx, row)
        logFor(row).warn('runs.lost', { while: row.lost_while, events: row.last_seq })
      },
    )
  }

  async function expireRead(tx: Tx, row: RunRow) {
    if (row.state === 'running' || (row.state === 'queued' && row.work?.action === 'issues')) return stopRow(tx, row)
    return endWithoutRunner(tx, row, readTimeout)
  }

  async function sweepGithubReads() {
    const now = clock.now()
    await db.query(`update runs_runs set feedback = null, issue_read = null, work = work - 'query'
      where (feedback is not null or (work->>'action' = 'issues' and (issue_read is not null or work ? 'query'))) and ended_at <= $1`, [githubCutoff(now)])
    await sweepOne(
      `select ${COLUMNS} from runs_runs where work->>'action' in ('issues', 'feedback') and ((state = 'queued' and created_at <= $1) or (state = 'running' and claimed_at <= $2) or state = 'lost') limit 1 for update skip locked`,
      [new Date(now.getTime() - READ_WAIT_MS), new Date(now.getTime() - READ_RUN_MS)],
      expireRead,
    )
  }

  async function removeOrderWork(tx: Tx, accountId: AccountId, orders: readonly string[], removed: 'project' | 'order' = 'order') {
    const ending = removed === 'project' ? { reason: 'project_removed', error: 'The project was deleted.' } : { reason: 'order_removed', error: 'The work order was deleted.' }
    const { rows } = await tx.query<RunRow>(
      `select ${COLUMNS} from runs_runs where account_id = $1 and work->>'action' in ('feedback','build') and work->>'order' = any($2)
       and (state in ('queued','running','stopping','lost','waiting_input') or (state = 'failed' and reason = $3) or ${isMovingIn('moving')}) order by n for update`,
      [accountId, orders, STARTS_AGAIN.reason],
    )
    for (const row of rows) {
      if (row.state === 'waiting_input' && !isMoving(row) && !await stillAsks(tx, row)) continue
      await endAccess(tx, row, ending)
    }
    await tx.query(`update runs_runs set prompt = '', other_prompt = null, fresh_prompt = null where account_id = $1 and work->>'order' = any($2) and work->>'action' = 'build' and (prompt like '%<github-evidence%' or prompt like '%<github-issue%')`, [accountId, orders])
    await tx.query(`update runs_runs set feedback = null where account_id = $1 and work->>'order' = any($2) and feedback is not null`, [accountId, orders])
  }

  async function sweepMoves(): Promise<number> {
    return sweepOne(
      `select ${COLUMNS} from runs_runs where ${LEFT_MOVING} order by id limit 1 for update skip locked`,
      [],
      async (tx, row) => {
        logFor(row).warn('runs.move_left', { state: row.state })
        if (await stoppedByAccess(tx, row)) return
        if (row.state === 'lost') endMoved(row, clock.now())
        if (row.reason === 'source_closed') stopsMove(row)
        else if (row.state === 'stopped' || row.state === 'failed') return settle(tx, row)
        else afterEnd(row, '')
        await show(tx, row, true)
      },
    )
  }

  async function beginAgain(tx: Tx, row: RunRow) {
    if (row.last_seq > 0) await tx.query('delete from runs_events where run_id = $1', [row.id])
    row.last_seq = 0
    await requeue(tx, row)
  }

  async function requeue(tx: Tx, row: RunRow) {
    if (row.state === 'stopping') {
      Object.assign(row, { state: 'stopped', ended_at: clock.now() })
      await dropFreshPrompt(tx, row)
      await settle(tx, row)
      return
    }
    if (row.turn) return loseTurn(tx, row, row.turn)
    if (row.work) await rules.grants?.end(tx, row.id)
    else {
      await holdWorkspace(tx, row)
      if (await backInLine(tx, platform, row.id)) await showLine(tx, row)
    }
    Object.assign(row, { state: 'queued', lease_expires_at: null, held_since: null })
    await show(tx, row, true)
    await notice(tx, row, `inbox-requeued-${row.rev}`)
    await wake.notify(tx, row.account_id)
    logFor(row).info('runs.requeued', {})
  }

  async function endWithoutRunner(tx: Tx, row: RunRow, ending: { reason: string; error: string } | { question: string }, announce = true) {
    const now = clock.now()
    if (row.stop_requested_at) {
      Object.assign(row, { state: 'stopped', lost_while: null, lease_hash: null, lease_expires_at: null, ended_at: now })
      await dropFreshPrompt(tx, row)
      return settle(tx, row, announce)
    }
    const seq = row.last_seq + 1
    const [type, data] = 'question' in ending ? ['question', { text: ending.question }] : ['failed', { error: ending.error, reason: ending.reason }]
    await tx.query(
      `with added as (insert into runs_events (run_id, seq, type, data, created_at) values ($1, $2, $3, $4, $5)) select pg_notify($6, $1)`,
      [row.id, seq, type, JSON.stringify(data), now, EVENTS_CHANNEL],
    )
    apply(row, { seq, type, ...data }, new Map(), now)
    Object.assign(row, { last_seq: seq, lease_hash: null, lost_while: null, queued_reason: null, queued_cause: null, held_since: null })
    await dropFreshPrompt(tx, row)
    await settle(tx, row, announce)
  }

  async function refusal(tx: Tx, accountId: AccountId, gated: boolean): Promise<{ reason: string; error: string } | null> {
    return (await machines.switchedOff(tx, accountId)) ?? (gated ? rules.buildGate(tx, accountId) : null)
  }

  async function sourceClosed(tx: Tx, row: FactoryStarter & Pick<RunRow, 'id' | 'document_id' | 'turn'>) {
    if (row.work || row.factory || row.turn || !(await accounts.isShared(tx, row.account_id))) return false
    const reader = { workspace: row.account_id, person: row.started_by }
    return !(await readableRuns(tx, reader, new Set([row.id]), [], row.document_id)).allowed.has(row.id)
  }

  const closedFor: ClosedFor = async ({ workspace, person }, ids, options = {}) => {
    if (!options.tx) return db.tx(tx => closedFor({ workspace, person }, ids, { tx }))
    const { tx } = options
    const closed = new Set<RunId>()
    if (!ids.length || !(await accounts.isShared(tx, workspace))) return closed
    const { rows } = await tx.query<{ id: RunId; document_id: string | null }>('select id, document_id from runs_runs where account_id = $1 and id = any($2) and turn is null and work is null and factory is null', [workspace, ids])
    for (const [documentId, asked] of Map.groupBy(rows, row => row.document_id)) {
      const { allowed } = await readableRuns(tx, { workspace, person }, new Set(asked.map(({ id }) => id)), [], documentId)
      for (const { id } of asked) if (!allowed.has(id)) closed.add(id)
    }
    return closed
  }

  const closedFactoryChats: Store['closedFactoryChats'] = async (tx, reader, sessions) => {
    const { rows } = await tx.query<FactoryRun & { session_id: string }>(
      `select session_id, project_id, factory, work from runs_runs
       where account_id = $1 and coalesce(started_by, account_id) = $2
         and (factory is not null or work is not null) and ($3::text[] is null or session_id = any($3))`,
      [reader.workspace, reader.person, sessions],
    )
    const closed = new Set<string>()
    const checked = new Map<string, boolean>()
    for (const row of rows) {
      const key = factoryPlaceKey(row)
      if (!checked.has(key)) checked.set(key, await factoryRunOpen(tx, reader, row))
      if (!checked.get(key)) closed.add(row.session_id)
    }
    return closed
  }

  const openChats: OpenChats = async ({ workspace, person }, sessions, options = {}) => {
    if (!options.tx) return db.tx(tx => openChats({ workspace, person }, sessions, { tx }))
    const { tx } = options
    const reader = { workspace, person }
    const member = await accounts.membershipIn(tx, reader)
    if (!member || member.role === 'Guest') return new Set()
    const own = [...(await chatStore.newest(tx, workspace, sessions)).values()].filter(newest => newest.person === person)
    const closed = await closedFor(reader, own.map(({ runId }) => runId), { tx })
    const factoryClosed = await closedFactoryChats(tx, reader, own.map(({ sessionId }) => sessionId))
    return new Set(own.flatMap(({ sessionId, runId }) => (closed.has(runId) || factoryClosed.has(sessionId) ? [] : [sessionId])))
  }

  async function broughtClosed(tx: Tx, row: WaitingRow): Promise<string[]> {
    if (!row.given || !rules.brings || !(await accounts.isShared(tx, row.account_id))) return []
    const carried = await rules.brings.broughtTo(tx, row.account_id, row.session_id, row.id)
    const closed = await closedFor({ workspace: row.account_id, person: row.started_by }, carried, { tx })
    if (!closed.size) return []
    const quote = row.quote ?? []
    const open = [...carried, ...quote.flatMap(place => (place.run ? [place.run as RunId] : []))].filter(run => !closed.has(run))
    const own = [row.issue_id, row.document_id, ...row.sources, ...row.inputs.map(file => file.document), ...quote.map(place => place.document)].filter(id => typeof id === 'string')
    const needed = new Set([...await records.withOrigins(row.account_id, own, { tx }), ...await givenTo(row.account_id, open, { tx })])
    return (await givenTo(row.account_id, [...closed], { tx })).filter(id => row.given!.includes(id) && !needed.has(id))
  }

  const earlierClosed = async (tx: Tx, row: FactoryStarter) => usesEarlier(row.work) && !await factoryRunOpen(tx, { workspace: row.account_id, person: row.started_by }, row)

  async function endAccess(tx: Tx, row: RunRow, ended: { reason: string; error: string }) {
    if (row.state === 'done' || (row.state === 'failed' && !startsAgain(row)) || row.state === 'stopped') {
      if (isMoving(row)) {
        if (row.moving) row.moving = closeMove(row.moving, 'refused', { text: ended.error })
        row.build_lease = null
        if (row.state === 'stopped') Object.assign(row, ended)
        await show(tx, row, true)
      }
      return
    }
    if (row.draft) await tx.query('update runs_runs set draft = null where id = $1', [row.id])
    const now = clock.now()
    if (isMoving(row) && row.moving && ended.reason !== SOURCE_CLOSED.reason) row.moving = closeMove(row.moving, 'refused', { text: ended.error })
    Object.assign(row, {
      state: 'stopped', ...ended, ended_at: now,
      stop_requested_at: now, queued_reason: null, queued_cause: null, held_since: null, lost_while: null,
      lease_hash: null, build_lease: null, lease_expires_at: null, late: null, draft: null, unchecked: false,
    })
    await dropFreshPrompt(tx, row)
    await settle(tx, row, false)
  }

  async function stoppedByAccess(tx: Tx, row: RunRow, machine?: MachineId) {
    if (machine && githubRead(row.work)) {
      const computer = await machines.get(row.account_id, machine, tx)
      if (readsForAnother(row, computer?.owner)) {
        await endAccess(tx, row, FACTORY_ACCESS_LOST)
        return true
      }
      if (computer && sharedRuns.sharedComputer(computer)) {
        const problem = endsOnComputer(row, computer, true)
        if (problem) {
          await endAccess(tx, row, problem)
          return true
        }
      }
    }
    const factory = !!(row.work || row.factory)
    if (!(factory ? await factoryRunClosed(tx, row, true) : await sourceClosed(tx, row))) return false
    await endAccess(tx, row, factory ? FACTORY_ACCESS_LOST : SOURCE_CLOSED)
    return true
  }

  async function stoppedByComputer(tx: Tx, row: RunRow, computer: ReportingComputer) {
    const problem = computer ? endsOnComputer(row, computer, true) : row.shared_computer ? COMPUTER_ACCESS_LOST : null
    if (problem) await endAccess(tx, row, problem)
    return problem
  }

  async function stoppedBeforeEarlierCode(tx: Tx, row: RunRow) {
    if (!await earlierClosed(tx, row)) return false
    await endAccess(tx, row, SOURCE_CLOSED)
    return true
  }

  async function stoppedBySwitch(tx: Tx, row: RunRow): Promise<boolean> {
    const off = row.work ? await refusal(tx, row.account_id, isGated(row.work)) : row.factory && (await machines.switchedOff(tx, row.account_id))
    if (!off) return false
    if (!row.work) {
      await endWithoutRunner(tx, row, off)
      return true
    }
    Object.assign(row, { state: 'stopped', ended_at: clock.now(), reason: off.reason, error: off.error, lease_hash: null, lease_expires_at: null, held_since: null, queued_reason: null, queued_cause: null })
    await dropFreshPrompt(tx, row)
    await settle(tx, row)
    return true
  }

  async function closedInSession(tx: Tx, row: RunRow) {
    const { rows } = await tx.query<{ id: string; at: Date }>('select issue_id as id, min(created_at) as at from runs_runs where account_id = $1 and session_id = $2 and issue_id is not null group by issue_id', [row.account_id, row.session_id])
    return records.closedRefs(row.account_id, rows, { tx })
  }

  async function endForIssue(tx: Tx, row: RunRow, closed: readonly { id: string; gone: boolean }[]): Promise<boolean> {
    const own = closed.find(ref => ref.id === row.issue_id)
    const deleted = closed.some(ref => ref.gone)
    if (!closed.length || ((row.turn || row.work) && !deleted)) return false
    if (own?.gone || (deleted && (row.turn || row.work || row.factory))) await endBeforeStart(tx, row)
    else if (!own && deleted) {
      await endWithoutRunner(tx, row, { reason: 'earlier_issue_gone', error: 'An issue from earlier in this chat was deleted, so Legan can’t go on here. Start a new chat.' })
    } else {
      const error = own ? 'Its issue became private before the work started. Share it with Legan, then try again.'
        : 'An issue from earlier in this chat became private before the work started. Share it with Legan, then try again.'
      await endWithoutRunner(tx, row, { reason: 'issue_private', error })
    }
    return true
  }

  async function checkAtTake(tx: Tx, row: WaitingRow, machineId: MachineId, left: Left): Promise<boolean> {
    if (left.rewrites.some(change => change.row.id === row.id)) return true
    const account = row.account_id
    if (row.ask) {
      const ending = await askRuns.endingAtTake(tx, row)
      if (ending && ending !== 'stays') await endWithoutRunner(tx, row, ending)
      return !!ending
    }
    const writer = row.state === 'queued' && row.written_by?.chat ? row.quote?.find(place => place.wrote)?.run : null
    const written = writer ? await rules.brings?.atTake(tx, account, row.session_id, writer as RunId) : 'goes'
    if (written === 'stays') return true
    if (written === 'back') {
      await holdWorkspace(tx, row)
      await takeOut(tx, platform, row)
      await withdraw(tx, row)
      return true
    }
    if (row.state === 'queued' && row.written_by?.by === 'legan' && rules.brings && !(await rules.brings.mayGoOn(tx, account, row.session_id, row.started_by))) {
      await withdraw(tx, row)
      return true
    }
    const time = clock.now().getTime()
    const unready = row.inputs.filter(notRead)
    const reading = await stored.firstRead(account, unready.map(file => file.fileId), tx)
    const until = row.created_at.getTime() + TEXTS_WAIT_MS
    if (time < until && unready.some(file => file.text === 'waiting' && reading.get(file.fileId))) {
      preparations.set(row.id, { tries: preparations.get(row.id)?.tries ?? 0, retryAt: Math.min(until, time + TEXTS_LOOK_MS), paused: true })
      left.paused = true
      if (row.state === 'running') {
        row.lease_hash = null
        await requeue(tx, row)
      }
      return true
    }
    const later = row.inputs.filter(file => file.textLater)
    const lost = later.length > 0 && (await retainedTexts(tx, account, later)).length !== later.length
    const isRead = lost || unready.some(file => file.text === 'waiting' || !reading.has(file.fileId))
    if (row.turn || row.work || row.factory) {
      if (await endForIssue(tx, row, await closedInSession(tx, row))) return true
      return isRead && prepareAgain(tx, row, machineId, left, { removed: [], without: row.without, outside: (row.mode ?? 'outside') === 'outside', web: row.web })
    }
    const { rows } = await tx.query<Pick<WaitingRow, 'id' | 'issue_id' | 'document_id' | 'project_id' | 'given' | 'created_at' | 'inputs' | 'sources' | 'quote' | 'read_runs'>>(
      `select id, issue_id, document_id, project_id, given, created_at, inputs, sources, quote, read_runs from runs_runs
       where account_id = $1 and session_id = $2 and n <= (select n from runs_runs where id = $3) order by n`,
      [account, row.session_id, row.id],
    )
    const active = rows.filter(run => !row.without.includes(run.id))
    const legacy = active.filter(run => !run.given)
    const extra = legacy.length ? await handedTo(account, legacy.map(run => run.id), tx) : []
    const refs = active.flatMap(run => {
      const ids = run.given ?? [...run.sources, ...(run.quote ?? []).map(place => place.document), ...extra.filter(item => item.run === run.id).map(item => item.id)]
      return [...new Set([...ids, run.document_id, ...run.inputs.map(file => file.document)])].flatMap(id => id ? [{ id, run: run.id, at: run.created_at }] : [])
    })
    const issues = rows.flatMap(run => run.issue_id ? [{ id: run.issue_id, at: run.created_at }] : [])
    const now = await records.atTake(tx, account, [...new Set([...refs, ...issues].map(ref => ref.id))])
    const page = new Set(row.document_id ? [row.document_id] : [])
    for (const id of page) for (const parent of now.parents.get(id) ?? []) page.add(parent)
    const onlyPage = row.document_id && !row.repeats && !issues.length && active.every(run =>
      run.document_id === row.document_id && !run.sources.length && !run.quote?.length && run.inputs.every(file => !file.document || file.document === row.document_id))
      && refs.every(ref => page.has(ref.id))
    const changed = (!onlyPage && now.inspect.size > 0) || refs.some(ref => ref.run === row.id && now.deletedDocuments.has(ref.id))
    if (changed && await endForIssue(tx, row, await records.closedRefs(account, issues, { tx }))) return true
    let without = row.without
    const removed = new Set<string>()
    const readGone = (await readDeleted(account, active, tx)).length > 0
    const brought = readGone && [...await rules.brings?.broughtTo(tx, account, row.session_id, row.id) ?? [], ...row.inputs.flatMap(({ broughtBy }) => broughtBy ?? [])] || []
    const goneRuns = [
      ...brought.length ? await closedRuns(account, brought, { asked: row.document_id, tx }) : [],
      ...await rules.brings?.deletedIn(tx, account, row.session_id, row.id) ?? [],
    ]
    if (changed || readGone) {
      const current = refs.filter(ref => ref.run === row.id)
      const closed = await records.closedRefs(account, current, { tx, includeDeletedDocuments: true })
      const target = row.document_id ?? (await handedTo(account, [row.id], tx))[0]?.id
      if (target && now.deletedDocuments.has(target)) {
        await endWithoutRunner(tx, row, { reason: 'document_gone', error: 'Its document was deleted before the work started. Restore it, then send the work again.' })
        return true
      }
      if (target && (!row.document_id || row.repeats) && closed.some(ref => ref.id === target)) {
        const behind = await records.withOrigins(account, [target], { tx })
        const gone = (await records.closedRefs(account, behind.map(id => ({ id, at: row.created_at })), { tx })).some(ref => ref.gone)
        await endWithoutRunner(tx, row, { reason: 'document_private', error: gone ? 'Its document comes from an issue that was deleted, so Legan can’t work on it.' : 'Its document comes from an issue that became private before the work started. Share that issue with Legan, then try again.' })
        return true
      }
      const named = new Set([...row.sources, ...row.inputs.map(file => file.document), ...(row.quote ?? []).map(place => place.document)])
      for (const { id } of [...closed, ...current.filter(ref => now.deletedIssues.has(ref.id))]) {
        if (id === row.issue_id || id === row.document_id || (page.has(id) && !named.has(id))) continue
        removed.add(id)
      }
      const prior = active.slice(0, -1).map(run => run.id)
      if (prior.length && (readGone || (await records.closedRefs(account, refs.filter(ref => ref.run !== row.id), { tx })).length)) {
        const hidden = await closedRuns(account, prior, { asked: row.document_id, tx })
        const last = rows.findLastIndex(run => hidden.has(run.id))
        if (last >= 0) without = rows.slice(0, last + 1).map(run => run.id)
      }
    }
    for (const id of await broughtClosed(tx, row)) removed.add(id)
    const [behind] = await behindRead(tx, account, [active.flatMap(run => run.read_runs)])
    left.records.set(row.id, [...new Set([...refs, ...issues].map(ref => ref.id).concat(behind!.projects, active.flatMap(run => [...run.sources, ...(run.quote ?? []).map(place => place.document), run.project_id].filter(id => typeof id === 'string'))))])
    const marked = row.mode === 'work' && (await stored.marked(tx, account, [...active.flatMap(run => run.inputs.map(file => file.fileId)), ...behind!.files]) || await holdsOutside(tx, row, left))
    const outside = (row.mode ?? 'outside') === 'outside' || marked
    const reader = { workspace: account, person: row.started_by }
    const barred = rows.some(run => run.quote?.some(place => place.carried))
    const permission = { reader, sessionId: row.session_id, now: row, earlier: rows.slice(0, -1), barred, isSaidNow: false, ids: [], arrived: [] }
    const web = row.web && (!outside || ((!row.issue_id || now.web.has(row.issue_id)) && await mayUseWeb(permission, tx)))
    const isOutdated = !web && advisesNewChat(row.prompt) && !(await isAllowedInNewChat(reader, row.document_id, tx))
    if (!isRead && !removed.size && !goneRuns.length && without === row.without && !marked && web === row.web && !isOutdated) {
      if (outside && web) left.permissions.set(row.id, permission)
      preparations.delete(row.id)
      return false
    }
    return prepareAgain(tx, row, machineId, left, { removed: [...removed], gone: goneRuns, without, outside, web })
  }

  async function prepareAgain(tx: Tx, row: WaitingRow, machineId: MachineId, left: Left, { removed, gone = [], without, outside, web }: Omit<Rewrite, 'row'>): Promise<boolean> {
    const pending: RunRow = { ...row, without, mode: outside ? 'outside' : row.mode, web, resume_session_id: without === row.without ? row.resume_session_id : null }
    if (!(await materialFor(tx, pending, machineId, left, true))) return true
    const time = clock.now().getTime()
    const previous = preparations.get(row.id)
    const tries = previous?.tries ?? 0
    if (tries >= MAX_PREPARATIONS) {
      await endWithoutRunner(tx, row, { reason: 'sources_not_read', error: 'Legan couldn’t read the sources for this work. Send it again.' })
      return true
    }
    if (previous && previous.retryAt > time) {
      if (row.state === 'running') {
        left.retryAt = Math.min(left.retryAt, previous.retryAt)
        return true
      }
      previous.paused = true
      left.paused = true
      return true
    }
    preparations.set(row.id, { tries: tries + 1, retryAt: time + REWRITE_PAUSE_MS, paused: false })
    if (row.state === 'running') {
      row.lease_hash = null
      await requeue(tx, row)
    }
    left.rewrites.push({ row, removed, gone, without, outside, web })
    return true
  }

  async function rewriteWaiting(change: Rewrite) {
    const { row, removed } = change
    const attempt = preparations.get(row.id)
    const account = row.account_id
    const keep = (id: string) => !removed.includes(id)
    const paths = documentPaths(row.inputs, removed)
    const later = row.inputs.filter(file => file.textFrom && !change.without.includes(file.textFrom))
    const retained = later.length ? await db.tx(tx => retainedTexts(tx, account, later)) : []
    const again = await rules.brings?.again({ accountId: account, sessionId: row.session_id, person: row.started_by, documentId: row.document_id, repeats: null }, row.id) ?? null
    const { parts = [], before = [], notes = [], withheld = [], carries = [] } = again ?? {}
    const inputs = row.inputs.filter(file => !paths.has(file.path) && !(file.broughtBy && withheld.includes(file.broughtBy)) && (!file.textLater || retained.includes(file)))
    const writers = (row.quote ?? []).flatMap(place => (place.wrote && place.run ? [place.run as RunId] : []))
    const passes = (row.quote ?? []).flatMap(place => (place.carried && place.run && !withheld.includes(place.run as RunId) ? [place.run as RunId] : []))
    const sources = row.sources.filter(keep)
    const chosen = (row.chosen ?? []).filter(keep)
    const input: PrepareInput = {
      rewrite: change, title: null, sessionId: row.session_id, requestId: row.request_id, issueId: row.issue_id, documentId: row.document_id, projectId: row.project_id, startedBy: row.started_by,
      sources, inputs, previous: null, quote: row.quote, factory: row.factory, chat: row.mode === 'chat', tool: row.tool, message: row.message,
      quoted: null, answer: null, ask: false, retry: !!row.repeats,
      brought: { parts, before, notes, files: [] }, wasBrought: again !== null, carries: [...new Set([...writers, ...passes, ...carries])], messageCarries: writers,
    }
    try {
      const gathered = await gather(account, input)
      if (gathered.refused) return false
      const groundless = await groundlessOf(account, gathered.earlier)
      const hasSources = inputs.length > 0 || gathered.context.sources.documents.length > 0 || await sessionHadFiles(db, account, row.session_id)
      const { added, prompts, folder, reach, noted, kinds, note, marked, without, inputs: ready } = await prepare(account, row.id, input, gathered, chosen, hasSources, groundless)
      const written = (await sameMarks(account, marked.origins)) && await db.tx(async tx => {
        await lockSession(tx, account, row.session_id)
        if (!(await tx.query("select id from runs_runs where id = $1 and state = 'queued' and rev = $2 for update", [row.id, row.rev])).rowCount) return
        const issues = [...gathered.earlier, row].flatMap(run => run.issue_id ? [{ id: run.issue_id, at: run.created_at }] : [])
        if ((await records.closedRefs(account, issues, { tx })).length) return
        const resume = without.length > row.without.length ? null : row.resume_session_id
        const { prompt, freshPrompt, snapshot } = await prompts(tx, resume)
        const updated = await one(tx,
          `update runs_runs set prompt = $2, fresh_prompt = $3, inputs = $4, mode = $5, web = $6, sources = $7, chosen = $8,
           given = $9, without = $10, folder = $11, resume_session_id = $12, check_rules = $13, slides_check = $14, note = $15, used_web = coalesce($16, used_web), kinds = $17 where id = $1 returning ${COLUMNS}`,
          [row.id, prompt, freshPrompt, JSON.stringify(ready), reach.mode, reach.web && row.web, JSON.stringify(sources), JSON.stringify(chosen),
            noted.filter(keep), without, folder, resume, added?.check ?? null, added?.slidesCheck ?? null, note, snapshot, JSON.stringify(kinds)])
        if (!updated) return
        if (change.gone?.length) await rules.brings?.leftOut(tx, account, row.session_id, row.id, change.gone)
        await added?.narrow?.(tx)
        await show(tx, updated, true)
        if (reach.mode === 'outside' && row.issue_id && gathered.issue && !records.isOutside(gathered.issue)) await records.markOutside(account, ORIGIN, { mutationId: `runs:${row.id}:outside`, id: row.issue_id }, { tx })
        await wake.notify(tx, account)
        return true
      })
      if (attempt) {
        attempt.paused = false
        if (!written) attempt.retryAt = 0
      }
      return written
    } catch (error) {
      if (attempt) attempt.paused = true
      logFor(row).warn('runs.prompt_not_prepared', { error })
      return false
    }
  }

  async function endBeforeStart(tx: Tx, row: RunRow): Promise<void> {
    Object.assign(row, { ...ISSUE_GONE, state: 'stopped', ended_at: clock.now(), lease_hash: null, lease_expires_at: null, held_since: null, queued_reason: null, queued_cause: null })
    await dropFreshPrompt(tx, row)
    await settle(tx, row)
    await wake.notify(tx, row.account_id)
  }

  async function issuesDeleted(tx: Tx, accountId: AccountId, deleted: readonly { id: string; isPrivate: boolean }[]): Promise<void> {
    const issues = deleted.flatMap(({ id, isPrivate }) => (isPrivate ? [id] : []))
    if (issues.length) await platform.outbox.add(tx, ISSUES_GONE_TOPIC, newId('gone', clock.now().getTime()), { order: 'none', owner: accountId, issues } satisfies IssuesGone & { order: 'none' })
  }

  async function issuesGone({ owner, issues }: IssuesGone): Promise<void> {
    const { rows } = await db.query<{ id: string }>(
      `select distinct session_id as id from runs_runs r where account_id = $1 and turn is null and ${UNFINISHED}
         and exists (select 1 from runs_runs about where about.account_id = $1 and about.session_id = r.session_id and about.issue_id = any($2)) order by id`,
      [owner, issues],
    )
    const failed: unknown[] = []
    for (const { id } of rows) await db.tx(tx => endInSession(tx, owner, id)).catch((error: unknown) => void failed.push(error))
    if (!failed.length) return
    platform.log.warn('runs.issue_gone_left', { chats: failed.length })
    throw failed[0]
  }

  async function endInSession(tx: Tx, accountId: AccountId, sessionId: string): Promise<void> {
    await lockSession(tx, accountId, sessionId)
    const { rows } = await tx.query<RunRow>(`select ${COLUMNS} from runs_runs where account_id = $1 and session_id = $2 and turn is null and ${UNFINISHED} order by n for update`, [accountId, sessionId])
    const [first] = rows
    if (!first) return
    const closed = await closedInSession(tx, first)
    if (!closed.some(ref => ref.gone)) return
    for (const row of rows) {
      if (row.state === 'queued') await endForIssue(tx, row, closed)
      else if (row.state !== 'waiting_input') await stopRow(tx, Object.assign(row, ISSUE_GONE_SINCE))
      else if (await stillAsks(tx, row)) await stopAsking(tx, Object.assign(row, ISSUE_GONE_SINCE))
    }
  }

  async function computerChanged(tx: Tx, machine: MachineRef, change: MachineChange) {
    if (change === 'resumed' || change === 'limit') return wake.notify(tx, machine.accountId)
    const questions = change === 'revoked' && (machine.audience === 'team' || machine.audience === 'workspace')
    const rows = await holdOn(tx, machine, questions)
    if (change === 'revoked') await tx.query(`update runs_runs set ${CLOSE_LATE} where id in (select id from runs_runs where account_id = $1 and claimed_by = $2 and ${LATE_OPEN} order by n for update)`, [machine.accountId, machine.machineId])
    const ended = endedBy(`“${machine.name}”`, change)
    for (const row of rows) {
      if (row.state !== 'waiting_input' || await stillAsks(tx, row)) await endOnComputer(tx, row, ended, change === 'revoked')
    }
  }

  async function endOnComputer(tx: Tx, row: RunRow, ended: { reason: string; error: string }, revoked: boolean) {
    if (revoked && awaitingPickup(row)) return endWithoutRunner(tx, row, removedPlace)
    if (row.state === 'queued') {
      if (row.work) await endWithoutRunner(tx, row, ended)
    } else if (revoked && (row.state !== 'lost' || row.work)) {
      const untouched = !row.confirmed_at && row.last_seq === 0 && !row.draft
      if (row.turn) await loseTurn(tx, row, row.turn)
      else if (untouched && !row.work && !row.stop_requested_at) await requeue(tx, row)
      else await endWithoutRunner(tx, row, ended)
    } else if (revoked) {
      await holdWorkspace(tx, row)
      if (await noList(tx, platform, [row.id])) await showLine(tx, row)
    }
  }

  async function endLeaving(tx: Tx, row: RunRow, person: AccountId) {
    if (row.late?.lease) row.late = row.late.end ? { ...row.late, lease: null } : null
    const live = LIVE.includes(row.state) || (row.state === 'lost' && row.lease_hash !== null)
    const own = row.started_by === person
    const asks = own && await stillAsks(tx, row)
    row.lease_hash = null
    if (own && (row.work || row.factory) && factoryTracked(row.account_id, person)) return endAccess(tx, row, FACTORY_ACCESS_LOST)
    if (own && stopsMove(row) && row.state === 'stopped') return settle(tx, row, false)
    if (!live && !asks) return save(tx, row)
    if (row.turn) return loseTurn(tx, row, row.turn)
    row.queued_reason = null
    row.held_since = null
    const ended = { reason: isQuiet(row.work) ? 'machine_revoked' : 'computer_left', error: 'The computer chosen for this work is no longer linked to Legan, so this work ended. Choose another computer and run it again.' }
    if (own) {
      if (!row.stop_requested_at && !isQuiet(row.work)) row.reason = 'starter_left'
      row.stop_requested_at ??= clock.now()
      row.queued_cause = null
      if (asks && !row.work) {
        row.state = 'stopped'
        row.ended_at = clock.now()
        return show(tx, row, true)
      }
      return endWithoutRunner(tx, row, ended, false)
    }
    row.source_label = null
    if (!row.work && (row.state === 'queued' || row.state === 'lost')) return show(tx, row, true)
    await endOnComputer(tx, row, ended, true)
  }

  async function computerReplaced(tx: Tx, before: MachineRef, { machineId: to }: MachineRef) {
    const { accountId, machineId: from } = before
    const held = await holdOn(tx, before)
    for (const row of held) {
      if (!awaitingPickup(row) || row.machine_id !== from) continue
      row.machine_id = to
      if (row.bound) row.bound = { ...row.bound, only: to }
      await show(tx, row, false)
    }
    let settings = await records.get(accountId, 'settings', 'computer', { tx })
    for (let data; settings && (data = movedHub(settings.data, from, to));) {
      const [result] = await records.mutate(accountId, ORIGIN, [{ mutationId: `runs:hub:${to}:${settings.rev}`, collection: 'settings', id: 'computer', op: 'patch', baseRev: settings.rev, data }], { tx })
      settings = result?.status === 'conflict' ? await records.get(accountId, 'settings', 'computer', { tx }) : null
    }
    await platform.outbox.add(tx, HUB_MOVED_TOPIC, from, { accountId, from, to } satisfies HubMoved)
  }

  async function hubMoved({ accountId, from, to }: HubMoved): Promise<void> {
    if ((await platform.outbox.waiting<HubMoved>([HUB_MOVED_TOPIC])).some(earlier => earlier.to === from)) throw hubMoveLater('An earlier move of this hub is not done yet.')
    await moveSettings(accountId, `machine:${to}`, settings => {
      const hub = movedHub(settings, from, to)
      const computer = movedComputer(hub ? { ...(settings as object), ...hub } : settings, from, to)
      return hub || computer ? { ...hub, ...computer } : null
    })
    await renameSources(accountId, from, to, AGENT_IDS.map(agent => `${agent}/hub/${from}`))
    for (;;) if (!await db.tx(tx => renameEnded(tx, accountId, from, to))) break
  }

  const hubMoving = createHubMoving(records, wake, platform, machines.costsMoney)

  async function sourceMoved({ accountId, from, to }: SourceMoved): Promise<void> {
    if ((await platform.outbox.waiting<SourceMoved>([SOURCE_MOVED_TOPIC])).some(earlier => earlier.to === from)) throw hubMoveLater('An earlier move of this account is not done yet.')
    await moveSettings(accountId, `source:${to.replace('/', ':')}`, settings => movedSource(settings, from, to))
    await renameSources(accountId, from, to, [from])
  }

  async function moveSettings(accountId: AccountId, key: string, moved: (settings: unknown) => Record<string, unknown> | null): Promise<void> {
    await db.tx(async tx => {
      let settings = await records.get(accountId, 'settings', 'computer', { tx })
      for (let data; settings && (data = moved(settings.data));) {
        const [result] = await records.mutate(accountId, ORIGIN, [{ mutationId: `runs:${key}:${settings.rev}`, collection: 'settings', id: 'computer', op: 'patch', baseRev: settings.rev, data }], { tx })
        settings = result?.status === 'conflict' ? await records.get(accountId, 'settings', 'computer', { tx }) : null
      }
    })
  }

  async function renameSources(accountId: AccountId, from: string, to: string, names: string[]): Promise<void> {
    for (;;) {
      const { found, moved } = await db.tx(async tx => {
        const { rows } = await tx.query<{ found: number; moved: number }>(
          `with named as materialized (select id, session_id from runs_runs where account_id = $1 and source = any($4) limit $5),
             free as materialized (select r.id from runs_runs r join named using (id) where pg_try_advisory_xact_lock(${sessionKey('$1', 'named.session_id')}) for update of r skip locked),
             moved as (update runs_runs r set source = replace(source, $2, $3),
               bound = case when bound->>'source' = source then jsonb_set(bound, '{source}', to_jsonb(replace(source, $2, $3))) else bound end,
               picked_account = case when picked_account->>'source' = source then jsonb_set(picked_account, '{source}', to_jsonb(replace(source, $2, $3))) else picked_account end,
               work = case when work->>'account' = source then jsonb_set(work, '{account}', to_jsonb(replace(source, $2, $3))) else work end
               from free where r.id = free.id returning 1)
           select (select count(*) from named)::int as found, (select count(*) from moved)::int as moved`,
          [accountId, from, to, names, HUB_MOVED_BATCH],
        )
        const [batch = { found: 0, moved: 0 }] = rows
        if (batch.moved) await wake.notify(tx, accountId)
        return batch
      })
      if (!found) return
      if (!moved) throw hubMoveLater('The jobs left to move are in use.')
    }
  }

  async function accountEnded({ account, accountId, machine, agent = undefined, state, unnamed = undefined, onlyBuilds = false, at }: AccountEnded) {
    const computer = await machines.get(accountId, machine)
    await db.tx(async tx => {
      const usesIt = "(sign_in = $2 or (sign_in is null and claimed_by = $5 and agent = $6 and coalesce(source, '') not like '%/hub/%')) and claimed_at <= $3 and not $4"
      const rows = await holdWithLate(
        tx,
        `(((work is not null and work->>'account' = $2 and created_at <= $3) or (work is null and ${usesIt})) and (state in ('queued', 'running') or (state = 'lost' and lease_hash is not null)))`,
        usesIt,
        [accountId, account, at, onlyBuilds, machine, agent ?? null],
      )
      if (!onlyBuilds) await tx.query(`update runs_runs set ${CLOSE_LATE} where id in (select id from runs_runs where account_id = $1 and claimed_at <= $3 and ${LATE_OPEN} and (sign_in = $2 or (sign_in is null and claimed_by = $4 and agent = $5 and coalesce(source, '') not like '%/hub/%')) order by n for update)`, [accountId, account, at, machine, agent ?? null])
      for (const row of rows) {
        const name = `${nameOf(row.agent)} on ${computer ? `“${computer.name}”` : 'the account’s computer'}`
        if (row.state === 'queued' && !row.work) await save(tx, Object.assign(row, { lease_hash: null }))
        else await endWithoutRunner(tx, row, accountEnding({ state, unnamed }, name, row))
      }
      if (rows.length) await wake.notify(tx, accountId)
    })
  }

  async function filesLooked({ account, run }: FilesLooked): Promise<void> {
    const { rows } = await db.query<{ read: RunRead | null; told: unknown }>(
      `select r.read, e.data->'read' as told from runs_runs r join runs_events e on e.run_id = r.id and e.type in ('done', 'question') where r.account_id = $1 and r.id = $2 order by e.seq desc limit 1`,
      [account, run],
    )
    const looked = heardFiles(rows[0]?.read ?? null, rows[0]?.told)
    if (looked) await db.tx(async tx => rules.namedFiles?.hear(tx, account, run, looked))
  }

  async function sweepCounters(): Promise<number> {
    return sweepOne(
      `select ${COLUMNS} from runs_runs where shown_seq < last_seq and (shown_at is null or shown_at <= $1) order by shown_at limit 1 for update skip locked`,
      [new Date(clock.now().getTime() - SHOW_EVERY_MS)],
      (tx, row) => show(tx, row, false),
    )
  }

  async function kept(accountId: AccountId, runId: RunId, { noDocument } = { noDocument: false }): Promise<void> {
    await db.tx(async tx => {
      const row = await one(tx, `select ${COLUMNS} from runs_runs where account_id = $1 and id = $2 for update`, [accountId, runId])
      if (!row) return
      const waiting = row.saving_since !== null || row.not_kept_at !== null
      if (!waiting && (!noDocument || row.no_document)) return
      const since = row.saving_since ?? row.ended_at ?? row.not_kept_at
      const waited = since ? clock.now().getTime() - since.getTime() : null
      const late = row.not_kept_at !== null
      Object.assign(row, { saving_since: null, not_kept_at: null, no_document: noDocument })
      await show(tx, row, true)
      if (waiting) logFor(row).info('runs.results_kept', { waitedMs: waited, ...(late && { late }) })
    })
  }

  const explain: RunExplain = async (tx, accountId, runId, id, say) => {
    const row = await one(tx, `select ${COLUMNS} from runs_runs where account_id = $1 and id = $2 for update`, [accountId, runId])
    if (!row || row.turn) return
    await records.mutate(accountId, ORIGIN, [], { tx })
    const { rows: [session] } = await tx.query<Pick<SessionRow, 'activities'>>('select activities from runs_sessions where account_id = $1 and session_id = $2 for update', [accountId, row.session_id])
    if (!session) return
    const said = `${runId}-${id}`
    const { text, attach } = await say(session.activities.find(a => a.id === said)?.attach ?? [])
    const entry: Activity = { id: said, runId, at: clock.now().toISOString(), type: 'response', about: 'result', body: text, ...(attach.length > 0 && { attach }) }
    await tx.query('update runs_sessions set activities = $3::jsonb where account_id = $1 and session_id = $2', [accountId, row.session_id, JSON.stringify([...session.activities.filter(a => a.id !== said), entry])])
    await show(tx, row, true)
  }

  async function sweepSaving(): Promise<number> {
    return sweepOne(
      `select ${COLUMNS} from runs_runs where saving_since <= $1 order by saving_since limit 1 for update skip locked`,
      [new Date(clock.now().getTime() - SAVING_GIVE_UP_MS)],
      async (tx, row) => {
        Object.assign(row, { saving_since: null, not_kept_at: clock.now() })
        await show(tx, row, true)
        logFor(row).warn('runs.results_not_kept', { files: row.result_files.length })
      },
    )
  }

  async function repairSessions(): Promise<number> {
    const { rows } = await db.query<{ account_id: AccountId; session_id: string; id: RunId }>(
      `select s.account_id, s.session_id, r.id from runs_sessions s
         join lateral (select id from runs_runs where account_id = s.account_id and session_id = s.session_id order by n desc limit 1) r on true
       where pg_column_size(s.activities) > $1 and octet_length(s.activities::text) > $2`,
      [REPAIR_FROM_BYTES, SESSION_BYTES],
    )
    let repaired = 0
    for (const { account_id, session_id, id } of rows) {
      const fixed = await db.tx(async tx => {
        const row = await one(tx, `select ${COLUMNS} from runs_runs where id = $1 for update`, [id])
        const record = await records.get(account_id, SESSIONS_COLLECTION, session_id, { tx })
        if (!row || !record?.data || record.deleted) return false
        const shown = (record.data as Stored<AgentSession>).runs.at(-1)
        if (shown?.id === row.id && shown.state === row.state) return false
        await show(tx, row, true)
        logFor(row).info('runs.session_repaired', { sessionId: session_id, shown: shown?.state ?? null })
        return true
      })
      if (fixed) repaired++
    }
    return repaired
  }

  async function sweepStreamed(): Promise<number> {
    return sweepOne(
      `select ${COLUMNS} from runs_runs where streamed and state in ('done', 'failed', 'stopped', 'waiting_input') order by ended_at limit 1 for update skip locked`,
      [],
      async (tx, row) => {
        const { drop, merge } = compactEvents(await readEvents(tx, row.id, 0))
        if (merge.length) {
          await tx.query(
            `update runs_events e set type = m.type, data = m.data from unnest($2::int[], $3::text[], $4::jsonb[]) as m(seq, type, data) where e.run_id = $1 and e.seq = m.seq`,
            [row.id, merge.map(e => e.seq), merge.map(e => e.type), merge.map(e => JSON.stringify(e.data))],
          )
        }
        if (drop.length) await tx.query('delete from runs_events where run_id = $1 and seq = any($2::int[])', [row.id, drop])
        await tx.query('update runs_runs set streamed = false where id = $1', [row.id])
        tx.afterCommit(() => void folds.delete(row.id))
        logFor(row).info('runs.compacted', { events: row.last_seq, dropped: drop.length, merged: merge.length })
      },
    )
  }

  async function sweepSwitchedOff(): Promise<number> {
    const { rows } = await db.query<{ account_id: AccountId }>(`select distinct account_id from runs_runs where state = 'queued' and (work is not null or factory is not null)`)
    let count = 0
    for (const { account_id: accountId } of rows) {
      count += await db.tx(async tx => {
        if (!(await refusal(tx, accountId, true))) return 0
        const queued = await tx.query<RunRow>(`select ${COLUMNS} from runs_runs where account_id = $1 and state = 'queued' and (work is not null or factory is not null) order by n for update skip locked`, [accountId])
        let stopped = 0
        for (const row of queued.rows) if (await stoppedBySwitch(tx, row)) stopped++
        return stopped
      })
    }
    return count
  }

  async function sweepReasons(): Promise<number> {
    const { rows } = await db.query<{ account_id: AccountId }>(`select distinct account_id from runs_runs where state = 'queued' and turn is null`)
    let count = 0
    for (const { account_id: accountId } of rows) {
      const [computers, signIns] = await Promise.all([machines.list(accountId), machines.signIns(db, accountId)])
      const queued = await db.query<RunRow & { missing: boolean }>(`select started_by is null as missing, ${COLUMNS} from runs_runs where account_id = $1 and state = 'queued' and turn is null`, [accountId])
      const known = platform.config.router || queued.rows.some(isBound) ? await chooserFacts(db, accountId, computers, await settingsOf(accountId)) : null
      const places = known?.places ?? await machines.hubs.places(db, accountId, computers)
      const held = await buildHolds.forSweep(accountId)
      if (!held) continue
      const closed = await closedOf(db, accountId, queued.rows)
      const line = known && platform.config.router ? await inLine(db, accountId, known, unreadSince, { isHeld: row => held.has(row.id) || hubAgainAt(row) !== null || closed.has(row.id) }) : null
      const turn = (row: RunRow) => held.has(row.id) ? held.get(row.id) ?? saidNow(row) : hubAgainAt(row) !== null ? saidNow(row) : known && turnOf(line?.get(row.id), known)
      const due = queued.rows.filter(row => goneTarget(computers, row) ?? (known && isBound(row) ? boundChange(known, row, turn(row), barredBy(row, closed, known)) : reasonChange(computers, signIns, places, row, triesWindows(accountId), turn(row), heldBy(computers.find(c => c.id === row.machine_id), row.work, computers, signIns), barredBy(row, closed, known), holdsIn(accountId)))).map(row => row.id)
      if (!due.length) continue
      count += await db.tx(async tx => {
        const locked = await tx.query<RunRow & { missing: boolean }>(`select started_by is null as missing, ${COLUMNS} from runs_runs where account_id = $1 and id = any($2) and state = 'queued' for update skip locked`, [accountId, due])
        let changed = 0
        for (const row of locked.rows) {
          const gone = goneTarget(computers, row)
          if (gone) {
            await endWithoutRunner(tx, row, row.work ? endedBy(gone.name, gone.change) : removedPlace)
            changed++
            continue
          }
          if (known && isBound(row)) {
            const change = boundChange(known, row, turn(row), barredBy(row, closed, known))
            if (!change || change.same) continue
            const { look, waiting, removed } = change
            const wasHindered = isHindered(row.queued_cause)
            if (removed) logFor(row).info('runs.moved', { from: row.machine_id })
            const started = !row.queued_reason && waiting
            const leaves = !!row.queued_reason && waiting?.cause === 'source_gone' && row.queued_cause !== 'source_gone' && !row.work && row.source_reason !== 'sent_by_hand' && look.hubEnded
            Object.assign(row, { source: look.source, source_label: look.label, picked_account: look.picked, ...(look.model !== undefined && { model: look.model }), bound: { ...(look.model === undefined ? row.bound : look.bound), ...(!look.ended && { source: look.source }), ...(look.hubBecause && { hubBecause: look.hubBecause }), ...(removed && { only: null }) }, ...(removed && { machine_id: null }), queued_reason: waiting?.text ?? null, queued_cause: waiting?.cause ?? null })
            await show(tx, row, false)
            if (started) await announceWaiting(tx, row)
            if (!wasHindered && isHindered(row.queued_cause)) await tellSubagents(tx, row, true)
            if (leaves) await announceGone(tx, row)
            changed++
            continue
          }
          const change = reasonChange(computers, signIns, places, row, triesWindows(accountId), turn(row), heldBy(computers.find(c => c.id === row.machine_id), row.work, computers, signIns), barredBy(row, closed, known), holdsIn(accountId))
          if (!change) continue
          const { target, waiting } = change
          if (target.moved) logFor(row).info('runs.moved', { from: row.machine_id })
          row.machine_id = target.machineId
          const started = !row.queued_reason && waiting
          row.queued_reason = waiting?.text ?? null
          row.queued_cause = waiting?.cause ?? null
          await show(tx, row, false)
          if (started) await announceWaiting(tx, row)
          changed++
        }
        if (locked.rows.length) await wake.notify(tx, accountId)
        return changed
      })
    }
    return count
  }

  return {
    holdStarter,
    departure: departure<RunRow>(machines.departure, lockPlaces, lockSessions, COLUMNS, endLeaving, async (tx, workspace, person) => {
      await records.mutate(workspace, ORIGIN, [], { tx })
      await forgetPerson(tx, platform, lineIn(records, platform), workspace, person, factoryTracked(workspace, person))
      await tx.query('select pg_notify($1, $2)', [EVENTS_CHANNEL, departureKey(workspace, person)])
    }),
    queue,
    factorySession,
    queueWork,
    resolve,
    choices,
    answerWork,
    buildStarters,
    buildOf: (q, accountId, attempt) => buildOf(q, accountId, attempt, clock.now()),
    keptCode,
    async stillSaves(q, accountId, { order, attempt }) {
      const row = await one(q, `select ${COLUMNS} from runs_runs where account_id = $1 and work is not null and work->>'order' = $2 and (work->>'attempt')::int = $3 and work->>'action' = 'build' order by n desc limit 1`, [accountId, order, attempt])
      return !!row && !!resumedIn(row.work) && stillSaves(row, clock.now())
    },
    answerAgain,
    accessFor,
    async repeated(accountId, startedBy, requestId) {
      const row = await db.tx(tx => byRequest(tx, accountId, { startedBy, requestId }))
      return row && view(row)
    },
    async ownRuns(accountId, person, ids, tx) {
      const { rows } = await (tx ?? db).query<{ id: string }>('select id from runs_runs where account_id = $1 and coalesce(started_by, account_id) = $2 and id = any($3)', [accountId, person, ids])
      return new Set(rows.map(row => row.id))
    },
    answersOf,
    textAbove,
    move,
    async forAction(accountId, runId, person) {
      const row = await find(accountId, runId)
      if (!row) throw notFound()
      const reader = { workspace: accountId, person }
      await db.tx(async tx => {
        if (!await factoryRunOpen(tx, reader, row)) throw notFound()
        await requireAccess(tx, reader, row.id)
      })
      return { run: view(row), starter: row.started_by }
    },
    find: async (accountId: AccountId, runId: RunId, tx?: Tx) => {
      const row = await find(accountId, runId, tx)
      return row ? view(row) : null
    },
    usedWeb,
    wroteOutside,
    allowWeb,
    cleanSessions,
    noticeSources,
    openRuns,
    openForConnection,
    sawChats,
    givenTo,
    newestOn: (accountId, issueId, person) => newestOn(db, accountId, issueId, person),
    issueOf,
    ownFiles,
    quoteOf,
    closedRuns,
    outsideNow,
    fromChat: { ...fromChat, mayRead },
    startGivesLess,
    closedFor,
    outsideFiles,
    openChats,
    closedFactoryChats,
    holdRunning,
    unfinished,
    moveWork,
    cancelMove: cancelMoveOf,
    startMoved,
    buildMoves,
    stop,
    stopTogether,
    holdBuilds,
    going,
    waitingForHub,
    turnChoice,
    turnWaits: async accountId => (await placeTurn(accountId)).waits,
    queueTurn,
    stopTurn,
    workingTurns,
    turnRun,
    onPoll,
    report,
    namesFor,
    async factoryAccessEnded(tx, workspace, run) {
      const row = await find(workspace, run, tx)
      return row && (row.reason === FACTORY_ACCESS_LOST.reason || await factoryRunClosed(tx, row)) ? FACTORY_ACCESS_LOST : null
    },
    async mayPassCode(tx, workspace, run, credentialOn) {
      const row = await find(workspace, run, tx)
      if (!row) return credentialOn ? FACTORY_ACCESS_LOST : null
      if (row.reason === FACTORY_ACCESS_LOST.reason || await factoryRunClosed(tx, row)) return FACTORY_ACCESS_LOST
      if (!credentialOn || !hasAgent(row.work)) return null
      const computer = await machines.get(workspace, credentialOn, tx)
      if (!computer) return FACTORY_ACCESS_LOST
      const account = usesOwn(row) ? await machines.addresses.held(tx, { machineId: credentialOn, version: computer.runnerVersion ?? null }, row.source) :
        await machines.account(tx, workspace, row.work.account)
      const kind = account && (!('machine' in account) || account.machine === credentialOn) ? account.credential ?? 'personal' : 'personal'
      return computerCredential.mayUseComputerCredential(computer, row.started_by, kind) ? null : computerCredential.PERSONAL_PLAN
    },
    checkFactoryAccess,
    codeFor,
    keepsCode,
    inputFile,
    artifact,
    eventPage,
    sweepLeases,
    sweepMoves,
    sweepGithubReads,
    removeOrderWork,
    sweepCounters,
    sweepReasons,
    stopGithubReads,
    sweepSwitchedOff,
    sweepSaving,
    sweepStreamed,
    repairSessions,
    kept,
    explain,
    askPerson,
    reportEnd,
    computerChanged,
    asks: askRuns,
    computersJoin: (tx, joining) => computersJoin(tx, joining, clock.now()),
    hubFollowers: hubMoving,
    computerReplaced,
    hubMoved,
    sourceMoved,
    accountEnded,
    issuesDeleted,
    issuesGone,
    filesLooked,
  }
}
