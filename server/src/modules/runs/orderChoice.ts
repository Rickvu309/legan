import { isDeepStrictEqual } from 'node:util'
import type { AgentId, SourcePlace } from '../../../../shared/index.ts'
import { isAgent, nameOf } from '../../platform/agents/agentList.ts'
import { parseId, type AccountId, type Queryable } from '../../platform/index.ts'
import { isHubKey } from '../machines/index.ts'
import type { Policy } from '../workspace/index.ts'
import { placesOf, unpaidIn } from './accountOrder.ts'
import { readEntry, sameEntry } from './setting.ts'

type Refuses = NonNullable<Policy['refuses']>
type Data = Readonly<Record<string, unknown>>
type Accounts = { places: readonly SourcePlace[]; named: readonly SourcePlace[] }

const MOST = 50
const RELOAD = 'This order of accounts can’t be used. Load the page again, then try again.'

const isData = (value: unknown): value is Data => typeof value === 'object' && value !== null && !Array.isArray(value)
const orderIn = (settings: unknown): unknown => (isData(settings) ? settings['order'] : undefined) ?? {}
const listIn = (order: unknown, agent: string): unknown[] => {
  const list = isData(order) ? order[agent] : undefined
  return Array.isArray(list) ? list : []
}

function wrongWith(agent: AgentId, list: readonly unknown[], had: readonly unknown[], { places, named, starter }: Accounts & { starter: string }): string | null {
  const entries = list.flatMap(value => readEntry(value) ?? [])
  if (list.length > MOST) return `An order can hold at most ${MOST} accounts.`
  if (entries.some((one, at) => entries.findIndex(other => sameEntry(other, one)) < at)) return 'An account can stand in the order only once.'
  for (const value of list) {
    if (had.some(one => isDeepStrictEqual(one, value))) continue
    const entry = readEntry(value)
    if (!entry) return RELOAD
    if (isHubKey(entry.source) && parseId('mach', entry.source.split('/')[2] ?? '') === null) return 'A hub of another person can’t stand in the order. Choose one of your own accounts.'
    const found = placesOf(entry, agent, { places, named, starter })
    const [first] = found
    if (!first) {
      const other = [...places, ...named].find(place => place.source === entry.source && place.agent !== agent)
      return other ? `${nameOf(agent)} can’t use this account. Choose an account of ${nameOf(agent)}.` : 'This account isn’t on any of your computers now. Load the page again, then choose another one.'
    }
    if (unpaidIn(entry, found)) return `“${first.label}” costs money per use. Say yes to that first, then save the order again.`
  }
  return null
}

const no = (text: string) => ({ reason: 'order_refused' as const, text })

export const orderChoice = (accountsOf: (q: Queryable, accountId: AccountId) => Promise<Accounts>, settingsOf: (data: Data) => unknown, field: string): Refuses =>
  async (tx, { workspace, person }, id, before, next, guarded) => {
    if (id !== 'computer') return null
    const [had, wants] = [orderIn(before && settingsOf(before)), orderIn(settingsOf(next))]
    if (isDeepStrictEqual(had, wants)) return null
    if (!isData(wants)) return no(RELOAD)
    const changed = Object.keys(wants).filter(agent => !isDeepStrictEqual(wants[agent], isData(had) ? had[agent] : undefined))
    if (!changed.length) return null
    if (!guarded.has(field)) return no(RELOAD)
    if (person !== workspace) return no('Only the owner of this workspace can change this order of accounts.')
    const accounts = { ...await accountsOf(tx, workspace), starter: workspace }
    for (const agent of changed) {
      if (!isAgent(agent) || !Array.isArray(wants[agent])) return no(RELOAD)
      const text = wrongWith(agent, listIn(wants, agent), listIn(had, agent), accounts)
      if (text) return no(text)
    }
    return null
  }

export const eachOf = (...checks: readonly Refuses[]): Refuses => async (...asked) => {
  for (const check of checks) {
    const refusal = await check(...asked)
    if (refusal) return refusal
  }
  return null
}
