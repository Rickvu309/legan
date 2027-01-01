import type { SourcePlace } from '../../../../shared/index.ts'
import type { Computer, MachinesHandle } from '../machines/index.ts'

type SignIns = Awaited<ReturnType<MachinesHandle['signIns']>>

export function ownOnly(starter: string, computers: readonly Computer[], places: readonly SourcePlace[], signIns: SignIns): { places: SourcePlace[]; signIns: SignIns } {
  const own = new Set<string>(computers.map(({ id }) => id))
  return { places: places.filter(({ machine, guest, owner }) => owner === starter && own.has(machine) && !guest), signIns: signIns.filter(({ machine }) => own.has(machine)) }
}

export const standIns = (places: readonly SourcePlace[], signIns: SignIns, named: string | null): SourcePlace[] =>
  places.filter(place => place.hub !== undefined && !signIns.some(s => (named === null || s.machine === place.machine) && s.agent === place.agent && s.refusal !== 'account_disconnected'))

export function asSignedIn(computers: readonly Computer[], signIns: SignIns, through: readonly SourcePlace[], joined: boolean): { computers: Computer[]; signIns: SignIns } {
  const at = (machine: string, agent: string) => through.some(place => place.machine === machine && place.agent === agent)
  const lapsed = (machine: string, agent: string) => joined && signIns.some(s => s.machine === machine && s.agent === agent && s.refusal === 'account_signed_out')
  return {
    computers: computers.map(computer => ({ ...computer, agents: computer.agents.map(({ problem, ...agent }) => ({ ...agent, ...(problem && !(problem === 'signed_out' && (at(computer.id, agent.id) || lapsed(computer.id, agent.id))) && { problem }) })) })),
    signIns: signIns.filter(s => !at(s.machine, s.agent)),
  }
}
