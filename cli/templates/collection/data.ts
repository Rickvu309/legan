import type { AppState } from '../../lib/store.ts'
import { update } from '../../lib/store.ts'
import feature from './feature.json' with { type: 'json' }

export type Item = { id: string; name: string; status: string }

export const storeKey = 'feature:' + feature.key

const STATUSES = ['Active', 'Review', 'Planned']

type FeatureState = AppState & { [key: string]: Item[] }

export const itemsOf = (state: AppState) => (state as FeatureState)[storeKey]!

export function setItems(change: (items: Item[]) => Item[]) {
  update(state => ({ [storeKey]: change(itemsOf(state)) }))
}

export function data(state: AppState) {
  const items: Item[] = state.projects.slice(0, 3).map(({ id, name }, index) => ({
    id,
    name,
    status: STATUSES[index % STATUSES.length]!,
  }))
  return { [storeKey]: items }
}

export function fresh() {
  return { [storeKey]: [] }
}
