import type { Hono } from 'hono'
import type { Clock } from './clock.ts'
import type { Config } from './config.ts'
import type { Db, Tx } from './db.ts'
import type { Every } from './every.ts'
import type { FileStore } from './files.ts'
import type { AccountId, RequestId } from './ids.ts'
import type { Log } from './log.ts'
import type { Mail } from './mail.ts'
import type { Outbox } from './outbox.ts'

export type Platform = {
  config: Config
  db: Db
  log: Log
  clock: Clock
  outbox: Outbox
  files: FileStore
  mail: Mail
  shutdown: AbortSignal
  every: Every
}

export type Env = { Variables: { requestId: RequestId; log: Log; pageOrigin: string; caller: string | null; within(request: Request): Promise<Response>; atRunnerHost?: 'open' | 'refused'; atMcpHost?: 'refused'; token: string | null; found<T extends { id: string; person: AccountId }>(look: () => Promise<T | null>): Promise<T | null> } }

export type Closing = { again: boolean; leftMs: number; untold: Set<string> }

export type ModuleHandle = {
  routes?(app: Hono<Env>): void
  direct?(app: Hono<Env>): void
  deviceKnown?(token: string): Promise<boolean>
  erase?: {
    release?(accountId: AccountId, asOf: Date, rehearse: boolean): Promise<Record<string, number>>
    ready?(tx: Tx, accountId: AccountId): Promise<boolean>
    close?(accountId: AccountId, tell: (note: string) => void, closing?: Closing): Promise<void>
    stop?(accountId: AccountId, waitMs: number): Promise<void>
    signIn?: string
    addresses?: string
    lockFirst?: readonly string[]
    lock?: string
    files?: {
      table: string
      column: string
      remember(tx: Tx, rows: readonly { id: string; key: string | null }[]): Promise<{ topic: string; messageKey: string; key: string }[]>
      remove(key: string): Promise<boolean>
    }
    rows?: Readonly<Record<string, string>>
    personal?: Readonly<Record<string, { person: string; when?: string; recipient?: string }>>
    empties?: readonly { table: string; where: string; set: Readonly<Record<string, string | null | { from: string }>> }[]
    keeps?: Readonly<Record<string, string>>
  }
}

export type Use = <H extends object>(module: Module<H>) => H

export type Module<H extends object = object> = {
  name: string
  migrations: URL
  start(platform: Platform, use: Use): H & ModuleHandle
}

const names = new WeakMap<ModuleHandle, string>()

export const moduleName = (handle: ModuleHandle): string => names.get(handle) ?? 'unknown'

export function startModules(modules: readonly Module[], platform: Platform): ModuleHandle[] {
  const started = new Map<Module, ModuleHandle>()
  return modules.map(module => {
    const use: Use = <H extends object>(other: Module<H>): H => {
      const handle = started.get(other as Module)
      if (!handle) throw new Error(`Module ${module.name} uses ${other.name}, which is not started before it. List ${other.name} earlier.`)
      return handle as H
    }
    const handle = module.start(platform, use)
    started.set(module, handle)
    names.set(handle, module.name)
    return handle
  })
}
