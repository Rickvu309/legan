import type { ActivityAction, AgentId, AgentSession, Issue, PlanItem, Project, RunState, SessionActivity, SessionRun } from '../../../../shared/index.ts'
import { AGENTS, firstAble } from './computer.ts'

type SessionState = 'pending' | 'active' | 'awaitingInput' | 'error' | 'complete' | 'stale' | 'stopping' | 'stopped' | 'waiting' | 'lost' | 'interrupted'

type ShownState = Exclude<SessionState, 'waiting'>

type AgentEvent = {
  type: string
  id?: string
  tool?: string
  label?: string
  detail?: string
  ok?: boolean
  text?: string
  seq?: number
  items?: PlanItem[]
  sessionId?: string
  model?: string
  costUsd?: number
  durationMs?: number
  tokens?: unknown
  error?: string
  reason?: string
}

type FoldRun = Pick<SessionRun, 'id' | 'state'> & Partial<SessionRun>

type Folding = { runs: FoldRun[]; activities: SessionActivity[]; plan?: PlanItem[] | null | undefined; sessionId: string | null }

type Attach = { files?: string[]; connection?: string | undefined }

type Segment = { run: SessionRun | null; activities: SessionActivity[] }

type BriefDocument = { title: string; lines: readonly string[] }

type ActivityChange = (activity: SessionActivity) => SessionActivity

const TRANSITIONS: Partial<Record<string, Partial<Record<string, RunState>>>> = {
  queued: { started: 'running', failed: 'failed', stopped: 'stopped' },
  running: { done: 'done', question: 'waiting_input', failed: 'failed', stopped: 'stopped' },
}

export const TERMINAL: ReadonlySet<string> = new Set(['done', 'failed', 'stopped'])
export const AGENT_NAME = new Proxy({} as Record<AgentId, string>, { get: (_, id) => typeof id === 'symbol' ? undefined : AGENTS[id as AgentId].label })
export const STATE_LABEL: Record<SessionState, string> = { pending: 'Starting', active: 'Working', awaitingInput: 'Needs input', error: 'Failed', complete: 'Done', stale: 'Not responding', stopping: 'Stopping', stopped: 'Stopped', waiting: 'Waiting', lost: 'Lost contact', interrupted: 'Stopped before finishing' }
export const DOING: Record<SessionState, string> = {
  pending: 'is starting', active: 'is working', awaitingInput: 'needs your input', error: 'couldn’t finish', complete: 'finished', stale: 'stopped responding',
  stopping: 'is stopping', stopped: 'was stopped', waiting: 'is waiting', lost: 'lost contact', interrupted: 'stopped before finishing',
}
export const stateLine = (state: SessionState, run?: Pick<SessionRun, 'moving'>): string =>
  (state === 'stopping' && run?.moving && ['stopping', 'starting'].includes(run.moving.state) ? `Moving to ${run.moving.computer}` : STATE_LABEL[state]) + '…'

export const isLive = (run: { state?: string } | null | undefined): boolean => run?.state === 'queued' || run?.state === 'running' || run?.state === 'stopping'
const notStarted = (run: { state?: string; unconfirmed?: true } | null | undefined): boolean => run?.state === 'queued' || (run?.state === 'running' && run.unconfirmed === true)
export const latestRun = <R>(session: { runs: readonly R[] }): R | undefined => session.runs[session.runs.length - 1]
export const folderOf = (session: Pick<AgentSession, 'folder' | 'issue' | 'id'>): string => session.folder ?? session.issue ?? session.id

type NewSession = {
  id: string
  issue?: string | null
  document?: string | null
  project?: string | null
  title?: string
  creator?: string | null
  agent?: AgentId
  folder?: string | undefined
  sources?: string[]
  now: string
}

export function createSession({ id, issue = null, document = null, project = null, title = '', creator = null, agent = firstAble('documents'), folder, sources = [], now }: NewSession): AgentSession {
  return { id, issue, document, project, title, creator, createdAt: now, agent, sessionId: null, activities: [], plan: null, runs: [], ...(folder && { folder }), ...(sources.length > 0 && { sources }) }
}

const ENDED: Partial<Record<RunState, ShownState>> = { done: 'complete', failed: 'error', stopped: 'stopped', waiting_input: 'awaitingInput' }

function endOfColleague({ runs, activities }: Pick<AgentSession, 'runs' | 'activities'>): ShownState | undefined {
  const run = latestRun<Partial<SessionRun>>({ runs })
  if (!run?.state || run.agent || activities.some(a => a.runId === run.id)) return undefined
  return run.state === 'stopped' && run.interrupted ? 'interrupted' : ENDED[run.state]
}

export function sessionState(session: Pick<AgentSession, 'runs' | 'activities'>): ShownState {
  const run = latestRun(session)
  const last = session.activities.findLast(a => !a.about && !a.inside)
  if (isLive(run)) return notStarted(run) ? 'pending' : run!.state === 'stopping' ? 'stopping' : 'active'
  if (run?.state === 'lost') return 'lost'
  const ended = endOfColleague(session)
  if (ended) return ended
  if (!last) return 'pending'
  if (last.type === 'elicitation') return 'awaitingInput'
  if (last.type === 'response') return last.signal === 'stop' ? (run?.interrupted === true ? 'interrupted' : 'stopped') : 'complete'
  if (last.type === 'error') return 'error'
  if (last.type === 'prompt') return 'pending'
  return 'stale'
}

const stateLabel = (session: Pick<AgentSession, 'runs' | 'activities'>): string => STATE_LABEL[sessionState(session)]

export const SESSION_MARK: Record<ShownState, string> = { pending: 'idle', active: 'running', awaitingInput: 'needs-review', complete: 'done', error: 'failed', stopping: 'stopping', stopped: 'stopped', interrupted: 'stopped', lost: 'lost', stale: 'idle' }

export function sessionMark(session: Pick<AgentSession, 'runs' | 'activities'>): string {
  const state = sessionState(session)
  return isLive(latestRun(session)) && state !== 'stopping' ? 'running' : SESSION_MARK[state]
}

export function isUnread(session: Pick<AgentSession, 'runs' | 'activities' | 'seenAt'>): boolean {
  const last = session.activities.findLast(a => !a.inside)
  if (!last || last.type === 'prompt' || isLive(latestRun(session))) return false
  return !session.seenAt || last.at > session.seenAt
}

export function firstLine(text: string = ''): string {
  const trimmed = text.trimStart()
  const end = trimmed.indexOf('\n')
  const line = (end < 0 ? trimmed : trimmed.slice(0, end)).trimEnd()
  return line
    .replace(/^(#{1,6}\s+|>\s*|[-*+]\s+|\d+[.)]\s+)/, '')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/(\*\*|__|\*|_|`)(.+?)\1/g, '$2')
    .trim()
}

export function suggestionOf({ tool, label, detail }: ActivityAction) {
  if (tool === 'mcp_tool_call' && detail === 'legan') {
    if (label === 'Used suggest_record') return { kind: 'record', name: '' }
    if (label === 'Used suggest_text') return { kind: 'text', name: '' }
  }
  if (tool === 'mcp__legan__suggest_record') return { kind: 'record', name: /^Suggested “(.+)”$/s.exec(label)?.[1] ?? '' }
  if (tool === 'mcp__legan__suggest_text') return { kind: 'text', name: /^Suggested changes to (.+)$/s.exec(label)?.[1] ?? '' }
  return null
}

export function unsavedSuggestion({ kind, name }: NonNullable<ReturnType<typeof suggestionOf>>): string {
  if (!name) return 'A suggestion wasn’t saved.'
  return kind === 'record' ? `The suggestion “${name}” wasn’t saved.` : `The suggested changes to ${name} weren’t saved.`
}

export function statusLine(session: Pick<AgentSession, 'runs' | 'activities'>, waiting: { label?: string } | null = null): string {
  const run = latestRun(session)
  if (isLive(run)) {
    const live = run!
    if (notStarted(live)) return waiting?.label ?? stateLine('pending')
    if (live.state === 'stopping') return stateLine('stopping', live)
    const step = session.activities.findLast(a => a.runId === live.id && (a.type === 'action' || a.type === 'thought'))
    const suggestion = step?.action?.state === 'failed' && suggestionOf(step.action)
    if (suggestion) return unsavedSuggestion(suggestion)
    return (step?.type === 'action' ? step.action!.label : firstLine(step?.body)) || stateLine('active')
  }
  if (run?.state === 'lost') return STATE_LABEL.lost
  const ended = endOfColleague(session)
  if (ended) return STATE_LABEL[ended]
  const last = session.activities.at(-1)
  if (last?.type === 'response') return last.signal === 'stop' ? stateLabel(session) : firstLine(last.body) || STATE_LABEL.complete
  if (last?.type === 'elicitation' || last?.type === 'error') return firstLine(last.body) || stateLabel(session)
  return stateLabel(session)
}

export const addActivity = <S extends Pick<AgentSession, 'activities'>>(session: S, activity: SessionActivity): S => ({ ...session, activities: [...session.activities, activity] })

export const promptActivity = (id: string, at: string, body: string, { files = [], connection }: Attach = {}): SessionActivity =>
  ({ id, at, type: 'prompt', body, ...(files.length > 0 && { files }), ...(connection && { connection }) })

type RunStart = { ask?: string | null | undefined; attach?: Attach | undefined; now: string; agent?: AgentId; model?: string | undefined }

export function addRun(session: AgentSession, runId: string, { ask, attach, now, agent = session.agent, model }: RunStart): AgentSession {
  const run: SessionRun = { id: runId, state: 'queued', startedAt: now, agent, ...(model && { model }) }
  const next = { ...session, agent, runs: [...session.runs, run] }
  return ask ? addActivity(next, { ...promptActivity(runId + '-ask', now, ask, attach), runId }) : next
}

const ASKS = /^[ \t]*(\*\*|__|`)?LEGAN_QUESTION:\1[ \t]*/gm

function aboveQuestion(text: string, question: string): string | null {
  const lines = text.split('\n')
  const asked = question.trim()
  const at = lines.findLastIndex(line => {
    const said = line.replace(ASKS, '')
    return asked !== '' && said !== line && said.trim().startsWith(asked)
  })
  return at < 0 ? null : lines.filter((_, i) => i !== at).join('\n').trim()
}

function settleAsked<S extends Pick<AgentSession, 'activities'>>(session: S, runId: string, question: string, at: string): S {
  const said = session.activities.findLast(a => a.runId === runId && a.type === 'thought' && aboveQuestion(a.body ?? '', question) !== null)
  if (!said) return session
  const body = aboveQuestion(said.body ?? '', question)
  return { ...session, activities: session.activities.flatMap(a => a !== said ? [a] : body ? [{ ...a, type: 'response' as const, at, body }] : []) }
}

export function applyEvent<S extends Folding>(session: S, runId: string, event: AgentEvent, now: string = new Date().toISOString()): S {
  const run = session.runs.find(r => r.id === runId)
  if (!run) return session
  const next = TRANSITIONS[run.state]?.[event.type]
  if (next) return transition(session, run, next, event, now)
  if (run.state !== 'running') return session
  const actionId = `${runId}:${event.id}`
  if (event.type === 'step') {
    const { detail } = event
    if (session.activities.some(a => a.id === actionId)) return detail ? withActivities(session, a => a.id === actionId && a.action?.state === 'active' ? { ...a, action: { ...a.action, detail } } : a) : session
    return addActivity(session, { id: actionId, runId, at: now, type: 'action', action: { tool: event.tool!, label: event.label!, detail: event.detail || '', state: 'active' } })
  }
  if (event.type === 'stepDone') {
    const ended: Partial<ActivityAction> = { state: event.ok ? 'done' : 'failed', ...(event.label && { label: event.label }), ...(event.detail && { detail: event.detail }) }
    return withActivities(session, a => a.id === actionId ? withoutBody({ ...a, action: { ...a.action!, ...ended } }) : a)
  }
  if (event.type === 'writeDelta') {
    return withActivities(session, a => {
      if (a.id !== actionId || a.action?.state !== 'active') return a
      return appendWrite(a, event.text ?? '')
    })
  }
  if (event.type === 'textDelta') {
    if (!session.activities.some(a => a.id === actionId)) return addActivity(session, { id: actionId, runId, at: now, type: 'thought', body: event.text ?? '' })
    return withActivities(session, a => a.id === actionId && a.type === 'thought' ? { ...a, body: (a.body ?? '') + (event.text ?? '') } : a)
  }
  if (event.type === 'text') {
    if (event.id && session.activities.some(a => a.id === actionId && a.type === 'thought')) return withActivities(session, a => a.id === actionId ? { ...a, body: event.text ?? '' } : a)
    if (!event.text?.trim()) return session
    return addActivity(session, { id: event.id ? actionId : `${runId}:t${event.seq ?? session.activities.length}`, runId, at: now, type: 'thought', body: event.text })
  }
  if (event.type === 'plan') return { ...session, plan: event.items?.length ? event.items : null }
  return session
}

function transition<S extends Folding>(session: S, run: FoldRun, state: RunState, event: AgentEvent, now: string): S {
  if (state === 'running') {
    return withRun({ ...session, sessionId: event.sessionId || session.sessionId }, run.id, { state, sessionId: event.sessionId!, ...(event.model && { model: event.model }) })
  }
  const settle: ActivityAction['state'] = state === 'done' || state === 'waiting_input' ? 'done' : 'failed'
  let next = withActivities(session, a => a.runId === run.id && a.action?.state === 'active' ? withoutBody({ ...a, action: { ...a.action, state: settle } }) : a)
  if (state === 'done') {
    next = withRun(next, run.id, { state, endedAt: now, costUsd: event.costUsd!, durationMs: event.durationMs!, tokens: event.tokens })
    return respond(next, run.id, event.text, now)
  }
  const end = { id: run.id + '-end', runId: run.id, at: now }
  if (state === 'waiting_input') {
    next = settleAsked(withRun(next, run.id, { state, endedAt: now }), run.id, event.text ?? '', now)
    return addActivity(next, { ...end, type: 'elicitation', body: event.text ?? '' })
  }
  if (state === 'stopped') {
    next = withRun(next, run.id, { state, endedAt: now })
    return addActivity(next, { ...end, type: 'response', signal: 'stop', body: 'You stopped Legan.' })
  }
  next = withRun(next, run.id, { state, endedAt: now, error: event.error!, ...(event.reason && { reason: event.reason }) })
  return addActivity(next, { ...end, type: 'error', body: event.error!, ...(event.reason && { reason: event.reason }) })
}

function respond<S extends Folding>(session: S, runId: string, text: string | undefined, now: string): S {
  const body = text?.trim() ? text : 'Done.'
  const last = session.activities.at(-1)
  if (last?.runId === runId && last.type === 'thought' && last.body!.trim() === body.trim()) {
    return withActivities(session, a => a === last ? { ...a, type: 'response', at: now } : a)
  }
  return addActivity(session, { id: runId + '-end', runId, at: now, type: 'response', body })
}

function withRun<S extends { runs: FoldRun[] }>(session: S, runId: string, changes: Partial<SessionRun>): S {
  return { ...session, runs: session.runs.map(r => r.id === runId ? { ...r, ...changes } : r) }
}

const written = new WeakMap<SessionActivity, { body: string; breaks: number; lines: number }>()
const breaksIn = (text: string): number => text.split('\n').length - 1

function appendWrite(activity: SessionActivity, piece: string): SessionActivity {
  const body = (activity.body ?? '') + piece
  const cached = written.get(activity)
  const previous = cached?.body === activity.body ? cached : undefined
  const added = previous ? piece : body
  const solid = added.trimEnd()
  const breaks = (previous?.breaks ?? 0) + breaksIn(added)
  const lines = solid ? breaks - breaksIn(added.slice(solid.length)) + 1 : previous?.lines ?? 0
  const next = { ...activity, body, action: { ...activity.action!, detail: lines === 1 ? '1 line' : `${lines} lines` } }
  written.set(next, { body, breaks, lines })
  return next
}

function withoutBody(activity: SessionActivity): SessionActivity {
  const next = { ...activity }
  delete next.body
  return next
}

const withActivities = <S extends Pick<AgentSession, 'activities'>>(session: S, fn: ActivityChange): S => ({ ...session, activities: session.activities.map(fn) })

export const responseOf = (session: Pick<AgentSession, 'activities'>, runId: string): SessionActivity | undefined => session.activities.find(a => a.runId === runId && a.type === 'response' && !a.signal)

export function projectBrief(project: Pick<Project, 'name' | 'description' | 'files'> & { client?: string } | null | undefined): string {
  if (!project) return ''
  const files = (project.files ?? []).filter(f => f.usedByLegan)
  return [
    `Project: ${project.name}` + (project.client ? ` (client: ${project.client})` : ''),
    project.description,
    files.length > 0 && 'Project documents you may use. Their text is below; the files are not in this folder.',
    ...files.map(f => [`- ${f.name}`, ...(f.excerpt ?? []).map(line => '  ' + line)].join('\n')),
  ].filter(Boolean).join('\n')
}

export function sourcesBrief({ documents = [], issues = [] }: { documents?: readonly BriefDocument[]; issues?: readonly Pick<Issue, 'id' | 'title' | 'description'>[] } = {}): string {
  return [
    documents.length > 0 && 'Documents to use. Their text is below; they are not in this folder.',
    ...documents.map(d => [`- ${d.title}`, ...d.lines.map(line => '  ' + line)].join('\n')),
    issues.length > 0 && 'Issues to use:',
    ...issues.map(i => [`- ${i.id}: ${i.title}`, i.description?.trim() && '  ' + i.description.trim().replace(/\n/g, '\n  ')].filter(Boolean).join('\n')),
  ].filter(Boolean).join('\n')
}

const writtenAt = ({ type, at, inside, wroteAt }: SessionActivity): string | undefined => (type !== 'prompt' ? undefined : inside ? wroteAt : at)

export const askedAt = ({ activities }: Pick<AgentSession, 'activities'>): string | undefined =>
  activities.reduce<string | undefined>((last, activity) => {
    const at = writtenAt(activity)
    return at && (!last || at > last) ? at : last
  }, undefined)

export const opensTurn = ({ type, inside }: { type: string; inside?: true }): boolean => type === 'prompt' && !inside

export function thread(session: Pick<AgentSession, 'runs' | 'activities'>): Segment[] {
  const remaining = new Set(session.runs)
  const byId = new Map<SessionActivity['runId'], SessionRun>()
  for (const run of remaining) if (!byId.has(run.id)) byId.set(run.id, run)
  const segments: Segment[] = []
  for (const activity of session.activities) {
    const run = byId.get(activity.runId) ?? null
    const last = segments.at(-1)
    if (last && last.run === run) last.activities.push(activity)
    else {
      if (run) remaining.delete(run)
      segments.push({ run, activities: [activity] })
    }
  }
  for (const run of remaining) segments.push({ run, activities: [] })
  return segments
}

const wholeSeconds = (ms: number): number => Math.max(1, Math.round(ms / 1000))

export function runSeconds(run: SessionRun, now: number = Date.now()): number | null {
  if (run.state === 'queued') return null
  if (run.durationMs != null) return wholeSeconds(run.durationMs)
  const end = run.endedAt ?? run.lostAt
  return wholeSeconds((end ? Date.parse(end) : now) - Date.parse(run.claimedAt ?? run.startedAt))
}
