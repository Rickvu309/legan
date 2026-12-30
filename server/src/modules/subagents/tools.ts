import type { AccountId, Tool } from '../../platform/index.ts'
import type { Store } from './store.ts'

const tools: readonly Tool[] = []

export const toolsOf = (store: Store, accountId: AccountId): readonly Tool[] => (store.on(accountId) ? tools : [])
