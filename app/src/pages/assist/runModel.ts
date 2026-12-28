import { AGENT_IDS, knowsAgent, modelName, modelOf, modelShortName, modelsOf } from '../../lib/agent/computer.ts'
import { isAddress } from '../../lib/accounts/accounts.ts'
import { isHubSource } from '../../lib/hubs/hubs.ts'
import { latestRun } from '../../lib/agent/agentSession.ts'
import { startPick, type Touched } from './pick.ts'
import type { AgentId, AgentRun, AgentSession, Issue, SessionRun, SourcePick, ThisComputer } from '../../../../shared/index.ts'

type ModelPick = { agent?: string | undefined; model?: string | null | undefined; machine?: string | null | undefined }

type ModelSession = Pick<AgentSession, 'agent'> & { model?: string | undefined; runs: readonly Pick<SessionRun, 'agent' | 'model' | 'startedAt'>[] }

export type RunRecord = Partial<Pick<AgentRun, 'requestedModel'>> & { choice?: { source?: string | null | undefined } | null | undefined } | null | undefined

type RunModelInput = {
  target?: Partial<Pick<ThisComputer, 'agents' | 'models'>> & { agent?: AgentId | undefined }
  agentIds?: readonly AgentId[]
  session?: ModelSession | null | undefined
  record?: RunRecord
  issue?: Pick<Issue, 'id' | 'build'> | null | undefined
  issueSession?: ModelSession | null | undefined
  pick?: ModelPick | null | undefined
}

type RunModelChoice = { agent: AgentId; model: string | null; from: 'session' | 'issue' | 'build' | 'work' | 'computer' }

const newerBuild = (issue: RunModelInput['issue'], last: Pick<SessionRun, 'startedAt'> | null | undefined) => (issue?.build && (!last || (issue.build.at ?? '') > (last.startedAt ?? '')) ? issue.build : null)

export function pickFor({ issue = null, issueSession = null, pick = null }: Pick<RunModelInput, 'issue' | 'issueSession'> & { pick?: Touched | null }): SourcePick | null {
  const last = issueSession ? latestRun(issueSession) : null
  const build = newerBuild(issue, last) as Touched | null
  if (!last) return startPick(build ?? pick)
  return build && build.agent !== (last.agent ?? issueSession!.agent) ? startPick(build) : null
}

const hubPicked = (record: RunRecord): boolean => !record?.requestedModel && isHubSource(record?.choice?.source)

export function modelRan(run: Partial<Pick<SessionRun, 'model' | 'reason'>> | null | undefined, record: RunRecord): string | null {
  if (!run?.model || (hubPicked(record) && run.reason === 'hub_no_account')) return null
  const source = record?.choice?.source
  return modelName(run.model) ?? (isHubSource(source) || isAddress(source) ? run.model : null)
}

export function runModel({ target = {}, agentIds = [], session = null, record = null, issue = null, issueSession = null, pick = null }: RunModelInput): RunModelChoice {
  const listed = (id: string | undefined): id is AgentId => agentIds.some(a => a === id) || (!!id && !knowsAgent(id))
  const fallback = [target.agent].find(listed) ?? agentIds[0] ?? target.agent ?? AGENT_IDS[0]!
  const known = (agent: AgentId, value: string | null | undefined): string | null => {
    if (!value) return null
    if (!knowsAgent(agent)) return value === 'default' ? null : value
    const models = modelsOf(target, agent)
    const short = modelShortName(value)
    return (models.find(m => m.value === value) ?? models.find(m => m.short === short))?.value ?? null
  }
  const usual = (agent: AgentId): string | null => known(agent, modelOf(target, agent).value)
  const kept = (agent: AgentId, ran: ModelSession): string | null =>
    known(agent, ran.model) ?? (hubPicked(record) ? null : known(agent, latestRun(ran)?.model) ?? known(agent, record?.requestedModel)) ?? usual(agent)
  if (session) {
    const run = latestRun(session)
    const agent = run?.agent ?? session.agent ?? fallback
    return { agent, model: kept(agent, session), from: 'session' }
  }
  const last = issueSession ? latestRun(issueSession) : null
  const picked = newerBuild(issue, last)
  const used: ModelPick | null | undefined = picked ?? (last && { agent: last.agent ?? issueSession!.agent })
  const wanted = used ?? pick
  const agent = listed(wanted?.agent) ? wanted.agent : fallback
  const from = wanted?.agent !== agent ? 'computer' : picked ? 'build' : used ? 'issue' : 'work'
  const model = from === 'issue' ? kept(agent, issueSession!) : (wanted?.agent === agent ? known(agent, wanted.model) : null) ?? usual(agent)
  return { agent, model, from }
}

export const touched = ({ agent, model, from }: RunModelChoice, picked: ModelPick | null = null): Touched | null => {
  if (from !== 'build' && from !== 'work' && !picked?.machine) return null
  return { agent, model, ...(picked?.machine && { machine: picked.machine }) }
}
