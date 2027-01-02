import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { SourceComputer, SourcePick, SourcePlace, SourceState } from '../../../../shared/index.ts'
import { AGENT_IDS, AGENTS } from '../../platform/agents/agentList.ts'
import type { OrderFacts } from './accountOrder.ts'
import { decide, type Decision, type RuleFacts } from './rule.ts'
import { saysWaiting } from './waits.ts'

type World = { places: SourcePlace[]; order?: NonNullable<NonNullable<OrderFacts['order']>[keyof NonNullable<OrderFacts['order']>]>; rests?: string[]; home?: string; set?: string; pick?: SourcePick }
type Way = { says: RegExp; does: (world: World, at: string | null, text: string) => World[] }
type Case = { name: string; world: World; starts: string; later?: string }

const PAID = { at: '2026-12-01T00:00:00.000Z' }

for (const agent of AGENT_IDS.filter(id => AGENTS[id].models === 'reported')) {
  const name = AGENTS[agent].name
  const place = (source: string, over: Partial<SourcePlace> = {}): SourcePlace => ({ source, own: source, agent, label: source, machine: source, machineName: source, owner: 'me', state: 'ready', on: true, shares: false, costs: false, models: ['asked'], ...over })
  const address = (source: string, model: string | null, over: Partial<SourcePlace> = {}) => place(source, { custom: { kind: 'key', model }, models: ['asked', 'other'], ...over })
  const lacks = (source: string, over: Partial<SourcePlace> = {}) => place(source, { models: ['other'], ...over })

  const factsOf = ({ places, order, rests = [], home }: World): RuleFacts => ({
    starter: 'me', home: home ?? null, places, rests: new Map(rests.map(source => [source, '2027-01-02T00:00:00.000Z'])),
    computers: [...new Map(places.map(({ machine, state }) => [machine, { id: machine, name: machine, owner: 'me', state: state === 'offline' || state === 'paused' ? state : 'ready', repositories: [] } satisfies SourceComputer])).values()],
    ...(order && { order: { [agent]: order } }),
  })
  const decided = (world: World): Decision => decide({ kind: 'chat', setting: { agent, source: world.set ?? null, model: null }, pick: world.pick ?? { agent, model: 'asked' } }, factsOf(world))
  const sentence = (world: World): string | null => {
    const found = decided(world)
    assert.ok('source' in found && !('refused' in found), JSON.stringify(found))
    return found.waits && saysWaiting(found.waits, { kind: 'chat', agent, source: found.source, computers: factsOf(world).computers }).text
  }
  const repaired = (world: World, at: string | null): World[] => [{ ...world, places: world.places.map(one => (at === null || one.machineName === at || one.label === at ? { ...one, state: 'ready' as const, on: true } : one)) }]
  const sentTo = (world: World, sources: readonly string[]): World[] => sources.map(source => ({ ...world, pick: { source, model: world.pick?.model ?? 'asked', pickedAccount: true } }))

  const WAYS: readonly Way[] = [
    { says: /Wake it up|Resume it in|Install it there|Run .* there, and the work begins|Connect it in|Turn it on|then the work begins|Sign in there|updates/, does: repaired },
    { says: /No .* account is ready on your computers.*Sign in to/, does: world => [{ ...world, places: [...world.places, place('new', { models: ['asked', 'other'] })] }] },
    { says: /Install it on one and sign in/, does: world => [{ ...world, places: [...world.places, place('new', { models: ['asked', 'other'] })] }] },
    { says: /Choose your default computer/, does: world => world.places.map(one => ({ ...world, home: one.machine })) },
    { says: /[Ee]dit the message to choose another model/, does: world => [{ ...world, pick: { agent, model: 'other' } }] },
    { says: /Say yes to the cost|Say yes to it in your order|when you say yes to it/, does: world => [{ ...world, order: (world.order ?? []).map(entry => ({ ...entry, paid: PAID })) }] },
    { says: /send this to an account that you choose/, does: world => sentTo(world, world.places.map(({ source }) => source)) },
    { says: /Send this to “/, does: (world, _at, text) => sentTo(world, world.places.filter(({ label }) => text.includes(`Send this to “${label}”`)).map(({ source }) => source)) },
    { says: /send this again with “/, does: (world, at) => sentTo(world, world.places.filter(one => one.label === at || one.machineName === at).map(({ source }) => source)) },
    { says: /when the first one is back|when this account is back|when it is back/, does: world => [{ ...world, rests: [] }] },
  ]

  const AWAY: readonly SourceState[] = ['offline', 'paused', 'agent_missing', 'agent_not_ready', 'agent_outdated', 'signed_out', 'expired', 'disconnected']
  const CASES: readonly Case[] = [
    ...AWAY.flatMap((state): Case[] => [
      { name: `${state}, and the account has the model`, world: { places: [place('one', { state, on: state !== 'disconnected' && state !== 'signed_out' })] }, starts: '' },
      { name: `${state}, and another computer lacks the model`, world: { places: [place('one', { machine: 'a', machineName: 'a', state }), lacks('one', { machine: 'b', machineName: 'b' })] }, starts: 'Only “a” has asked' },
      { name: `${state}, and the account lacks the model`, world: { places: [lacks('one', { state })] }, starts: `The ${name} account on “one” doesn’t have asked. Edit the message`, later: '' },
    ]),
    { name: 'an own address with another model is alone in the order', world: { places: [address('gateway', 'other')], order: [{ source: 'gateway' }] }, starts: '“gateway” doesn’t have asked. Edit the message to choose another model.' },
    { name: 'the yes to that address is given', world: { places: [address('gateway', 'other', { costs: true })], order: [{ source: 'gateway', paid: PAID }] }, starts: '“gateway” doesn’t have asked. Edit the message to choose another model.' },
    { name: 'a sign-in with the model is not in the order', world: { places: [address('gateway', 'other'), place('one')], order: [{ source: 'gateway' }] }, starts: '“gateway” doesn’t have asked. Edit the message to choose another model.' },
    { name: 'the address and the account in the order both lack the model', world: { places: [address('gateway', 'other'), lacks('one')], order: [{ source: 'gateway' }, { source: 'one' }] }, starts: '“gateway” doesn’t have asked. Edit the message to choose another model.' },
    { name: 'the address in the order lacks the model and is off', world: { places: [address('gateway', 'other', { state: 'offline' }), lacks('one')], order: [{ source: 'gateway' }, { source: 'one' }] }, starts: '“gateway” doesn’t have asked. Edit the message to choose another model.', later: '“gateway” is offline.' },
    { name: 'two accounts have the model, and none is the default', world: { places: [place('one'), place('two')] }, starts: `You have more than one ${name} account.` },
    { name: 'only an own address has the model', world: { places: [address('gateway', 'asked')] }, starts: `No ${name} account is ready on your computers. “gateway”` },
    { name: 'only an own address is there, and it lacks the model', world: { places: [address('gateway', 'other')] }, starts: 'None of your computers has' },
    { name: 'the paid account in the order has no yes', world: { places: [place('one', { costs: true })], order: [{ source: 'one' }] }, starts: `No account in your order for ${name} can be used now` },
    { name: 'every account with the model rests', world: { places: [place('one'), place('two')], order: [{ source: 'one' }, { source: 'two' }], rests: ['one', 'two'] }, starts: `Every account in your order for ${name} has reached its limit.` },
    { name: 'the account rests, and the next one lacks the model', world: { places: [place('one'), lacks('two')], order: [{ source: 'one' }, { source: 'two' }], rests: ['one'] }, starts: 'No other account in your order has asked.' },
    { name: 'the account rests and lacks the model', world: { places: [lacks('one')], order: [{ source: 'one' }], rests: ['one'] }, starts: `The ${name} account on “one” doesn’t have asked. Edit the message`, later: `Every account in your order for ${name} has reached its limit.` },
    { name: 'an own address rests and lacks the model', world: { places: [address('gateway', 'other')], order: [{ source: 'gateway' }], rests: ['gateway'] }, starts: '“gateway” doesn’t have asked. Edit the message', later: `Every account in your order for ${name} has reached its limit.` },
    { name: 'the default account rests and lacks the model, and so does the next one', world: { places: [lacks('one'), lacks('two')], set: 'one', order: [{ source: 'one' }, { source: 'two' }], rests: ['one'] }, starts: `The ${name} account on “one” doesn’t have asked. Edit the message` },
    { name: 'the paid account in the order has no yes and lacks the model', world: { places: [lacks('one', { costs: true })], order: [{ source: 'one' }] }, starts: `The ${name} account on “one” doesn’t have asked. Edit the message`, later: `No account in your order for ${name} can be used now` },
    { name: 'the paid address in the order has no yes and lacks the model', world: { places: [address('gateway', 'other', { costs: true })], order: [{ source: 'gateway' }] }, starts: '“gateway” doesn’t have asked. Edit the message', later: `No ${name} account is ready on your computers. “gateway” costs money` },
    { name: 'another account in the order has the model and no yes', world: { places: [lacks('one'), place('two', { costs: true })], order: [{ source: 'one' }, { source: 'two' }] }, starts: `The ${name} account on “one” doesn’t have asked. “two” in your order has it, but you haven’t said yes to its cost. Say yes to it in your order, and the work begins, or edit` },
    { name: 'an address in the order has the model and no yes', world: { places: [lacks('one'), address('gateway', 'asked', { costs: true })], order: [{ source: 'one' }, { source: 'gateway' }] }, starts: `The ${name} account on “one” doesn’t have asked. “gateway” in your order has it` },
    { name: 'another account in the order has the model and no yes, and the first one rests', world: { places: [lacks('one'), place('two', { costs: true }), lacks('three')], order: [{ source: 'one' }, { source: 'two' }, { source: 'three' }], rests: ['one'] }, starts: `The ${name} account on “one” doesn’t have asked. “two” in your order has it` },
    { name: 'the account with the model rests, and another with it has no yes', world: { places: [place('one'), lacks('two'), place('three', { costs: true })], order: [{ source: 'one' }, { source: 'two' }, { source: 'three' }], rests: ['one'] }, starts: '“three” in your order has asked, but you haven’t said yes to its cost. The work begins when you say yes to it, or when this account is back' },
    { name: 'another account has the model and no yes, but the default is not in the order', world: { places: [lacks('one'), place('two', { costs: true })], set: 'one', order: [{ source: 'two' }] }, starts: `The ${name} account on “one” doesn’t have asked. Edit the message` },
    { name: 'another account has the model and no yes, but the default is an address outside the order', world: { places: [address('gateway', 'other'), lacks('one'), place('two', { costs: true })], order: [{ source: 'one' }, { source: 'two' }], pick: { source: 'one', model: 'asked', pickedAccount: true } }, starts: `The ${name} account on “one” doesn’t have asked. Edit the message` },
    { name: 'another account in the order has no yes and reported no list', world: { places: [lacks('one'), place('two', { costs: true, models: [] })], order: [{ source: 'one' }, { source: 'two' }] }, starts: `The ${name} account on “one” doesn’t have asked. Edit the message` },
    { name: 'another account has the model and no yes, and is at its own limit', world: { places: [lacks('one'), place('two', { costs: true })], order: [{ source: 'one' }, { source: 'two' }], rests: ['two'] }, starts: `The ${name} account on “one” doesn’t have asked. Edit the message` },
    { name: 'the account with the model rests, and so does another with it that has no yes', world: { places: [place('one', { models: ['asked', 'other'] }), place('two', { costs: true }), lacks('three')], order: [{ source: 'one' }, { source: 'two' }, { source: 'three' }], rests: ['one', 'two'], pick: { agent, model: 'asked' } }, starts: 'This account has reached its limit. The work begins when it is back. Edit the message' },
    { name: 'the accounts with the model rest, and another with it and no yes is off', world: { places: [place('one'), place('two'), place('three', { costs: true, state: 'offline' }), lacks('four')], order: [{ source: 'one' }, { source: 'two' }, { source: 'three' }, { source: 'four' }], rests: ['one', 'two'] }, starts: 'These accounts have reached their limits. The work begins when the first one is back. Edit the message' },
    { name: 'without an order, only a paid account has the model', world: { places: [lacks('one'), place('two', { costs: true })], home: 'one' }, starts: `The ${name} account on “one” doesn’t have asked. “two” has it, but can cost money for each use. Send this to “two”, or edit the message` },
    { name: 'without an order, a paid account reported no list', world: { places: [lacks('one'), place('two', { costs: true, models: [] })], home: 'one' }, starts: `The ${name} account on “one” doesn’t have asked. Edit the message` },
  ]

  const follow = (world: World, text: string) => {
    const found = decided(world)
    const at = 'refused' in found ? null : found.waits?.name ?? found.waits?.computer ?? null
    const named = WAYS.filter(({ says }) => says.test(text))
    assert.ok(named.length, text)
    return named.map(({ says, does }) => ({ says, next: does(world, at, text) }))
  }

  for (const { name: what, world, starts, later } of CASES) test(`${name}: what the sentence of a waiting message says starts it: ${what}`, () => {
    const text = sentence(world) ?? ''
    assert.ok(text && text.startsWith(starts), text)
    if (later === undefined) {
      for (const { says, next } of follow(world, text)) assert.ok(next.some(one => sentence(one) === null), `${says} does not start it: ${text}`)
      return
    }
    const [edited] = follow(world, text)[0]?.next ?? []
    assert.ok(edited)
    const second = sentence(edited) ?? ''
    assert.ok(second && second !== text && second.startsWith(later), second)
    for (const { says, next } of follow(edited, second)) assert.ok(next.some(one => sentence(one) === null), `${says} does not start it: ${second}`)
  })
}
