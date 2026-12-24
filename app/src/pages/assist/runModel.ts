import { AGENT_IDS, modelOf, modelShortName, modelsOf } from '../../lib/agent/computer.ts'
import { latestRun } from '../../lib/agent/agentSession.ts'
import type { Touched } from './pick.ts'
import type { AgentId, AgentRun, AgentSession, Issue, SessionRun, ThisComputer } from '../../../../shared/index.ts'

type ModelPick = { agent?: string | undefined; model?: string | null | undefined; machine?: string | null | undefined }

type ModelSession = Pick<AgentSession, 'agent'> & { model?: string | undefined; runs: readonly Pick<SessionRun, 'agent' | 'model' | 'startedAt'>[] }

type RunModelInput = {
  target?: Partial<Pick<ThisComputer, 'agents' | 'models'>> & { agent?: AgentId | undefined }
  agentIds?: readonly AgentId[]
  session?: ModelSession | null | undefined
  record?: Partial<Pick<AgentRun, 'requestedModel'>> | null | undefined
  issue?: Pick<Issue, 'id' | 'build'> | null | undefined
  issueSession?: ModelSession | null | undefined
  pick?: ModelPick | null | undefined
}

type RunModelChoice = { agent: AgentId; model: string | null; from: 'session' | 'issue' | 'build' | 'work' | 'computer' }

export function runModel({ target = {}, agentIds = [], session = null, record = null, issue = null, issueSession = null, pick = null }: RunModelInput): RunModelChoice {
  const listed = (id: string | undefined): id is AgentId => agentIds.some(a => a === id)
  const fallback = [target.agent].find(listed) ?? agentIds[0] ?? target.agent ?? AGENT_IDS[0]!
  const known = (agent: AgentId, value: string | null | undefined): string | null => {
    if (!value) return null
    const models = modelsOf(target, agent)
    const short = modelShortName(value)
    return (models.find(m => m.value === value) ?? models.find(m => m.short === short))?.value ?? null
  }
  const usual = (agent: AgentId): string | null => known(agent, modelOf(target, agent).value)
  if (session) {
    const run = latestRun(session)
    const agent = run?.agent ?? session.agent ?? fallback
    return { agent, model: known(agent, session.model) ?? known(agent, run?.model) ?? known(agent, record?.requestedModel) ?? usual(agent), from: 'session' }
  }
  const last = issueSession ? latestRun(issueSession) : null
  const picked = issue?.build && (!last || (issue.build.at ?? '') > (last.startedAt ?? '')) ? issue.build : null
  const used: ModelPick | null | undefined = picked ?? (last && { agent: last.agent ?? issueSession!.agent, model: issueSession!.model ?? last.model })
  const wanted = used ?? pick
  const agent = listed(wanted?.agent) ? wanted.agent : fallback
  const from = wanted?.agent !== agent ? 'computer' : picked ? 'build' : used ? 'issue' : 'work'
  return { agent, model: (wanted?.agent === agent && known(agent, wanted.model)) || usual(agent), from }
}

export const touched = ({ agent, model, from }: RunModelChoice, picked: ModelPick | null = null): Touched | null => {
  if (from !== 'build' && from !== 'work' && !picked?.machine) return null
  return { agent, model, ...(picked?.machine && { machine: picked.machine }) }
}
