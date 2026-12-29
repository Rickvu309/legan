import type { ActivityItem, AgentSession, ChatCite, Doc, Issue, Project } from '../../../../shared/index.ts'
import type { AppState } from '../../lib/store.ts'
import { canAssign, agentIssue, agentDocument } from './access.ts'
import { projectsWithProgress } from '../workspace/projectProgress.ts'
import { documentRole, linksTo } from '../workspace/documents/documentState.ts'
import { statusLabel } from '../../design-system/index.ts'
import { available, hiddenPath } from '../../lib/available.ts'
import { sessionDocumentIds } from './sessionDocuments.ts'
import { askedText } from './kit/quote.ts'
import { matchedLine, norm, plainLine } from './snippet.ts'
import { WHOLE_KEY, findRecords, folded, tokens, wholeKey, type Finding, type FoundRecord } from './records.ts'
type Entry = {
  type: string
  id: string
  to: string
  title: string
  hay: unknown[]
  foldedHay?: string
  namedHay?: string
  lines?: string[]
  code?: string
  status?: string
  team?: string | null | undefined
  done?: boolean
  statusType?: string | undefined
  lead?: string | null | undefined
  creator?: string | null | undefined
  updated?: number | null | undefined
  created?: number | null | undefined
  ref?: string | undefined
  state?: string
  context?: string | undefined
  excerpt?: boolean
  record?: FoundRecord
}

type Filter = { key: string; operator?: string; val: unknown }

type SearchOptions = { found?: Finding | null | undefined; type?: string; done?: boolean; filters?: Filter[]; order?: string }

type Part = { t: string; hit?: boolean | undefined }

type Texted = { type?: string; text?: string; alt?: string; rows?: string[][] }

type ListedSession = AgentSession & { updatedAt?: string; message?: unknown }

type Chat = { project?: string | null; issue?: string | null }

type AnswerContext = { sources?: string[]; issue?: string | null | undefined; project?: string | null | undefined }

type Answer = { text: string; cites: ChatCite[]; task?: string }

type ById<T> = ReadonlyMap<string | null | undefined, T>

function firstById<T extends { id: string }>(items: readonly T[]): ById<T> {
  const byId = new Map<string, T>()
  for (const item of items) if (!byId.has(item.id)) byId.set(item.id, item)
  return byId
}

export const TYPES = [
  { id: 'all', label: 'All', noun: 'results' },
  { id: 'issues', label: 'Issues', noun: 'issues', kind: 'Issue' },
  { id: 'projects', label: 'Projects', noun: 'projects', kind: 'Project' },
  { id: 'initiatives', label: 'Initiatives', noun: 'initiatives', kind: 'Initiative' },
  { id: 'documents', label: 'Documents', noun: 'documents', kind: 'Document' },
  { id: 'reviews', label: 'Reviews', noun: 'reviews', kind: 'Review' },
  { id: 'chats', label: 'Chats', noun: 'chats', kind: 'Chat' },
].filter(t => (t.id !== 'reviews' || !hiddenPath('/reviews')) && (t.id !== 'chats' || !hiddenPath('/workbench')))

const REVIEW_DONE = ['sent', 'canceled', 'approved', 'discarded']
export const REVIEW_STATE: Record<string, string> = {
  draft: 'Private draft', waiting: 'Waiting for review', 'audience-approved': 'Ready for your review', recovered: 'Ready for your review',
  ready: 'Ready for review', 'changes-requested': 'Changes requested', changes: 'Changes requested', 'needs-input': 'Needs your input',
  failed: 'Not sent', delivering: 'Checking delivery', partial: 'Partly delivered', sent: 'Sent', approved: 'Approved', canceled: 'Canceled', discarded: 'Discarded',
}

export const STATUS_TYPES = [
  { id: 'backlog', label: 'Backlog', status: 'backlog' },
  { id: 'unstarted', label: 'Unstarted', status: 'todo' },
  { id: 'started', label: 'Started', status: 'in-progress' },
  { id: 'completed', label: 'Completed', status: 'done' },
  { id: 'canceled', label: 'Canceled', status: 'canceled' },
]
const ISSUE_TYPE: Record<string, string> = { triage: 'unstarted', backlog: 'backlog', todo: 'unstarted', 'in-progress': 'started', 'in-review': 'started', done: 'completed', canceled: 'canceled' }
const PROJECT_TYPE: Record<string, string> = { backlog: 'backlog', planned: 'unstarted', active: 'started', paused: 'started', completed: 'completed', canceled: 'canceled' }
const PROJECT_DONE = ['completed', 'canceled']
const reviewType = (status: string): string => (status === 'canceled' || status === 'discarded' ? 'canceled' : REVIEW_DONE.includes(status) ? 'completed' : 'started')

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const DEMO_NOW = Date.UTC(2027, 0, 15, 9)
const ISO = /^\d{4}-\d{2}-\d{2}T/
export function minutesSince(day: string | null | undefined, stamp?: string | number | null, now: number = Date.now()): number | null {
  if (!available('demoCalendar')) {
    const at = typeof stamp === 'number' ? stamp : ISO.test(stamp ?? '') ? Date.parse(stamp!) : ISO.test(day ?? '') ? Date.parse(day!) : 0
    return at ? Math.max(0, Math.round((now - at) / 60000)) : null
  }
  const m = /^([A-Z][a-z]{2}) (\d{1,2})$/.exec(String(day ?? ''))
  const month = m ? MONTHS.indexOf(m[1]!) : -1
  if (month < 0) return null
  return Math.max(0, Math.round((DEMO_NOW - Date.UTC(month ? 2026 : 2027, month, +m![2]!)) / 60000))
}

export function ageText(min: number | null | undefined): string {
  if (min == null) return ''
  if (min < 60) return `${Math.max(1, min)}min`
  const hours = Math.floor(min / 60)
  if (hours < 24) return `${hours}h`
  const days = Math.floor(hours / 24)
  if (days < 14) return `${days}d`
  if (days < 70) return `${Math.floor(days / 7)}w`
  return `${Math.floor(days / 30)}mo`
}
const newest = (list: readonly (number | null | undefined)[]): number => list.filter((v): v is number => v != null).reduce((a, b) => Math.min(a, b), Infinity)
const known = (v: number): number | null => (v === Infinity ? null : v)

const written = (b: Texted | null | undefined) => typeof b?.text === 'string' && b.text.trim()
const bodyLines = (body: readonly Texted[] | undefined): string[] => (body ?? []).flatMap(b => (b.type === 'table' ? (b.rows ?? []).map(r => r.join(', ')) : b.type === 'picture' ? (b.alt?.trim() ? [b.alt] : []) : written(b) ? b.text!.split('\n') : []))
const slideLines = (slides: Doc['slides']): string[] => (slides ?? []).flatMap(sl => [sl.title, sl.body, ...(sl.columns ?? []).flatMap(c => [c.heading, c.text]), ...(sl.table?.rows ?? []).map(r => r.join(', '))]).filter((line): line is string => typeof line === 'string' && !!line.trim())
const sinceStamp = (...stamps: unknown[]): number | null => {
  const at = Math.max(0, ...stamps.filter((x): x is string => typeof x === 'string' && ISO.test(x)).map(Date.parse))
  return at ? Math.max(0, Math.round((Date.now() - at) / 60000)) : null
}
const commentCache = new WeakMap<readonly ActivityItem[], string>()
function newestComment(list: readonly ActivityItem[] | undefined): string | undefined {
  if (!list) return
  const kept = commentCache.get(list)
  if (kept !== undefined) return kept
  let newest = ''
  for (const item of list) if (item.kind === 'comment') for (const { at } of [item, ...(item.replies ?? [])]) if (at && ISO.test(at) && at > newest) newest = at
  commentCache.set(list, newest)
  return newest
}
const promptsOf = (session: ListedSession): string[] => [session.message, ...(session.activities ?? []).filter(a => a.type === 'prompt').map(a => a.body)].filter((line): line is string => typeof line === 'string' && !!line.trim())
const firstLine = (body: readonly Texted[] | undefined): string | undefined => (body?.find(b => b.type === 'p' && written(b)) ?? body?.find(written))?.text!.split('\n').map(plainLine).find(Boolean)

type DocCache = { key: string; lines: string[]; first: string | undefined; fullHay: string; namedHay: string }
const docCache = new WeakMap<Doc, DocCache>()

function docIndexed(d: Doc, teamName: string, projectName: string | undefined): DocCache {
  const key = `${d.title}\0${teamName}\0${projectName ?? ''}`
  const prev = docCache.get(d)
  if (prev && prev.key === key) return prev
  const lines = prev ? prev.lines : [...bodyLines(d.body), ...slideLines(d.slides)]
  const first = prev ? prev.first : firstLine(d.body)
  const hay = [d.title, teamName, projectName]
  const namedHay = folded(hay.filter(Boolean).join(' '))
  const fullHay = folded([...hay, ...lines].filter(Boolean).join(' '))
  const next: DocCache = { key, lines, first, fullHay, namedHay }
  docCache.set(d, next)
  return next
}

type IssueCache = { team: string; fullHay: string }
const issueCache = new WeakMap<Issue, IssueCache>()

function issueFolded(i: Issue, team: string): string {
  const prev = issueCache.get(i)
  if (prev && prev.team === team) return prev.fullHay
  const fullHay = folded([i.id, i.title, i.description, team].filter(Boolean).join(' '))
  issueCache.set(i, { team, fullHay })
  return fullHay
}

function entries(state: AppState, type: string, projects: ById<Project>): Entry[] {
  const out: Entry[] = []
  const wants = (kind: string) => type === 'all' || type === kind
  const teams = firstById(state.teams)
  const teamName = (id: string | null | undefined) => teams.get(id)?.name || ''
  const projectAge = new Map<string, number>()
  const needsProjectAge = wants('projects') || wants('initiatives')
  const datedIssues = wants('issues') || needsProjectAge ? state.issues : []
  const issueAge = new Map<string, number | null>()
  for (const i of datedIssues) issueAge.set(i.id, sinceStamp(i.changedAt, newestComment(state.activity?.[i.id])) ?? minutesSince(i.created) ?? sinceStamp(i.createdAt))
  for (const i of datedIssues) {
    const updated = issueAge.get(i.id)
    const project = i.project
    if (needsProjectAge && updated != null && project != null && projects.has(project)) {
      projectAge.set(project, Math.min(projectAge.get(project) ?? Infinity, updated))
    }
    if (!wants('issues')) continue
    const team = teamName(i.team)
    const fullHay = issueFolded(i, team)
    out.push({
      type: 'issues', id: i.id, to: '/issue/' + i.id, title: i.title, code: i.id, status: i.status, team: i.team, done: i.status === 'done' || i.status === 'canceled',
      statusType: ISSUE_TYPE[i.status], lead: i.assignee, creator: i.creator, updated, created: minutesSince(i.created) ?? sinceStamp(i.createdAt),
      hay: [i.id, i.title, i.description, team], foldedHay: fullHay, namedHay: fullHay,
    })
  }
  const as = state.session.me
  const reviews = wants('reviews') && !hiddenPath('/reviews') ? state.reviews ?? [] : []
  const documents = wants('documents') ? state.documents : []
  const chats = wants('chats') && !hiddenPath('/workbench')
  const issues = firstById(reviews.length || documents.length || chats ? state.issues : [])
  for (const r of reviews) {
    if (r.creator !== as && r.owner !== as && !r.reviewers?.some(p => p.person === as && p.requested)) continue
    const issue = issues.get(r.issue)
    out.push({
      type: 'reviews', id: r.id, to: '/review/' + r.id, title: r.name ?? r.title, team: issue?.team, ref: issue?.id, done: REVIEW_DONE.includes(r.status),
      state: REVIEW_STATE[r.status] || statusLabel(issue?.status || 'todo'),
      statusType: reviewType(r.status), lead: r.owner, creator: r.creator, updated: r.age ?? null, created: r.age ?? null,
      hay: [r.id, r.name, r.title, r.email?.subject, r.doc?.name, issue?.title],
    })
  }
  const madeIn = new Map<string, AgentSession>()
  for (const s of documents.length ? state.agentSessions ?? [] : []) {
    for (const id of sessionDocumentIds(s)) if (!madeIn.has(id)) madeIn.set(id, s)
  }
  for (const d of documents) {
    if (!documentRole(d, state.session)) continue
    const project = projects.get(d.project)
    const team = project?.team || d.team
    const issue = d.issue ? issues.get(d.issue) : null
    const place = madeIn.get(d.id)?.title || (issue && `${issue.id} ${issue.title}`) || project?.name
    const tName = teamName(team)
    const indexed = docIndexed(d, tName, project?.name)
    out.push({
      type: 'documents', id: d.id, to: '/document/' + d.id, title: d.title, team, context: place || indexed.first, excerpt: !place,
      lead: d.owner, creator: d.owner, updated: minutesSince(d.updated, d.touched || d.updatedAt), created: null,
      hay: [d.title, tName, project?.name], lines: indexed.lines, foldedHay: indexed.fullHay, namedHay: indexed.namedHay,
    })
  }
  const chatTeam = (item: Chat) => projects.get(item.project)?.team ?? issues.get(item.issue)?.team ?? null
  for (const r of chats ? state.runs ?? [] : []) {
    const asked = (r.messages ?? []).filter(m => m.role === 'user' && typeof m.text === 'string' && m.text.trim()).map(m => askedText(m.text))
    const title = r.title || asked[0] || ''
    if (!title) continue
    out.push({
      type: 'chats', id: r.id, to: '/workbench/' + r.id, title, team: chatTeam(r),
      lead: null, creator: null, updated: sinceStamp(r.updatedAt, r.askedAt, r.createdAt), created: sinceStamp(r.createdAt),
      hay: [title], lines: asked,
    })
  }
  const listed: readonly ListedSession[] = chats ? state.agentSessions ?? [] : []
  for (const c of listed) {
    if (c.creator && c.creator !== state.session.me) continue
    const prompts = promptsOf(c)
    const title = c.title || prompts[0] || ''
    if (!title) continue
    out.push({
      type: 'chats', id: c.id, to: '/workbench/' + c.id, title, team: chatTeam(c),
      lead: c.creator, creator: c.creator, updated: sinceStamp(c.updatedAt, c.createdAt, ...(c.activities ?? []).map(a => a.at)), created: sinceStamp(c.createdAt),
      hay: [title], lines: prompts,
    })
  }
  for (const p of wants('projects') ? state.projects : []) {
    out.push({
      type: 'projects', id: p.id, to: '/project/' + p.id, title: p.name, team: p.team, done: PROJECT_DONE.includes(p.status),
      statusType: PROJECT_TYPE[p.status], lead: p.lead, creator: p.creator ?? p.lead ?? null, updated: projectAge.get(p.id) ?? null, created: null,
      hay: [p.name, p.summary, teamName(p.team)],
    })
  }
  const initiatives = wants('initiatives') ? state.initiatives : []
  const people = firstById(initiatives.length ? state.people : [])
  for (const n of initiatives) {
    out.push({
      type: 'initiatives', id: n.id, to: '/initiative/' + n.id, title: n.name, done: PROJECT_DONE.includes(n.status),
      statusType: PROJECT_TYPE[n.status], lead: n.owner, creator: n.creator ?? n.owner ?? null, updated: known(newest((n.projects || []).map(id => projectAge.get(id)))), created: null,
      hay: [n.name, (n.owner === 'legan' ? state.agent.name : people.get(n.owner)?.name) || ''],
    })
  }
  return out
}

export function passesFilters(value: Record<string, unknown>, filters: readonly Filter[] = []): boolean {
  if (!filters.length) return true
  const byField: Record<string, Filter[]> = {}
  for (const f of filters) (byField[f.key] ??= []).push(f)
  return Object.values(byField).every(list => {
    if (list.some(f => f.operator === 'is not' && value[f.key] === f.val)) return false
    const wanted = list.filter(f => f.operator !== 'is not')
    return !wanted.length || wanted.some(f => value[f.key] === f.val)
  })
}

const later = (key: 'updated' | 'created') => (a: Entry, b: Entry): number => (a[key] ?? Infinity) - (b[key] ?? Infinity)

const RECORD_TYPE = 'factory'

export const searchTypes = (found: Finding | null | undefined) => found ? [...TYPES, { id: RECORD_TYPE, label: 'Factory', noun: 'Factory records', kind: 'Factory' }] : TYPES

const since = (stamp: string): number => Math.max(0, Math.round(((available('demoCalendar') ? DEMO_NOW : Date.now()) - Date.parse(stamp)) / 60000))

const recordEntry = (projects: ById<Project>, record: FoundRecord): Entry => ({
  type: RECORD_TYPE, id: `${record.kind}:${record.id}`, to: record.to, title: record.title, code: record.key, hay: [], record,
  team: projects.get(record.project)?.team, done: record.done, lead: record.lead, context: record.place,
  updated: since(record.updated), created: since(record.created),
})

export function searchAll(state: AppState, q: string, { found, type = 'all', done = true, filters = [], order = 'relevance' }: SearchOptions = {}) {
  const toks = tokens(q)
  if (!toks.length) return []
  const whole = wholeKey(q)
  const hits = []
  const projects = firstById(state.projects)
  for (const e of entries(state, type, projects)) {
    if (!done && e.done) continue
    if (!passesFilters(e, filters)) continue
    if (e.type === 'issues' && whole(e.id)) {
      hits.push({ ...e, match: undefined, score: WHOLE_KEY })
      continue
    }
    const hay = e.foldedHay ?? folded([...e.hay, ...(e.lines ?? [])].filter(Boolean).join(' '))
    if (!toks.every(t => hay.includes(t))) continue
    const title = folded(e.title + ' ' + (e.code || ''))
    const named = e.namedHay ?? folded(e.hay.filter(Boolean).join(' '))
    const match = toks.every(t => named.includes(t)) ? undefined : matchedLine(e.lines, toks)
    hits.push({ ...e, match, ...(match && e.excerpt && { context: undefined }), score: toks.reduce((s, t) => s + (title.includes(t) ? 3 : 1), 0) })
  }
  for (const { record, score } of type === 'all' || type === RECORD_TYPE ? findRecords(found, q) : []) {
    const e = recordEntry(projects, record)
    if ((done || !e.done) && passesFilters(e, filters)) hits.push({ ...e, match: undefined, score })
  }
  if (order === 'updated') return hits.sort(later('updated'))
  if (order === 'created') return hits.sort(later('created'))
  return hits.sort((a, b) => b.score - a.score || later('updated')(a, b))
}

export function highlightParts(text: unknown, q: string): Part[] {
  const toks = tokens(q).filter(t => t.length > 0)
  const raw = String(text)
  if (!toks.length) return [{ t: raw }]
  const chars = [...raw]
  const folded: string[] = []
  const from: number[] = []
  chars.forEach((c, i) => { for (const f of norm(c)) { folded.push(f); from.push(i) } })
  const flat = folded.join('')
  const hit = chars.map(() => false)
  for (const t of toks) for (let at = flat.indexOf(t); at >= 0; at = flat.indexOf(t, at + 1)) for (let k = at; k < at + t.length; k++) hit[from[k]!] = true
  const parts: Part[] = []
  chars.forEach((c, i) => { const last = parts[parts.length - 1]; if (last && last.hit === hit[i]) last.t += c; else parts.push({ t: c, hit: hit[i] }) })
  return parts
}

const STOP = new Set('the a an and or of to in on for with about my me i is are was be what whats which who when where how why do does did can could would should please tell show list give find us our it this that these those any all from at by as there their have has had will just now'.split(' '))
const content = (q: string): string[] => tokens(q).filter(t => !STOP.has(t) && t.length > 1)

const cite = (kind: ChatCite['kind'], id: string, label: string, to: string): ChatCite => ({ kind, id, label, to })
const issueCite = (i: Pick<Issue, 'id'>): ChatCite => cite('issue', i.id, i.id, '/issue/' + i.id)
const projectCite = (p: Pick<Project, 'id' | 'name'>): ChatCite => cite('project', p.id, p.name, '/project/' + p.id)
const docCite = (d: Doc): ChatCite => ({ ...cite('doc', d.id, d.title, '/document/' + d.id), docKind: d.kind })

function scored<T>(list: readonly T[], toks: readonly string[], fields: (x: T) => unknown[]): { x: T; s: number }[] {
  return list.map(x => {
    const hay = norm(fields(x).filter(Boolean).join(' '))
    const s = toks.reduce((n, t) => n + (hay.includes(t) ? 1 : 0), 0)
    return { x, s }
  }).filter(r => r.s > 0).sort((a, b) => b.s - a.s)
}

function agentContext(state: AppState) {
  const issues = state.issues.filter(i => agentIssue(state, i))
  const documents = state.documents.filter(d => agentDocument(state, d))
  const projects = state.projects.filter(p => canAssign(state, p.team))
  return { ...state, issues, documents, projects: projectsWithProgress(projects, issues) }
}

export function findRelated(state: AppState, prompt: string, sources: string[] = []) {
  return related(agentContext(state), prompt, sources)
}

function related(state: ReturnType<typeof agentContext>, prompt: string, sources: readonly string[]) {
  const toks = content(prompt)
  const ids = (String(prompt).match(/\b[a-z0-9]{2,5}-\d+\b/gi) || []).map(s => s.toUpperCase())
  const ranked = scored(state.issues, toks, i => [i.id, i.title, i.description, ...(i.labels || [])])
  const exact = [...new Set([...ids, ...sources])].map(id => state.issues.find(i => i.id === id)).filter((i): i is Issue => Boolean(i))
  const need = Math.max(1, Math.ceil(toks.length / 2))
  const issues = [...exact, ...ranked.filter(r => r.s >= need && !exact.includes(r.x)).map(r => r.x)]
  const projects = scored(state.projects, toks, p => [p.name, p.summary]).filter(r => r.s >= Math.min(need, 1)).map(r => r.x)
  const available = state.documents
  const linked = available.filter(d => sources.includes(d.id))
  const suggested = available.filter(d => !linked.includes(d) && (state.settings.agent.sources !== 'Linked only'
    || norm(prompt).includes(norm(d.title)) || issues.some(i => i.links?.some(link => linksTo(d, link)))))
  const docs = [...linked, ...scored(suggested, toks, d => [d.title]).map(r => r.x)]
  return { toks, issues, projects, docs }
}

const who = (state: Pick<AppState, 'people'>, id: string | null | undefined): string => state.people.find(p => p.id === id)?.name || 'Nobody'
const dueLine = (i: Pick<Issue, 'due'>): string => (i.due ? `due ${i.due}` : 'no due date')

export function answer(workspace: AppState, prompt: string, { sources = [], issue, project }: AnswerContext = {}): Answer {
  const state = agentContext(workspace)
  const p = norm(prompt)
  const { toks, issues, projects, docs } = related(state, prompt, sources)
  const selected = project && state.projects.find(p => p.id === project)
  if (selected && !projects.includes(selected)) projects.unshift(selected)
  const current = issue && state.issues.find(i => i.id === issue)
  if (current && !issues.length && !projects.length && !docs.length) issues.push(current)
  const empty = !state.issues.length && !state.projects.length && !state.documents.length
  if (empty) return { text: 'Your workspace is empty, so there is nothing to read yet. Create an issue or a document and I can answer from it.', cites: [] }
  if (/^(hi|hello|hey|help)\b/.test(p) || !toks.length && !issues.length && !docs.length && !projects.length) {
    return { text: 'I answer from your issues, projects and documents. Ask about a due date, an owner, a status, or a summary. I only draft; you approve every send.', cites: [] }
  }

  if (p.startsWith('plan the steps for ') && issues.length) {
    const parent = issues[0]!
    const children = state.issues.filter(i => i.parent === parent.id)
    const open = children.filter(i => !['done', 'canceled'].includes(i.status))
    if (open.length) {
      const text = open.map((row, index) => `${index + 1}. ${row.title}${row.due ? ' by ' + row.due : ''}.`).join('\n')
      return { text, cites: open.map(issueCite) }
    }
    if (children.length) return { text: 'All sub-issues are closed.', cites: [issueCite(parent)] }
    return { text: [parent.title, parent.description, parent.due && 'Due ' + parent.due].filter(Boolean).join('\n'), cites: [issueCite(parent)] }
  }
  const wantsDraft = /\b(draft|write|prepare|compose)\b/.test(p)
  if (wantsDraft && issues[0]) {
    const i = issues[0]
    return {
      text: `I can prepare that from ${i.id}, ${i.title}. I will read the linked sources, check the details and leave a draft for review. Nothing is sent without your approval.`,
      cites: [issueCite(i)], task: prompt,
    }
  }
  const wantsDue = /\b(due|deadline|overdue|soon|when)\b/.test(p)
  const wantsWho = /\b(who|assigned|owner|owns|lead|leads)\b/.test(p)
  if ((wantsDue || wantsWho) && issues.length) {
    const list = issues.slice(0, 3)
    const text = list.map(i => {
      const bits = []
      if (wantsDue) bits.push(`${i.id} is ${dueLine(i)}`)
      if (wantsWho) bits.push(`${wantsDue ? 'owned' : i.id + ' is owned'} by ${who(state, i.assignee)}`)
      return bits.join(', ') + `, ${statusLabel(i.status).toLowerCase()}.`
    }).join(' ')
    return { text, cites: list.map(issueCite) }
  }
  if (wantsDue) {
    const open = state.issues.filter(i => i.status !== 'done' && i.status !== 'canceled').sort((a, b) => (a.dueSort ?? Infinity) - (b.dueSort ?? Infinity)).slice(0, 4)
    return { text: 'These are due next: ' + open.map(i => `${i.id} (${i.due || 'no date'})`).join(', ') + '.', cites: open.map(issueCite) }
  }
  if (wantsWho && projects.length) {
    const list = projects.slice(0, 2)
    return { text: list.map(pr => `${who(state, pr.lead)} leads ${pr.name}.`).join(' '), cites: list.map(projectCite) }
  }
  if (/\b(status|progress|health|how is|going)\b/.test(p) && (projects.length || issues.length)) {
    const parts: string[] = [], cites: ChatCite[] = []
    for (const pr of projects.slice(0, 2)) { parts.push(`${pr.name} is ${String(pr.health).toLowerCase()}, ${pr.progress}% done, target ${pr.target}.`); cites.push(projectCite(pr)) }
    if (!projects.length) for (const i of issues.slice(0, 3)) { parts.push(`${i.id} is ${statusLabel(i.status).toLowerCase()}.`); cites.push(issueCite(i)) }
    return { text: parts.join(' '), cites }
  }
  if (/\b(summar|overview|recap)/.test(p) && (projects.length || docs.length || issues.length)) {
    const cites: ChatCite[] = []
    const asked: readonly (string | undefined)[] = sources
    let text = ''
    if (projects[0] && !asked.includes(docs[0]?.id) && !asked.includes(issues[0]?.id)) {
      const pr = projects[0]; cites.push(projectCite(pr))
      const its = state.issues.filter(i => i.project === pr.id)
      text = `${pr.summary || pr.name} ${its.length} issues, ${its.filter(i => i.status === 'done').length} done. Target ${pr.target}.`
    } else if (issues[0]) {
      const i = issues[0]; cites.push(issueCite(i))
      text = `${i.id}: ${i.title}. ${i.description || ''} It is ${statusLabel(i.status).toLowerCase()}, ${dueLine(i)}, owned by ${who(state, i.assignee)}.`.replace(/\s+/g, ' ')
    } else {
      const d = docs[0]!; cites.push(docCite(d))
      text = `${d.title} was updated ${d.updated}${d.revision ? ', revision ' + d.revision : ''}.`
    }
    return { text, cites }
  }

  if (issues.length || projects.length || docs.length) {
    const cites = [...issues.slice(0, 3).map(issueCite), ...projects.slice(0, 1).map(projectCite), ...docs.slice(0, 2).map(docCite)]
    const lines: string[] = []
    for (const i of issues.slice(0, 3)) lines.push(`${i.id}, ${i.title}, is ${statusLabel(i.status).toLowerCase()} and ${dueLine(i)}.`)
    if (projects[0]) lines.push(`The project is ${projects[0].name}, ${projects[0].progress}% done.`)
    if (docs[0]) lines.push(`Related: ${docs.slice(0, 2).map(d => d.title).join(' and ')}.`)
    return { text: 'Here is what I found. ' + lines.join(' '), cites }
  }
  return { text: 'I could not find anything about that in your issues, projects or documents. Try an issue ID such as ADV-1, or a project name.', cites: [] }
}
