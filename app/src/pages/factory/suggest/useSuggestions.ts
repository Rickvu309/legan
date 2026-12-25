import { useMemo } from 'react'
import type { FactoryKind, FactorySuggestion } from '../../../../../shared/index.ts'
import { useStore } from '../../../lib/store.ts'
import { useRecords } from '../kit/useEdits.ts'
import { openChanges, type OpenChange, type Text } from './rows.ts'

export const COLLECTION = { requirement: 'requirements', blueprint: 'blueprints', workOrder: 'workOrders', testCase: 'testCases' } as const

const NONE: FactorySuggestion[] = []

const textOf = (record: { title: string; body?: Text['body']; criteria?: Text['criteria'] }): Text => ({ title: record.title, body: record.body ?? [], criteria: record.criteria ?? [] })

export function useSuggestions(kind: FactoryKind, id: string): { changes: OpenChange[] } {
  const all = useStore(s => s.factorySuggestions) ?? NONE
  const record = useRecords(COLLECTION[kind]).find(one => one.id === id)
  return useMemo(() => ({ changes: record ? openChanges(textOf(record), all.filter(item => item.of === id && item.state === 'open')) : [] }), [all, record, id])
}

export const openCount = ({ of, changes, state }: FactorySuggestion): number => state !== 'open' ? 0 : of ? changes.filter(change => change.state === 'open').length : 1

export function useOpenCounts(project: string): ReadonlyMap<string, number> {
  const all = useStore(s => s.factorySuggestions) ?? NONE
  return useMemo(() => {
    const counts = new Map<string, number>()
    for (const item of all) if (item.of && item.project === project && openCount(item)) counts.set(item.of, (counts.get(item.of) ?? 0) + openCount(item))
    return counts
  }, [all, project])
}

export function useNewSuggestions(project: string, kind: FactoryKind): FactorySuggestion[] {
  const all = useStore(s => s.factorySuggestions) ?? NONE
  return useMemo(() => all.filter(item => !item.of && item.project === project && item.kind === kind && item.state === 'open').toSorted((a, b) => a.at.localeCompare(b.at)), [all, project, kind])
}
