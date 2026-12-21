import type { AppState } from '../../lib/store.ts'
import { update } from '../../lib/store.ts'
import feature from './feature.json' with { type: 'json' }

export type Prefs = { digest: string; mentions: boolean; teams: string[] }

export const storeKey = 'feature:' + feature.key

type FeatureState = AppState & { [key: string]: Prefs }

export const prefsOf = (state: AppState) => (state as FeatureState)[storeKey]!

export function setPrefs(change: (prefs: Prefs) => Prefs) {
  update(state => ({ [storeKey]: change(prefsOf(state)) }))
}

export function data(state: AppState) {
  const prefs: Prefs = {
    digest: 'daily',
    mentions: true,
    teams: state.teams.filter(team => team.joined).map(team => team.id),
  }
  return { [storeKey]: prefs }
}

export function fresh() {
  const prefs: Prefs = {
    digest: 'daily',
    mentions: false,
    teams: [],
  }
  return { [storeKey]: prefs }
}
