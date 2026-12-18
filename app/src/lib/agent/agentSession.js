const TRANSITIONS = {
  queued: { started: 'running', failed: 'failed', stopped: 'stopped' },
  running: { done: 'done', question: 'waiting_input', failed: 'failed', stopped: 'stopped' },
}

export const TERMINAL = new Set(['done', 'failed', 'stopped'])
export const AGENT_NAME = { claude: 'Claude Code', codex: 'Codex' }
export const STATE_LABEL = { pending: 'Starting', active: 'Working', awaitingInput: 'Needs input', error: 'Failed', complete: 'Done', stale: 'Stale', stopping: 'Stopping', stopped: 'Stopped', waiting: 'Waiting', lost: 'Lost contact', interrupted: 'Stopped before finishing' }
export const DOING = {
  pending: 'is starting', active: 'is working', awaitingInput: 'needs your input', error: 'couldn’t finish', complete: 'finished', stale: 'stopped responding',
  stopping: 'is stopping', stopped: 'was stopped', waiting: 'is waiting', lost: 'lost contact', interrupted: 'stopped before finishing',
}
export const stateLine = state => STATE_LABEL[state] + '…'

export const isLive = run => run?.state === 'queued' || run?.state === 'running' || run?.state === 'stopping'
export const latestRun = session => session.runs[session.runs.length - 1]
export const folderOf = session => session.folder ?? session.issue ?? session.id

export function createSession({ id, issue = null, document = null, project = null, title = '', creator = null, agent = 'claude', folder, sources = [], now }) {
  return { id, issue, document, project, title, creator, createdAt: now, agent, sessionId: null, activities: [], plan: null, runs: [], ...(folder && { folder }), ...(sources.length > 0 && { sources }) }
}

export function sessionState(session) {
  const run = latestRun(session)
  const last = session.activities.at(-1)
  if (isLive(run)) return run.state === 'queued' ? 'pending' : run.state === 'stopping' ? 'stopping' : 'active'
  if (run?.state === 'lost') return 'lost'
  if (!last) return 'pending'
  if (last.type === 'elicitation') return 'awaitingInput'
  if (last.type === 'response') return last.signal === 'stop' ? (run?.interrupted === true ? 'interrupted' : 'stopped') : 'complete'
  if (last.type === 'error') return 'error'
  if (last.type === 'prompt') return 'pending'
  return 'stale'
}

const stateLabel = session => STATE_LABEL[sessionState(session)]

export const SESSION_MARK = { pending: 'idle', active: 'running', awaitingInput: 'needs-review', complete: 'done', error: 'failed', stopping: 'stopping', stopped: 'stopped', interrupted: 'stopped', lost: 'lost', stale: 'idle' }

export function sessionMark(session) {
  const state = sessionState(session)
  return isLive(latestRun(session)) && state !== 'stopping' ? 'running' : SESSION_MARK[state]
}

export function isUnread(session) {
  const last = session.activities.at(-1)
  if (!last || last.type === 'prompt' || isLive(latestRun(session))) return false
  return !session.seenAt || last.at > session.seenAt
}

export function firstLine(text = '') {
  const line = text.split('\n').map(l => l.trim()).find(Boolean) ?? ''
  return line
    .replace(/^(#{1,6}\s+|>\s*|[-*+]\s+|\d+[.)]\s+)/, '')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/(\*\*|__|\*|_|`)(.+?)\1/g, '$2')
    .trim()
}

export function statusLine(session, waiting = null) {
  const run = latestRun(session)
  if (isLive(run)) {
    if (run.state === 'queued') return waiting?.label ?? stateLine('pending')
    if (run.state === 'stopping') return stateLine('stopping')
    const step = session.activities.findLast(a => a.runId === run.id && (a.type === 'action' || a.type === 'thought'))
    return (step?.type === 'action' ? step.action.label : firstLine(step?.body)) || stateLine('active')
  }
  if (run?.state === 'lost') return STATE_LABEL.lost
  const last = session.activities.at(-1)
  if (last?.type === 'response') return last.signal === 'stop' ? stateLabel(session) : firstLine(last.body) || STATE_LABEL.complete
  if (last?.type === 'elicitation' || last?.type === 'error') return firstLine(last.body) || stateLabel(session)
  return stateLabel(session)
}

export const addActivity = (session, activity) => ({ ...session, activities: [...session.activities, activity] })

export const promptActivity = (id, at, body, { files = [], connection } = {}) =>
  ({ id, at, type: 'prompt', body, ...(files.length > 0 && { files }), ...(connection && { connection }) })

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
    const ended = { state: event.ok ? 'done' : 'failed', ...(event.label && { label: event.label }), ...(event.detail && { detail: event.detail }) }
    return withActivities(session, a => a.id === actionId ? { ...a, action: { ...a.action, ...ended } } : a)
  }
  if (event.type === 'text') {
    if (!event.text?.trim()) return session
    return addActivity(session, { id: `${runId}:t${event.seq ?? session.activities.length}`, runId, at: now, type: 'thought', body: event.text })
  }
  if (event.type === 'plan') return { ...session, plan: event.items?.length ? event.items : null }
  return session
}

function transition(session, run, state, event, now) {
  if (state === 'running') {
    return withRun({ ...session, sessionId: event.sessionId || session.sessionId }, run.id, { state, sessionId: event.sessionId, ...(event.model && { model: event.model }) })
  }
  const settle = state === 'done' || state === 'waiting_input' ? 'done' : 'failed'
  let next = withActivities(session, a => a.runId === run.id && a.action?.state === 'active' ? { ...a, action: { ...a.action, state: settle } } : a)
  if (state === 'done') {
    next = withRun(next, run.id, { state, endedAt: now, costUsd: event.costUsd, durationMs: event.durationMs, tokens: event.tokens })
    return respond(next, run.id, event.text, now)
  }
  const end = { id: run.id + '-end', runId: run.id, at: now }
  if (state === 'waiting_input') {
    next = withRun(next, run.id, { state, endedAt: now })
    return addActivity(next, { ...end, type: 'elicitation', body: event.text ?? '' })
  }
  if (state === 'stopped') {
    next = withRun(next, run.id, { state, endedAt: now })
    return addActivity(next, { ...end, type: 'response', signal: 'stop', body: 'You stopped this run.' })
  }
  next = withRun(next, run.id, { state, endedAt: now, error: event.error, ...(event.reason && { reason: event.reason }) })
  return addActivity(next, { ...end, type: 'error', body: event.error, ...(event.reason && { reason: event.reason }) })
}

function respond(session, runId, text, now) {
  const body = text?.trim() ? text : 'Done.'
  const last = session.activities.at(-1)
  if (last?.runId === runId && last.type === 'thought' && last.body.trim() === body.trim()) {
    return withActivities(session, a => a === last ? { ...a, type: 'response', at: now } : a)
  }
  return addActivity(session, { id: runId + '-end', runId, at: now, type: 'response', body })
}

function withRun(session, runId, changes) {
  return { ...session, runs: session.runs.map(r => r.id === runId ? { ...r, ...changes } : r) }
}
const withActivities = (session, fn) => ({ ...session, activities: session.activities.map(fn) })

export const responseOf = (session, runId) => session.activities.find(a => a.runId === runId && a.type === 'response' && !a.signal)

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

export function sourcesBrief({ documents = [], issues = [] } = {}) {
  return [
    documents.length > 0 && 'Documents to use. Their text is below; they are not in this folder.',
    ...documents.map(d => [`- ${d.title}`, ...d.lines.map(line => '  ' + line)].join('\n')),
    issues.length > 0 && 'Issues to use:',
    ...issues.map(i => [`- ${i.id}: ${i.title}`, i.description?.trim() && '  ' + i.description.trim().replace(/\n/g, '\n  ')].filter(Boolean).join('\n')),
  ].filter(Boolean).join('\n')
}

export const sessionFor = (session, agent = session.agent) => session.runs.findLast(r => r.agent === agent && r.sessionId)?.sessionId ?? null

export function nextPrompt(session, ask, agent = session.agent, request = '') {
  const message = ask ?? session.activities.findLast(a => a.type === 'prompt')?.body
  if (!message) return request
  return sessionFor(session, agent) ? message : [request, message].filter(Boolean).join('\n\n')
}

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

const wholeSeconds = ms => Math.max(1, Math.round(ms / 1000))

export function runSeconds(run, now = Date.now()) {
  if (run.state === 'queued') return null
  if (run.durationMs != null) return wholeSeconds(run.durationMs)
  const end = run.endedAt ?? run.lostAt
  return wholeSeconds((end ? Date.parse(end) : now) - Date.parse(run.claimedAt ?? run.startedAt))
}
