import type { AppState } from '../../lib/store.ts'
import { update } from '../../lib/store.ts'
import feature from './feature.json' with { type: 'json' }

export type Row = {
  id: string
  name: string
  status: string
  priority: string
  updated: string
}

export const storeKey = 'feature:' + feature.key

const STATUS_CYCLE = ['in-progress', 'todo', 'in-review', 'done']
const PRIORITY_CYCLE = ['high', 'medium', 'low', 'urgent']

type FeatureState = AppState & { [key: string]: Row[] }

export const rowsOf = (state: AppState) => (state as FeatureState)[storeKey]!

export function setRows(change: (rows: Row[]) => Row[]) {
  update(state => ({ [storeKey]: change(rowsOf(state)) }))
}

export function data(state: AppState) {
  const rows: Row[] = state.projects.slice(0, 4).map((project, index) => ({
    id: project.id,
    name: project.name,
    status: STATUS_CYCLE[index % STATUS_CYCLE.length]!,
    priority: PRIORITY_CYCLE[index % PRIORITY_CYCLE.length]!,
    updated: project.target || 'Jan 15',
  }))
  return { [storeKey]: rows }
}

export function fresh() {
  return { [storeKey]: [] }
}
