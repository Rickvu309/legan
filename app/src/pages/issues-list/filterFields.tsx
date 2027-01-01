import type { ComponentProps, ReactNode } from 'react'
import type { IssueFilter, Issue, Team } from '../../../../shared/index.ts'
import { Avatar, HealthBadge, StatusIcon, STATUSES, PRIORITIES, type FilterBar } from '../../design-system/index.ts'
import { available } from '../../lib/available.ts'
import { getState } from '../../lib/store.ts'
import { availableTeam } from '../../lib/teamState.ts'
import { HEALTH, PROJECT_STATUS, ProjectStatusIcon } from '../workspace/common.tsx'
import { filterCounts } from './issueFilters.ts'
import { type applyFilters, valueLabel, FILTER_FIELDS, REVIEW_STATES, DUE_OPTIONS } from './model.ts'

type BarProps = ComponentProps<typeof FilterBar>
type AvailableFilter = NonNullable<BarProps['availableFilters']>[number]
type BarFilter = NonNullable<BarProps['filters']>[number]
type Option = NonNullable<Extract<AvailableFilter, { id: string }>['options']>[number]
type ProjectOption = Option & { value: string }
type ProjectField = { id: string; label: string; icon: string; options: ProjectOption[] }
type NamedField = { separator?: boolean | undefined; id?: string | undefined; label?: string | undefined; icon?: string | undefined; options?: readonly Pick<Option, 'value' | 'label'>[] | undefined }
type Ctx = Parameters<typeof valueLabel>[2]
type ReviewIndex = Parameters<typeof applyFilters>[2]
type Named = { id: string; name: string }

const REVIEW_FIELDS = ['prepared', 'review']
const PLURAL: Record<string, string> = { team: 'teams', status: 'statuses', priority: 'priorities', owner: 'owners', prepared: 'people', creator: 'creators', review: 'states', labels: 'labels', project: 'projects', due: 'dates' }

export function toggleIn(cur: IssueFilter[], field: string, value: string): IssueFilter[] {
  if (field === 'text') return [...cur.filter(f => f.field !== 'text'), { field: 'text', values: [value] }]
  const f = cur.find(x => x.field === field)
  if (!f) return [...cur, { field, values: [value] }]
  const values = f.values.includes(value) ? f.values.filter(v => v !== value) : [...f.values, value]
  return values.length ? cur.map(x => x === f ? { ...f, values } : x) : cur.filter(x => x !== f)
}

export function barFiltersOf(filters: readonly IssueFilter[], ctx: Ctx): BarFilter[] {
  return filters.map((f): BarFilter => {
    if (f.field === 'text') return { id: 'text', field: 'Text', operator: 'contains', editable: true, value: f.values[0], autoFocus: !f.values[0] }
    const def = FILTER_FIELDS.find(x => x.id === f.field)
    const names = f.values.map(v => valueLabel(f.field, v, ctx))
    return { id: f.field, field: def?.label ?? f.field, fieldIcon: def?.icon, operator: f.not ? 'is not' : 'is', value: names.length > 2 ? `${names.length} ${PLURAL[f.field] || 'values'}` : names.join(', ') }
  })
}

const person = (id: string, name: string): ProjectOption => ({ value: id, label: name, iconNode: <Avatar id={id} size={16} /> })
const dot = (color: string) => <span className="il-fdot" style={{ background: color }} />

export function issueFilterFields(filters: readonly IssueFilter[], ctx: Ctx, base: Issue[], index: ReviewIndex): AvailableFilter[] {
  const used = new Set([...base.map(i => i.team), ...(filters.find(f => f.field === 'team')?.values ?? [])])
  const teams = (ctx.teams ?? []).filter(t => used.has(t.id))
  const people = ctx.people.map(p => person(p.id, p.name))
  const reviewIcons: Record<string, ReactNode> = {
    waiting: <Avatar id={getState().session.me} size={18} />, ready: <StatusIcon status="in-review" />,
    drafting: <StatusIcon status="in-progress" />, input: dot('var(--warning-text)'), approved: <StatusIcon status="done" />,
  }
  const options: Record<string, Option[]> = {
    team: teams.map(t => ({ value: t.id, label: t.name, icon: t.icon || 'teamClient' })),
    status: STATUSES.map(x => ({ value: x.id, label: x.label, iconNode: <StatusIcon status={x.id} /> })),
    priority: PRIORITIES.map(x => ({ value: x.id, label: x.label, icon: x.icon })),
    owner: [...people, { value: 'none', label: 'Unassigned', icon: 'user' }],
    prepared: [person('legan', 'Legan'), ...people],
    creator: [...people, person('legan', 'Legan')],
    review: REVIEW_STATES.map(r => ({ value: r.id, label: r.label, iconNode: reviewIcons[r.id] })),
    labels: ctx.labels.map(l => ({ value: l.id, label: l.name, iconNode: dot(l.color) })),
    project: [...ctx.projects.map(p => ({ value: p.id, label: p.name, icon: 'project' })), { value: 'none', label: 'No project', icon: 'project' }],
    due: DUE_OPTIONS.map(d => ({ value: d.id, label: d.label, icon: 'calendar' })),
  }
  const fields = FILTER_FIELDS.filter(field => available('reviews') || !REVIEW_FIELDS.includes(field.id!)).filter(field => field.id !== 'team' || teams.length > 1)
  const counts = filterCounts(base, fields.flatMap(field => field.separator ? [] : [field.id]), index)
  const counted = (field: string, value: string | number) => {
    const n = counts.get(field)?.get(value)
    return n ? `${n} ${n === 1 ? 'issue' : 'issues'}` : undefined
  }
  return fields.map((field): AvailableFilter => {
    if (field.separator) return field
    const checked: readonly unknown[] = filters.find(f => f.field === field.id)?.values || []
    return {
      ...field,
      options: options[field.id]!.map(option => ({ ...option, checked: checked.includes(option.value), trail: counted(field.id, option.value) })),
    }
  })
}

export function projectFilterFields(filters: readonly IssueFilter[], { people, teams, health }: { people: readonly Named[]; teams: readonly Team[]; health: boolean }) {
  const fields: ProjectField[] = [
    { id: 'status', label: 'Status', icon: 'project', options: PROJECT_STATUS.map(st => ({ value: st.id, label: st.label, iconNode: <ProjectStatusIcon status={st.id} /> })) },
    { id: 'lead', label: 'Lead', icon: 'person', options: [...people.map(p => person(p.id, p.name)), { value: 'none', label: 'No lead', icon: 'person' }] },
    ...(health ? [{ id: 'health', label: 'Health', icon: 'insights', options: HEALTH.map(h => ({ value: h.id, label: h.id, iconNode: <HealthBadge health={h.health} showLabel={false} /> })) }] : []),
    { id: 'team', label: 'Team', icon: 'teams', options: teams.filter(availableTeam).map(t => ({ value: t.id, label: t.name, icon: t.icon || 'teamClient' })) },
  ]
  return fields.map(f => ({ ...f, search: f.options.length > 6, options: f.options.map(o => ({ ...o, checked: !!filters.find(x => x.field === f.id)?.values.includes(o.value) })) }))
}

const projectNames = (f: IssueFilter, fields: readonly NamedField[]) => {
  const def = fields.find(x => x.id === f.field)
  return { def, names: f.values.map(v => def?.options!.find(o => o.value === v)?.label ?? v) }
}

export function projectBarFilters(filters: readonly IssueFilter[], fields: readonly NamedField[]): BarFilter[] {
  return filters.map((f): BarFilter => {
    const { def, names } = projectNames(f, fields)
    return { id: f.field, field: def?.label ?? f.field, fieldIcon: def?.icon, operator: 'is', value: names.length > 2 ? `${names.length} values` : names.join(', ') }
  })
}

export function projectSentences(filters: readonly IssueFilter[], fields: readonly NamedField[]): string[] {
  return filters.map(f => {
    const { def, names } = projectNames(f, fields)
    return `${def?.label ?? f.field} is ${names.join(' or ')}`
  })
}

export const projectRules = (filters: readonly IssueFilter[]): string[] => filters.flatMap(f => f.values.map(v => `${f.field}:${v}`))
