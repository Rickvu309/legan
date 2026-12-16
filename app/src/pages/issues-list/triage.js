// Triage, the way Linear Asks works: a request that arrives by email or Telegram becomes an issue in the team's Triage.
// Someone accepts it (it moves to the team's default status) or declines it (it moves to Canceled).
// Pure functions over plain state, so the contract tests run them without the store.
import { dueFields, issueIdSource } from '../issue/fields.js'

export const TRIAGE = 'triage'

export const SOURCES = {
  email: { label: 'Email', icon: 'mail', noun: 'an email' },
  telegram: { label: 'Telegram', icon: 'telegram', noun: 'a Telegram message' },
}

// Where an accepted issue goes. A team can name its own default status; otherwise Backlog, like a new issue.
export const defaultStatus = team => team?.defaultStatus || 'backlog'

const open = t => t && !t.archived && t.joined !== false
// The team a channel's requests go to: the one it names, else the first team you belong to.
export function triageTeam(channel, teams) {
  return teams.find(t => t.id === channel?.team && open(t)) || teams.find(open) || null
}

export const inTriage = (issues, teamId) => issues.filter(i => i.status === TRIAGE && i.team === teamId)

// Linear shows Triage under a team once it has something in it, or once a channel feeds it.
export function showsTriage(team, { issues, channels, teams }) {
  if (inTriage(issues, team.id).length) return true
  return Object.values(channels || {}).some(ch => ch.status === 'connected' && triageTeam(ch, teams)?.id === team.id)
}

/* ---------- Message to issue ---------- */

const COMMAND = /^\/new(@\w+)?\s*/i
const oneLine = text => text.trim().replace(/\s+/g, ' ')

// The subject is the title. A Telegram message has none, so its first line is.
export function messageTitle(m) {
  const subject = m.channel === 'email' && m.subject && oneLine(m.subject)
  const line = (m.text || '').replace(COMMAND, '').split('\n').find(l => l.trim())
  const title = subject || (line ? oneLine(line) : '')
  if (!title) return `Request from ${SOURCES[m.channel]?.label || 'a channel'}`
  return title.length > 80 ? title.slice(0, 79).trimEnd() + '…' : title
}

// The body is the description, without the /new command.
export const messageBody = m => (m.text || '').replace(COMMAND, '').trim()

// Which rule applies, in the order Legan checks them (RULES in settings/channels.js).
//   triage: becomes an issue in Triage. held: waits on the channel page until you send it to Triage. ignored: nothing happens.
export function routeMessage(m, channels) {
  const ch = channels?.[m.channel]
  if (!ch || ch.status !== 'connected') return { routing: 'ignored', match: 'not_connected' }
  if (m.autoReply) return { routing: 'ignored', match: 'auto_reply' }
  if (m.channel === 'email') {
    const allowed = (ch.allowedSenders || []).includes(String(m.from).toLowerCase())
    return allowed ? { routing: 'triage', match: 'new_thread' } : { routing: 'held', match: 'unknown_sender' }
  }
  const linked = ch.username && String(m.from).replace(/^@/, '').toLowerCase() === ch.username.toLowerCase()
  if (!linked) return { routing: 'ignored', match: 'unknown_sender' }
  return { routing: 'triage', match: COMMAND.test(m.text || '') ? 'command' : 'plain' }
}

// The person who sent it, when they are in the workspace: by email address, or the linked Telegram account is you.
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

// Everything one incoming message changes: the message record, and for a request that goes to Triage,
// the new issue, its first activity entry and an Inbox notification. force sends a held message to Triage.
export function intake(state, message, { time = '', force = false } = {}) {
  const route = force ? { routing: 'triage', match: 'confirmed' } : routeMessage(message, state.channels)
  if (route.routing !== 'triage') return { message: { ...message, ...route, issue: null }, issue: null, notification: null, activity: null }
  const team = triageTeam(state.channels[message.channel], state.teams)
  if (!team) return { message: { ...message, routing: 'held', match: 'no_team', issue: null }, issue: null, notification: null, activity: null }
  const id = issueIdSource(state)(team.id)
  const creator = senderOf(message, state) ?? state.session.me
  const issue = issueFromMessage(message, { id, team: team.id, creator })
  const source = SOURCES[message.channel]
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

/* ---------- Accept and decline ---------- */

// Both return the issue's changes, or null when the issue isn't in Triage any more.
export function acceptChanges(issue, team) {
  if (issue?.status !== TRIAGE) return null
  return { status: defaultStatus(team) }
}

export function declineChanges(issue, reason = '') {
  if (issue?.status !== TRIAGE) return null
  const why = reason.trim()
  return { status: 'canceled', declined: why ? { reason: why } : {} }
}
