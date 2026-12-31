import assert from 'node:assert/strict'
import { spawn, type ChildProcess } from 'node:child_process'
import { once } from 'node:events'
import { chmodSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import { tmpdir, userInfo } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { serve } from '@hono/node-server'
import type { TailscaleLink, TailscaleOnComputer } from '../../../../shared/index.ts'
import type { MachineId } from '../../platform/index.ts'
import { testApp, waitFor } from '../../platform/testing/index.ts'
import { identity, testSignIn } from '../identity/index.ts'
import { workspace } from '../workspace/index.ts'
import { machines, setPollHold } from './index.ts'

const CLI = new URL('../../../../runner/cli.mjs', import.meta.url).pathname
const LINK = 'https://login.tailscale.com/a/madeup0000001'

const PROGRAM = `
const { appendFileSync, readFileSync, writeFileSync } = require('node:fs')
const args = process.argv.slice(2)
const world = () => JSON.parse(readFileSync(__dirname + '/world.json', 'utf8'))
appendFileSync(__dirname + '/calls', args.join(' ') + '\\n')
const show = value => console.log(JSON.stringify(value, null, 2))
if (args[0] === 'status') show(world().status)
else if (args[0] === 'get') console.log('false')
else if (args[0] === 'debug') show(world().prefs)
else if (args[0] === 'up') {
  show({ AuthURL: world().link, BackendState: 'NeedsLogin' })
  setInterval(() => { if (world().status.BackendState === 'Running') process.exit(0) }, 50)
} else process.exitCode = 1
`

test('a real runner signs its computer in with one approval, asks a connected one for nothing, and the link stays out of every log and file', async t => {
  const { app, platform } = await testApp([identity, workspace, machines], { loopbackProxies: true, hub: { mode: 'on' } })
  setPollHold(platform, 300)
  const server = serve({ fetch: app.fetch, port: 0, hostname: '127.0.0.1' })
  await once(server, 'listening')
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  const dir = mkdtempSync(join(tmpdir(), 'legan-tailscale-asked-'))
  const home = join(dir, 'home')
  let output = ''
  const seen = { seen: () => output }
  const tailscale = join(dir, 'tailscale')
  const prefs = { ControlURL: '', CorpDNS: true, RouteAll: false, NetfilterMode: 2, NoStatefulFiltering: true, AutoUpdate: { Check: true, Apply: null }, OperatorUser: userInfo().username, Config: null }
  const says = (BackendState: string, StableID = 'made-up-network') => {
    writeFileSync(join(dir, 'next.json'), JSON.stringify({ link: LINK, prefs, status: { BackendState, Self: { TailscaleIPs: ['127.0.0.1'] }, ...(BackendState === 'Running' && { CurrentTailnet: { StableID } }) } }))
    renameSync(join(dir, 'next.json'), join(dir, 'world.json'))
  }
  says('NeedsLogin')
  writeFileSync(tailscale, `#!${process.execPath}\n${PROGRAM}`)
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
    if ('closeAllConnections' in server) server.closeAllConnections()
    await waitFor('the server to close', new Promise<void>(ok => server.close(() => ok())), seen)
    await platform.close()
    rmSync(dir, { recursive: true, force: true })
  })
  const person = await testSignIn(app, platform)
  const { code } = (await (await app.request('/api/machines/pairing', { method: 'POST', headers: person.headers })).json()) as { code: string }
  assert.equal((await waitFor('pairing', once(legan('pair', code, '--server', url, '--name', 'Laptop'), 'close'), seen))[0], 0, output)
  const { machineId } = JSON.parse(readFileSync(join(home, 'runner.json'), 'utf8')) as { machineId: MachineId }
  runner = legan('start')
  const path = `/api/machines/${machineId}/tailscale`
  const read = async () => (await (await app.request(path, { headers: person.headers })).json()) as TailscaleOnComputer
  const until = async (what: string, is: (now: TailscaleOnComputer) => boolean) => {
    for (const end = Date.now() + 60_000; Date.now() < end; await new Promise(ok => setTimeout(ok, 50))) if (is(await read())) return
    throw new Error(`Never saw ${what}, but ${JSON.stringify(await read())}. The runner said: ${output}`)
  }
  const press = async () => assert.equal((await app.request(`${path}/sign-in`, { method: 'POST', headers: person.headers })).status, 202)
  const ups = () => readFileSync(join(dir, 'calls'), 'utf8').split('\n').filter(line => !/^(?:status|get|debug prefs|$)/.test(line))
  await until('the runner', ({ not, tailscale: found }) => not === null && found === 'signed_out')
  await press()
  await until('the link', ({ signIn }) => signIn?.step === 'link')
  const { link } = (await (await app.request(`${path}/link`, { method: 'POST', headers: person.headers })).json()) as TailscaleLink
  assert.equal(link, LINK)
  says('Running')
  await until('the computer to be connected', ({ signIn, tailscale: found }) => signIn?.step === 'joined' && found === 'running')
  assert.deepEqual(ups(), ['up --json --timeout=600s'])
  await press()
  await until('the second end', ({ signIn }) => signIn?.step === 'joined')
  assert.equal(ups().length, 1)
  assert.ok(output.includes('tailscale_sign_in was asked for in Legan'), output)
  const files = readdirSync(home, { recursive: true, withFileTypes: true }).filter(entry => entry.isFile()).map(entry => join(entry.parentPath, entry.name))
  assert.ok(files.length > 1)
  assert.deepEqual([output, ...platform.logs.map(line => JSON.stringify(line)), ...files.map(file => readFileSync(file, 'utf8'))].filter(text => text.includes('madeup')), [])
})
