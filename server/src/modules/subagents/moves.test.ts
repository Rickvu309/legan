import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { RunId } from '../../platform/index.ts'
import { inThisOrder } from '../../platform/testing/index.ts'
import type { RunSpec } from '../machines/index.ts'
import type { Bench, Computer } from './testing/bench.ts'
import { sourceOf } from './testing/bench.ts'
import { settle, sideBySide, type Other } from './testing/sideBySide.ts'
import { family } from './testing/turns.ts'
import { turnsIn } from '../runs/testing/turns.ts'

const laptops = new WeakMap<Bench, Promise<Computer>>()
const laptopOf = (s: Bench) => {
  const made = laptops.get(s) ?? s.pair('Laptop').then(async at => {
    await s.poll(at)
    await s.roomy(at)
    await s.settings({}, { machine: s.desk.machineId })
    return at
  })
  laptops.set(s, made)
  return made
}
const count = (text: string, part: string) => text.split(part).length - 1

async function scene(s: Bench, other: Other, subs: number) {
  const laptop = await laptopOf(s)
  const all = await family(s, subs)
  const { main, session, turns } = all
  await s.poll(laptop)
  const press = (on: Pick<Bench, 'app'>, path: string, body: object = {}) => on.app.request(path, { method: 'POST', headers: s.person.headers, body: JSON.stringify(body) })
  const move = async (on: Pick<Bench, 'app'> = s, to: Computer = laptop, id: string = main.id) => {
    const res = await press(on, `/api/runs/${id}/move`, { pick: { source: sourceOf('claude'), machine: to.machineId } })
    return { status: res.status, body: await res.json() as { run?: { id: string }; error?: { code: string } } }
  }
  const stops = () => s.report(main, [{ type: 'stopped' }])
  const takes = async (at: Computer) => (await s.poll(at)).filter(({ sessionId }) => sessionId === session)
  const ends = async (at: Computer, spec: RunSpec, text: string) => {
    const res = await s.call(`/api/runner/runs/${spec.id}/events`, at.token, { leaseToken: spec.leaseToken, events: [{ seq: 1, type: 'started', sessionId: `there-${spec.id.replace('_', '-')}` }, { seq: 2, type: 'done', text }] })
    assert.equal(res.status, 200, await res.text())
  }
  const live = async () => (await turns()).filter(({ state }) => ['queued', 'running', 'stopping'].includes(state))
  const inOrder = (jobs: ReadonlyArray<() => Promise<unknown>>) => inThisOrder(s.platform, tx => tx.query("select pg_advisory_xact_lock(hashtextextended('runs:' || $1 || ':' || $2, 0))", [s.me, session]), jobs)
  const finish = async () => {
    for (const { id } of await live()) await s.runs.stop(s.me, id)
    for (const at of [s.desk, laptop]) await s.poll(at)
    await settle(s, other)
  }
  return { ...all, laptop, press, move, stops, takes, ends, live, inOrder, finish }
}

const STAGES = ['before the press', 'after the press', 'after the stop', 'as the next work starts', 'after the next work started', 'while the next work runs'] as const

test('a sub-agent that ends at any moment of a move is not stopped, starts no second turn, and its answer comes once', async t => {
  await sideBySide(t, STAGES, async (s, other, stage) => {
    const { move, stops, takes, ends, specs, live, wakes, laptop, turns, subs, finish } = await scene(s, other, 2)
    const at = async (now: (typeof STAGES)[number]) => {
      if (now !== stage) return
      await s.done(specs[0]!, { text: 'Answer zero.' })
      if (now !== 'as the next work starts') await settle(s, other)
    }
    await at('before the press')
    assert.equal((await move(other)).status, 200)
    await at('after the press')
    await stops()
    if (stage === 'after the stop') await s.done(specs[0]!, { text: 'Answer zero.' })
    await Promise.all([at('as the next work starts'), s.drain(), other.platform.outbox.drain()])
    await settle(s, other)
    await at('after the next work started')
    assert.deepEqual((await live()).map(({ request }) => request.startsWith('move:')), [true])
    const [next] = await takes(laptop)
    assert.ok(next)
    await at('while the next work runs')
    assert.equal((await turns()).length, 2)
    assert.deepEqual([(await wakes()).length, (await s.run(subs[1]!.run)).stopRequested], [0, false])
    await ends(laptop, next, 'I gave it out.')
    await settle(s, other)
    await s.done(specs[1]!, { text: 'Answer one.' })
    await settle(s, other)
    const prompts = [next, ...await wakes()].map(({ prompt }) => prompt.split('About your sub-agents.').at(-1)!)
    assert.deepEqual(['Answer zero.', 'Answer one.'].map(words => prompts.reduce((sum, prompt) => sum + count(prompt, words), 0)), [1, 1], prompts.join('\n====\n'))
    await finish()
    return stage
  })
})

test('Stop against a move, in both orders and at every step: nothing goes on, and its sub-agents stop', async t => {
  await sideBySide(t, ['move first', 'stop first', 'after the stop', 'as the next work starts'], async (s, other, want) => {
    const { main, move, stops, press, live, inOrder, subs, finish } = await scene(s, other, 1)
    const stop = (on: Pick<Bench, 'app'>) => press(on, `/api/runs/${main.id}/stop`)
    if (want === 'stop first') await stop(other)
    const [moved] = want === 'move first' ? await inOrder([() => move(s)]) as [Awaited<ReturnType<typeof move>>] : [await move(s)]
    assert.equal(moved!.status, want === 'stop first' ? 409 : 200)
    if (want === 'move first') await stop(other)
    await stops()
    if (want === 'after the stop') await stop(other)
    await Promise.all([want === 'as the next work starts' && stop(s), s.drain(), other.platform.outbox.drain()])
    await settle(s, other)
    assert.deepEqual(await live(), [])
    assert.equal((await s.run(subs[0]!.run)).stopRequested, true)
    await finish()
    return want
  })
})

test('a message of the person at any step of a move never makes a second turn at work', async t => {
  await sideBySide(t, ['message first', 'move first', 'after the stop', 'as the next work starts'], async (s, other, want) => {
    const { move, stops, live, write, turns, inOrder, finish } = await scene(s, other, 0)
    const said: string[] = []
    const message = () => write().then(() => said.push('sent'), (error: { status: number }) => said.push(`${error.status}`))
    if (want === 'message first') await inOrder([message, () => move(other)])
    else if (want === 'move first') await inOrder([() => move(other), message])
    else await move(other)
    await stops()
    if (want === 'after the stop') await message()
    await Promise.all([want === 'as the next work starts' && message(), s.drain(), other.platform.outbox.drain()])
    await settle(s, other)
    assert.deepEqual([said, (await live()).length, (await turns()).length], [['409'], 1, 2])
    await finish()
    return want
  })
})

test('a wake-up that waits moves with the chat, and only one computer gets it', async t => {
  await sideBySide(t, ['move first', 'taken first'], async (s, other, want) => {
    const { main, move, specs, takes, wakes, laptop, turns, inOrder, live, finish } = await scene(s, other, 1)
    await s.done(main)
    await s.done(specs[0]!, { text: 'Answer zero.' })
    await settle(s, other)
    const [wake] = await wakes()
    assert.equal(wake?.state, 'queued')
    const got: RunSpec[][] = []
    const take = () => takes(s.desk).then(found => got.push(found))
    if (want === 'move first') await inOrder([() => move(other, laptop, wake.id)])
    else await take()
    if (want === 'taken first') assert.equal((await move(other, laptop, wake.id)).status, 200)
    else await take()
    assert.deepEqual(got.flat().map(({ id }) => id), want === 'taken first' ? [wake.id] : [])
    if (want === 'taken first') await s.report(got[0]![0]!, [{ type: 'stopped' }])
    await settle(s, other)
    const there = await takes(laptop)
    assert.equal(there.length, 1)
    assert.equal(count(there[0]!.prompt, 'Answer zero.'), 1)
    assert.deepEqual([(await live()).length, (await turns()).length], [1, want === 'taken first' ? 3 : 2])
    await finish()
    return want
  })
})

test('a second move to a third computer is refused while the first is on its way, and possible after it', async t => {
  const thirds = new WeakMap<Bench, Promise<Computer>>()
  await sideBySide(t, ['two at once', 'one after the other'], async (s, other, want) => {
    const { main, move, stops, laptop, live, turns, takes, ends, inOrder, finish } = await scene(s, other, 0)
    const made = thirds.get(s) ?? s.pair('Third').then(async at => (await s.poll(at), await s.roomy(at), at))
    thirds.set(s, made)
    const third = await made
    await s.poll(third)
    if (want === 'two at once') {
      const answers = await inOrder([() => move(s, laptop), () => move(other, third)]) as Awaited<ReturnType<typeof move>>[]
      assert.deepEqual(answers.map(({ status, body }) => [status, body.error?.code]), [[200, undefined], [409, 'already_moving']])
    } else await move(s, laptop)
    await stops()
    await settle(s, other)
    const [next] = await live()
    assert.ok(next)
    assert.equal((await move(other, third, next.id)).status, 200)
    const got = [await takes(laptop), await takes(third)]
    assert.deepEqual([...got.map(({ length }) => length), (await turns()).length], [0, 1, 2])
    assert.equal((await move(s, laptop, main.id)).body.run?.id, next.id)
    await ends(third, got[1]![0]!, 'Done.')
    await finish()
    return want
  })
})

test('a server that ends after any step of a move leaves one work, and the next server finishes it', async t => {
  await sideBySide(t, ['before the stop', 'before the start', 'inside the start', 'after the start'], async (s, other, want) => {
    const { main, session, move, stops, live, turns, takes, laptop, finish } = await scene(s, other, 0)
    await move(s)
    if (want === 'before the stop') assert.equal((await move(other)).status, 200)
    await stops()
    if (want === 'inside the start') {
      const { db } = s.platform
      const { tx } = db
      let broke = false
      db.tx = async <R>(...[work, ...more]: Parameters<typeof tx<R>>) => tx<R>(async held => {
        const answer = await work(held)
        if (!broke && (await turnsIn(held, s.me, session)).length > 1) {
          broke = true
          throw new Error('The server ended.')
        }
        return answer
      }, ...more)
      await s.drain().catch(() => {})
      db.tx = tx
      assert.ok(broke)
      assert.equal((await turns()).length, 1)
      s.platform.clock.advance(60_000)
      other.platform.clock.now = s.platform.clock.now
      await s.poll(laptop)
    }
    await other.platform.outbox.drain()
    if (want === 'after the start') await s.platform.db.tx(tx => s.platform.outbox.add(tx, 'runs.moves', `${main.id}:again`, { accountId: s.me, runId: main.id as RunId }))
    await settle(s, other)
    assert.deepEqual([(await live()).length, (await turns()).length], [1, 2])
    assert.deepEqual([(await takes(s.desk)).length, (await takes(laptop)).length], [0, 1])
    await finish()
    return want
  })
})

test('a sub-agent that moves gives its answer to the main chat once', async t => {
  await sideBySide(t, ['moved'], async (s, other) => {
    const { main, specs, subs, move, laptop, wakes, ends, finish } = await scene(s, other, 1)
    await s.done(main)
    assert.equal((await move(other, laptop, subs[0]!.run)).status, 200)
    await s.report(specs[0]!, [{ type: 'stopped' }])
    await settle(s, other)
    assert.equal((await wakes()).length, 0)
    const [next] = (await s.poll(laptop)).filter(({ sessionId }) => sessionId === specs[0]!.sessionId)
    assert.ok(next)
    await ends(laptop, next, 'Answer from there.')
    await settle(s, other)
    const all = await wakes()
    assert.deepEqual([all.length, count(all[0]!.prompt, 'Answer from there.')], [1, 1])
    await finish()
    return 'moved'
  })
})

test('an answer that the old work read by itself comes again with the next work, which has no memory of it', async t => {
  await sideBySide(t, ['read before'], async (s, other) => {
    const { main, specs, subs, move, stops, takes, laptop, wakes, ends, finish } = await scene(s, other, 1)
    await s.done(specs[0]!, { text: 'Answer zero.' })
    await settle(s, other)
    const { path, token } = main.tools!
    const read = await s.call(path, token, { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'read_chat', arguments: { chat: s.runs.search.nameOf(subs[0]!.session) } } })
    assert.match(await read.text(), /Answer zero\./)
    assert.equal((await move(other)).status, 200)
    await stops()
    await settle(s, other)
    const [next] = await takes(laptop)
    assert.equal(count(next!.prompt, 'Answer zero.'), 1)
    await ends(laptop, next!, 'I gave it out.')
    await settle(s, other)
    assert.deepEqual(await wakes(), [])
    await finish()
    return 'read before'
  })
})
