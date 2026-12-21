import type { AppState } from '../../lib/store.ts'
import { update } from '../../lib/store.ts'
import feature from './feature.json' with { type: 'json' }

export type Entry = { id: string; who: string; action?: string; text?: string; time: string }

export type Brief = {
  id: string
  title: string
  description: string
  status: string
  priority: string
  updated: string
  activity: Entry[]
}

export const storeKey = 'feature:' + feature.key

type FeatureState = AppState & { [key: string]: Brief | null }

export const briefOf = (state: AppState) => (state as FeatureState)[storeKey] ?? null

export function setBrief(change: (brief: Brief | null) => Brief | null) {
  update(state => ({ [storeKey]: change(briefOf(state)) }))
}

export function data(state: AppState) {
  const brief: Brief = {
    id: feature.key + '-1',
    title: feature.label + ' brief',
    description: 'Capture key context, review open decisions and share updates with the team.',
    status: 'in-progress',
    priority: 'high',
    updated: 'Today',
    activity: [
      { id: 'ev-1', who: state.session.me, action: 'created this brief', time: 'Today' },
    ],
  }
  return { [storeKey]: brief }
}

export function fresh() {
  return { [storeKey]: null }
}
