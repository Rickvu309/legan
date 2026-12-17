import { getState, patch, update, uid } from '../../lib/store.js'
import { statusLabel } from '../../design-system'
import { agentDocument, agentIssue, canAssign } from './access.js'
import { addActivity, createSession, folderOf, isLive, latestRun, projectBrief, promptActivity, responseOf, sourcesBrief } from '../../lib/agent/agentSession.js'
import { createRunner } from './agentRunner.js'
import { transport } from '../../lib/agent/agentTransport.js'
import { AGENTS, agentChoice } from '../../lib/agent/computer.js'
import { clock, updateInbox } from './runs.js'
import { remoteMode } from '../../lib/mode.js'
import { blockLines } from '../workspace/documents/documentBlocks.js'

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
    feed(session.issue, { id: uid('act'), kind: 'comment', who: 'legan', text: response.body, time: clock(), replies: [], attach: [], session: id })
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
    ...(changes.status ? [{ id: uid('act'), kind: 'event', who: 'legan', text: `changed status to ${statusLabel(STARTED)}`, time: clock() }] : []),
    { id: uid('act'), kind: 'session', who: 'legan', session: sessionId, time: clock() },
  ]
  if (entries.length) feed(issue.id, ...entries)
}

export const COMPUTER_LINK = '/settings/agents/computer'

async function computerNow() {
  if (remoteMode()) return null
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

export function startWork({ issue: issueId = null, prompt, project = null, document = null, agent, sources = [], files = [], connection = null, parent = null } = {}) {
  const s = getState()
  const issue = issueId ? s.issues.find(i => i.id === issueId) : null
  if (issueId && (!issue || !agentIssue(s, issue))) return null
  const team = issue?.team ?? s.projects.find(p => p.id === project)?.team
  if (!canAssign(s, team)) return null
  const ask = prompt?.trim() || undefined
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

export function followUp(id, text) {
  const session = sessionById(getState(), id)
  if (!session || !text.trim()) return false
  if (isLive(latestRun(session))) return false
  begin(id, { ask: text.trim() })
  return true
}

export const runAgain = id => begin(id)

export const setSessionModel = (id, model) => change(id, s => ({ ...s, model }))

export function markSeen(id) {
  const session = sessionById(getState(), id)
  const at = session?.activities.at(-1)?.at
  if (at && !(session.seenAt >= at)) change(id, s => ({ ...s, seenAt: at }))
}

export const stopWork = id => runner.stop(id)

export function undelegate(issueId) {
  const session = sessionOfIssue(getState(), issueId)
  if (session) stopWork(session.id)
  patch('issues', issueId, { delegate: null })
}

export const sessionFiles = session => transport.files(folderOf(session))
export const readSessionFile = (session, name) => transport.readFile(folderOf(session), name)
