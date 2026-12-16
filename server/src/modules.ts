import type { Module } from './platform/index.ts'
import { channels } from './modules/channels/index.ts'
import { documents } from './modules/documents/index.ts'
import { files } from './modules/files/index.ts'
import { identity } from './modules/identity/index.ts'
import { machines } from './modules/machines/index.ts'
import { runs } from './modules/runs/index.ts'
import { workspace } from './modules/workspace/index.ts'

// Every module, in dependency order. Migrations apply and modules start in this order, and a module may only use
// one listed before it. A module adds routes and migrations inside its own folder, never here.
export const modules: readonly Module[] = [identity, workspace, files, machines, runs, documents, channels]
