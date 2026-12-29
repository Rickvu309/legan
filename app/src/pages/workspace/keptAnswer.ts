import type { AppState } from '../../lib/store.ts'
import { nameTaken } from '../../lib/phaseNames/phaseNames.ts'
import { titleTooLong } from '../../lib/titles/titles.ts'

type Ask = NonNullable<AppState['askedChanges']>[number]

export function whyNotMine(ask: Ask, phases: NonNullable<AppState['factoryPhases']>): string | null {
  const name = ask.mine['name']
  if (typeof name !== 'string') return null
  if (ask.collection === 'factoryPhases' && nameTaken(phases, ask.record, name)) return `“${name}” is taken. Not renamed.`
  return ask.collection === 'projects' ? titleTooLong(name, undefined, 'name') : null
}
