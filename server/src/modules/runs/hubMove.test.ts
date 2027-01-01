import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { OrderEntry } from '../../../../shared/index.ts'
import { createHubMoving } from './hubMove.ts'
import type { StartInput } from './index.ts'
import { DOCUMENT, key, moveBench, report } from './testing/hubMove.ts'
import { HOME, HOME_LABEL, PAID, WORK, WORK_LABEL } from './testing/order.ts'
import { account } from './testing/router.ts'

const facts = (list: readonly OrderEntry[]) => list.map(({ source, account: id, paid }) => [source, id, paid])

test('one waiting job starts on the new hub without a press, whether the old hub is on or off', async () => {
  for (const oldIs of ['on', 'off'] as const) {
    const s = await moveBench({ desktopHas: [key('old-1', 'DeepSeek')] })
    await s.set({ routes: { document: { agent: 'claude', source: s.DESK, model: null } } })
    if (oldIs === 'off') {
      s.on.desktop.asleep = true
      s.platform.clock.advance(2 * 60_000)
      await s.go(1)
    } else s.on.laptop.asleep = true
    const run = await s.start({ ...DOCUMENT, pick: { source: s.DESK } })
    await s.go(2)
    assert.equal((await s.why(run.id))[0], 'queued')
    await s.move()
    delete s.on.laptop.asleep
    const given = oldIs === 'off' ? await s.go(8) : await (async () => {
      const first = await s.beat('laptop')
      return [...first.map(spec => ({ on: 'laptop', spec })), ...await s.go(8)]
    })()
    assert.deepEqual([oldIs, given.map(({ on, spec }) => [on, spec.id])], [oldIs, [['laptop', run.id]]])
    if (oldIs === 'off') assert.deepEqual([given[0]?.spec.hub?.name, (await s.bound(run.id))?.source], ['Studio', s.STUDIO])
    assert.equal(await s.documentSource(), s.STUDIO)
  }
})

test('settings, the order with its pairs and their yes, and a conversation’s next message follow; an ended job keeps its hub', async () => {
  const s = await moveBench({ laptop: [account('claude', WORK.split('/')[2]!, { label: WORK_LABEL })] })
  const order: OrderEntry[] = [{ source: WORK }, { source: s.DESK, account: 'old-1', paid: { at: PAID } }, { source: s.DESK, account: 'old-2' }]
  await s.set({ order: { claude: order }, routes: { document: { agent: 'claude', source: s.DESK, model: 'opus' }, chat: { agent: 'claude', source: WORK, model: null } } })
  const first = await s.start({ sessionId: 'ses-a', pick: { source: s.DESK, pickedAccount: true } })
  const [given] = await s.beat('laptop')
  assert.equal(given?.hub?.name, 'Desktop')
  await s.ends('laptop', first.id, given.leaseToken)
  await s.move({ accounts: { 'old-1': { to: 'new-1', paid: true }, claude: { to: 'new-1', paid: true } } })
  const at = (await s.plan())?.from?.accounts['old-1']?.paid?.at
  assert.ok(at && at !== PAID)
  await s.go(6)
  assert.deepEqual((await s.plan())?.from?.missing.map(({ account: id, by }) => [id, by]), [['old-2', ['order']]])
  assert.deepEqual([(await s.stored())?.['order'], !!s.on.desktop.report], [{ claude: order }, true], 'nobody changes over while the order names an account that the new hub lacks')
  const { records } = await s.records.snapshot(s.person.accountId, s.person.accountId)
  await s.ask('POST', `/hub-plan/${records.find(({ collection, deleted }) => collection === 'hubPlans' && !deleted)?.id}/now`)
  await s.go(6)
  const now = await s.stored() as { order: { claude: OrderEntry[] }; routes: object }
  assert.deepEqual(now.order.claude, [{ source: WORK }, { source: s.STUDIO, account: 'new-1', paid: { at } }, { source: s.DESK, account: 'old-2' }])
  assert.deepEqual(now.routes, { document: { agent: 'claude', source: s.STUDIO, model: 'opus' }, chat: { agent: 'claude', source: WORK, model: null } })
  assert.equal((await s.bound(first.id))?.source, s.DESK)
  const next = await s.start({ sessionId: 'ses-a', pick: { agent: 'claude' } })
  const [spec] = await s.beat('laptop')
  assert.deepEqual([spec?.id, spec?.hub?.name], [next.id, 'Studio'])
})

test('a job that names one account of the old hub waits for its pair, and never gets an account of the same name by itself', async () => {
  const s = await moveBench()
  const run = await s.start({ ...DOCUMENT, pick: { source: s.DESK, account: 'old-1' } as StartInput['pick'] })
  s.sleeps('desktop')
  await s.move()
  assert.deepEqual(await s.go(6), [])
  assert.partialDeepStrictEqual((await s.plan())?.from?.missing, [{ kind: 'account', account: 'old-1', label: 'DeepSeek', by: ['waiting'] }])
  await s.move({ accounts: { 'old-1': { to: 'new-1', paid: true } } })
  const given = await s.go(6)
  assert.deepEqual(given.map(({ spec }) => [spec.id, spec.hub?.name, spec.hub?.account]), [[run.id, 'Studio', 'new-1']])
})

test('work with a subscription that both computers are signed in to starts on the new one by itself; work sent to the old computer itself waits there', async () => {
  const home = account('claude', HOME.split('/')[2]!, { label: HOME_LABEL })
  const s = await moveBench({ desktopIn: [home], studioIn: [home] })
  s.sleeps('desktop')
  await s.beat('laptop')
  const [free, sent] = [await s.start({ ...DOCUMENT, pick: { source: HOME } }), await s.start({ documentId: 'doc-2', pick: { source: HOME, machine: s.desktop.machineId } })]
  await s.move()
  const given = await s.go(8)
  assert.deepEqual(given.map(({ on, spec }) => [on, spec.id]), [['studio', free.id]])
  assert.equal((await s.why(sent.id))[0], 'queued')
  assert.deepEqual((await s.plan())?.from?.missing, [])
})

test('a waiting job whose sign-in is only on the old computer is named and holds the end, not the change-over', async () => {
  const s = await moveBench({ desktopIn: [account('claude', HOME.split('/')[2]!, { label: HOME_LABEL })] })
  s.sleeps('desktop')
  await s.beat('laptop')
  await s.start({ ...DOCUMENT, pick: { source: HOME } })
  await s.move()
  await s.go(6)
  const plan = await s.plan()
  assert.deepEqual([plan?.computers.map(({ state }) => state), plan?.from?.endedAt], [['joined'], null])
  assert.partialDeepStrictEqual(plan?.from?.missing, [{ kind: 'subscription', account: null, by: ['waiting'] }])
  assert.ok(!JSON.stringify(plan?.from?.missing).includes('/mark/'), 'the plan names a sign-in as people know it')
})

test('a running job through the old hub is named in the plan and keeps that hub on until it ends', async () => {
  const s = await moveBench()
  const run = await s.start({ ...DOCUMENT, pick: { source: s.DESK } })
  const [given] = await s.beat('laptop')
  await s.move()
  await s.go(6)
  assert.deepEqual([(await s.plan())?.computers.map(({ state }) => state), (await s.plan())?.from?.jobs, !!s.on.desktop.report], [['joined'], [run.id], true])
  await s.ends('laptop', run.id, given!.leaseToken)
  await s.go(5)
  assert.deepEqual([(await s.plan())?.from?.jobs, (await s.plan())?.from?.state, s.on.desktop.report], [[], 'off', null])
  assert.equal((await s.bound(run.id))?.source, s.DESK)
})

test('going back gives settings and the order back to the old hub, and leaves what named the new one before', async () => {
  const s = await moveBench({ desktopHas: [key('old-1', 'DeepSeek')] })
  const before = { order: { claude: [{ source: s.STUDIO, account: 'new-9', paid: { at: PAID } }, { source: s.DESK, account: 'old-1', paid: { at: PAID } }] }, routes: { document: { agent: 'claude' as const, source: s.DESK, model: null }, chat: { agent: 'claude' as const, source: s.STUDIO, model: null } } }
  await s.records.mutate(s.person.accountId, 'server:runs', [{ mutationId: 'runs:before', op: 'put', collection: 'settings', id: 'computer', data: { agent: 'claude', models: {}, ...before } }])
  await s.start({ ...DOCUMENT, pick: { source: s.DESK } })
  await s.beat('laptop')
  await s.move({ accounts: { 'old-1': { to: 'new-1', paid: true } } })
  await s.go(6)
  assert.equal(await s.documentSource(), s.STUDIO)
  const { records } = await s.records.snapshot(s.person.accountId, s.person.accountId)
  await s.ask('DELETE', `/hub-plan/${records.find(({ collection, deleted }) => collection === 'hubPlans' && !deleted)?.id}`)
  await s.go(8)
  const now = await s.stored()
  assert.deepEqual([now?.['routes'], now?.['order']], [before.routes, { claude: [before.order.claude[0], before.order.claude[1]] }])
  assert.ok(s.on.desktop.report && s.on.studio.report)
  assert.deepEqual((await s.plan())?.from?.accounts, { 'new-1': { to: 'old-1', paid: null } })
})

test('a job sent to a free model of the new hub never starts on a key that costs after "Stay"', async () => {
  const s = await moveBench({ desktopHas: [key('old-1', 'DeepSeek')], studioHas: [key('new-1', 'Local', 'local')] })
  await s.start({ ...DOCUMENT, pick: { source: s.DESK } })
  await s.beat('laptop')
  await s.move({ accounts: { 'old-1': { to: 'new-1' } } })
  await s.go(6)
  s.on.studio.asleep = true
  s.platform.clock.advance(2 * 60_000)
  await s.go(1)
  const sent = await s.start({ documentId: 'doc-9', pick: { source: s.STUDIO, account: 'new-1' } as StartInput['pick'] })
  await s.go(2)
  await s.ask('DELETE', `/hub-plan/${await s.planId()}`)
  const started = await s.go(10)
  assert.deepEqual([(await s.plan())?.from?.accounts, started.filter(({ spec }) => spec.id === sent.id).map(({ spec }) => spec.hub?.account)], [{ 'new-1': { to: 'old-1', paid: null } }, []])
})

test('a setting for a hub with only a free model does not open a key that costs on the new hub', async () => {
  const s = await moveBench({ desktopHas: [key('old-2', 'Local model', 'local')], studioHas: [key('new-1', 'DeepSeek')] })
  await s.set({ routes: { document: { agent: 'claude', source: s.DESK, model: null } } })
  s.sleeps('desktop')
  await s.start({ ...DOCUMENT, pick: { source: s.DESK } })
  const plan = await s.move()
  assert.deepEqual([(await s.go(8)).length, await s.documentSource() === s.DESK, plan.from?.missing.length], [0, true, 1])
})

for (const [name, desktopHas, studioKind, order, accounts] of [
  ['a key paired with a free model', [key('old-1', 'DeepSeek')], 'local', [['DESK', 'old-1']], { 'old-1': { to: 'new-1' } }],
  ['two accounts paired with one', [key('old-1', 'DeepSeek'), key('old-2', 'Qwen')], 'key', [['DESK', 'old-1'], ['DESK', 'old-2']], { 'old-1': { to: 'new-1', paid: true }, 'old-2': { to: 'new-1', paid: true } }],
  ['the other one was in the order before', [key('old-1', 'DeepSeek')], 'key', [['DESK', 'old-1'], ['STUDIO', 'new-1']], { 'old-1': { to: 'new-1', paid: true } }],
] as const) test(`there and back, the order of accounts is as it was: ${name}`, async () => {
  const s = await moveBench({ desktopHas: [...desktopHas], studioHas: [key('new-1', 'New', studioKind)] })
  const claude = order.map(([hub, id]) => ({ source: hub === 'DESK' ? s.DESK : s.STUDIO, account: id, paid: { at: PAID } }))
  await s.records.mutate(s.person.accountId, 'server:runs', [{ mutationId: 'runs:before', op: 'put', collection: 'settings', id: 'computer', data: { agent: 'claude', models: {}, order: { claude } } }])
  await s.start({ ...DOCUMENT, pick: { source: s.DESK, pickedAccount: true } })
  await s.beat('laptop')
  await s.move({ accounts })
  await s.go(6)
  await s.ask('DELETE', `/hub-plan/${await s.planId()}`)
  await s.go(8)
  const now = (await s.stored())?.['order'] as { claude: OrderEntry[] }
  assert.deepEqual(facts(now.claude), facts(claude))
})

test('"Turn off now" with an account missing: the setting and the job follow when the account is there', async () => {
  const s = await moveBench({ desktopHas: [key('old-1', 'DeepSeek')], studioHas: [{ ...key('new-9', 'Other form'), form: 'responses' }] })
  await s.set({ routes: { document: { agent: 'claude', source: s.DESK, model: null } } })
  s.sleeps('desktop')
  await s.start({ ...DOCUMENT, pick: { source: s.DESK } })
  await s.move()
  await s.go(3)
  await s.ask('POST', `/hub-plan/${await s.planId()}/now`)
  await s.go(6)
  s.on.studio.report = report([key('new-1', 'DeepSeek')])
  assert.equal((await s.go(10)).length, 1)
})

test('a hub without an account in the name: the new one asks for a yes to every key that it may use, also after the end', async () => {
  for (const by of ['move', 'now'] as const) {
    const s = await moveBench({ desktopHas: [key('old-2', 'Local model', 'local')], studioHas: [key('new-1', 'DeepSeek'), key('new-2', 'Qwen')] })
    await s.set({ routes: { document: { agent: 'claude', source: s.DESK, model: null } } })
    s.sleeps('desktop')
    const run = await s.start({ ...DOCUMENT, pick: { source: s.DESK } })
    await s.move()
    const missing = [{ agent: 'claude', kind: 'account', reason: 'costs', account: null, label: null, pair: 'claude', to: { account: 'new-1', label: 'DeepSeek' }, also: [{ account: 'new-2', label: 'Qwen' }], by: ['setting', 'waiting'] }]
    if (by === 'now') {
      await s.ask('POST', `/hub-plan/${await s.planId()}/now`)
      assert.deepEqual(await s.go(6), [])
      assert.ok((await s.plan())?.from?.endedAt)
    }
    assert.deepEqual([(await s.plan())?.from?.missing, await s.documentSource()], [missing, s.DESK])
    const say = async (accounts: object, more: object = {}) => s.request('PUT', '/api/hub-plan', { headers: s.person.headers, body: { plan: await s.planId(), hub: s.studio.machineId, computers: [s.laptop.machineId], from: s.desktop.machineId, accounts, ...more } })
    if (by === 'now') assert.equal((await say({}, { go: true })).status, 409)
    for (const to of ['new-2', 'new-1']) {
      assert.equal((await say({ claude: { to, paid: true } })).status, 200)
      assert.deepEqual([await s.go(4), (await s.plan())?.from?.missing], [[], missing], 'a yes to one key is no yes to the other')
    }
    assert.equal((await say({ claude: { to: 'new-1', also: ['new-2'], paid: true } })).status, 200)
    const given = await s.go(6)
    assert.deepEqual([given.map(({ spec }) => [spec.id, spec.hub?.name]), await s.documentSource(), (await s.plan())?.from?.missing], [[[run.id, 'Studio']], s.STUDIO, []])
  }
})

test('a waiting job comes back as it was sent, and what the person changed in between stays', async () => {
  const s = await moveBench({ desktopHas: [key('old-1', 'DeepSeek')], studioHas: [key('new-1', 'Local', 'local')] })
  const entry = { source: s.DESK, account: 'old-1', paid: { at: PAID } }
  await s.records.mutate(s.person.accountId, 'server:runs', [{ mutationId: 'runs:before', op: 'put', collection: 'settings', id: 'computer', data: { agent: 'claude', models: {}, order: { claude: [entry] }, routes: { document: { agent: 'claude', source: s.DESK, model: null }, chat: { agent: 'claude', source: s.DESK, model: null } } } }])
  const talk = await s.start({ sessionId: 'ses-a', pick: { source: s.DESK } })
  const [first] = await s.beat('laptop')
  await s.ends('laptop', talk.id, first!.leaseToken)
  s.sleeps('desktop')
  await s.beat('laptop')
  const [named, hubOnly] = [await s.start({ ...DOCUMENT, pick: { source: s.DESK, account: 'old-1' } as StartInput['pick'] }), await s.start({ documentId: 'doc-2', pick: { source: s.DESK } })]
  const sent = await Promise.all([named, hubOnly].map(({ id }) => s.bound(id)))
  const away = await s.pair(s.person.accountId, 'Mini')
  await s.move({ computers: [s.laptop.machineId, away.machineId], accounts: { 'old-1': { to: 'new-1' } } })
  const until = async (source: string, hub: 'desktop' | 'studio') => {
    for (let i = 0; i < 9 && (await s.bound(hubOnly.id))?.source !== source; i++) {
      if (i) assert.deepEqual(await s.beat('laptop'), [])
      await s.beat(hub)
      s.platform.clock.advance(1000)
    }
  }
  await until(s.STUDIO, 'studio')
  assert.deepEqual([(await s.bound(named.id))?.bound?.account, (await s.bound(talk.id))?.bound?.source], ['new-1', s.STUDIO])
  const now = await s.stored() as { order: object; routes: Record<string, object> }
  await s.set({ order: now.order, routes: { ...now.routes, document: { ...now.routes['document'], model: 'opus' }, chat: { agent: 'claude', source: null, model: null } } })
  s.on.studio.asleep = true
  delete s.on.desktop.asleep
  s.platform.clock.advance(2 * 60_000)
  await s.beat('desktop')
  await s.ask('DELETE', `/hub-plan/${await s.planId()}`)
  await until(s.DESK, 'desktop')
  const bounds = async () => Promise.all([named, hubOnly].map(({ id }) => s.bound(id)))
  assert.deepEqual(await bounds(), sent)
  assert.equal((await s.bound(talk.id))?.bound?.source, s.DESK)
  const back = await s.stored() as { order: object; routes: object }
  assert.deepEqual([back.order, back.routes], [{ claude: [entry] }, { document: { agent: 'claude', source: s.DESK, model: 'opus' }, chat: { agent: 'claude', source: null, model: null } }])
})

test('what can’t come back is named: an account that is gone there, and a hub that has a key which it didn’t have', async () => {
  const s = await moveBench({ desktopHas: [key('old-1', 'DeepSeek', 'local'), key('old-2', 'Llama', 'local')], studioHas: [key('new-1', 'Local', 'local'), key('new-2', 'Local 2', 'local')] })
  const claude = [{ source: s.DESK, account: 'old-1' }, { source: s.DESK, account: 'old-2' }]
  await s.set({ order: { claude }, routes: { document: { agent: 'claude', source: s.DESK, model: null } } })
  await s.start({ documentId: 'doc-7', pick: { source: s.DESK } })
  await s.beat('laptop')
  await s.move({ accounts: { 'old-1': { to: 'new-1' }, 'old-2': { to: 'new-2' } } })
  await s.go(4)
  assert.equal(await s.documentSource(), s.STUDIO)
  s.on.desktop.report = report([key('old-9', 'New key'), key('old-1', 'DeepSeek', 'local')])
  await s.go(1)
  await s.ask('DELETE', `/hub-plan/${await s.planId()}`)
  await s.go(6)
  const missing = async () => (await s.plan())?.from?.missing.map(one => [one.reason, one.account, one.pair, one.to?.account, one.by])
  assert.deepEqual(await missing(), [['costs', null, 'claude', 'old-9', ['setting']], ['absent', 'old-2', null, undefined, ['order']]])
  const now = async () => await s.stored() as { order: { claude: OrderEntry[] } }
  assert.deepEqual([await s.documentSource(), (await now()).order.claude], [s.STUDIO, [claude[0], { source: s.STUDIO, account: 'new-2' }]])
  s.on.desktop.report = report([key('old-1', 'DeepSeek', 'local'), key('old-2', 'Llama', 'local')])
  await s.go(2)
  assert.deepEqual([await missing(), await s.documentSource(), (await now()).order.claude], [[], s.DESK, claude])
})

test('a new job uses the new hub while an older one still runs through the old hub', async () => {
  const s = await moveBench()
  const older = await s.start({ ...DOCUMENT, pick: { source: s.DESK } })
  await s.beat('laptop')
  await s.move()
  await s.go(4)
  assert.deepEqual((await s.plan())?.from?.jobs, [older.id])
  const next = await s.start({ documentId: 'doc-2', pick: { source: s.STUDIO } })
  assert.deepEqual((await s.go(1)).map(({ spec }) => [spec.id, spec.hub?.name]), [[next.id, 'Studio']])
})

const setTo = (source: string, model: string | null = null) => ({ agent: 'claude', source, model })

for (const [name, returned] of [
  ['is gone', [key('old-1', 'DeepSeek')]],
  ['is switched off', [{ ...key('old-2', 'Llama', 'local'), on: false }, key('old-1', 'DeepSeek')]],
  ['stands after the key', [key('old-1', 'DeepSeek'), key('old-2', 'Llama', 'local')]],
] as const) test(`"Stay" when the free model of the old hub ${name}: free work asks before it uses the key`, async () => {
  const s = await moveBench({ desktopHas: [key('old-2', 'Llama', 'local'), key('old-1', 'DeepSeek')], studioHas: [key('new-1', 'Local', 'local')] })
  await s.set({ routes: { document: setTo(s.DESK) } })
  s.sleeps('desktop')
  const run = await s.start({ ...DOCUMENT, pick: { source: s.DESK } })
  const mini = await s.pair(s.person.accountId, 'Mini')
  await s.move({ computers: [s.laptop.machineId, mini.machineId] })
  for (let i = 0; i < 9 && (await s.bound(run.id))?.source !== s.STUDIO; i++) {
    if (i) assert.deepEqual(await s.beat('laptop'), [])
    await s.beat('studio')
    s.platform.clock.advance(1000)
  }
  s.sleeps('studio')
  delete s.on.desktop.asleep
  s.on.desktop.report = report([...returned])
  await s.beat('desktop')
  await s.ask('DELETE', `/hub-plan/${await s.planId()}`)
  const given = await s.go(8)
  assert.deepEqual([await s.documentSource(), given, (await s.plan())?.from?.missing.map(({ reason, pair, to, by }) => [reason, pair, to?.account, by])], [s.STUDIO, [], [['costs', 'claude', 'old-1', ['setting', 'waiting']]]])
})

test('the new hub is asked about every account that it may use, with a chosen model or without one; one that is off never counts', async () => {
  for (const [studioHas, chat, document] of [
    [[key('new-1', 'Local', 'local'), key('new-2', 'DeepSeek')], 'DESK', 'DESK'],
    [[{ ...key('new-2', 'DeepSeek'), on: false }, key('new-1', 'Local', 'local')], 'STUDIO', 'STUDIO'],
    [[{ ...key('new-1', 'Local', 'local'), on: false }, key('new-2', 'DeepSeek')], 'DESK', 'DESK'],
  ] as const) {
    const s = await moveBench({ desktopHas: [key('old-2', 'Llama', 'local')], studioHas: [...studioHas] })
    await s.set({ routes: { chat: setTo(s.DESK, 'opus'), document: setTo(s.DESK) } })
    await s.move()
    await s.ask('POST', `/hub-plan/${await s.planId()}/now`)
    await s.go(6)
    assert.deepEqual((await s.stored())?.['routes'], { chat: setTo(s[chat], 'opus'), document: setTo(s[document]) })
  }
})

const endedMove = async (more: Parameters<typeof moveBench>[0]) => {
  const s = await moveBench(more)
  await s.mini()
  await s.set({ routes: { chat: setTo(s.DESK) } })
  await s.move()
  await s.go(1)
  await s.ask('POST', `/hub-plan/${await s.planId()}/now`)
  await s.go(8)
  assert.ok((await s.plan())?.from?.endedAt)
  return s
}
const ASKS = { desktopHas: [key('old-2', 'Llama', 'local')], studioHas: [key('new-1', 'DeepSeek')] }

for (const [name, use] of [
  ['a computer is sent to it', async s => { await s.ask('PUT', `/machines/${s.laptop.machineId}/hub`, { hub: s.desktop.machineId }) }],
  ['a setting names it', async s => { await s.set({ routes: { chat: setTo(s.DESK), document: setTo(s.DESK) } }) }],
  ['the order names it', async s => { await s.set({ order: { claude: [{ source: s.DESK, account: 'old-2' }] } }) }],
  ['a job is sent to it', async s => { s.on.mini!.asleep = true; await s.start({ ...DOCUMENT, pick: { source: s.DESK } }) }],
] as [string, (s: Awaited<ReturnType<typeof moveBench>>) => Promise<unknown>][]) test(`after the end the old hub is used again on purpose, and nothing follows the new one any more: ${name}`, async () => {
  const s = await endedMove(ASKS)
  assert.equal((await s.plan())?.from?.missing.length, 1)
  s.on.desktop.report = report(ASKS.desktopHas)
  await s.beat('desktop')
  await use(s)
  const stored = await s.stored()
  await s.go(1)
  s.on.studio.report = report([key('new-3', 'Local', 'local')])
  await s.go(4)
  assert.deepEqual([(await s.plan())?.from?.missing, await s.stored()], [[], stored])
  assert.ok((await s.platform.db.query<{ source: string }>("select source from runs_runs where state = 'queued'")).rows.every(({ source }) => source === s.DESK))
})

test('after the end only what waited then follows, and a job at a hub that no computer uses says so', async () => {
  const s = await moveBench(ASKS)
  await s.set({ routes: { document: setTo(s.DESK) } })
  s.sleeps('desktop')
  const waited = await s.start({ ...DOCUMENT, pick: { source: s.DESK } })
  await s.move()
  await s.go(1)
  await s.ask('POST', `/hub-plan/${await s.planId()}/now`)
  await s.go(6)
  assert.ok((await s.plan())?.from?.endedAt)
  const since = await s.start({ documentId: 'doc-2' })
  assert.equal((await s.bound(since.id))?.source, s.DESK)
  await s.settled()
  const said = async (id: string) => {
    const { queuedCause, queuedReason } = await s.run(id as Parameters<typeof s.run>[0])
    return [queuedCause, queuedReason]
  }
  const reason = ['source_gone', 'The hub this work was sent to can’t be used for Claude Code now. Choose where it runs, then send it again.']
  assert.deepEqual([await said(waited.id), await said(since.id)], [reason, reason])
  await s.ask('PUT', '/hub-plan', { plan: await s.planId(), hub: s.studio.machineId, computers: [s.laptop.machineId], from: s.desktop.machineId, accounts: { claude: { to: 'new-1', paid: true } } })
  const given = await s.go(5)
  assert.deepEqual([given.map(({ spec }) => spec.id), await s.documentSource(), (await s.bound(since.id))?.source], [[waited.id], s.STUDIO, s.DESK])
  await s.settled()
  assert.deepEqual(await said(since.id), reason)
})

test('a job for a computer that no longer uses the hub says so, also while another computer uses it', async () => {
  const s = await moveBench()
  await s.mini()
  s.on.laptop.asleep = true
  const run = await s.start({ ...DOCUMENT, pick: { source: s.DESK, machine: s.laptop.machineId } })
  await s.ask('DELETE', `/machines/${s.laptop.machineId}/hub`)
  delete s.on.laptop.asleep
  assert.deepEqual(await s.go(2), [])
  await s.settled()
  assert.deepEqual(await s.why(run.id), ['queued', 'source_gone'])
})

test('going back uses what a job named before this move, never before another one, and leaves what the hub lacks or what would begin to cost', async () => {
  const s = await moveBench()
  s.on.laptop.asleep = true
  const befores = [{ plan: 'hpl_this', account: 'first' }, { plan: 'hpl_other', account: 'first' }, { plan: 'hpl_this', account: 'gone' }, { plan: 'hpl_this', account: null, paid: true }, { plan: 'hpl_this', account: null }]
  const runs: string[] = []
  for (const [i, before] of befores.entries()) {
    const { id } = await s.start({ documentId: `doc-${i}`, pick: { source: s.DESK, account: 'old-1' } as StartInput['pick'] })
    await s.platform.db.query('update runs_runs set bound = bound || $2::jsonb where id = $1', [id, JSON.stringify({ before })])
    runs.push(id)
  }
  const moving = createHubMoving(s.records, { notify: async () => {} }, s.platform, s.machines.costsMoney)
  await s.platform.db.tx(tx => moving.follow(tx, {
    accountId: s.person.accountId, plan: 'hpl_this', from: s.desktop.machineId, to: s.studio.machineId, back: true, kept: null, rest: null,
    accounts: { 'old-1': { to: 'new-1', paid: null } }, waiting: [], without: [], paid: [], unanswered: [], lost: { work: [{ agent: 'claude', paid: false }], accounts: ['gone'] }, alike: [], only: [],
  }))
  const now = await Promise.all(runs.map(async id => (await s.bound(id))?.bound))
  assert.deepEqual(now.map(bound => [bound?.source === s.STUDIO, bound?.account]), [[true, 'first'], [true, 'new-1'], [false, 'old-1'], [true, undefined], [false, 'old-1']])
})
