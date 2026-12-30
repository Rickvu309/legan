import type { Module } from '../../platform/index.ts'
import { identity } from '../identity/index.ts'
import { workspace } from '../workspace/index.ts'
import { createCheck, type Check } from './check.ts'
import { createDocuments } from './cimd.ts'
import { clients, createApps } from './clients.ts'
import { consent } from './consent.ts'
import { discovery } from './discovery.ts'
import { pages } from './pages.ts'
import type { Parts } from './parts.ts'
import { createPeople, eraseConnections, type People } from './people.ts'
import { createStore, type Grant, type Level } from './store.ts'
import { tokens } from './tokens.ts'

export type { Grant, Level }

const SWEEP_EVERY_MS = 60 * 60_000

export type GrantsHandle = Check & People

export const grants: Module<GrantsHandle> = {
  name: 'grants',
  migrations: new URL('./migrations/', import.meta.url),
  start(platform, use) {
    const { host } = platform.config.mcp
    const accounts = use(identity)
    const store = createStore(platform, accounts)
    const apps = createApps(platform, createDocuments(platform, accounts.canBeSeen))
    const parts: Parts = { platform, identity: accounts, records: use(workspace), store, apps, address: host && `https://${host}/mcp` }
    platform.every(SWEEP_EVERY_MS, () => Promise.all([store.sweep(), apps.sweep()]))
    return {
      ...createCheck(parts),
      ...createPeople(platform),
      routes(app) {
        for (const lane of [consent, pages]) lane(app, parts)
      },
      direct(app) {
        for (const lane of [discovery, clients, tokens]) lane(app, parts)
      },
      erase: eraseConnections(platform),
    }
  },
}
