import type { Computer, Hub, HubPlan, HubUse } from '../../../../shared/index.ts'
import { useStore, type AppState } from '../../lib/store.ts'
import { isSharedComputer, ownComputers } from '../../lib/agent/computer.ts'
import { hubsFirst } from './hubTable/phase.ts'
import { newestPlan } from './planNow.ts'

const NO_COMPUTERS: Computer[] = []
const NO_HUBS: Hub[] = []
const NO_USES: HubUse[] = []

export const useMyComputers = (): Computer[] => useStore(s => s.computers ? ownComputers(s.computers) : NO_COMPUTERS)
export const useSharedComputers = (): boolean => useStore(s => !!s.computers?.some(computer => isSharedComputer(computer) || !!computer.may?.answer))
const isJoined = ({ workspace }: AppState): boolean => (workspace?.role ?? 'Owner') !== 'Owner'

export const useIsJoined = (): boolean => useStore(isJoined)
export const useMyHubs = (): Hub[] => useStore(s => isJoined(s) ? NO_HUBS : s.hubs) ?? NO_HUBS
export const useMyHubPlan = (): HubPlan | undefined => useStore(s => isJoined(s) ? undefined : newestPlan(s.hubPlans?.[0], s.hubPlanNews))

export function useMySetup(): string | undefined {
  const [plan, hubs] = [useMyHubPlan(), useMyHubs()]
  if (plan?.from?.endedAt) return undefined
  return hubs.some(({ machine }) => machine === plan?.hub.machine) ? undefined : plan?.hub.machine
}
export function useHomeHub(): Hub | undefined {
  const [computers, hubs, plan] = [useMyComputers(), useMyHubs(), useMyHubPlan()]
  const [first] = hubsFirst(hubs, new Set(computers.flatMap(({ id, status }) => status === 'online' ? [id] : [])), plan?.from ? plan.hub.machine : undefined)
  return hubs.find(({ machine }) => machine === first)
}

export const useMyHubUses = (): HubUse[] => useStore(s => s.hubUses) ?? NO_USES
