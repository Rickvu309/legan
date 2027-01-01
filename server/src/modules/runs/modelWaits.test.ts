import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { SourceAnswer, SourcePlace, SourceState } from '../../../../shared/index.ts'
import { AGENT_IDS, AGENTS } from '../../platform/agents/agentList.ts'
import { decide, type RuleAsk, type RuleFacts } from './rule.ts'
import { ASTRA, LUNA, modelBench, PICK } from './testing/models.ts'
import { saysWaiting } from './waits.ts'

const STATES: readonly SourceState[] = ['offline', 'paused', 'agent_not_ready', 'agent_outdated', 'signed_out', 'expired', 'disconnected']

type Place = { name: string; source: string; state?: SourceState; models?: string[] }

for (const agent of AGENT_IDS.filter(id => AGENTS[id].models === 'reported')) {
  const facts = (list: readonly Place[], order?: readonly string[]): RuleFacts => ({
    starter: 'me', home: null,
    places: list.map(({ name, source, state = 'ready', models }) => ({ source, own: source, agent, label: source, machine: name, machineName: name, owner: 'me', state, on: state !== 'disconnected' && state !== 'signed_out', shares: false, costs: false, ...(models && { models }) } as SourcePlace)),
    computers: list.map(({ name, state }) => ({ id: name, name, owner: 'me', state: state === 'offline' || state === 'paused' ? state : 'ready', repositories: ['repo'] })),
    ...(order && { order: { [agent]: order.map(source => ({ source })) }, rests: new Map([['rests', '2027-01-01T12:00:00.000Z']]) }),
  } as unknown as RuleFacts)
  const told = (given: RuleFacts, ask: Partial<RuleAsk> = {}) => {
    const found = decide({ kind: 'chat', setting: { agent, source: 'one', model: null }, pick: { agent, model: 'asked' }, ...ask } as RuleAsk, given)
    return found.waits
  }
  const laptop = (state: SourceState, more: Partial<Place> = {}): Place => ({ name: 'Laptop', source: 'one', state, models: ['asked'], ...more })
  const desktop: Place = { name: 'Desktop', source: 'one', models: ['other'] }

  for (const state of STATES) test(`${AGENTS[agent].name}, ${state}: the model is the reason when the same account is ready on a computer without it`, () => {
    const waits = told(facts([laptop(state), desktop]))
    assert.deepEqual([waits?.state, waits?.computer, waits?.instead, waits?.model, waits?.several], [state, 'Laptop', 'Desktop', 'asked', undefined])
    assert.equal(told(facts([laptop(state), desktop]), { pick: { agent, model: 'asked', usualModel: true } })?.instead, undefined)
    assert.equal(told(facts([laptop(state), { ...desktop, state: 'offline' }]))?.instead, undefined)
    assert.equal(told(facts([laptop(state), { ...desktop, source: 'two' }]))?.instead, undefined)
    assert.equal(told(facts([laptop(state), desktop, laptop('offline', { name: 'Studio' })]))?.several, true)
  })

  test(`${AGENTS[agent].name}: the model is the reason when a next account was passed over for it`, () => {
    const all = [{ name: 'Mini', source: 'rests', models: ['asked'] }, { ...desktop, source: 'two' }, laptop('offline', { source: 'three' })]
    const from = { setting: { agent, source: 'rests', model: null } }
    assert.deepEqual([told(facts(all, ['rests', 'two', 'three']), from)?.instead, told(facts(all, ['rests', 'two', 'three']), from)?.several], ['Desktop', true])
    assert.equal(told(facts(all, ['rests', 'three', 'two']), from)?.instead, undefined)
  })
}

for (const agent of AGENT_IDS.filter(id => AGENTS[id].models === 'reported')) {
  const place = (source: string, machine: string, over: Partial<SourcePlace> = {}): SourcePlace => ({ source, own: source, agent, label: source, machine, machineName: machine, owner: 'me', state: 'ready', on: true, shares: false, costs: false, ...over })
  const has = { models: ['asked'] }
  const lacks = { models: ['other'] }
  const hub = (machine: string): SourcePlace => place(`${agent}/hub/mine`, machine, { hub: 'Mine', account: 'acc-1', models: [] })
  const said = (places: SourcePlace[], { order = ['one'], named = [] }: { order?: string[]; named?: SourcePlace[] } = {}) => {
    const all = [...places, ...named]
    const facts: RuleFacts = {
      starter: 'me', home: null, places, named, rests: new Map(), order: { [agent]: order.map(source => ({ source })) },
      computers: [...new Set(all.map(({ machine }) => machine))].map(id => ({ id, name: id, owner: 'me', state: places.some(one => one.machine === id && one.state === 'offline') ? 'offline' : 'ready', repositories: [] })),
    }
    const found = decide({ kind: 'chat', setting: { agent, source: null, model: null }, pick: { agent, model: 'asked' } }, facts)
    assert.ok('source' in found && found.waits, JSON.stringify(found))
    return saysWaiting(found.waits, { kind: 'chat', agent, source: found.source ?? null, computers: facts.computers }).text.split('.')[0]
  }
  const off = place('one', 'Laptop', { ...has, state: 'offline' })
  const ready = place('one', 'Desktop', lacks)
  const ONLY_LAPTOP = 'Only “Laptop” has asked, and it is offline'
  const PLAIN = '“Laptop” is offline'

  test(`${AGENTS[agent].name}: a sentence about the model is said only when it is true`, () => {
    assert.equal(said([off, ready]), ONLY_LAPTOP)
    assert.equal(said([off, ready, place('address', 'Desktop', { ...has, custom: { kind: 'key', model: 'asked' } })]), PLAIN)
    assert.equal(said([off, ready, place('address', 'Desktop', { ...has, custom: { kind: 'key', model: 'big-model' } })]), ONLY_LAPTOP)
    assert.equal(said([off, ready, place('two', 'Desktop', has)]), PLAIN)
    assert.equal(said([off, ready], { named: [hub('Desktop')] }), PLAIN)
    assert.equal(said([place('one', 'Laptop', { state: 'offline' }), ready]), '“Desktop” doesn’t have asked, and “Laptop” is offline')
    assert.equal(said([off, ready, place('two', 'Studio', has)]), '“Desktop” doesn’t have asked, and “Laptop” is offline')
    assert.equal(said([off, ready, place('two', 'Laptop', has)]), '“Desktop” doesn’t have asked, and “Laptop” is offline')
    assert.equal(said([off, ready], { named: [hub('Studio')] }), '“Desktop” doesn’t have asked, and “Laptop” is offline')
    assert.equal(said([off, place('two', 'Desktop', lacks), place('three', 'Desktop', has)], { order: ['two', 'one'] }), PLAIN)
  })
}

test('the reason names the computer that has the model, or the one that does not have it', () => {
  const asked = { kind: 'chat', agent: 'codex', source: 'codex/mark/one', computers: [] } as const
  const waits = { state: 'offline', computer: 'Laptop', model: 'GPT-6 Luna', instead: 'Desktop' } as const
  const ends = 'Wake it up. If it’s on already, start Legan again there, and the work begins.'
  assert.equal(saysWaiting(waits, asked).text, `Only “Laptop” has GPT-6 Luna, and it is offline. ${ends} Edit the message to choose another model.`)
  assert.equal(saysWaiting(waits, { ...asked, unsent: true }).text, `Only “Laptop” has GPT-6 Luna, and it is offline. ${ends} Choose another model.`)
  assert.equal(saysWaiting({ ...waits, several: true }, asked).text, `“Desktop” doesn’t have GPT-6 Luna, and “Laptop” is offline. ${ends} Edit the message to choose another model.`)
  assert.equal(saysWaiting({ ...waits, state: 'signed_out' }, asked).text, 'Only “Laptop” has GPT-6 Luna. Codex is signed out on “Laptop”. Run ~/.legan/bin/legan account login codex there, and the work begins. Edit the message to choose another model.')
})

const ONLY = 'Only “Laptop” has GPT-6 Luna, and it is offline. Wake it up. If it’s on already, start Legan again there, and the work begins.'

test('a message for a model on a computer that is off says so before and after it is sent, and goes when the computer is back', async () => {
  const s = await modelBench({ laptop: [LUNA], desktop: [ASTRA] }, { same: true })
  s.platform.clock.advance(30 * 60_000)
  for (let i = 0; i < 2; i++) await s.codexBeat(s.desktop)
  const ask = await s.post('/api/runs/resolve', { kind: 'chat', sessionId: 'talk', pick: PICK })
  assert.equal((ask.body as unknown as SourceAnswer).waiting?.text, `${ONLY} Choose another model.`, JSON.stringify(ask.body))
  const run = await s.write(PICK)
  const words = `${ONLY} Edit the message to choose another model.`
  assert.deepEqual([run.queuedCause, run.queuedReason], ['chosen_offline', words])
  await s.codexBeat(s.desktop)
  await s.settled()
  assert.equal((await s.run(run.id)).queuedReason, words)
  const given = await s.jobOf(run.id)
  assert.equal(given?.on.machineId, s.laptop.machineId)
})

test('a message without a chosen model goes to the computer that is on', async () => {
  const s = await modelBench({ laptop: [LUNA], desktop: [ASTRA] }, { same: true })
  s.platform.clock.advance(30 * 60_000)
  await s.codexBeat(s.desktop)
  const run = await s.write({ agent: 'codex' })
  assert.equal(run.queuedReason, null)
})

test('a message that names no account keeps the model as the reason after Legan looks again', async () => {
  const s = await modelBench({ laptop: [LUNA], desktop: [ASTRA] })
  await s.set({ agent: 'codex', order: {}, machine: s.desktop.machineId })
  s.platform.clock.advance(30 * 60_000)
  for (let i = 0; i < 2; i++) await s.codexBeat(s.desktop)
  const run = await s.write(PICK)
  const words = `${ONLY} Edit the message to choose another model.`
  assert.equal(run.queuedReason, words)
  for (let i = 0; i < 3; i++) await s.codexBeat(s.desktop)
  await s.settled()
  assert.equal((await s.run(run.id)).queuedReason, words)
})
