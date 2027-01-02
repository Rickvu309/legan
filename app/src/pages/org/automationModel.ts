import type { Automation, AutomationRun, Doc, Issue, Label, Person, Project, Review, ReviewDigestCard, ReviewReviewer, Team, Update } from '../../../../shared/index.ts'
import { canAgentRead } from '../../lib/issueFields.ts'
import { newestFirst } from '../../lib/newest/newest.ts'
import { documentRole, documentTeam } from '../workspace/documents/documentState.ts'
import { pendingCount } from '../reviews/data.ts'

type SourceOption = [string, string]

type SourceState = {
  projects: readonly Pick<Project, 'id' | 'name' | 'team'>[]
  documents: readonly (Pick<Doc, 'id' | 'title'> & Partial<Pick<Doc, 'owner' | 'visibility' | 'revision' | 'project' | 'team' | 'access' | 'draft'>>)[]
  session: Parameters<typeof documentRole>[1]
  labels: readonly Pick<Label, 'id' | 'name'>[]
}

type SampleIssue = Pick<Issue, 'id' | 'title' | 'team' | 'status'> & Partial<Pick<Issue, 'project' | 'labels' | 'dueSort' | 'assignee' | 'due' | 'importedPrivate'>>

type SampleState = SourceState & {
  teams: readonly Pick<Team, 'id' | 'name' | 'members'>[]
  issues: readonly SampleIssue[]
  updates: readonly Pick<Update, 'kind' | 'target' | 'summary' | 'date' | 'time'>[]
  people: readonly (Pick<Person, 'id' | 'name' | 'email'> & Partial<Pick<Person, 'first'>>)[]
}

type SampleForm = { team?: string | undefined; sources: readonly string[]; name: string }

type RunnableAutomation = Pick<Automation, 'id' | 'team' | 'sources' | 'name' | 'owner' | 'reviewer' | 'runs'>

type RunState<A extends RunnableAutomation> = SampleState & {
  automations: readonly A[]
  automationRuns: Record<string, AutomationRun[]>
  reviews: readonly Review[]
}

type RunChanges<A> = {
  automationRuns: Record<string, AutomationRun[]>
  automations: A[]
  reviews?: Review[]
  reviewsPending?: number
}

export function automationSources(state: SourceState, team: string | undefined): SourceOption[] {
  const { projects, documents, session } = state
  return [
    ['issues', 'Team issues'], ['updates', 'Project updates'],
    ...projects.filter(p => p.team === team).map((p): SourceOption => ['project:' + p.id, p.name + ' issues and updates']),
    ...documents.filter(d => documentRole(d, session) && (documentTeam(d, projects) === team || d.visibility === 'Workspace'))
      .map((d): SourceOption => ['doc:' + d.id, d.title]),
    ...state.labels.map((l): SourceOption => ['label:' + l.id, 'Issues labeled ' + l.name]),
  ]
}

export const sourcesLabel = (sources: readonly string[], options: readonly SourceOption[]) => {
  const labels = new Map(options)
  return sources.map(id => labels.get(id) ?? 'Unavailable source').join(', ')
}

const count = (n: number, what: string) => n + ' ' + what + (n === 1 ? '' : 's')

export function sample(form: SampleForm, state: SampleState) {
  const team = state.teams.find(t => t.id === form.team)
  const options = new Map(automationSources(state, form.team))
  const ids = new Set(form.sources.filter(id => options.has(id)))
  const projects = state.projects.filter(p => p.team === form.team)
  const selected = projects.filter(p => ids.has('project:' + p.id))
  const pool = state.issues.filter(i => i.team === form.team && canAgentRead(i) && i.status !== 'canceled' &&
    (ids.has('issues') || selected.some(p => p.id === i.project) || i.labels?.some(l => ids.has('label:' + l))))
  const changes = newestFirst(state.updates.filter(u => u.kind === 'project' && (ids.has('updates') ? projects : selected).some(p => p.id === u.target)))
  const docs = state.documents.filter(d => ids.has('doc:' + d.id))
  const cards: ReviewDigestCard[] = []
  if (pool.length) {
    if (selected.length && form.sources.every(id => id.startsWith('project:'))) {
      for (const p of selected) {
        const n = pool.filter(i => i.project === p.id).length
        if (n) cards.push({ icon: 'project', title: p.name, sub: count(n, 'issue'), to: '/project/' + p.id + '?tab=issues' })
      }
    } else {
      cards.push({ icon: 'issues', title: team!.name, sub: count(pool.length, 'issue'), to: '/team/' + team!.id + '/issues?tab=all' })
    }
  }
  for (const p of projects) {
    const updates = changes.filter(u => u.target === p.id)
    if (updates.length) cards.push({ icon: 'docRow', title: p.name + ' updates', sub: count(updates.length, 'update'), to: '/project/' + p.id + '?tab=activity' })
  }
  for (const doc of docs) cards.push({ icon: 'docRow', title: doc.title, sub: 'Revision ' + doc.revision, to: '/document/' + doc.id })
  const items = pool.length + changes.length + docs.length
  const open = pool.filter(i => i.status !== 'done').sort((a, b) => (a.dueSort ?? Infinity) - (b.dueSort ?? Infinity))
  const body: string[] = []
  if (pool.length) body.push(`${pool.length - open.length} of ${count(pool.length, 'issue')} complete.`)
  if (changes[0]?.summary) body.push(changes[0].summary)
  for (const i of open.slice(0, 3)) {
    const owner = state.people.find(p => p.id === i.assignee)
    body.push([i.id, i.title, owner?.first ?? 'Unassigned', i.due && 'due ' + i.due].filter(Boolean).join(', '))
  }
  if (docs.length) body.push(docs.map(d => d.title + ' (revision ' + d.revision + ')').join(', '))
  if (!items) body.push('No matching sources. This run won’t create a draft.')
  const audience = { label: team?.name, count: team && !team.members ? '' : count(team?.members?.length ?? 0, 'member') }
  return {
    items, cards, audience, to: [audience.label, ...(audience.count ? [audience.count] : [])].join(', '), subject: form.name.trim(), body,
    sourcesLine: [count(pool.length, 'issue'), count(changes.length, 'update'), count(docs.length, 'document')].join(', '),
  }
}

export function runAutomation<A extends RunnableAutomation>(state: RunState<A>, automation: A, { id, date, time }: { id: string; date: string; time: string }): RunChanges<A> {
  const reviewer = state.people.find(p => p.id === automation.reviewer)
  const result = sample(automation, state)
  const run: AutomationRun = { id, date, time, items: result.items, result: 'empty' }
  const changes: RunChanges<A> = {
    automationRuns: { ...state.automationRuns, [automation.id]: [run, ...(state.automationRuns[automation.id] || [])] },
    automations: state.automations.map(a => a.id === automation.id ? { ...a, runs: a.runs + 1, lastRun: date } : a),
  }
  if (!result.items) return changes
  if (!reviewer || !result.audience.label) {
    run.result = 'unavailable'
    return changes
  }
  run.result = 'review'
  run.reviewId = id
  const reviewers: ReviewReviewer[] = [{ person: reviewer.id, role: 'Owner', requested: true, decision: null }]
  for (const person of new Set([automation.owner, state.session.me])) {
    if (person !== reviewer.id) reviewers.push({ person, role: 'Observer', requested: true, decision: null, passive: true })
  }
  const review: Review = {
    id, issue: null, kind: 'digest', title: automation.name, creator: 'legan', owner: reviewer.id, status: 'ready', age: 0,
    email: { from: reviewer.name, fromAddress: reviewer.email ?? '', subject: result.subject, to: result.audience },
    digest: { date, cards: result.cards }, rev: 1, reviewers,
    revisions: [{ n: 1, by: 'legan', at: time, body: result.body.join('\n\n') }],
    proposal: null, local: null, feedback: null, log: [], sentAt: null,
  }
  const reviews = [review, ...state.reviews]
  return { ...changes, reviews, reviewsPending: pendingCount(reviews) }
}

export function runStatus(run: Pick<AutomationRun, 'result' | 'reviewId'>, reviews: readonly Pick<Review, 'id' | 'status'>[]) {
  if (run.result === 'empty') return 'No matches'
  if (run.result === 'unavailable') return 'Check reviewer'
  const draft = run.reviewId ? reviews.find(r => r.id === run.reviewId) : undefined
  if (draft?.status === 'ready') return 'Needs review'
  if (draft?.status === 'discarded') return 'Discarded'
  if (draft?.status === 'sent') return 'Sent'
  return 'Reviewed'
}
