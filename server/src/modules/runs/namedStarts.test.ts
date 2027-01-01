import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { AgentId, OrderEntry, SourceComputer, SourcePlace, SourceSetting, SourceState } from '../../../../shared/index.ts'
import { decide, mayMove, placedAgain, type Bound, type Chosen, type RuleAsk, type RuleFacts, type WaitsFor } from './rule.ts'

const ME = 'me'
const AT = '2026-12-01T00:00:00.000Z'
const LATER = '2027-01-02T00:00:00.000Z'
const SHARED: NonNullable<SourcePlace['audience']> = { kind: 'workspace', workspace: 'mira', team: null, roles: { mira: 'Owner', me: 'Member' } }
const WORLDS = 60_000

function randomFrom(start: number) {
  let seed = start
  const next = () => {
    seed = (seed + 0x6d2b79f5) | 0
    const mixed = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    const last = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed
    return ((last ^ (last >>> 14)) >>> 0) / 4_294_967_296
  }
  return { chance: (part: number) => next() < part, one: <T>(...list: readonly T[]): T => list[Math.floor(next() * list.length)]! }
}

type Random = ReturnType<typeof randomFrom>
type World = { ask: RuleAsk; facts: RuleFacts }
type Found = { source: string | null; waits: WaitsFor | null; bound: Bound | null }

function placesFor({ chance, one }: Random, agent: AgentId): SourcePlace[] {
  return Array.from({ length: one(1, 2, 3, 4) }, (_, n): SourcePlace => {
    const machine = `computer-${one(n, n, 0)}`
    const isTheirs = chance(0.15)
    const kind = one('account', 'account', 'account', 'address', 'hub')
    const state: SourceState = one('ready', 'ready', 'ready', 'offline', 'expired')
    const source = `${kind}-${n}`
    return {
      source, own: source, agent, label: source, machine, machineName: machine, owner: isTheirs ? 'mira' : ME, state, on: chance(0.95), shares: false, costs: chance(0.5), models: one(['asked'], ['other'], ['other'], ['asked', 'other'], []),
      ...(isTheirs && { audience: SHARED }), ...(chance(0.5) && { credential: 'key' as const }), ...(kind === 'address' && { rev: 2, custom: { kind: 'key' as const, model: one('asked', 'other', null) } }), ...(kind === 'hub' && { hub: 'Mine' }),
    }
  })
}

function worldOf(random: Random): World {
  const { chance, one } = random
  const agent = one('codex', 'claude')
  const places = placesFor(random, agent)
  const computers = [...new Map(places.map(({ machine, owner, audience }) => [machine, { id: machine, name: machine, owner, ...(audience && { audience }), state: 'ready', repositories: ['repo'] } satisfies SourceComputer])).values()]
  const order: OrderEntry[] = places.filter(({ hub }) => hub === undefined && chance(0.8)).map(({ source, rev }) => ({ source, ...(chance(0.4) && { paid: { at: AT, ...(rev !== undefined && { rev }) } }) }))
  const some = () => one(null, ...places.map(({ source }) => source))
  const from = some()
  const setting: SourceSetting = { agent, source: some(), model: one(null, 'other') }
  const kind = one('chat', 'chat', 'build')
  return {
    ask: {
      kind, setting, pick: { agent, model: 'asked' }, free: chance(0.7), ...(kind === 'build' && { repository: 'repo' }),
      ...(chance(0.3) && { earlier: { source: from, agent, model: 'other', machine: places.find(({ source }) => source === from)?.machine ?? null } }),
    },
    facts: { starter: ME, home: one(null, computers[0]!.id, computers.at(-1)!.id), places, computers, rests: new Map(places.filter(() => chance(0.25)).map(({ source }) => [source, LATER])), ...(chance(0.7) && order.length > 0 && { order: { [agent]: order } }) },
  }
}

const startsAt = (found: Partial<Found>): string | null => (found.waits === null && found.source && found.bound?.model === 'asked' ? found.source : null)

const withYes = (facts: RuleFacts, name: string): RuleFacts => ({
  ...facts, order: Object.fromEntries(Object.entries(facts.order ?? {}).map(([agent, entries]) => [agent, entries.map(entry => {
    const rev = facts.places.find(({ source }) => source === entry.source)?.rev
    return entry.source === name ? { ...entry, paid: { at: AT, ...(rev !== undefined && { rev }) } } : entry
  })])),
})

const waitingAs = (ask: RuleAsk, { reason, model, picked }: Chosen, bound: Bound) => (given: RuleFacts) =>
  placedAgain(ask.kind, { bound, picked }, model, given, { moves: mayMove(ask.kind, bound, reason), anew: () => ask.setting })

test('every account that a waiting sentence names starts the work when the person does what the sentence says', () => {
  const random = randomFrom(1156)
  const seen = { unpaid: 0, paid: 0, limit: 0, waiting: 0, unnamed: 0 }
  for (let n = 0; n < WORLDS; n++) {
    const { ask, facts } = worldOf(random)
    const found = decide(ask, facts)
    const { waits } = found
    const world = JSON.stringify({ n, ask, facts: { ...facts, rests: [...facts.rests!.keys()] }, waits })
    const again = 'refused' in found || !found.bound ? null : waitingAs(ask, found, found.bound)
    const startsAnew = (name: string) => startsAt(decide(ask, withYes(facts, name)) as Partial<Found>) === name
    const starts = (name: string) => startsAnew(name) && (!again || startsAt(again(withYes(facts, name))) === name)
    if (waits?.unpaid) {
      seen.unpaid++
      if (waits.state === 'rests') seen.limit++
      assert.ok(starts(waits.unpaid), world)
    } else if (waits?.state === 'no_model' || (waits?.state === 'rests' && waits.model)) {
      const missed = (facts.order?.[ask.setting.agent] ?? []).find(({ source }) => {
        const place = facts.places.find(one => one.source === source)
        return (place?.custom ? place.custom.model === 'asked' : place?.models?.includes('asked')) && starts(source)
      })
      assert.equal(missed, undefined, world)
      seen.unnamed++
    }
    if (waits?.paid) {
      seen.paid++
      assert.equal(startsAt(decide({ ...ask, pick: { source: waits.paid, model: 'asked', pickedAccount: true } }, facts) as Partial<Found>), waits.paid, world)
    }
    if (!again || !waits) continue
    const later = again(facts)
    if (!later.waits?.unpaid) continue
    seen.waiting++
    assert.ok(starts(later.waits.unpaid), world)
  }
  for (const [what, count] of Object.entries(seen)) assert.ok(count > 20, `${what} ${count}`)
})
