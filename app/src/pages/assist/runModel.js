import { AGENTS, AGENT_IDS, modelOf, modelShortName } from '../../lib/agent/computer.ts'
import { latestRun } from '../../lib/agent/agentSession.ts'

const known = (agent, value) => {
  if (!value) return null
  const short = modelShortName(value)
  return AGENTS[agent].models.find(m => m.value === value || m.short === short)?.value ?? null
}

export function runModel({ target = {}, agentIds = [], session = null, record = null, issue = null, issueSession = null, pick = null }) {
  const fallback = [target.agent].find(id => agentIds.includes(id)) ?? agentIds[0] ?? target.agent ?? AGENT_IDS[0]
  const usual = agent => known(agent, modelOf(target, agent).value)
  if (session) {
    const run = latestRun(session)
    const agent = run?.agent ?? session.agent ?? fallback
    return { agent, model: known(agent, session.model) ?? known(agent, run?.model) ?? known(agent, record?.requestedModel) ?? usual(agent), from: 'session' }
  }
  const last = issueSession ? latestRun(issueSession) : null
  const picked = issue?.build && (!last || (issue.build.at ?? '') > (last.startedAt ?? '')) ? issue.build : null
  const used = picked ?? (last && { agent: last.agent ?? issueSession.agent, model: issueSession.model ?? last.model })
  const from = used ? 'issue' : pick ? 'work' : 'computer'
  const wanted = used ?? pick
  const agent = agentIds.includes(wanted?.agent) ? wanted.agent : fallback
  return { agent, model: (wanted?.agent === agent && known(agent, wanted.model)) || usual(agent), from }
}
