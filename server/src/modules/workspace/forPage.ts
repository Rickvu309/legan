import { isDeepStrictEqual } from 'node:util'
import { withKnownAgents, type PageAgents } from '../../platform/pageAgents/pageAgents.ts'
import type { Change, Mutation, MutationResult, Outcome, WorkspaceRecord } from './index.ts'
import { plainId } from './own.ts'

type Data = Record<string, unknown>

const isData = (value: unknown): value is Data => typeof value === 'object' && value !== null && !Array.isArray(value)
const agentOf = (value: unknown): unknown => (isData(value) ? value['agent'] : undefined)
const kept = (data: Data, keeps: (value: unknown, key: string) => boolean): Data => Object.fromEntries(Object.entries(data).filter(([key, value]) => keeps(value, key)))
const inside = (data: Data, field: string, change: (value: Data) => Data): Data => (isData(data[field]) ? { ...data, [field]: change(data[field]) } : data)

const withoutPick = (data: Data, field: string, page: PageAgents): Data => kept(data, (value, key) => key !== field || page.knows(agentOf(value)))
const ofOneAgent = (data: Data, page: PageAgents): Data | null => (page.knows(data['agent']) ? data : null)

const knownKeys = (data: Data, field: string, page: PageAgents): Data => inside(data, field, all => kept(all, (_, agent) => page.knows(agent)))

function settingsFor(data: Data, page: PageAgents): Data {
  const known = kept(data, (value, field) => field !== 'agent' || page.knows(value))
  return inside(knownKeys(knownKeys(known, 'models', page), 'order', page), 'routes', all => kept(all, route => page.knows(agentOf(route))))
}

const DRAWN = 'claude'
const withDefault = (shown: Data, stored: Data, page: PageAgents): Data => ('agent' in stored && !('agent' in shown) && page.knows(DRAWN) ? { ...shown, agent: DRAWN } : shown)
const drawnFor = (data: Data, page: PageAgents): Data => withDefault(knownKeys(knownKeys(settingsFor(data, page), 'enabled', page), 'agents', page), data, page)

function valueFor(value: Data, page: PageAgents, id: string): Data {
  if (id === 'workView') return withoutPick(value, 'runWith', page)
  return id === 'computer' ? drawnFor(value, page) : value
}

const SHOWN: Record<string, (data: Data, page: PageAgents, id: string) => Data | null> = {
  computers: withKnownAgents,
  agentAccounts: ofOneAgent,
  aiSources: ofOneAgent,
  agentRuns: (data, page) => page.run(data),
  agentSessions: (data, page) => page.work(Array.isArray(data['runs']) ? { ...data, runs: data['runs'].map(run => (isData(run) ? page.work(run) : run)) } : data),
  workAttempts: (data, page) => inside(data, 'target', page.work),
  issues: (data, page) => withoutPick(data, 'build', page),
  storeValues: (data, page, id) => inside(data, 'value', value => valueFor(value, page, id)),
  settings: settingsFor,
}

const ON_A_COMPUTER = new Set(['computers', 'agentAccounts', 'aiSources'])

export function recordFor<R extends Pick<WorkspaceRecord, 'collection' | 'id' | 'data'>>(record: R, page: PageAgents, open = page): R | null {
  const shown = record.data && Object.hasOwn(SHOWN, record.collection) && SHOWN[record.collection]?.(record.data, ON_A_COMPUTER.has(record.collection) ? open : page, plainId(record).id)
  return shown === null && record.data ? null : { ...record, ...(shown && { data: shown }) }
}

export const changeFor = <C extends Omit<Change, 'seq'>>(change: C, page: PageAgents, open: PageAgents): C => recordFor(change, page, open) ?? { ...change, op: 'delete', data: null, deleted: true }

const outcomeFor = <O extends Outcome>(outcome: O, page: PageAgents): O => ('record' in outcome && outcome.record ? { ...outcome, record: recordFor(outcome.record, page) } : outcome)

export const resultFor = (result: MutationResult, page: PageAgents): MutationResult =>
  result.status === 'duplicate' ? { ...result, first: outcomeFor(result.first, page) } : outcomeFor(result, page)

const leftOut = (stored: Data, shown: Data): Data =>
  Object.fromEntries(Object.entries(stored).flatMap(([key, value]) => {
    if (!(key in shown)) return [[key, value]]
    const seen = shown[key]
    if (isDeepStrictEqual(value, seen)) return []
    return [[key, isData(value) && isData(seen) ? leftOut(value, seen) : value]]
  }))

function withLeftOut(stored: unknown, shown: unknown, sent: unknown): unknown {
  if (isDeepStrictEqual(stored, shown)) return sent
  if (isDeepStrictEqual(sent ?? null, shown ?? null)) return stored
  if (!isData(stored) || !isData(shown) || !(isData(sent) || sent === null)) return sent
  return { ...leftOut(stored, shown), ...Object.fromEntries(Object.entries(sent ?? {}).map(([key, value]) => [key, withLeftOut(stored[key], shown[key], value)])) }
}

export function writtenBy(page: PageAgents, m: Mutation, stored: Data | null): Mutation {
  if (m.op === 'delete' || !stored || !isData(m.data)) return m
  const shown = recordFor({ collection: m.collection, id: m.id, data: stored }, page)?.data
  if (!shown || isDeepStrictEqual(shown, stored)) return m
  const against = m.collection === 'settings' ? withDefault(shown, stored, page) : shown
  const isKept = (field: string) => m.collection === 'agentSessions' && !page.knows(stored['agent']) && (field === 'agent' || field === 'model')
  const restored = (sent: Data) => Object.fromEntries(Object.entries(sent).flatMap(([field, value]) => (isKept(field) ? [] : [[field, withLeftOut(stored[field], against[field], value)]])))
  const hidden = m.op === 'put' ? leftOut(stored, shown) : {}
  return { ...m, data: { ...hidden, ...restored(m.data) }, ...(m.from && { from: restored(m.from) }) }
}
