import { firstLine, isLive, isUnread, latestRun, sessionState, statusLine } from './agentSession.js'

// What the Work sidebar lists, the way Linear's Workbench does. Work is an inbox of Legan's sessions and chats:
// a session stays in the open list until the person marks it done, however it ended. Open work groups under its
// project; a session started from another nests under it; Done waits at the bottom.
//
// workList({ sessions, chats, projects, issues, show, grouping, ordering, query, collapseRunning, autoArchive, archive, now })
//   grouping: 'project' (the default) or 'none'. ordering: 'activity' (latest first, the default) or 'created'.
//   autoArchive: 'never' or a duration ('12h', '1d', '1w'): Done work older than that counts as archived.
//   archive: list archived work only, newest first, with no sections.
//   → { groups: [{ id, name, items }], loose: Item[], running: Item[], done: Item[], live, total }
// Item { id, kind: 'session'|'chat', title, subtitle, status, unread, icon, issue, issueStatus, time, createdAt,
//        live, done, pinned, snooze, parent, faded?, children: Item[] }
//   status: the WorkSessionItem mark. icon: where it runs: server (this computer), documents (a document); none for a chat.
//   issueStatus: the status of the issue the session works on. time: the latest activity, ISO.
//   faded: a parent shown only for context, because the parent itself sits in another section.
//
// Triage fields, the same on sessions and chats: doneAt, snooze ('attention' or an ISO time), pinned, markedUnread,
// archivedAt, parent. A prompt after doneAt reopens the work, so replying to done work brings it back.

const MARK = { pending: 'idle', active: 'running', awaitingInput: 'needs-review', complete: 'done', error: 'failed', stopped: 'done', stale: 'idle' }
const SPAN = { '12h': 12 * 3600e3, '1d': 24 * 3600e3, '1w': 7 * 24 * 3600e3 }

const after = (a, b) => !!a && (!b || a > b)

function sessionItem(s, issues) {
  const live = isLive(latestRun(s))
  const last = s.activities.at(-1)
  const asked = s.activities.findLast(a => a.type === 'prompt')?.at
  const issue = s.issue ? issues.find(i => i.id === s.issue) : null
  return {
    id: s.id, kind: 'session', title: s.title, subtitle: statusLine(s), status: live ? 'running' : MARK[sessionState(s)],
    unread: isUnread(s) || !!s.markedUnread, icon: s.document ? 'documents' : 'server', issue: s.issue ?? null, issueStatus: issue?.status ?? null,
    time: last?.at ?? s.createdAt, createdAt: s.createdAt, live, done: !!s.doneAt && !after(asked, s.doneAt),
    doneAt: s.doneAt ?? null, pinned: !!s.pinned, snooze: s.snooze ?? null, archivedAt: s.archivedAt ?? null,
    project: s.project ?? null, parent: s.parent ?? null, children: [],
  }
}

function chatItem(r) {
  const live = !!r.busy
  return {
    id: r.id, kind: 'chat', title: r.title, subtitle: r.live || (r.busy ? 'Working…' : firstLine(r.messages?.at(-1)?.text) || 'New chat'),
    status: live ? 'running' : 'idle', unread: !!r.markedUnread, icon: null, issue: r.issue ?? null, issueStatus: null,
    time: r.updatedAt ?? r.createdAt ?? null, createdAt: r.createdAt ?? null, live, done: !!r.doneAt && !after(r.askedAt, r.doneAt),
    doneAt: r.doneAt ?? null, pinned: !!r.pinned, snooze: r.snooze ?? null, archivedAt: r.archivedAt ?? null,
    project: r.project ?? null, parent: r.parent ?? null, children: [],
  }
}

// Snoozed until it needs you: hidden while Legan works. Snoozed until a time: hidden until then.
export const isSnoozed = (item, now) => item.snooze === 'attention' ? item.live : !!item.snooze && item.snooze > now

function archived(item, autoArchive, now) {
  if (item.archivedAt) return true
  const span = SPAN[autoArchive]
  return !!span && item.done && !!item.doneAt && Date.parse(now) - Date.parse(item.doneAt) > span
}

// Pinned work first, then the latest activity (or the newest) first. Items without a time keep their order.
function sorter(ordering) {
  const key = item => (ordering === 'created' ? item.createdAt : item.time) ?? ''
  return (a, b) => (b.pinned - a.pinned) || (key(a) < key(b) ? 1 : key(a) > key(b) ? -1 : 0)
}

// Nests each item under its parent. A parent in this section takes its children; a parent in another section
// appears here faded, once, for context; an unknown parent leaves the child at the top.
function nest(items, everyone, sort) {
  const here = new Map(items.map(i => [i.id, i]))
  const ghosts = new Map()
  const top = []
  for (const item of [...items].sort(sort)) {
    const parentId = item.parent !== item.id ? item.parent : null
    if (parentId && here.has(parentId)) { here.get(parentId).children.push(item); continue }
    const elsewhere = parentId && everyone.get(parentId)
    if (!elsewhere) { top.push(item); continue }
    let ghost = ghosts.get(parentId)
    if (!ghost) {
      ghost = { ...elsewhere, faded: true, children: [] }
      ghosts.set(parentId, ghost)
      top.push(ghost)
    }
    ghost.children.push(item)
  }
  return top
}

export function workList({
  sessions = [], chats = [], projects = [], issues = [], show = 'all', grouping = 'project', ordering = 'activity',
  query = '', collapseRunning = false, autoArchive = 'never', archive = false, now = new Date().toISOString(),
}) {
  const q = query.trim().toLowerCase()
  const sort = sorter(ordering)
  const all = [
    ...(show === 'chat' ? [] : sessions.map(s => sessionItem(s, issues))),
    ...(show === 'action' ? [] : chats.map(chatItem)),
  ]
  const kept = all.filter(i => archive === archived(i, autoArchive, now))
  const everyone = new Map(kept.map(i => [i.id, i]))
  const listed = kept.filter(i => (archive || !isSnoozed(i, now)) && (!q || i.title.toLowerCase().includes(q)))
  if (archive) return { groups: [], loose: listed.sort(sort), running: [], done: [], live: 0, total: listed.length }

  const section = i => i.done ? 'done' : collapseRunning && i.live ? 'running' : 'open'
  const pick = name => nest(listed.filter(i => section(i) === name), everyone, sort)

  const groups = []
  const loose = []
  for (const item of pick('open')) {
    const project = grouping === 'project' && item.project && projects.find(p => p.id === item.project)
    if (!project) { loose.push(item); continue }
    let group = groups.find(g => g.id === project.id)
    if (!group) groups.push(group = { id: project.id, name: project.name, items: [] })
    group.items.push(item)
  }
  return {
    groups,
    loose,
    running: pick('running'),
    done: pick('done'),
    live: listed.filter(i => i.live).length,
    total: listed.length,
  }
}

// One session or chat as its Work row describes it (no children), for the session header and its menu.
export function itemFor(state, id) {
  const session = state.agentSessions.find(s => s.id === id)
  if (session) return sessionItem(session, state.issues)
  const chat = state.runs.find(r => r.id === id)
  return chat ? chatItem(chat) : null
}
