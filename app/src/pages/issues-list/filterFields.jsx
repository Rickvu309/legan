import { Avatar, HealthBadge, StatusIcon, STATUSES, PRIORITIES } from '../../design-system'
import { available } from '../../lib/available.ts'
import { availableTeam } from '../../lib/teamState.ts'
import { HEALTH, PROJECT_STATUS, ProjectStatusIcon } from '../workspace/common.tsx'
import { applyFilters, valueLabel, FILTER_FIELDS, REVIEW_STATES, DUE_OPTIONS } from './model.js'

const REVIEW_FIELDS = ['prepared', 'review']
const PLURAL = { status: 'statuses', priority: 'priorities', owner: 'owners', prepared: 'people', creator: 'creators', review: 'states', labels: 'labels', project: 'projects', due: 'dates' }

export function toggleIn(cur, field, value) {
  if (field === 'text') return [...cur.filter(f => f.field !== 'text'), { field: 'text', values: [value] }]
  const f = cur.find(x => x.field === field)
  if (!f) return [...cur, { field, values: [value] }]
  const values = f.values.includes(value) ? f.values.filter(v => v !== value) : [...f.values, value]
  return values.length ? cur.map(x => x === f ? { ...f, values } : x) : cur.filter(x => x !== f)
}

export function barFiltersOf(filters, ctx) {
  return filters.map(f => {
    if (f.field === 'text') return { id: 'text', field: 'Text', operator: 'contains', editable: true, value: f.values[0], autoFocus: !f.values[0] }
    const def = FILTER_FIELDS.find(x => x.id === f.field)
    const names = f.values.map(v => valueLabel(f.field, v, ctx))
    return { id: f.field, field: def?.label ?? f.field, fieldIcon: def?.icon, operator: f.not ? 'is not' : 'is', value: names.length > 2 ? `${names.length} ${PLURAL[f.field] || 'values'}` : names.join(', ') }
  })
}

const person = (id, name) => ({ value: id, label: name, iconNode: <Avatar id={id} size={16} /> })
const dot = color => <span className="il-fdot" style={{ background: color }} />

export function issueFilterFields(filters, ctx, base, index) {
  const people = ctx.people.map(p => person(p.id, p.name))
  const reviewIcons = {
    waiting: <Avatar id="mv" size={18} />, ready: <StatusIcon status="in-review" />,
    drafting: <StatusIcon status="in-progress" />, input: dot('var(--warning-text)'), approved: <StatusIcon status="done" />,
  }
  const options = {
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
  const counted = (field, value) => {
    const n = applyFilters(base, [{ field, values: [value] }], index).length
    return n ? `${n} ${n === 1 ? 'issue' : 'issues'}` : undefined
  }
  return FILTER_FIELDS.filter(field => available('reviews') || !REVIEW_FIELDS.includes(field.id)).map(field => {
    if (field.separator) return field
    const checked = filters.find(f => f.field === field.id)?.values || []
    return {
      ...field,
      options: options[field.id].map(option => ({ ...option, checked: checked.includes(option.value), trail: counted(field.id, option.value) })),
    }
  })
}

export function projectFilterFields(filters, { people, teams, health }) {
  return [
    { id: 'status', label: 'Status', icon: 'project', options: PROJECT_STATUS.map(st => ({ value: st.id, label: st.label, iconNode: <ProjectStatusIcon status={st.id} /> })) },
    { id: 'lead', label: 'Lead', icon: 'person', options: [...people.map(p => person(p.id, p.name)), { value: 'none', label: 'No lead', icon: 'person' }] },
    ...(health ? [{ id: 'health', label: 'Health', icon: 'insights', options: HEALTH.map(h => ({ value: h.id, label: h.id, iconNode: <HealthBadge health={h.health} showLabel={false} /> })) }] : []),
    { id: 'team', label: 'Team', icon: 'teams', options: teams.filter(availableTeam).map(t => ({ value: t.id, label: t.name, icon: t.icon || 'teamClient' })) },
  ].map(f => ({ ...f, search: f.options.length > 6, options: f.options.map(o => ({ ...o, checked: !!filters.find(x => x.field === f.id)?.values.includes(o.value) })) }))
}

const projectNames = (f, fields) => {
  const def = fields.find(x => x.id === f.field)
  return { def, names: f.values.map(v => def?.options.find(o => o.value === v)?.label ?? v) }
}

export function projectBarFilters(filters, fields) {
  return filters.map(f => {
    const { def, names } = projectNames(f, fields)
    return { id: f.field, field: def?.label ?? f.field, fieldIcon: def?.icon, operator: 'is', value: names.length > 2 ? `${names.length} values` : names.join(', ') }
  })
}

export function projectSentences(filters, fields) {
  return filters.map(f => {
    const { def, names } = projectNames(f, fields)
    return `${def?.label ?? f.field} is ${names.join(' or ')}`
  })
}

export const projectRules = filters => filters.flatMap(f => f.values.map(v => `${f.field}:${v}`))
