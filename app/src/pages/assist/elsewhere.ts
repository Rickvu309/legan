import type { AgentRun } from '../../../../shared/index.ts'
import { namesApart } from '../../lib/accounts/accounts.ts'
import { isWindows } from '../../lib/agent/computer.ts'
import type { AppState } from '../../lib/store.ts'

type Waits = Pick<AgentRun, 'state' | 'requestedMachine' | 'work'>

export function otherComputers(run: Waits | undefined, source: string | null | undefined, { computers = [], agentAccounts = [] }: Pick<AppState, 'computers' | 'agentAccounts'>): { id: string; name: string }[] {
  if (run?.state !== 'queued' || run.work || !source) return []
  const names = namesApart(computers)
  return computers.flatMap(one => {
    const takes = one.id !== run.requestedMachine && one.status === 'online' && !one.pausedAt && !isWindows(one)
    const held = agentAccounts.some(({ machine, agent, source: has, state }) => machine === one.id && has === source && state === 'ready' && one.agents.some(({ id, problem }) => id === agent && !problem))
    return takes && held ? [{ id: one.id, name: names.get(one.id) ?? one.name }] : []
  })
}
