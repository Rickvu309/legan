import type { AppState } from '../../lib/store.ts'
import { update } from '../../lib/store.ts'
import feature from './feature.json' with { type: 'json' }

export type Tab = 'open' | 'closed'

export const storeKey = 'feature:' + feature.key

type FeatureState = AppState & { [key: string]: Tab }

export const tabOf = (state: AppState) => (state as FeatureState)[storeKey]!

export function setTab(tab: Tab) {
  update({ [storeKey]: tab })
}

export function data() {
  const tab: Tab = 'open'
  return { [storeKey]: tab }
}

export const fresh = data
