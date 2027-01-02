import type { AgentId, AgentSession, Issue, IssueFile, NewActivityItem, NewInboxItem, NotificationSettings, SourcePick, WaitingAnswer, WaitingText } from '../../../../shared/index.ts'
import type { AppState } from '../../lib/store.ts'
import { pickOf } from '../../lib/order/order.ts'
import { getState, patch, subscribe, update, uid } from '../../lib/store.ts'
import { getRoute, navigate } from '../../lib/router.ts'
import { statusLabel, toast } from '../../design-system/index.ts'
import { agentDocument, agentIssue, canAssign } from './access.ts'
import { addActivity, createSession, folderOf, isLive, latestRun, projectBrief, promptActivity, responseOf, sourcesBrief } from '../../lib/agent/agentSession.ts'
import { isStoppable } from '../../lib/stopping/stopping.ts'
import { isOwnChat } from '../../lib/rights/rights.ts'
import { STOP_FAILED, createRunner } from './agentRunner.ts'
import { transport } from '../../lib/agent/agentTransport.ts'
import { agentChoice } from '../../lib/agent/computer.ts'
import { sessionComputer, startComputer } from './workTarget.ts'
import { noAgentBody } from './computerWords.ts'
import { clock, updateInbox } from './runs.ts'
import { nowIso } from '../../lib/feed.ts'
import { api, flushDocument, newRequestId, remote } from '../../lib/remote/index.ts'
import type { createApi } from '../../lib/remote/index.ts'
import { actions } from '../../shell/actions.ts'
import { clearStart, elsewhereNow, forgetKept, keptStart, keptStarts, movedStarts, pendingOf, pendingStarts, setElsewhere, setStart, startKey, stopStart, stoppedStart, restartStart, unstopStart } from './pendingWork.ts'
import { blockLines } from '../workspace/documents/documentBlocks.ts'
import type { NewIds, Start } from './pendingWork.ts'
import { holdWhileSending, sendingNow, watchSending } from './sendLock.ts'
import { fileGone, filesKey, putBackFiles, savedFiles } from './keptUploads.ts'
import { extrasKey, extrasOf, keepExtras, type Original } from './keptExtras.ts'
import { putBackOnce, storedDraft } from './putBackOnce.ts'
import { markSent, sentAgain, unmarkSent } from './sentAgain.ts'
import { isPersons } from './writer.ts'
import { flushOpenEdits } from '../workspace/documents/index.ts'
import { arrived, forgetReply, flightOf, addStop, dropStop, haltReply, isInLane, keepReply, keptReplies, keptStops, olderKey, replyDraftKey, replyInFlight, retryReply, scriptedRuns, sendReply, sentAgainWith, settleReply, unhaltReply, unsentReply } from './replies.ts'
import { forgetWaiting, goesOnByItself, nextFor } from './waitingReplies.ts'
import { changeChoice, type EditPreview } from './editChoice.ts'
import { sentDuring, stopInChat } from './waitingActions.ts'
import { takesNow } from './messagesNow.ts'
import { takesLine, tendLine } from './waitingLine.ts'
import { tendEdits } from './lateEdit.ts'
import { changedPick, modelFor } from './replyPick.ts'
import { goingOn, heldStart, sameWork } from './issueWork.ts'
import { saveDraft } from './drafts.ts'
import type { DraftKey } from './drafts.ts'
import { both, landAll, newTrip, readByRun, runAfter, saveAll, unnumbered } from './saveBeforeRun.ts'
import type { SaveDocument, Trip } from './saveBeforeRun.ts'
import { issueInputs } from './buildInputs.ts'
export { buildInputs, workSources } from './buildInputs.ts'
import { promptTitle, withQuote } from './kit/quote.ts'
import { answerInput, backInBox, followUpInput, joinedSources, picked, type Picks, withReplyAdded, type QuotedFrom, type QuoteSource, type ReplyAdded } from './followUpInput.ts'
import { NEW_WORK, byHand, chosenIn, pickUsed, sentTo, startPick, type Touched } from './pick.ts'
import { accountsOf } from '../../lib/accounts/accounts.ts'
import { available } from '../../lib/available.ts'

type WithRequestId = Parameters<ReturnType<typeof createApi>['runs']['start']>[0]

type Sessions = AppState['agentSessions']

type SessionsState = Pick<AppState, 'agentSessions'>

type PendingStart = NonNullable<AppState['pendingWork']>[string]

type Notice = 'complete' | 'error' | 'awaitingInput'

type Attach = NonNullable<Parameters<typeof promptActivity>[3]>

type BeginOptions = { ask?: string | undefined; attach?: Attach; agent?: AgentId | undefined }

type Failure = { network?: boolean; code?: string; message?: string; status?: number } | null | undefined

type RunReply = { id?: string; state?: string; waiting?: WaitingAnswer | undefined }

type HostedRuns = {
  start(input: WithRequestId & { insteadOf?: string[]; waits?: true; now?: true }): Promise<RunReply>
  waiting?: ReturnType<typeof createApi>['runs']['waiting']
  stop(runId: string): Promise<RunReply>
  answer(runId: string, input: WithRequestId): Promise<RunReply>
  rerun(runId: string, input: WithRequestId): Promise<RunReply>
  move?(runId: string, pick: SourcePick): Promise<RunReply>
  cancelMove?(runId: string, moveId?: string): Promise<RunReply>
}

type StartInput = Picks & {
  requestId: string
  sessionId: string
  issueId: string | null
  documentId: string | null
  projectId: string | null
  title?: string
  message: string | null
  quote?: QuoteSource | QuoteSource[]
  pick?: SourcePick
  agent: AgentId
  model: string | null
  machineId: string
  sources?: string[]
  files?: unknown[]
  factory?: FactoryPlace
  tool?: WorkTool
}

type FactoryPlace = { record: string | null }

type WorkTool = { id: string; template?: string }

type RemoteStart = Picks & { includeIssueInputs?: boolean; quote?: QuoteSource | QuoteSource[] | undefined; tool: WorkTool | null; factory: FactoryPlace | null; issue: Issue | null | undefined; ask: string | undefined; project: string | null; document: string | null; agent: AgentId | undefined; model: string | null; touched: Touched | null; sources: string[]; files: unknown[] }

type WorkStart = Picks & {
  includeIssueInputs?: boolean
  issue?: string | null | undefined
  prompt?: string | undefined
  quote?: QuoteSource | QuoteSource[] | undefined
  project?: string | null | undefined
  document?: string | null | undefined
  agent?: AgentId | undefined
  model?: string | null | undefined
  touched?: Touched | null | undefined
  sources?: string[] | undefined
  files?: unknown[] | undefined
  connection?: string | null | undefined
  parent?: string | null | undefined
  factory?: FactoryPlace | null | undefined
  tool?: WorkTool | null | undefined
  toolDraft?: string | undefined
}

type Quote = NonNullable<AppState['pendingReplies']>[string]['quote']

type FollowUpOptions = Picks & { preview?: EditPreview | undefined; duringRun?: string | null | undefined; original?: Original | undefined; later?: true | undefined; quoted?: QuotedFrom[] | undefined; tool?: WorkTool | null | undefined; touched?: Touched | null | undefined; documentId?: string | null | undefined; quote?: Quote; sources?: string[] | undefined; files?: unknown[] | undefined; requestId?: string | undefined; factory?: FactoryPlace | null | undefined; past?: string | undefined; instead?: string | undefined; insteadOf?: string[] | undefined }

type Added = Picks & { duringRun?: string | null | undefined; original?: Original | undefined; later?: true | undefined; includeIssueInputs?: boolean; quoted?: QuotedFrom[] | undefined; past?: string | undefined; instead?: string | undefined; insteadOf?: string[] | undefined; tool?: WorkTool | null | undefined; factory?: FactoryPlace | null | undefined; requestId?: string | undefined; sources?: string[] | undefined; files?: unknown[] | undefined; touched?: Touched | null | undefined }

const read = (): Sessions => getState().agentSessions
const write = (fn: (list: Sessions) => Sessions): void => update(s => ({ agentSessions: fn(s.agentSessions) }))
const change = (id: string, fn: (session: AgentSession) => AgentSession): void => write(list => list.map(s => s.id === id ? fn(s) : s))
const now = (): string => new Date().toISOString()
const inputOf = (pending: PendingStart): StartInput => pending.input as StartInput

export const sessionById = (state: SessionsState, id: string): AgentSession | undefined => state.agentSessions.find(s => s.id === id)
export const sessionOfIssue = (state: SessionsState, issueId: string): AgentSession | undefined => state.agentSessions.find(s => s.issue === issueId)

function request(session: AgentSession): string {
  const s = getState()
  const issue = s.issues.find(i => i.id === session.issue)
  const doc = s.documents.find(d => d.id === session.document)
  const project = s.projects.find(p => p.id === (issue ? issue.project : session.project))
  const sources = session.sources ?? []
  return [
    issue && `${issue.id}: ${issue.title}`,
    issue?.description?.trim(),
    doc && `Document: ${doc.title} (${doc.kind === 'deck' ? 'a slide deck' : 'a document'} in Legan, id ${doc.id})`,
    projectBrief(project),
    sourcesBrief({
      documents: s.documents.filter(d => sources.includes(d.id) && agentDocument(s, d)).map(d => ({ title: d.title, lines: blockLines(d.body ?? []) })),
      issues: s.issues.filter(i => sources.includes(i.id) && agentIssue(s, i)),
    }),
  ].filter(Boolean).join('\n\n')
}

const failedStops = new Set<string>()
const stopFailed = (id: string): void => { failedStops.add(id) }

export const runner = createRunner({ transport, read, write, request, settled, stopFailed })

function settled(id: string, runId: string): void {
  const session = sessionById(getState(), id)
  const run = session?.runs.find(r => r.id === runId)
  if (!run || !session) return
  if (session.snooze === 'attention') change(id, x => ({ ...x, snooze: null }))
  const response = responseOf(session, runId)
  if (session.issue && response) {
    feed(session.issue, { id: uid('act'), kind: 'comment', who: 'legan', text: response.body, time: clock(), at: nowIso(), replies: [], attach: [], session: id })
  }
  if (run.state === 'done') notify(session, 'complete')
  if (run.state === 'failed') notify(session, 'error')
}

const LINES: Record<Notice, string> = { complete: 'Legan finished working on this', error: 'Legan couldn’t finish', awaitingInput: 'Legan needs your input' }
const SETTING: Record<Notice, keyof NotificationSettings> = { complete: 'draftReady', error: 'agentInput', awaitingInput: 'agentInput' }

function notify(session: Pick<AgentSession, 'id' | 'issue'>, kind: Notice): void {
  const s = getState()
  if (!session.issue || s.settings.notifications?.[SETTING[kind]] === false) return
  updateInbox(list => [{
    id: uid('n'), issue: session.issue, who: 'legan', kind: 'agent', session: session.id, line: LINES[kind],
    at: nowIso(), time: clock().replace(/\s?[AP]M/, ''), read: false, archived: false, snoozed: null,
  } satisfies NewInboxItem, ...list])
}

const feed = (issueId: string, ...entries: Omit<NewActivityItem, 'issue'>[]): void => update(s => ({ activity: { ...s.activity, [issueId]: [...(s.activity[issueId] || []), ...entries.map(entry => ({ ...entry, issue: issueId }))] } }))

const STARTED = 'in-progress'
const UNSTARTED = ['triage', 'backlog', 'todo']

function delegate(issue: Issue, sessionId: string): void {
  const s = getState()
  const changes = {
    ...(issue.delegate !== 'legan' && { delegate: 'legan' }),
    ...(!issue.assignee && { assignee: s.session.me }),
    ...(UNSTARTED.includes(issue.status) && { status: STARTED }),
  }
  if (Object.keys(changes).length) patch('issues', issue.id, changes)
  const entries: Omit<NewActivityItem, 'issue'>[] = (s.activity[issue.id] || []).some(a => a.kind === 'session' && a.session === sessionId) ? [] : [
    ...(changes.status ? [{ id: uid('act'), kind: 'event' as const, who: 'legan', text: `changed status to ${statusLabel(STARTED)}`, time: clock(), at: nowIso() }] : []),
    { id: uid('act'), kind: 'session', who: 'legan', session: sessionId, time: clock(), at: nowIso() },
  ]
  if (entries.length) feed(issue.id, ...entries)
}

export const COMPUTER_LINK = '/router'

async function begin(id: string, { ask, attach, agent }: BeginOptions = {}): Promise<string | null | undefined | void> {
  const asked = sessionById(getState(), id)
  if (asked) flushOpenEdits([asked.document, ...(asked.sources ?? [])])
  let session = sessionById(getState(), id)
  if (!session) return null
  const choice = agentChoice(getState().computer, agent ?? session.agent, session.model)
  if (choice) return runner.start(id, { ask, attach, agent: choice.agent, model: choice.model })
  const at = now()
  if (ask) session = addActivity(session, promptActivity(uid('act'), at, ask, attach))
  const last = session.activities.at(-1)
  const state = getState()
  const run = latestRun(session)
  const record = run && state.agentRuns?.find(one => one.id === run.id)
  const computer = sessionComputer(state, run ? record?.machine ?? null : undefined)
  const noAgent = { link: { label: 'Open Router', to: COMPUTER_LINK }, body: noAgentBody(computer, record?.choice?.kind, agent ?? session.agent) }
  if (last?.type === 'elicitation' && last.body === noAgent.body) return change(id, () => session!)
  session = addActivity(session, { id: uid('act'), at, type: 'elicitation', ...noAgent })
  change(id, () => session!)
  notify(session, 'awaitingInput')
  return null
}

const titleOf = promptTitle

export function computerNeeded(state = getState()): string | null {
  if (!hostedRuns()) return null
  const computer = startComputer(state)
  if (computer?.status === 'online') return null
  return computer ? `“${computer.name}” is offline. Turn it on, or add another computer.` : 'Connect a computer so Legan can do this work.'
}

export function canStartWork(): boolean {
  const needed = computerNeeded()
  if (!needed) return true
  toast(needed, { tone: 'error', replaceKey: 'need-computer', action: 'Add computer', onAction: () => actions.addComputer?.() })
  return false
}

function failure(error: Failure): string {
  if (error?.network) return 'Legan can’t be reached. Check your connection and try again.'
  if (error?.code === 'invalid_request' || !error?.message) return 'Legan couldn’t start this work.'
  return error.message
}
const setPending = (id: string, fn: (pending: PendingStart | undefined) => PendingStart | undefined): void => update(setStart('pendingWork', id, fn))

export const hostedRuns = (): HostedRuns | null => scriptedRuns() ?? (available('localRunner') ? null : api().runs)

export const webAnswerFor = (sessionId: string) => (allowed: boolean) => api().runs.allowWeb(sessionId, allowed)

export const readWaiting = async (id: string): Promise<WaitingText> => hostedRuns()!.waiting!.read(id)

function unsent(id: string, error: Failure): false {
  if (getState().pendingWork?.[id]) setPending(id, p => ({ ...p, error: failure(error), code: error?.code }))
  else if (!getState().stoppedWork?.[id]) toast(failure(error), { tone: 'error' })
  return false
}

function send<T, F>(id: string, call: () => Promise<T>, failed: (error: Failure) => F): Promise<T | true | Awaited<F>>
function send<T>(id: string, call: () => Promise<T>): Promise<T | true | false>
function send<T>(id: string, call: () => Promise<T>, failed: (error: Failure) => unknown = error => unsent(id, error)): Promise<unknown> {
  return call().then(
    result => {
      setPending(id, p => p && { ...p, sent: true, error: null })
      return result ?? true
    },
    failed,
  )
}

const rethrow = (error: unknown): never => { throw error }

let scriptedSaves: SaveDocument | null = null
export const scriptSaves = (fn: SaveDocument | null): void => { scriptedSaves = fn }

type RunAsk = Parameters<typeof readByRun>[1] & { factory?: FactoryPlace | null | undefined }

export const issuesMoved = (ids: NewIds): void => update(movedStarts(ids))

function saveForRun(ask: RunAsk, session: AgentSession | null): Promise<unknown> | null {
  const waiting = unnumbered(getState().askedChanges, ask)
  if (waiting) return Promise.reject(waiting)
  flushOpenEdits(readByRun(getState(), ask, session).documents.map(d => d.id))
  const { documents, changes } = readByRun(getState(), ask, session)
  const { record } = ask.factory ?? {}
  return both(record ? actions.factoryAgent?.saved(record) ?? null : null, both(
    saveAll(documents, scriptedSaves ?? (id => flushDocument(id, { until: 'stored' }))),
    landAll(changes, (collection, id) => remote()?.landing(collection, id)),
  ))
}

const afterSave = <T>(ask: RunAsk, session: AgentSession | null, call: () => Promise<T>, trip?: Trip, after?: Promise<void>) => runAfter(() => both(saveForRun(ask, session), after ?? null), call, trip)

type SentFile = { fileId: string; name?: string }

async function namingFiles(error: Failure, files: SentFile[], then: (many: boolean) => string): Promise<Failure> {
  if (error?.code !== 'file_not_found') return error
  const gone = await Promise.all(files.map(file => fileGone(file.fileId)))
  const names = files.flatMap((file, i) => (gone[i] && file.name ? [`“${file.name}”`] : []))
  const which = names.length ? new Intl.ListFormat('en', { type: 'conjunction' }).format(names) : 'A file you attached'
  return { ...error, message: `${which} ${names.length > 1 ? 'are' : 'is'} no longer in Legan${then(names.length > 1)}` }
}

const startOver = (many: boolean): string => `, so this wasn’t sent. Start a new chat and attach ${many ? 'them' : 'it'} again.`
const sendAgain = (many: boolean): string => `. Reply again and attach ${many ? 'them' : 'it'} again.`

const starts = new Map<string, Promise<RunReply | boolean>>()
const trips = new Map<string, Trip>()
const FULL_AFTER_MS = 1000
const NO_ROOM = 'This device is out of space, so this message will be lost if you reload before it’s sent.'

function isStored(key: string, text: string): boolean {
  try {
    return storedDraft(key) === text
  } catch {
    return false
  }
}

function hasRoom(text: string): boolean {
  try {
    localStorage.setItem('legan.room', text)
    localStorage.removeItem('legan.room')
    return true
  } catch {
    return false
  }
}

function keepStart(id: string, input: StartInput, { at, tried }: Start): void {
  const saved = keptStart(input, at!, tried)
  saveDraft(startKey(id), saved)
  setTimeout(() => {
    const waiting = getState().pendingWork?.[id]
    if (waiting && !waiting.sent && inputOf(waiting).requestId === input.requestId && !isStored(startKey(id), saved) && !hasRoom(saved)) toast(NO_ROOM, { tone: 'error', replaceKey: 'start-room-' + id })
  }, FULL_AFTER_MS)
}

const stopKept = (id: string, requestId: string): boolean => keptStops(getState()).some(([chat, stops]) =>
  chat === id && stops.some(stop => typeof stop !== 'string' && stop.tried.includes(requestId))
)

function queue(id: string, input: StartInput): Promise<RunReply | boolean> {
  const trip = newTrip()
  trips.set(id, trip)
  const pending: Start | undefined = getState().pendingWork?.[id]
  if (pending?.at) keepStart(id, input, pending)
  const insteadOf = pending?.tried?.map(({ requestId }) => requestId) ?? []
  const started = send(id, afterSave(input, sessionById(getState(), id) ?? null, () => hostedRuns()!.start({ ...input, ...(insteadOf.length > 0 && { insteadOf }) }), trip), async error => {
    if (trip.cancelled) return false
    const current: Start | undefined = getState().pendingWork?.[id]
    if (error?.code === 'start_arrived' && pending?.tried?.length) {
      if (current && inputOf(current).requestId === input.requestId) {
        saveDraft(startKey(id), keptStart(current.input, current.at!, current.tried, true, current.stopping))
        const waiting: Start = { ...current, waitingForFirst: true }
        setPending(id, start => start === current ? waiting : start)
      }
      return false
    }
    if (pending?.tried?.length && stopKept(id, input.requestId)) {
      const status = error?.status ?? 0
      if (status >= 400 && status < 500 && ![401, 408, 429].includes(status)) {
        dropStop(id, input.requestId)
        if (current?.stopping) {
          update(stopStart(id))
          update(stoppedStart(id, now()))
        }
      } else if (current?.stopping) setPending(id, () => undefined)
      return false
    }
    if (error?.code === 'start_arrived') {
      const kept = keptStarts(getState())[id]
      if (kept && inputOf(kept).requestId === input.requestId) update(forgetKept(id))
      setPending(id, start => start && inputOf(start).requestId === input.requestId ? { ...start, sent: true, input: { ...inputOf(start), requestId: undefined } } : start)
      return false
    }
    return unsent(id, await namingFiles(error, (input.files ?? []) as SentFile[], startOver))
  })
  void started.then(sent => {
    if (!sent) return
    if (pending?.tried?.length && stopKept(id, input.requestId) && typeof sent === 'object' && sent.id) {
      tendStops(undefined, { sessionId: id, id: sent.id, requestId: input.requestId, state: sent.state ?? 'queued' })
    } else update(forgetKept(id))
    toolTaken(input)
  })
  starts.set(id, started)
  holdWhileSending(id, started)
  return started
}

const heldBack = (id: string): PendingStart | null => {
  const stopped = getState().stoppedWork?.[id]
  return stopped?.stoppedAt && trips.get(id)?.cancelled ? stopped : null
}

const unsentStart = (id: string): boolean => !!getState().pendingWork?.[id]?.error || !!heldBack(id) || isUnsent(pendingOf(getState(), id))
const isUnsent = (start: Start | null): boolean => !!start?.unsent && !start.elsewhere

const movedTo = (input: StartInput, source: string, tried: Start['tried'] = []): StartInput => sentTo(input, source, accountsOf(getState()).find(one => one.source === source), {
  usual: getState().computer?.models ?? {}, before: tried.flatMap(({ moved }) => moved ?? []),
}, newRequestId())

export function retryStart(id: string, reply?: ReplyAdded, source: string | null = null): Promise<RunReply | boolean> | undefined {
  const stopped = heldBack(id)
  if (stopped) update(restartStart(id, now()))
  const kept = pendingOf(getState(), id)
  if (kept?.unsent) {
    if (kept.tried?.length) {
      const { requestId } = inputOf(kept)
      markSent(requestId)
      dropStop(id, requestId)
    }
    const { unsent: _unsent, elsewhere: _elsewhere, ...start } = kept
    setPending(id, () => ({ ...start, error: null }))
  }
  const pending: Start | undefined = getState().pendingWork?.[id]
  if (!pending) return
  const said = reply ? withReplyAdded(inputOf(pending), reply, newRequestId()) : inputOf(pending)
  const input = source ? movedTo(said, source, pending.tried) : said
  const before = inputOf(pending).requestId
  const tried = input.requestId === before ? pending.tried : [...(pending.tried ?? []), { requestId: before, added: reply, ...(source && { moved: chosenIn(said) }) }]
  setPending(id, p => ({ ...p, input, error: null, ...(tried && { tried }) }))
  toolSent(input, before)
  return queue(id, input)
}

export { pendingOf, pendingStarts }
export { OutsidePlace, useOutsideChoice } from './outsideChoice.tsx'
export { useIssueWork } from './issueWork.ts'
export { pickFor, runModel, touched } from './runModel.ts'
export { AccountLine, usesHeader } from './AccountLine.tsx'
export { beforeBuild } from './beforeBuild.ts'
export { useRunTarget } from './workTarget.ts'

export function discardStart(id: string): void {
  const start = pendingOf(getState(), id)
  const here = getRoute().path === '/work/' + id
  if (here) navigate('/work', { replace: true })
  clearPending(id)
  if (!start) return
  toast('Message discarded', { action: 'Undo', onAction: () => {
    saveDraft(startKey(id), keptStart(start.input, start.at!, start.tried, start.waitingForFirst, start.stopping))
    if (here) navigate('/work/' + id, { replace: true })
  } })
}

const NOT_SENT = 'This page closed before Legan got your message.'

export function pendingSession(id: string, pending: Start) {
  const { at, error, sent = false, stopping, stoppedAt, elsewhere, waitingForFirst } = pending
  const unsent = isUnsent(pending)
  const input = inputOf(pending)
  const runId = id + '-start'
  const request = input.requestId && !waitingForFirst ? { requestId: input.requestId } : {}
  const names = ((input.files ?? []) as SentFile[]).flatMap(file => file.name ?? [])
  const discard = stopping && pending.tried?.length && !waitingForFirst ? { discard: () => discardStart(id) } : {}
  const asked = input.message ? [{ id: id + '-ask', ...request, ...discard, runId, at, type: 'prompt', body: input.message, ...(names.length > 0 && { files: names }) }] : []
  const waiting = waitingForFirst ? [{
    id: id + '-waiting', runId, at, type: 'thought', discard: () => discardStart(id),
    body: pending.tried?.some(attempt => attempt.added)
      ? 'Legan already has your first message. This chat shows it in a moment, and your reply goes back in the box.'
      : 'Legan already has this message. This chat shows it in a moment.',
  }] : []
  const failed = error || unsent ? [{ id: id + '-error', runId, at, type: 'error', ...(error && pending.code === 'not_held' && { reason: pending.code }), title: error ? 'Legan couldn’t start' : 'Not sent', body: error ?? NOT_SENT, discard: () => discardStart(id) }] : []
  const stopped = stoppedAt ? [{ id: id + '-end', runId, at: stoppedAt, type: 'response', signal: 'stop', body: 'You stopped Legan.' }] : []
  const state = stoppedAt ? 'stopped' : stopping ? 'stopping' : error || unsent ? 'failed' : 'queued'
  return {
    id, title: input.title, issue: input.issueId, document: input.documentId, project: input.projectId, agent: input.agent,
    sources: input.sources ?? [], createdAt: at, plan: null, activities: [...asked, ...waiting, ...failed, ...stopped],
    runs: [{
      id: runId, ...request, state, agent: input.agent, ...(input.model && { model: input.model }), startedAt: at,
      ...(state === 'queued' && !waitingForFirst && !sent && { sending: true, ...(elsewhere && { elsewhere: true }) }), ...(!waitingForFirst && input.machineId && { requestedMachine: input.machineId }), ...(stoppedAt && { endedAt: stoppedAt }),
    }],
  }
}

export function clearPending(id: string): void {
  starts.delete(id)
  trips.delete(id)
  update(clearStart(id))
}

export const caughtUp = (session: Pick<AgentSession, 'runs'>, pending: PendingStart | null | undefined): boolean => !(pending && inputOf(pending).requestId) || session.runs.some(r => r.requestId === inputOf(pending!).requestId)

const MOST_TEXT = 100_000
const MOST_ADDED = 50

function tooMuch(first: StartInput, { message, files = [], sources = [] }: StartInput): string | null {
  if ((first.message?.length ?? 0) > MOST_TEXT) return 'Your first message is too long to send. Discard it and start again with a shorter one.'
  if ((message?.length ?? 0) > MOST_TEXT) return 'Your first message and this reply are too long to send as one. Shorten the reply.'
  if (files.length > MOST_ADDED) return `One message can carry ${MOST_ADDED} files, and these two have ${files.length}. Remove some from the reply.`
  if (sources.length > MOST_ADDED) return `One message can carry ${MOST_ADDED} sources, and these two have ${sources.length}. Remove some from the reply.`
  return null
}

const HAD_FIRST = 'Legan already had your first message. Your reply is back in the box.'

const HAD_ACCOUNT = 'This already went to its first account'

function moveArrived(id: string, run: AgentSession['runs'][number] | undefined, source: string): void {
  if (run?.state === 'queued') void runAgain(id, source)
  else toast(HAD_ACCOUNT, { tone: 'error', replaceKey: 'start-moved-' + id })
}

function putBack(session: AgentSession, start: Start): void {
  const tried = start.tried!
  const from = tried.findLastIndex(({ requestId }) => session.runs.some(run => run.requestId === requestId))
  if (from < 0) return
  const draft = replyDraftKey(session.id)
  const late = tried.slice(from).flatMap(({ added }) => (added ? [added as ReplyAdded] : []))
  const source = tried.slice(from).some(({ moved }) => moved) && inputOf(start).pick?.source
  if (source && !start.stopping) queueMicrotask(() => moveArrived(session.id, session.runs.find(run => run.requestId === tried[from]!.requestId), source))
  if (!late.length) return clearPending(session.id)
  const held = extrasOf(draft)
  const typed = getState().composerDrafts?.[draft] ?? ''
  const { text, ...extras } = backInBox(late, held, typed)
  saveDraft(draft, text)
  keepExtras(draft, { ...joinedSources(...late, held), ...extras })
  putBackFiles(draft, late.flatMap(reply => (reply.files ?? []) as IssueFile[]))
  clearPending(session.id)
  sayPutBack(session.id)
}

function sayPutBack(id: string): void {
  const path = '/work/' + id
  toast(HAD_FIRST, { replaceKey: 'reply-back-' + id, ...(getRoute().path !== path && { action: 'Open', onAction: () => navigate(path) }) })
}

function followPutBack(id: string): void {
  const draft = replyDraftKey(id)
  const text = storedDraft(draft) ?? ''
  const extras = extrasOf(draft, text, storedDraft(extrasKey(draft)) ?? '')
  const files = savedFiles(storedDraft(filesKey(draft)) ?? '')
  const held = extrasOf(draft)
  const typed = getState().composerDrafts?.[draft] ?? ''
  clearPending(id)
  if (!text && !files.length && !extras.sources.length && !extras.quote) return
  saveDraft(draft, text.endsWith(typed) ? text : [text, typed].filter(part => part.trim()).join('\n\n'))
  keepExtras(draft, { ...joinedSources(extras, held), quote: held.quote ?? extras.quote, quoted: [...extras.quoted ?? [], ...held.quoted ?? []] })
  putBackFiles(draft, files)
  sayPutBack(id)
}

const AGAIN_MS = 1000
const asking = new Set<string>()
async function tendArrived(id: string): Promise<void> {
  if (asking.has(id)) return
  asking.add(id)
  await settleArrived(id).finally(() => asking.delete(id))
}

async function settleArrived(id: string): Promise<void> {
  if ((await sendingNow()).has(id)) return void setTimeout(tend, AGAIN_MS)
  const start = arrivedStart(id)
  if (!start) return
  const draft = replyDraftKey(id)
  await putBackOnce(inputOf(start).requestId, start.tried!.map(({ requestId }) => requestId), {
    put: () => {
      const now = arrivedStart(id)
      if (now) putBack(sessionById(getState(), id)!, now)
    },
    follow: () => { if (arrivedStart(id)) followPutBack(id) },
    stored: () => storedDraft(startKey(id)) === null && (storedDraft(draft) ?? '') === (getState().composerDrafts?.[draft] ?? ''),
  })
}

function arrivedStart(id: string): Start | null {
  const start = pendingOf(getState(), id)
  const session = sessionById(getState(), id)
  return session && start?.tried && isIdle(start) && !caughtUp(session, start) && start.tried.some(({ requestId }) => session.runs.some(run => run.requestId === requestId)) ? start : null
}

const isIdle = (start: Start): boolean => !!start.waitingForFirst || !!start.stopping || !!start.error || !!start.stoppedAt || isUnsent(start)

const watched = new Set<string>()
globalThis.document?.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'visible' || !watched.size) return
  watched.clear()
  update({})
})
function watchKept(id: string): void {
  watched.add(id)
  watchSending(id, busy => {
    setElsewhere(id, busy)
    if (!busy) watched.delete(id)
    update({})
  })
}
function inNewer(session: AgentSession, start: Start): boolean {
  const words = inputOf(start).message?.trim()
  return !!words && !!start.waitingForFirst && !start.tried?.some(({ requestId }) => session.runs.some(run => run.requestId === requestId))
    && session.activities.some(entry => isPersons(entry) && entry.body?.includes(words))
}
function tendKept(): void {
  const state = getState() as AppState | undefined
  if (!state) return
  for (const [id, waiting] of Object.entries<Start>(state.pendingWork ?? {})) {
    const session = sessionById(state, id)
    const replied = waiting.tried?.some(attempt => attempt.added)
    if (session && !replied && (waiting.sent || waiting.error) && caughtUp(session, waiting)) clearPending(id)
  }
  for (const [id, kept] of Object.entries(pendingStarts(state))) {
    const session = kept.tried && sessionById(state, id)
    if (session && inNewer(session, kept)) {
      if (kept.stopping) dropStop(id, kept.tried![0]!.requestId)
      clearPending(id)
    }
    else if (session && !caughtUp(session, kept) && isIdle(kept)) void tendArrived(id)
  }
  for (const [id, kept] of Object.entries(keptStarts(state))) {
    const session = sessionById(state, id)
    if (session && caughtUp(session, kept)) {
      update(forgetKept(id))
      toolTaken(inputOf(kept))
    }
    else if (!watched.has(id) && !state.pendingWork?.[id] && !state.stoppedWork?.[id]) {
      watchKept(id)
    }
  }
}
const asked = new Map<string, 'sending' | 'failed'>()
function tendStops(retryIssue?: string, accepted?: { sessionId: string; requestId: string; id: string; state: string }): void {
  const state = getState() as AppState | undefined
  if (!state) return
  for (const [id, stops] of keptStops(state)) {
    const session = sessionById(state, id)
    for (const kept of stops) {
      const match = typeof kept !== 'string' && accepted?.sessionId === id && kept.tried.includes(accepted.requestId) ? accepted : undefined
      const stop = typeof kept === 'string' ? kept : match?.requestId ?? kept.tried.find(request => session?.runs.some(run => run.requestId === request))
      if (!stop) continue
      const run = session?.runs.find(r => r.requestId === stop || r.id === session.activities.find(a => a.requestId === stop)?.runId) ?? match
      if (!run) continue
      const settle = () => {
        asked.delete(stop)
        dropStop(id, stop)
      }
      if (sentAgain(typeof kept === 'string' ? stop : kept.tried.at(-1)!) || !isLive(run) || run.state === 'stopping') settle()
      else if (!asked.has(stop) || (asked.get(stop) === 'failed' && typeof kept !== 'string' && kept.issueId === retryIssue && retryIssue !== undefined)) {
        asked.set(stop, 'sending')
        void send(id, () => hostedRuns()!.stop(run.id), stopFailure).then(settle, () => {
          if (asked.has(stop)) asked.set(stop, 'failed')
        })
      }
    }
  }
}
globalThis.addEventListener?.('online', () => {
  asked.clear()
  tendStops()
})
const isUpToDate = ({ remote }: AppState): boolean => !remote || remote.status === 'live'
const isKept = (id: string, requestId: string): boolean => {
  try {
    return !!storedDraft(olderKey(id, requestId))
  } catch {
    return false
  }
}
function tendWaiting(session: AgentSession, reply: ReturnType<typeof keptReplies>[number][1]): void {
  const { id } = session
  const { requestId } = reply
  const next = nextFor(session, requestId, { isSending: replyInFlight(session, getState().pendingReplies?.[id]), isStored: () => isKept(id, requestId) })
  if (next === 'waits') return
  if (next === 'send') followUp(id, reply.text, { quote: reply.quote, ...sentAgainWith(reply) })
  if (next === 'send' && unsentReply(id, requestId)?.reason !== 'waits') return
  forgetWaiting(requestId)
  settleReply(id, requestId, next === 'stopped' ? 'stopped' : null)
}
function tendReplies(): void {
  const state = getState() as AppState | undefined
  if (!state) return
  tendLine(state)
  tendEdits(state, readWaiting)
  for (const [id, reply] of keptReplies(state)) {
    const session = sessionById(state, id)
    if (session && arrived(session, reply)) {
      forgetReply(id, reply.requestId)
      toolTaken({ issueId: session.issue, requestId: reply.requestId, tool: reply.with?.tool })
    }
    else if (reply.reason === 'waits') {
      if (session && isUpToDate(state)) tendWaiting(session, reply)
    }
    else if (!watched.has(reply.requestId) && state.pendingReplies?.[id]?.requestId !== reply.requestId && !state.olderReplies?.[reply.requestId]) watchKept(reply.requestId)
  }
}
function tend(): void {
  tendKept()
  tendStops()
  tendReplies()
}
subscribe(tend)
tend()

export const canUseTools = (): boolean => hostedRuns() !== null
export const toolDraftKey = (issueId: string): DraftKey => `comment:${issueId}:tool`

type SentTool = { issueId?: string | null | undefined; requestId: string; tool?: WorkTool | null | undefined }

function sentDraft(issueId: string): { sentAs?: string } | null {
  try {
    return JSON.parse(getState().composerDrafts?.[toolDraftKey(issueId)] || 'null')
  } catch {
    return null
  }
}

function toolSent({ issueId, requestId, tool }: SentTool, before?: string): void {
  const draft = tool && issueId ? sentDraft(issueId) : null
  if (draft && (!before || draft.sentAs === before)) saveDraft(toolDraftKey(issueId!), JSON.stringify({ ...draft, sentAs: requestId, tried: true }))
}

function toolTaken({ issueId, requestId, tool }: SentTool): void {
  if (tool && issueId && sentDraft(issueId)?.sentAs === requestId) saveDraft(toolDraftKey(issueId), '')
}

type ToolAsk = { ask: string; files: unknown[]; sources: string[]; tool: WorkTool; touched: Touched | null }

const isBuild = ({ message, tool }: { message?: string | null | undefined; tool?: WorkTool | null | undefined }): boolean => !message && !tool

function startAgain([id, start]: [string, Start], next: StartInput): string {
  const before = inputOf(start)
  const samePlace = before.agent === next.agent && before.model === next.model && before.machineId === next.machineId
  const clicked: StartInput = before.pick?.chosen && next.pick ? { ...next, pick: { ...next.pick, chosen: true } } : next
  const asked = samePlace && sameWork({ pick: before.pick }, { pick: clicked.pick }) ? clicked : next
  const same = samePlace && sameWork(before, asked)
  const input = same ? before : asked
  const tried = same ? start.tried : [...(start.tried ?? []), { requestId: before.requestId, added: null }]
  if (same && tried?.length) { markSent(input.requestId); dropStop(id, input.requestId) }
  if (getState().stoppedWork?.[id]) update(restartStart(id, now()))
  setPending(id, () => ({ input, at: now(), error: null, ...(tried && { tried }) }))
  toolSent(input)
  void queue(id, input)
  return id
}

function followUpTool(session: AgentSession, { ask, files, sources, tool, touched }: ToolAsk): boolean {
  const again = keptReplies(getState()).find(([id, failed]) => id === session.id && !arrived(session, failed) && sameWork({ ...failed.with, message: failed.text, pick: startPick(failed.with?.touched) }, { message: ask, files, sources, tool, pick: startPick(touched) }))
  const requestId = again?.[1].requestId ?? newRequestId()
  if (!followUpRemote(session, ask, undefined, null, { tool, files, sources, touched, requestId })) return false
  toolSent({ issueId: session.issue, requestId, tool })
  return true
}

function startRemote({ includeIssueInputs, issue, ask, quote, project, document, agent, model, touched, sources, addedByHand, files, factory, tool }: RemoteStart): string | null {
  const s = getState()
  const computer = startComputer(s)
  if (computer?.status !== 'online') return null
  const existing = issue && sessionOfIssue(s, issue.id)
  if (existing) {
    if (!(tool ? followUpTool(existing, { ask: ask ?? '', files, sources, tool, touched }) : followUpRemote(existing, ask ?? '', undefined, null, { includeIssueInputs, files, sources, addedByHand, touched }))) return null
    delegate(issue, existing.id)
    return existing.id
  }
  const held = issue && (tool || isBuild({ message: ask, tool })) ? heldStart(s, issue.id, start => isBuild(inputOf(start)) || (!!tool && !!inputOf(start).tool)) : null
  const id = held?.[0] ?? uid('ses')
  const title = issue ? issue.title : titleOf(ask)
  const pick = startPick(touched)
  const input: StartInput = {
    requestId: newRequestId(), sessionId: id, issueId: issue?.id ?? null, documentId: document ?? null,
    projectId: issue ? issue.project ?? null : project ?? null, title, message: ask ?? null, ...(quote && { quote }),
    agent: agent ?? s.computer?.agent ?? 'claude', model: model ?? null, machineId: computer.id, sources, ...picked(sources, addedByHand),
    ...(files.length > 0 && { files }),
    ...(factory && { factory }),
    ...(tool && { tool }),
    ...(pick && { pick }),
  }
  if (touched && s.workView?.runWith) {
    pickUsed(NEW_WORK)
    update(({ workView: { runWith: _used, ...workView } }) => ({ workView }))
  }
  if (held) return startAgain(held, input)
  setPending(id, () => ({ input, at: now(), error: null }))
  toolSent(input)
  if (issue) delegate(issue, id)
  queue(id, input)
  return id
}

const answered = (id: string): void => updateInbox(list => list.map(n => (n.session === id && !n.read && n.outcome === 'waiting_input' ? { ...n, read: true } : n)))

export const isBusy = (session: AgentSession): boolean => isLive(latestRun(session)) || replyInFlight(session, getState().pendingReplies?.[session.id])

function keepInBox(id: string, { sources = [], addedByHand, files }: Picks & { sources: string[] | undefined; files: SentFile[] }): () => void {
  const box = replyDraftKey(id)
  const held = extrasOf(box)
  const added = sources.filter(source => !held.sources.includes(source))
  const marks = addedByHand?.filter(id => !held.addedByHand?.includes(id)) ?? []
  if (added.length || marks.length) keepExtras(box, joinedSources(held, { sources, addedByHand }))
  const drop = putBackFiles(box, files.map(({ fileId, name = 'File' }) => ({ fileId, name, size: 0, text: 'ok', lineCount: null, truncated: false })))
  return () => {
    drop()
    if (added.length || marks.length) {
      const current = extrasOf(box)
      const remaining = current.sources.filter(id => !added.includes(id))
      keepExtras(box, { sources: remaining, addedByHand: picked(remaining, current.addedByHand?.filter(id => !marks.includes(id))).addedByHand })
    }
  }
}

const ANSWERED: ReadonlySet<unknown> = new Set(['not_waiting', 'run_superseded'])

const withDocument = <T extends Picks & { sources?: string[] | undefined }>(brought: T, documentId: string | null, own: string | null): T =>
  documentId && documentId !== own ? { ...brought, ...joinedSources(brought, { sources: [documentId], addedByHand: [documentId] }) } : brought

function followUpRemote(session: AgentSession, text: string, documentId: string | null = session.document ?? null, quote: Quote = null, added: Added = {}): boolean {
  const run = latestRun(session)
  const own = goesOnByItself(session)
  const lines = !!text && !added.tool && takesLine(session)
  const isWaiting = isLive(run) || replyInFlight(session, getState().pendingReplies?.[session.id]) || isInLane(session.id)
  if (isWaiting && !lines && (!own || replyInFlight(session, getState().pendingReplies?.[session.id]))) return false
  if (own === 'working' && !text) return false
  const runs = hostedRuns()!
  const files = (added.files ?? []) as SentFile[]
  const brought = { sources: added.sources, ...picked(added.sources, added.addedByHand), files: files.map(({ fileId, name }) => ({ fileId, ...(name && { name }) })) }
  if (own === 'working' && !lines) {
    keepReply(session.id, { requestId: added.requestId ?? newRequestId(), text, quote, with: { documentId, quoted: added.quoted, past: run!.id, ...(added.tool && { tool: added.tool }), ...(added.touched && { touched: added.touched }), ...brought } }, added.instead)
    return true
  }
  const nameFiles = async (error: Failure) => {
    if (error?.code === 'edited_elsewhere') toast(error.message!)
    throw await namingFiles(error, files, sendAgain)
  }
  const s = getState()
  const record = run && s.agentRuns?.find(r => r.id === run.id)
  const computer = startComputer(s, record?.machine)
  const original = added.original && added.touched ? changeChoice(added.original, added.touched) : added.original
  const pick = original ? original.pick ?? null : changedPick(session, s, added.touched)
  const inputTo = (machineId: string, requestId: string): StartInput => {
    const input = followUpInput({ session: { ...session, model: modelFor(session, s), ...(original && { issue: original.issueId ?? null, project: original.projectId ?? null }) }, run, pick, requestId, documentId, message: text ? withQuote(quote, text) : null, quote, quoted: added.quoted, machineId: original?.machineId ?? original?.pick?.machine ?? machineId, ...brought, factory: added.factory, tool: added.tool })
    if (original?.agent) input.agent = original.agent
    if (original?.model !== undefined) input.model = original.model
    return input
  }
  const requestId = added.requestId ?? newRequestId()
  const replaced = added.insteadOf?.length ? { insteadOf: added.insteadOf } : null
  if (run?.state === 'waiting_input' && run.id !== added.past && text && !added.tool) {
    const answer = { ...answerInput({ requestId, text: withQuote(quote, text), quote, quoted: added.quoted, ...(replaced ? withDocument(brought, documentId, session.document) : brought) }), ...replaced, ...(pick && !record?.work && { pick }) }
    const inTurn = (error: Failure) => {
      if (!replaced || computer?.status !== 'online' || !ANSWERED.has(error?.code)) throw error
      return { ...inputTo(computer.id, requestId), waits: true as const, ...replaced }
    }
    const sends = { documentId, sources: added.sources }
    sendReply(session.id, { requestId, text, quote, with: { documentId, answers: run.id, quoted: added.quoted, ...replaced, ...(replaced && original && { original }), ...brought } }, trip => afterSave(sends, session, () => runs.answer(run.id, answer), trip)().catch(error => { const next = inTurn(error); return afterSave(sends, session, () => runs.start(next), trip)() }).then(given => { answered(session.id); return given }).catch(nameFiles), added.instead)
    return true
  }
  if (!text && !session.issue && !documentId) return false
  if (computer?.status !== 'online') return canStartWork()
  const input = inputTo(computer.id, requestId)
  const { duringRun, after, flight } = lines ? sentDuring(session.id, run, flightOf(session)) : {}
  const carried = { duringRun: added.duringRun === undefined ? duringRun ?? null : added.duringRun, ...(original && { original }), documentId, quoted: added.quoted, past: added.past ?? run?.id, ...replaced, ...(added.tool && { tool: added.tool }), ...(!original && added.touched && { touched: added.touched }), ...(added.later && { later: added.later }), ...brought }
  const sent = { ...input, ...(lines && { waits: true as const }), ...(!added.later && lines && takesNow(session, s) && { now: true as const }), ...(lines && replaced) }
  const ready = flight && added.duringRun === undefined ? flight.then(id => { if (id) carried.duringRun = id }) : after
  if (text) sendReply(session.id, { requestId: input.requestId, text, quote, with: carried }, trip => afterSave(input, session, () => runs.start({ ...sent, ...(lines && carried.duringRun && { duringRun: carried.duringRun }) }), trip, ready)().then(sent => { toolTaken(input); return sent }).catch(nameFiles), added.instead, lines && isWaiting)
  else {
    const taken = added.includeIssueInputs ? null : keepInBox(session.id, brought)
    void queue(session.id, input).then(sent => { if (sent) taken?.() })
  }
  return true
}

export function startWork(start: WorkStart = {}): string | null {
  const { issue: issueId = null, prompt, quote, project = null, document = null, agent, model = null, touched = null, sources = [], addedByHand, files = [], connection = null, parent = null, factory = null, tool = null, toolDraft } = start
  const s = getState()
  const issue = issueId ? s.issues.find(i => i.id === issueId) : null
  if (issueId && (!issue || !agentIssue(s, issue))) return null
  const team = issue?.team ?? s.projects.find(p => p.id === project)?.team
  if (!canAssign(s, team)) return null
  const ask = prompt?.trim() || undefined
  if (tool && !canUseTools()) return null
  if (issue && toolDraft) saveDraft(toolDraftKey(issue.id), toolDraft)
  if (hostedRuns()) return issue || ask ? startRemote({ issue, ask, quote, project, document, agent, model, touched, includeIssueInputs: start.includeIssueInputs, ...issueInputs(s, start), addedByHand, factory, tool }) : null
  let session = issue && sessionOfIssue(s, issue.id)
  if (!session) {
    if (!issue && !ask) return null
    session = createSession({
      id: uid('ses'), issue: issue?.id ?? null, document, project: issue ? issue.project ?? null : project,
      title: issue ? issue.title : titleOf(ask), creator: s.session.me, agent: agent ?? s.computer?.agent ?? 'claude', sources, now: now(),
      folder: (issue ? issue.id : 'work') + '-' + Date.now().toString(36),
    })
    if (parent) session = { ...session, parent }
    write(list => [session!, ...list])
  } else if (document && session.document !== document) {
    change(session.id, x => ({ ...x, document }))
  }
  if (issue) delegate(issue, session.id)
  const attach = { files: files as string[], connection: s.connections.find(c => c.id === connection && c.status === 'connected')?.id }
  if (!isLive(latestRun(session))) begin(session.id, { ask, attach, agent })
  return session.id
}

function clearDraftIf(id: string, text: string): void {
  const key = replyDraftKey(id)
  if ((getState().composerDrafts?.[key] ?? '').trim() !== text) return
  saveDraft(key, '')
  keepExtras(key, { quoted: undefined })
}

const insteadOfBox = (id: string, text: string): string[] | undefined => ((getState().composerDrafts?.[replyDraftKey(id)] ?? '').trim() === text ? extrasOf(replyDraftKey(id)).insteadOf : undefined)

export function followUp(id: string, text: string, { documentId, quote = null, sources, addedByHand, files, requestId, factory = null, tool = null, touched = null, past, later, instead, preview, original, duringRun, quoted = requestId || instead ? undefined : extrasOf(replyDraftKey(id), text.trim()).quoted, insteadOf = requestId || instead ? undefined : insteadOfBox(id, text.trim()) }: FollowUpOptions = {}): boolean {
  const session = sessionById(getState(), id)
  const ask = text.trim()
  if (!session && hostedRuns() && unsentStart(id) && ask) {
    const reply = { text: ask, quote, quoted, sources, ...picked(sources, addedByHand), files }
    const first = inputOf(pendingOf(getState(), id)!)
    const refused = tooMuch(first, withReplyAdded(first, reply, newRequestId()))
    if (refused) {
      toast(refused, { tone: 'error', replaceKey: 'reply-too-much' })
      return false
    }
    void retryStart(id, reply)
    clearDraftIf(id, ask)
    return true
  }
  if (!session || !ask) return false
  if (hostedRuns()) {
    const box = replyDraftKey(id)
    const edit = !requestId && !instead && insteadOf?.length ? extrasOf(box) : undefined
    if (edit && preview?.problem) {
      preview.retry?.()
      toast(preview.problem)
      return false
    }
    const choice = original ?? (edit && (preview?.original ?? edit.original))
    const target = choice ? choice.documentId ?? null : documentId === undefined ? session.document ?? null : documentId
    return followUpRemote(session, ask, target, quote, { original: choice, duringRun, quoted, sources: sources ?? edit?.sources ?? [], addedByHand: addedByHand ?? edit?.addedByHand, files: files ?? (edit ? savedFiles(getState().composerDrafts?.[filesKey(box)] ?? '') : []), requestId, factory, tool, touched, past, later, instead, insteadOf })
  }
  if (isLive(latestRun(session))) return false
  Promise.resolve(begin(id, { ask: withQuote(quote, ask) })).then(() => clearDraftIf(id, ask), () => {})
  return true
}

export function tryAgain(id: string, reply: NonNullable<ReturnType<typeof unsentReply>>): boolean {
  const session = sessionById(getState(), id)
  const busy = !!session && isBusy(session)
  const waits = busy && takesLine(session)
  if (busy && !waits && !goesOnByItself(session)) return false
  if (!waits && !reply.with?.duringRun && retryReply(id, reply.requestId)) return true
  followUp(id, reply.text, { quote: reply.quote, ...sentAgainWith(reply), duringRun: undefined })
  return true
}

const rerunning = (id: string, rerun: { from: string; at: string } | null): void => update(s => ({ rerunning: { ...s.rerunning, [id]: rerun } }))
const refuse = (id: string, run: string, error?: Failure): void => update(s => ({
  refusedRuns: { ...s.refusedRuns, [id]: error ? { run, text: failure(error), code: error.code } : null },
}))

const markOf = (source: string) => {
  const agent = accountsOf(getState()).find(one => one.source === source)?.agent
  return agent ? byHand(agent) : {}
}

export function runAgain(id: string, source: string | null = null, machine: string | null = null, account?: string) {
  const runs = hostedRuns()
  if (!runs) return begin(id)
  if (unsentStart(id)) return retryStart(id, undefined, source)
  const session = sessionById(getState(), id)!
  const run = latestRun(session)
  const moves = source !== null && run?.state === 'queued'
  if (!run || (isLive(run) && !moves) || getState().rerunning?.[id]?.from === run.id) return
  refuse(id, run.id)
  if (!moves) rerunning(id, { from: run.id, at: now() })
  return send(id, afterSave({}, session, () => runs.rerun(run.id, { requestId: newRequestId(), ...(source && { pick: { ...pickOf({ source, account }, { source, account }), ...(machine && { machine }), ...markOf(source) } }), ...(moves && { ifWaiting: true }) })), error => {
    rerunning(id, null)
    if (error?.code === 'already_started') toast('This has already started', { tone: 'error' })
    else refuse(id, run.id, error ?? {})
    return false
  })
}

export const canMove = (): boolean => !!hostedRuns()?.move
export const moveWork = async (run: string, pick: SourcePick): Promise<unknown> => hostedRuns()?.move?.(run, { ...pick, ...markOf(pick.source ?? '') })
export const cancelMove = async (run: string, moveId?: string): Promise<unknown> => hostedRuns()?.cancelMove?.(run, moveId)

const changeOwn: typeof change = (id, fn) => { if (isOwnChat(sessionById(getState(), id))) change(id, fn) }

export function setSessionModel(id: string, model: string, preview?: EditPreview): void {
  const box = replyDraftKey(id)
  const original = preview?.original ?? extrasOf(box).original
  const agent = original?.pick?.agent ?? original?.agent ?? sessionById(getState(), id)?.agent
  if (original && agent) return keepExtras(box, { original: changeChoice(original, { agent, model, usualModel: false }) })
  changeOwn(id, s => ({ ...s, model }))
}

const seenOnReturn = new Set<string>()
globalThis.document?.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'visible') return
  const ids = [...seenOnReturn]
  seenOnReturn.clear()
  ids.forEach(markSeen)
})

export function markSeen(id: string): void {
  if (globalThis.document?.visibilityState === 'hidden') {
    seenOnReturn.add(id)
    return
  }
  const session = sessionById(getState(), id)
  const at = session?.activities.at(-1)?.at
  if (at && !((session!.seenAt ?? '') >= at)) changeOwn(id, s => ({ ...s, seenAt: at }))
}

type Say = (said: string) => unknown
const sayStop: Say = said => toast(said, said === STOP_FAILED ? { tone: 'error', replaceKey: 'stop-failed' } : {})

function stopFailure(error: unknown, say = sayStop): never {
  say(STOP_FAILED)
  throw error
}

function stopPending(id: string, pending: PendingStart, say: Say): Promise<void> {
  const started = starts.get(id)
  starts.delete(id)
  update(stopStart(id))
  const ended = () => update(stoppedStart(id, now()))
  const trip = trips.get(id)
  if (trip && !trip.left) {
    trip.cancel()
    return Promise.resolve(ended())
  }
  if (!started || pending.error) return Promise.resolve(ended())
  return started.then(run => (run as RunReply)?.id ? send(id, () => hostedRuns()!.stop((run as RunReply).id!), rethrow) : { state: 'stopped' }).then(run => {
    if ((run as RunReply)?.state !== 'stopping') ended()
  }, error => {
    update(unstopStart(id, pending))
    starts.set(id, started)
    return stopFailure(error, say)
  })
}

function stopElsewhere(say: Say): Promise<never> {
  const said = 'This message is being sent in another tab. Stop it there.'
  say(said)
  return Promise.reject(new Error(said))
}

async function stopReply(id: string, say: Say): Promise<void> {
  const { run } = (await haltReply(id)) ?? {}
  if ((run as RunReply | undefined)?.waiting) return stopRun(id, say)
  const runId = (run as RunReply | undefined)?.id
  if (runId) await send(id, () => hostedRuns()!.stop(runId), error => { unhaltReply(id); return stopFailure(error, say) })
}

export function stopRun(id: string, say = sayStop): Promise<void> {
  const start = pendingOf(getState(), id)
  const pending = getState().pendingWork?.[id]
  const sendingEdit = pending && !pending.error && !pending.sent && trips.get(id)?.left
  if (start?.tried?.length && (start.waitingForFirst || sendingEdit)) {
    const tried = start.tried.map(attempt => attempt.requestId)
    if (!start.waitingForFirst) tried.push(inputOf(start).requestId)
    unmarkSent(tried.at(-1)!)
    addStop(id, { tried, issueId: inputOf(start).issueId })
    if (start.waitingForFirst) {
      saveDraft(startKey(id), keptStart(start.input, start.at!, start.tried, true, true))
      setPending(id, () => undefined)
    } else setPending(id, current => current && { ...current, stopping: true })
    return Promise.resolve()
  }
  const stored = sessionById(getState(), id)
  if (pending && !(stored && caughtUp(stored, pending))) return stopPending(id, pending, say)
  if (!stored && start?.elsewhere) return stopElsewhere(say)
  const flight = stored && flightOf(stored)
  if (flight) return stopInChat(id, flight, () => stopReply(id, say))
  if (stored && !isLive(latestRun(stored)) && keptReplies(getState()).some(([kept, reply]) => kept === id && elsewhereNow().has(reply.requestId))) return stopElsewhere(say)
  const runs = hostedRuns()
  if (!runs) {
    return runner.stop(id).then(() => {
      if (failedStops.delete(id)) stopFailure(new Error(STOP_FAILED), say)
    })
  }
  const session = sessionById(getState(), id)
  const run = session && latestRun(session)
  if (!run || !isStoppable(run, getState())) return Promise.resolve()
  return stopInChat(id, run.id, () => send(id, () => runs.stop(run.id), error => stopFailure(error, say)))
}

export const stopWork = (id: string): Promise<void> => stopRun(id).catch(() => {})

function stoppingOn(issueId: string): string[] {
  const state = getState()
  return keptStops(state).flatMap(([id, stops]) => stops.some(stop =>
    typeof stop !== 'string' && stop.issueId === issueId && (pendingOf(state, id)?.stopping ||
      sessionById(state, id)?.runs.some(run => isLive(run) && run.requestId && stop.tried.includes(run.requestId)))
  ) ? [id] : [])
}
export const workOnIssue = (issueId: string): string[] => [...new Set([...goingOn(getState(), issueId), ...stoppingOn(issueId)])]

const STOP_ANSWER_MS = 15_000

export async function stopIssueWork(issueId: string): Promise<void> {
  let said = STOP_FAILED
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<never>((_, reject) => { timer = setTimeout(reject, STOP_ANSWER_MS) })
  let unsubscribe: (() => void) | undefined
  try {
    const owed = stoppingOn(issueId)
    if (owed.length) tendStops(issueId)
    const stops = workOnIssue(issueId).filter(id => !owed.includes(id)).map(id => stopRun(id, text => { said = text }))
    if (stoppingOn(issueId).length) stops.push(new Promise<void>(resolve => {
      unsubscribe = subscribe(() => { if (!stoppingOn(issueId).length) resolve() })
    }))
    await Promise.race([Promise.all(stops), late])
  } catch {
    throw new Error(said)
  } finally {
    unsubscribe?.()
    clearTimeout(timer)
  }
}

export function undelegate(issueId: string): void {
  const session = sessionOfIssue(getState(), issueId)
  if (session) stopWork(session.id)
  patch('issues', issueId, { delegate: null })
}

export const sessionFiles = (session: Parameters<typeof folderOf>[0]) => transport.files(folderOf(session))
export const readSessionFile = (session: Parameters<typeof folderOf>[0], name: string) => transport.readFile(folderOf(session), name)
