import type { AgentAccount, AgentId, Computer } from '../../../../shared/index.ts'
import { accountView } from '../accounts/accountStates.ts'
import { isWindows } from '../agent/computer.ts'

const takesWork = (computer: Computer): boolean => computer.status === 'online' && !computer.pausedAt && !isWindows(computer)

export const readyOn = (computers: readonly Computer[], signIns: readonly AgentAccount[], id: AgentId): Computer[] => computers.filter(computer => takesWork(computer)
  && !computer.agents?.find(agent => agent.id === id)?.problem
  && signIns.some(account => account.machine === computer.id && account.agent === id && account.state === 'ready' && accountView(computer, id, account).situation !== 'unnamed'))
