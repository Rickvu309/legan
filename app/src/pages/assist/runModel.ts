import type { EditPreview } from './editChoice.ts'
import { agentOf, firstAble, knowsAgent, mayPick, modelName, modelOf, modelShortName, modelsOf } from '../../lib/agent/computer.ts'
import { isAddress, type Account } from '../../lib/accounts/accounts.ts'
import { isHubSource } from '../../lib/hubs/hubs.ts'
import { latestRun } from '../../lib/agent/agentSession.ts'
import { NEW_WORK, byHandAt, modelStill, pickedHere, startPick, type ByHand, type Touched } from './pick.ts'
import type { AgentAccount, AgentId, AgentRun, AgentSession, Issue, SessionRun, SourcePick, ThisComputer, WorkRunWith } from '../../../../shared/index.ts'

type ModelPick = { agent?: string | undefined; model?: string | null | undefined; usualModel?: boolean | undefined; machine?: string | null | undefined }

type ModelSession = Pick<AgentSession, 'agent'> & { model?: string | undefined; runs: readonly Pick<SessionRun, 'agent' | 'model' | 'startedAt'>[] }

export type RunRecord = Partial<Pick<AgentRun, 'requestedModel'>> & { choice?: { source?: string | null | undefined } | null | undefined } | null | undefined

type RunModelInput = {
  edit?: EditPreview | undefined
  target?: Partial<Pick<ThisComputer, 'agents' | 'models'>> & { agent?: AgentId | undefined }
  agentIds?: readonly AgentId[]
  session?: ModelSession | null | undefined
  record?: RunRecord
  issue?: Pick<Issue, 'id' | 'build'> | null | undefined
  issueSession?: ModelSession | null | undefined
  pick?: ModelPick | null | undefined
}

type RunModelChoice = { agent: AgentId; model: string | null; from: 'session' | 'issue' | 'build' | 'work' | 'computer'; usualModel?: boolean } & ByHand

export const agentThere = (there: readonly AgentId[], agent: AgentId | undefined): AgentId =>
  there.find(id => id === agent) ?? there.find(id => mayPick(id, 'documents')) ?? agent ?? firstAble('documents')

const newerBuild = (issue: RunModelInput['issue'], last: Pick<SessionRun, 'startedAt'> | null | undefined) => (issue?.build && (!last || (issue.build.at ?? '') > (last.startedAt ?? '')) ? issue.build : null)

export function pickFor({ issue = null, issueSession = null, pick = null }: Pick<RunModelInput, 'issue' | 'issueSession'> & { pick?: Touched | null }): SourcePick | null {
  const last = issueSession ? latestRun(issueSession) : null
  const picked = newerBuild(issue, last) as Touched | null
  const build = picked && { ...picked, ...byHandAt(issue!.id, picked.agent) }
  if (!last) return startPick(build ?? (pick && { agent: pick.agent, model: pick.model, usualModel: pick.usualModel, machine: pick.machine, ...byHandAt(NEW_WORK, pick.agent) }))
  return build && build.agent !== (last.agent ?? issueSession!.agent) ? startPick(build) : null
}

const hubPicked = (record: RunRecord): boolean => !record?.requestedModel && isHubSource(record?.choice?.source)

export function modelRan(run: Partial<Pick<SessionRun, 'agent' | 'model' | 'reason'>> | null | undefined, record: RunRecord): string | null {
  if (!run?.model || (hubPicked(record) && run.reason === 'hub_no_account')) return null
  const source = record?.choice?.source
  return modelName(run.model, run.agent) ?? (isHubSource(source) || isAddress(source) ? run.model : null)
}

const keptAway = (target: Target, agent: AgentId, value: string | null | undefined): string | null =>
  knowsAgent(agent) && value !== 'default' && agentOf(target, agent).state !== 'ready' ? modelStill(target, agent, value) : null

export function runModel({ edit, target = {}, agentIds = [], session = null, record = null, issue = null, issueSession = null, pick = null }: RunModelInput): RunModelChoice {
  const listed = (id: string | undefined): id is AgentId => agentIds.some(a => a === id) || (!!id && !knowsAgent(id))
  const fallback = [target.agent].find(listed) ?? agentThere(agentIds, target.agent)
  const known = (agent: AgentId, value: string | null | undefined): string | null => {
    if (!value) return null
    if (!knowsAgent(agent)) return value === 'default' ? null : value
    const models = modelsOf(target, agent)
    const short = modelShortName(value, agent)
    return (models.find(m => m.value === value) ?? models.find(m => m.short === short))?.value ?? keptAway(target, agent, value)
  }
  const usual = (agent: AgentId): string | null => known(agent, modelOf(target, agent).value)
  const kept = (agent: AgentId, ran: ModelSession): string | null =>
    known(agent, ran.model) ?? (hubPicked(record) ? null : known(agent, latestRun(ran)?.model) ?? known(agent, record?.requestedModel)) ?? usual(agent)
  if (session) {
    const run = latestRun(session)
    if (edit?.original.pick) {
      const { agent = edit.original.agent ?? run?.agent ?? session.agent ?? fallback, model } = edit.original.pick
      return { agent, model: known(agent, model ?? edit.original.model), from: 'session' }
    }
    const agent = run?.agent ?? session.agent ?? fallback
    if (edit) return { agent, model: known(agent, edit.original.model) ?? usual(agent), from: 'session' }
    return { agent, model: kept(agent, session), from: 'session' }
  }
  const last = issueSession ? latestRun(issueSession) : null
  const picked = newerBuild(issue, last)
  const used: ModelPick | null | undefined = picked ?? (last && { agent: last.agent ?? issueSession!.agent })
  const wanted = used ?? pick
  const agent = (wanted?.agent as AgentId | undefined) ?? fallback
  const from = wanted?.agent !== agent ? 'computer' : picked ? 'build' : used ? 'issue' : 'work'
  const named = from !== 'issue' && wanted?.agent === agent ? known(agent, wanted.model) : null
  const model = from === 'issue' ? kept(agent, issueSession!) : named ?? usual(agent)
  const fills = (from === 'build' || from === 'work') && !!model && (!named || !!wanted?.usualModel)
  const isPicked = (from === 'build' || from === 'work') && !!named && wanted?.usualModel === false
  const mark = from === 'build' ? byHandAt(issue!.id, agent) : from === 'work' ? byHandAt(NEW_WORK, agent) : {}
  return { agent, model, from, ...(fills && { usualModel: true }), ...(isPicked && { usualModel: false }), ...mark }
}

export const touched = ({ agent, model, from, usualModel, chosen }: RunModelChoice, picked: ModelPick | null = null): Touched | null => {
  if (from !== 'build' && from !== 'work' && !picked?.machine) return null
  return { agent, model, ...(model && from === 'computer' ? { usualModel: true } : usualModel !== undefined && { usualModel }), ...(picked?.machine && { machine: picked.machine }), ...(chosen && { chosen }) }
}

type Target = NonNullable<RunModelInput['target']>
type Runs = ReturnType<typeof modelOf>

function keptModel(target: Target, agent: AgentId, model: string | null | undefined): Runs | null {
  const value = keptAway(target, agent, model)
  if (!value) return null
  const label = modelName(value, agent) ?? value
  return { value, short: modelShortName(value, agent) ?? label, label, description: '' }
}

export const chosenModel = (target: Target, agent: AgentId, model: string | null | undefined): Runs =>
  modelsOf(target, agent).find(m => m.value === model) ?? keptModel(target, agent, model) ?? modelOf(!knowsAgent(agent) && model ? { ...target, models: { ...target.models, [agent]: model } } : target, agent)

export function modelRows(target: Target, id: AgentId, agent: AgentId, runs: Runs): Runs[] {
  if (!knowsAgent(id)) return [id === agent ? runs : modelOf(target, id)]
  const offered = modelsOf(target, id)
  const kept = id === agent && !offered.some(m => m.value === runs.value) ? keptModel(target, id, runs.value) : null
  return kept ? [...offered, kept] : offered
}

export function sentModel({ target, agentIds }: { target: Target; agentIds: readonly AgentId[] }, agent: AgentId, runs: Runs): string | null {
  if (!knowsAgent(agent)) return runs.value === 'default' ? null : runs.value
  return agentIds.includes(agent) && (modelsOf(target, agent).some(m => m.value === runs.value) || keptAway(target, agent, runs.value)) ? runs.value : null
}

export function onComputer(there: readonly AgentId[], choice: { agent: AgentId; model: string | null }): { agent: AgentId; model: string | null } {
  const agent = knowsAgent(choice.agent) ? agentThere(there, choice.agent) : choice.agent
  return agent === choice.agent ? choice : { agent, model: null }
}

export const picksModel = (agentIds: readonly AgentId[], agent: AgentId): boolean => knowsAgent(agent) && agentIds.includes(agent)
export const needsSetup = (agentIds: readonly AgentId[]): boolean => !agentIds.some(knowsAgent)
export const agentsShown = (agentIds: readonly AgentId[], agent: AgentId): readonly AgentId[] => (agentIds.length && !knowsAgent(agent) && !agentIds.includes(agent) ? [...agentIds, agent] : agentIds)

export function pickWorkModel(agent: AgentId, model: string, machine?: string | null, isUsual = false): WorkRunWith {
  pickedHere(NEW_WORK, agent)
  return { agent, model, pickedAgent: true, usualModel: isUsual, ...(machine && { machine }) }
}

const keepsAgent = (saved: WorkRunWith | undefined) => saved?.agent && (!saved.machine || saved.pickedAgent || !knowsAgent(saved.agent))

export const standsInFor = (saved: WorkRunWith | undefined, usual: AgentId, agent: AgentId): AgentId | null => (keepsAgent(saved) || agent === usual ? null : usual)

type Listed = readonly { id: string }[] | undefined

export const onListed = <Pick extends { machine?: string | null | undefined }>(pick: Pick, computers: Listed): Pick =>
  pick.machine && computers && !computers.some(one => one.id === pick.machine) ? { ...pick, machine: null } : pick

export function workPick(saved: WorkRunWith | undefined, usual: AgentId, there: readonly AgentId[], usualModel: string | null = null, computers?: Listed): Touched | null {
  if (!saved) return null
  const { agent, model, usualModel: isUsual } = saved
  const { machine } = onListed(saved, computers)
  if (keepsAgent(saved)) {
    const choice = { agent: agent as AgentId, model, ...(isUsual !== undefined && { usualModel: isUsual }) }
    return machine ? { ...choice, machine } : choice
  }
  if (!machine) return null
  return { ...onComputer(there, { agent: usual, model: usualModel }), ...(usualModel && { usualModel: true }), machine }
}

export function moveWork(saved: WorkRunWith | undefined, machine: string): WorkRunWith {
  if (saved && keepsAgent(saved)) return { ...saved, machine, ...(knowsAgent(saved.agent) && { pickedAgent: true }) }
  return { machine, model: null }
}

export function moveAccount(pick: Touched, machine: string, there: readonly AgentId[], listed: readonly Account[], signIns: readonly AgentAccount[] = []) {
  const account = listed.find(one => one.source === pick.source)
  const here = account && !account.stops && (account.own
    ? account.hub?.guest ? account.hub.users.includes(machine) : account.own.readyOn.includes(machine)
    : there.includes(pick.agent) && signIns.some(one => one.machine === machine && one.source === pick.source && one.state === 'ready'))
  const runWith: WorkRunWith = { agent: pick.agent, model: pick.model, machine, pickedAgent: true, ...(pick.usualModel !== undefined && { usualModel: pick.usualModel }) }
  return { selected: here ? { ...pick, machine } : null, runWith }
}

export function chooseAccount(pick: Touched, machine: string | null | undefined, agentsOn: (id: string) => AgentId[], listed: readonly Account[], signIns: readonly AgentAccount[] = []) {
  return machine ? moveAccount(pick, machine, agentsOn(machine), listed, signIns).selected ?? pick : pick
}
