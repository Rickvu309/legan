import { getState, update, uid } from '../../lib/store.js'
import { canAssign } from './access.js'
import { unreadCount } from './data.js'

export function updateInbox(fn) {
  update(s => { const inbox = fn(s.inbox); return { inbox, inboxUnread: unreadCount(inbox) } })
}

export const clock = () => new Date().toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })

const sentence = s => { const t = s.trim().replace(/\s+/g, ' '); return t.charAt(0).toUpperCase() + t.slice(1).replace(/[.!?]+$/, '') }

// A chat with Legan, in Work or the agent panel. Work on an issue is an agent session (sessions.js), not a chat.
export function newRun({ prompt, team, project, sources = [], issue = null, title, model, files = [], connection }) {
  const state = getState()
  const projectTeam = state.projects.find(p => p.id === project)?.team
  if (project && (!projectTeam || !canAssign(state, projectTeam))) return null
  const target = state.issues.find(i => i.id === issue)?.team || projectTeam || team
  if (!canAssign(state, target)) return null
  const text = prompt.trim()
  const run = {
    id: uid('run'), kind: 'chat', title: title || sentence(text).slice(0, 60), prompt: text, issue, model, team: target || null, project: project || null,
    status: 'ready', startedAt: clock(), createdAt: new Date().toISOString(), messages: [], sources,
    // This preview keeps attachment names in memory. No file contents are uploaded.
    files, connection: state.connections.find(c => c.id === connection && c.status === 'connected')?.id,
  }
  run.model = model || state.agentModel
  run.sessionOnly = true
  update(s => ({ runs: [run, ...s.runs] }))
  return run.id
}

// A new message moves the chat up in Work (updatedAt); the person's own message also reopens it if it was done (askedAt).
export const patchRun = (id, changes) => update(s => ({
  runs: s.runs.map(r => {
    if (r.id !== id) return r
    const next = { ...r, ...(typeof changes === 'function' ? changes(r) : changes) }
    if (next.messages === r.messages || next.messages.length <= (r.messages?.length ?? 0)) return next
    const at = new Date().toISOString()
    return { ...next, updatedAt: at, ...(next.messages.at(-1)?.role === 'user' && { askedAt: at }) }
  }),
}))
