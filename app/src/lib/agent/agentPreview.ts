import type { AgentId, PlanItem } from '../../../../shared/index.ts'
import { TERMINAL } from './agentSession.ts'
import type { applyEvent } from './agentSession.ts'

export type AgentEvent = Parameters<typeof applyEvent>[2]

export type StartArgs = { taskId: string; prompt: string; sessionId?: string | null; agent?: AgentId; model?: string }

export type FolderFile = { name: string; size: number; modified: string }

export type OnEvent = (event: AgentEvent) => void

export type Engine = {
  start(args: StartArgs): Promise<string>
  subscribe(runId: string, onEvent: OnEvent): () => void
  stop(runId: string): Promise<void>
  files(taskId: string): Promise<FolderFile[]>
  readFile(taskId: string, name: string): Promise<string>
}

export type WorkerAgent = { id: string; name?: string; available: boolean; version?: string; model?: string | null; problem?: string }

export type WorkerComputer = { name: string; os: string }

export type Probe =
  | { available: true; agents: WorkerAgent[]; defaultAgent: AgentId; computer: WorkerComputer; worker: string }
  | { available: false }

export type EngineInfo =
  | { kind: 'checking' | 'preview'; agents: WorkerAgent[]; defaultAgent: AgentId }
  | { kind: 'local'; agents: WorkerAgent[]; defaultAgent: AgentId; computer: WorkerComputer; worker: string }

type FolderEntry = { name: string; text: string; modified: string }
type Folder = Map<string, FolderEntry>
type PreviewRun = { events: AgentEvent[]; listeners: Set<() => void>; timers: ReturnType<typeof setTimeout>[]; ended: boolean; began: number }
type Step = { tool: string; label: string; detail: string }
type Usage = Pick<AgentEvent, 'costUsd' | 'tokens'>
type Script = { look: Step; read: (name: string) => Step; write: (name: string, text: string) => Step; edit: (name: string) => Step; usage: Usage }
type Item = { event: AgentEvent; write?: { name: string; text: string } }

const STEP_MS = 500
const folders = new Map<string, Folder>()
const runs = new Map<string, PreviewRun>()
let count = 0

const lines = (text: string): string => `${text.trimEnd().split('\n').length} lines`
const short = (text: string): string => text.length > 48 ? text.slice(0, 47).trimEnd() + '…' : text
const newest = (folder: Folder | undefined): FolderEntry | undefined => [...(folder?.values() ?? [])].sort((a, b) => b.modified.localeCompare(a.modified))[0]

const AGENT: Record<AgentId, Script> = {
  claude: {
    look: { tool: 'Glob', label: 'Looked for files', detail: '*' },
    read: name => ({ tool: 'Read', label: `Read ${name}`, detail: '' }),
    write: (name, text) => ({ tool: 'Write', label: `Wrote ${name}`, detail: lines(text) }),
    edit: name => ({ tool: 'Edit', label: `Edited ${name}`, detail: '' }),
    usage: { costUsd: 0.021 },
  },
  codex: {
    look: { tool: 'command_execution', label: 'Ran a command', detail: 'ls' },
    read: name => ({ tool: 'command_execution', label: 'Ran a command', detail: `cat ${name}` }),
    write: name => ({ tool: 'file_change', label: `Created ${name}`, detail: '' }),
    edit: name => ({ tool: 'file_change', label: `Edited ${name}`, detail: '' }),
    usage: { tokens: { input: 24180, output: 612 } },
  },
}

const PLAN = ['Tìm nguồn tham khảo', 'Soạn bản nháp', 'Kiểm tra lại trước khi gửi']

function firstRun(prompt: string, started: AgentEvent, agent: AgentId): Item[] {
  const [title = ''] = prompt.split('\n')
  const name = prompt.match(/(?:lưu vào|save (?:it )?(?:to|as))\s+([\w.-]+\.(?:md|txt|csv))\b/i)?.[1] ?? 'draft.md'
  const text = `# ${title}\n\n## Tóm tắt\n- Mục tiêu: ${title}\n- Phạm vi: các điểm chính cần người phụ trách quyết định.\n\n## Rủi ro chính\n1. Thời hạn và nghĩa vụ chưa được ghi rõ.\n2. Chi phí phát sinh ngoài dự toán.\n\n## Bước tiếp theo\n- Rà soát với người phụ trách trước khi gửi khách hàng.\n`
  const plan = (done: number): AgentEvent => ({ type: 'plan', items: PLAN.map((text, i): PlanItem => ({ text, state: i < done ? 'completed' : i === done ? 'inProgress' : 'pending' })) })
  return [
    { event: started },
    { event: { type: 'text', text: `Tôi sẽ xem thư mục công việc, tìm nguồn tham khảo rồi soạn ${name}.` } },
    { event: plan(0) },
    { event: { type: 'step', id: 'p1', ...AGENT[agent].look } },
    { event: { type: 'stepDone', id: 'p1', ok: true } },
    { event: { type: 'step', id: 'p2', tool: 'WebSearch', label: `Searched the web for “${short(title)}”`, detail: '' } },
    { event: { type: 'stepDone', id: 'p2', ok: true } },
    { event: plan(1) },
    { event: { type: 'step', id: 'p3', ...AGENT[agent].write(name, text) } },
    { event: { type: 'stepDone', id: 'p3', ok: true }, write: { name, text } },
    { event: plan(3) },
    { event: { type: 'done', text: `Tôi đã soạn ${name} với phần tóm tắt, rủi ro chính và bước tiếp theo. Tệp nằm trong phần Files của phiên này.`, ...AGENT[agent].usage } },
  ]
}

function revision(prompt: string, started: AgentEvent, file: FolderEntry, agent: AgentId): Item[] {
  const text = `${file.text.trimEnd()}\n\n## Bổ sung\n- ${prompt.split('\n').at(-1)}\n`
  return [
    { event: started },
    { event: { type: 'text', text: `Tôi sẽ đọc lại ${file.name} và cập nhật theo yêu cầu.` } },
    { event: { type: 'step', id: 'p1', ...AGENT[agent].read(file.name) } },
    { event: { type: 'stepDone', id: 'p1', ok: true } },
    { event: { type: 'step', id: 'p2', ...AGENT[agent].edit(file.name) } },
    { event: { type: 'stepDone', id: 'p2', ok: true }, write: { name: file.name, text } },
    { event: { type: 'done', text: `Tôi đã cập nhật ${file.name} theo yêu cầu.`, ...AGENT[agent].usage } },
  ]
}

function emit(run: PreviewRun, event: AgentEvent): void {
  run.events.push(event)
  if (TERMINAL.has(event.type)) {
    run.ended = true
    run.timers.forEach(clearTimeout)
  }
  run.listeners.forEach(listener => listener())
}

export const preview: Engine = {
  async start({ taskId, prompt, sessionId, agent = 'claude', model }) {
    const id = `preview-run-${++count}-${Date.now().toString(36)}`
    const run: PreviewRun = { events: [], listeners: new Set(), timers: [], ended: false, began: Date.now() }
    runs.set(id, run)
    if (!folders.has(taskId)) folders.set(taskId, new Map())
    const folder = folders.get(taskId)!
    const latest = newest(folder)
    const started = { type: 'started', sessionId: sessionId || `preview-${agent}-${taskId}`, ...(model && { model }) }
    const items = latest ? revision(prompt, started, latest, agent) : firstRun(prompt, started, agent)
    run.timers = items.map(({ event, write }, i) => setTimeout(() => {
      if (write) folder.set(write.name, { ...write, modified: new Date().toISOString() })
      emit(run, event.type === 'done' ? { ...event, durationMs: Date.now() - run.began } : event)
    }, STEP_MS * (i + 1)))
    return id
  },
  subscribe(runId, onEvent) {
    const run = runs.get(runId)
    let seen = 0
    const listener = () => {
      while (seen < run!.events.length) onEvent(run!.events[seen++]!)
      if (run!.ended) run!.listeners.delete(listener)
    }
    if (!run) {
      setTimeout(() => onEvent({ type: 'failed', error: 'This preview run is no longer available.' }))
      return () => {}
    }
    run.listeners.add(listener)
    setTimeout(listener)
    return () => run.listeners.delete(listener)
  },
  async stop(runId) {
    const run = runs.get(runId)
    if (run && !run.ended) emit(run, { type: 'stopped' })
  },
  async files(taskId) {
    return [...(folders.get(taskId)?.values() ?? [])]
      .map(({ name, text, modified }) => ({ name, size: new Blob([text]).size, modified }))
      .sort((a, b) => b.modified.localeCompare(a.modified))
  },
  async readFile(taskId, name) {
    const file = folders.get(taskId)?.get(name)
    if (!file) throw new Error('This file is no longer in the session folder.')
    return file.text
  },
}
