// Agent sessions: Legan's work on an issue delegated to it, following Linear's agent interaction model.
// Pure functions only. The worker boundary (app/worker) and the preview engine emit normalized run events
// that applyEvent folds into a session as activities:
//   { type: 'started', sessionId, model? }  { type: 'step', id, tool, label, detail }  { type: 'stepDone', id, ok, label?, detail? }
//   { type: 'text', text }  { type: 'plan', items: [{ text, state }] }  { type: 'done', text, costUsd?, durationMs?, tokens? }
//   { type: 'failed', error, reason? }  { type: 'stopped' }
//
// Session  { id, issue, document, project, title, folder?, creator, createdAt, agent: 'claude'|'codex',
//            sessionId, activities: Activity[], plan: PlanItem[]|null, runs: Run[], seenAt?, parent?, model?, sources? }
//   issue: the issue the session works on. Null for a session started from Work.
//   folder: the run folder, the issue id (or "work") plus a creation stamp, so reused ids never share files. document: a document or deck the session works on.
//   sessionId: the latest run's engine session, whichever agent ran it.
//   seenAt: the time of the latest activity the person has seen in the open session. Anything Legan adds after it is unread.
//   parent: the session this one continues from, when it was started from another. Work nests it under its parent.
//   model: the model picked for the next run in the session's reply. Unset, This computer's choice applies.
//   sources: ids of the documents and issues picked in the composer that started it. Legan gets their text with the request.
// Activity { id, runId?, at, type: 'prompt'|'thought'|'action'|'elicitation'|'response'|'error', body?,
//            action?: { tool, label, detail, state: 'active'|'done'|'failed' }, signal?: 'stop', link?: { label, to }, reason?, files?, connection? }
//   prompt: the person's message, with the file names and connection attached to it as in a chat.
//   thought: what Legan says while it works. action: a tool it used.
//   elicitation: a question for the person. response: the final answer. error: why the run failed.
// PlanItem { text, state: 'pending'|'inProgress'|'completed'|'canceled' }
// Run      { id, state: 'queued'|'running'|'done'|'failed'|'stopped', startedAt, endedAt?, agent, model?, sessionId?,
//            error?, reason?: 'sandbox', costUsd?, durationMs?, tokens?: { input, output } }
//   model: the one the run asked for, replaced by the one its started event names, like claude-haiku-5-5.

// The only ways a run changes state. Any other event in that state is ignored.
const TRANSITIONS = {
  queued: { started: 'running', failed: 'failed', stopped: 'stopped' },
  running: { done: 'done', failed: 'failed', stopped: 'stopped' },
}

export const TERMINAL = new Set(['done', 'failed', 'stopped'])
export const AGENT_NAME = { claude: 'Claude Code', codex: 'Codex' }
export const STATE_LABEL = { pending: 'Pending', active: 'Working', awaitingInput: 'Needs input', error: 'Failed', complete: 'Done', stale: 'Stale', stopped: 'Stopped' }

export const isLive = run => run?.state === 'queued' || run?.state === 'running'
export const latestRun = session => session.runs[session.runs.length - 1]
export const folderOf = session => session.folder ?? session.issue ?? session.id

export function createSession({ id, issue = null, document = null, project = null, title = '', creator = null, agent = 'claude', folder, sources = [], now }) {
  return { id, issue, document, project, title, creator, createdAt: now, agent, sessionId: null, activities: [], plan: null, runs: [], ...(folder && { folder }), ...(sources.length > 0 && { sources }) }
}

// Like Linear, the state follows the last activity. A thought or action with no live run behind it is stale.
// A stop is a response, shown as Stopped.
export function sessionState(session) {
  const run = latestRun(session)
  const last = session.activities.at(-1)
  if (isLive(run)) return run.state === 'queued' ? 'pending' : 'active'
  if (!last) return 'pending'
  if (last.type === 'elicitation') return 'awaitingInput'
  if (last.type === 'response') return last.signal === 'stop' ? 'stopped' : 'complete'
  if (last.type === 'error') return 'error'
  if (last.type === 'prompt') return 'pending'
  return 'stale'
}

export const stateLabel = session => STATE_LABEL[sessionState(session)]

// Legan said something the person hasn't opened yet. A live run isn't unread until it ends,
// and the person's own message never is.
export function isUnread(session) {
  const last = session.activities.at(-1)
  if (!last || last.type === 'prompt' || isLive(latestRun(session))) return false
  return !session.seenAt || last.at > session.seenAt
}

// The first line of a message as plain text: no heading, list or quote marks, no emphasis, links as their label.
export function firstLine(text = '') {
  const line = text.split('\n').map(l => l.trim()).find(Boolean) ?? ''
  return line
    .replace(/^(#{1,6}\s+|>\s*|[-*+]\s+|\d+[.)]\s+)/, '')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/(\*\*|__|\*|_|`)(.+?)\1/g, '$2')
    .trim()
}

// The line under a session's title in Work: the step Legan is on while it works, then how the session ended.
export function statusLine(session) {
  const run = latestRun(session)
  if (isLive(run)) {
    if (run.state === 'queued') return 'Starting…'
    const step = session.activities.findLast(a => a.runId === run.id && (a.type === 'action' || a.type === 'thought'))
    return (step?.type === 'action' ? step.action.label : firstLine(step?.body)) || 'Working…'
  }
  const last = session.activities.at(-1)
  if (last?.type === 'response') return last.signal === 'stop' ? STATE_LABEL.stopped : firstLine(last.body) || STATE_LABEL.complete
  if (last?.type === 'elicitation' || last?.type === 'error') return firstLine(last.body) || stateLabel(session)
  return stateLabel(session)
}

// An activity the app adds itself, like the question when no computer can run the session.
export const addActivity = (session, activity) => ({ ...session, activities: [...session.activities, activity] })

// The person's message as a prompt activity. attach: the file names and connection sent with it.
export const promptActivity = (id, at, body, { files = [], connection } = {}) =>
  ({ id, at, type: 'prompt', body, ...(files.length > 0 && { files }), ...(connection && { connection }) })

// A new run waits for the engine. A follow-up message (ask) becomes the person's prompt for that run.
// Running with another agent makes it the session's agent from then on. model: the one the run asked for, if any.
export function addRun(session, runId, { ask, attach, now, agent = session.agent, model }) {
  const run = { id: runId, state: 'queued', startedAt: now, agent, ...(model && { model }) }
  const next = { ...session, agent, runs: [...session.runs, run] }
  return ask ? addActivity(next, { ...promptActivity(runId + '-ask', now, ask, attach), runId }) : next
}

export function applyEvent(session, runId, event, now = new Date().toISOString()) {
  const run = session.runs.find(r => r.id === runId)
  if (!run) return session
  const next = TRANSITIONS[run.state]?.[event.type]
  if (next) return transition(session, run, next, event, now)
  if (run.state !== 'running') return session
  const actionId = `${runId}:${event.id}`
  if (event.type === 'step') {
    if (session.activities.some(a => a.id === actionId)) return session
    return addActivity(session, { id: actionId, runId, at: now, type: 'action', action: { tool: event.tool, label: event.label, detail: event.detail || '', state: 'active' } })
  }
  if (event.type === 'stepDone') {
    // Some agents only know what a step did once it ends, so the end can rename it.
    const ended = { state: event.ok ? 'done' : 'failed', ...(event.label && { label: event.label }), ...(event.detail && { detail: event.detail }) }
    return withActivities(session, a => a.id === actionId ? { ...a, action: { ...a.action, ...ended } } : a)
  }
  if (event.type === 'text') {
    if (!event.text?.trim()) return session
    return addActivity(session, { id: `${runId}:t${session.activities.length}`, runId, at: now, type: 'thought', body: event.text })
  }
  if (event.type === 'plan') return { ...session, plan: event.items?.length ? event.items : null }
  return session
}

function transition(session, run, state, event, now) {
  if (state === 'running') {
    return withRun({ ...session, sessionId: event.sessionId || session.sessionId }, run.id, { state, sessionId: event.sessionId, ...(event.model && { model: event.model }) })
  }
  // An action still open when the run ends either finished with it or was cut off.
  const settle = state === 'done' ? 'done' : 'failed'
  let next = withActivities(session, a => a.runId === run.id && a.action?.state === 'active' ? { ...a, action: { ...a.action, state: settle } } : a)
  if (state === 'done') {
    next = withRun(next, run.id, { state, endedAt: now, costUsd: event.costUsd, durationMs: event.durationMs, tokens: event.tokens })
    return respond(next, run.id, event.text, now)
  }
  const end = { id: run.id + '-end', runId: run.id, at: now }
  if (state === 'stopped') {
    next = withRun(next, run.id, { state, endedAt: now })
    return addActivity(next, { ...end, type: 'response', signal: 'stop', body: 'Stopped before finishing.' })
  }
  next = withRun(next, run.id, { state, endedAt: now, error: event.error, ...(event.reason && { reason: event.reason }) })
  return addActivity(next, { ...end, type: 'error', body: event.error, ...(event.reason && { reason: event.reason }) })
}

// The final answer usually repeats what Legan last said, so that thought becomes the response.
function respond(session, runId, text, now) {
  const body = text?.trim() ? text : 'Done.'
  const last = session.activities.at(-1)
  if (last?.runId === runId && last.type === 'thought' && last.body.trim() === body.trim()) {
    return withActivities(session, a => a === last ? { ...a, id: runId + '-end', type: 'response', at: now } : a)
  }
  return addActivity(session, { id: runId + '-end', runId, at: now, type: 'response', body })
}

function withRun(session, runId, changes) {
  return { ...session, runs: session.runs.map(r => r.id === runId ? { ...r, ...changes } : r) }
}
const withActivities = (session, fn) => ({ ...session, activities: session.activities.map(fn) })

// The answer a run finished with. A stop is not an answer.
export const responseOf = (session, runId) => session.activities.find(a => a.runId === runId && a.type === 'response' && !a.signal)

// What the issue's project tells Legan: who it is for, its goal, and the documents Legan may use.
// The documents stay with the project, so the run gets their text, not the files.
export function projectBrief(project) {
  if (!project) return ''
  const files = (project.files ?? []).filter(f => f.usedByLegan)
  return [
    `Project: ${project.name}` + (project.client ? ` (client: ${project.client})` : ''),
    project.description,
    files.length > 0 && 'Project documents you may use. Their text is below; the files are not in this folder.',
    ...files.map(f => [`- ${f.name}`, ...(f.excerpt ?? []).map(line => '  ' + line)].join('\n')),
  ].filter(Boolean).join('\n')
}

// The documents and issues picked as the session's sources. Like the project's documents, the run gets their text.
// documents: [{ title, lines }], issues: [{ id, title, description? }]
export function sourcesBrief({ documents = [], issues = [] } = {}) {
  return [
    documents.length > 0 && 'Documents to use. Their text is below; they are not in this folder.',
    ...documents.map(d => [`- ${d.title}`, ...d.lines.map(line => '  ' + line)].join('\n')),
    issues.length > 0 && 'Issues to use:',
    ...issues.map(i => [`- ${i.id}: ${i.title}`, i.description?.trim() && '  ' + i.description.trim().replace(/\n/g, '\n  ')].filter(Boolean).join('\n')),
  ].filter(Boolean).join('\n')
}

// The session an agent resumes: its own latest one. Each agent keeps its own sessions.
export const sessionFor = (session, agent = session.agent) => session.runs.findLast(r => r.agent === agent && r.sessionId)?.sessionId ?? null

// The prompt for the next run. request: what the session was asked for, with its project's brief.
// A follow-up resumes the engine session, so it can stand alone. Without one (no run with this agent has started),
// Legan needs the request again. Run again repeats the person's latest message, or the request when there is none.
export function nextPrompt(session, ask, agent = session.agent, request = '') {
  const message = ask ?? session.activities.findLast(a => a.type === 'prompt')?.body
  if (!message) return request
  return sessionFor(session, agent) ? message : [request, message].filter(Boolean).join('\n\n')
}

// The session in order, as segments: each run with the activities it produced, and the app's own activities
// (like a question before any run) where they happened. A run that has said nothing yet still gets its segment.
export function thread(session) {
  const segments = []
  for (const activity of session.activities) {
    const run = session.runs.find(r => r.id === activity.runId) ?? null
    const last = segments.at(-1)
    if (last && last.run === run) last.activities.push(activity)
    else segments.push({ run, activities: [activity] })
  }
  for (const run of session.runs) if (!segments.some(s => s.run === run)) segments.push({ run, activities: [] })
  return segments
}

export function runSeconds(run, now = Date.now()) {
  if (run.durationMs != null) return Math.max(1, Math.round(run.durationMs / 1000))
  const end = run.endedAt ? Date.parse(run.endedAt) : now
  return Math.max(1, Math.round((end - Date.parse(run.startedAt)) / 1000))
}
