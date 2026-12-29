import type { AgentRun, Computer } from '../../../../shared/index.ts'

export const stopsWhenBack = ({ state, stopRequested }: Pick<AgentRun, 'state' | 'stopRequested'>, computer: { name: string; status?: Computer['status'] } | null | undefined): string | null =>
  computer && computer.status !== 'online' && (state === 'stopping' || (state === 'lost' && stopRequested)) ? `It stops when ${computer.name} is back.` : null
