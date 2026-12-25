import type { Need } from '../../../../shared/index.ts'
import type { AccountId, Module, Tx } from '../../platform/index.ts'
import { documents } from '../documents/index.ts'
import { factory } from '../factory/index.ts'
import { identity } from '../identity/index.ts'
import { runs } from '../runs/index.ts'
import { workspace } from '../workspace/index.ts'
import { calendarIn, knownZone } from './day.ts'
import { officeNeeds, readKnown, waitsForComputer, zoneIn } from './office.ts'

export type NeedsHandle = {
  list(accountId: AccountId, zone?: string | null): Promise<Need[]>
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
    const list = async (accountId: AccountId, zone: string | null = null): Promise<Need[]> => {
      const known = await readKnown(records, runner, accountId)
      const [built, rest] = await Promise.all([builds.needs(accountId, known), office(accountId, known, zone)])
      const runOf = new Map(known.latest.map(run => [run.id as string, run]))
      const told = new Set(built.flatMap(one => one.run ?? []))
      return [...built.map(one => ({ ...one, ...waitsForComputer(one.reason === 'working' && one.run ? runOf.get(one.run) : undefined) })), ...rest.filter(one => !one.run || !told.has(one.run))].toSorted((a, b) => b.since.localeCompare(a.since) || a.id.localeCompare(b.id))
    }
    const zone: NeedsHandle['zone'] = async (accountId, options) => knownZone(zoneIn(await records.get(accountId, 'storeValues', 'settings', options)))
    use(documents).dayFrom(async accountId => {
      const known = await zone(accountId)
      return known ? calendarIn(known, platform.clock.now()).today : ''
    })
    return {
      list,
      zone,
      routes(app) {
        app.get('/needs', async c => c.json({ needs: await list(await requireAccount(c)) }, 200, { 'cache-control': 'no-store' }))
      },
    }
  },
}
