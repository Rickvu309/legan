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

export function spanText({ start, end }: Pick<FactoryPhase, 'start' | 'end'>): string {
  const from = start && dayText(dayOf(start).toISOString(), dayOf(todayISO()))
  const to = end && dayText(dayOf(end).toISOString(), dayOf(todayISO()))
  if (from && to) return `${from} to ${to}`
  return from ? `From ${from}` : to ? `Until ${to}` : ''
}

export function nextPhase(phases: readonly FactoryPhase[], project: string): FactoryPhase {
  const last = phases.at(-1)
  const taken = new Set(phases.map(one => one.name))
  let n = phases.length + 1
  while (taken.has(`Phase ${n}`)) n++
  const start = last?.end ? addDays(dayOf(last.end), 1) : last ? null : dayOf(todayISO())
  const days = last?.start && last.end ? Math.round((dayOf(last.end).getTime() - dayOf(last.start).getTime()) / 86_400_000) : WEEKS * 7 - 1
  return { id: uid('phs'), project, name: `Phase ${n}`, start: start && isoDay(start), end: start && isoDay(addDays(start, days)), order: (last?.order ?? 0) + 1 }
}

export function addPhase(project: string): FactoryPhase {
  const phase = nextPhase(phasesOf(getState().factoryPhases ?? [], project), project)
  insert('factoryPhases', phase)
  return phase
}

export const editPhase = (id: string, fields: Partial<Pick<FactoryPhase, 'name' | 'start' | 'end' | 'order' | 'archivedAt'>>): void => patch('factoryPhases', id, fields)
