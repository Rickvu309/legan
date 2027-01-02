import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { RunSpec } from '../machines/index.ts'
import type { RunId } from '../../platform/index.ts'
import { building, evidence, REPOS } from './testing/builds.ts'
import { sourceOf, type Computer } from './testing/bench.ts'

const PROXY = { proxy: { address: '100.64.0.9:47810', name: null } }
const MINUTE = 60_000
const LEFT = 'd'.repeat(40)

async function started(works = true, { title, name = 'Laptop' }: { title?: string; name?: string } = {}) {
  const s = await building()
  await s.poll(s.desk, PROXY)
  const order = await s.add(title === undefined ? {} : { title })
  const main = await s.chat()
  await s.says(main, 'start_build', { order: order.key })
  const first = works ? await s.specOf(order) : null
  if (first) await s.report(first, [])
  const laptop = await s.pair(name)
  await s.poll(laptop, { repos: REPOS, ...PROXY })
  const moves = async (n = 1) => {
    const res = await s.app.request(`/api/factory/attempts/${order.id}:${n}/move`, { method: 'POST', headers: s.person.headers, body: JSON.stringify({ requestId: `move-${n}`, pick: { source: sourceOf('claude'), machine: laptop.machineId } }) })
    const text = await res.text()
    await s.drain()
    return { status: res.status, text }
  }
  const tells = async (at: Computer, spec: RunSpec, events: object[]) => {
    const res = await s.call(`/api/runner/runs/${spec.id}/events`, at.token, { leaseToken: spec.leaseToken, events })
    assert.equal(res.status, 200, await res.text())
    await s.drain()
  }
  const stopped = () => tells(s.desk, first!, [{ seq: 2, type: 'stopped' }])
  const keeps = async (facts: object) => {
    const res = await s.call(`/api/runner/runs/${first!.id}/unfinished`, s.desk.token, { leaseToken: first!.leaseToken, ...facts })
    assert.equal(res.status, 200, await res.text())
    await s.drain()
  }
  const attempt = async (n: number) => (await s.records.get(s.me, 'workAttempts', `${order.id}:${n}`))?.data
  const there = async () => {
    const spec = (await s.poll(laptop, PROXY)).find(one => one.work)
    assert.ok(spec, 'the build goes on there')
    return spec
  }
  const isBuilt = async (spec: RunSpec) => tells(laptop, spec, [{ type: 'started', sessionId: 'agent-there' }, ...(spec.work?.action === 'build' && spec.work.code ? [{ type: 'code', how: 'commit', from: 'computer' }] : []), { type: 'done', text: 'The reminder is there.', evidence: evidence(spec.work?.action === 'build' ? spec.work.branch ?? '' : '') }].map((event, i) => ({ seq: i + 1, ...event })))
  return { ...s, order, start: main, first, laptop, moves, tells, stopped, keeps, attempt, there, isBuilt }
}

test('a build that the person moves while it works stays the chat’s: no word at the move, and one at its end', async () => {
  const s = await started()
  const asked = await s.moves()
  assert.equal(asked.status, 200, asked.text)
  assert.match(await s.says(s.start, 'check_builds'), /is moving to “Laptop”, because the person asked for that/)
  await s.stopped()
  assert.match(await s.says(s.start, 'check_builds'), /is moving to “Laptop”/)
  assert.match(await s.says(s.start, 'start_build', { order: s.order.key }), /still goes on/)
  await s.done(s.start)
  await s.drain()
  assert.deepEqual(await s.wakes(s.start), [])
  await s.keeps({ commit: LEFT })
  assert.deepEqual([(await s.attempt(1))?.state, (await s.attempt(1))?.moving?.state, (await s.attempt(2))?.state], ['stopped', 'moved', 'queued'])
  assert.deepEqual(await s.wakes(s.start), [])
  assert.equal((await s.rows()).length, 1)
  const next = await s.there()
  await s.isBuilt(next)
  await s.drain()
  const wakes = await s.wakes(s.start)
  assert.equal(wakes.length, 1)
  assert.match(wakes[0]!.prompt, new RegExp(`${s.order.key} is built`))
  assert.doesNotMatch(wakes[0]!.prompt, /was stopped|before this one/)
})

test('the title of an order and the name of a computer stay inside their quotation marks while a build works and moves', async () => {
  const s = await started(true, { title: 'Plan” and more words', name: 'Lap” and top' })
  await s.drain()
  const line = async () => (await s.says(s.start, 'check_builds')).split('\n').find(one => one.startsWith(s.order.key))!
  assert.match(await line(), /^\S+ “Plan and more words”: is being built on “Desk” /)
  assert.equal((await s.moves()).status, 200)
  assert.match(await line(), /^\S+ “Plan and more words”: is moving to “Lap and top”, because/)
  await s.stopped()
  await s.keeps({ commit: LEFT })
  const next = await s.there()
  await s.tells(s.laptop, next, [{ seq: 1, type: 'started', sessionId: 'agent-there' }])
  assert.match(await line(), /^\S+ “Plan and more words”: is being built on “Lap and top” /)
  await s.done(s.start)
  await s.drain()
  await s.tells(s.laptop, next, [{ seq: 2, type: 'failed', error: 'It broke.' }])
  await s.drain()
  const [wake] = await s.wakes(s.start)
  const told = wake!.prompt.split('About the builds')[1]!
  assert.match(told, /Its title: Plan” and more words\n/)
  assert.doesNotMatch(told.replace(/Its title: [^\n]*/g, ''), /more words/)
})

test('a build that the person moves while it waits stays the chat’s, on its new computer', async () => {
  const s = await started(false)
  const asked = await s.moves()
  assert.equal(asked.status, 200, asked.text)
  await s.tells(s.laptop, await s.there(), [{ seq: 1, type: 'started', sessionId: 'agent-there' }])
  assert.match(await s.says(s.start, 'check_builds'), /is being built on “Laptop” for/)
  await s.done(s.start)
  await s.drain()
  assert.deepEqual(await s.wakes(s.start), [])
})

test('a moved build counts once to the builds at once and to those of a request', async () => {
  const s = await started()
  await s.moves()
  const more = [await s.add(), await s.add(), await s.add()]
  for (const { key } of more.slice(0, 2)) await s.says(s.start, 'start_build', { order: key })
  assert.match(await s.refuses(s.start, 'start_build', { order: more[2]!.key }), /already has 3 builds/)
  await s.stopped()
  assert.match(await s.refuses(s.start, 'start_build', { order: more[2]!.key }), /already has 3 builds/)
  await s.keeps({ why: 'nothing' })
  assert.ok(await s.attempt(2))
  assert.match(await s.refuses(s.start, 'start_build', { order: more[2]!.key }), /already has 3 builds/)
  await s.isBuilt(await s.there())
  await s.says(s.start, 'start_build', { order: more[2]!.key })
  assert.equal((await s.rows()).length, 4)
})

for (const when of ['while the first computer stops', 'while its code is on the way', 'after it went on there'] as const) for (const how of ['stop_build', 'Stop'] as const) test(`${how} in the chat reaches a build that moves ${when}, and wakes nobody`, async () => {
  const s = await started()
  await s.moves()
  if (when !== 'while the first computer stops') await s.stopped()
  if (when === 'after it went on there') await s.keeps({ why: 'nothing' })
  if (how === 'stop_build') assert.match(await s.says(s.start, 'stop_build', { order: s.order.key }), /is stopped/)
  else await s.runs.stop(s.me, s.start.id as RunId)
  await s.drain()
  if (when === 'while the first computer stops') await s.stopped()
  if (when !== 'after it went on there') await s.keeps({ commit: LEFT })
  if (how === 'stop_build') await s.done(s.start)
  else await s.report(s.start, [{ type: 'stopped' }])
  await s.drain()
  assert.equal(!!(await s.attempt(2)), when === 'after it went on there')
  const last = await s.attempt(when === 'after it went on there' ? 2 : 1)
  assert.equal(last?.state, 'stopped')
  assert.deepEqual((await s.poll(s.laptop)).filter(one => one.work), [])
  assert.deepEqual(await s.wakes(s.start), [])
})

test('a move that is refused ends the build for real: the chat hears that once, and what the person starts from its code is theirs', async () => {
  const s = await started()
  await s.moves()
  await s.stopped()
  await s.done(s.start)
  await s.drain()
  assert.deepEqual(await s.wakes(s.start), [])
  await s.machines.revoke(s.me, s.laptop.machineId)
  await s.keeps({ commit: LEFT })
  assert.deepEqual([(await s.attempt(1))?.state, (await s.attempt(1))?.moving?.state, await s.attempt(2)], ['stopped', 'refused', undefined])
  const [wake, ...more] = await s.wakes(s.start)
  assert.deepEqual(more, [])
  assert.match(wake!.prompt, new RegExp(`${s.order.key} was to move to another computer, but that didn’t work, so it has stopped\\. Its unfinished code is kept\\.`))
  assert.doesNotMatch(wake!.prompt, /by the person/)
  await s.done(await s.works(wake!.id))
  await s.post(`/factory/work-orders/${s.order.id}/attempts`, { requestId: 'own', from: 'unfinished' })
  assert.equal((await s.attempt(2))?.state, 'queued')
  const next = await s.chat({ sessionId: await s.sessionOf(s.start) })
  assert.match(await s.says(next, 'check_builds'), /was to move to another computer/)
  await s.refuses(next, 'stop_build', { order: s.order.key })
  await s.done(next)
  await s.ends(await s.specOf(s.order, 2), [{ type: 'failed', error: 'It broke.' }])
  await s.drain()
  assert.equal((await s.wakes(s.start)).length, 1)
})

test('a move that is canceled leaves the build where it is, and the chat hears only its end', async () => {
  const s = await started()
  await s.moves()
  await s.done(s.start)
  const res = await s.app.request(`/api/runs/${s.first!.id}/move/cancel`, { method: 'POST', headers: s.person.headers, body: '{}' })
  assert.equal(res.status, 200, await res.text())
  await s.drain()
  assert.deepEqual(await s.wakes(s.start), [])
  await s.tells(s.desk, s.first!, [{ seq: 2, type: 'done', text: 'The reminder is there.', evidence: evidence(s.first!.work?.action === 'build' ? s.first!.work.branch ?? '' : '') }])
  await s.drain()
  assert.deepEqual((await s.wakes(s.start)).map(({ prompt }) => /is built/.test(prompt)), [true])
})

test('a move whose code never came says why, and says nothing of code that is kept', async () => {
  const s = await started()
  await s.moves()
  await s.stopped()
  await s.done(s.start)
  s.platform.clock.advance(8 * 24 * 60 * MINUTE)
  await s.minute()
  const [wake, ...more] = await s.wakes(s.start)
  assert.deepEqual(more, [])
  assert.match(wake!.prompt, /was to move to another computer, but that didn’t work, so it has stopped\. The unfinished code didn’t come within seven days, so nothing was started\./)
  assert.doesNotMatch(wake!.prompt, /is kept/)
})

async function losesComputer(s: Awaited<ReturnType<typeof started>>) {
  for (let i = 0; i < 6; i++) {
    s.platform.clock.advance(15_000)
    await s.poll(s.laptop, PROXY)
  }
  await s.runs.sweep()
  await s.drain()
}

async function waitsLong(s: Awaited<ReturnType<typeof started>>) {
  for (let i = 0; i < 15; i++) {
    s.platform.clock.advance(MINUTE)
    await s.runs.sweep()
    await s.poll(s.laptop, PROXY)
    await s.minute()
  }
}

for (const when of ['before the person moves it', 'while it moves'] as const) for (const goes of ['goes on elsewhere', 'never goes on'] as const) test(`a build that loses its computer ${when} and ${goes} is told once`, async () => {
  const s = await started()
  if (when === 'while it moves') await s.moves()
  await losesComputer(s)
  if (when === 'before the person moves it') {
    assert.equal((await s.attempt(1))?.state, 'lost')
    const asked = await s.moves()
    assert.equal(asked.status, 200, asked.text)
  }
  await s.done(s.start)
  await waitsLong(s)
  assert.equal((await s.attempt(1))?.moving?.state, 'starting')
  assert.deepEqual(await s.wakes(s.start), [])
  if (goes === 'goes on elsewhere') {
    await s.poll(s.desk, PROXY)
    await s.keeps({ commit: LEFT })
    await s.isBuilt(await s.there())
  } else {
    s.platform.clock.advance(8 * 24 * 60 * MINUTE)
    await s.minute()
  }
  await waitsLong(s)
  assert.deepEqual((await s.wakes(s.start)).map(({ prompt }) => (/is built/.test(prompt) ? 'built' : /was to move to another computer, but that didn’t work/.test(prompt) ? 'not moved' : prompt)), [goes === 'goes on elsewhere' ? 'built' : 'not moved'])
  assert.equal((await s.rows()).length, 1)
})

test('an order that waited in line, started and is then moved stays one start of the chat, with one word at its end', async () => {
  const s = await building()
  await s.poll(s.desk, PROXY)
  const blocker = await s.add()
  const order = await s.add({ blockedBy: [blocker.id] })
  const main = await s.chat()
  assert.match(await s.says(main, 'start_build', { order: order.key }), /in line and not started yet/)
  await s.post(`/factory/work-orders/${order.id}/links`, { requestId: 'free', blockedBy: [] })
  await s.drain()
  await s.look()
  const first = await s.specOf(order)
  await s.report(first, [])
  const laptop = await s.pair('Laptop')
  await s.poll(laptop, { repos: REPOS, ...PROXY })
  await s.post(`/factory/attempts/${order.id}:1/move`, { requestId: 'move', pick: { source: sourceOf('claude'), machine: laptop.machineId } })
  await s.drain()
  await s.report(first, [{ type: 'stopped' }])
  const res = await s.call(`/api/runner/runs/${first.id}/unfinished`, s.desk.token, { leaseToken: first.leaseToken, why: 'nothing' })
  assert.equal(res.status, 200, await res.text())
  await s.drain()
  await s.done(main)
  await s.drain()
  assert.deepEqual(await s.wakes(main), [])
  const next = (await s.poll(laptop, PROXY)).find(one => one.work)
  assert.ok(next?.work?.action === 'build', 'the build goes on there')
  const sent = await s.call(`/api/runner/runs/${next.id}/events`, laptop.token, { leaseToken: next.leaseToken, events: [{ seq: 1, type: 'started', sessionId: 'agent-there' }, { seq: 2, type: 'done', text: 'The reminder is there.', evidence: evidence(next.work.branch ?? '') }] })
  assert.equal(sent.status, 200, await sent.text())
  await s.drain()
  assert.deepEqual((await s.wakes(main)).map(({ prompt }) => /is built/.test(prompt)), [true])
  assert.equal((await s.rows()).length, 1)
})
