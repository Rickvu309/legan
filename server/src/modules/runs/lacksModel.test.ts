import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { SourcePick, SourcePlace, SourceSetting } from '../../../../shared/index.ts'
import { AGENT_IDS, AGENTS } from '../../platform/agents/agentList.ts'
import { knowsModel } from './chosenModel.ts'
import { decide, type RuleAsk, type RuleFacts } from './rule.ts'
import { awayFromPage } from './editToChoose.ts'
import { saysWaiting } from './waits.ts'
import { ASTRA, LUNA, modelBench, ONE, PICK, TWO } from './testing/models.ts'

const REPO = 'repo'
const KINDS = ['chat', 'build'] as const

const gives = (source: string, chosen: string | null = 'asked') => ({ source, model: 'asked', chosen })

for (const agent of AGENT_IDS) {
  const place = (source: string, over: Partial<SourcePlace> = {}): SourcePlace => ({ source, own: source, agent, label: source, machine: 'laptop', machineName: 'Laptop', owner: 'me', state: 'ready', on: true, shares: false, costs: false, ...over })
  const gateway = place('gateway', { custom: { kind: 'key', model: 'own' } })
  const facts = (places: SourcePlace[], order?: string[]): RuleFacts => ({ places, computers: [{ id: 'laptop', name: 'Laptop', owner: 'me', state: 'ready', repositories: [REPO] }], home: 'laptop', starter: 'me', ...(order && { order: { [agent]: order.map(source => ({ source })) } }), rests: new Map() })
  const decided = (kind: typeof KINDS[number], given: RuleFacts, from: string, ask: Partial<RuleAsk>) => {
    const setting: SourceSetting = { agent, source: from, model: null }
    return decide({ kind, setting, pick: { agent, model: 'asked' } as SourcePick, repository: kind === 'build' ? REPO : null, free: true, ...ask }, given)
  }
  const told = (kind: typeof KINDS[number], given: RuleFacts, from: string, ask: Partial<RuleAsk> = {}) => {
    const found = decided(kind, given, from, ask)
    return 'refused' in found ? { refused: found.waits?.state ?? found.refused } : { source: found.source, model: found.model, chosen: found.bound?.model ?? null, ...(found.waits && { waits: found.waits.state, at: found.waits.name ?? null }) }
  }
  const pair = (models: string[]) => [place('one', { models: ['asked'] }), place('two', { models })]
  const reports = AGENTS[agent].models === 'reported'

  for (const kind of KINDS.filter(one => one === 'chat' || AGENTS[agent].can.builds)) {
    test(`${AGENTS[agent].name}, ${kind}: an account that lacks the chosen model is passed over, also when it is not at its limit`, () => {
      const places = [place('one', { models: ['other'] }), place('two', { models: ['asked'] })]
      assert.deepEqual(told(kind, facts(places, ['one', 'two']), 'one'), gives(reports ? 'two' : 'one'))
      assert.deepEqual(told(kind, facts(places, ['one', 'two']), 'one', { pick: { agent, model: 'asked', usualModel: true } }), gives('one', null))
      const lacks = !reports ? gives('one') : kind === 'build' ? { refused: 'no_model' } : { ...gives('one'), waits: 'no_model', at: null }
      assert.deepEqual(told(kind, facts(places), 'one'), lacks)
      assert.deepEqual(told(kind, facts(places, ['one', 'two']), 'one', { pick: { source: 'one', model: 'asked' } }), lacks)
    })

    test(`${AGENTS[agent].name}, ${kind}: a chosen model is not lost when the default is an own address with another model`, () => {
      assert.deepEqual(told(kind, facts([gateway, place('one', { models: ['asked'] })]), 'gateway'), gives('one'))
      assert.deepEqual(told(kind, facts([gateway, place('one', { models: ['asked'] })], ['gateway', 'one']), 'gateway'), gives('one'))
      const lacks = kind === 'build' ? { refused: 'no_model' } : { ...gives('gateway'), waits: 'no_model', at: 'gateway' }
      assert.deepEqual(told(kind, facts([gateway]), 'gateway'), lacks)
      for (const places of [[gateway], [gateway, place('one', { models: ['asked'] })]]) assert.deepEqual(told(kind, facts(places), 'gateway', { pick: { source: 'gateway', model: 'asked' } }), gives('gateway'))
      assert.deepEqual(told(kind, facts([place('gateway', { custom: { kind: 'key', model: null } })]), 'gateway'), gives('gateway'))
      assert.deepEqual(told(kind, facts([gateway]), 'gateway', { pick: { agent, model: 'asked', usualModel: true } }), { source: 'gateway', model: 'own', chosen: null })
    })
  }

  if (AGENTS[agent].can.builds) test(`${AGENTS[agent].name}: a build says that no other account has the model, also when it was sent with an account`, () => {
    const pick = { source: 'one', model: 'asked' }
    const said = (given: RuleFacts) => 'noneWith' in ((decided('build', given, 'one', { pick }) as { bound?: object }).bound ?? {})
    assert.equal(said(facts(pair(['other']), ['one', 'two'])), reports)
    assert.equal(said(facts(pair(['asked']), ['one', 'two'])), false)
    assert.equal(said(facts(pair(['other']), ['one'])), false)
    const unpaid = { ...facts([place('one', { models: ['asked'] }), place('two', { models: ['other'] }), place('key', { models: ['asked'], costs: true })], ['one', 'two', 'key']) }
    assert.equal(said(unpaid), false)
    assert.equal(said(facts(pair(['other']))), false)
  })

  test(`${AGENTS[agent].name}: a full model name is known where the program takes any model of its maker`, () => {
    const begins = AGENTS[agent].modelsBegin
    assert.equal(knowsModel(place('one'), 'another-maker-5'), false)
    if (begins) assert.deepEqual([knowsModel(place('one'), `${begins}opus-5-6`), knowsModel(gateway, `${begins}opus-5-6`)], [true, false])
  })
}

test('a reply with a model that only the next account has goes there at once, and the next message stays there', async () => {
  const s = await modelBench({ laptop: [ASTRA], desktop: [LUNA] })
  await s.finish((await s.write({ agent: 'codex', model: ASTRA })).id)
  const reply = await s.write(PICK)
  assert.deepEqual([reply.choice?.source, reply.requestedModel, reply.queuedCause], [TWO, LUNA, null])
  assert.equal((await s.finish(reply.id))?.job.model, LUNA)
  const next = await s.write(null)
  assert.deepEqual([next.choice?.source, next.requestedModel, next.choice?.modelChosen], [TWO, LUNA, true])
})

test('an account that the person picked by hand is not passed over', async () => {
  const s = await modelBench({ laptop: [ASTRA], desktop: [LUNA] })
  const run = await s.write({ source: ONE, pickedAccount: true, model: LUNA })
  assert.deepEqual([run.choice?.source, run.queuedCause], [ONE, 'chosen_not_ready'])
})

test('away from the page, the reason says where the model can be changed', () => {
  const { text } = saysWaiting({ state: 'rests', computer: null, model: 'GPT-6 Luna' }, { kind: 'message', agent: 'codex', source: null, computers: [] })
  assert.match(text, /Edit the message to choose another model\.$/)
  assert.match(awayFromPage(text), /^No other account in your order has GPT-6 Luna\..* To choose another model, open this chat in Legan and edit the message\.$/)
  const lacks = { state: 'no_model', computer: 'Laptop', model: 'GPT-6 Luna' } as const
  const away = (more: { paid?: string; unpaid?: string }) => awayFromPage(saysWaiting({ ...lacks, ...more }, { kind: 'message', agent: 'codex', source: null, computers: [] }).text)
  const lead = 'The Codex account on “Laptop” doesn’t have GPT-6 Luna.'
  assert.equal(away({}), `${lead} To choose another model, open this chat in Legan and edit the message.`)
  assert.equal(away({ paid: 'API key' }), `${lead} “API key” has it, but can cost money for each use. To send this to “API key” or choose another model, open this chat in Legan.`)
  assert.equal(away({ unpaid: 'API key' }), `${lead} “API key” in your order has it, but you haven’t said yes to its cost. Say yes to it in your order, and the work begins. To choose another model, open this chat in Legan and edit the message.`)
})
