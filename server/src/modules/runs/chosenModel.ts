import type { AgentId, SourcePick, SourcePlace } from '../../../../shared/index.ts'
import { listed } from '../../platform/agents/agentList.ts'

export const hasModel = (place: SourcePlace, model: string): boolean => {
  if (place.custom) return place.custom.model === model
  return place.hub !== undefined || listed(place.agent)?.models === 'any' || !place.models?.length || place.models.includes(model)
}

export const knowsModel = (place: SourcePlace | undefined, model: string | null): boolean =>
  !!place && model !== null && (place.hub !== undefined || (place.models ?? listed(place.agent)?.usualModels ?? []).includes(model))

export const takesModel = (place: SourcePlace, model: string | undefined): boolean => model === undefined || !!place.custom || hasModel(place, model)

const OWN_DEFAULT = 'default'

export const namedModel = ({ model, usualModel }: Pick<SourcePick, 'model' | 'usualModel'>): string | undefined => (usualModel || !model || model === OWN_DEFAULT ? undefined : model)

export const withUsual = (model: string | null | undefined, isChosen: boolean): { usualModel?: true } => (model && !isChosen ? { usualModel: true } : {})

const RECORDED_ON = /-\d{4}-\d{2}(?:-\d{2})?$/

export function modelLabel(agent: AgentId, model: string): string {
  if (agent !== 'codex' || !/^(?:gpt|codex|o\d)\b/.test(model)) return model
  return model.replace(RECORDED_ON, '').split('-').map(word => word.charAt(0).toUpperCase() + word.slice(1)).join(' ').replace(/^Gpt /, 'GPT-')
}
