import { SESSION_MARK, STATE_LABEL, firstLine, isLive, isUnread, latestRun, sessionMark, sessionState, statusLine } from '../../lib/agent/agentSession.ts'
import { checkingOn, waitingForComputer, waitingOf } from './waiting.js'
import { askedText } from './quote.js'
import { withRerun } from './rerun.js'
import { sessionDocumentIds } from './sessionDocuments.js'
import { documentMark } from '../../lib/documentMark.ts'

export const MARK = SESSION_MARK
const SPAN = { '12h': 12 * 3600e3, '1d': 24 * 3600e3, '1w': 7 * 24 * 3600e3 }

const after = (a, b) => !!a && (!b || a > b)
const MEANINGFUL = new Set(['prompt', 'response', 'elicitation', 'error'])
const latest = times => times.reduce((max, t) => after(t, max) ? t : max, null)

const activityAt = s => latest([s.activities.findLast(a => MEANINGFUL.has(a.type))?.at, ...s.runs.map(r => r.endedAt)]) ?? s.createdAt

export const isDeck = doc => doc?.kind === 'deck'

export function threadDocumentId(session) {
  const ids = sessionDocumentIds(session)
  return ids.includes(session.document) ? session.document : ids.at(-1) ?? null
}

export const sessionName = (s, issue) => s.title?.trim() || issue?.title || firstLine(askedText(s.activities.find(a => a.type === 'prompt')?.body)) || 'Untitled session'

function sessionItem(s, issues, agentRuns, decks, computers) {
  const run = latestRun(s)
  const live = isLive(run)
  const waiting = waitingOf(run, agentRuns)
  const checking = !waiting && checkingOn(run, agentRuns, computers)
  const named = threadDocumentId(s)
  const asked = s.activities.findLast(a => a.type === 'prompt')?.at
  const issue = s.issue ? issues.find(i => i.id === s.issue) : null
  const state = sessionState(s)
  const status = waiting || checking ? 'waiting' : sessionMark(s)
  return {
    id: s.id, kind: 'session', title: sessionName(s, issue), subtitle: checking ? waitingForComputer(checking, { short: true }) : statusLine(s, waiting), status,
    statusLabel: status === MARK[state] && status !== 'idle' ? STATE_LABEL[state] : null, state,
    unread: isUnread(s) || !!s.markedUnread, icon: named ? documentMark(decks?.get(named)) : 'server', issue: s.issue ?? null, issueStatus: issue?.status ?? null,
    time: activityAt(s), createdAt: s.createdAt, live, done: !!s.doneAt && !after(asked, s.doneAt),
    doneAt: s.doneAt ?? null, pinned: !!s.pinned, snooze: s.snooze ?? null, archivedAt: s.archivedAt ?? null,
    project: s.project ?? null, parent: s.parent ?? null, children: [],
  }
}

function pendingItem(id, { input, at, error, stopping, stoppedAt }, decks) {
  return {
    id, kind: 'session', pending: true, title: input.title?.trim() || firstLine(askedText(input.message)) || 'Untitled session',
    subtitle: stoppedAt ? 'Stopped' : stopping ? 'Stopping…' : error ? 'Couldn’t start' : 'Sending…',
    status: stoppedAt ? MARK.stopped : stopping ? MARK.stopping : error ? 'failed' : 'running', unread: false, icon: input.documentId ? documentMark(decks?.get(input.documentId)) : 'server', issue: input.issueId ?? null, issueStatus: null,
    time: at, createdAt: at, live: false, done: false, doneAt: null, pinned: false, snooze: null, archivedAt: null,
    project: input.projectId ?? null, parent: null, children: [],
  }
}

function chatItem(r) {
  const live = !!r.busy
  return {
    id: r.id, kind: 'chat', title: r.title, subtitle: r.live || (r.busy ? 'Working…' : firstLine(askedText(r.messages?.at(-1)?.text)) || 'New chat'),
    status: live ? 'running' : 'idle', unread: !!r.markedUnread, icon: null, issue: r.issue ?? null, issueStatus: null,
    time: r.updatedAt ?? r.createdAt ?? null, createdAt: r.createdAt ?? null, live, done: !!r.doneAt && !after(r.askedAt, r.doneAt),
    doneAt: r.doneAt ?? null, pinned: !!r.pinned, snooze: r.snooze ?? null, archivedAt: r.archivedAt ?? null,
    project: r.project ?? null, parent: r.parent ?? null, children: [],
  }
}

export const isSnoozed = (item, now) => item.snooze === 'attention' ? item.live : !!item.snooze && item.snooze > now

function archived(item, autoArchive, now) {
  if (item.archivedAt) return true
  const span = SPAN[autoArchive]
  return !!span && item.done && !!item.doneAt && Date.parse(now) - Date.parse(item.doneAt) > span
}

function sorter(ordering) {
  const key = item => (ordering === 'created' ? item.createdAt : item.time) ?? ''
  return (a, b) => (b.pinned - a.pinned) || (key(a) < key(b) ? 1 : key(a) > key(b) ? -1 : 0)
}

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

const dayOf = value => {
  if (!value || !/^\d{4}-\d{2}-\d{2}/.test(value)) return value || null
  return new Date(value).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' })
}

const filled = value => typeof value === 'string' ? value.trim() || null : value ?? null

function tellApart(set, ways, parts, numbers) {
  if (set.length < 2) return
  const [way, ...rest] = ways
  if (!way) {
    set.forEach((p, i) => { if (i) numbers.set(p, i + 1) })
    return
  }
  const bySame = new Map()
  for (const p of set) bySame.set(way(p), [...(bySame.get(way(p)) ?? []), p])
  if (bySame.size > 1) for (const p of set) if (way(p) != null) parts.get(p).push(way(p))
  for (const same of bySame.values()) tellApart(same, rest, parts, numbers)
}

export function projectNames(projects, teams = []) {
  const ways = [
    p => filled(teams.find(t => t.id === p.team)?.key ?? p.team?.toUpperCase()),
    p => filled(dayOf(filled(p.target))),
    p => filled(p.client),
  ]
  const byName = new Map()
  for (const p of projects) {
    const name = p.name.trim().toLowerCase()
    byName.set(name, [...(byName.get(name) ?? []), p])
  }
  const names = new Map()
  for (const same of byName.values()) {
    if (same.length < 2) continue
    const parts = new Map(same.map(p => [p, []]))
    const numbers = new Map()
    tellApart(same, ways, parts, numbers)
    const seen = new Set()
    for (const p of same) {
      const hint = parts.get(p).join(', ')
      let n = numbers.get(p) ?? null
      while (seen.has(hint + '|' + n)) n = (n ?? 1) + 1
      seen.add(hint + '|' + n)
      const suffix = n ? '(' + n + ')' : null
      names.set(p.id, { name: suffix ? p.name.trim() + ' ' + suffix : p.name, base: suffix ? p.name.trim() : p.name, suffix, hint: hint || null })
    }
  }
  return names
}

export const projectLabel = (name, hint) => hint ? name + ', ' + hint : name

export function workList({
  sessions = [], pending = {}, chats = [], projects = [], teams = [], issues = [], agentRuns = [], decks = null, computers = [], rerunning = {}, show = 'all', grouping = 'project', ordering = 'activity',
  query = '', collapseRunning = false, autoArchive = 'never', archive = false, now = new Date().toISOString(),
}) {
  const q = query.trim().toLowerCase()
  const sort = sorter(ordering)
  const all = [
    ...(show === 'chat' ? [] : sessions.map(s => sessionItem(withRerun(s, rerunning?.[s.id]), issues, agentRuns, decks, computers))),
    ...(show === 'chat' ? [] : Object.entries(pending ?? {}).filter(([id]) => !sessions.some(s => s.id === id)).map(([id, p]) => pendingItem(id, p, decks))),
    ...(show === 'action' ? [] : chats.map(chatItem)),
  ]
  const kept = all.filter(i => archive === archived(i, autoArchive, now))
  const everyone = new Map(kept.map(i => [i.id, i]))
  const listed = kept.filter(i => (archive || !isSnoozed(i, now)) && (!q || i.title.toLowerCase().includes(q)))
  if (archive) return { groups: [], loose: listed.sort(sort), running: [], done: [], live: 0, total: listed.length }

  const shown = new Map(listed.map(i => [i.id, i]))
  const own = i => i.done ? 'done' : collapseRunning && i.live ? 'running' : 'open'
  const section = (i, seen = new Set()) => {
    const parent = i.parent !== i.id && !seen.has(i.id) && shown.get(i.parent)
    if (!i.done || !parent) return own(i)
    const above = section(parent, seen.add(i.id))
    return above === 'done' ? 'done' : above
  }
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
  const names = projectNames(projects.filter(p => groups.some(g => g.id === p.id)), teams)
  for (const group of groups) Object.assign(group, { base: group.name, suffix: null, hint: null }, names.get(group.id))
  return {
    groups,
    loose,
    running: pick('running'),
    done: pick('done'),
    live: listed.filter(i => i.live).length,
    total: listed.length,
  }
}

export function itemFor(state, id) {
  const session = state.agentSessions.find(s => s.id === id)
  if (session) return sessionItem(withRerun(session, state.rerunning?.[id]), state.issues, state.agentRuns, new Map((state.documents ?? []).filter(isDeck).map(d => [d.id, d])))
  const chat = state.runs.find(r => r.id === id)
  return chat ? chatItem(chat) : null
}

function rankOf(list) {
  const rank = new Map()
  const walk = items => items.forEach(i => { rank.set(i.id, rank.size); walk(i.children) })
  list.groups.forEach(g => { rank.set('group:' + g.id, rank.size); walk(g.items) })
  for (const items of [list.loose, list.running, list.done]) walk(items)
  return rank
}

function keep(items, rank, key = i => i.id) {
  const known = items.filter(i => rank.has(key(i))).sort((a, b) => rank.get(key(a)) - rank.get(key(b)))
  let next = 0
  return items.map(i => rank.has(key(i)) ? known[next++] : i)
}

export function holdOrder(list, shown) {
  const rank = rankOf(shown)
  const rows = items => keep(items, rank).map(i => i.children.length ? { ...i, children: rows(i.children) } : i)
  return {
    ...list,
    groups: keep(list.groups, rank, g => 'group:' + g.id).map(g => ({ ...g, items: rows(g.items) })),
    loose: rows(list.loose),
    running: rows(list.running),
    done: rows(list.done),
  }
}

export const chatCount = items => items.reduce((n, i) => n + (i.faded ? 0 : 1) + chatCount(i.children), 0)

export function visibleIds(list, { closedGroups = [], runningOpen = false, doneOpen = true } = {}) {
  const ids = []
  const walk = items => items.forEach(i => { if (!i.faded) ids.push(i.id); walk(i.children) })
  list.groups.forEach(g => { if (!closedGroups.includes(g.id)) walk(g.items) })
  walk(list.loose)
  if (runningOpen) walk(list.running)
  if (doneOpen) walk(list.done)
  return ids
}
