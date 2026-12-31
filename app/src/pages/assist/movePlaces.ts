import type { AgentRun, AiSource, Computer, SessionActivity, SessionRun } from '../../../../shared/index.ts'
import { choicesFor, namesApart, type Account } from '../../lib/accounts/accounts.ts'
import { isWindows } from '../../lib/agent/computer.ts'
import type { AppState } from '../../lib/store.ts'

type Moves = Pick<AgentRun, 'state' | 'machine' | 'work' | 'choice'>
type Known = { computers?: readonly Computer[] | undefined; agentAccounts?: AppState['agentAccounts']; aiSources?: readonly AiSource[] | undefined }
export type MovePlace = { id: string; name: string; accounts: { value: string; label: string; agent: Account['agent'] }[] }

export function movePlaces(run: Moves | undefined, accounts: readonly Account[], { computers = [], agentAccounts = [], aiSources = [] }: Known): MovePlace[] {
  if (!run || run.work || !run.machine || (run.state !== 'running' && run.state !== 'lost')) return []
  const names = namesApart(computers)
  const choices = choicesFor(run.choice?.kind ?? 'chat', accounts).filter(({ disabled }) => !disabled)
  return computers.flatMap(one => {
    if (one.id === run.machine || one.status !== 'online' || one.pausedAt || isWindows(one)) return []
    const works = (agent: string) => one.agents.some(({ id, problem }) => id === agent && !problem)
    const held = new Set([...agentAccounts, ...aiSources].flatMap(({ machine, agent, source, state }) => (machine === one.id && source && state === 'ready' && works(agent) ? [source] : [])))
    const there = choices.flatMap(({ value, label }) => {
      const agent = held.has(value) && accounts.find(({ source }) => source === value)?.agent
      return agent ? [{ value, label, agent }] : []
    })
    return there.length ? [{ id: one.id, name: names.get(one.id) ?? one.name, accounts: there }] : []
  })
}

const STAYS_INSIDE = /^(mcp__legan__.+|Read|Edit|MultiEdit|NotebookEdit|Write|Grep|Glob|LS|WebFetch|WebSearch|web_search|file_change|TodoWrite)$/

export const mayHaveActed = (activities: readonly Pick<SessionActivity, 'runId' | 'action'>[], run: string): boolean => activities.some(({ runId, action }) =>
  runId === run && !!action && !(action.tool === 'mcp_tool_call' && action.detail === 'legan') && !STAYS_INSIDE.test(action.tool))

export const isAway = (run: Pick<SessionRun, 'moving'> | null | undefined): boolean => run?.moving?.state === 'starting' || run?.moving?.state === 'moved'
