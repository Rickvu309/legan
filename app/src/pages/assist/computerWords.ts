import type { AgentId, Computer, WorkKind } from '../../../../shared/index.ts'
import { AGENTS, anyAgent, can, isSharedComputer, NEEDS } from '../../lib/agent/computer.ts'

type Named = { id: string; name: string } & Partial<Pick<Computer, 'audience'>>

export const ONLY_COMPUTER = 'Your computer'
export const SHARED_RUNS_BUILDS = 'A shared computer runs builds, checks without the internet, and deliveries only. Choose your own computer for this work.'

export const computerSaid = (computer: Named, computers: readonly Named[]): string => computers.length > 1 || isSharedComputer(computer) ? computer.name : ONLY_COMPUTER

export function noAgentBody(computer: Computer | undefined, kind: WorkKind = 'chat', chosen?: AgentId): string {
  const ability = kind === 'build' ? 'builds' : NEEDS[kind] ?? 'documents'
  const names = anyAgent({ ability, computer: computer ?? {} })
  if (kind === 'build' && chosen && computer && AGENTS[chosen].on(computer).reported && can(chosen, 'documents') && !can(chosen, 'builds')) return `A build needs ${names}.`
  return `No agent on this computer can run this yet. Turn on ${names} in Router, or fix the one that has a problem.`
}
