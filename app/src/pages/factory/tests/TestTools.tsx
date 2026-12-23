import type { ComponentProps, ReactNode } from 'react'
import { FilterPanel, ListTools, type ListNoun } from '../../../design-system/index.ts'
import { Filtered } from '../kit/Filtered.tsx'
import type { ViewControl } from './view.ts'

type PanelProps = ComponentProps<typeof FilterPanel>

export const CASES: ListNoun = { one: 'test case', many: 'test cases' }

export const RUNS: ListNoun = { one: 'test run', many: 'test runs' }

type TestToolsProps = { noun: ListNoun; control: ViewControl; count: number; total: number; create?: ReactNode } & Required<Pick<PanelProps, 'display' | 'filters'>>

export const TestTools = ({ noun, control: { view, set, active, reset, clear }, count, total, create, display, filters }: TestToolsProps) => (
  <>
    <ListTools noun={noun} search={view.search} onSearch={search => set({ search })} filtersOn={active} end={create}
      panel={at => <FilterPanel {...at} display={display} filters={filters} onClear={() => set({ filters: {} })} onReset={reset} />} />
    <Filtered count={count} total={total} search={view.search} filters={filters} onClear={clear} />
  </>
)
