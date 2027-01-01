import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { setTimeout as sleep } from 'node:timers/promises'
import type { Computer, DetectedAccount } from '../../../../shared/index.ts'
import { newId, type AccountId, type Db, type Module } from '../../platform/index.ts'
import { NO_MIGRATIONS, testApp } from '../../platform/testing/index.ts'
import { identity, testSignIn } from '../identity/index.ts'
import { workspace, type WorkspaceHandle } from '../workspace/index.ts'
import { codeLocks, computerLocks, pairingLocks } from './testing/locks.ts'
import { LATEST_RUNNER_VERSION, machines, setPollHold, type MachinesHandle } from './index.ts'

const signIn = (agent: 'claude' | 'codex', mark = 'c'): DetectedAccount => ({ agent, method: agent === 'claude' ? 'claude.ai' : 'chatgpt', plan: null, label: 'm•••@e•••.com', fingerprint: mark.repeat(64), mark: mark.repeat(64), address: null, expiresAt: null })
const address = (id: string) => ({ id, agent: 'claude', name: id, kind: 'key', host: 'ai.example.net:8000', model: null, rev: 1, problem: null })
const PROGRAMS = [{ id: 'claude', name: 'Claude Code', version: '2.1.400' }, { id: 'codex', name: 'Codex', version: '0.177.3' }]
const HOUR = 60 * 60_000
const NO_HUB = { rev: null, state: null, uses: null }
const HUB = { ...NO_HUB, state: { address: '100.64.0.9:8377', version: '7.2.85', accounts: [], callers: [] } }
const usesHubAs = (mark: string) => ({ ...NO_HUB, uses: { mark, name: 'Mira', state: 'answers', forms: [] } })

type Linked = { token: string; machineId: string }

async function setup(t: TestContext) {
  const opened: { hub?: MachinesHandle; records?: WorkspaceHandle } = {}
  const probe: Module = {
    name: 'probe',
    migrations: NO_MIGRATIONS,
    start(_platform, use) {
      Object.assign(opened, { hub: use(machines), records: use(workspace) })
      return {}
    },
  }
  const { app, platform } = await testApp([identity, workspace, machines, probe])
  t.after(() => platform.close())
  const { hub, records } = opened
  assert.ok(hub && records)
  setPollHold(platform, 0)
  Object.assign(platform.config, { router: true, ownSourcesFor: { mode: 'on', accounts: new Set<string>() }, hub: { mode: 'on', accounts: new Set<string>() } })
  const person = await testSignIn(app, platform)
  const { accountId } = person
  const call = (method: string, path: string, headers: Record<string, string>, body?: unknown) =>
    app.request(`/api${path}`, { method, headers: { ...headers, 'content-type': 'application/json' }, ...(body !== undefined && { body: JSON.stringify(body) }) })
  const mine = async (method: string, path: string, body?: unknown) => (await call(method, path, person.headers, body)).status
  const pair = async (name = 'Studio', { owner = accountId, previousToken }: { owner?: AccountId; previousToken?: string } = {}): Promise<Linked> => {
    platform.clock.advance(1)
    const { code } = await hub.createPairingCode(accountId, owner)
    const res = await call('POST', '/runner/pair', {}, { code, name, os: 'Linux', previousToken })
    assert.equal(res.status, 200)
    return (await res.json()) as Linked
  }
  const report = async ({ token }: Linked, { accounts = [signIn('claude'), signIn('codex')], sources = [address('src-attic'), address('src-cellar')], hub: facts = NO_HUB }: { accounts?: DetectedAccount[]; sources?: object[]; hub?: object } = {}) =>
    assert.equal((await call('POST', '/runner/poll', { authorization: `Bearer ${token}` }, { agents: PROGRAMS, running: [], version: LATEST_RUNNER_VERSION, accounts, sources, hub: facts })).status, 200)
  const all = async (collection: string) => (await records.snapshot(accountId)).records.flatMap(r => (r.collection === collection && r.data ? [{ id: r.id, ...(r.data as Record<string, unknown>) }] : []))
  const shown = async ({ machineId }: Linked) => (await all('computers')).find(({ id }) => id === machineId) as Computer | undefined
  const find = async (collection: string, on: Linked, key: string) => {
    const found = (await all(collection)).find(row => 'machine' in row && row.machine === on.machineId && [('agent' in row ? row.agent : null), ('name' in row ? row.name : null)].includes(key)) as { id: string; state: string } | undefined
    assert.ok(found, `${collection} ${key}`)
    return found
  }
  const states = async (on: Linked) => Promise.all([...['claude', 'codex'].map(key => find('agentAccounts', on, key)), ...['src-attic', 'src-cellar'].map(key => find('aiSources', on, key))].map(async row => (await row).state))
  const turnOff = async (on: Linked) => {
    assert.equal(await mine('DELETE', `/machines/${on.machineId}/accounts/${(await find('agentAccounts', on, 'claude')).id}`), 204)
    assert.equal(await mine('PUT', `/machines/${on.machineId}/sources/${(await find('aiSources', on, 'src-attic')).id}`, { on: false }), 204)
  }
  const connect = async (on: Linked) => {
    const { method, label, person: who } = (await find('agentAccounts', on, 'claude')) as unknown as Record<string, unknown>
    assert.equal(await mine('POST', `/machines/${on.machineId}/accounts`, { agent: 'claude', method, label, person: who }), 200)
  }
  const quiet = async (ms = HOUR) => { platform.clock.advance(ms); await hub.sweep() }
  const earlier = async () => {
    const old = await pair()
    await report(old)
    await turnOff(old)
    await quiet()
    return old
  }
  const reinstalled = async () => {
    const old = await earlier()
    const now = await pair()
    await report(now)
    return { old, now }
  }
  const answer = (on: Linked, before: Linked, same: boolean) => mine('POST', `/machines/${on.machineId}/same`, { earlier: before.machineId, same })
  const asked = async (on: Linked) => (await shown(on))?.sameAs?.id ?? null
  return { app, platform, hub, records, person, call, mine, pair, report, all, shown, find, states, turnOff, connect, quiet, earlier, reinstalled, answer, asked }
}

const KEPT = ['disconnected', 'ready', 'off', 'ready']
const OPEN = ['ready', 'ready', 'ready', 'ready']

test('until there is an answer, what was turned off on the earlier computer stays off on the new one, and the page asks', async t => {
  const s = await setup(t)
  const old = await s.earlier()
  const seen = (await s.shown(old))!.lastSeenAt
  const now = await s.pair()
  assert.deepEqual((await s.shown(now))?.sameAs, { id: old.machineId, lastSeenAt: seen, holds: false, hub: false })
  await s.report(now)
  assert.deepEqual((await s.shown(now))?.sameAs, { id: old.machineId, lastSeenAt: seen, holds: true, hub: false })
  for (let i = 0; i < 3; i++) await s.report(now)
  assert.deepEqual(await s.states(now), KEPT)
})

test('with yes the choices move over under their own ids, and the earlier entry is gone', async t => {
  const s = await setup(t)
  const { old, now } = await s.reinstalled()
  assert.equal(await s.mine('PUT', `/machines/${old.machineId}/paused`, { paused: true }), 200)
  assert.equal(await s.mine('PUT', `/machines/${old.machineId}/at-once`, { atOnce: 4 }), 200)
  const ids = await Promise.all([s.find('agentAccounts', old, 'claude'), s.find('aiSources', old, 'src-cellar')].map(async row => (await row).id))
  const { accountId } = s.person
  const { seq } = await s.records.snapshot(accountId, accountId)
  assert.equal(await s.answer(now, old, true), 204)
  for (const person of [accountId, newId('acct')]) {
    const { records } = await s.records.snapshot(accountId, person)
    const page = await s.records.changesSince(accountId, seq, { person })
    assert.equal(page.resync, false)
    assert.equal(page.more, false)
    for (const rows of [records, page.changes]) {
      for (const [index, collection] of ['agentAccounts', 'aiSources'].entries()) {
        const moved = rows.findLast(row => row.collection === collection && row.id === ids[index])
        if (person === accountId) assert.equal(moved?.data?.['machine'], now.machineId, collection)
        else assert.equal(moved, undefined, collection)
      }
    }
  }
  await s.report(now)
  assert.deepEqual(await s.states(now), KEPT)
  assert.deepEqual([(await s.find('agentAccounts', now, 'claude')).id, (await s.find('aiSources', now, 'src-cellar')).id], ids)
  assert.deepEqual([(await s.all('computers')).map(({ id }) => id), (await s.all('agentAccounts')).length, (await s.all('aiSources')).length], [[now.machineId], 2, 2])
  const shown = await s.shown(now)
  assert.deepEqual([shown?.sameAs, shown?.atOnce, !!shown?.pausedAt], [undefined, 4, true])
  assert.equal(await s.answer(now, old, true), 404)
  assert.equal(await s.answer(now, old, false), 404)
  assert.deepEqual(await s.states(now), KEPT)
})

for (const [what, before, after] of [
  ['neither is a hub', NO_HUB, NO_HUB],
  ['both use a teammate’s hub', usesHubAs(`guest_${'a'.repeat(32)}`), usesHubAs(`guest_${'b'.repeat(32)}`)],
  ['the earlier one was a hub', HUB, NO_HUB],
] as const) test(`with yes, what the new computer said about hubs stays, and the earlier entry leaves nothing: ${what}`, async t => {
  const s = await setup(t)
  const old = await s.pair()
  await s.report(old, { hub: before })
  await s.quiet()
  const now = await s.pair()
  await s.report(now, { hub: after })
  const own = async () => Promise.all(['machines_hubs', 'machines_hub_uses'].map(async table => (await s.platform.db.query<{ row: unknown }>(`select to_jsonb(t) - 'shown' - 'shown_rev' as row from ${table} t where machine_id = $1`, [now.machineId])).rows))
  const said = await own()
  assert.deepEqual(said.map(rows => rows.length), [1, after.uses ? 1 : 0])
  const mirrored = async () => (await Promise.all(['hubs', 'hubUses'].map(s.all))).flat()
  assert.equal((await mirrored()).some(({ id }) => id === old.machineId), before !== NO_HUB)
  assert.equal(await s.answer(now, old, true), 204)
  assert.deepEqual(await own(), said)
  assert.equal(JSON.stringify(await mirrored()).includes(old.machineId), false)
  const { rows } = await s.platform.db.query('select machine_id from machines_hubs union all select machine_id from machines_hub_uses')
  assert.deepEqual(new Set(rows.map(row => row['machine_id'])), new Set([now.machineId]))
  await s.report(now, { hub: after })
  assert.equal(await s.asked(now), null)
})

test('an address that was not added again keeps its choice for the day it is', async t => {
  const s = await setup(t)
  const { old, now } = await s.reinstalled()
  await s.report(now, { sources: [] })
  assert.equal(await s.answer(now, old, true), 204)
  await s.report(now, { sources: [] })
  assert.deepEqual(await s.all('aiSources'), [])
  await s.report(now)
  assert.deepEqual(await s.states(now), KEPT)
})

test('with no nothing moves, the new computer starts like any other, and the question never comes back', async t => {
  const s = await setup(t)
  const { old, now } = await s.reinstalled()
  assert.equal(await s.answer(now, old, false), 204)
  assert.deepEqual([await s.states(now), await s.asked(now)], [OPEN, null])
  await s.quiet()
  await s.report(now)
  assert.deepEqual([await s.states(now), await s.asked(now)], [OPEN, null])
  assert.deepEqual((await s.all('computers')).map(({ id }) => id).toSorted(), [old.machineId, now.machineId].toSorted())
  assert.equal((await s.find('agentAccounts', old, 'claude')).state, 'disconnected')
})

test('an earlier computer that reports again is another computer, also when it goes quiet later', async t => {
  const s = await setup(t)
  const { old, now } = await s.reinstalled()
  s.platform.clock.advance(45_000)
  await s.report(old)
  await s.report(now)
  assert.deepEqual([await s.states(now), await s.states(old), await s.asked(now)], [OPEN, KEPT, null])
  await s.quiet()
  await s.report(now)
  assert.deepEqual([await s.states(now), await s.asked(now)], [OPEN, null])
  assert.equal(await s.answer(now, old, true), 404)
})

test('the page asks only once the earlier computer is offline, and what was turned off there is off from the start', async t => {
  const s = await setup(t)
  const old = await s.pair()
  await s.report(old)
  await s.turnOff(old)
  s.platform.clock.advance(10_000)
  const now = await s.pair()
  await s.report(now)
  assert.deepEqual([await s.states(now), await s.asked(now)], [KEPT, null])
  assert.equal(await s.answer(now, old, true), 404)
  await s.quiet(40_000)
  assert.equal(await s.asked(now), old.machineId)
})

test('the question and its answers reach only the person’s own computers', async t => {
  const s = await setup(t)
  const colleague = newId('acct')
  const theirs = await s.pair('Studio')
  await s.report(theirs)
  await s.turnOff(theirs)
  await s.quiet()
  await s.platform.db.query('update machines_computers set owner_id = $1 where id = $2', [colleague, theirs.machineId])
  const now = await s.pair()
  await s.report(now)
  assert.deepEqual([await s.states(now), await s.asked(now)], [OPEN, null])
  assert.equal(await s.answer(now, theirs, true), 404)
  assert.equal(await s.answer(now, theirs, false), 404)
  await s.quiet()
  const another = await s.pair('Studio', { owner: colleague })
  await s.report(another)
  assert.equal(await s.asked(another), null)
  for (const same of [true, false]) assert.equal(await s.answer(another, theirs, same), 404)
  const listed = await (await s.call('GET', '/machines', s.person.headers)).text()
  assert.ok(!listed.includes('sameAs') && !JSON.stringify(await s.all('computers')).includes('sameAs'))
  const stranger = await testSignIn(s.app, s.platform)
  const { old, now: next } = await s.reinstalled()
  for (const same of [true, false]) assert.equal((await s.call('POST', `/machines/${next.machineId}/same`, stranger.headers, { earlier: old.machineId, same })).status, 404)
  assert.equal(await s.asked(next), old.machineId)
  for (const machine of [old, next]) {
    await s.platform.db.query('update machines_computers set owner_id = $1 where id = $2', [colleague, machine.machineId])
    for (const same of [true, false]) assert.equal(await s.answer(next, old, same), 404)
    await s.platform.db.query('update machines_computers set owner_id = account_id where id = $1', [machine.machineId])
  }
  assert.equal(await s.answer(next, old, true), 204)
})

test('of two earlier computers with the name, the page asks about the one that reported last', async t => {
  const s = await setup(t)
  const [first, second] = [await s.pair(), await s.pair()]
  await s.report(second)
  await s.quiet()
  await s.report(first)
  await s.quiet()
  const now = await s.pair()
  assert.equal(await s.asked(now), first.machineId)
  assert.equal(await s.asked(await s.pair('Another name')), null)
})

test('two new computers may both ask about the earlier one, and after one yes the other keeps what is off and asks no more', async t => {
  const s = await setup(t)
  const { old, now } = await s.reinstalled()
  const second = await s.pair()
  await s.report(second)
  assert.deepEqual([await s.asked(now), await s.asked(second), await s.states(second)], [old.machineId, old.machineId, KEPT])
  assert.equal(await s.answer(now, old, true), 204)
  await s.report(second)
  assert.deepEqual([await s.states(now), await s.states(second), await s.asked(second)], [KEPT, KEPT, null])
  assert.equal(await s.answer(second, old, true), 404)
})

test('what the person turns on by hand on the new computer stays on with yes', async t => {
  const s = await setup(t)
  const { old, now } = await s.reinstalled()
  await s.connect(now)
  assert.equal(await s.mine('PUT', `/machines/${now.machineId}/sources/${(await s.find('aiSources', now, 'src-attic')).id}`, { on: true }), 204)
  await s.report(now)
  assert.deepEqual([await s.states(now), (await s.shown(now))?.sameAs?.holds], [OPEN, false])
  assert.equal(await s.answer(now, old, true), 204)
  await s.report(now)
  assert.deepEqual(await s.states(now), OPEN)
})

test('what the person turns off on the earlier entry while the page asks is off on the new one too', async t => {
  const s = await setup(t)
  const old = await s.pair()
  await s.report(old)
  await s.quiet()
  const now = await s.pair()
  await s.report(now)
  assert.deepEqual(await s.states(now), OPEN)
  await s.turnOff(old)
  await s.report(now)
  assert.deepEqual([await s.states(now), (await s.shown(now))?.sameAs?.holds], [KEPT, true])
  assert.equal(await s.answer(now, old, false), 204)
  assert.deepEqual(await s.states(now), OPEN)
})

test('after the earlier entry is removed, the choices on the new computer stay as they are', async t => {
  const s = await setup(t)
  const { old, now } = await s.reinstalled()
  assert.equal(await s.mine('DELETE', `/machines/${old.machineId}`), 204)
  await s.report(now)
  assert.deepEqual([await s.states(now), await s.asked(now)], [KEPT, null])
  await s.connect(now)
  assert.equal((await s.states(now))[0], 'ready')
})

test('another account signed in on the new computer waits for the person after yes', async t => {
  const s = await setup(t)
  const old = await s.pair()
  await s.report(old)
  await s.quiet()
  const now = await s.pair()
  await s.report(now, { accounts: [signIn('claude', 'd'), signIn('codex')] })
  assert.equal(await s.answer(now, old, true), 204)
  assert.deepEqual((await s.states(now)).slice(0, 2), ['changed', 'ready'])
})

test('a computer that shows its old key is never asked about, and an open question moves along with it', async t => {
  const s = await setup(t)
  const { old, now } = await s.reinstalled()
  const again = await s.pair('Studio', { previousToken: now.token })
  await s.report(again)
  assert.deepEqual([await s.states(again), await s.asked(again)], [KEPT, old.machineId])
  const back = await s.pair('Studio', { previousToken: old.token })
  await s.report(back)
  assert.deepEqual([await s.states(back), await s.asked(back)], [KEPT, null])
  assert.deepEqual([await s.states(again), await s.asked(again)], [OPEN, null])
})

test('after two reinstalls without an answer, each yes brings the next question', async t => {
  const s = await setup(t)
  const { old, now } = await s.reinstalled()
  await s.quiet()
  const third = await s.pair()
  await s.report(third)
  assert.deepEqual([await s.states(third), await s.asked(third)], [KEPT, now.machineId])
  assert.equal(await s.answer(third, now, true), 204)
  assert.deepEqual([await s.states(third), await s.asked(third)], [KEPT, old.machineId])
  assert.equal(await s.answer(third, old, true), 204)
  assert.deepEqual([await s.states(third), (await s.all('computers')).length], [KEPT, 1])
})

for (const what of ['a yes', 'a new computer with the name of an earlier one', 'a computer with its earlier key', 'a computer that another account connected before'] as const) {
  test(`the pairing of an account is held before its codes and computers: ${what}`, async t => {
    const s = await setup(t)
    const { old, now } = await s.reinstalled()
    const theirs = await testSignIn(s.app, s.platform)
    const { code } = await s.hub.createPairingCode(what.includes('another account') ? theirs.accountId : s.person.accountId)
    const stop = s.platform.recordLocks([pairingLocks, codeLocks, computerLocks])
    const res = what === 'a yes'
      ? await s.call('POST', `/machines/${now.machineId}/same`, s.person.headers, { earlier: old.machineId, same: true })
      : await s.call('POST', '/runner/pair', {}, { code, name: 'Studio', os: 'Linux', ...(!what.startsWith('a new computer') && { previousToken: old.token }) })
    const taken = stop().find(one => one.kinds.includes('computers'))
    assert.equal(res.status, what === 'a yes' ? 204 : 200)
    if (what !== 'a yes') assert.equal(((await res.json()) as { sameAccount: boolean }).sameAccount, what === 'a computer with its earlier key')
    assert.ok(taken)
    assert.equal(taken.locks[0]?.kind, 'pairing')
    assert.equal(taken.locks.filter(lock => lock.kind === 'pairing').length, 1)
    assert.deepEqual(taken.kinds.toSorted(), what === 'a yes' ? ['computers', 'pairing'] : ['codes', 'computers', 'pairing'])
  })
}

test('two answers of yes move the choices once, and the later one hears that nothing is asked', async t => {
  const s = await setup(t)
  const { old, now } = await s.reinstalled()
  assert.deepEqual((await Promise.all([s.answer(now, old, true), s.answer(now, old, true)])).toSorted(), [204, 404])
  assert.deepEqual([await s.states(now), (await s.all('computers')).length], [KEPT, 1])
})

test('a yes moves everything or nothing', async t => {
  const s = await setup(t)
  const { old, now } = await s.reinstalled()
  const poll = s.call('POST', '/runner/poll', { authorization: `Bearer ${old.token}` }, { agents: PROGRAMS, running: [], version: LATEST_RUNNER_VERSION, accounts: [signIn('claude'), signIn('codex')], sources: [address('src-attic'), address('src-cellar')] })
  const [yes, heard] = await Promise.all([s.answer(now, old, true), poll])
  assert.ok((yes === 204 && heard.status === 401) || (yes === 404 && heard.status === 200), `${yes} ${heard.status}`)
  await s.report(now)
  assert.deepEqual([await s.states(now), (await s.all('computers')).length], yes === 204 ? [KEPT, 1] : [KEPT, 2])
})

test('a last report of the earlier runner leaves the question to the person', async t => {
  const s = await setup(t)
  const old = await s.pair()
  await s.report(old)
  await s.turnOff(old)
  const now = await s.pair()
  await s.report(now)
  s.platform.clock.advance(40_000)
  await s.report(old)
  await s.report(now)
  assert.deepEqual(await s.states(now), KEPT)
  await s.quiet()
  await s.report(now)
  assert.deepEqual([await s.states(now), await s.asked(now)], [KEPT, old.machineId])
  s.platform.clock.advance(45_000)
  await s.report(old)
  await s.report(now)
  assert.deepEqual([await s.states(now), await s.asked(now)], [OPEN, null])
})

const LESS = { accounts: [signIn('codex')], sources: [address('src-cellar')] }

async function twice(t: TestContext) {
  const s = await setup(t)
  const old = await s.earlier()
  const first = await s.pair()
  await s.report(first, LESS)
  await s.quiet()
  const second = await s.pair()
  await s.report(second)
  return { ...s, old, first, second }
}

test('what was turned off two reinstalls ago stays off through each yes', async t => {
  const s = await twice(t)
  assert.deepEqual([await s.states(s.second), await s.asked(s.second)], [KEPT, s.first.machineId])
  assert.equal(await s.answer(s.second, s.first, true), 204)
  await s.report(s.second)
  assert.deepEqual([await s.states(s.second), await s.asked(s.second)], [KEPT, s.old.machineId])
  assert.equal(await s.answer(s.second, s.old, true), 204)
  await s.report(s.second)
  assert.deepEqual([await s.states(s.second), (await s.all('computers')).length], [KEPT, 1])
})

test('with no at the one between, the last one no longer keeps off what the earliest had off', async t => {
  const s = await twice(t)
  await s.report(s.first, LESS)
  assert.equal(await s.answer(s.first, s.old, false), 204)
  assert.deepEqual(await s.states(s.second), OPEN)
})

test('what is turned off at the earliest entry is off on every later one that asks', async t => {
  const s = await setup(t)
  const old = await s.pair()
  await s.report(old)
  await s.quiet()
  const first = await s.pair()
  await s.report(first, LESS)
  await s.quiet()
  const second = await s.pair()
  await s.report(second)
  assert.deepEqual(await s.states(second), OPEN)
  await s.turnOff(old)
  await s.report(second)
  assert.deepEqual(await s.states(second), KEPT)
})

test('once the earliest entry is removed, a yes at the last one settles every choice', async t => {
  const s = await twice(t)
  assert.equal(await s.mine('DELETE', `/machines/${s.old.machineId}`), 204)
  assert.deepEqual(await s.states(s.second), KEPT)
  assert.equal(await s.answer(s.second, s.first, true), 204)
  await s.report(s.second)
  assert.deepEqual([await s.states(s.second), await s.asked(s.second)], [KEPT, null])
  const { rows } = await s.platform.db.query('select id from machines_accounts where held union all select id from machines_sources where held')
  assert.deepEqual(rows, [])
})

test('with no, a newly signed-in account waits for the person', async t => {
  const s = await setup(t)
  const { old, now } = await s.reinstalled()
  await s.report(now, { accounts: [signIn('claude', 'd'), signIn('codex')] })
  assert.equal(await s.answer(now, old, false), 204)
  assert.equal((await s.states(now))[0], 'changed')
})

async function untilWaiting({ db }: { db: Db }, count = 1) {
  for (let i = 0; i < 500; i++) {
    const { rows } = await db.query<{ n: number }>("select count(*)::int as n from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'")
    if ((rows[0]?.n ?? 0) >= count) return
    await sleep(10)
  }
  assert.fail('nothing waits')
}

type Bench = Awaited<ReturnType<typeof setup>> & { old: Linked; now: Linked }

const AT_THE_EARLIER: Record<string, (s: Bench) => Promise<unknown>> = {
  'an account is disconnected': async s => assert.equal(await s.mine('DELETE', `/machines/${s.old.machineId}/accounts/${(await s.find('agentAccounts', s.old, 'claude')).id}`), 204),
  'an address is turned off': async s => assert.equal(await s.mine('PUT', `/machines/${s.old.machineId}/sources/${(await s.find('aiSources', s.old, 'src-attic')).id}`, { on: false }), 204),
  'it is seen to be offline': async s => assert.ok(await s.hub.sweep()),
  'it is paused': async s => assert.equal(await s.mine('PUT', `/machines/${s.old.machineId}/paused`, { paused: true }), 200),
  'its limit is set': async s => assert.equal(await s.mine('PUT', `/machines/${s.old.machineId}/at-once`, { atOnce: 3 }), 200),
  'it is removed': async s => assert.equal(await s.mine('DELETE', `/machines/${s.old.machineId}`), 204),
  'it is paired again with its key': s => s.pair('Studio', { previousToken: s.old.token }),
  'it reports after it was offline': async s => {
    await s.quiet()
    await s.report(s.old)
  },
}

for (const [what, work] of Object.entries(AT_THE_EARLIER)) {
  test(`${what} at the earlier entry: the new entry is held before anything is written`, async t => {
    const s = await setup(t)
    const old = await s.pair()
    await s.report(old)
    s.platform.clock.advance(10_000)
    const now = await s.pair()
    await s.report(now)
    s.platform.clock.advance(40_000)
    await s.report(now)
    let working: Promise<unknown> | undefined
    const { rows: [writes] } = await s.platform.db.tx(async tx => {
      for (const [table, column] of [['computers', 'id'], ['accounts', 'machine_id'], ['sources', 'machine_id']]) await tx.query(`select 1 from machines_${table} where ${column} = $1 for update`, [now.machineId])
      working = work({ ...s, old, now })
      working.catch(() => {})
      await untilWaiting(s.platform)
      await s.records.mutate(s.person.accountId, 'server:machines', [], { tx })
      return tx.query('select 1 as done')
    })
    assert.ok(writes)
    await working
  })
}

for (const what of ['an account is disconnected', 'an address is turned off']) {
  test(`${what} at the earlier entry: it is off on the new one too`, async t => {
    const s = await setup(t)
    const old = await s.pair()
    await s.report(old)
    await s.quiet()
    const now = await s.pair()
    const work = AT_THE_EARLIER[what]
    assert.ok(work)
    const going: Promise<unknown>[] = []
    await s.platform.db.tx(async tx => {
      await s.records.mutate(s.person.accountId, 'server:machines', [], { tx })
      going.push(work({ ...s, old, now }))
      await untilWaiting(s.platform)
      going.push(s.report(now))
      await untilWaiting(s.platform, 2)
    })
    await Promise.all(going)
    await s.report(now)
    const off = what === 'an account is disconnected' ? await s.find('agentAccounts', now, 'claude') : await s.find('aiSources', now, 'src-attic')
    assert.ok(['disconnected', 'off'].includes(off.state), off.state)
    assert.equal((await s.shown(now))?.sameAs?.holds, true)
  })
}

test('a removed computer leaves its open question behind when it connects again', async t => {
  const s = await setup(t)
  const { old, now } = await s.reinstalled()
  assert.equal(await s.asked(now), old.machineId)
  assert.equal(await s.mine('DELETE', `/machines/${now.machineId}`), 204)
  const back = await s.pair('Studio', { previousToken: now.token })
  await s.report(back)
  assert.ok(await s.shown(back))
  assert.equal(await s.asked(back), null)
  assert.equal(await s.answer(back, old, true), 404)
  assert.ok(await s.shown(old))
})

test('a name with accents is the same name however the computer writes its letters', async t => {
  const name = 'Máy của Ánh'
  for (const [before, after] of [['NFC', 'NFD'], ['NFD', 'NFC']] as const) {
    const s = await setup(t)
    const old = await s.pair(name.normalize(before))
    await s.report(old)
    await s.quiet()
    const now = await s.pair(name.normalize(after))
    await s.report(now)
    assert.equal(await s.asked(now), old.machineId, `${before} then ${after}`)
    assert.equal((await s.shown(now))?.name, name.normalize(after))
  }
})

test('a name without its accents is another name', async t => {
  const s = await setup(t)
  await s.report(await s.pair('Máy của Ánh'))
  await s.quiet()
  for (const name of ['May cua Anh', 'Máy của Anh']) {
    const now = await s.pair(name)
    await s.report(now)
    assert.equal(await s.asked(now), null, name)
  }
})
