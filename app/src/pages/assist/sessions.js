import { getState, patch, update, uid } from '../../lib/store.js'
import { statusLabel } from '../../design-system'
import { agentDocument, agentIssue, canAssign } from './access.js'
import { addActivity, createSession, folderOf, isLive, latestRun, projectBrief, promptActivity, responseOf, sourcesBrief } from './agentSession.js'
import { createRunner } from './agentRunner.js'
import { transport } from './agentTransport.js'
import { AGENTS, agentChoice } from '../settings/computer.js'
import { clock, updateInbox } from './runs.js'
import { blockLines } from '../workspace/documents/documentBlocks.js'

// Agent sessions in the app: state.agentSessions, one per issue delegated to Legan, plus sessions started from Work.
// Runs go to the engine picked at startup (the local worker on the dev server, the preview elsewhere).

const read = () => getState().agentSessions
const write = fn => update(s => ({ agentSessions: fn(s.agentSessions) }))
const change = (id, fn) => write(list => list.map(s => s.id === id ? fn(s) : s))
const now = () => new Date().toISOString()

export const sessionById = (state, id) => state.agentSessions.find(s => s.id === id)
export const sessionOfIssue = (state, issueId) => state.agentSessions.find(s => s.issue === issueId)

// What Legan is asked: the issue, the document the session works on, the project's brief and the picked sources.
// A session started from Work has no issue; its first message is the request.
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

// A run that ended: its answer becomes Legan's comment on the issue, and the Inbox says how it went.
function settled(id, runId) {
  const session = sessionById(getState(), id)
  const run = session?.runs.find(r => r.id === runId)
  if (!run) return
  // Snoozed until it needs you: the run has ended, so it does.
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

// Every team shares one workflow; In Progress is its first started status.
const STARTED = 'in-progress'
const UNSTARTED = ['triage', 'backlog', 'todo']

// Delegating keeps the person as the assignee (the delegator when there is none) and makes Legan the delegate.
// Like Linear, the issue moves to the first started status, and the session joins the issue's activity.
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

// The engine can run the session: the local worker answers, or this workspace has a (demo) computer connected.
// On the dev server the worker's probe says which agents are ready; elsewhere This computer does.
async function computerNow() {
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

// Runs with the agent and model This computer allows. When it can't, the session asks the person: connect a computer,
// or turn on an agent. The question stays, and Run again or a reply starts the session once that's done.
// attach: the file names and connection sent with ask.
async function begin(id, { ask, attach, agent } = {}) {
  const computer = await computerNow()
  let session = sessionById(getState(), id)
  if (!session) return null
  const choice = computer && agentChoice(computer, agent ?? session.agent)
  // The model picked in the session's reply wins when the agent that runs offers it.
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

// actions.startWork: delegate an issue to Legan, or start a session from Work with a prompt. Returns the session id.
//   issue: the issue to work on. Delegating again continues the issue's session.
//   prompt: the person's message; without it, Legan works from the issue.
//   project: the project for a session without an issue. document: a document or deck id the brief names.
//   sources: document and issue ids picked in the composer. files, connection: attached to the prompt, as in a chat.
//   parent: the chat or session this work was started from. Work nests the new session under it.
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
      // Store ids start over with each page load, so every session gets a folder of its own:
      // a new workspace's MIN-1 must not open the files an earlier MIN-1 left behind.
      folder: (issue ? issue.id : 'work') + '-' + Date.now().toString(36),
    })
    if (parent) session = { ...session, parent }
    write(list => [session, ...list])
  } else if (document && session.document !== document) {
    change(session.id, x => ({ ...x, document }))
  }
  if (issue) delegate(issue, session.id)
  // Like a chat, only a connected connection goes with the message. This preview keeps file names, not contents.
  const attach = { files, connection: s.connections.find(c => c.id === connection && c.status === 'connected')?.id }
  if (!isLive(latestRun(session))) begin(session.id, { ask, attach, agent })
  return session.id
}

// A reply in the session, or @Legan on the issue: the session continues with the same engine session.
export function followUp(id, text) {
  const session = sessionById(getState(), id)
  if (!session || !text.trim()) return false
  if (isLive(latestRun(session))) return false
  begin(id, { ask: text.trim() })
  return true
}

export const runAgain = id => begin(id)

// The model the session's next run uses, picked in its reply.
export const setSessionModel = (id, model) => change(id, s => ({ ...s, model }))

// The person has the session open: everything in it so far is seen.
export function markSeen(id) {
  const session = sessionById(getState(), id)
  const at = session?.activities.at(-1)?.at
  if (at && !(session.seenAt >= at)) change(id, s => ({ ...s, seenAt: at }))
}

export const stopWork = id => runner.stop(id)

// The issue is no longer Legan's. A live run stops; the session stays in the issue's activity.
export function undelegate(issueId) {
  const session = sessionOfIssue(getState(), issueId)
  if (session) stopWork(session.id)
  patch('issues', issueId, { delegate: null })
}

// Output files: what the session's runs left in its folder.
export const sessionFiles = session => transport.files(folderOf(session))
export const readSessionFile = (session, name) => transport.readFile(folderOf(session), name)
