import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { serve } from '@hono/node-server'
import type { AgentAccount } from '../../../../shared/index.ts'
import type { MachineId, Module } from '../../platform/index.ts'
import { NO_MIGRATIONS, testApp, waitFor } from '../../platform/testing/index.ts'
import { identity, testSignIn } from '../identity/index.ts'
import { workspace, type WorkspaceHandle } from '../workspace/index.ts'
import { machines, setPollHold, type MachinesHandle } from './index.ts'

test('the real runner and server carry an account from found to connected, changed and disconnected, and no secret crosses', async t => {
  let started: { machines: MachinesHandle; records: WorkspaceHandle } | undefined
  const probe: Module = {
    name: 'probe',
    migrations: NO_MIGRATIONS,
    start(_platform, use) {
      started = { machines: use(machines), records: use(workspace) }
      return {}
    },
  }
  const { app, platform } = await testApp([identity, workspace, machines, probe])
  if (!started) throw new Error('machines did not start')
  const handles = started
  setPollHold(platform, 1000)
  const browser = await testSignIn(app, platform)
  const shown = async () => (await handles.records.snapshot(browser.accountId)).records.filter(r => r.collection === 'agentAccounts').map(r => r.data as Omit<AgentAccount, 'id'>)
  const sent: string[] = []
  const server = serve({ fetch: async (request: Request) => {
    sent.push(`${request.url} ${JSON.stringify([...request.headers])} ${await request.clone().text()}`)
    return app.fetch(request)
  }, port: 0, hostname: '127.0.0.1' })
  await once(server, 'listening')
  const dir = mkdtempSync(join(tmpdir(), 'legan-accounts-'))
  const status = join(dir, 'status.json')
  const claudeBin = join(dir, 'claude')
  writeFileSync(claudeBin, `#!${process.execPath}
if (process.argv.includes('--version')) console.log('2.1.347 (Claude Code)')
else if (process.argv[3] === 'status') { console.error('debug sk-ant-oat01-PLANTED'); console.log(require('node:fs').readFileSync(${JSON.stringify(status)}, 'utf8')) }
`)
  chmodSync(claudeBin, 0o755)
  const signIn = (email: string) => writeFileSync(status, JSON.stringify({ loggedIn: true, authMethod: 'claude.ai', email, subscriptionType: 'max', loginExpiresAt: null, accessToken: 'sk-ant-oat01-PLANTED', credentials: '/home/minh/.claude/.credentials.json' }))
  signIn('minh.tran@example.com')
  for (const [folder, file] of [['.claude', '.credentials.json'], ['.codex', 'auth.json']] as const) {
    mkdirSync(join(dir, folder))
    writeFileSync(join(dir, folder, file), JSON.stringify({ accessToken: 'sk-ant-oat01-PLANTED', refreshToken: 'refresh-PLANTED' }))
  }
  const children = new Set<ReturnType<typeof spawn>>()
  t.after(async () => {
    await Promise.all([...children].map(child => {
      const closed = once(child, 'close')
      child.kill('SIGKILL')
      return waitFor('the account runner to close', closed, { seen: () => output })
    }))
    if ('closeAllConnections' in server) server.closeAllConnections()
    await waitFor('the test server to close', new Promise<void>(resolve => server.close(() => resolve())), { seen: () => output })
    await platform.close()
    rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  })
  let output = ''
  const legan = (...args: string[]) => {
    const child = spawn(process.execPath, [new URL('../../../../runner/cli.mjs', import.meta.url).pathname, ...args], { env: { PATH: process.env['PATH'] ?? '', HOME: dir, LEGAN_HOME: join(dir, 'home'), LEGAN_CLAUDE: claudeBin, LEGAN_CODEX: join(dir, 'none'), LEGAN_GROK: join(dir, 'no-grok') }, stdio: ['ignore', 'pipe', 'pipe'] })
    for (const stream of [child.stdout, child.stderr]) stream.on('data', chunk => (output += String(chunk)))
    children.add(child)
    child.on('close', () => children.delete(child))
    return child
  }
  const done = async (...args: string[]) => (await waitFor(`the ${args[0]} command to close`, once(legan(...args), 'close'), { seen: () => output }))[0] as number
  const { code } = await handles.machines.createPairingCode(browser.accountId)
  assert.equal(await done('pair', code, '--server', `http://127.0.0.1:${(server.address() as AddressInfo).port}`, '--name', 'Studio'), 0, output)
  const { machineId } = JSON.parse(readFileSync(join(dir, 'home/runner.json'), 'utf8')) as { machineId: MachineId }
  legan('start')
  const reaches = async (state: AgentAccount['state'], label: string) => {
    for (const end = Date.now() + 20_000; Date.now() < end; await new Promise(ok => setTimeout(ok, 50))) {
      const row = (await shown())[0]
      if (row?.state === state && row.label === label) return row
    }
    throw new Error(`The account never became ${state} as ${label}. The runner said: ${output}`)
  }
  const { person } = await reaches('ready', 'm•••@e•••.com')
  const connected = await app.request(`/api/machines/${machineId}/accounts`, { method: 'POST', headers: browser.headers, body: JSON.stringify({ agent: 'claude', method: 'claude.ai', label: 'm•••@e•••.com', person }) })
  assert.equal(connected.status, 200, await connected.text())
  await reaches('ready', 'm•••@e•••.com')
  assert.equal(await done('account', 'list'), 0)
  assert.match(output, /Claude Code: m•••@e•••\.com, max plan\. Connected to Legan\./)

  signIn('tuan@example.org')
  assert.equal(await done('account', 'login', 'claude'), 0, output)
  await reaches('changed', 't•••@e•••.org')
  assert.equal(await done('account', 'disconnect', 'claude'), 0, output)
  await reaches('disconnected', 't•••@e•••.org')

  const stored = JSON.stringify((await platform.db.query('select * from machines_accounts')).rows)
  assert.ok(sent.some(text => text.includes('/api/runner/poll') && text.includes('t•••@e•••.org')))
  for (const secret of ['sk-ant-oat01-PLANTED', 'refresh-PLANTED', '.credentials.json', 'minh.tran@example.com', 'tuan@example.org']) {
    for (const text of [...sent, stored, JSON.stringify(await shown()), output, readFileSync(join(dir, 'home/accounts.json'), 'utf8')]) assert.ok(!text.includes(secret), secret)
  }
})
