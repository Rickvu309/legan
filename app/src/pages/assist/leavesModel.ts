import type { AgentRun, AiSource, Computer } from '../../../../shared/index.ts'
import { isAddress, type Account } from '../../lib/accounts/accounts.ts'
import { AGENTS, agentOf, modelShortName, recordAgents } from '../../lib/agent/computer.ts'
import { isHubSource } from '../../lib/hubs/hubs.ts'
import type { AppState } from '../../lib/store.ts'

type Leaves = Pick<AgentRun, 'agent' | 'requestedModel' | 'choice'>
type To = Pick<Account, 'source' | 'agent'>
type Known = { computers?: readonly Computer[] | undefined; agentAccounts?: AppState['agentAccounts']; aiSources?: readonly AiSource[] | undefined; usual?: Partial<Record<Account['agent'], string | null>> | undefined }

const DEFAULT = 'its default model'

export function modelAfterLeaving(run: Leaves | undefined, to: To, { computers = [], agentAccounts = [], aiSources = [], usual }: Known): string | null {
  const from = run?.choice?.source
  if (!run || (!isAddress(from) && !isHubSource(from))) return null
  const called = (model: string) => modelShortName(model, to.agent) ?? model
  const chosen = run.choice?.modelChosen && run.agent === to.agent ? run.requestedModel : null
  if (isHubSource(to.source)) return chosen ? called(chosen) : DEFAULT
  if (isAddress(to.source)) return aiSources.find(one => one.source === to.source)?.model ?? DEFAULT
  const lists = agentAccounts.filter(one => one.source === to.source && one.agent === to.agent).flatMap(one => {
    const computer = computers.find(({ id }) => id === one.machine)
    return computer ? [agentOf({ agents: recordAgents(computer) }, to.agent).models] : []
  })
  const { models, reports } = AGENTS[to.agent]
  const has = (model: string) => reports ? lists.some(list => list?.includes(model)) : models.some(({ value }) => value === model)
  if (chosen && has(chosen)) return called(chosen)
  const model = usual?.[to.agent]
  return model && model !== 'default' && (!reports || has(model)) ? called(model) : DEFAULT
}

export const withModel = (description: string | undefined, model: string | null): string | undefined =>
  model === null ? description : description ? `${description}, with ${model}` : `With ${model}`
