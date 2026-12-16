import type { Hono } from 'hono'
import type { Clock } from './clock.ts'
import type { Config } from './config.ts'
import type { Db } from './db.ts'
import type { FileStore } from './files.ts'
import type { RequestId } from './ids.ts'
import type { Log } from './log.ts'
import type { Mail } from './mail.ts'
import type { Outbox } from './outbox.ts'

// What every module gets at start.
export type Platform = {
  config: Config
  db: Db
  log: Log
  clock: Clock
  outbox: Outbox
  files: FileStore
  mail: Mail
  // Aborts when the process starts to stop. A long-lived response, such as a server-sent event stream, ends on it.
  shutdown: AbortSignal
}

// The Hono environment of every route: c.get('requestId') and c.get('log'), a log that carries the request id.
export type Env = { Variables: { requestId: RequestId; log: Log } }

export type ModuleHandle = {
  // Mounts the module's routes. The app passed in is already under /api, so app.get('/auth/session') serves /api/auth/session.
  routes?(app: Hono<Env>): void
}

// Hands a module the handle of a module listed before it, typed by that module's export.
export type Use = <H extends object>(module: Module<H>) => H

// H is what the module offers modules after it, such as { requireAccount(c): AccountId }.
export type Module<H extends object = object> = {
  name: string
  // A folder of NNN_name.sql files, applied once each in name order: new URL('./migrations/', import.meta.url).
  migrations: URL
  // Builds the module once per process. Register outbox handlers here; do no I/O.
  start(platform: Platform, use: Use): H & ModuleHandle
}

// Starts the modules in list order. use(m) fails when m is not started yet, which keeps dependencies pointing backwards.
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
    return handle
  })
}
