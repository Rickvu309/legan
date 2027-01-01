import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { SourcePick, SourcePlace, SourceSetting } from '../../../../shared/index.ts'
import { AGENT_IDS, AGENTS } from '../../platform/agents/agentList.ts'
import { decide, type RuleAsk, type RuleFacts } from './rule.ts'
import { LUNA, modelBench, PICK } from './testing/models.ts'
import { DEEPSEEK } from './testing/order.ts'

const gives = (source: string, chosen: string | null = 'asked') => ({ source, model: 'asked', chosen })

for (const agent of AGENT_IDS) {
  const place = (source: string, over: Partial<SourcePlace> = {}): SourcePlace => ({ source, own: source, agent, label: source, machine: 'laptop', machineName: 'Laptop', owner: 'me', state: 'ready', on: true, shares: false, costs: false, ...over })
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
    for (const over of [{ costs: true }, { guest: true, hub: 'Mira' }, { owner: 'mira' }, { on: false }] as Partial<SourcePlace>[]) assert.deepEqual(at(facts([gateway, place('one', { models: ['asked'], ...over })])), stays, JSON.stringify(over))
    const paid = place('paid', { models: ['asked'], costs: true })
    assert.deepEqual(at(facts([gateway, paid, place('one', { models: ['asked'] })])), gives('one'))
    assert.deepEqual(at(facts([gateway, paid], ['gateway', 'paid'])), stays)
    assert.deepEqual(at({ ...facts([gateway, paid]), order: { [agent]: [{ source: 'gateway' }, { source: 'paid', paid: { at: '2026-12-01T00:00:00.000Z' } }] } } as RuleFacts), gives('paid'))
    assert.deepEqual(at(facts([gateway, place('one', { models: ['asked'] })], ['gateway'])), stays)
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
