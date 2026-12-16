import { firstLine, isLive, isUnread, latestRun, sessionState, statusLine } from './agentSession.js'

// What the Work sidebar lists, the way Linear's Workbench does: open work grouped under its project, then work
// without a project; a session started from another nests under it; finished sessions wait in Done.
// With collapseRunning on, sessions Legan is still running wait in Running until they need the person.
//
// workList({ sessions, chats, projects, show, grouping, query, collapseRunning })
//   grouping: 'project' (the default) or 'none', which lists open work without project headers.
//   → { groups: [{ id, name, items }], loose: Item[], running: Item[], done: Item[], live: number, total: number }
// Item { id, kind: 'session'|'chat', title, subtitle, status, unread, icon, children: Item[] }
//   status: the WorkSessionItem mark. icon: documents for a session on a document, server for code, asChat for a chat.

const MARK = { pending: 'idle', active: 'running', awaitingInput: 'needs-review', complete: 'done', error: 'failed', stopped: 'done', stale: 'idle' }
const FINISHED = new Set(['complete', 'stopped'])

function sessionItem(s) {
  const state = sessionState(s)
  const live = isLive(latestRun(s))
  return {
    item: { id: s.id, kind: 'session', title: s.title, subtitle: statusLine(s), status: live ? 'running' : MARK[state], unread: isUnread(s), icon: s.document ? 'documents' : 'server', children: [] },
    project: s.project ?? null, parent: s.parent ?? null, live, finished: !live && FINISHED.has(state),
  }
}

function chatItem(r) {
  return {
    item: { id: r.id, kind: 'chat', title: r.title, subtitle: r.live || (r.busy ? 'Working…' : firstLine(r.messages?.at(-1)?.text) || 'New chat'), status: r.busy ? 'running' : 'idle', unread: false, icon: 'asChat', children: [] },
    project: r.project ?? null, parent: null, live: !!r.busy, finished: false,
  }
}

// Nests each entry under its parent when the parent is in the same list; the rest stay at the top, in order.
function nest(entries) {
  const byId = new Map(entries.map(e => [e.item.id, e]))
  const top = []
  for (const e of entries) {
    const parent = e.parent && e.parent !== e.item.id && byId.get(e.parent)
    if (parent) parent.item.children.push(e.item)
    else top.push(e)
  }
  return top
}

export function workList({ sessions = [], chats = [], projects = [], show = 'all', grouping = 'project', query = '', collapseRunning = false }) {
  const q = query.trim().toLowerCase()
  const entries = [
    ...(show === 'chat' ? [] : sessions.map(sessionItem)),
    ...(show === 'action' ? [] : chats.map(chatItem)),
  ].filter(e => !q || e.item.title.toLowerCase().includes(q))
  const section = e => e.finished ? 'done' : collapseRunning && e.live ? 'running' : 'open'
  const pick = name => nest(entries.filter(e => section(e) === name))

  const groups = []
  const loose = []
  for (const e of pick('open')) {
    const project = grouping === 'project' && e.project && projects.find(p => p.id === e.project)
    if (!project) { loose.push(e.item); continue }
    let group = groups.find(g => g.id === project.id)
    if (!group) groups.push(group = { id: project.id, name: project.name, items: [] })
    group.items.push(e.item)
  }
  return {
    groups,
    loose,
    running: pick('running').map(e => e.item),
    done: pick('done').map(e => e.item),
    live: entries.filter(e => e.live).length,
    total: entries.length,
  }
}
