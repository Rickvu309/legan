import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { serve } from '@hono/node-server'
import { type MachineId, type Module } from '../../platform/index.ts'
import { NO_MIGRATIONS, testApp, waitFor } from '../../platform/testing/index.ts'
import { identity, testSignIn } from '../identity/index.ts'
import { workspace } from '../workspace/index.ts'
import { LATEST_RUNNER_VERSION, machines, setPollHold, type MachinesHandle } from './index.ts'

const CLI = new URL('../../../../runner/cli.mjs', import.meta.url).pathname
const RUNNER = dirname(CLI)

function runner(env: Record<string, string>, args: string[], program = CLI) {
  const child = spawn(process.execPath, [program, ...args], { env: { PATH: process.env['PATH'] ?? '', ...env }, stdio: ['ignore', 'pipe', 'pipe'] })
  let output = ''
  child.stdout.on('data', chunk => (output += chunk))
  child.stderr.on('data', chunk => (output += chunk))
  const exited = new Promise<number | null>(resolve => child.on('close', code => resolve(code)))
  return { child, exited, output: () => output }
}

async function until(check: () => Promise<boolean> | boolean, label: string, ms = 15_000) {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise(resolve => setTimeout(resolve, 50))) if (await check()) return
  throw new Error(`Timed out waiting for ${label}`)
}

async function backend(t: TestContext, hear?: (req: Request) => Promise<void>) {
  let handle: MachinesHandle | undefined
  const probe: Module = {
    name: 'probe',
    migrations: NO_MIGRATIONS,
    start(_platform, use) {
      handle = use(machines)
      return {}
    },
  }
  const { app, platform } = await testApp([identity, workspace, machines, probe])
  const fetch = async (req: Request) => {
    await hear?.(req.clone())
    return app.fetch(req)
  }
  const server = serve({ fetch: hear ? fetch : app.fetch, port: 0, hostname: '127.0.0.1' })
  await once(server, 'listening')
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  const dir = mkdtempSync(join(tmpdir(), 'legan-real-runner-'))
  const started: Array<ReturnType<typeof runner>> = []
  t.after(async () => {
    for (const run of started) run.child.kill('SIGKILL')
    await platform.close()
    if ('closeAllConnections' in server) server.closeAllConnections()
    await new Promise(resolve => server.close(resolve))
    rmSync(dir, { recursive: true, force: true })
  })
  if (!handle) throw new Error('machines did not start')
  const browser = await testSignIn(app, platform)
  const cli = (env: Record<string, string>, args: string[], program?: string) => {
    const run = runner(env, args, program)
    started.push(run)
    return run
  }
  const code = async () => ((await (await app.request('/api/machines/pairing', { method: 'POST', headers: browser.headers })).json()) as { code: string }).code
  return { app, platform, machinesHandle: handle, url, dir, browser, cli, code }
}

test('the real runner pairs with the real backend, shows online with its agents, and stops when it is removed', async t => {
  const { app, machinesHandle, url, dir, browser, cli: run, code } = await backend(t)
  const claude = join(dir, 'claude')
  writeFileSync(claude, `#!${process.execPath}\nif (process.argv.includes('--version')) console.log('2.1.347 (Claude Code)')\n`)
  chmodSync(claude, 0o755)
  const env = { HOME: dir, LEGAN_HOME: join(dir, 'home'), LEGAN_CLAUDE: claude, LEGAN_CODEX: join(dir, 'no-codex'), LEGAN_GROK: join(dir, 'no-grok') }
  const cli = (args: string[]) => run(env, args)

  const account = browser.accountId
  const pair = cli(['pair', (await code()).toLowerCase(), '--server', url, '--name', 'CI computer'])
  assert.equal(await pair.exited, 0, pair.output())
  const config = JSON.parse(readFileSync(join(dir, 'home/runner.json'), 'utf8')) as { machineId: MachineId; token: string }
  assert.ok(!pair.output().includes(config.token))
  const [listed] = await machinesHandle.list(account)
  assert.equal(listed?.id, config.machineId)
  assert.equal(listed?.name, 'CI computer')
  assert.match(listed?.os ?? '', /\S/)
  assert.equal(listed?.status, 'offline')

  const start = cli(['start'])
  await until(async () => (await machinesHandle.get(account, config.machineId))?.status === 'online', 'the runner to come online')
  const computer = await machinesHandle.get(account, config.machineId)
  assert.deepEqual(computer?.agents, [{ id: 'claude', name: 'Claude Code', version: '2.1.347', model: 'sonnet' }])
  assert.match(start.output(), /Agents on this computer: Claude Code 2\.1\.347/)

  const status = cli(['status'])
  assert.equal(await status.exited, 0, status.output())
  assert.match(status.output(), /Connected to Legan as “CI computer”\./)
  assert.match(status.output(), /Claude Code: ready \(version 2\.1\.347\)\./)
  assert.match(status.output(), /Codex: not installed/)
  assert.equal(computer?.runnerVersion, LATEST_RUNNER_VERSION)
  assert.equal(computer?.updateAvailable, false)

  const removed = await app.request(`/api/machines/${config.machineId}`, { method: 'DELETE', headers: browser.headers })
  assert.equal(removed.status, 204)
  const timer = setTimeout(() => start.child.kill('SIGKILL'), 10_000)
  const exitCode = await start.exited
  clearTimeout(timer)
  assert.equal(exitCode, 2, start.output())
  assert.match(start.output(), /no longer linked to Legan/)
  assert.ok(!start.output().includes(config.token))

  const after = cli(['status'])
  assert.equal(await after.exited, 2, after.output())
  assert.match(after.output(), /Disconnected: Legan no longer accepts this computer/)
})

test('an installed runner whose next version needs a newer Node.js reports it, and the computer’s page gets the command', async t => {
  const reports: unknown[] = []
  const { platform, machinesHandle, url, dir, browser, cli, code } = await backend(t, async req => {
    if (new URL(req.url).pathname === '/api/runner/poll') reports.push(((await req.json()) as { notTaken?: unknown }).notTaken)
  })
  setPollHold(platform, 300)
  const asked: Array<string | undefined> = []
  const downloads = createServer((req, res) => {
    asked.push(req.url)
    if (req.url === '/runner/manifest.json') res.end(JSON.stringify({ version: LATEST_RUNNER_VERSION, node: { version: '9999.0.0' }, files: [] }))
    else res.writeHead(404).end()
  })
  downloads.listen(0, '127.0.0.1')
  await once(downloads, 'listening')
  t.after(() => {
    downloads.close()
    downloads.closeAllConnections()
  })

  const old = '0.0.2'
  const home = join(dir, 'home')
  const installed = join(home, 'runner', old)
  mkdirSync(installed, { recursive: true })
  for (const file of readdirSync(RUNNER).filter(name => name.endsWith('.mjs'))) cpSync(join(RUNNER, file), join(installed, file))
  writeFileSync(join(installed, 'package.json'), JSON.stringify({ ...JSON.parse(readFileSync(join(RUNNER, 'package.json'), 'utf8')), version: old }))
  symlinkSync(installed, join(home, 'runner/current'))
  writeFileSync(join(home, 'downloads'), `http://127.0.0.1:${(downloads.address() as AddressInfo).port}`)

  const none = join(dir, 'none')
  const env = { HOME: dir, LEGAN_HOME: home, LEGAN_CLAUDE: none, LEGAN_CODEX: none, LEGAN_GROK: none, LEGAN_GH: none, LEGAN_TAILSCALE: none }
  const program = join(home, 'runner/current/cli.mjs')
  const pair = cli(env, ['pair', await code(), '--server', url, '--name', 'CI computer'], program)
  assert.equal(await pair.exited, 0, pair.output())
  const { machineId } = JSON.parse(readFileSync(join(home, 'runner.json'), 'utf8')) as { machineId: MachineId }

  const service = cli(env, ['service'], program)
  const seen = () => `${service.output()}${existsSync(join(home, 'runner.log')) ? readFileSync(join(home, 'runner.log'), 'utf8') : ''}`
  const notTaken = { version: LATEST_RUNNER_VERSION, why: 'needs_command' }
  await waitFor('the runner to report the version it can’t install', () => reports.some(Boolean), { seen })
  const { length } = reports
  await waitFor('the server to take that report', () => reports.length > length, { seen })
  assert.deepEqual(reports.filter(Boolean)[0], notTaken)
  assert.deepEqual([...new Set(asked)], ['/runner/manifest.json'])

  const { rows } = await platform.db.query('select runner_version, not_taken from machines_computers where id = $1', [machineId])
  assert.deepEqual(rows, [{ runner_version: old, not_taken: notTaken }])
  const computer = await machinesHandle.get(browser.accountId, machineId)
  assert.ok(computer)
  const { runnerVersion, updateAvailable, notTaken: shown, updateCommand: command } = computer
  const { siteOrigin } = platform.config
  assert.deepEqual({ runnerVersion, updateAvailable, shown, command }, { runnerVersion: old, updateAvailable: true, shown: notTaken, command: `curl -fsSL ${siteOrigin}/install.sh | LEGAN_SERVER=${siteOrigin} bash` })
})
