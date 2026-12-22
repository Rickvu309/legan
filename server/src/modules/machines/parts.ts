import type { Context, Hono } from 'hono'
import type { AccountId, Env, MachineId, Platform, Tx } from '../../platform/index.ts'
import type { WorkspaceHandle } from '../workspace/index.ts'
import type { Report } from './poll.ts'
import type { Computer } from './store.ts'

export type MachineRef = { accountId: AccountId; machineId: MachineId; name: string }
export type MachineChange = 'revoked' | 'paused' | 'resumed'
export type ChangeHandler = (tx: Tx, machine: MachineRef, change: MachineChange) => Promise<void>

export type Part = {
  reported?(tx: Tx, machine: MachineRef, report: Report): Promise<void>
  changed?: ChangeHandler
  routes?(app: Hono<Env>): void
}

export type PartContext = {
  platform: Platform
  records: WorkspaceHandle
  requireAccount(c: Context<Env>): Promise<AccountId>
  requireMachine(c: Context<Env>): Promise<{ machineId: MachineId; accountId: AccountId }>
  computer(accountId: AccountId, machineId: MachineId): Promise<Computer | null>
}
