import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtempSync, rmSync, truncateSync, writeFileSync } from 'node:fs'
import type { Server } from 'node:http'
import { connect, createServer, type AddressInfo, type Socket } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { text } from 'node:stream/consumers'
import { after, test, type TestContext } from 'node:test'
import { serve } from '@hono/node-server'
import { modules } from './modules.ts'
import { testSignIn } from './modules/identity/index.ts'
import { LATEST_RUNNER_VERSION, setPollHold } from './modules/machines/index.ts'
import { testApp } from './platform/testing/index.ts'

const API = new URL('../../runner/api.mjs', import.meta.url).href
const FILE_BYTES = 50 * 1024 * 1024 + 64 * 1024

const { app, platform } = await testApp(modules)
setPollHold(platform, 0)
const { headers } = await testSignIn(app, platform)
async function asked<T>(path: string, by: Record<string, string>, body?: object): Promise<T> {
  const res = await app.request(`/api${path}`, { method: 'POST', headers: { ...by, 'content-type': 'application/json' }, ...(body && { body: JSON.stringify(body) }) })
  assert.ok(res.ok, `${path} answered ${res.status}: ${await res.clone().text()}`)
  return (await res.json()) as T
}
const { code: pairing } = await asked<{ code: string }>('/machines/pairing', headers)
const { token } = await asked<{ token: string }>('/runner/pair', {}, { code: pairing, name: 'Desk', os: 'Linux' })
const account = { agent: 'claude', method: 'claude.ai', plan: null, label: 'm•••@example.com', fingerprint: 'a'.repeat(64), mark: 'c'.repeat(64), address: null, expiresAt: null }
const polled = () => asked<{ commands: { type: string; run: { id: string; leaseToken: string } }[] }>('/runner/poll', { authorization: `Bearer ${token}` }, { agents: [{ id: 'claude', name: 'Claude Code', version: '2.1.347' }], running: [], version: LATEST_RUNNER_VERSION, accounts: [account] })
await polled()
await asked('/runs', headers, { requestId: 'run-1', sessionId: 'session-1', agent: 'claude', message: 'Hello' })
const run = (await polled()).commands.find(({ type }) => type === 'run')?.run
assert.ok(run, 'the computer has taken the run')
const dir = mkdtempSync(join(tmpdir(), 'legan-refusal-'))
const file = join(dir, 'result.bin')
writeFileSync(file, '')
const server = serve({ fetch: app.fetch, port: 0, hostname: '127.0.0.1' }) as Server
await once(server, 'listening')
const port = (server.address() as AddressInfo).port

let hasAnswered = () => {}
server.on('request', (_request, response) => response.once('finish', () => hasAnswered()))

async function relay() {
  const nearby = new Set<Socket>()
  let saysLength: boolean | null = null
  const between = createServer(near => {
    nearby.add(near)
    const far = connect(port, '127.0.0.1')
    let head = Buffer.alloc(0)
    let isHeld = false
    let isAnswered = false
    const hold = () => {
      isHeld = true
      near.pause()
    }
    hasAnswered = hold
    const pass = (data: Buffer) => {
      if (isHeld || far.write(data)) return
      near.pause()
      far.once('drain', () => isHeld || near.resume())
    }
    near.on('data', (data: Buffer) => {
      if (saysLength !== null) return pass(data)
      head = Buffer.concat([head, data])
      const end = head.indexOf('\r\n\r\n') + 4
      if (end < 4) return
      saysLength = /^content-length: \d+\r$/im.test(head.toString('latin1', 0, end))
      far.write(head.subarray(0, end))
      if (saysLength) hold()
      pass(head.subarray(end))
    })
    far.on('data', data => {
      isAnswered = true
      near.write(data)
    })
    far.on('error', () => null)
    far.on('close', () => isAnswered || near.destroy())
    near.on('error', () => null)
    near.on('close', () => far.destroy())
  })
  between.listen(0, '127.0.0.1')
  await once(between, 'listening')
  return {
    port: (between.address() as AddressInfo).port,
    saysLength: () => saysLength,
    close: () => {
      for (const near of nearby) near.destroy()
      between.close()
    },
  }
}
after(async () => {
  server.closeAllConnections()
  server.close()
  rmSync(dir, { recursive: true, force: true })
  await platform.close()
})

const CODE = `
import { createApi } from '${API}'
const [port, token, run, lease, unnamed, call, bytes, file] = process.argv.slice(1)
if (unnamed === 'true') {
  const { fetch } = globalThis
  globalThis.fetch = (url, init) => {
    const { headers, body } = new Request(url, init)
    return fetch(url, { ...init, headers, body, duplex: 'half' })
  }
}
const { poll, hub, events, artifact } = createApi({ server: 'http://127.0.0.1:' + port, token })
const long = 'x'.repeat(call === 'artifact' ? 0 : Number(bytes))
const calls = { poll: () => poll({ long }), usage: () => hub.usage({ long }), events: () => events(run, lease, [{ seq: 1, type: 'text', text: long }]), artifact: () => artifact(run, lease, 'result.bin', file) }
const ended = await calls[call]().then(() => ({ name: 'taken' }), error => ({ name: error.constructor.name, status: error.status, code: error.code }))
console.log(JSON.stringify(ended))
`

async function sends(to: number, isUnnamed: boolean, call: string, bytes: number, signal: AbortSignal): Promise<unknown> {
  assert.ok(run)
  const child = spawn(process.execPath, ['--input-type=module', '-e', CODE, String(to), token, run.id, run.leaseToken, String(isUnnamed), call, String(bytes), file], { env: { PATH: process.env['PATH'] ?? '', HOME: dir }, stdio: ['ignore', 'pipe', 'pipe'], signal })
  const ended = once(child, 'close')
  const [out, wrong] = await Promise.all([text(child.stdout), text(child.stderr), ended])
  assert.ok(out, wrong)
  return JSON.parse(out)
}

const CALLS = [['poll', 8_000_000, 'too_large'], ['usage', 8_000_000, 'too_large'], ['events', 4 * 1024 * 1024, 'events_too_large'], ['artifact', FILE_BYTES, 'file_too_large']] as const

async function told(t: TestContext, call: string, bytes: number, isUnnamed: boolean) {
  const between = await relay()
  try {
    const said = await sends(between.port, isUnnamed, call, bytes, t.signal)
    t.diagnostic(`${call}, ${bytes} bytes, ${isUnnamed ? 'without' : 'with'} its length: ${JSON.stringify(said)}`)
    return { said, saysLength: between.saysLength() }
  } finally {
    between.close()
  }
}

for (const [call, limit, code] of CALLS) {
  for (const times of [1, 10]) {
    test(`the runner reads the refusal of ${call} ${times === 1 ? 'just over' : 'ten times over'} its limit, whether or not it says the length`, { timeout: 60_000 }, async t => {
      if (call === 'artifact') truncateSync(file, times * limit)
      const said = { name: 'Refused', status: 413, code }
      const got = [await told(t, call, times * limit, false), await told(t, call, times * limit, true)]
      assert.deepEqual(got, [{ said, saysLength: true }, { said, saysLength: false }])
    })
  }
}
