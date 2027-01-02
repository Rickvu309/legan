import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { ChatBuild, SubagentsChat } from '../../../../shared/index.ts'
import { testSignIn } from '../identity/index.ts'
import { building, type Building } from './testing/builds.ts'
import { shared } from './testing/shared.ts'

type Spec = Awaited<ReturnType<Building['chat']>>

async function readOf(s: Building, main: Spec, headers = s.person.headers): Promise<{ status: number; builds: ChatBuild[]; text: string }> {
  const res = await s.app.request(`/api/subagents/chats/${await s.sessionOf(main)}`, { headers })
  const text = await res.text()
  const answer = JSON.parse(text) as SubagentsChat
  return { status: res.status, builds: 'main' in answer ? answer.main.builds ?? [] : [], text }
}

const seen = async (s: Building, main: Spec) => (await readOf(s, main)).builds
const stateOf = async (s: Building, id: string) => (await s.records.get(s.me, 'workAttempts', id))?.data?.state as string

async function begins(s: Building, main: Spec, more: Parameters<Building['add']>[0] = {}) {
  const order = await s.add(more)
  await s.says(main, 'start_build', { order: order.key })
  return order
}

async function stopsWhatItCounts(s: Building, main: Spec, most: number) {
  const before = await seen(s, main)
  const counted = before.filter(one => one.stops)
  assert.equal(counted.length, most, JSON.stringify(before))
  const states = new Map(await Promise.all(before.flatMap(({ attempt }) => (attempt ? [stateOf(s, attempt).then(state => [attempt, state] as const)] : []))))
  await s.runs.stop(s.me, main.id)
  await s.report(main, [{ type: 'stopped' }])
  await s.drain()
  const after = await seen(s, main)
  assert.deepEqual(after.filter(one => one.withChat).map(({ order }) => order), counted.map(({ order }) => order))
  assert.deepEqual(after.filter(one => one.stops), [])
  for (const one of before) {
    const now = after.find(({ order }) => order === one.order)!
    if (!one.attempt) assert.equal(now.line, 'out')
    else if (one.stops) assert.ok(/stopp/.test(await stateOf(s, one.attempt)) || (await s.run((await s.runOf({ id: one.order }))!)).stopRequested, one.attempt)
    else assert.equal(await stateOf(s, one.attempt), states.get(one.attempt))
  }
}

test('the chat counts exactly the builds that its Stop then stops: at work, asking and in line, but none that ended', async () => {
  const s = await building()
  const main = await s.chat()
  await s.built(await begins(s, main))
  await s.ends(await s.specOf(await begins(s, main)), [{ type: 'failed', error: 'It broke.' }])
  const works = await begins(s, main)
  await s.report(await s.specOf(works), [])
  await s.ends(await s.specOf(await begins(s, main)), [{ type: 'question', text: 'Which year?' }])
  const waits = await begins(s, main, { blockedBy: [works.id] })
  assert.deepEqual((await seen(s, main)).at(-1), { order: waits.id, attempt: null, line: 'waits', stops: true })
  await stopsWhatItCounts(s, main, 3)
})

test('a build that lost its computer is counted, because Stop reaches it', async () => {
  const s = await building()
  const main = await s.chat()
  await s.report(await s.specOf(await begins(s, main)), [])
  await s.done(main)
  s.platform.clock.advance(61_000)
  await s.runs.sweep()
  await s.drain()
  const [lost] = await seen(s, main)
  assert.equal(lost?.lostAt, (await s.run(await s.runOf({ id: lost!.order }) ?? '')).lostAt, 'the page reads since when it is lost')
  assert.ok(lost?.lostAt)
  const next = await s.chat({ sessionId: await s.sessionOf(main) })
  await stopsWhatItCounts(s, next, 1)
})

test('what an earlier Stop stopped is not counted again after the next one', async () => {
  const s = await building()
  const main = await s.chat()
  await begins(s, main)
  await stopsWhatItCounts(s, main, 1)
  s.platform.clock.advance(1000)
  const next = await s.chat({ sessionId: await s.sessionOf(main) })
  await stopsWhatItCounts(s, next, 0)
  s.platform.clock.advance(1000)
  const last = await s.chat({ sessionId: await s.sessionOf(main) })
  await begins(s, last)
  await stopsWhatItCounts(s, last, 1)
})

test('the read gives ids only, and nothing of a work order that is gone', async () => {
  const s = await building()
  const main = await s.chat()
  const [stays, goes] = [await begins(s, main), await begins(s, main)]
  const { builds, text } = await readOf(s, main)
  assert.deepEqual(builds.map(one => Object.keys(one).toSorted()), [['attempt', 'line', 'order', 'stops'], ['attempt', 'line', 'order', 'stops']])
  for (const { key } of [stays, goes]) assert.ok(!text.includes(key))
  await s.records.mutate(s.me, 'server:factory', [{ mutationId: 'factory:gone', collection: 'workOrders', id: goes.id, op: 'delete' }])
  await s.drain()
  assert.deepEqual((await seen(s, main)).map(({ order }) => order), [stays.id])
  await s.write('projects', 'portal', null)
  await s.drain()
  assert.ok(!(await readOf(s, main)).text.includes(stays.id))
})

test('another person reads no build of the chat, also in a workspace that both share', async () => {
  const s = await building()
  const main = await s.chat()
  const order = await begins(s, main)
  const other = await testSignIn(s.app, s.platform)
  const { member, put } = await shared(s)
  await put('Workspace')
  for (const headers of [other.headers, member]) {
    const { status, text } = await readOf(s, main, headers)
    assert.equal(status, 404)
    assert.ok(!text.includes(order.id))
  }
})
