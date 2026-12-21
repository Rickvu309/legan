import { getState, update, uid } from '../../lib/store.ts'
import { canAssign } from './access.ts'
import { unreadCount } from './data.ts'
import { available } from '../../lib/available.ts'
import type { AgentChat } from '../../../../shared/index.ts'
import type { AppState } from '../../lib/store.ts'

type RunInput = {
  prompt: string
  team?: string | null | undefined
  project?: string | null | undefined
  sources?: string[] | undefined
  issue?: string | null | undefined
  title?: string | undefined
  model?: string | undefined
  files?: string[] | undefined
  connection?: string | undefined
}

type RunChanges = Partial<AgentChat>

export function updateInbox(fn: (inbox: AppState['inbox']) => AppState['inbox']): void {
  update(s => { const inbox = fn(s.inbox); return { inbox, inboxUnread: unreadCount(inbox) } })
}

export const clock = (): string => new Date().toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })

const sentence = (s: string): string => { const t = s.trim().replace(/\s+/g, ' '); return t.charAt(0).toUpperCase() + t.slice(1).replace(/[.!?]+$/, '') }

export function newRun({ prompt, team, project, sources = [], issue = null, title, model, files = [], connection }: RunInput): string | null {
  if (!available('localRunner')) return null
  const state = getState()
  const projectTeam = state.projects.find(p => p.id === project)?.team
  if (project && (!projectTeam || !canAssign(state, projectTeam))) return null
  const target = state.issues.find(i => i.id === issue)?.team || projectTeam || team
  if (!canAssign(state, target)) return null
  const text = prompt.trim()
  const run: AgentChat = {
    id: uid('run'), kind: 'chat', title: title || sentence(text).slice(0, 60), prompt: text, issue, model, team: target || null, project: project || null,
    status: 'ready', startedAt: clock(), createdAt: new Date().toISOString(), messages: [], sources,
    files, connection: state.connections.find(c => c.id === connection && c.status === 'connected')?.id,
  }
  run.model = model || state.agentModel
  run.sessionOnly = true
  update(s => ({ runs: [run, ...s.runs] }))
  return run.id
}

export const patchRun = (id: string, changes: RunChanges | ((r: AgentChat) => RunChanges)): void => update(s => ({
  runs: s.runs.map(r => {
    if (r.id !== id) return r
    const next = { ...r, ...(typeof changes === 'function' ? changes(r) : changes) }
    if (next.messages === r.messages || next.messages.length <= (r.messages?.length ?? 0)) return next
    const at = new Date().toISOString()
    return { ...next, updatedAt: at, ...(next.messages.at(-1)?.role === 'user' && { askedAt: at }) }
  }),
}))
