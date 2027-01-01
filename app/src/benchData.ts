import type { startStore } from './lib/store.ts'
import type { Issue, NewInboxItem, Synced } from '../../shared/index.ts'

const TEAMS = ['mkt', 'cl', 'fin', 'ops']
const PEOPLE = ['mv', 'ln', 'hp', 'tn']
const STATUSES = ['backlog', 'todo', 'in-progress', 'in-review', 'done']
const PRIORITIES = ['none', 'urgent', 'high', 'medium', 'low']
const VERBS = ['Draft', 'Review', 'Send', 'Check', 'Prepare', 'Confirm', 'Share', 'Update', 'Plan', 'Approve']
const NOUNS = ['client email', 'invoice batch', 'meeting summary', 'launch brief', 'vendor contract', 'budget sheet', 'webinar outline', 'audience list', 'policy memo', 'quarter report']

export function benchSize(search: string): number {
  const size = Number(new URLSearchParams(search).get('bench'))
  return Number.isInteger(size) && size > 0 ? size : 0
}

export function addBenchRecords(state: Pick<Synced, 'labels' | 'projects' | 'issues' | 'documents'>, size: number): Pick<Synced, 'issues' | 'documents'> {
  const labels = state.labels.map(l => l.id)
  const projects = state.projects.map(p => p.id)
  const issues = Array.from({ length: size }, (_, i): Issue => {
    const day = 1 + (i % 28)
    return {
      id: 'ADV-' + (1000 + i), created: 'Jan ' + day, team: 'mkt', title: VERBS[i % 10]! + ' the ' + NOUNS[(i * 7) % 10]! + ' #' + i,
      status: STATUSES[(i * 3) % 5]!, priority: PRIORITIES[i % 5]!, assignee: PEOPLE[(i * 5) % 4]!, creator: PEOPLE[i % 4]!,
      labels: [labels[i % labels.length]!], project: i % 3 ? projects[i % projects.length]! : null, due: 'Jan ' + day, dueSort: day, subscribed: i % 2 === 0,
    }
  })
  const documents = Array.from({ length: Math.floor(size / 10) }, (_, i) => ({
    id: 'bench-doc-' + i, title: NOUNS[i % 10]! + ' notes ' + i, team: TEAMS[i % 4]!, owner: PEOPLE[i % 4]!, updated: 'Jan ' + (1 + (i % 28)), group: i % 2 ? 'earlier' : 'week',
  }))
  return { issues: [...state.issues, ...issues], documents: [...state.documents, ...documents] }
}

export function addBenchInbox(state: Pick<Synced, 'issues' | 'inbox'>, size: number): Pick<Synced, 'inbox'> {
  const people = ['ln', 'hp', 'tn', 'legan']
  const issues = state.issues.filter(i => /^ADV-\d{4}$/.test(i.id))
  const now = Date.now()
  const items = Array.from({ length: Math.floor((size * 3) / 20) }, (_, i): NewInboxItem => {
    const issue = issues[i % issues.length]!.id
    return {
      id: 'bench-n' + i, issue, who: people[i % 4]!, kind: i % 2 ? 'mention' : 'assigned', line: 'Update ' + i + ' on ' + issue, at: new Date(now - (1 + (i % 9)) * 3600000).toISOString(), time: (1 + (i % 9)) + 'h',
      read: i % 3 === 0, archived: false, snoozed: null, body: { time: '8:00 AM', text: 'Notification ' + i + ' about ' + issue, actions: ['issue'], reply: 'Reply' },
    }
  })
  return { inbox: [...state.inbox, ...items] }
}

type Rows = Parameters<typeof startStore>[0]

export type DemoRows = { base: Rows; added: Rows }

export const withBench = ({ base, added }: DemoRows, size: number): DemoRows => size ? {
  base: [...base, { data: state => addBenchRecords(state, size) }],
  added: [...added, { data: state => addBenchInbox(state, size) }],
} : { base, added }
