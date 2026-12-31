import assert from 'node:assert/strict'
import { spawn, type ChildProcess } from 'node:child_process'
import { once } from 'node:events'
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { serve } from '@hono/node-server'
import type { HubAction, HubRequest, HubRequests } from '../../../../shared/index.ts'
import type { MachineId } from '../../platform/index.ts'
import { testApp, waitFor } from '../../platform/testing/index.ts'
import { identity, testSignIn } from '../identity/index.ts'
import { workspace } from '../workspace/index.ts'
import { machines, setPollHold } from './index.ts'

const CLI = new URL('../../../../runner/cli.mjs', import.meta.url).pathname

async function desk(t: TestContext) {
  const { app, platform } = await testApp([identity, workspace, machines], { loopbackProxies: true, hub: { mode: 'on' } })
  setPollHold(platform, 300)
  const server = serve({ fetch: app.fetch, port: 0, hostname: '127.0.0.1' })
  await once(server, 'listening')
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  const dir = mkdtempSync(join(tmpdir(), 'legan-hub-asked-'))
  const home = join(dir, 'home')
  let output = ''
  const seen = { seen: () => output }
  const tailscale = join(dir, 'tailscale')
  const status = join(dir, 'status.json')
  const says = (BackendState: string) => writeFileSync(status, JSON.stringify({ BackendState, Self: { TailscaleIPs: ['127.0.0.1'] } }))
  says('Running')
  writeFileSync(tailscale, `#!${process.execPath}\nconsole.log(process.argv[2] === 'whois' ? JSON.stringify({ Node: { StableID: 'device', User: 7, Addresses: ['127.0.0.1/32'], AllowedIPs: ['127.0.0.1/32'] } }) : process.argv[2] === 'get' ? 'false' : require('node:fs').readFileSync(${JSON.stringify(status)}, 'utf8'))`)
  chmodSync(tailscale, 0o755)
  const legan = (...args: string[]): ChildProcess => {
    const child = spawn(process.execPath, [CLI, ...args], { env: { PATH: process.env['PATH'] ?? '', HOME: dir, LEGAN_HOME: home, LEGAN_CLAUDE: join(dir, 'none'), LEGAN_CODEX: join(dir, 'none'), LEGAN_GROK: join(dir, 'none'), LEGAN_TAILSCALE: tailscale }, stdio: ['ignore', 'pipe', 'pipe'] })
    for (const stream of [child.stdout, child.stderr]) stream?.on('data', chunk => (output += String(chunk)))
    return child
  }
  let runner: ChildProcess | null = null
  t.after(async () => {
    if (runner && runner.exitCode === null) {
      const closed = once(runner, 'close')
      runner.kill('SIGTERM')
      await waitFor('the runner to stop', closed, seen)
    }
    await waitFor('the hub to be off', once(legan('hub', 'off'), 'close'), seen)
    if ('closeAllConnections' in server) server.closeAllConnections()
    await waitFor('the server to close', new Promise<void>(ok => server.close(() => ok())), seen)
    await platform.close()
    rmSync(dir, { recursive: true, force: true })
  })
  const person = await testSignIn(app, platform)
  const { code } = (await (await app.request('/api/machines/pairing', { method: 'POST', headers: person.headers })).json()) as { code: string }
  assert.equal((await waitFor('pairing', once(legan('pair', code, '--server', url, '--name', 'Desktop'), 'close'), seen))[0], 0, output)
  const { machineId } = JSON.parse(readFileSync(join(home, 'runner.json'), 'utf8')) as { machineId: MachineId }
  const start = () => (runner = legan('start'))
  const own = start()
  const path = `/api/machines/${machineId}/hub/requests`
  const read = async () => (await (await app.request(path, { headers: person.headers })).json()) as HubRequests
  const until = async (what: string, is: () => Promise<boolean>) => {
    for (const end = Date.now() + 60_000; Date.now() < end; await new Promise(ok => setTimeout(ok, 50))) if (await is()) return
    throw new Error(`Never saw ${what}. The runner said: ${output}`)
  }
  await until('the runner', async () => (await read()).not === null)
  const send = async (action: HubAction) => {
    platform.clock.advance(1)
    const res = await app.request(path, { method: 'POST', headers: { ...person.headers, 'content-type': 'application/json' }, body: JSON.stringify({ action }) })
    assert.equal(res.status, 202)
    return ((await res.json()) as { request: HubRequest }).request.id
  }
  const stateOf = async (id: string) => (await read()).requests.find(one => one.id === id)
  const over = async (id: string) => {
    let now: HubRequest | undefined
    await until('the end of the request', async () => ['done', 'failed'].includes((now = await stateOf(id))?.state ?? ''))
    return [now?.state, now?.reason]
  }
  const press = async (action: HubAction) => over(await send(action))
  const answering = async () => (await platform.db.query<{ answering: boolean }>('select answering from machines_hubs where machine_id = $1', [machineId])).rows[0]?.answering ?? false
  const live = () => (JSON.parse(readFileSync(join(home, 'hub', 'live.json'), 'utf8')) as { pid: number }).pid

  const waiting = async () => {
    const hub = live()
    process.kill(hub, 'SIGSTOP')
    const goOn = () => { try { process.kill(hub, 'SIGCONT') } catch {} }
    t.after(goOn)
    const id = await send('hub_restart')
    await until('a restart that waits for the hub', async () => existsSync(join(home, 'hub', 'asked.json')))
    return { hub, id, goOn }
  }
  return { says, own, start, legan, press, over, stateOf, until, answering, live, waiting, output: () => output }
}

test('a press turns the hub of a real runner on, restarts it and turns it off, and the runner goes on', async t => {
  const { says, own, press, answering, live, output } = await desk(t)
  says('Stopped')
  assert.deepEqual(await press('hub_on'), ['failed', 'no_tailscale'])
  assert.deepEqual(await press('hub_restart'), ['failed', 'is_off'])
  says('Running')
  assert.deepEqual([await press('hub_on'), await answering()], [['done', null], true])
  const first = live()
  assert.deepEqual([await press('hub_restart'), await answering()], [['done', null], true])
  assert.notEqual(live(), first)
  assert.deepEqual([await press('hub_off'), await answering()], [['done', null], false])
  assert.equal(own.exitCode, null)
  assert.ok(!output().includes('127.0.0.1:2'), 'the log names no address of the hub')
})

test('a runner that is killed during a restart leaves a hub that the next runner turns on again, and the page hears of it', async t => {
  const { own, start, press, over, answering, live, waiting } = await desk(t)
  assert.deepEqual(await press('hub_on'), ['done', null])
  const { hub, id, goOn } = await waiting()
  await new Promise(ok => setTimeout(ok, 500))
  const closed = once(own, 'close')
  own.kill('SIGKILL')
  await closed
  goOn()
  start()
  assert.deepEqual([await over(id), await answering()], [['done', null], true])
  assert.notEqual(live(), hub)
})

test('a hub that is turned off in the terminal during a restart stays off, also when the runner was killed', async t => {
  const { own, start, legan, press, over, until, answering, waiting, output } = await desk(t)
  assert.deepEqual(await press('hub_on'), ['done', null])
  const first = await waiting()
  const off = once(legan('hub', 'off'), 'close')
  await new Promise(ok => setTimeout(ok, 1000))
  first.goOn()
  assert.deepEqual([await over(first.id), (await off)[0]], [['failed', 'turned_off'], 0], output())
  await until('a report of the hub as off', async () => !await answering())

  assert.deepEqual(await press('hub_on'), ['done', null])
  const second = await waiting()
  const closed = once(own, 'close')
  own.kill('SIGKILL')
  await closed
  second.goOn()
  assert.equal((await once(legan('hub', 'off'), 'close'))[0], 0)
  start()
  assert.deepEqual(await over(second.id), ['failed', 'turned_off'])
  await until('a report of the hub as off', async () => !await answering())
})
