import { may } from '../../lib/rights/rights.ts'
import type { AppState } from '../../lib/store.ts'

const CHANNELS: ReadonlySet<string> = new Set(['connections', 'email', 'telegram'])

export const mayOpen = (id: string, state?: Pick<AppState, 'workspace'>): boolean =>
  CHANNELS.has(id) ? may('channels', 'change', state) : id === 'import' ? may('importJob', 'create', state) : id !== 'factory' || may('workspace', 'change', state)
