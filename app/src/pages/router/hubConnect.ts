import { toast } from '../../design-system/index.ts'
import { accountRefusal } from '../../lib/accounts/accountStates.ts'
import { AGENTS } from '../../lib/agent/computer.ts'
import { api, type ApiError } from '../../lib/remote/index.ts'
import { getState } from '../../lib/store.ts'
import type { SignIn } from './hubHeld.ts'

export async function connect(hub: string, name: string, { id, agent }: SignIn): Promise<void> {
  const stored = getState().agentAccounts?.find(account => account.id === id)
  if (!stored) return void toast(accountRefusal.connect(null, name), { tone: 'error' })
  const { method, label, person = null } = stored
  try {
    await api().machines.connectAccount(hub, { agent, method, label, person })
    toast(`${AGENTS[agent].label} account connected`)
  } catch (error) {
    toast(accountRefusal.connect(error as ApiError, name), { tone: 'error' })
  }
}
