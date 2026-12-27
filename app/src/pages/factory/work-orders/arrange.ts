import type { FactoryPhase, IssueFilter, Label, Person, WorkOrderGrouping, WorkOrderSort, WorkOrdersView } from '../../../../../shared/index.ts'
import { byText } from '../kit/byText.ts'
import type { ComposeLinks } from '../kit/compose.ts'
import { byKey } from '../kit/kinds.ts'
import { STAGE_GROUPS } from '../kit/stages.ts'
import { phaseState } from '../phases/phases.ts'
import { TYPES, type OrderRow } from './row.ts'

export type OrderFacts = { phases: readonly FactoryPhase[]; people: readonly Pick<Person, 'id' | 'name'>[]; labels: readonly Label[]; blueprints: readonly { id: string; key: string; title: string }[]; today: string }

export type OrderGroup = {
  id: string
  by: WorkOrderGrouping
  value: string | null
  label: string
  phase?: FactoryPhase
  color?: string
  rows: OrderRow[]
  done: number
  counted: number
  links: ComposeLinks
}

export type FilterField = 'stage' | 'assignee' | 'phase' | 'relation' | 'type' | 'priority' | 'blueprint' | 'requirement' | 'label'

export const RELATIONS = [
  { id: 'has_parent', label: 'Has a parent' },
  { id: 'has_children', label: 'Has child work orders' },
  { id: 'blocked', label: 'Is blocked' },
  { id: 'blocking', label: 'Is blocking' },
] as const

export const MOVING_PHASES = [
  { id: '@current', label: 'Current phase' },
  { id: '@previous', label: 'Previous phase' },
  { id: '@next', label: 'Next phase' },
  { id: '@past', label: 'All past phases' },
  { id: '@upcoming', label: 'All upcoming phases' },
] as const

const NOTHING = 'none'

function phasesMeant(values: readonly string[], { phases, today }: OrderFacts): Set<string> {
  const states = phases.map(one => phaseState(one, phases, today))
  const past = phases.filter((_, i) => states[i] === 'done')
  const upcoming = phases.filter((_, i) => states[i] === 'planned')
  const meant: Record<string, readonly (FactoryPhase | undefined)[]> = {
    '@current': phases.filter((_, i) => states[i] === 'current'),
    '@previous': [past.at(-1)],
    '@next': [upcoming[0]],
    '@past': past,
    '@upcoming': upcoming,
  }
  return new Set(values.flatMap(value => value in meant ? meant[value]!.flatMap(one => one ? [one.id] : []) : [value]))
}

const fold = (text: string): string => text.normalize('NFD').replace(/\p{M}/gu, '').replace(/[đĐ]/g, 'd').toLowerCase()

const inRelation: Record<string, (row: OrderRow) => boolean> = {
  has_parent: row => !!row.parent,
  has_children: row => row.children.total > 0,
  blocked: row => row.waitsFor.length > 0,
  blocking: row => row.blocks.length > 0,
}

const VALUES: Record<Exclude<FilterField, 'relation'>, (row: OrderRow) => readonly (string | null)[]> = {
  stage: row => [row.stage],
  assignee: row => [row.assignee],
  phase: row => [row.phase],
  type: row => [row.type],
  priority: row => [row.priority],
  blueprint: row => [row.blueprint?.id ?? null],
  requirement: row => row.requirements.length ? row.requirements : [null],
  label: row => row.labels.length ? row.labels : [null],
}

export function matcher(filters: readonly IssueFilter[], search: string, facts: OrderFacts): (row: OrderRow) => boolean {
  const tests = filters.filter(one => one.values.length).map(({ field, values }) => {
    if (field === 'relation') return (row: OrderRow) => values.some(value => inRelation[value]?.(row))
    const read = VALUES[field as keyof typeof VALUES]
    if (!read) return () => true
    const wanted = field === 'phase' ? phasesMeant(values, facts) : new Set(values)
    return (row: OrderRow) => read(row).some(value => wanted.has(value ?? NOTHING))
  })
  const words = fold(search).trim().split(/\s+/).filter(Boolean)
  return row => tests.every(test => test(row)) && words.every(word => fold(row.name).includes(word) || row.key.toLowerCase() === word || row.key.toLowerCase().split('-')[1] === word || (word.startsWith('wo-') && row.key.toLowerCase().startsWith(word)))
}

export function countsOf(field: FilterField, rows: readonly OrderRow[], view: Pick<WorkOrdersView, 'filters'>, search: string, facts: OrderFacts): (id: string) => number {
  const left = rows.filter(matcher(view.filters.filter(one => one.field !== field), search, facts))
  if (field === 'relation') return id => left.filter(matcher([{ field, values: [id] }], '', facts)).length
  const counts = new Map<string, number>()
  const count = (id: string): number => counts.get(id) ?? 0
  for (const row of left) {
    const values = VALUES[field](row)
    for (const value of values.length > 1 ? new Set(values) : values) {
      const id = value ?? NOTHING
      counts.set(id, count(id) + 1)
    }
  }
  return id => field === 'phase' && id.startsWith('@') ? [...phasesMeant([id], facts)].reduce((sum, phase) => sum + count(phase), 0) : count(id)
}

const at = (ids: readonly string[], id: string | null): number => {
  const found = id === null ? -1 : ids.indexOf(id)
  return found < 0 ? ids.length : found
}

const PRIORITY_NAMES = { urgent: 'Urgent', high: 'High', medium: 'Medium', low: 'Low', none: 'No priority' } as const

const PRIORITY_ORDER = Object.keys(PRIORITY_NAMES) as (keyof typeof PRIORITY_NAMES)[]

export function comparer(sort: WorkOrderSort, { phases, people }: OrderFacts): ((a: OrderRow, b: OrderRow) => number) | null {
  const phaseIds = phases.map(one => one.id)
  const names = new Map(people.map(one => [one.id, one.name]))
  switch (sort) {
    case 'manual': return null
    case 'key': return byKey
    case 'name': return (a, b) => byText(a.name, b.name)
    case 'stage': return (a, b) => at(STAGE_GROUPS, a.group) - at(STAGE_GROUPS, b.group) || a.words.localeCompare(b.words)
    case 'priority': return (a, b) => at(PRIORITY_ORDER, a.priority) - at(PRIORITY_ORDER, b.priority)
    case 'assignee': return (a, b) => Number(!a.assignee) - Number(!b.assignee) || byText(names.get(a.assignee ?? '') ?? '', names.get(b.assignee ?? '') ?? '')
    case 'phase': return (a, b) => at(phaseIds, a.phase) - at(phaseIds, b.phase)
    case 'type': return (a, b) => TYPES.findIndex(one => one.id === a.type) - TYPES.findIndex(one => one.id === b.type)
    case 'created': return (a, b) => a.created.localeCompare(b.created)
    case 'updated': return (a, b) => a.updated.localeCompare(b.updated)
  }
}

export function sorted(rows: readonly OrderRow[], { sort, direction }: Pick<WorkOrdersView, 'sort' | 'direction'>, facts: OrderFacts): OrderRow[] {
  const compare = comparer(sort, facts)
  if (!compare) return [...rows]
  return rows.toSorted((a, b) => (direction === 'desc' ? -compare(a, b) : compare(a, b)) || byKey(a, b))
}

type Slot = Omit<OrderGroup, 'rows' | 'done' | 'counted' | 'by'>

export function slotsOf(by: WorkOrderGrouping, facts: OrderFacts): Slot[] {
  switch (by) {
    case 'none': return [{ id: 'all', value: null, label: 'All work orders', links: {} }]
    case 'phase': return [
      ...facts.phases.map(phase => ({ id: phase.id, value: phase.id, label: phase.name, phase, links: { phase: phase.id } })),
      { id: NOTHING, value: null, label: 'No phase', links: { phase: null } },
    ]
    case 'stage': return STAGE_GROUPS.map(name => ({ id: name, value: name, label: name, links: {} }))
    case 'priority': return PRIORITY_ORDER.map(id => ({ id, value: id, label: PRIORITY_NAMES[id], links: { priority: id } }))
    case 'assignee': return [
      ...facts.people.map(({ id, name }) => ({ id, value: id, label: name, links: { assignee: id } })),
      { id: NOTHING, value: null, label: 'No assignee', links: { assignee: null } },
    ]
    case 'blueprint': return [
      ...facts.blueprints.map(({ id, key, title }) => ({ id, value: id, label: title || key, links: { blueprint: id } })),
      { id: NOTHING, value: null, label: 'No blueprint', links: {} },
    ]
    case 'label': return [
      ...facts.labels.map(({ id, name, color }) => ({ id, value: id, label: name, color, links: { labels: [id] } })),
      { id: NOTHING, value: null, label: 'No label', links: {} },
    ]
  }
}

function placeOf(by: WorkOrderGrouping, row: OrderRow, known: ReadonlySet<string>): string {
  const value = by === 'phase' ? row.phase : by === 'stage' ? row.group : by === 'priority' ? row.priority : by === 'assignee' ? row.assignee
    : by === 'blueprint' ? row.blueprint?.id : by === 'label' ? row.labels.find(id => known.has(id)) : 'all'
  return value && known.has(value) ? value : NOTHING
}

const ALWAYS: ReadonlySet<WorkOrderGrouping> = new Set(['phase', 'stage', 'priority', 'none'])

export type Arranged = { groups: OrderGroup[]; count: number; narrowed: boolean }

export function nested(rows: readonly OrderRow[]): { rows: OrderRow[]; depth: Map<string, number> } {
  const here = new Set(rows.map(one => one.id))
  const under = new Map<string, OrderRow[]>()
  const parentOf = (row: OrderRow): string => row.parent && row.parent.id !== row.id && here.has(row.parent.id) ? row.parent.id : ''
  for (const row of rows) {
    const there = under.get(parentOf(row))
    if (there) there.push(row)
    else under.set(parentOf(row), [row])
  }
  const depth = new Map<string, number>()
  const list: OrderRow[] = []
  const walk = (row: OrderRow, level: number): void => {
    if (depth.has(row.id)) return
    depth.set(row.id, level)
    list.push(row)
    for (const child of under.get(row.id) ?? []) walk(child, level + 1)
  }
  for (const row of under.get('') ?? []) walk(row, 0)
  for (const row of rows) walk(row, 0)
  return { rows: list, depth }
}

export const foldId = (row: string): string => `under:${row}`

export function unfolded(rows: readonly OrderRow[], closed: readonly string[]): OrderRow[] {
  const here = new Map(rows.map(one => [one.id, one]))
  const shut = new Set(closed)
  const hidden = (row: OrderRow, seen: ReadonlySet<string> = new Set()): boolean => {
    const above = row.parent && !seen.has(row.id) ? here.get(row.parent.id) : undefined
    return !!above && above !== row && (shut.has(foldId(above.id)) || hidden(above, new Set([...seen, row.id])))
  }
  return rows.filter(row => !hidden(row))
}

export function arrange(rows: readonly OrderRow[], view: WorkOrdersView, search: string, facts: OrderFacts): Arranged {
  const narrowed = !!search.trim() || view.filters.some(one => one.values.length)
  const shown = sorted(rows.filter(matcher(view.filters, search, facts)).filter(row => view.children || !row.parent), view, facts)
  const slots = slotsOf(view.group, facts)
  const known = new Set(slots.map(one => one.id))
  const placed = new Map<string, OrderRow[]>()
  for (const row of shown) {
    const place = placeOf(view.group, row, known)
    const there = placed.get(place)
    if (there) there.push(row)
    else placed.set(place, [row])
  }
  const groups = slots.map(slot => {
    const found = placed.get(slot.id) ?? []
    const own = view.show === 'table' ? nested(found).rows : found
    return { ...slot, by: view.group, rows: own, done: own.filter(row => row.stage === 'delivered').length, counted: own.filter(row => row.stage !== 'canceled').length }
  })
  return { groups: groups.filter(one => one.rows.length || (!narrowed && ALWAYS.has(view.group) && one.id !== NOTHING)), count: shown.length, narrowed }
}

export function placeBefore(rows: readonly OrderRow[], id: string, before: string | null): Map<string, number> {
  const moved = rows.find(one => one.id === id)
  if (!moved || before === id) return new Map()
  const others = rows.filter(one => one.id !== id)
  const found = before === null ? -1 : others.findIndex(one => one.id === before)
  const spot = found < 0 ? others.length : found
  const next = others[spot]?.order.order
  const last = others[spot - 1]?.order.order
  if (spot === 0) return new Map([[id, (next ?? 1) - 1]])
  if (last !== undefined && (next === undefined || next - last > 1e-6)) return new Map([[id, next === undefined ? last + 1 : (last + next) / 2]])
  const list = [...others.slice(0, spot), moved, ...others.slice(spot)]
  const missing = list.findIndex(one => one.id !== id && one.order.order === undefined)
  const whole = last !== undefined || missing < 0
  const from = whole ? 0 : missing
  const base = whole ? 0 : list[from - 1]?.order.order ?? 0
  const until = whole ? list.length : spot + 1
  return new Map(list.slice(from, until).map((one, i) => [one.id, base + i + 1]))
}

export function stepOver(rows: readonly OrderRow[], group: readonly OrderRow[], id: string, by: 1 | -1): { places: Map<string, number>; at: number; of: number } | null {
  const row = group.find(one => one.id === id)
  if (!row) return null
  const here = new Set(group.map(one => one.id))
  const parentOf = (one: OrderRow): string | null => one.parent && here.has(one.parent.id) ? one.parent.id : null
  const siblings = group.filter(one => parentOf(one) === parentOf(row))
  const now = siblings.indexOf(row)
  const other = siblings[now + by]
  if (!other) return null
  const others = rows.filter(one => one.id !== id)
  const before = by < 0 ? other.id : others[others.findIndex(one => one.id === other.id) + 1]?.id ?? null
  return { places: placeBefore(rows, id, before), at: now + by + 1, of: siblings.length }
}

export function siblingBefore(group: readonly OrderRow[], row: OrderRow, before: string | null): string | null | undefined {
  const here = new Map(group.map(one => [one.id, one]))
  const above = (one: OrderRow | undefined): string | null => one?.parent && one.parent.id !== one.id && here.has(one.parent.id) ? one.parent.id : null
  const parent = here.has(row.id) ? above(row) : null
  const under = (id: string): boolean => {
    const seen = new Set<string>()
    for (let up = above(here.get(id)); up && !seen.has(up); up = above(here.get(up))) {
      if (up === parent) return true
      seen.add(up)
    }
    return false
  }
  const at = before === null ? group.length : group.findIndex(one => one.id === before)
  if (parent) {
    const start = group.findIndex(one => one.id === parent) + 1
    const end = start + group.slice(start).findIndex(one => !under(one.id))
    const last = end < start ? group.length : end
    if (at < start || at > last) return undefined
    return group.slice(at, last).find(one => above(one) === parent)?.id ?? group.slice(last).find(one => !under(one.id))?.id ?? null
  }
  return group.slice(at).find(one => above(one) === null)?.id ?? null
}
