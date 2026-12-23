import { useMemo } from 'react'
import type { FactoryPhase } from '../../../../../shared/index.ts'
import { todayISO } from '../../../lib/issueFields.ts'
import { getState, insert, patch, uid, useStore } from '../../../lib/store.ts'
import { dayText } from '../kit/kinds.ts'

export type PhaseState = 'done' | 'current' | 'planned' | 'undated'

const WEEKS = 2
const NONE: readonly FactoryPhase[] = []

const dayOf = (iso: string): Date => {
  const [year, month, day] = iso.split('-').map(Number) as [number, number, number]
  return new Date(year, month - 1, day)
}

export const phasesOf = (all: readonly FactoryPhase[], project: string): FactoryPhase[] =>
  all.filter(one => one.project === project && !one.archivedAt).toSorted((a, b) => a.order - b.order)

const isoDay = (date: Date): string => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`

const addDays = (date: Date, n: number): Date => new Date(date.getFullYear(), date.getMonth(), date.getDate() + n)

export function usePhases(project: string): FactoryPhase[] {
  const all = useStore(s => s.factoryPhases) ?? NONE
  return useMemo(() => phasesOf(all, project), [all, project])
}

export function phaseState({ start, end }: Pick<FactoryPhase, 'start' | 'end'>, today: string = todayISO()): PhaseState {
  if (!start || !end) return 'undated'
  if (end < today) return 'done'
  return start > today ? 'planned' : 'current'
}

export const dateText = (iso: string): string => dayText(dayOf(iso).toISOString(), dayOf(todayISO()))

const daysBetween = (from: string, to: string): number => Math.round((dayOf(to).getTime() - dayOf(from).getTime()) / 86_400_000)

export function spanText({ start, end }: Pick<FactoryPhase, 'start' | 'end'>): string {
  const from = start && dateText(start)
  const to = end && dateText(end)
  if (from && to) return `${from} to ${to}`
  return from ? `From ${from}` : to ? `Until ${to}` : ''
}

export function nextPhase(phases: readonly FactoryPhase[], project: string): FactoryPhase {
  const last = phases.at(-1)
  const taken = new Set(phases.map(one => one.name))
  let n = phases.length + 1
  while (taken.has(`Phase ${n}`)) n++
  const start = last?.end ? addDays(dayOf(last.end), 1) : last ? null : dayOf(todayISO())
  const days = last?.start && last.end ? daysBetween(last.start, last.end) : WEEKS * 7 - 1
  return { id: uid('phs'), project, name: `Phase ${n}`, start: start && isoDay(start), end: start && isoDay(addDays(start, days)), order: (last?.order ?? 0) + 1 }
}

export function addPhase(project: string): FactoryPhase {
  const phase = nextPhase(phasesOf(getState().factoryPhases ?? [], project), project)
  insert('factoryPhases', phase)
  return phase
}

export const editPhase = (id: string, fields: Partial<Pick<FactoryPhase, 'name' | 'start' | 'end' | 'order' | 'archivedAt'>>): void => patch('factoryPhases', id, fields)

export type Dates = Pick<FactoryPhase, 'start' | 'end'>

export const endsBeforeStart = ({ start, end }: Dates): boolean => !!start && !!end && end < start

export function lengthText({ start, end }: Dates): string {
  if (!start || !end || end < start) return ''
  const days = daysBetween(start, end) + 1
  const [n, unit] = days % 7 ? [days, 'day'] : [days / 7, 'week']
  return `${n} ${unit}${n === 1 ? '' : 's'}`
}

export function overlapOf(phases: readonly FactoryPhase[], phase: FactoryPhase): FactoryPhase | null {
  const { start, end } = phase
  if (!start || !end || end < start) return null
  const at = phases.indexOf(phase)
  return phases.find((one, i) => one !== phase && !!one.start && !!one.end && one.start <= end && start <= one.end && (one.start < start || (one.start === start && i < at))) ?? null
}

export const nameTaken = (phases: readonly FactoryPhase[], id: string, name: string): boolean =>
  phases.some(one => one.id !== id && one.name.trim().toLocaleLowerCase() === name.trim().toLocaleLowerCase())

export function orderAt(phases: readonly FactoryPhase[], id: string, to: number): number {
  const others = phases.filter(one => one.id !== id)
  const above = others[to - 1]?.order, below = others[to]?.order
  if (above === undefined) return (below ?? 1) - 1
  return below === undefined ? above + 1 : (above + below) / 2
}

export function deletePhase({ id }: FactoryPhase): () => void {
  editPhase(id, { archivedAt: new Date().toISOString() })
  return () => editPhase(id, { archivedAt: null })
}
