import type { Computer, Hub } from '../../../../shared/index.ts'
import { useStore } from '../../lib/store.ts'

const NO_COMPUTERS: Computer[] = []
const NO_HUBS: Hub[] = []

export const useMyComputers = (): Computer[] => useStore(s => s.computers) ?? NO_COMPUTERS
export const useMyHubs = (): Hub[] => useStore(s => s.hubs) ?? NO_HUBS
