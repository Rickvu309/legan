import { getState, update, type AppState } from '../../../lib/store.ts'

type Facts = Pick<AppState, 'workspace' | 'settings' | 'remote'>

let tried = false

export const setFactory = (enabled: boolean): void => update(s => ({ settings: { ...s.settings, features: { ...s.settings.features, factory: { ...s.settings.features?.factory, enabled } } } }))

export const neverChosen = ({ workspace, settings, remote }: Facts): boolean =>
  !!remote && workspace.role === 'Owner' && settings.features?.factory?.enabled === undefined

export const turnsItselfOn = (state: Facts): boolean => !tried && neverChosen(state) && state.remote?.status === 'live'

export const undecided = (state: Facts): boolean => !tried && neverChosen(state)

export function turnOnOnce(): void {
  if (!turnsItselfOn(getState())) return
  tried = true
  setFactory(true)
}
