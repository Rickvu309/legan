import type { ChannelMessage, Issue, NewActivityItem, NewInboxItem, NewIssueInput, Person, Team } from '../../../shared/index.ts'
import { nowIso } from './feed.ts'
import { cutText } from './cutText.ts'
import { dueFields, issueIdSource } from './issueFields.ts'
import type { AppState } from './store.ts'

type Session = AppState['session']

type Source = { id: string; label: string; icon: string; noun: string; via: string }

type Message = {
  id: string
  channel: string
  from: string
  text?: string | undefined
  receivedAt: string
  fromName?: string | null | undefined
  subject?: string | null | undefined
  autoReply?: boolean | undefined
}

type Routed = { routing: ChannelMessage['routing']; match: string }

type TriageFilter = { field: string; values: string[]; not?: boolean }

type Channel = { status: string; team?: string | null; allowedSenders?: string[]; pendingSenders?: string[]; username?: string | null }

type ChannelSet = Record<string, Channel>

type StatusTeam = Pick<Team, 'id'> & { defaultStatus?: string }

type TriageTeam = Pick<Team, 'id'> & Partial<Pick<Team, 'archived' | 'joined' | 'created'>>

type IntakeTeam = TriageTeam & Pick<Team, 'name' | 'key'>

type IntakeState = {
  channels: ChannelSet
  teams: readonly IntakeTeam[]
  issues: readonly Pick<Issue, 'id'>[]
  session: Pick<Session, 'me'>
  people: readonly Pick<Person, 'id' | 'email'>[]
  retiredIssues?: readonly string[] | undefined
  issueNumbers?: Readonly<Record<string, number>> | undefined
}

type Intake<M extends Message> = {
  message: M & Routed & { issue: string | null }
  issue: (NewIssueInput & { description: string }) | null
  notification: NewInboxItem | null
  activity: NewActivityItem | null
}

export const TRIAGE = 'triage'

type Descriptors = Record<string, Omit<Source, 'id'>>

const SOURCES = {
  email: { label: 'Email', icon: 'mail', noun: 'an email', via: 'by email' },
  telegram: { label: 'Telegram', icon: 'telegram', noun: 'a Telegram message', via: 'on Telegram' },
} satisfies Descriptors

const byKind: Descriptors = { ...SOURCES, app: { label: 'Legan', icon: 'chat', noun: 'a message to Legan', via: 'in Legan' } }

export const KNOWN_SOURCES = Object.keys(SOURCES)

export function sourceOf(kind: string | null | undefined): Source {
  if (Object.hasOwn(byKind, kind!)) return { id: kind!, ...byKind[kind!]! }
  const id = String(kind || 'channel')
  const label = id.charAt(0).toUpperCase() + id.slice(1)
  return { id, label, icon: 'chat', noun: `a ${label} message`, via: `on ${label}` }
}

export const defaultStatus = (team: StatusTeam | null | undefined): string => team?.defaultStatus || 'backlog'

function creationTime(value: unknown): number {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(value)) return -Infinity
  const time = Date.parse(value)
  return Number.isFinite(time) ? time : -Infinity
}

export function triageTeam<T extends TriageTeam>(channel: { team?: string | null } | null | undefined, teams: readonly T[]): T | null {
  let team: T | null = null
  let oldest = Infinity
  for (const candidate of teams) {
    if (candidate.archived || candidate.joined === false) continue
    if (candidate.id === channel?.team) return candidate
    const time = creationTime(candidate.created)
    if (!team || time < oldest || (time === oldest && candidate.id < team.id)) {
      team = candidate
      oldest = time
    }
  }
  return team
}

export const inTriage = <I extends Pick<Issue, 'status' | 'team'>>(issues: readonly I[], teamId: string): I[] => issues.filter(i => i.status === TRIAGE && i.team === teamId)

export function triageCounts({ issues, channels, teams }: { issues: readonly Pick<Issue, 'status' | 'team'>[]; channels: ChannelSet | null | undefined; teams: readonly TriageTeam[] }): ReadonlyMap<string, number> {
  const counts = new Map<string, number>()
  for (const channel of Object.values(channels || {})) {
    const team = channel.status === 'connected' && triageTeam(channel, teams)
    if (team) counts.set(team.id, 0)
  }
  for (const issue of issues) {
    if (issue.status === TRIAGE && issue.team != null) counts.set(issue.team, (counts.get(issue.team) ?? 0) + 1)
  }
  return counts
}

export function triageList<I extends Pick<Issue, 'status' | 'team' | 'source' | 'createdAt'>>(issues: readonly I[], teamId: string, { order = 'new', filters = [] }: { order?: string; filters?: readonly TriageFilter[] } = {}): I[] {
  const value = (field: string, i: I): string => (field === 'source' ? i.source?.kind : i.source?.from) ?? 'none'
  const came = (i: I) => creationTime(i.source?.at ?? i.createdAt)
  const list = inTriage(issues, teamId).filter(i => filters.every(f => f.values.includes(value(f.field, i)) !== !!f.not))
    .sort((a, b) => came(a) === came(b) ? 0 : came(b) > came(a) ? 1 : -1)
  return order === 'old' ? list.reverse() : list
}

export const senderName = (issue: Pick<Issue, 'source'>): string => issue.source?.name || issue.source?.from || ''

export function ago(iso: string | null | undefined, now: number = Date.now()): string {
  const time = Date.parse(iso!)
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

export function nextPick(before: readonly string[], ids: readonly string[], picked: string | null | undefined, step = 0): string | null | undefined {
  const end = step ? ids.at(step > 0 ? 0 : -1) ?? null : null
  if (!picked) return step ? end : picked
  const now = ids.indexOf(picked)
  if (now >= 0) return ids[Math.min(ids.length - 1, Math.max(0, now + step))]
  const order = step < 0 ? before.toReversed() : before
  const at = order.indexOf(picked)
  if (at < 0) return end
  return order.slice(at + 1).find(id => ids.includes(id)) ?? order.slice(0, at).reverse().find(id => ids.includes(id)) ?? end
}

const COMMAND = /^\/new(@\w+)?\s*/i
const oneLine = (text: string): string => text.trim().replace(/\s+/g, ' ')

function messageTitle(m: Message): string {
  const subject = m.channel === 'email' && m.subject && oneLine(m.subject)
  const line = (m.text || '').replace(COMMAND, '').split('\n').find(l => l.trim())
  const title = subject || (line ? oneLine(line) : '')
  if (!title) return `Request from ${sourceOf(m.channel).label}`
  return cutText(title, 80)
}

const messageBody = (m: Message): string => (m.text || '').replace(COMMAND, '').trim()

export function routeMessage(m: Message, channels: ChannelSet | null | undefined): Routed {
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

function senderOf(m: Message, state: Pick<IntakeState, 'session' | 'people'>): string | null {
  if (m.channel === 'telegram') return state.session.me
  const from = String(m.from).toLowerCase()
  return state.people.find(p => p.email?.toLowerCase() === from)?.id ?? null
}

export function issueFromMessage(m: Message, { id, team, creator }: { id: string; team: string; creator: string | null }): NewIssueInput & { description: string } {
  return {
    id, team, title: messageTitle(m), description: messageBody(m), status: TRIAGE, priority: 'none',
    assignee: null, creator, labels: [], project: null, ...dueFields(null), parent: null, subscribed: true, createdAt: m.receivedAt,
    source: { kind: m.channel, from: m.from, name: m.fromName || null, message: m.id, at: m.receivedAt },
  }
}

export function intake<M extends Message>(state: IntakeState, message: M, { time = '', force = false }: { time?: string; force?: boolean } = {}): Intake<M> {
  const route: Routed = force ? { routing: 'triage', match: 'confirmed' } : routeMessage(message, state.channels)
  if (route.routing !== 'triage') return { message: { ...message, ...route, issue: null }, issue: null, notification: null, activity: null }
  const team = triageTeam(state.channels[message.channel], state.teams)
  if (!team) return { message: { ...message, routing: 'held', match: 'no_team', issue: null }, issue: null, notification: null, activity: null }
  const id = issueIdSource(state)(team.id)
  const creator = senderOf(message, state) ?? state.session.me
  const issue = issueFromMessage(message, { id, team: team.id, creator })
  const source = sourceOf(message.channel)
  const activity: NewActivityItem = { id: 'act-' + message.id, issue: id, kind: 'event', who: creator, text: `created the issue from ${source.noun}`, time, at: message.receivedAt }
  const notification: NewInboxItem = {
    id: 'n-' + message.id, issue: id, who: creator, kind: 'triage', line: `New request in ${team.name} Triage from ${source.label}`,
    at: nowIso(), time: time.replace(/\s?[AP]M$/, ''), read: false, archived: false, snoozed: null,
    body: {
      time, text: issue.description,
      card: { icon: source.icon, title: issue.title, meta: [message.from, 'In Triage'], to: '/issue/' + id },
      actions: ['issue'], reply: 'Reply…',
    },
  }
  return { message: { ...message, ...route, issue: id }, issue, notification, activity }
}

export function acceptChanges<I extends Pick<Issue, 'status'>>(issue: I | null | undefined, team: StatusTeam | null | undefined): Pick<Issue, 'status'> | null {
  if (issue?.status !== TRIAGE) return null
  return { status: defaultStatus(team) }
}

export function declineChanges(issue: Pick<Issue, 'status'> | null | undefined, reason = ''): Pick<Issue, 'status' | 'declined'> | null {
  if (issue?.status !== TRIAGE) return null
  const why = reason.trim()
  return { status: 'canceled', declined: why ? { reason: why } : {} }
}
