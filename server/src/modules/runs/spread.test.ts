import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { WorkSpec } from '../../../../shared/index.ts'
import type { RunId } from '../../platform/index.ts'
import type { StartInput } from './index.ts'
import { setPollHold } from '../machines/index.ts'
import { UNTAKEN_MS } from './line.ts'
import { LEASE_MS } from './store.ts'
import { account, bench, MARK, OTHER, REPO, SHARED, type Paired } from './testing/router.ts'

const NEXT = 'Waiting for a free place on one of your computers. This is next.'
const AHEAD = 'Waiting for a free place on one of your computers. 1 job is ahead.'
const PICK = { source: SHARED }

async function world(sizes: Record<string, number>, usual: string | null = null, accounts: Record<string, unknown[]> = {}) {
  const s = await bench()
  const at: Record<string, Paired> = {}
  for (const [name, atOnce] of Object.entries(sizes)) {
    at[name] = await s.computer(name, accounts[name])
    const res = await s.request('PUT', `/api/machines/${at[name].machineId}/at-once`, { headers: s.person.headers, body: { atOnce } })
    assert.equal(res.status, 200)
  }
  await s.set(usual ? { machine: at[usual]!.machineId } : {})
  const names = new Map(Object.entries(at).map(([name, { machineId }]) => [machineId as string, name]))
  const sub = async (more: Partial<StartInput> = {}) => {
    s.platform.clock.advance(1)
    return (await s.start({ kind: 'chat', pick: PICK, spread: true, ...more })).id
  }
  const subs = async (n: number, more: Partial<StartInput> = {}) => {
    const ids: RunId[] = []
    for (let i = 0; i < n; i++) ids.push(await sub(more))
    return ids
  }
  const running = new Map<string, string[]>()
  const leases = new Map<string, string>()
  const ask = async (name: string) => {
    const mine = running.get(name) ?? []
    const given = (await s.poll(at[name]!, undefined, mine)).flatMap(command => (command.type === 'run' ? [command.run] : []))
    for (const run of given) leases.set(run.id, run.leaseToken)
    running.set(name, [...mine, ...given.map(({ id }) => id)])
    return given.map(({ id }) => id as RunId)
  }
  const ends = async (name: string, id: RunId) => {
    await s.finish(at[name]!, id, leases.get(id)!)
    running.set(name, (running.get(name) ?? []).filter(one => one !== id))
  }
  const where = async (ids: readonly RunId[]) => Promise.all(ids.map(async id => {
    const run = await s.run(id)
    return run.state === 'queued' ? run.queuedReason : names.get(run.machineId ?? '') ?? run.state
  }))
  return { ...s, at, leases, sub, subs, ask, ends, where }
}

test('three sub-agents fill the default computer and then a free one, whichever computer asks first', async () => {
  for (const order of [['Desk', 'Lab'], ['Lab', 'Desk']]) {
    const s = await world({ Desk: 1, Lab: 4 }, 'Desk')
    const ids = await s.subs(3)
    assert.deepEqual(await s.where(ids), [null, null, null], 'none waits in a line')
    for (const name of order) await s.ask(name)
    assert.deepEqual(await s.where(ids), ['Desk', 'Lab', 'Lab'])
    assert.deepEqual(await Promise.all(ids.map(async id => (await s.run(id)).choice?.computer)), ['your_default', 'same_source', 'same_source'])
  }
})

test('without a default computer each goes where the most places are free', async () => {
  const s = await world({ Desk: 2, Lab: 4 })
  const ids = await s.subs(5)
  for (const name of ['Desk', 'Lab']) await s.ask(name)
  const at = await s.where(ids)
  assert.deepEqual(at.slice(0, 2), ['Lab', 'Lab'])
  assert.deepEqual([at.filter(name => name === 'Lab').length, at.filter(name => name === 'Desk').length], [3, 2])
})

test('when all are full they wait for any computer, and the first place that gets free takes the first in line', async () => {
  const s = await world({ Desk: 1, Lab: 1 }, 'Desk')
  const ids = await s.subs(4)
  assert.deepEqual(await s.where(ids), [null, null, NEXT, AHEAD])
  await s.ask('Desk')
  await s.ask('Lab')
  assert.deepEqual([...await s.ask('Desk'), ...await s.ask('Lab')], [])
  await s.ends('Lab', ids[1]!)
  assert.deepEqual(await s.ask('Desk'), [])
  assert.deepEqual(await s.ask('Lab'), [ids[2]])
  await s.settled()
  assert.deepEqual((await s.where(ids)).slice(2), ['Lab', NEXT])
  await s.ends('Desk', ids[0]!)
  assert.deepEqual(await s.ask('Desk'), [ids[3]])
})

test('a person’s chat that waits longer for its computer gets its place first', async () => {
  const s = await world({ Desk: 1, Lab: 1 }, 'Desk')
  const [first, second] = await s.subs(2)
  await s.ask('Desk')
  await s.ask('Lab')
  const own = await s.sub({ spread: false, pick: { ...PICK, machine: s.at['Desk']!.machineId } })
  const third = await s.sub()
  assert.deepEqual(await s.where([own, third]), ['Waiting for “Desk”. This is next.', AHEAD])
  await s.ends('Desk', first!)
  assert.deepEqual(await s.ask('Desk'), [own])
  await s.ends('Lab', second!)
  assert.deepEqual(await s.ask('Lab'), [third])
})

test('many computers that ask at one moment take each run once, and none takes more than it has places', async () => {
  for (let round = 0; round < 8; round++) {
    const s = await world({ Desk: 1, Lab: 3, Loft: 2 }, 'Desk')
    const ids = await s.subs(6)
    const taken: RunId[] = []
    for (let i = 0; i < 4 && taken.length < 6; i++) taken.push(...(await Promise.all(['Desk', 'Lab', 'Loft'].map(name => s.ask(name)))).flat())
    assert.deepEqual(taken.toSorted(), ids.toSorted())
    const at = await s.where(ids)
    assert.deepEqual(['Desk', 'Lab', 'Loft'].map(name => at.filter(one => one === name).length), [1, 3, 2])
  }
})

test('a computer with another account, or with one that Legan can’t recognise, is never used only because it is free', async () => {
  for (const mark of [OTHER, null]) {
    const s = await world({ Desk: 1, Lab: 4 }, 'Desk', { Lab: [account('claude', mark)] })
    const ids = await s.subs(2)
    assert.deepEqual([(await s.ask('Lab')).length, await s.ask('Desk')], [0, [ids[0]]])
    await s.settled()
    assert.equal((await s.where(ids))[1], 'Waiting for “Desk”. This is next.')
  }
})

test('a chat of the person, and a named computer keep to their computer', async () => {
  const s = await world({ Desk: 1, Lab: 4 }, 'Desk')
  await s.sub()
  const own = await s.sub({ spread: false })
  const named = await s.sub({ pick: { ...PICK, machine: s.at['Desk']!.machineId } })
  assert.deepEqual(await s.where([own, named]), ['Waiting for “Desk”. This is next.', 'Waiting for “Desk”. 1 job is ahead.'])
  assert.deepEqual(await s.ask('Lab'), [])
})

test('the next message goes to the computer of the conversation, also when that one is full and another is free', async () => {
  const s = await world({ Desk: 1, Lab: 4 }, 'Desk')
  const [first] = await s.subs(1, { sessionId: 'sub-one' })
  await s.ask('Desk')
  await s.ends('Desk', first!)
  const own = await s.sub({ spread: false })
  assert.deepEqual(await s.ask('Desk'), [own])
  const next = await s.sub({ sessionId: 'sub-one', pick: null })
  assert.deepEqual(await s.where([next]), ['Waiting for “Desk”. This is next.'])
  assert.deepEqual(await s.ask('Lab'), [])
})

async function neverArrived() {
  const s = await world({ Desk: 1, Lab: 1 })
  const [first] = await s.subs(1)
  await s.ask('Desk')
  await s.ask('Lab')
  const [name] = await s.where([first!])
  const other = name === 'Desk' ? 'Lab' : 'Desk'
  return { ...s, first: first!, name: name!, other }
}

test('a run that never arrived goes back to the same computer, and to another one once that is away or removed', async () => {
  for (const wait of [30_000, LEASE_MS + 1]) {
    const s = await neverArrived()
    s.platform.clock.advance(wait)
    await s.runs.sweep()
    await s.settled()
    assert.equal((await s.run(s.first)).state, wait > LEASE_MS ? 'queued' : 'running')
    assert.deepEqual([(await s.claim(s.at[s.name]!)).map(({ id }) => id), (await s.claim(s.at[s.other]!)).length], [[s.first], 0])
    assert.equal((await s.run(s.first)).choice?.computer, 'same_source')
  }
  for (const leaves of ['offline', 'removed']) {
    const s = await neverArrived()
    s.platform.clock.advance(4 * 60_000)
    await s.poll(s.at[s.other]!)
    await s.runs.sweep()
    if (leaves === 'removed') assert.ok((await s.request('DELETE', `/api/machines/${s.at[s.name]!.machineId}`, { headers: s.person.headers })).status < 300)
    await s.settled()
    const run = await s.run(s.first)
    assert.ok(!run.queuedReason?.includes(s.name), `${leaves}: ${run.state} ${run.queuedReason}`)
    assert.deepEqual((await s.claim(s.at[s.other]!)).map(({ id }) => id), [s.first], leaves)
  }
})

test('two computers that ask two servers at the same moment never get a run twice, never get too many, and leave none behind', async t => {
  const s = await world({ Desk: 2, Lab: 3 }, 'Desk')
  const other = await s.beside()
  t.after(() => other.platform.close())
  other.platform.clock.now = s.platform.clock.now
  for (let round = 0; round < 12; round++) {
    const ids = await s.subs(5)
    const given: Record<string, { id: string; leaseToken: string }[]> = { Desk: [], Lab: [] }
    const ask = async (name: string, on: Pick<typeof s, 'poll'>) => {
      const commands = await on.poll(s.at[name]!, undefined, given[name]!.map(({ id }) => id))
      return commands.flatMap(command => (command.type === 'run' ? [command.run] : []))
    }
    for (let again = 0; again < 2; again++) {
      const [desk, lab] = await Promise.all([ask('Desk', s), ask('Lab', other)])
      given['Desk']!.push(...desk!)
      given['Lab']!.push(...lab!)
    }
    assert.deepEqual(Object.values(given).flat().map(({ id }) => id).toSorted(), ids.toSorted())
    assert.deepEqual([given['Desk']!.length, given['Lab']!.length], [2, 3])
    for (const [name, runs] of Object.entries(given)) for (const { id, leaseToken } of runs) await s.finish(s.at[name]!, id as RunId, leaseToken)
  }
})

test('a run that a computer holds without having reported is never given to another one while that computer is online, also when it is full', async () => {
  const s = await world({ Desk: 2, Lab: 1 }, 'Desk')
  const own = await s.sub({ spread: false })
  const first = await s.sub()
  assert.deepEqual(await s.ask('Desk'), [own, first])
  await s.finish(s.at['Desk']!, own, s.leases.get(own)!)
  const other = await s.sub({ spread: false })
  const [busy] = (await s.poll(s.at['Desk']!, undefined, [first])).flatMap(command => (command.type === 'run' ? [command.run] : []))
  assert.equal(busy?.id, other)
  s.platform.clock.advance(30_000)
  assert.equal((await s.report(s.at['Desk']!.token, other, busy.leaseToken, [{ seq: 1, type: 'started', sessionId: 'agent-session-2' }])).status, 200)
  await s.poll(s.at['Desk']!, undefined, [first, other])
  s.platform.clock.advance(LEASE_MS - 30_000 + 1)
  await s.poll(s.at['Desk']!, undefined, [first, other])
  assert.equal((await s.request('PUT', `/api/machines/${s.at['Desk']!.machineId}/at-once`, { headers: s.person.headers, body: { atOnce: 1 } })).status, 200)
  await s.runs.sweep()
  assert.deepEqual([(await s.run(first)).state, (await s.run(other)).state], ['queued', 'running'])
  assert.deepEqual(await s.claim(s.at['Lab']!), [])
})

test('the reason stays true when a start that never arrived is taken again', async () => {
  for (const [setting, reason] of [['usual', 'your_default'], ['chosen', 'picked']] as const) {
    const s = await world({ Desk: 1, Lab: 1 }, 'Desk')
    if (setting === 'chosen') await s.set({ machine: s.at['Lab']!.machineId, routes: { chat: { agent: 'claude', source: SHARED, model: null, machine: s.at['Desk']!.machineId } } })
    const [first] = await s.subs(1, setting === 'chosen' ? { pick: null } : {})
    const reasons = []
    for (let i = 0; i < 3; i++) {
      assert.deepEqual((await s.claim(s.at['Desk']!)).map(({ id }) => id), [first])
      reasons.push((await s.run(first!)).choice?.computer)
      s.platform.clock.advance(LEASE_MS + 1)
      await s.runs.sweep()
      await s.settled()
    }
    assert.deepEqual(reasons, [reason, reason, reason])
  }
})

async function buildThatWaits() {
  const s = await world({ Desk: 1, Lab: 1 }, 'Desk', { Lab: [account('claude', MARK)] })
  const [desk, lab] = [s.at['Desk']!, s.at['Lab']!]
  const beat = (at: Paired, running: string[] = []) => s.poll(at, undefined, running, undefined, at === desk ? { proxy: { address: '100.64.0.9:47810', name: null } } : {})
  const runsOf = (commands: Awaited<ReturnType<typeof beat>>) => commands.flatMap(command => (command.type === 'run' ? [command.run] : []))
  await beat(desk)
  const busy = await s.sub({ spread: false, pick: { ...PICK, machine: desk.machineId } })
  const [busyRun] = runsOf(await beat(desk))
  const { id: owner, source } = await s.keyOf(desk, 'codex')
  const work = { action: 'build', order: 'wor_1', key: 'WO-1', attempt: 1, title: 'Add it', repository: REPO, branch: 'legan/wo-1', from: null, account: owner, proxy: null } as WorkSpec
  const build = await s.start({ sessionId: 'wo-1', prompt: 'Build it.', pick: { source, machine: lab.machineId }, machineId: lab.machineId, work })
  assert.equal(build.queuedReason, 'Waiting for “Desk”. This is next.')
  return { ...s, desk, lab, beat, runsOf, busy, busyRun: busyRun!, build }
}

test('a sub-agent leaves the free place that an earlier build on two computers waits for, and goes on after it', async () => {
  const s = await buildThatWaits()
  const { desk, lab, beat, runsOf, busy, busyRun, build } = s
  const [first, second] = await s.subs(2)
  const kept = 'A free place is kept for a job that needs two computers.'
  assert.deepEqual(await s.where([first!, second!]), [`${AHEAD} ${kept}`, `Waiting for a free place on one of your computers. 2 jobs are ahead. ${kept}`])
  assert.deepEqual((await s.runs.choices(s.person.accountId, s.person.accountId, false)).map(({ name, load }) => [name, load.kept]).toSorted(), [['Desk', undefined], ['Lab', 1]])
  assert.deepEqual(runsOf(await beat(lab)), [])
  await s.finish(desk, busy, busyRun.leaseToken)
  assert.deepEqual(runsOf(await beat(desk)), [])
  const [building] = runsOf(await beat(lab))
  assert.equal(building?.id, build.id)
  await s.settled()
  assert.deepEqual(await s.where([first!, second!]), [NEXT, AHEAD])
  await s.finish(lab, build.id, building!.leaseToken, { type: 'failed', error: 'No.' })
  assert.deepEqual([runsOf(await beat(lab)).map(({ id }) => id), runsOf(await beat(desk)).map(({ id }) => id)], [[first], [second]])
})

test('a run that its computer has not taken after 5 seconds goes to the free one that asks, and not before', async () => {
  const s = await world({ Desk: 1, Lab: 1 }, 'Desk')
  const id = await s.sub()
  s.platform.clock.advance(UNTAKEN_MS - 1)
  assert.deepEqual(await s.ask('Lab'), [])
  s.platform.clock.advance(1)
  assert.deepEqual(await s.ask('Lab'), [id])
  assert.equal((await s.run(id)).choice?.computer, 'same_source')
  assert.deepEqual(await s.ask('Desk'), [])
})

test('the open request of the free computer looks again when the 5 seconds are over', async t => {
  const s = await world({ Desk: 1, Lab: 1 }, 'Desk')
  t.after(() => setPollHold(s.platform, 0))
  const id = await s.sub()
  s.platform.clock.advance(UNTAKEN_MS - 200)
  setPollHold(s.platform, 10_000)
  const began = performance.now()
  const asked = s.ask('Lab')
  await new Promise(resolve => setTimeout(resolve, 100))
  s.platform.clock.advance(200)
  assert.deepEqual(await asked, [id])
  assert.ok(performance.now() - began < 5000, 'it did not wait for the end of its request')
})

test('after 5 seconds no computer takes more than its places, and each run goes out once', async () => {
  const s = await world({ Desk: 2, Lab: 2 }, 'Desk')
  const ids = await s.subs(5)
  s.platform.clock.advance(UNTAKEN_MS)
  assert.deepEqual(await s.ask('Lab'), ids.slice(0, 2))
  assert.deepEqual(await s.ask('Desk'), ids.slice(2, 4))
  assert.deepEqual(await s.where(ids.slice(4)), [NEXT])
})

test('when the first computer is back in the moment the 5 seconds end, only one of the two gets the run', async t => {
  const s = await world({ Desk: 1, Lab: 1 }, 'Desk')
  const other = await s.beside()
  t.after(() => other.platform.close())
  other.platform.clock.now = s.platform.clock.now
  for (let round = 0; round < 12; round++) {
    const id = await s.sub()
    s.platform.clock.advance(UNTAKEN_MS)
    const given = await Promise.all([s.poll(s.at['Desk']!), other.poll(s.at['Lab']!)])
    const taken = given.map(commands => commands.flatMap(command => (command.type === 'run' ? [command.run] : [])))
    assert.deepEqual(taken.flat().map(run => run.id), [id])
    await s.finish(s.at[taken[0]!.length ? 'Desk' : 'Lab']!, id, taken.flat()[0]!.leaseToken)
  }
})

test('after 5 seconds a sub-agent still leaves the place that an earlier build on two computers waits for', async () => {
  const s = await buildThatWaits()
  const [first] = await s.subs(1)
  s.platform.clock.advance(UNTAKEN_MS)
  assert.deepEqual(s.runsOf(await s.beat(s.lab)), [])
  await s.finish(s.desk, s.busy, s.busyRun.leaseToken)
  assert.deepEqual(s.runsOf(await s.beat(s.desk)), [])
  assert.deepEqual(s.runsOf(await s.beat(s.lab)).map(({ id }) => id), [s.build.id])
  assert.equal((await s.run(first!)).state, 'queued')
})

test('after 5 seconds a named computer, a conversation and a chat of the person keep their computer', async () => {
  const s = await world({ Desk: 1, Lab: 4 }, 'Desk')
  const before = await s.sub({ sessionId: 'sub-one' })
  await s.ask('Desk')
  await s.ends('Desk', before)
  await s.sub({ sessionId: 'sub-one', pick: null })
  await s.sub({ spread: false })
  await s.sub({ pick: { ...PICK, machine: s.at['Desk']!.machineId } })
  s.platform.clock.advance(UNTAKEN_MS)
  assert.deepEqual(await s.ask('Lab'), [])
})

test('the open request of a full computer rests, also when a run has waited longer than 5 seconds', async t => {
  const s = await world({ Desk: 1, Lab: 1 }, 'Desk')
  t.after(() => setPollHold(s.platform, 0))
  await s.sub({ pick: { ...PICK, machine: s.at['Lab']!.machineId } })
  assert.equal((await s.ask('Lab')).length, 1)
  await s.sub()
  s.platform.clock.advance(UNTAKEN_MS + 1000)
  const { tx } = s.platform.db
  let looks = 0
  s.platform.db.tx = <T>(...work: Parameters<typeof tx<T>>) => { looks++; return tx<T>(...work) }
  t.after(() => { s.platform.db.tx = tx })
  setPollHold(s.platform, 1000)
  assert.deepEqual(await s.ask('Lab'), [])
  assert.ok(looks < 10, `${looks} transactions in one second`)
})
