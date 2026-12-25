import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtempSync, rmSync, truncateSync, writeFileSync } from 'node:fs'
import { connect, createServer, type AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { text } from 'node:stream/consumers'
import { setTimeout as sleep } from 'node:timers/promises'
import { after, test } from 'node:test'
import { serve } from '@hono/node-server'
import { modules } from './modules.ts'
import { testSignIn } from './modules/identity/index.ts'
import { testApp } from './platform/testing/index.ts'

const API = new URL('../../runner/api.mjs', import.meta.url).href
const RUN = 'run_00000000000000000000000000'
const FILE_BYTES = 50 * 1024 * 1024 + 64 * 1024
const PIECE = 64 * 1024

const { app, platform } = await testApp(modules)
const { headers } = await testSignIn(app, platform)
const { code: pairing } = (await (await app.request('/api/machines/pairing', { method: 'POST', headers })).json()) as { code: string }
const paired = await app.request('/api/runner/pair', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code: pairing, name: 'Desk', os: 'Linux' }) })
const { token } = (await paired.json()) as { token: string }
const dir = mkdtempSync(join(tmpdir(), 'legan-refusal-'))
const file = join(dir, 'result.bin')
writeFileSync(file, '')
const server = serve({ fetch: app.fetch, port: 0, hostname: '127.0.0.1' })
await once(server, 'listening')
const port = (server.address() as AddressInfo).port

const slow = createServer(near => {
  const far = connect(port, '127.0.0.1')
  near.on('error', () => far.destroy())
  far.on('error', () => near.destroy())
  far.pipe(near)
  near.on('data', data => {
    near.pause()
    far.write(data)
    void sleep(20 * Math.ceil(data.length / PIECE)).then(() => near.resume())
  })
  near.on('end', () => far.end())
})
slow.listen(0, '127.0.0.1')
await once(slow, 'listening')
after(async () => {
  slow.close()
  if ('closeAllConnections' in server) server.closeAllConnections()
  server.close()
  rmSync(dir, { recursive: true, force: true })
  await platform.close()
})

const CODE = `
import { createApi } from '${API}'
const [port, token, unnamed, call, bytes, file] = process.argv.slice(1)
if (unnamed === 'true') {
  const { fetch } = globalThis
  globalThis.fetch = (url, init) => {
    const { headers, body } = new Request(url, init)
    return fetch(url, { ...init, headers, body, duplex: 'half' })
  }
}
const { poll, hub, events, artifact } = createApi({ server: 'http://127.0.0.1:' + port, token })
const long = 'x'.repeat(call === 'artifact' ? 0 : Number(bytes))
const calls = { poll: () => poll({ long }), usage: () => hub.usage({ long }), events: () => events('${RUN}', 'lease', [{ seq: 1, type: 'text', text: long }]), artifact: () => artifact('${RUN}', 'lease', 'result.bin', file) }
const ended = await calls[call]().then(() => ({ name: 'taken' }), error => ({ name: error.constructor.name, status: error.status, code: error.code }))
console.log(JSON.stringify(ended))
`

async function sends(to: number, isUnnamed: boolean, call: string, bytes: number) {
  const child = spawn(process.execPath, ['--input-type=module', '-e', CODE, String(to), token, String(isUnnamed), call, String(bytes), file], { env: { PATH: process.env['PATH'] ?? '', HOME: dir }, stdio: ['ignore', 'pipe', 'pipe'] })
  const [out, wrong] = await Promise.all([text(child.stdout), text(child.stderr)])
  assert.ok(out, wrong)
  return JSON.parse(out) as { name: string; status?: number; code?: string }
}

const CALLS = [['poll', 8_000_000, 'too_large'], ['usage', 8_000_000, 'too_large'], ['events', 4 * 1024 * 1024, 'events_too_large'], ['artifact', FILE_BYTES, 'file_too_large']] as const

for (const [call, limit, code] of CALLS) {
  for (const times of [1, 10]) {
    test(`the runner reads the refusal of ${call} ${times === 1 ? 'just over' : 'ten times over'} its limit, whether or not it says the length`, async () => {
      if (call === 'artifact') truncateSync(file, times * limit)
      for (const isUnnamed of [false, true]) assert.deepEqual(await sends(port, isUnnamed, call, times * limit), { name: 'Refused', status: 413, code })
    })
  }
}

test('the runner reads the refusal over a slow connection, while most of its request is still on the way', async () => {
  const to = (slow.address() as AddressInfo).port
  for (const isUnnamed of [false, true]) assert.deepEqual(await sends(to, isUnnamed, 'events', 40 * 1024 * 1024), { name: 'Refused', status: 413, code: 'events_too_large' })
})
