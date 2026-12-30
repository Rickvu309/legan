import type { AccountId, Platform } from '../../platform/index.ts'

export type Store = { on(accountId: AccountId): boolean }

export const createStore = ({ config }: Pick<Platform, 'config'>): Store => ({ on: accountId => config.subagents.on(accountId) })
