import { AGENT_NAME } from '../../lib/agent/agentSession.js'

const LABEL = {
  no_computer: () => 'Waiting for a computer',
  all_offline: () => 'Waiting for a computer to come online',
  agent_not_ready: name => `Waiting for ${name} to be ready`,
  chosen_removed: () => 'Waiting for another computer',
  chosen_offline: () => 'Waiting for its computer to come online',
  chosen_not_ready: name => `Waiting for ${name} on its computer`,
}

export function waitingOf(run, agentRuns) {
  if (run?.state !== 'queued') return null
  const record = agentRuns?.find(r => r.id === run.id)
  if (!record || (!record.queuedCause && !record.queuedReason)) return null
  const label = LABEL[record.queuedCause]?.(AGENT_NAME[run.agent] ?? 'the agent') ?? 'Waiting to start'
  return { cause: record.queuedCause ?? null, label, reason: record.queuedReason ?? null }
}
