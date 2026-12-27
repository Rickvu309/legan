import { useStore } from '../../../lib/store.ts'

const ARRIVING = new Set(['starting', 'connecting'])

export const useArriving = (): boolean => useStore(s => ARRIVING.has(s.remote?.status ?? 'live'))
