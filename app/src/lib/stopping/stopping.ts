import type { AgentRun, Computer } from '../../../../shared/index.ts'

type Stoppable = Pick<AgentRun, 'state' | 'stopRequested' | 'machine'>

type Records = {
  agentRuns?: readonly (Pick<AgentRun, 'id'> & Partial<Pick<AgentRun, 'machine' | 'stopRequested'>>)[] | null | undefined
  computers?: readonly Pick<Computer, 'id'>[] | null | undefined
}

export const canBeStopped = ({ state, stopRequested, machine }: Stoppable, computers: readonly Pick<Computer, 'id'>[]): boolean =>
  state === 'running' || state === 'queued' || (state === 'lost' && !stopRequested && computers.some(({ id }) => id === machine))

export const isStoppable = ({ id, state }: Pick<AgentRun, 'id' | 'state'>, { agentRuns, computers }: Records): boolean => {
  const { machine = null, stopRequested = false } = agentRuns?.find(record => record.id === id) ?? {}
  return canBeStopped({ state, machine, stopRequested }, computers ?? [])
}

export const stopsWhenBack = ({ state, stopRequested }: Pick<AgentRun, 'state' | 'stopRequested'>, computer: { name: string; status?: Computer['status'] } | null | undefined): string | null =>
  computer && computer.status !== 'online' && (state === 'stopping' || (state === 'lost' && stopRequested)) ? `It stops when ${computer.name} is back.` : null
