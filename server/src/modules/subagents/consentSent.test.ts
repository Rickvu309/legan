import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { RunId } from '../../platform/index.ts'
import { agreeing, SAYS } from './testing/consent.ts'
import { laptopFor, movesTo } from './testing/moving.ts'
import { beside } from './testing/sideBySide.ts'
import { calm, give, news, TO, turnsOf, working, workplace } from './testing/work.ts'

test('a yes to a question sends it once, and the answer starts one turn of the chat that asked', async () => {
  const t = await agreeing()
  await t.write(t.main, 'ask')
  await t.s.done(t.main)
  await calm(t.s)
  assert.deepEqual(await t.press('yes'), { state: 'sent' })
  const copy = await t.copy()
  assert.match(copy.prompt, /What does it cost/)
  assert.deepEqual(await t.woken(), [], 'not only for the yes')
  await t.s.done(copy, { text: 'It is 700.' })
  const wakes = await t.woken()
  assert.equal(wakes.length, 1)
  assert.match(wakes[0]!.prompt, /It is 700/)
  assert.deepEqual([await t.copies(), await t.there()], [1, ['How much is it?']])
  assert.deepEqual((await t.rows()).map(({ state, message }) => [state, message]), [['sent', '']])
})

test('a yes to work puts it into the other chat once, and its end starts one turn', async () => {
  const t = await agreeing()
  await t.write(t.main, 'work')
  await t.s.done(t.main)
  await calm(t.s)
  assert.deepEqual(await t.press('yes'), { state: 'sent' })
  const spec = await working(t.s)
  assert.deepEqual(await t.there(), ['How much is it?', SAYS.work])
  await t.s.done(spec, { text: 'The offer is ready.' })
  const wakes = await t.woken()
  assert.equal(wakes.length, 1)
  assert.match(wakes[0]!.prompt, /The offer is ready/)
})

test('a yes to reading starts one turn that may read it', async () => {
  const t = await agreeing()
  await t.read(t.main)
  await t.s.done(t.main)
  await calm(t.s)
  await t.press('yes')
  const [wake, ...more] = await t.woken()
  assert.ok(wake && !more.length)
  assert.match(wake.prompt, /chat-prices00[^]*open to you now/)
  assert.doesNotMatch(wake.prompt, /It costs 700/)
  await t.s.report(wake, [])
  assert.match((await t.read(wake)).text, /It costs 700/)
  await t.s.done(wake)
  assert.equal((await t.woken()).length, 1)
})

test('two servers that get a yes at the same moment send once', async t0 => {
  for (const kind of ['ask', 'work'] as const) {
    const t = await agreeing()
    const other = await beside(t.s)
    t0.after(() => other.platform.close())
    await t.write(t.main, kind)
    await t.s.done(t.main)
    const [wish] = await t.open()
    const answers = await Promise.all([t.press('yes', t.s, wish!.id), t.press('yes', other, wish!.id)])
    assert.deepEqual(answers.map(({ state }) => state), ['sent', 'sent'])
    await calm(t.s)
    assert.deepEqual([await t.copies(), (await t.there()).length], [1, kind === 'work' ? 2 : 1])
  }
})

test('a yes and a no at the same moment give one result, and only a yes sends', async t0 => {
  for (let i = 0; i < 4; i++) {
    const t = await agreeing()
    const other = await beside(t.s)
    t0.after(() => other.platform.close())
    await t.write(t.main, 'work')
    const [wish] = await t.open()
    await Promise.all([t.press('yes', t.s, wish!.id), t.press('no', other, wish!.id)])
    const [state] = await t.states()
    assert.equal((await t.there()).length, state === 'work sent' ? 2 : 1, state)
  }
})

test('after a stop, a deletion or a changed setting a yes sends nothing', async () => {
  const changes = {
    stop: async (t: Awaited<ReturnType<typeof agreeing>>) => { await t.s.runs.stop(t.s.me, t.main.id as RunId) },
    deletion: async (t: Awaited<ReturnType<typeof agreeing>>) => { await t.s.write('agentSessions', TO, null) },
    setting: async (t: Awaited<ReturnType<typeof agreeing>>) => { await t.s.settings({}, { otherChats: 'named' }) },
  }
  for (const [name, change] of Object.entries(changes)) for (const kind of ['ask', 'work'] as const) {
    const t = await agreeing()
    await t.write(t.main, kind)
    const [wish] = await t.open()
    await change(t)
    assert.equal((await t.press('yes', t.s, wish!.id)).state, 'gone', `${name}, ${kind}`)
    await calm(t.s)
    assert.equal(await t.copies(), 0, `${name}, ${kind}`)
  }
})

test('work that waits in the line does not start once the setting asks first and nobody agreed', async () => {
  const { s, main } = await workplace()
  const busy = await s.main({ sessionId: TO, message: 'Mine first' })
  await s.report(busy, [])
  await give(s, main)
  await s.settings({}, { otherChats: 'ask' })
  await s.done(busy)
  await s.done(main)
  await calm(s)
  assert.deepEqual((await turnsOf(s)).map(({ message }) => message), ['How much is it?', 'Mine first'])
  assert.match((await news(s, main)).join('\n'), /has not agreed to this/)
})

test('a waiting request brings the chat to the Inbox once', async () => {
  const t = await agreeing()
  await t.write(t.main, 'ask')
  const inbox = async () => (await t.s.records.list(t.s.me, 'inbox')).filter(({ data }) => data?.['session'] === t.main.sessionId).map(({ data }) => String(data!['outcome']))
  await calm(t.s)
  assert.deepEqual(await inbox(), [], 'not while it works')
  await t.s.done(t.main)
  await calm(t.s)
  assert.deepEqual(await inbox(), ['waiting_input'])
  const told = async () => JSON.stringify((await t.s.records.list(t.s.me, 'inbox')).map(({ data }) => data))
  const before = await told()
  t.s.platform.clock.advance(60_000)
  await calm(t.s)
  assert.equal(await told(), before)
})

async function moved(first: (t: Awaited<ReturnType<typeof agreeing>>) => Promise<unknown>) {
  const t = await agreeing()
  await first(t)
  const next = await movesTo(t.s, t.main, await laptopFor(t.s))
  return { ...t, next }
}

test('a request stays open while the work moves to another computer, and the yes still counts there', async () => {
  const t = await moved(one => one.read(one.main))
  assert.deepEqual(await t.states(), ['read open'])
  assert.deepEqual(await t.press('yes'), { state: 'sent' })
  assert.match((await t.read(t.next)).text, /It costs 700/)
})

test('a no still counts after the work moved to another computer', async () => {
  const t = await moved(async one => {
    await one.write(one.main, 'ask')
    await one.press('no')
  })
  const { text, isError } = await t.write(t.next, 'ask')
  assert.ok(isError)
  assert.match(text, /said no/)
})

test('a stop after the move closes the request', async () => {
  const t = await moved(one => one.write(one.main, 'work'))
  const [wish] = await t.open()
  await t.s.runs.stop(t.s.me, t.next.id as RunId)
  assert.equal((await t.press('yes', t.s, wish!.id)).state, 'gone')
  await calm(t.s)
  assert.deepEqual(await t.there(), ['How much is it?'])
})

test('an agreed question that its computer doesn’t take is answered on another one, without a second request to the person', async () => {
  const t = await agreeing()
  const laptop = await laptopFor(t.s)
  await t.write(t.main, 'ask')
  await t.s.done(t.main)
  await calm(t.s)
  assert.deepEqual(await t.press('yes'), { state: 'sent' })
  await calm(t.s)
  assert.ok(!(await t.s.poll(laptop)).length, 'the first computer still has time')
  t.s.platform.clock.advance(5000)
  await calm(t.s)
  const copy = (await t.s.poll(laptop)).find(({ sessionId }) => sessionId.startsWith('ask-'))
  assert.ok(copy, 'the other computer answers')
  assert.ok(!(await t.s.poll(t.s.desk)).some(({ sessionId }) => sessionId.startsWith('ask-')))
  const res = await t.s.call(`/api/runner/runs/${copy.id}/events`, laptop.token, { leaseToken: copy.leaseToken, events: [{ seq: 1, type: 'started', sessionId: 'agent-there' }, { seq: 2, type: 'done', text: 'It says 700.' }] })
  assert.equal(res.status, 200)
  const wakes = await t.woken()
  assert.equal(wakes.length, 1)
  assert.match(wakes[0]!.prompt, /It says 700/)
  assert.deepEqual([await t.states(), await t.open(), await t.copies()], [['ask sent'], [], 1])
})
