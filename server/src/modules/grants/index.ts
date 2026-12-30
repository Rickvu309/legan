import type { Module } from '../../platform/index.ts'
import { identity } from '../identity/index.ts'
import { workspace } from '../workspace/index.ts'
import { createCheck, type Check } from './check.ts'
import { clients } from './clients.ts'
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
    const store = createStore(platform, use(identity))
    const parts: Parts = { platform, identity: use(identity), records: use(workspace), store, address: host && `https://${host}/mcp` }
    platform.every(SWEEP_EVERY_MS, store.sweep)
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
