import assert from 'node:assert/strict'
import { test } from 'node:test'
import { setTimeout as sleep } from 'node:timers/promises'
import type { RunId } from '../../platform/index.ts'
import { createInTurn } from './inTurn.ts'
import { createStore } from './store.ts'
import { CALL } from './calls.ts'
import { open } from './testing/messagesNow.ts'
import { beside, lookerOf, wakeUpOf } from './testing/sideBySide.ts'
import { count, staying, TO_START, waits, type Staying } from './testing/stays.ts'
import { sayAs } from './testing/waiting.ts'
import { calm } from './testing/work.ts'

const ANSWER = 'It costs 900 in all.'
const sum = (texts: readonly string[]) => texts.reduce((all, text) => all + count(text, ANSWER), 0)

async function told(c: Staying, call: string) {
  await c.ends()
  return { inCall: count(call, ANSWER), later: await c.later(ANSWER) }
}

const begun = async ({ s, main }: Staying) => s.app.request(main.tools!.path, {
  method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${main.tools!.token}`, [CALL]: 'a'.repeat(32) },
  body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'start_subagent', arguments: TO_START } }),
})

const shortly = (c: Staying, waitMs: number, on: Parameters<typeof wakeUpOf>[0] = c.s) =>
  createInTurn({ platform: on.platform, store: createStore(on.platform), runs: on.runs, wakeUp: wakeUpOf(on), waitMs })
const heldBy = ({ s, main }: Staying, call = 'a'.repeat(32)) => ({ runId: main.id as RunId, workspace: s.me, person: s.me, session: main.sessionId, outside: false, web: true, starts: true, call })
const textOf = ({ text }: { text: string }) => text

test('when the time is over the call says that the work goes on, and the next turn brings the answer', async () => {
  const c = await staying()
  await c.begins(['price'], { wait: false })
  const sub = await c.work()
  const text = await shortly(c, 300).stay(heldBy(c), { sessions: [sub.sessionId], each: false, since: c.s.platform.clock.now() }, textOf, new AbortController().signal)
  assert.match(text, /^This call waited for up to 45 seconds, and the work still goes on\.$/)
  await c.s.done(sub, { text: ANSWER })
  assert.deepEqual(await told(c, text), { inCall: 0, later: 1 })
})

test('an answer at the moment when the time ends comes once, in the call or later, also while another server looks at the chat', async () => {
  const seen = await Promise.all([0, 1, 2, 3].map(async lane => {
    const c = await staying()
    const other = await beside(c.s)
    const found: number[] = []
    for (let i = 0; i < 5; i++) {
      await c.begins([`price-${i}`], { wait: false }, (i + 1).toString(16))
      const sub = await c.work()
      const on = lane % 2 ? other : c.s
      const call = shortly(c, 300, on).stay(heldBy(c, (i + 1).toString(16).repeat(32)), { sessions: [sub.sessionId], each: false, since: c.s.platform.clock.now() }, textOf, new AbortController().signal)
      await sleep(180 + i * 30 + lane * 7)
      await c.s.done(sub, { text: `${i} ${ANSWER}` })
      await Promise.all([lookerOf(other)(c.s.me, c.main.sessionId), lookerOf(c.s)(c.s.me, c.main.sessionId)])
      found.push(count(await call, ANSWER))
    }
    await c.ends()
    const later = await c.later(ANSWER)
    await other.platform.close()
    assert.equal(found.reduce((all, one) => all + one, 0) + later, 5, JSON.stringify({ found, later }))
    return found
  }))
  const all = seen.flat()
  assert.ok(all.includes(1) && all.includes(0), `both ends were met: ${JSON.stringify(seen)}`)
})

test('a broken connection tells nothing, and the same call again gets the answer', async () => {
  for (const isRepeated of [true, false]) {
    const c = await staying()
    const response = await begun(c)
    const sub = await c.work()
    await response.body!.cancel()
    await sleep(50)
    await c.s.done(sub, { text: ANSWER })
    await calm(c.s)
    await sleep(200)
    const call = isRepeated ? await sayAs(c.s, c.main, 'a', 'start_subagent', TO_START) : ''
    assert.deepEqual(await told(c, call), isRepeated ? { inCall: 1, later: 0 } : { inCall: 0, later: 1 })
  }
})

test('a server that restarts ends its calls without the answer, and the same call on the next one brings it', async () => {
  const c = await staying()
  const other = await beside(c.s)
  const call = c.begins(['price'], { on: other }, 'a')
  const sub = await c.work()
  await waits(call)
  const closes = other.platform.close()
  const first = await call.catch(() => '')
  await closes
  assert.equal(count(first, ANSWER), 0)
  const again = c.begins(['price'], {}, 'a')
  await waits(again)
  await c.s.done(sub, { text: ANSWER })
  assert.deepEqual(await told(c, await again), { inCall: 1, later: 0 })
})

test('a call on one server hears the end that reaches another one', async t => {
  const c = await staying()
  const other = await beside(c.s)
  t.after(() => other.platform.close())
  const call = c.begins(['price'], { on: other })
  const sub = await c.work()
  await waits(call)
  const at = performance.now()
  await c.s.done(sub, { text: ANSWER })
  const text = await call
  assert.ok(performance.now() - at < 3_000, 'it heard the end and did not only look again')
  assert.deepEqual(await told(c, text), { inCall: 1, later: 0 })
})

test('a turn that began with the answer of one sub-agent can wait for another one of the same request', async () => {
  const c = await staying()
  await c.begins(['one', 'two'], { wait: false, each: true })
  const [one, two] = await c.works(2)
  await c.s.done(one!, { text: 'First.' })
  await c.ends()
  const [wake] = (await c.turns()).slice(-1)
  const next = await c.s.works(wake!.id)
  await c.s.report(next, [])
  const call = c.begins(['two'], {}, 'a', next)
  await waits(call)
  await c.s.done(two!, { text: ANSWER })
  assert.equal(count(await call, ANSWER), 1)
  await c.ends(next)
  assert.equal(sum(await c.wakes()), 0)
})

test('a message of the person ends the call, and its turn brings the answer once', async () => {
  const s = await open()
  const spec = await s.begin()
  const call = sayAs(s, spec, 'a', 'start_subagent', TO_START)
  let sub
  for (let i = 0; !sub && i < 300; i++) {
    sub = (await s.polls([spec.id])).flatMap(one => (one.type === 'run' ? [one.run] : []))[0]
    await sleep(10)
  }
  await waits(call)
  await s.writes('In euros', { now: false })
  const text = await call
  assert.match(text, /This call stopped waiting because the person wrote meanwhile\. A message of theirs may wait until this turn ends, so finish soon\./)
  await s.done(sub!, { text: ANSWER })
  await s.says(spec, { type: 'done', text: 'So' })
  await s.drain()
  const { prompt } = await s.newest()
  assert.match(prompt, /In euros/)
  assert.equal(count(prompt, ANSWER), 1)
})

test('a call that waits starts no more sub-agents than one that doesn’t', async () => {
  const c = await staying()
  await c.begins(['one', 'two', 'three'], { wait: false })
  const refused = await c.begins(['four'])
  assert.match(refused, /^Not started, “four”/)
  assert.equal((await c.s.subagents.list(c.s.me, c.main.id)).length, 3)
})

test('a sub-agent that goes on by itself after a restart of its computer is waited for, and its stop is not told as a failure', async () => {
  const c = await staying()
  const call = c.begins(['price'])
  const sub = await c.work()
  await waits(call)
  await c.s.report(sub, [{ type: 'failed', reason: 'runner_restarted', error: 'The computer restarted.' }])
  await calm(c.s)
  await waits(call)
  await c.s.done(await c.work(), { text: ANSWER })
  const text = await call
  assert.equal(count(text, 'The computer restarted.'), 0)
  assert.deepEqual(await told(c, text), { inCall: 1, later: 0 })
})

test('a stop between the end of the sub-agent and the answer of the call leaves the answer untold', async () => {
  const c = await staying()
  const call = c.begins(['price'])
  const sub = await c.work()
  await waits(call)
  const said = call.then(() => 'an answer', () => 'nothing')
  await c.s.platform.db.tx(async tx => {
    await createStore(c.s.platform).hold(tx, c.s.me, c.main.sessionId)
    await c.s.done(sub, { text: ANSWER })
    await sleep(300)
    await c.s.runs.stop(c.s.me, c.main.id as RunId)
  })
  assert.equal(await said, 'nothing')
  await c.s.report(c.main, [{ type: 'stopped' }])
  await calm(c.s)
  assert.equal(await c.later(ANSWER), 1)
})

test('a connection that breaks between the end of the sub-agent and the answer of the call leaves the answer untold', async () => {
  const c = await staying()
  const response = await begun(c)
  const sub = await c.work()
  await c.s.platform.db.tx(async tx => {
    await createStore(c.s.platform).hold(tx, c.s.me, c.main.sessionId)
    await c.s.done(sub, { text: ANSWER })
    await sleep(300)
    await response.body!.cancel()
  })
  await sleep(200)
  assert.deepEqual(await told(c, ''), { inCall: 0, later: 1 })
})
