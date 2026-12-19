import { getState, patch, update, uid } from '../../lib/store.js'
import { statusLabel, toast } from '../../design-system'
import { agentDocument, agentIssue, canAssign } from './access.js'
import { addActivity, createSession, folderOf, isLive, latestRun, projectBrief, promptActivity, responseOf, sourcesBrief } from '../../lib/agent/agentSession.js'
import { STOP_FAILED, createRunner } from './agentRunner.js'
import { transport } from '../../lib/agent/agentTransport.js'
import { AGENTS, agentChoice, chosenComputer, computersOf } from '../../lib/agent/computer.js'
import { clock, updateInbox } from './runs.js'
import { nowIso } from '../../lib/feed.js'
import { api, flushDocument, newRequestId } from '../../lib/remote/index.js'
import { actions } from '../../shell/actions.js'
import { clearStart, pendingOf, pendingStarts, setStart, stopStart, stoppedStart, unstopStart } from './pendingWork.js'
import { blockLines } from '../workspace/documents/documentBlocks.js'
import { flushOpenEdits } from '../workspace/documents/index.js'
import { replyDraftKey, replyInFlight, scriptedRuns, sendReply } from './replies.js'
import { saveDraft } from './drafts.js'
export { buildInputs, workSources } from './buildInputs.js'
import { promptTitle, withQuote } from './quote.js'
import { followUpInput } from './followUpInput.js'
import { available } from '../../lib/available.js'

const read = () => getState().agentSessions
const write = fn => update(s => ({ agentSessions: fn(s.agentSessions) }))
const change = (id, fn) => write(list => list.map(s => s.id === id ? fn(s) : s))
const now = () => new Date().toISOString()

export const sessionById = (state, id) => state.agentSessions.find(s => s.id === id)
export const sessionOfIssue = (state, issueId) => state.agentSessions.find(s => s.issue === issueId)

function request(session) {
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

const failedStops = new Set()
const stopFailed = id => {
  failedStops.add(id)
  toast(STOP_FAILED, { tone: 'error', replaceKey: 'stop-failed' })
}

export const runner = createRunner({ transport, read, write, request, settled, stopFailed })

function settled(id, runId) {
  const session = sessionById(getState(), id)
  const run = session?.runs.find(r => r.id === runId)
  if (!run) return
  if (session.snooze === 'attention') change(id, x => ({ ...x, snooze: null }))
  const response = responseOf(session, runId)
  if (session.issue && response) {
    feed(session.issue, { id: uid('act'), kind: 'comment', who: 'legan', text: response.body, time: clock(), at: nowIso(), replies: [], attach: [], session: id })
  }
  if (run.state === 'done') notify(session, 'complete')
  if (run.state === 'failed') notify(session, 'error')
}

const LINES = { complete: 'Legan finished working on this', error: 'Legan couldn’t finish', awaitingInput: 'Legan needs your input' }
const SETTING = { complete: 'draftReady', error: 'agentInput', awaitingInput: 'agentInput' }

function notify(session, kind) {
  const s = getState()
  if (!session.issue || s.settings.notifications?.[SETTING[kind]] === false) return
  updateInbox(list => [{
    id: uid('n'), issue: session.issue, who: 'legan', kind: 'agent', session: session.id, line: LINES[kind],
    time: clock().replace(/\s?[AP]M/, ''), read: false, archived: false, snoozed: null,
  }, ...list])
}

const feed = (issueId, ...entries) => update(s => ({ activity: { ...s.activity, [issueId]: [...(s.activity[issueId] || []), ...entries] } }))

const STARTED = 'in-progress'
const UNSTARTED = ['triage', 'backlog', 'todo']

function delegate(issue, sessionId) {
  const s = getState()
  const changes = {
    ...(issue.delegate !== 'legan' && { delegate: 'legan' }),
    ...(!issue.assignee && { assignee: s.session.me }),
    ...(UNSTARTED.includes(issue.status) && { status: STARTED }),
  }
  if (Object.keys(changes).length) patch('issues', issue.id, changes)
  const entries = (s.activity[issue.id] || []).some(a => a.kind === 'session' && a.session === sessionId) ? [] : [
    ...(changes.status ? [{ id: uid('act'), kind: 'event', who: 'legan', text: `changed status to ${statusLabel(STARTED)}`, time: clock(), at: nowIso() }] : []),
    { id: uid('act'), kind: 'session', who: 'legan', session: sessionId, time: clock(), at: nowIso() },
  ]
  if (entries.length) feed(issue.id, ...entries)
}

export const COMPUTER_LINK = '/settings/agents/computer'

async function computerNow() {
  if (!available('localRunner')) return null
  const info = await transport.probe()
  const c = getState().computer ?? {}
  if (!info.available) return c.status === 'online' ? c : null
  const agents = Object.fromEntries(info.agents.map(a => [a.id, { ...c.agents?.[a.id], version: a.version, state: a.available ? a.problem ?? 'ready' : 'missing' }]))
  return { ...c, agents }
}

const CONNECT = {
  link: { label: 'Connect this computer', to: COMPUTER_LINK },
  body: 'Connect this computer to let Legan work. Legan runs Claude Code or Codex on your computer, and your files stay there.',
}
const ENABLE = {
  link: { label: 'Open This computer', to: COMPUTER_LINK },
  body: 'No agent on this computer can run this yet. Turn on Claude Code or Codex in This computer, or fix the one that has a problem.',
}

async function begin(id, { ask, attach, agent } = {}) {
  const asked = sessionById(getState(), id)
  if (asked) flushOpenEdits([asked.document, ...(asked.sources ?? [])])
  const computer = await computerNow()
  let session = sessionById(getState(), id)
  if (!session) return null
  const choice = computer && agentChoice(computer, agent ?? session.agent)
  const model = AGENTS[choice?.agent]?.models.some(m => m.value === session.model) ? session.model : choice?.model
  if (choice) return runner.start(id, { ask, attach, agent: choice.agent, model })
  const at = now()
  if (ask) session = addActivity(session, promptActivity(uid('act'), at, ask, attach))
  const question = computer ? ENABLE : CONNECT
  const last = session.activities.at(-1)
  if (last?.type === 'elicitation' && last.body === question.body) return change(id, () => session)
  session = addActivity(session, { id: uid('act'), at, type: 'elicitation', ...question })
  change(id, () => session)
  notify(session, 'awaitingInput')
  return null
}

const titleOf = promptTitle

export const workComputer = (state = getState()) => chosenComputer(state.computer, computersOf(state).list)

export function canStartWork() {
  if (available('localRunner')) return true
  const computer = workComputer()
  if (computer?.status === 'online') return true
  toast(computer ? `“${computer.name}” is offline. Turn it on, or add another computer.` : 'Connect a computer so Legan can do this work.', {
    tone: 'error', replaceKey: 'need-computer', action: 'Add computer', onAction: () => actions.addComputer?.(),
  })
  return false
}

function failure(error) {
  if (error?.network) return 'Legan can’t be reached. Check your connection and try again.'
  if (error?.code === 'invalid_request' || !error?.message) return 'Legan couldn’t start this work.'
  return error.message
}
const setPending = (id, fn) => update(setStart('pendingWork', id, fn))

export const hostedRuns = () => scriptedRuns() ?? (available('localRunner') ? null : api().runs)

function unsent(id, error) {
  if (getState().pendingWork?.[id]) setPending(id, p => ({ ...p, error: failure(error) }))
  else if (!getState().stoppedWork?.[id]) toast(failure(error), { tone: 'error' })
  return false
}

function send(id, call, failed = error => unsent(id, error)) {
  return call().then(
    result => {
      setPending(id, p => p && { ...p, sent: true, error: null })
      return result ?? true
    },
    failed,
  )
}

const rethrow = error => { throw error }

let scriptedSaves = null
export const scriptSaves = fn => { scriptedSaves = fn }

const unsaved = (doc, message) => Object.assign(new Error(message), { code: 'document_unsaved', documentId: doc.id })
const named = doc => `“${doc.title?.trim() || 'Untitled'}”`

export function saveForRun(ids) {
  const wanted = [...new Set(ids.filter(Boolean))]
  flushOpenEdits(wanted)
  const docs = wanted.map(id => getState().documents.find(d => d.id === id)).filter(Boolean)
  return Promise.all(docs.map(doc => Promise.resolve().then(() => (scriptedSaves ?? flushDocument)(doc.id)).then(
    result => { if (result?.status === 'conflict') throw unsaved(doc, `Your edits to ${named(doc)} were kept as version ${result.version?.n ?? 'a new version'}.`) },
    error => { throw error?.network ? error : unsaved(doc, `Your edits to ${named(doc)} weren’t saved.`) },
  ))).then(() => undefined)
}

const documentsOf = input => [input.documentId, ...(input.sources ?? [])]
const afterSave = (ids, call) => () => saveForRun(ids).then(call)

const starts = new Map()
function queue(id, input) {
  starts.set(id, send(id, afterSave(documentsOf(input), () => hostedRuns().start(input))))
}

export function retryStart(id, message) {
  const pending = getState().pendingWork?.[id]
  if (!pending) return
  const input = message && message !== pending.input.message ? { ...pending.input, message, requestId: newRequestId() } : pending.input
  setPending(id, p => ({ ...p, input, error: null }))
  return queue(id, input)
}

export { pendingOf, pendingStarts }
export { runModel } from './runModel.js'

export function pendingSession(id, { input, at, error, sent = false, stopping, stoppedAt }) {
  const runId = id + '-start'
  const request = input.requestId ? { requestId: input.requestId } : {}
  const asked = input.message ? [{ id: id + '-ask', ...request, runId, at, type: 'prompt', body: input.message }] : []
  const failed = error ? [{ id: id + '-error', at, type: 'error', title: 'Legan couldn’t start', body: error, retry: () => retryStart(id) }] : []
  const stopped = stoppedAt ? [{ id: id + '-end', runId, at: stoppedAt, type: 'response', signal: 'stop', body: 'You stopped this run.' }] : []
  const state = stoppedAt ? 'stopped' : stopping ? 'stopping' : error ? 'failed' : 'queued'
  return {
    id, title: input.title, issue: input.issueId, document: input.documentId, project: input.projectId, agent: input.agent,
    sources: input.sources ?? [], createdAt: at, plan: null, activities: [...asked, ...failed, ...stopped],
    runs: [{
      id: runId, ...request, state, agent: input.agent, ...(input.model && { model: input.model }), startedAt: at,
      ...(state === 'queued' && !sent && { sending: true }), ...(input.machineId && { requestedMachine: input.machineId }), ...(stoppedAt && { endedAt: stoppedAt }),
    }],
  }
}

export function clearPending(id) {
  starts.delete(id)
  update(clearStart(id))
}

export const caughtUp = (session, pending) => !pending?.input.requestId || session.runs.some(r => r.requestId === pending.input.requestId)

function startRemote({ issue, ask, project, document, agent, model, sources, files }) {
  const s = getState()
  const computer = workComputer(s)
  if (computer?.status !== 'online') return null
  const existing = issue && sessionOfIssue(s, issue.id)
  if (existing) {
    delegate(issue, existing.id)
    followUpRemote(existing, ask ?? '')
    return existing.id
  }
  const id = uid('ses')
  const title = issue ? issue.title : titleOf(ask)
  const input = {
    requestId: newRequestId(), sessionId: id, issueId: issue?.id ?? null, documentId: document ?? null,
    projectId: issue ? issue.project ?? null : project ?? null, title, message: ask ?? null,
    agent: agent ?? s.computer?.agent ?? 'claude', model: model ?? null, machineId: computer.id, sources,
    ...(files.length > 0 && { files }),
  }
  setPending(id, () => ({ input, at: now(), error: null }))
  if (issue) delegate(issue, id)
  queue(id, input)
  return id
}

const answered = id => updateInbox(list => list.map(n => (n.session === id && !n.read && n.outcome === 'waiting_input' ? { ...n, read: true } : n)))

function followUpRemote(session, text, documentId = session.document ?? null, quote = null, added = {}) {
  const run = latestRun(session)
  if (isLive(run) || replyInFlight(session, getState().pendingReplies?.[session.id])) return false
  const runs = hostedRuns()
  if (run?.state === 'waiting_input' && text) {
    const requestId = newRequestId()
    sendReply(session.id, { requestId, text, quote }, afterSave([documentId, ...(session.sources ?? [])], () => runs.answer(run.id, { requestId, text: withQuote(quote, text) }).then(answer => { answered(session.id); return answer })))
    return true
  }
  const s = getState()
  const ranOn = run && s.agentRuns?.find(r => r.id === run.id)?.machine
  const computer = computersOf(s).list.find(c => c.id === ranOn && c.status === 'online') ?? workComputer(s)
  if (!text && !session.issue && !documentId) return false
  if (computer?.status !== 'online') return canStartWork()
  const input = followUpInput({ session, run, requestId: newRequestId(), documentId, message: text ? withQuote(quote, text) : null, machineId: computer.id, sources: added.sources, files: added.files })
  if (text) sendReply(session.id, { requestId: input.requestId, text, quote }, afterSave(documentsOf(input), () => runs.start(input)))
  else queue(session.id, input)
  return true
}

export function startWork({ issue: issueId = null, prompt, project = null, document = null, agent, model = null, sources = [], files = [], connection = null, parent = null } = {}) {
  const s = getState()
  const issue = issueId ? s.issues.find(i => i.id === issueId) : null
  if (issueId && (!issue || !agentIssue(s, issue))) return null
  const team = issue?.team ?? s.projects.find(p => p.id === project)?.team
  if (!canAssign(s, team)) return null
  const ask = prompt?.trim() || undefined
  if (!available('localRunner')) return issue || ask ? startRemote({ issue, ask, project, document, agent, model, sources, files }) : null
  let session = issue && sessionOfIssue(s, issue.id)
  if (!session) {
    if (!issue && !ask) return null
    session = createSession({
      id: uid('ses'), issue: issue?.id ?? null, document, project: issue ? issue.project ?? null : project,
      title: issue ? issue.title : titleOf(ask), creator: s.session.me, agent: agent ?? s.computer?.agent ?? 'claude', sources, now: now(),
      folder: (issue ? issue.id : 'work') + '-' + Date.now().toString(36),
    })
    if (parent) session = { ...session, parent }
    write(list => [session, ...list])
  } else if (document && session.document !== document) {
    change(session.id, x => ({ ...x, document }))
  }
  if (issue) delegate(issue, session.id)
  const attach = { files, connection: s.connections.find(c => c.id === connection && c.status === 'connected')?.id }
  if (!isLive(latestRun(session))) begin(session.id, { ask, attach, agent })
  return session.id
}

function clearDraftIf(id, text) {
  const key = replyDraftKey(id)
  if ((getState().composerDrafts?.[key] ?? '').trim() === text) saveDraft(key, '')
}

export function followUp(id, text, { documentId, quote = null, sources = [], files = [] } = {}) {
  const session = sessionById(getState(), id)
  const ask = text.trim()
  if (!session && hostedRuns() && getState().pendingWork?.[id]?.error && ask) {
    retryStart(id, ask).then(sent => { if (sent) clearDraftIf(id, ask) })
    return true
  }
  if (!session || !ask) return false
  if (hostedRuns()) return followUpRemote(session, ask, documentId === undefined ? session.document ?? null : documentId, quote, { sources, files })
  if (isLive(latestRun(session))) return false
  Promise.resolve(begin(id, { ask: withQuote(quote, ask) })).then(() => clearDraftIf(id, ask), () => {})
  return true
}

const rerunning = (id, rerun) => update(s => ({ rerunning: { ...s.rerunning, [id]: rerun } }))
const refuse = (id, reason) => update(s => ({ refusedRuns: { ...s.refusedRuns, [id]: reason } }))

export function runAgain(id) {
  const runs = hostedRuns()
  if (!runs) return begin(id)
  if (getState().pendingWork?.[id]?.error) return retryStart(id)
  const session = sessionById(getState(), id)
  const run = latestRun(session)
  if (!run || isLive(run) || getState().rerunning?.[id]?.from === run.id) return
  refuse(id, null)
  rerunning(id, { from: run.id, at: now() })
  return send(id, afterSave([session.document, ...(session.sources ?? [])], () => runs.rerun(run.id, { requestId: newRequestId() })), error => { rerunning(id, null); refuse(id, failure(error)); return false })
}

export const setSessionModel = (id, model) => change(id, s => ({ ...s, model }))

export function markSeen(id) {
  const session = sessionById(getState(), id)
  const at = session?.activities.at(-1)?.at
  if (at && !(session.seenAt >= at)) change(id, s => ({ ...s, seenAt: at }))
}

function stopFailure(error) {
  toast(STOP_FAILED, { tone: 'error', replaceKey: 'stop-failed' })
  throw error
}

function stopPending(id, pending) {
  const started = starts.get(id)
  starts.delete(id)
  update(stopStart(id))
  const ended = () => update(stoppedStart(id, now()))
  if (!started || pending.error) return Promise.resolve(ended())
  return started.then(run => run?.id ? send(id, () => hostedRuns().stop(run.id), rethrow) : { state: 'stopped' }).then(run => {
    if (run?.state !== 'stopping') ended()
  }, error => {
    update(unstopStart(id, pending))
    starts.set(id, started)
    return stopFailure(error)
  })
}

export function stopRun(id) {
  const pending = getState().pendingWork?.[id]
  const stored = sessionById(getState(), id)
  if (pending && !(stored && caughtUp(stored, pending))) return stopPending(id, pending)
  const runs = hostedRuns()
  if (!runs) {
    return runner.stop(id).then(() => {
      if (failedStops.delete(id)) throw new Error(STOP_FAILED)
    })
  }
  const session = sessionById(getState(), id)
  const run = session && latestRun(session)
  if (!isLive(run) || run.state === 'stopping') return Promise.resolve()
  return send(id, () => runs.stop(run.id), stopFailure).then(() => {})
}

export const stopWork = id => stopRun(id).catch(() => {})

export function undelegate(issueId) {
  const session = sessionOfIssue(getState(), issueId)
  if (session) stopWork(session.id)
  patch('issues', issueId, { delegate: null })
}

export const sessionFiles = session => transport.files(folderOf(session))
export const readSessionFile = (session, name) => transport.readFile(folderOf(session), name)
