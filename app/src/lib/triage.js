import { dueFields, issueIdSource } from './issueFields.js'

export const TRIAGE = 'triage'

const SOURCES = {
  email: { label: 'Email', icon: 'mail', noun: 'an email', via: 'by email' },
  telegram: { label: 'Telegram', icon: 'telegram', noun: 'a Telegram message', via: 'on Telegram' },
}

export const KNOWN_SOURCES = Object.keys(SOURCES)

export function sourceOf(kind) {
  if (Object.hasOwn(SOURCES, kind)) return { id: kind, ...SOURCES[kind] }
  const id = String(kind || 'channel')
  const label = id.charAt(0).toUpperCase() + id.slice(1)
  return { id, label, icon: 'chat', noun: `a ${label} message`, via: `on ${label}` }
}

export const defaultStatus = team => team?.defaultStatus || 'backlog'

const open = t => t && !t.archived && t.joined !== false
export function triageTeam(channel, teams) {
  return teams.find(t => t.id === channel?.team && open(t)) || teams.find(open) || null
}

export const inTriage = (issues, teamId) => issues.filter(i => i.status === TRIAGE && i.team === teamId)

export function showsTriage(team, { issues, channels, teams }) {
  if (inTriage(issues, team.id).length) return true
  return Object.values(channels || {}).some(ch => ch.status === 'connected' && triageTeam(ch, teams)?.id === team.id)
}

export function triageList(issues, teamId, { order = 'new', filters = [] } = {}) {
  const value = (field, i) => (field === 'source' ? i.source?.kind : i.source?.from) ?? 'none'
  const list = inTriage(issues, teamId).filter(i => filters.every(f => f.values.includes(value(f.field, i)) !== !!f.not))
  return order === 'old' ? list.reverse() : list
}

export const senderName = issue => issue.source?.name || issue.source?.from || ''

export function ago(iso, now = Date.now()) {
  const time = Date.parse(iso)
  if (Number.isNaN(time)) return ''
  const minutes = Math.max(0, Math.floor((now - time) / 60000))
  if (minutes < 1) return 'Just now'
  if (minutes < 60) return minutes + 'm ago'
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return hours + 'h ago'
  const days = Math.floor(hours / 24)
  if (days < 30) return days % 7 === 0 ? days / 7 + 'w ago' : days + 'd ago'
  return days < 365 ? Math.floor(days / 30) + 'mo ago' : Math.floor(days / 365) + 'y ago'
}

export function nextPick(before, ids, picked) {
  if (!picked || ids.includes(picked)) return picked
  const at = before.indexOf(picked)
  if (at < 0) return null
  return before.slice(at + 1).find(id => ids.includes(id)) ?? before.slice(0, at).reverse().find(id => ids.includes(id)) ?? null
}

const COMMAND = /^\/new(@\w+)?\s*/i
const oneLine = text => text.trim().replace(/\s+/g, ' ')

function messageTitle(m) {
  const subject = m.channel === 'email' && m.subject && oneLine(m.subject)
  const line = (m.text || '').replace(COMMAND, '').split('\n').find(l => l.trim())
  const title = subject || (line ? oneLine(line) : '')
  if (!title) return `Request from ${sourceOf(m.channel).label}`
  return title.length > 80 ? title.slice(0, 79).trimEnd() + '…' : title
}

const messageBody = m => (m.text || '').replace(COMMAND, '').trim()

export function routeMessage(m, channels) {
  const ch = channels?.[m.channel]
  if (!ch || ch.status !== 'connected') return { routing: 'ignored', match: 'not_connected' }
  if (m.autoReply) return { routing: 'ignored', match: 'auto_reply' }
  if (m.channel === 'email') {
    const allowed = (ch.allowedSenders || []).includes(String(m.from).toLowerCase())
    return allowed ? { routing: 'triage', match: 'new_thread' } : { routing: 'ignored', match: 'unknown_sender' }
  }
  const linked = ch.username && String(m.from).replace(/^@/, '').toLowerCase() === ch.username.toLowerCase()
  if (!linked) return { routing: 'ignored', match: 'unknown_sender' }
  return { routing: 'triage', match: COMMAND.test(m.text || '') ? 'command' : 'plain' }
}

export function senderOf(m, state) {
  if (m.channel === 'telegram') return state.session.me
  const from = String(m.from).toLowerCase()
  return state.people.find(p => p.email?.toLowerCase() === from)?.id ?? null
}

export function issueFromMessage(m, { id, team, creator }) {
  return {
    id, team, title: messageTitle(m), description: messageBody(m), status: TRIAGE, priority: 'none',
    assignee: null, creator, labels: [], project: null, ...dueFields(null), parent: null, subscribed: true,
    source: { kind: m.channel, from: m.from, name: m.fromName || null, message: m.id, at: m.receivedAt },
  }
}

export function intake(state, message, { time = '', force = false } = {}) {
  const route = force ? { routing: 'triage', match: 'confirmed' } : routeMessage(message, state.channels)
  if (route.routing !== 'triage') return { message: { ...message, ...route, issue: null }, issue: null, notification: null, activity: null }
  const team = triageTeam(state.channels[message.channel], state.teams)
  if (!team) return { message: { ...message, routing: 'held', match: 'no_team', issue: null }, issue: null, notification: null, activity: null }
  const id = issueIdSource(state)(team.id)
  const creator = senderOf(message, state) ?? state.session.me
  const issue = issueFromMessage(message, { id, team: team.id, creator })
  const source = sourceOf(message.channel)
  const activity = { id: 'act-' + message.id, kind: 'event', who: creator, text: `created the issue from ${source.noun}`, time }
  const notification = {
    id: 'n-' + message.id, issue: id, who: creator, kind: 'triage', line: `New request in ${team.name} Triage from ${source.label}`,
    time: time.replace(/\s?[AP]M$/, ''), read: false, archived: false, snoozed: null,
    body: {
      time, text: issue.description,
      card: { icon: source.icon, title: issue.title, meta: [message.from, 'In Triage'], to: '/issue/' + id },
      actions: ['issue'], reply: 'Reply…',
    },
  }
  return { message: { ...message, ...route, issue: id }, issue, notification, activity }
}

export function acceptChanges(issue, team) {
  if (issue?.status !== TRIAGE) return null
  return { status: defaultStatus(team) }
}

export function declineChanges(issue, reason = '') {
  if (issue?.status !== TRIAGE) return null
  const why = reason.trim()
  return { status: 'canceled', declined: why ? { reason: why } : {} }
}
