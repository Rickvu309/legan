import type { Need } from '../../../../shared/index.ts'
import type { AccountId, Module } from '../../platform/index.ts'
import { identity } from '../identity/index.ts'
import { runs } from '../runs/index.ts'
import { workspace } from '../workspace/index.ts'
import { officeNeeds } from './office.ts'

export type NeedsHandle = { list(accountId: AccountId): Promise<Need[]> }

export const needs: Module<NeedsHandle> = {
  name: 'needs',
  migrations: new URL('./migrations/', import.meta.url),
  start(platform, use) {
    const { requireAccount } = use(identity)
    const office = officeNeeds(use(workspace), use(runs), platform.clock)
    const list = async (accountId: AccountId): Promise<Need[]> =>
      (await office(accountId)).toSorted((a, b) => b.since.localeCompare(a.since) || a.id.localeCompare(b.id))
    return {
      list,
      routes(app) {
        app.get('/needs', async c => c.json({ needs: await list(await requireAccount(c)) }, 200, { 'cache-control': 'no-store' }))
      },
    }
  },
}
