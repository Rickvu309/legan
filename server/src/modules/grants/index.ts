import type { Module, Tx } from '../../platform/index.ts'
import { identity } from '../identity/index.ts'
import { workspace } from '../workspace/index.ts'
import { clients } from './clients.ts'
import { consent } from './consent.ts'
import { discovery } from './discovery.ts'
import { pages } from './pages.ts'
import { createParts } from './parts.ts'
import type { Grant, Level } from './store.ts'
import { tokens } from './tokens.ts'

export type { Grant, Level }

const SWEEP_EVERY_MS = 60 * 60_000

export type GrantsHandle = {
  hold(tx: Tx, id: Grant['id']): Promise<Grant | null>
}

export const grants: Module<GrantsHandle> = {
  name: 'grants',
  migrations: new URL('./migrations/', import.meta.url),
  start(platform, use) {
    const parts = createParts({ platform, identity: use(identity), records: use(workspace) })
    const { store, apps } = parts
    platform.every(SWEEP_EVERY_MS, () => Promise.all([store.sweep(), apps.sweep()]))
    return {
      hold: async () => null,
      routes(app) {
        for (const lane of [consent, pages]) lane(app, parts)
      },
      direct(app) {
        for (const lane of [discovery, clients, tokens]) lane(app, parts)
      },
      erase: {
        lockFirst: ['select 1 from grants_grants where account_id = (select id from erasing) order by id for update'],
        keeps: { grants_clients: 'the apps that registered themselves, which name no account' },
      },
    }
  },
}
