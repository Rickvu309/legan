import type { Computer, Hub, HubUse } from '../../../../shared/index.ts'
import { useStore, type AppState } from '../../lib/store.ts'

const NO_COMPUTERS: Computer[] = []
const NO_HUBS: Hub[] = []
const NO_USES: HubUse[] = []

export const useMyComputers = (): Computer[] => useStore(s => s.computers) ?? NO_COMPUTERS
const isJoined = ({ workspace }: AppState): boolean => (workspace?.role ?? 'Owner') !== 'Owner'

export const useIsJoined = (): boolean => useStore(isJoined)
export const useMyHubs = (): Hub[] => useStore(s => isJoined(s) ? NO_HUBS : s.hubs) ?? NO_HUBS
export const useMyHubUses = (): HubUse[] => useStore(s => s.hubUses) ?? NO_USES
