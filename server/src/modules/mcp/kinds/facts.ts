import { randomBytes } from 'node:crypto'
import type { IssueStatusLabel, PriorityId, ProjectStatus } from '../../../../../shared/index.ts'
import { oneLine } from '../names.ts'

export type Marked = { id: string; name: string; outside: boolean }
type Own = { own: string }
type Counts = { counts: Readonly<Record<string, number>> }
type Id = { id: string; name?: string }
export type Fact = string | number | null | undefined | Own | Counts | Id | Marked | readonly Marked[]

const LONGEST = 500
const ISSUE_STATUSES = Object.keys({ Triage: true, Backlog: true, Todo: true, 'In Progress': true, 'In Review': true, Done: true, Canceled: true } satisfies Record<IssueStatusLabel, true>).map(label => label.toLowerCase().replace(' ', '-'))
const PROJECT_STATUSES = Object.keys({ backlog: true, planned: true, active: true, completed: true, canceled: true } satisfies Record<ProjectStatus, true>)
const PRIORITIES = Object.keys({ none: true, urgent: true, high: true, medium: true, low: true } satisfies Record<PriorityId, true>)
const CLOSED: ReadonlySet<string> = new Set([...ISSUE_STATUSES, ...PROJECT_STATUSES, ...PRIORITIES, 'duplicate', 'draft', 'sample'])
const DATE = /^\d{4}-\d\d-\d\d(?:T\d\d:\d\d(?::\d\d(?:\.\d{1,9})?)?(?:Z|[+-]\d\d:\d\d))?$/

export const isFree = (value: string): boolean => !CLOSED.has(value) && !DATE.test(value) && value === '-'

export function fenced(text: string, outside: boolean, joint = '\n'): string {
  if (!outside) return text
  const id = randomBytes(8).toString('hex')
  return `<<outside ${id}>>${joint}${text}${joint}<<end of outside ${id}>>`
}

const nameOf = ({ id, ...rest }: Id | Marked): string =>
  [oneLine(id), 'name' in rest && rest.name && fenced(oneLine(rest.name, LONGEST), 'outside' in rest && rest.outside, ' ')].filter(Boolean).join(' ')

function printed(fact: Fact): string {
  if (fact === null || fact === undefined) return ''
  if (typeof fact === 'number') return String(fact)
  if (typeof fact === 'string') return fenced(oneLine(fact, LONGEST), isFree(fact), ' ')
  if ('own' in fact) return oneLine(fact.own, LONGEST)
  if ('counts' in fact) return Object.entries(fact.counts).map(([name, count]) => `${oneLine(name)} ${count}`).join(', ')
  return 'id' in fact ? nameOf(fact) : fact.map(nameOf).join(', ')
}

export const lineOf = (lead: string, ...facts: readonly Fact[]): string => [oneLine(lead, LONGEST), ...facts.map(printed)].filter(Boolean).join(' | ')

export const factLine = (name: string, fact: Fact): string => `${name}: ${printed(fact) || 'none'}`

export function shownFact(fact: Fact): unknown {
  if (typeof fact === 'string') return isFree(fact) ? { text: fact, outside: true } : fact
  if (typeof fact !== 'object' || fact === null) return fact ?? null
  return 'own' in fact ? fact.own : 'counts' in fact ? fact.counts : fact
}
