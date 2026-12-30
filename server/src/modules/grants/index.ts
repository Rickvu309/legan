import type { Module, Tx } from '../../platform/index.ts'
import { identity } from '../identity/index.ts'
import { workspace } from '../workspace/index.ts'
import { clients } from './clients.ts'
import { consent } from './consent.ts'
import { discovery } from './discovery.ts'
import { pages } from './pages.ts'
import type { Parts } from './parts.ts'
import type { Grant, Level } from './store.ts'

export type { Grant, Level }

export type GrantsHandle = {
  hold(tx: Tx, id: Grant['id']): Promise<Grant | null>
}

export const grants: Module<GrantsHandle> = {
  name: 'grants',
  migrations: new URL('./migrations/', import.meta.url),
  start(platform, use) {
    const parts: Parts = { platform, identity: use(identity), records: use(workspace) }
    return {
      hold: async () => null,
      routes(app) {
        for (const lane of [consent, pages]) lane(app, parts)
      },
      direct(app) {
        for (const lane of [discovery, clients]) lane(app, parts)
      },
    }
  },
}
