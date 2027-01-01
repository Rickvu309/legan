import type { AgentId } from '../../../../shared/index.ts'
import { AGENTS, knowsAgent, modelName, modelOf, modelShortName, modelsOf } from '../../lib/agent/computer.ts'
import { agentThere, chosenModel, sentModel } from './runModel.ts'
import type { useWorkTarget } from './workTarget.ts'

export type ModelPick = { agent?: AgentId | undefined; model?: string | null | undefined; usualModel?: boolean; chosen?: true } | null | undefined

export function choiceOn({ synced, chosen, target, agentIds }: Pick<ReturnType<typeof useWorkTarget>, 'synced' | 'chosen' | 'target' | 'agentIds'>, pick: ModelPick) {
  const runsWith = pick?.agent ?? (target.agent && (agentIds.includes(target.agent) || !knowsAgent(target.agent)) ? target.agent : agentThere(agentIds, target.agent))
  const models = modelsOf(target, runsWith)
  const runs = chosenModel(target, runsWith, pick?.agent === runsWith ? pick.model : null)
  const model = sentModel({ target, agentIds }, runsWith, runs)
  const fallback = modelOf(target, runsWith)
  const known = models.some(m => m.value === fallback.value)
  const usual = known ? { chip: modelShortName(fallback.value, runsWith) ?? fallback.label, name: modelName(fallback.value, runsWith) ?? fallback.label } : { chip: AGENTS[runsWith].label, name: AGENTS[runsWith].label }
  return { chosen, agentIds, runsWith, runs, target, offered: model !== null, usual, checking: synced && !!chosen && !chosen.lastSeenAt && !pick?.agent, agent: runsWith, model }
}
