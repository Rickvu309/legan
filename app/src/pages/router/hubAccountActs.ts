import { useSyncExternalStore } from 'react'
import type { HubHolds } from '../../../../shared/index.ts'
import { confirmDialog, toast } from '../../design-system/index.ts'
import { accountRefusal } from '../../lib/accounts/accountStates.ts'
import { AGENTS } from '../../lib/agent/computer.ts'
import { WORK_ROWS } from '../../lib/defaultAgent/workRows.ts'
import { api, type ApiError } from '../../lib/remote/index.ts'
import { useStore } from '../../lib/store.ts'
import { answersSoFar, kindsToAsk, mayAsk, onAnswer, questionOf, type SignIn } from './hubHeld.ts'
import { useMyComputers } from './mine.ts'

export const removeAccount = (hub: string, computer: string, { id, name, agent }: SignIn): void => void confirmDialog({
  title: `Remove ${name} from the hub?`, tone: 'danger', confirm: 'Remove from the hub',
  body: `Work that uses this account stops, and Legan starts nothing new with it. ${AGENTS[agent].label} stays signed in on ${computer} until you sign out there.`,
  onConfirm: async () => {
    try {
      await api().machines.disconnectAccount(hub, id)
    } catch (error) {
      if ((error as ApiError).status !== 404) throw new Error(accountRefusal.disconnect(error as ApiError), { cause: error })
    }
    toast(`${name} removed from the hub`)
  },
})

export const signInWords = ({ state, renews }: SignIn): string | null =>
  state === 'ended' || (state === 'expired' && renews === 'sign_in') ? 'Sign in again' : state === 'missing' ? 'Show how to install' : null

export const isToConnect = ({ state }: SignIn): boolean => state === 'changed' || state === 'disconnected'

export function useQuestions(hub: string, holds: HubHolds | null): (account: SignIn) => string | null {
  const computers = useMyComputers()
  const routes = useStore(s => s.computer.routes)
  const settings = useStore(s => s.settings)
  const conversation = useStore(s => s.conversation)
  useSyncExternalStore(onAnswer, answersSoFar)
  const computer = computers.find(({ id }) => id === hub)
  const rows = WORK_ROWS.filter(row => row.shown?.({ settings, conversation }) ?? true)
  return account => computer && holds && mayAsk(hub, account, routes)
    ? questionOf(account, computer.name, kindsToAsk(account, computer, { rows, routes, computers, shares: holds.shares })) : null
}
