import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { serve } from '@hono/node-server'
import { type MachineId, type Module } from '../../platform/index.ts'
import { NO_MIGRATIONS, testApp } from '../../platform/testing/index.ts'
import { identity, testSignIn } from '../identity/index.ts'
import { workspace } from '../workspace/index.ts'
import { LATEST_RUNNER_VERSION, machines, type MachinesHandle } from './index.ts'

const CLI = new URL('../../../../runner/cli.mjs', import.meta.url).pathname

function runner(env: Record<string, string>, args: string[]) {
  const child = spawn(process.execPath, [CLI, ...args], { env: { PATH: process.env['PATH'] ?? '', ...env }, stdio: ['ignore', 'pipe', 'pipe'] })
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

test('the real runner pairs with the real backend, shows online with its agents, and stops when it is removed', async t => {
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
  const server = serve({ fetch: app.fetch, port: 0, hostname: '127.0.0.1' })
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
  const machinesHandle = handle

  const claude = join(dir, 'claude')
  writeFileSync(claude, `#!${process.execPath}\nif (process.argv.includes('--version')) console.log('2.1.347 (Claude Code)')\n`)
  chmodSync(claude, 0o755)
  const env = { HOME: dir, LEGAN_HOME: join(dir, 'home'), LEGAN_CLAUDE: claude, LEGAN_CODEX: join(dir, 'no-codex'), LEGAN_GROK: join(dir, 'no-grok') }
  const cli = (args: string[]) => {
    const run = runner(env, args)
    started.push(run)
    return run
  }

  const browser = await testSignIn(app, platform)
  const account = browser.accountId
  const { code } = (await (await app.request('/api/machines/pairing', { method: 'POST', headers: browser.headers })).json()) as { code: string }
  const pair = cli(['pair', code.toLowerCase(), '--server', url, '--name', 'CI computer'])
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
  assert.deepEqual(computer?.agents, [{ id: 'claude', name: 'Claude Code', version: '2.1.347', model: 'sonnet', takesPictures: true, forks: true, takesMessages: true }])
  assert.match(start.output(), /Agents on this computer: Claude Code 2\.1\.347/)

  const status = cli(['status'])
  assert.equal(await status.exited, 0, status.output())
  assert.match(status.output(), /Connected as CI computer/)
  assert.match(status.output(), /✓ Claude Code\s+Ready\s+v2\.1\.347/)
  assert.match(status.output(), /✕ Codex\s+Not installed/)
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
