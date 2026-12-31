import type { Context, Hono } from 'hono'
import type { AccountId, Env, Platform } from '../../platform/index.ts'
import type { FactoryHandle } from './actions/index.ts'
import type { Attempts, Starts } from './attempts.ts'
import type { DocumentsHandle } from '../documents/index.ts'
import type { FilesHandle } from '../files/index.ts'
import type { Holds } from './holds.ts'
import type { MachinesHandle } from '../machines/index.ts'
import type { RunsHandle, RunView } from '../runs/index.ts'
import type { Reader, WorkspaceHandle } from '../workspace/index.ts'
import type { Revisions } from './revisions.ts'
import type { Results } from './results.ts'
import type { FactoryStore } from './store.ts'
import type { SwitchReader } from './switch.ts'
import type { Orders } from './workOrders.ts'

export type Factory = {
  platform: Platform
  requireAccount(c: Context<Env>): Promise<AccountId>
  requireReader(c: Context<Env>): Promise<Reader>
  records: WorkspaceHandle
  files: FilesHandle
  documents: DocumentsHandle
  machines: MachinesHandle
  runs: RunsHandle
  store: FactoryStore
  revisions: Revisions
  results: Results
  orders: Orders
  attempts: Attempts
  buildGate: SwitchReader
  starts: Starts
  holds: Holds
}

export type WithActions = Factory & { actions: FactoryHandle }

export type Lane = { routes?(app: Hono<Env>): void; changed?(accountId: AccountId, run: RunView): Promise<void> }
