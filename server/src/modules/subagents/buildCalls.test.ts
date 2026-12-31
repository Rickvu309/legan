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
