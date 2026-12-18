import { getState, patch, update, uid } from '../../lib/store.js'
import { statusLabel, toast } from '../../design-system'
import { agentDocument, agentIssue, canAssign } from './access.js'
import { addActivity, createSession, folderOf, isLive, latestRun, projectBrief, promptActivity, responseOf, sourcesBrief } from '../../lib/agent/agentSession.js'
import { createRunner } from './agentRunner.js'
import { transport } from '../../lib/agent/agentTransport.js'
import { AGENTS, agentChoice, chosenComputer, computersOf } from '../../lib/agent/computer.js'
import { clock, updateInbox } from './runs.js'
import { nowIso } from '../../lib/feed.js'
import { api, newRequestId } from '../../lib/remote/index.js'
import { actions } from '../../shell/actions.js'
import { blockLines } from '../workspace/documents/documentBlocks.js'
import { replyDraftKey, replyInFlight, scriptedRuns, sendReply } from './replies.js'
import { saveDraft } from './drafts.js'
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

export const runner = createRunner({ transport, read, write, request, settled })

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

const titleOf = text => {
  const line = text.split('\n')[0].trim().replace(/\s+/g, ' ')
  return line.length > 60 ? line.slice(0, 59).trimEnd() + '…' : line
}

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
const setPending = (id, fn) => update(s => {
  const next = { ...s.pendingWork }
  const value = fn(next[id])
  if (value) next[id] = value
  else delete next[id]
  return { pendingWork: next }
})

const hostedRuns = () => scriptedRuns() ?? (available('localRunner') ? null : api().runs)

function send(id, call) {
  return call().then(
    () => {
      setPending(id, p => p && { ...p, sent: true, error: null })
      return true
    },
    error => {
      if (getState().pendingWork?.[id]) setPending(id, p => ({ ...p, error: failure(error) }))
      else toast(failure(error), { tone: 'error' })
      return false
    },
  )
}

const queue = (id, input) => send(id, () => hostedRuns().start(input))

export function retryStart(id, message) {
  const pending = getState().pendingWork?.[id]
  if (!pending) return
  const input = message && message !== pending.input.message ? { ...pending.input, message, requestId: newRequestId() } : pending.input
  setPending(id, p => ({ ...p, input, error: null }))
  return queue(id, input)
}

export function pendingSession(id, { input, at, error, sent = false }) {
  const request = input.requestId ? { requestId: input.requestId } : {}
  const asked = input.message ? [{ id: id + '-ask', ...request, runId: id + '-start', at, type: 'prompt', body: input.message }] : []
  const failed = error ? [{ id: id + '-error', at, type: 'error', title: 'Legan couldn’t start', body: error, retry: () => retryStart(id) }] : []
  return {
    id, title: input.title, issue: input.issueId, document: input.documentId, project: input.projectId, agent: input.agent,
    sources: input.sources ?? [], createdAt: at, plan: null, activities: [...asked, ...failed],
    runs: [{
      id: id + '-start', ...request, state: error ? 'failed' : 'queued', agent: input.agent, ...(input.model && { model: input.model }), startedAt: at,
      ...(!error && !sent && { sending: true }), ...(input.machineId && { requestedMachine: input.machineId }),
    }],
  }
}

export const clearPending = id => setPending(id, () => null)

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

function followUpRemote(session, text, documentId = session.document ?? null) {
  const run = latestRun(session)
  if (isLive(run) || replyInFlight(session, getState().pendingReplies?.[session.id])) return false
  const runs = hostedRuns()
  if (run?.state === 'waiting_input' && text) {
    const requestId = newRequestId()
    sendReply(session.id, { requestId, text }, () => runs.answer(run.id, { requestId, text }))
    return true
  }
  const s = getState()
  const ranOn = run && s.agentRuns?.find(r => r.id === run.id)?.machine
  const computer = computersOf(s).list.find(c => c.id === ranOn && c.status === 'online') ?? workComputer(s)
  if (!text && !session.issue && !documentId) return false
  if (computer?.status !== 'online') return canStartWork()
  const input = {
    requestId: newRequestId(), sessionId: session.id, issueId: session.issue ?? null, documentId,
    projectId: session.project ?? null, message: text || null, agent: run?.agent ?? session.agent ?? 'claude', model: session.model ?? run?.model ?? null, machineId: computer.id,
  }
  if (text) sendReply(session.id, { requestId: input.requestId, text }, () => runs.start(input))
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

export function followUp(id, text, { documentId } = {}) {
  const session = sessionById(getState(), id)
  const ask = text.trim()
  if (!session && hostedRuns() && getState().pendingWork?.[id]?.error && ask) {
    retryStart(id, ask).then(sent => { if (sent) clearDraftIf(id, ask) })
    return true
  }
  if (!session || !ask) return false
  if (hostedRuns()) return followUpRemote(session, ask, documentId ?? session.document ?? null)
  if (isLive(latestRun(session))) return false
  Promise.resolve(begin(id, { ask })).then(() => clearDraftIf(id, ask), () => {})
  return true
}

export function runAgain(id) {
  if (available('localRunner')) return begin(id)
  if (getState().pendingWork?.[id]?.error) return retryStart(id)
  const run = latestRun(sessionById(getState(), id))
  if (run && !isLive(run)) send(id, () => hostedRuns().rerun(run.id, { requestId: newRequestId() }))
}

export const setSessionModel = (id, model) => change(id, s => ({ ...s, model }))

export function markSeen(id) {
  const session = sessionById(getState(), id)
  const at = session?.activities.at(-1)?.at
  if (at && !(session.seenAt >= at)) change(id, s => ({ ...s, seenAt: at }))
}

export function stopWork(id) {
  if (available('localRunner')) return runner.stop(id)
  const run = latestRun(sessionById(getState(), id))
  if (isLive(run) && run.state !== 'stopping') send(id, () => hostedRuns().stop(run.id))
}

export function undelegate(issueId) {
  const session = sessionOfIssue(getState(), issueId)
  if (session) stopWork(session.id)
  patch('issues', issueId, { delegate: null })
}

export const sessionFiles = session => transport.files(folderOf(session))
export const readSessionFile = (session, name) => transport.readFile(folderOf(session), name)
