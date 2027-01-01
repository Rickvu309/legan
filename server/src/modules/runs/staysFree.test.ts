import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { SourceAnswer, SourcePick, SourcePlace, WorkKind } from '../../../../shared/index.ts'
import { AGENT_IDS, AGENTS, can } from '../../platform/agents/agentList.ts'
import { decide, type RuleFacts } from './rule.ts'
import { ASTRA, LUNA, ONE } from './testing/models.ts'
import { orderBench } from './testing/order.ts'
import { account, AGENTS as REPORTED, MARK } from './testing/router.ts'

for (const agent of AGENT_IDS.filter(id => AGENTS[id].models === 'reported')) {
  const place = (source: string, models: string[], over: Partial<SourcePlace> = {}): SourcePlace => ({ source, own: source, agent, label: source, machine: source, machineName: source, owner: 'me', state: 'ready', on: true, shares: false, costs: false, models, ...over })
  const at = (places: SourcePlace[], { home = null, pick = { agent, model: 'asked' }, kind = 'chat' }: { home?: string | null; pick?: SourcePick | null; kind?: WorkKind } = {}) => {
    const facts: RuleFacts = { starter: 'me', home, places, rests: new Map(), computers: places.map(({ machine }) => ({ id: machine, name: machine, owner: 'me', state: 'ready', repositories: [] })) }
    const found = decide({ kind, setting: { agent, source: null, model: null }, pick }, facts)
    return 'refused' in found ? { refused: found.refused, waits: found.waits?.state ?? null, paid: found.waits?.paid } : { source: found.source, waits: found.waits?.state ?? null, paid: found.waits?.paid }
  }
  const plan = place('plan', ['other'])
  const key = place('key', ['asked'], { costs: true })
  const waits = { source: 'plan', waits: 'no_model', paid: 'key' }

  test(`${AGENTS[agent].name}: a chosen model never turns a free choice into one that costs`, () => {
    assert.deepEqual(at([plan, key], { home: 'plan' }), waits)
    assert.deepEqual(at([plan, key]), waits)
    assert.deepEqual(at([plan, place('unsaid', ['asked'], { costs: undefined })], { home: 'plan' }), { ...waits, paid: 'unsaid' })
    assert.deepEqual(at([plan, place('key', [], { costs: true })], { home: 'plan' }), { ...waits, paid: undefined })
    assert.deepEqual(at([plan, { ...key, state: 'offline' }], { home: 'plan' }), { ...waits, paid: undefined })
    assert.deepEqual(at([plan, place('dear', ['other'], { costs: true }), key], { home: 'plan' }), waits)
    assert.deepEqual(at([plan, key, place('second', ['asked'])], { home: 'plan' }), { source: 'second', waits: null, paid: undefined })
    assert.deepEqual(at([plan, place('second', ['other']), key]), { ...waits, source: 'plan' })
    if (can(agent, 'builds')) assert.deepEqual(at([plan, key], { home: 'plan', kind: 'build' }), { refused: 'cannot_start', waits: 'no_model', paid: 'key' })
  })

  const named = (over: Partial<SourcePlace>) => at([plan, { ...key, ...over }], { home: 'plan', pick: { source: 'plan', model: 'asked' } }).paid

  test(`${AGENTS[agent].name}: only an own account that is ready, costs money and lists the model is named as the one that can cost`, () => {
    assert.equal(named({}), 'key')
    const shared: NonNullable<SourcePlace['audience']> = { kind: 'workspace', workspace: 'mira', team: null, roles: { mira: 'Owner', me: 'Member' } }
    for (const over of [{ owner: 'mira', audience: shared, credential: 'key' }, { hub: 'Mine', custom: { kind: 'key', model: 'asked' } }, { guest: true }, { on: false }, { state: 'expired' }, { costs: false }, { models: [] }] as Partial<SourcePlace>[]) assert.equal(named(over), undefined, JSON.stringify(over))
  })

  test(`${AGENTS[agent].name}: nothing changes when the account that costs is the usual one, or is picked by hand`, () => {
    const goes = { source: 'key', waits: null, paid: undefined }
    assert.deepEqual(at([plan, key], { home: 'key' }), goes)
    assert.deepEqual(at([key]), goes)
    assert.deepEqual(at([place('dear', ['other'], { costs: true }), key], { home: 'dear' }), goes)
    assert.deepEqual(at([plan, place('dear', ['other'], { costs: true }), key], { home: 'dear' }), goes)
    assert.deepEqual(at([place('dear', ['other'], { costs: true }), key]), goes)
    assert.deepEqual(at([plan, key], { home: 'plan', pick: { source: 'key', model: 'asked', pickedAccount: true } }), goes)
    for (const pick of [null, { agent, model: 'asked', usualModel: true }]) assert.deepEqual(at([plan, key], { home: 'plan', pick }), { source: 'plan', waits: null, paid: undefined })
  })
}

const reports = (models: string[]) => [REPORTED[0], { ...REPORTED[1], model: null, models }]

test('a message and a build for a model that only a key has wait or are refused at the press, and a send to the key starts', async () => {
  const s = await orderBench()
  for (let round = 0; round < 2; round++) {
    await s.poll(s.laptop, [account('codex', MARK, { label: 'plan@example.com', plan: 'plus' })], [], reports([ASTRA]))
    await s.poll(s.desktop, [account('codex', null, { method: 'apikey', fingerprint: 'b'.repeat(64), label: 'API key' })], [], reports([LUNA, ASTRA]))
  }
  await s.send({}, { more: { agent: 'codex', models: {}, machine: s.laptop.machineId } })
  const write = async (sessionId: string, pick: SourcePick) => {
    const run = await s.start({ sessionId, pick, chosen: 'by the person in the app' })
    await s.settled()
    return s.run(run.id)
  }
  const { source: key = '', label = '' } = (await s.candidates()).find(({ agent, costs }) => agent === 'codex' && costs) ?? {}
  const waits = await write('one', { agent: 'codex', model: LUNA, usualModel: false })
  assert.deepEqual([waits.state, waits.choice?.source, waits.queuedReason], ['queued', ONE, `The Codex account on “Laptop” doesn’t have GPT-6 Luna. “${label}” has it, but can cost money for each use. Send this to “${label}”, or edit the message to choose another model.`])
  const { body } = await s.post('/api/runs/resolve', { kind: 'build', pick: { agent: 'codex', model: LUNA, usualModel: false } })
  const build = body as unknown as SourceAnswer
  assert.ok(build.refused?.text.endsWith(`doesn’t have GPT-6 Luna. “${label}” has it, but can cost money for each use. Choose another model or another account.`), build.refused?.text)
  const sent = await write('two', { source: key, model: LUNA, pickedAccount: true })
  assert.deepEqual([sent.choice?.source, sent.queuedReason, sent.requestedModel], [key, null, LUNA])
})
