import type { AgentRun, AiSource, Computer, MoveSuggestion, RunMove, SessionActivity, SessionRun } from '../../../../shared/index.ts'
import { choicesFor, namesApart, type Account } from '../../lib/accounts/accounts.ts'
import { isWindows } from '../../lib/agent/computer.ts'
import type { AppState } from '../../lib/store.ts'

type Moves = Pick<AgentRun, 'state' | 'machine' | 'work' | 'choice'>
type Known = { computers?: readonly Computer[] | undefined; agentAccounts?: AppState['agentAccounts']; aiSources?: readonly AiSource[] | undefined }
export type MovePlace = { id: string; name: string; accounts: { value: string; label: string; agent: Account['agent'] }[] }

export const suggestedName = (offer: MoveSuggestion, computers: readonly Computer[] = []): string => namesApart(computers).get(offer.machine) ?? offer.computer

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

export function whyNoPlace(run: Pick<AgentRun, 'state' | 'moving'> | undefined): string {
  const { state, moving } = run ?? {}
  if (moving && isMoveOn(moving)) return `This already moves to ${moving.computer}.`
  if (moving?.state === 'moved') return `This already moved to ${moving.computer}.`
  if (state === 'done') return 'This is done, so there is nothing to move.'
  if (state === 'stopping') return 'This is being stopped, so there is nothing to move.'
  if (state === 'stopped') return 'This was stopped, so there is nothing to move.'
  if (state === 'failed') return 'This has ended, so there is nothing to move.'
  if (state === 'waiting_input') return 'Legan asks you something. Answer it first.'
  return 'No other computer can take this now.'
}

export const subagentsLine = (working: number, to: string): string => working === 1
  ? `1 sub-agent of this chat still works. It goes on where it is, and this chat gets its answer at ${to}.`
  : `${working} sub-agents of this chat still work. They go on where they are, and this chat gets their answers at ${to}.`

const STAYS_INSIDE = /^(mcp__legan__.+|Read|Edit|MultiEdit|NotebookEdit|Write|Grep|Glob|LS|WebFetch|WebSearch|web_search|file_change|TodoWrite)$/

export const mayHaveActed = (activities: readonly Pick<SessionActivity, 'runId' | 'action'>[], run: string): boolean => activities.some(({ runId, action }) =>
  runId === run && !!action && !(action.tool === 'mcp_tool_call' && action.detail === 'legan') && !STAYS_INSIDE.test(action.tool))

const isMoveOn = ({ state }: RunMove): boolean => state === 'stopping' || state === 'starting'

export const isAway = (run: Pick<SessionRun, 'moving'> | null | undefined): boolean => run?.moving?.state === 'starting' || run?.moving?.state === 'moved'
