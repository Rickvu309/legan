import type { Module } from '../../platform/index.ts'
import { identity } from '../identity/index.ts'
import { workspace } from '../workspace/index.ts'
import { createCheck, type Check } from './check.ts'
import { clients } from './clients.ts'
import { consent } from './consent.ts'
import { discovery } from './discovery.ts'
import { pages } from './pages.ts'
import { createParts } from './parts.ts'
import { createPeople, endAtDeparture, eraseConnections, type People } from './people.ts'
import type { Grant, Level } from './store.ts'
import { tokens } from './tokens.ts'

export type { Grant, Level }

const SWEEP_EVERY_MS = 60 * 60_000

export type GrantsHandle = Check & People

export const grants: Module<GrantsHandle> = {
  name: 'grants',
  migrations: new URL('./migrations/', import.meta.url),
  start(platform, use) {
    const accounts = use(identity)
    const parts = createParts({ platform, identity: accounts, records: use(workspace) })
    accounts.departures(endAtDeparture(platform))
    const { store, apps, tries } = parts
    platform.every(SWEEP_EVERY_MS, async () => {
      await store.sweep()
      await apps.sweep()
      await tries.sweep()
    })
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
