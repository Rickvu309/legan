import type { AgentAccount, Computer, WorkAvailability, WorkBlock, WorkTargets } from '../../../../../shared/index.ts'
import { getState } from '../../../lib/store.ts'

const FINE: WorkAvailability = { block: null, warning: null }
const no = (reason: WorkBlock['reason'], about: WorkBlock['about']): WorkAvailability => ({ block: { reason, about, text: 'This can’t be used yet.' }, warning: null })

function computerIs(computer: Computer, about: WorkBlock['about']): WorkAvailability {
  if (/^windows/i.test(computer.os)) return no('machine_unsupported', about)
  if (computer.pausedAt) return no('machine_paused', about)
  return computer.status === 'online' ? FINE : no('machine_offline', about)
}

const ACCOUNT: Partial<Record<AgentAccount['state'], WorkBlock['reason']>> = {
  expired: 'account_expired', signed_out: 'account_signed_out', changed: 'account_changed', disconnected: 'account_disconnected', unknown: 'machine_offline',
}

function accountIs(account: AgentAccount, home: Computer): WorkAvailability {
  const there = computerIs(home, 'account')
  const reason = ACCOUNT[account.state]
  return there.block || !reason ? there : no(reason, 'account')
}

async function answer(repository: string | null): Promise<WorkTargets> {
  const { computers = [], agentAccounts = [] } = getState()
  const homes = agentAccounts.flatMap(account => {
    const home = computers.find(c => c.id === account.machine)
    return home ? [{ account, home }] : []
  })
  return {
    repository,
    computers: computers.map(computer => {
      const here = computerIs(computer, 'computer')
      const missing = !here.block && !!repository && !computer.repos?.some(r => r.key === repository)
      return {
        id: computer.id,
        ...(missing ? no('repo_missing', 'computer') : here),
        accounts: Object.fromEntries(homes.map(({ account, home }) => {
          const alone = accountIs(account, home)
          return [account.id, !alone.block && home.id !== computer.id && !home.proxy ? no('proxy_off', 'account') : alone]
        })),
      }
    }),
    accounts: Object.fromEntries(homes.map(({ account, home }) => [account.id, accountIs(account, home)])),
  }
}

export const standIn = { answer }
