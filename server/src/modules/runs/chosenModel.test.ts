import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { SourcePick, SourcePlace, WorkSpec } from '../../../../shared/index.ts'
import type { MachineId } from '../../platform/index.ts'
import { AGENT_IDS, AGENTS, can } from '../../platform/agents/agentList.ts'
import { follow, nextAfter } from './accountOrder.ts'
import { modelLabel, namedModel } from './chosenModel.ts'
import { decide, type RuleAsk, type RuleFacts } from './rule.ts'
import { ASTRA, LUNA, modelBench, ONE, PICK, THREE, TWO } from './testing/models.ts'
import { DEEPSEEK } from './testing/order.ts'
import { REPO } from './testing/router.ts'

const UNTIL = '2027-01-01T12:00:00.000Z'

type Next = { name: string; place: Partial<SourcePlace>; runs: (reports: boolean) => boolean }

const NEXT: readonly Next[] = [
  { name: 'its computer lists the model', place: { models: ['other', 'asked'] }, runs: () => true },
  { name: 'its computer lists other models', place: { models: ['other'] }, runs: reports => !reports },
  { name: 'its computer reported no list', place: {}, runs: () => true },
  { name: 'an own address with the model', place: { custom: { kind: 'key', model: 'asked' } as SourcePlace['custom'] }, runs: () => true },
  { name: 'an own address with another model', place: { custom: { kind: 'key', model: 'other' } as SourcePlace['custom'] }, runs: () => false },
  { name: 'an own address that names no model', place: { custom: { kind: 'key', model: null } as SourcePlace['custom'] }, runs: () => true },
]

for (const agent of AGENT_IDS) {
  const place = (source: string, over: Partial<SourcePlace> = {}): SourcePlace => ({ source, own: source, agent, label: source, machine: `${source}-computer`, machineName: source, owner: 'me', state: 'ready', on: true, shares: false, costs: false, models: ['asked'], ...over } as SourcePlace)
  const facts = (next: Partial<SourcePlace>, rests: readonly string[] = ['first']): RuleFacts => ({
    starter: 'me', home: null, places: [place('first'), place('next', next)], computers: ['first', 'next'].map(name => ({ id: `${name}-computer`, name, owner: 'me', state: 'ready', repositories: ['repo'] })),
    order: { [agent]: [{ source: 'first' }, { source: 'next' }] }, rests: new Map(rests.map(source => [source, UNTIL])),
  } as RuleFacts)
  const setting = { agent, source: 'first', model: null }
  const ways: Record<string, RuleAsk> = {
    'a new message': { kind: 'chat', setting, pick: { agent, model: 'asked' } },
    'the message after it': { kind: 'chat', setting, free: true, earlier: { agent, source: 'first', model: 'asked', modelChosen: true, machine: 'first-computer' } },
    ...(can(agent, 'builds') && { 'a build': { kind: 'build', setting, repository: 'repo', pick: { agent, model: 'asked' } } as const }),
  }
  for (const { name, place: over, runs } of NEXT) for (const [way, ask] of Object.entries(ways)) {
    const goes = runs(AGENTS[agent].models === 'reported')
    test(`${AGENTS[agent].name}, ${way}, the first account rests and the next is ${name}: it ${goes ? 'goes there' : 'stays'} with its model`, () => {
      const found = decide(ask, facts(over))
      assert.ok(!('refused' in found), JSON.stringify(found))
      assert.deepEqual([found.source, found.model, found.bound?.model], [goes ? 'next' : 'first', 'asked', 'asked'])
      if (!goes && way !== 'a build') assert.deepEqual(found.waits, { state: 'rests', computer: null, until: UNTIL, model: 'asked' })
    })
  }
  test(`${AGENTS[agent].name}: a model that nobody chose moves as before`, () => {
    for (const ask of [{ ...ways['a new message']!, pick: { agent, model: 'asked', usualModel: true as const } }, { ...ways['a new message']!, pick: null, setting: { ...setting, model: 'asked' } }, { ...ways['the message after it']!, earlier: { agent, source: 'first', model: 'asked', machine: null } }]) {
      const found = decide(ask, facts({ models: ['other'] }))
      assert.ok(!('refused' in found))
      assert.deepEqual([found.source, found.model, found.bound?.model, found.waits], ['next', 'asked', undefined, null])
    }
  })
  test(`${AGENTS[agent].name}: after a limit the next account that is offered has the chosen model`, () => {
    assert.deepEqual(NEXT.map(({ place: over }) => nextAfter(agent, { source: 'first' }, facts(over), { model: 'asked' })?.source ?? null), NEXT.map(({ runs }) => (runs(AGENTS[agent].models === 'reported') ? 'next' : null)))
  })
  test(`${AGENTS[agent].name}: a place at a hub keeps the chosen model, whatever its computer lists`, () => {
    const all = { places: [], named: [place('first'), place('next', { hub: 'hub', account: 'one', models: ['other'], custom: { kind: 'key', model: null } } as Partial<SourcePlace>)], starter: 'me', order: { [agent]: [{ source: 'next', account: 'one' }] } }
    assert.equal(follow(agent, { source: null }, all, { model: 'asked' })?.place.source, 'next')
  })
}

test('the own default of a program is not a chosen model', () => {
  assert.deepEqual([namedModel({ model: 'default' }), namedModel({ model: null }), namedModel({}), namedModel({ model: 'opus', usualModel: true }), namedModel({ model: 'opus' })], [undefined, undefined, undefined, undefined, 'opus'])
})

test('a model of Codex is called what the page calls it, and every other by its own name', () => {
  assert.deepEqual([modelLabel(LUNA), modelLabel('gpt-5-2025-08-07'), modelLabel('mine'), modelLabel('opus'), modelLabel('grok-4')], ['GPT-6 Luna', 'GPT-5', 'mine', 'Opus', 'grok-4'])
})

test('a message waits at its limit when no other account has its model, and says so with the time', async () => {
  const s = await modelBench({ laptop: [ASTRA, LUNA], desktop: [ASTRA] })
  await s.finish((await s.write(PICK)).id)
  await s.limited(s.laptop)
  const run = await s.write(null)
  assert.deepEqual([run.state, run.choice?.source, run.requestedModel, run.queuedCause], ['queued', ONE, LUNA, 'plan_limit'])
  assert.equal(run.queuedReason, 'No other account in your order has GPT-6 Luna. The work begins when this account is back from its limit. Edit the message to choose another model.')
  assert.equal(run.choice?.order?.without, 'GPT-6 Luna')
  assert.ok(run.choice?.order?.until)
  assert.equal(await s.jobOf(run.id), null)
  s.platform.clock.advance(4 * 60 * 60_000)
  await s.settled()
  const given = await s.jobOf(run.id)
  assert.deepEqual([given?.on.machineId, given?.job.model], [s.laptop.machineId, LUNA])
})

test('a message goes past the account without its model to the next one that has it', async () => {
  const s = await modelBench({ laptop: [ASTRA, LUNA], desktop: [ASTRA], studio: [LUNA] })
  await s.limited(s.laptop)
  const run = await s.write(PICK)
  assert.deepEqual([run.choice?.source, run.requestedModel], [THREE, LUNA])
  const given = await s.jobOf(run.id)
  assert.deepEqual([given?.on.machineId, given?.job.model], [s.studio?.machineId, LUNA])
})

test('when several accounts have the model and all rest, the reason speaks of them', async () => {
  const s = await modelBench({ laptop: [LUNA], desktop: [ASTRA], studio: [LUNA] })
  await s.limited(s.laptop, s.studio!)
  assert.match((await s.write(PICK)).queuedReason ?? '', /^Every account in your order with GPT-6 Luna has reached its limit\. The work begins when the first one is back\./)
})

test('the name of the model goes along to an account whose computer reported no list', async () => {
  const s = await modelBench({ laptop: [LUNA], desktop: null })
  await s.limited(s.laptop)
  const run = await s.write(PICK)
  const given = await s.jobOf(run.id)
  assert.deepEqual([run.choice?.source, given?.job.model], [TWO, LUNA])
})

test('a model from the settings is no choice, and the next account works with its own default', async () => {
  const s = await modelBench({ laptop: [LUNA], desktop: [ASTRA] })
  await s.limited(s.laptop)
  const run = await s.write({ ...PICK, usualModel: true })
  const given = await s.jobOf(run.id)
  assert.deepEqual([run.choice?.source, given?.job.model], [TWO, null])
})

test('the computer with the model takes the work when the same account is on two', async () => {
  const s = await modelBench({ laptop: [ASTRA], desktop: [LUNA] }, { same: true })
  const given = await s.jobOf((await s.write(PICK)).id)
  assert.deepEqual([given?.on.machineId, given?.job.model], [s.desktop.machineId, LUNA])
})

test('a computer that stops listing the model does not get the message, which waits once with its reason and goes when the model is back', async () => {
  const s = await modelBench({ laptop: [LUNA], desktop: [ASTRA] })
  const run = await s.write(PICK)
  assert.equal(run.queuedReason, null)
  s.reportsNow(s.laptop, [ASTRA])
  for (let i = 0; i < 4; i++) assert.equal(await s.jobOf(run.id), null)
  await s.settled()
  const waiting = await s.run(run.id)
  assert.deepEqual([waiting.state, waiting.queuedCause, waiting.queuedReason], ['queued', 'chosen_not_ready', 'The Codex account on “Laptop” doesn’t have GPT-6 Luna. Edit the message to choose another model.'])
  const { rows: [before] } = await s.platform.db.query<{ rev: number }>('select rev from runs_runs where id = $1', [run.id])
  for (let i = 0; i < 3; i++) { await s.jobOf(run.id); await s.settled() }
  const { rows: [after] } = await s.platform.db.query<{ rev: number }>('select rev from runs_runs where id = $1', [run.id])
  assert.deepEqual(after, before)
  s.reportsNow(s.laptop, [LUNA])
  const given = await s.jobOf(run.id)
  assert.deepEqual([given?.on.machineId, given?.job.model], [s.laptop.machineId, LUNA])
})

test('a waiting message from before this rule goes on as it did', async () => {
  const s = await modelBench({ laptop: [LUNA], desktop: [ASTRA] })
  const run = await s.write(PICK)
  await s.platform.db.query(`update runs_runs set bound = bound - 'model' where id = $1`, [run.id])
  await s.limited(s.laptop)
  await s.settled()
  const given = await s.jobOf(run.id)
  assert.deepEqual([given?.on.machineId, given?.job.model], [s.desktop.machineId, null])
})

test('a move by hand to an account without the model is refused, and nothing changes', async () => {
  const s = await modelBench({ laptop: [LUNA], desktop: [ASTRA] })
  await s.limited(s.laptop)
  const before = await s.write(PICK)
  const answer = await s.post(`/api/runs/${before.id}/rerun`, { pick: { source: TWO, pickedAccount: true }, ifWaiting: true })
  assert.deepEqual([answer.status, answer.body.error?.message], [409, 'The Codex account on “Desktop” doesn’t have GPT-6 Luna. Choose another model or another account.'])
  assert.deepEqual(await s.run(before.id), before)
  const named = await s.post(`/api/runs/${before.id}/rerun`, { pick: { source: TWO, pickedAccount: true, model: ASTRA }, ifWaiting: true })
  assert.deepEqual([named.status, named.body.run.choice?.source, named.body.run.requestedModel], [200, TWO, ASTRA])
})

test('after a limit the page does not hear that no other account has the model when one in the order only lacks a yes', async () => {
  const sources = [{ ...DEEPSEEK, agent: 'codex', model: LUNA }]
  const s = await modelBench({ laptop: [LUNA], desktop: [ASTRA] }, { sources })
  const source = (await s.candidates()).find(({ label }) => label === DEEPSEEK.name)?.source ?? ''
  const paid = { at: '2026-12-01T00:00:00.000Z', rev: DEEPSEEK.rev }
  assert.equal(await s.save({ codex: [{ source: ONE }, { source: TWO }, { source, paid }] }), 'applied')
  sources[0]!.rev = DEEPSEEK.rev + 1
  await s.limited(s.laptop)
  await s.write(PICK)
  const answer = await s.runs.resolve(s.person.accountId, { kind: 'chat', sessionId: 'talk', pick: null }, { person: s.person.accountId })
  assert.deepEqual([answer.next, answer.noneWith], [undefined, undefined])
})

test('after a limit the page is offered no account without the model, and hears which model that is, and the message moves once the model is there', async () => {
  const s = await modelBench({ laptop: [LUNA], desktop: [ASTRA] })
  await s.limited(s.laptop)
  const waits = await s.write(PICK)
  const ask = async () => s.runs.resolve(s.person.accountId, { kind: 'chat', sessionId: 'talk', pick: null }, { person: s.person.accountId })
  const none = await ask()
  assert.deepEqual([none.next, none.noneWith], [undefined, 'GPT-6 Luna'])
  s.reportsNow(s.desktop, [LUNA])
  await s.codexBeat(s.desktop)
  await s.settled()
  const moved = await s.run(waits.id)
  assert.deepEqual([moved.choice?.source, moved.requestedModel, (await ask()).noneWith], [TWO, LUNA, undefined])
})

test('a waiting message that is edited to another model moves on to the next account at once', async () => {
  const s = await modelBench({ laptop: [ASTRA, LUNA], desktop: [ASTRA] })
  await s.finish((await s.write(PICK)).id)
  await s.limited(s.laptop)
  const waits = await s.write(null)
  assert.equal(waits.queuedCause, 'plan_limit')
  await s.runs.stop(s.person.accountId, waits.id)
  const run = await s.write({ agent: 'codex', model: ASTRA })
  const given = await s.jobOf(run.id)
  assert.deepEqual([(await s.run(waits.id)).state, (await s.run(run.id)).choice?.source, given?.on.machineId, given?.job.model], ['stopped', TWO, s.desktop.machineId, ASTRA])
})

test('a build stays at its limit when no other account has its model, keeps the reason, and does not tell its computer', async () => {
  const s = await modelBench({ laptop: [LUNA], desktop: [ASTRA] })
  await s.limited(s.laptop)
  const build = async (n: number, pick: SourcePick) => {
    const sessionId = `wo-${n}`
    const { chosen } = await s.platform.db.tx(async tx => (await s.runs.holdBuilds(tx, s.person.accountId, s.person.accountId, [sessionId], async () => [{ sessionId, repository: REPO, pick }])).resolve({ sessionId, repository: REPO, pick }))
    assert.ok(chosen?.machine && chosen.account)
    const work: WorkSpec = { action: 'build', order: `wor_${n}`, key: `WO-${n}`, attempt: 1, title: 'x', repository: REPO, branch: `legan/wo-${n}`, from: null, account: chosen.account, proxy: null }
    return s.run((await s.start({ sessionId, prompt: 'Build it.', machineId: chosen.machine as MachineId, work, pick })).id)
  }
  const stays = await build(1, PICK)
  assert.partialDeepStrictEqual(stays, { choice: { source: ONE, noneWith: 'GPT-6 Luna' } })
  const given = await s.jobOf(stays.id)
  assert.ok(given?.job.work && !('noneWith' in given.job.work))
  const goes = await build(2, { agent: 'codex', model: ASTRA })
  assert.deepEqual([goes.choice?.source, goes.choice?.noneWith], [TWO, 'GPT-6 Astra'])
})
