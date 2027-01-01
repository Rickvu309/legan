import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { RunId } from '../../platform/index.ts'
import { endedByEarlierServer } from '../runs/testing/turns.ts'
import { asker } from './testing/asks.ts'
import { CHAT, own, type Own } from './testing/ownLine.ts'

const MINUTE = 60_000
const HOUR = 60 * MINUTE

const WAYS: Record<string, { ends(s: Own): Promise<unknown>; comesBack(s: Own): Promise<unknown> }> = {
  'its start was never written down': {
    ends: s => endedByEarlierServer(s.platform.db, CHAT),
    comesBack: async s => { await s.tidy(); await s.drain() },
  },
  'its start was written down and comes late': { ends: async () => {}, comesBack: s => s.drain() },
}

async function away(way: (typeof WAYS)[string], forMs: number) {
  const s = await own()
  const main = await asker(s)
  const works = await s.working()
  const one = await s.waits('One')
  await s.waits('Two')
  const fromAgent = () => s.platform.db.tx(tx => s.runs.line.put(tx, s.me, { session: CHAT, person: s.me, from: main.sessionId, writtenBy: { by: 'agent', run: main.id as RunId }, key: 'line-agent', countsFor: main.id, message: 'From an agent', carries: [] }))
  await s.done(works)
  await way.ends(s)
  s.platform.clock.advance(forMs)
  return { ...s, one, fromAgent, comesBack: () => way.comesBack(s) }
}

for (const [name, way] of Object.entries(WAYS)) {
  test(`a message that should have started more than an hour ago waits for the person: ${name}`, async () => {
    const s = await away(way, HOUR + 1)
    await s.comesBack()
    assert.deepEqual(await s.messages(), ['Go'])
    assert.deepEqual((await s.line()).map(({ state, reason }) => [state, reason]), [['paused', 'away'], ['paused', 'away']])
    await s.tidy()
    await s.drain()
    assert.deepEqual(await s.messages(), ['Go'])
    assert.equal((await s.press('send', s.one.id)).state, 'waiting')
    await s.drain()
    assert.deepEqual([await s.messages(), (await s.line()).map(({ state, reason }) => [state, reason])], [['Go', 'One'], [['paused', 'away']]])
  })

  test(`within the hour the message starts by itself: ${name}`, async () => {
    for (const late of [HOUR - MINUTE, HOUR]) {
      const s = await away(way, late)
      await s.comesBack()
      assert.deepEqual([await s.messages(), (await s.line()).map(({ state, reason }) => [state, reason])], [['Go', 'One'], [['waiting', undefined]]], `${late} ms`)
    }
  })

  test(`a message of an agent starts also after more than an hour: ${name}`, async () => {
    const s = await away(way, HOUR + 1)
    await s.fromAgent()
    await s.comesBack()
    assert.deepEqual([await s.messages(), await s.states()], [['Go', 'From an agent'], ['paused', 'paused']])
  })

  test(`what the person writes after the hour starts, and the older messages wait: ${name}`, async () => {
    const s = await away(way, HOUR + 1)
    assert.ok((await s.send('New')).waiting)
    await s.comesBack()
    assert.deepEqual([await s.messages(), await s.states()], [['Go', 'New'], ['paused', 'paused']])
  })
}

test('a message that was sent again within the hour starts, however old the chat is', async () => {
  const s = await own()
  const works = await s.working()
  const { id } = await s.waits('One')
  await s.runs.stop(s.me, works.id as RunId)
  await s.report(works, [{ type: 'stopped' }])
  await s.drain()
  await s.working('New')
  await s.ends()
  s.platform.clock.advance(7 * 24 * HOUR)
  await s.press('send', id)
  s.platform.clock.advance(HOUR)
  await s.drain()
  assert.deepEqual([await s.messages(), await s.states()], [['Go', 'New', 'One'], []])
})

test('after work that failed the old messages start from the first one, once the person sends', async () => {
  const s = await own()
  const works = await s.working()
  await s.waits('One')
  await s.report(works, [{ type: 'failed', error: 'It broke.' }])
  await s.drain()
  s.platform.clock.advance(2 * HOUR)
  await s.tidy()
  await s.drain()
  assert.deepEqual([await s.messages(), (await s.line()).map(({ state, reason }) => [state, reason])], [['Go'], [['waiting', undefined]]])
  assert.ok((await s.send('New')).waiting)
  await s.drain()
  assert.deepEqual([await s.messages(), await s.states()], [['Go', 'One'], ['waiting']])
})

test('a message that waited for hours behind long work starts when that work ends', async () => {
  const s = await own()
  const works = await s.working()
  await s.waits('One')
  s.platform.clock.advance(3 * HOUR)
  await s.done(works)
  await s.drain()
  assert.deepEqual([await s.messages(), await s.states()], [['Go', 'One'], []])
})
