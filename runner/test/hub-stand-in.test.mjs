import './made-up-homes.mjs'
import assert from 'node:assert/strict'
import { request } from 'node:http'
import { test } from 'node:test'
import { readAddress } from '../hub-accounts.mjs'
import { createDoor } from '../hub.mjs'
import { ask, listen, standInProvider } from './hub-provider.mjs'

const account = address => ({ id: 'a1', kind: 'key', label: 'Work key', form: 'anthropic', address, key: 'made-up-provider-key', models: null, on: true })

async function bare(port) {
  return new Promise((ok, no) => {
    const req = request({ host: '127.0.0.1', port, method: 'POST', path: '/v1/messages', agent: false }, res => {
      res.resume()
      ok(res.statusCode)
    })
    req.on('error', no)
    req.end('{}')
  })
}

test('a call to the bare port is not counted and is shown, and a call through a hub is counted as before', async t => {
  const provider = await standInProvider(t)
  const { port } = new URL(provider.address)
  assert.equal(readAddress(provider.address), provider.address)
  assert.equal(readAddress(`${provider.address}/v1/`), provider.address)
  assert.equal(await bare(port), 404)
  assert.deepEqual(provider.requests, [])
  const door = createDoor({
    admit: async () => ({ caller: { id: 'c1', name: 'Laptop' }, done() {} }),
    accounts: () => [account(provider.address)],
    usage: { begin() {}, add() {} },
  })
  const doorPort = await listen(door.server)
  t.after(() => door.close({ waitMs: 0 }))
  const through = await ask(doorPort, { path: '/v1/messages?beta=true', body: '{"model":"m"}' })
  assert.equal(through.status, 200)
  assert.deepEqual([provider.requests.length, provider.requests[0].path, String(provider.requests[0].body)], [1, '/v1/messages?beta=true', '{"model":"m"}'])
})

test('a request the hub refuses is not passed on', async t => {
  const provider = await standInProvider(t)
  const door = createDoor({
    admit: async () => ({ status: 401, message: 'No.' }),
    accounts: () => [account(provider.address)],
    usage: { begin() {}, add() {} },
  })
  const port = await listen(door.server)
  t.after(() => door.close({ waitMs: 0 }))
  const refused = await ask(port, { body: '{"model":"m"}' })
  assert.equal(refused.status, 401)
  assert.equal(provider.requests.length, 0)
})
