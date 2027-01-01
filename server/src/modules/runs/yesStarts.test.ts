import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { SourceComputer, SourcePlace } from '../../../../shared/index.ts'
import { decide, mayMove, placedAgain, type RuleAsk, type RuleFacts } from './rule.ts'
import { ASTRA, LUNA, modelBench, PICK } from './testing/models.ts'
import { DEEPSEEK } from './testing/order.ts'

const PAID = '2026-12-01T00:00:00.000Z'

test('a message that no account was picked for starts when the person says yes to the account that its text names', async () => {
  const sources = [{ ...DEEPSEEK, agent: 'codex', model: LUNA }]
  const s = await modelBench({ laptop: [ASTRA], desktop: [ASTRA] }, { sources })
  const source = (await s.candidates()).find(({ label }) => label === DEEPSEEK.name)?.source ?? ''
  const order = (rev: number) => s.save({ codex: [{ source, paid: { at: PAID, rev } }] })
  assert.equal(await order(1), 'applied')
  sources[0]!.rev = 2
  await s.codexBeat(s.laptop)
  const first = await s.write(PICK)
  const named = /doesn’t have GPT-6 Luna\. “DeepSeek” in your order has it, but you haven’t said yes to its cost\. Say yes to it in your order, and the work begins/
  assert.match(first.queuedReason ?? '', named)
  assert.equal(await s.jobOf(first.id), null)
  await s.settled()
  const later = await s.run(first.id)
  assert.match(later.queuedReason ?? '', named)
  assert.notEqual(later.choice?.source, source)
  assert.equal(await order(2), 'applied')
  await s.settled()
  const given = await s.jobOf(first.id)
  assert.deepEqual([given?.on.machineId, given?.job.model], [s.laptop.machineId, LUNA])
  const { choice, queuedReason } = await s.run(first.id)
  assert.deepEqual([choice?.source, queuedReason], [source, null])
})

const place = (source: string, over: Partial<SourcePlace> = {}): SourcePlace => ({ source, own: source, agent: 'codex', label: source, machine: source, machineName: source, owner: 'me', state: 'ready', on: true, shares: false, costs: false, models: ['other'], ...over })
const COSTS = place('costs', { costs: true, models: ['asked'] })
const factsOf = (places: SourcePlace[], order: string[], yes: string[] = []): RuleFacts => ({
  starter: 'me', home: 'plan', places, rests: new Map(), computers: places.map(({ machine }): SourceComputer => ({ id: machine, name: machine, owner: 'me', state: 'ready', repositories: [] })),
  order: { codex: order.map(source => ({ source, ...(yes.includes(source) && { paid: { at: PAID } }) })) },
})

function sent(ask: RuleAsk, facts: RuleFacts) {
  const found = decide(ask, facts)
  assert.ok(!('refused' in found) && found.bound)
  const { bound, picked, model, reason } = found
  return { found, again: (given: RuleFacts) => placedAgain(ask.kind, { bound, picked }, model, given, { moves: mayMove(ask.kind, bound, reason), anew: () => ask.setting }) }
}

test('an account is not named when its yes starts a new message, but not the one that waits at the default account', () => {
  const ask: RuleAsk = { kind: 'chat', setting: { agent: 'codex', source: 'plan', model: null }, pick: { agent: 'codex', model: 'asked' }, earlier: { source: 'costs', agent: 'codex', model: 'other', machine: 'costs' } }
  const places = [COSTS, place('plan')]
  const { found, again } = sent(ask, factsOf(places, ['costs']))
  const yes = factsOf(places, ['costs'], ['costs'])
  assert.deepEqual([found.source, found.waits], ['plan', { state: 'no_model', computer: 'plan', model: 'asked' }])
  assert.equal(again(yes).waits?.state, 'no_model')
  assert.equal(decide(ask, yes).waits, null)
})

test('a message that waits at a free choice stays there unless its account lacks the model and the order has one with it', () => {
  const ask: RuleAsk = { kind: 'chat', setting: { agent: 'codex', source: null, model: null }, pick: { agent: 'codex', model: 'asked' } }
  const plan = place('plan')
  const has = place('plan', { models: ['asked'] })
  const second = place('second', { models: ['asked'] })
  const third = place('third')
  const later = (places: SourcePlace[], from: SourcePlace, ordered: string[], by = ask) => {
    const { source, waits } = sent(by, factsOf([from, COSTS], ['costs'])).again(factsOf(places, ordered, ordered))
    return [source, waits?.state ?? null]
  }
  assert.deepEqual(later([plan, COSTS], plan, ['costs']), ['costs', null])
  assert.deepEqual(later([plan, second, COSTS], plan, ['second', 'costs']), ['second', null])
  assert.deepEqual(later([plan, third, COSTS], plan, ['third']), ['plan', 'no_model'])
  assert.deepEqual(later([has, second, COSTS], has, ['second', 'costs']), ['plan', null])
  assert.deepEqual(later([plan, COSTS], plan, ['costs'], { ...ask, pick: { source: 'plan', model: 'asked', pickedAccount: true } }), ['plan', 'no_model'])
})
