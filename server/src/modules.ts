import type { Module } from './platform/index.ts'
import { bot } from './modules/bot/index.ts'
import { channels } from './modules/channels/index.ts'
import { decks } from './modules/decks/index.ts'
import { documents } from './modules/documents/index.ts'
import { factory } from './modules/factory/index.ts'
import { files } from './modules/files/index.ts'
import { identity } from './modules/identity/index.ts'
import { machines } from './modules/machines/index.ts'
import { needs } from './modules/needs/index.ts'
import { runs } from './modules/runs/index.ts'
import { workspace } from './modules/workspace/index.ts'

export const modules: readonly Module[] = [identity, workspace, files, machines, runs, decks, documents, factory, needs, bot, channels]
