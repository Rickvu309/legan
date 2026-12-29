import type { AgentRun, Computer } from '../../../../shared/index.ts'

type Stoppable = Pick<AgentRun, 'state' | 'stopRequested' | 'machine'>

export const canBeStopped = ({ state, stopRequested, machine }: Stoppable, computers: readonly Pick<Computer, 'id'>[]): boolean =>
  state === 'running' || state === 'queued' || (state === 'lost' && !stopRequested && computers.some(({ id }) => id === machine))

export const stopsWhenBack = ({ state, stopRequested }: Pick<AgentRun, 'state' | 'stopRequested'>, computer: { name: string; status?: Computer['status'] } | null | undefined): string | null =>
  computer && computer.status !== 'online' && (state === 'stopping' || (state === 'lost' && stopRequested)) ? `It stops when ${computer.name} is back.` : null
