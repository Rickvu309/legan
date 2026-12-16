import type { AccountId, Module, Tx } from '../../platform/index.ts'
import { identity } from '../identity/index.ts'
import { LIMITS } from './limits.ts'
import { applyBatch, inTx } from './mutate.ts'
import { readChanges, readList, readOne, readSnapshot } from './read.ts'
import { workspaceRoutes } from './routes.ts'
import { createSubscriptions } from './subscribe.ts'

export { WorkspaceError } from './mutate.ts'
export { LIMITS as WORKSPACE_LIMITS } from './limits.ts'

export type Origin = 'browser' | `server:${string}`

export type Mutation = {
  mutationId: string
  collection: string
  id: string
  op: 'put' | 'patch' | 'delete'
  data?: Record<string, unknown>
  baseRev?: number
}

export type WorkspaceRecord = {
  collection: string
  id: string
  data: Record<string, unknown> | null
  rev: number
  deleted: boolean
}

export type RefusalReason = 'invalid_mutation' | 'invalid_collection' | 'invalid_id' | 'too_large' | 'not_found' | 'deleted' | 'server_owned'

export type Outcome =
  | { status: 'applied'; seq: number; record: WorkspaceRecord }
  | { status: 'conflict'; record: WorkspaceRecord | null }
  | { status: 'refused'; reason: RefusalReason; message: string }

export type MutationResult = { mutationId: string } & (Outcome | { status: 'duplicate'; first: Outcome })

export type Change = {
  seq: number
  collection: string
  id: string
  op: 'put' | 'patch' | 'delete'
  data: Record<string, unknown> | null
  rev: number
  deleted: boolean
  origin: Origin
  mutationId: string
}

export type Snapshot = { seq: number; records: WorkspaceRecord[] }

export type ChangesSince = { resync: false; seq: number; changes: Change[]; more: boolean } | { resync: true }

export type Policy = { serverOwned?: boolean; strictFields?: readonly string[]; serverOwnedFields?: readonly string[] }

export type WorkspaceHandle = {
  mutate(accountId: AccountId, origin: Origin, mutations: readonly Mutation[], options?: { tx?: Tx }): Promise<MutationResult[]>
  snapshot(accountId: AccountId): Promise<Snapshot>
  get(accountId: AccountId, collection: string, id: string): Promise<WorkspaceRecord | null>
  list(accountId: AccountId, collection: string): Promise<WorkspaceRecord[]>
  changesSince(accountId: AccountId, after: number, options?: { limit?: number }): Promise<ChangesSince>
  subscribe(accountId: AccountId, onChange: () => void): Promise<() => void>
  policy(collection: string, rules: Policy): void
  listenerCount(): number
}

export const workspace: Module<WorkspaceHandle> = {
  name: 'workspace',
  migrations: new URL('./migrations/', import.meta.url),
  start(platform, use) {
    const { requireAccount } = use(identity)
    const rules = new Map<string, Policy>()
    const subscriptions = createSubscriptions(platform.db, platform.log)
    const handle: WorkspaceHandle = {
      mutate: (accountId, origin, mutations, options = {}) =>
        inTx(platform.db, options.tx, tx => applyBatch(tx, platform.clock, rules, accountId, origin, mutations)),
      snapshot: accountId => readSnapshot(platform.db, accountId),
      get: (accountId, collection, id) => readOne(platform.db, accountId, collection, id),
      list: (accountId, collection) => readList(platform.db, accountId, collection),
      changesSince: (accountId, after, options = {}) => readChanges(platform.db, accountId, after, Math.min(options.limit ?? LIMITS.changesPerRead, LIMITS.changesPerRead)),
      subscribe: subscriptions.subscribe,
      listenerCount: subscriptions.count,
      policy(collection, policy) {
        if (rules.has(collection)) throw new Error(`The workspace collection ${collection} already has a policy.`)
        rules.set(collection, { serverOwned: policy.serverOwned === true, strictFields: [...(policy.strictFields ?? [])], serverOwnedFields: [...(policy.serverOwnedFields ?? [])] })
      },
    }
    return { ...handle, routes: app => workspaceRoutes(app, handle, platform, requireAccount) }
  },
}
