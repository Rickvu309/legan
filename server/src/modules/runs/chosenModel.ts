import type { SourcePick, SourcePlace } from '../../../../shared/index.ts'
import { AGENTS, listed } from '../../platform/agents/agentList.ts'

const isHub = ({ hub }: SourcePlace): boolean => hub !== undefined

export const hasModel = (place: SourcePlace, model: string): boolean => {
  if (isHub(place)) return true
  if (place.custom) return place.custom.model === null || place.custom.model === model
  return listed(place.agent)?.models === 'any' || !place.models?.length || place.models.includes(model)
}

function listedFor({ agent, models }: SourcePlace, model: string): boolean {
  const known = listed(agent)
  return (models ?? known?.usualModels ?? []).includes(model) || (!!known?.modelsBegin && model.startsWith(known.modelsBegin))
}

export const knowsModel = (place: SourcePlace | undefined, model: string | null): boolean =>
  !!place && model !== null && (isHub(place) || (place.custom ? hasModel(place, model) : listedFor(place, model)))

export const listsModel = (place: SourcePlace, model: string): boolean => (place.custom ? place.custom.model === model : !isHub(place) && !!place.models?.includes(model))

export type NamedTogether = { source: string; model: string }
export type Wanted = { model?: string | undefined; named?: NamedTogether | undefined }

export const takesModel = (place: SourcePlace, { model, named }: Wanted): boolean =>
  model === undefined || hasModel(place, model) || (!!place.custom && named?.model === model && (named.source === place.source || named.source === place.own))

const OWN_DEFAULT = 'default'

export const namedModel = ({ model, usualModel }: Pick<SourcePick, 'model' | 'usualModel'>): string | undefined => (usualModel || !model || model === OWN_DEFAULT ? undefined : model)

export const withUsual = (model: string | null | undefined, isChosen: boolean): { usualModel?: true } => (model && !isChosen ? { usualModel: true } : {})

const RECORDED_ON = /-\d{4}-\d{2}(?:-\d{2})?$/

const USUAL: ReadonlySet<string> = new Set(Object.values(AGENTS).flatMap(({ usualModels }) => usualModels))

export function modelLabel(model: string): string {
  if (USUAL.has(model)) return model.charAt(0).toUpperCase() + model.slice(1)
  if (!/^(?:gpt|codex|o\d)\b/.test(model)) return model
  return model.replace(RECORDED_ON, '').split('-').map(word => word.charAt(0).toUpperCase() + word.slice(1)).join(' ').replace(/^Gpt /, 'GPT-')
}
