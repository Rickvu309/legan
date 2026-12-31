import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { RunSpec } from '../machines/index.ts'
import { CALL } from './calls.ts'
import { building, type Building } from './testing/builds.ts'

const ID = 'a1'.repeat(16)
const NEW = 'b2'.repeat(16)

async function call({ app }: Building, { tools }: RunSpec, name: string, input: object, id = ID): Promise<string> {
  const res = await app.request(tools!.path, {
    method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${tools!.token}`, [CALL]: id },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: input } }),
  })
  assert.equal(res.status, 200)
  const { result } = await res.json() as { result: { content: { text: string }[]; isError?: boolean } }
  return `${result.isError ? 'refused: ' : ''}${result.content[0]!.text}`
}

test('a start that comes again with the same id gets the first answer and builds nothing more, also after the build ended', async () => {
  const s = await building()
  const order = await s.add()
  const main = await s.chat()
  const ask = (id?: string) => call(s, main, 'start_build', { order: order.key }, id)
  const both = await Promise.all([ask(), ask()])
  assert.equal((await s.rows()).length, 1)
  assert.ok(both.some(text => /is being built/.test(text)), both.join('\n'))
  const first = await ask()
  await s.ends(await s.specOf(order), [{ type: 'failed', error: 'It broke.' }])
  assert.equal(await ask(), first)
  assert.equal((await s.rows()).length, 1)
  assert.match(await ask(NEW), /is being built/)
  assert.equal((await s.rows()).length, 2)
})

test('a stop that comes again with the same id stops only what it stopped the first time', async () => {
  const s = await building()
  const order = await s.add()
  const main = await s.chat()
  await s.says(main, 'start_build', { order: order.key })
  const first = await call(s, main, 'stop_build', { order: order.key })
  assert.match(first, /is stopped/)
  await s.drain()
  assert.match(await s.says(main, 'start_build', { order: order.key }), /is being built/)
  assert.equal(await call(s, main, 'stop_build', { order: order.key }), first)
  assert.equal((await s.run((await s.runOf(order, 2))!)).stopRequested, false)
  assert.match(await call(s, main, 'stop_build', { order: order.key }, NEW), /is stopped/)
})

test('one id with two orders is two starts', async () => {
  const s = await building()
  const main = await s.chat()
  for (const { key } of [await s.add(), await s.add()]) assert.match(await call(s, main, 'start_build', { order: key }), new RegExp(`^${key} is being built`))
  assert.equal((await s.rows()).length, 2)
})

function forgetsOnce({ platform: { db } }: Building): () => void {
  const { tx } = db
  db.tx = async <R>(...[work, ...more]: Parameters<typeof tx<R>>) => tx<R>(async held => {
    const query = held.query.bind(held)
    held.query = ((sql: string, values?: unknown[]) => {
      if (/update subagents_runs set calls/.test(String(sql))) throw new Error('killed')
      return query(sql, values)
    }) as typeof held.query
    return work(held)
  }, ...more)
  return () => { db.tx = tx }
}

async function cutOff(s: Building, main: RunSpec, name: string, input: object) {
  const works = forgetsOnce(s)
  const said = await call(s, main, name, input).catch(() => 'no answer')
  works()
  assert.doesNotMatch(said, /is being built|is stopped|in line/)
}

test('a start that was cut off before its answer was kept builds nothing more when it comes again', async () => {
  const s = await building()
  const order = await s.add()
  const main = await s.chat()
  await cutOff(s, main, 'start_build', { order: order.key })
  assert.equal((await s.rows()).length, 1)
  assert.match(await call(s, main, 'start_build', { order: order.key }), /still goes on, so nothing new started/)
  assert.equal((await s.rows()).length, 1)
  assert.equal(await s.runOf(order, 2), undefined)
  await s.done(main)
  await s.built(order)
  assert.equal((await s.wakes(main)).length, 1)
})

test('a start that was cut off and comes again after its build ended starts none, and says that it ended', async () => {
  const s = await building()
  const order = await s.add()
  const main = await s.chat()
  await cutOff(s, main, 'start_build', { order: order.key })
  await s.ends(await s.specOf(order), [{ type: 'failed', error: 'It broke.' }])
  assert.match(await call(s, main, 'start_build', { order: order.key }), /has ended already/)
  assert.equal((await s.rows()).length, 1)
  assert.equal(await s.runOf(order, 2), undefined)
  assert.match(await call(s, main, 'start_build', { order: order.key }, NEW), /is being built/)
  assert.equal((await s.rows()).length, 2)
})

test('a stop that was cut off before its answer was kept leaves a newer build alone when it comes again', async () => {
  const s = await building()
  const order = await s.add()
  const main = await s.chat()
  await s.says(main, 'start_build', { order: order.key })
  await cutOff(s, main, 'stop_build', { order: order.key })
  await s.drain()
  assert.match(await s.says(main, 'start_build', { order: order.key }), /is being built/)
  assert.match(await call(s, main, 'stop_build', { order: order.key }), /is stopped/)
  assert.equal((await s.run((await s.runOf(order, 2))!)).stopRequested, false)
  assert.deepEqual((await s.rows()).map(row => row.stopped_by), ['main_agent', null])
})
