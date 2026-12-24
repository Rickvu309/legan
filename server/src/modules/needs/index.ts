import type { Need } from '../../../../shared/index.ts'
import type { AccountId, Module, Tx } from '../../platform/index.ts'
import { factory } from '../factory/index.ts'
import { identity } from '../identity/index.ts'
import { runs } from '../runs/index.ts'
import { workspace } from '../workspace/index.ts'
import { knownZone } from './day.ts'
import { officeNeeds, readKnown, zoneIn } from './office.ts'

export type NeedsHandle = {
  list(accountId: AccountId): Promise<Need[]>
  zone(accountId: AccountId, options?: { tx?: Tx }): Promise<string | null>
}

export const needs: Module<NeedsHandle> = {
  name: 'needs',
  migrations: new URL('./migrations/', import.meta.url),
  start(platform, use) {
    const { requireAccount } = use(identity)
    const records = use(workspace)
    const office = officeNeeds(records, platform.clock)
    const builds = use(factory)
    const runner = use(runs)
    const list = async (accountId: AccountId): Promise<Need[]> => {
      const known = await readKnown(records, runner, accountId)
      const [built, rest] = await Promise.all([builds.needs(accountId, known), office(accountId, known)])
      const told = new Set(built.flatMap(one => one.run ?? []))
      return [...built, ...rest.filter(one => !one.run || !told.has(one.run))].toSorted((a, b) => b.since.localeCompare(a.since) || a.id.localeCompare(b.id))
    }
    return {
      list,
      zone: async (accountId, options) => knownZone(zoneIn(await records.get(accountId, 'storeValues', 'settings', options))),
      routes(app) {
        app.get('/needs', async c => c.json({ needs: await list(await requireAccount(c)) }, 200, { 'cache-control': 'no-store' }))
      },
    }
  },
}
