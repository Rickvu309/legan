import { may } from '../../lib/rights/rights.ts'
import type { AppState } from '../../lib/store.ts'

export const mayConnect = (state: Pick<AppState, 'workspace'>): boolean => may('channels', 'change', state)

export const phoneIn = ({ connected, mayConnect }: { connected: boolean; mayConnect: boolean }): 'invite' | 'connected' | null =>
  !mayConnect ? null : connected ? 'connected' : 'invite'
