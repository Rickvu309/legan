// Tasks: a request a person handles or hands to Legan, with its conversation, runs and output files.
// Pure functions only. The worker boundary (app/worker) and the preview engine emit the normalized events
// that applyEvent folds into a task:
//   { type: 'started', sessionId, model? }  { type: 'step', id, tool, label, detail }  { type: 'stepDone', id, ok, label?, detail? }
//   { type: 'text', text }  { type: 'done', text, costUsd?, durationMs?, tokens? }  { type: 'failed', error, reason? }
//   { type: 'stopped' }
//
// Task  { id, title, request, project, status: 'todo'|'in_progress'|'done', owner: 'me'|'legan',
//         createdAt, turns: Turn[], runs: Run[], sessionId, agent: 'claude'|'codex', source?, folder? }
//   id is the T-<n> people see, project a betaProjects id, source { channel, messageId } when a channel message
//   started the task. folder names the task's folder on the worker; without it the folder is the id.
// Turn  { id, role: 'user'|'legan', text, at, runId? }
// Run   { id, state: 'queued'|'running'|'done'|'failed'|'stopped', startedAt, endedAt?, steps: Step[], agent, model?,
//         sessionId?, error?, reason?: 'sandbox', costUsd?, durationMs?, tokens?: { input, output } }
//   model is the one the run asked for, replaced by the one its started event names, like claude-haiku-5-5.
// Step  { id, tool, label, detail, state: 'active'|'done'|'failed' }
// task.agent runs the next run. task.sessionId is the latest run's session, whichever agent ran it.

// The only ways a run changes state. Any other event in that state is ignored.
const TRANSITIONS = {
  queued: { started: 'running', failed: 'failed', stopped: 'stopped' },
  running: { done: 'done', failed: 'failed', stopped: 'stopped' },
}

export const TERMINAL = new Set(['done', 'failed', 'stopped'])
export const RUN_LABEL = { queued: 'Waiting', running: 'Running', done: 'Done', failed: 'Failed', stopped: 'Stopped' }
export const STATUS_LABEL = { todo: 'Todo', in_progress: 'In progress', done: 'Done' }
export const AGENT_NAME = { claude: 'Claude Code', codex: 'Codex' }

export const isLive = run => run?.state === 'queued' || run?.state === 'running'
export const latestRun = task => task.runs[task.runs.length - 1]

export function createTask({ id, title, request = '', project = null, owner = 'legan', agent = 'claude', source = null, folder, now }) {
  return { id, title, request, project, status: 'todo', owner, createdAt: now, turns: [], runs: [], sessionId: null, agent, source, folder }
}

export const folderOf = task => task.folder ?? task.id

// The next T-<n> after the highest one in the list.
export const nextTaskId = tasks => 'T-' + (Math.max(0, ...tasks.map(t => Number(/^T-(\d+)$/.exec(t.id)?.[1] ?? 0))) + 1)

// A new run waits for the engine. A follow-up message (ask) becomes the user's turn for that run.
// Running with another agent makes it the task's agent from then on. model: the one the run asked for, if any.
export function addRun(task, runId, { ask, now, agent = task.agent, model }) {
  const run = { id: runId, state: 'queued', startedAt: now, steps: [], agent, ...(model && { model }) }
  const turns = ask ? [...task.turns, { id: runId + '-ask', role: 'user', text: ask, at: now, runId }] : task.turns
  return { ...task, agent, owner: 'legan', status: 'in_progress', runs: [...task.runs, run], turns }
}

export function applyEvent(task, runId, event, now = new Date().toISOString()) {
  const run = task.runs.find(r => r.id === runId)
  if (!run) return task
  const next = TRANSITIONS[run.state]?.[event.type]
  if (next) return transition(task, run, next, event, now)
  if (run.state !== 'running') return task
  if (event.type === 'step') {
    if (run.steps.some(s => s.id === event.id)) return task
    const step = { id: event.id, tool: event.tool, label: event.label, detail: event.detail || '', state: 'active' }
    return withRun(task, runId, { steps: [...run.steps, step] })
  }
  if (event.type === 'stepDone') {
    // Some agents only know what a step did once it ends, so the end can rename it.
    const ended = { state: event.ok ? 'done' : 'failed', ...(event.label && { label: event.label }), ...(event.detail && { detail: event.detail }) }
    return withRun(task, runId, { steps: run.steps.map(s => s.id === event.id ? { ...s, ...ended } : s) })
  }
  if (event.type === 'text') return withReply(task, runId, event.text, now)
  return task
}

function transition(task, run, state, event, now) {
  if (state === 'running') {
    return withRun({ ...task, sessionId: event.sessionId || task.sessionId }, run.id, { state, sessionId: event.sessionId, ...(event.model && { model: event.model }) })
  }
  // A step still open when the run ends either finished with it or was cut off.
  const settle = state === 'done' ? 'done' : 'failed'
  const steps = run.steps.map(s => s.state === 'active' ? { ...s, state: settle } : s)
  if (state === 'done') {
    const ended = withRun(task, run.id, { state, endedAt: now, steps, costUsd: event.costUsd, durationMs: event.durationMs, tokens: event.tokens })
    return { ...withReply(ended, run.id, event.text, now), status: 'done' }
  }
  return withRun(task, run.id, { state, endedAt: now, steps, ...(state === 'failed' && { error: event.error, reason: event.reason }) })
}

function withRun(task, runId, changes) {
  return { ...task, runs: task.runs.map(r => r.id === runId ? { ...r, ...changes } : r) }
}

// Each run has at most one Legan turn. It shows the latest thing Legan said and ends as the final reply.
function withReply(task, runId, text, now) {
  if (!text?.trim()) return task
  const id = runId + '-reply'
  const turn = { id, role: 'legan', text, at: now, runId }
  const exists = task.turns.some(t => t.id === id)
  return { ...task, turns: exists ? task.turns.map(t => t.id === id ? turn : t) : [...task.turns, turn] }
}

// What the task's project tells Legan: who it is for, its goal, and the documents Legan may use.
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

// What the task asks for, as Legan reads it, followed by its project's brief.
export function requestPrompt(task, brief = '') {
  return [task.title, task.request.trim(), brief].filter(Boolean).join('\n\n')
}

// The session an agent resumes: its own latest one. Each agent keeps its own sessions.
export const sessionFor = (task, agent = task.agent) => task.runs.findLast(r => r.agent === agent && r.sessionId)?.sessionId ?? null

// The prompt for the next run. A follow-up resumes the session, so it can stand alone.
// Without a session (no run with this agent has started), Legan needs the request again.
// Run again repeats the person's latest message, or the request when there is none.
export function nextPrompt(task, ask, agent = task.agent, brief = '') {
  const message = ask ?? task.turns.filter(t => t.role === 'user').at(-1)?.text
  if (!message) return requestPrompt(task, brief)
  return sessionFor(task, agent) ? message : `${requestPrompt(task, brief)}\n\n${message}`
}

// The conversation, one entry per run: the message that started it, the run, and Legan's reply.
export function thread(task) {
  return task.runs.map(run => ({
    run,
    ask: task.turns.find(t => t.role === 'user' && t.runId === run.id),
    reply: task.turns.find(t => t.role === 'legan' && t.runId === run.id),
  }))
}

export function runSeconds(run, now = Date.now()) {
  if (run.durationMs != null) return Math.max(1, Math.round(run.durationMs / 1000))
  const end = run.endedAt ? Date.parse(run.endedAt) : now
  return Math.max(1, Math.round((end - Date.parse(run.startedAt)) / 1000))
}
