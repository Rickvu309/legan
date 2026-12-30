import type { AgentRun } from '../../../../shared/index.ts'
import { namesApart } from '../../lib/accounts/accounts.ts'
import { isWindows } from '../../lib/agent/computer.ts'
import type { AppState } from '../../lib/store.ts'

type Waits = Pick<AgentRun, 'state' | 'requestedMachine' | 'work'>

export function otherComputers(run: Waits | undefined, source: string | null | undefined, { computers = [], agentAccounts = [], answered }: Pick<AppState, 'computers' | 'agentAccounts'> & { answered: string | null }): { id: string; name: string }[] {
  if (run?.state !== 'queued' || run.work || !source) return []
  const waitsFor = run.requestedMachine ?? answered
  if (!waitsFor) return []
  const names = namesApart(computers)
  return computers.flatMap(one => {
    const takes = one.id !== waitsFor && one.status === 'online' && !one.pausedAt && !isWindows(one)
    const held = agentAccounts.some(({ machine, agent, source: has, state }) => machine === one.id && has === source && state === 'ready' && one.agents.some(({ id, problem }) => id === agent && !problem))
    return takes && held ? [{ id: one.id, name: names.get(one.id) ?? one.name }] : []
  })
}
