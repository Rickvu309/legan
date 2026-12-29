import { anyAgent } from '../../lib/agent/computer.ts'

type Named = { id: string; name: string }

export const ONLY_COMPUTER = 'Your computer'

export const computerSaid = (computer: Named, computers: readonly Named[]): string => computers.length > 1 ? computer.name : ONLY_COMPUTER

export function noAgentBody(): string {
  return `No agent on this computer can run this yet. Turn on ${anyAgent('builds')} in Router, or fix the one that has a problem.`
}
