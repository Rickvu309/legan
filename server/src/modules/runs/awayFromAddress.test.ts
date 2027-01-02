import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { SourcePick, SourcePlace, SourceSetting } from '../../../../shared/index.ts'
import { AGENT_IDS, AGENTS } from '../../platform/agents/agentList.ts'
import { decide, type RuleAsk, type RuleFacts } from './rule.ts'
import { LUNA, modelBench, PICK } from './testing/models.ts'
import { DEEPSEEK } from './testing/order.ts'

const gives = (source: string, chosen: string | null = 'asked') => ({ source, model: 'asked', chosen })
const SHARED: NonNullable<SourcePlace['audience']> = { kind: 'workspace', workspace: 'mira', team: null, roles: { mira: 'Owner', me: 'Member' } }

for (const agent of AGENT_IDS) {
  const place = (source: string, over: Partial<SourcePlace> = {}): SourcePlace => ({ source, own: source, agent, label: source, machine: 'laptop', machineName: 'Laptop', owner: 'me', state: 'ready', on: true, shares: false, costs: false, ...over })
  const on = (source: string, over: Partial<SourcePlace> = {}) => place(source, { models: ['asked'], machine: source, machineName: source, ...over })
  const gateway = place('gateway', { custom: { kind: 'key', model: 'own' } })
  const facts = (places: SourcePlace[], order?: string[]): RuleFacts => ({ places, computers: [{ id: 'laptop', name: 'Laptop', owner: 'me', state: 'ready', repositories: [] }], home: 'laptop', starter: 'me', ...(order && { order: { [agent]: order.map(source => ({ source })) } }), rests: new Map() })
  const at = (given: RuleFacts, ask: Partial<RuleAsk> = {}) => {
    const setting: SourceSetting = { agent, source: 'gateway', model: null }
    const found = decide({ kind: 'chat', setting, pick: { agent, model: 'asked' } as SourcePick, free: true, ...ask }, given)
    return 'refused' in found ? { refused: found.refused } : { source: found.source, model: found.model, chosen: found.bound?.model ?? null, ...(found.waits && { waits: found.waits.state, at: found.waits.name ?? null }) }
  }
  const stays = { ...gives('gateway'), waits: 'no_model', at: 'gateway' }

  test(`${AGENTS[agent].name}: a chosen model is not lost when the default is an own address with another model`, () => {
    const one = place('one', { models: ['asked'] })
    assert.deepEqual(at(facts([gateway, one])), gives('one'))
    assert.deepEqual(at(facts([gateway, one], ['gateway', 'one'])), gives('one'))
    assert.deepEqual(at(facts([gateway])), stays)
    for (const order of [undefined, ['gateway', 'one']]) assert.deepEqual(at(facts([gateway, one], order), { pick: { source: 'gateway', model: 'asked' } }), gives('gateway'))
    assert.deepEqual(at(facts([place('gateway', { custom: { kind: 'key', model: null } })])), gives('gateway'))
    assert.deepEqual(at(facts([gateway]), { pick: { agent, model: 'asked', usualModel: true } }), { source: 'gateway', model: 'own', chosen: null })
  })

  test(`${AGENTS[agent].name}: an address keeps a model only while both are the ones that were picked together`, () => {
    const one = place('one', { models: ['asked', 'new'] })
    const second = place('second', { custom: { kind: 'key', model: 'own' } })
    const named = { source: 'gateway', model: 'asked' }
    const earlier = (source: string, model = 'asked') => ({ source, agent, model, machine: 'laptop', modelChosen: true as const, named })
    for (const order of [undefined, ['gateway', 'one']]) assert.deepEqual(at(facts([gateway, one], order), { pick: null, earlier: earlier('gateway') }), gives('gateway'))
    assert.deepEqual(at(facts([gateway, second]), { pick: null, earlier: earlier('second') }), { ...gives('second'), waits: 'no_model', at: 'second' })
    assert.deepEqual(at(facts([gateway]), { pick: null, earlier: earlier('gateway', 'new') }), { source: 'gateway', model: 'new', chosen: 'new', waits: 'no_model', at: 'gateway' })
    assert.deepEqual(at(facts([gateway]), { pick: { source: 'gateway', model: 'asked' }, mark: { named } }), gives('gateway'))
    assert.deepEqual(at(facts([gateway]), { pick: { source: 'gateway', model: 'asked' }, mark: {} }), stays)
  })

  test(`${AGENTS[agent].name}: work that leaves an own address for its model goes only to a free account of the person, in their order`, () => {
    for (const over of [{ costs: true }, { guest: true }, { hub: 'Mine' }, { guest: true, hub: 'Mira' }, { owner: 'mira' }, { on: false }] as Partial<SourcePlace>[]) assert.deepEqual(at(facts([gateway, place('one', { models: ['asked'], ...over })])), stays, JSON.stringify(over))
    for (const kind of ['chat', 'build'] as const) for (const over of [{ guest: true }, { hub: 'Mine' }, { owner: 'mira', audience: SHARED, credential: 'key' }] as Partial<SourcePlace>[]) {
      const outcome = at(facts([gateway, place('one', { models: ['asked'], machine: 'studio', machineName: 'Studio', ...over })]), { kind })
      assert.notEqual('source' in outcome ? outcome.source : null, 'one', JSON.stringify([kind, over]))
    }
    const paid = place('paid', { models: ['asked'], costs: true })
    assert.deepEqual(at(facts([gateway, paid, place('one', { models: ['asked'] })])), gives('one'))
    assert.deepEqual(at(facts([gateway, paid], ['gateway', 'paid'])), stays)
    assert.deepEqual(at({ ...facts([gateway, paid]), order: { [agent]: [{ source: 'gateway' }, { source: 'paid', paid: { at: '2026-12-01T00:00:00.000Z' } }] } } as RuleFacts), gives('paid'))
    assert.deepEqual(at(facts([gateway, place('one', { models: ['asked'] })], ['gateway'])), stays)
  })

  test(`${AGENTS[agent].name}: the model is the reason when work comes back from another person's plan to an own address without it`, () => {
    const theirs = place('theirs', { owner: 'mira', machine: 'studio', machineName: 'Studio', audience: SHARED, models: ['asked'] })
    const earlier = { source: 'theirs', agent, model: 'asked', machine: 'studio', brought: true as const }
    const back = (pick: SourcePick | null, modelChosen: boolean) => at(facts([gateway, theirs]), { pick, earlier: { ...earlier, ...(modelChosen && { modelChosen }) } })
    for (const pick of [null, { agent, model: 'asked' }]) assert.deepEqual(back(pick, true), stays)
    assert.deepEqual(back(null, false), { source: 'gateway', model: 'own', chosen: null })
    assert.deepEqual(at(facts([gateway, theirs, place('one', { models: ['asked'] })]), { pick: null, earlier: { ...earlier, modelChosen: true } }), gives('one'))
  })

  test(`${AGENTS[agent].name}: with more than one free account, work that leaves an own address asks which one, as without an address`, () => {
    const all = [gateway, on('one'), on('two')]
    const given = (home: string | null, places = all): RuleFacts => ({ ...facts(places), home, computers: places.map(({ machine }) => ({ id: machine, name: machine, owner: 'me', state: 'ready', repositories: [] })) })
    const asks = { source: null, model: 'asked', chosen: 'asked', waits: 'choose', at: null }
    assert.deepEqual(at(given(null)), asks)
    assert.deepEqual(at(given(null), { setting: { agent, source: null, model: null } }), asks)
    assert.deepEqual(at(given('two')), gives('two'))
    assert.deepEqual(at(given(null), { earlier: { source: 'gateway', agent, model: 'own', machine: 'two' } }), gives('two'))
    assert.deepEqual(at(given('dear', [...all, on('dear', { costs: true })])), stays)
    assert.deepEqual(at(given(null, [...all, on('dear', { costs: true })]), { earlier: { source: 'gateway', agent, model: 'own', machine: 'dear' } }), stays)
    assert.deepEqual(at(given(null, [gateway, on('one', { costs: true }), on('two')])), gives('two'))
  })
}

test('a message for a model that the only account in the order lacks says so, and goes when the model is changed', async () => {
  const s = await modelBench({ laptop: [LUNA], desktop: [LUNA] }, { sources: [{ ...DEEPSEEK, agent: 'codex', name: 'My address' }] })
  const source = (await s.candidates()).find(({ label }) => label === 'My address')?.source ?? ''
  assert.equal(await s.save({ codex: [{ source, paid: { at: '2026-12-01T00:00:00.000Z', rev: 1 } }] }), 'applied')
  const run = await s.write(PICK)
  assert.deepEqual([run.state, run.queuedReason], ['queued', '“My address” doesn’t have GPT-6 Luna. Edit the message to choose another model.'])
  const other = await s.write({ agent: 'codex', model: 'big-model' }, 'other')
  assert.deepEqual([other.queuedReason, other.choice?.source], [null, source])
})
