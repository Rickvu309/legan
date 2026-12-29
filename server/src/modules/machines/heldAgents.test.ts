import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { serve } from '@hono/node-server'
import type { Module } from '../../platform/index.ts'
import { ENDS_WITH_TEST, NO_MIGRATIONS, testApp, waitFor } from '../../platform/testing/index.ts'
import { identity, testSignIn } from '../identity/index.ts'
import { workspace } from '../workspace/index.ts'
import { machines, setPollHold, type MachinesHandle } from './index.ts'

const CLI = new URL('../../../../runner/cli.mjs', import.meta.url).pathname
const PROGRAMS = {
  claude: `if (process.argv.includes('--version')) console.log('2.1.347 (Claude Code)')\nelse if (process.argv.includes('auth')) console.log(JSON.stringify({ loggedIn: true, authMethod: 'claude.ai' }))`,
  grok: `if (process.argv.includes('--version')) console.log('grok 1.0.121 (0000000)')\nelse if (process.argv[2] === 'models') console.log('You are logged in with grok.com.')`,
}

type Poll = { agents?: { id: string }[]; agentsHeld?: string[]; accounts?: { agent: string }[] | null; looking?: boolean; looked?: { mark: number } }

async function computer(t: TestContext, knows: string[] | null) {
  let handle: MachinesHandle | undefined
  const probe: Module = {
    name: 'probe',
    migrations: NO_MIGRATIONS,
    start(_platform, use) {
      handle = use(machines)
      handle.workSwitch(async () => null)
      handle.buildGate(async () => null)
      return {}
    },
  }
  const { app, platform } = await testApp([identity, workspace, machines, probe], knows ? { grokBuild: 'open' } : {})
  setPollHold(platform, 200)
  const polls: Poll[] = []
  const told: number[] = []
  const fetch = async (req: Request) => {
    const polled = new URL(req.url).pathname === '/api/runner/poll' ? ((await req.clone().json()) as Poll) : null
    if (polled) polls.push(polled)
    const res = await app.fetch(req)
    if (!polled) return res
    assert.equal(res.status, 200, await res.clone().text())
    const { agents: _own, ...answer } = (await res.json()) as { agents?: string[] }
    if (knows && polled.agentsHeld?.length) told.push(Date.now())
    const headers = new Headers(res.headers)
    headers.delete('content-length')
    return Response.json({ ...answer, ...(knows && polled.agentsHeld?.length && { agents: knows, commands: [{ type: 'look' }] }) }, { headers })
  }
  const server = serve({ fetch, port: 0, hostname: '127.0.0.1' })
  await once(server, 'listening')
  const dir = mkdtempSync(join(tmpdir(), 'legan-held-agents-'))
  const children: ReturnType<typeof spawn>[] = []
  t.after(async () => {
    for (const child of children) child.kill('SIGKILL')
    await platform.close()
    if ('closeAllConnections' in server) server.closeAllConnections()
    await new Promise(resolve => server.close(resolve))
    rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  })
  const env: NodeJS.ProcessEnv = { ...ENDS_WITH_TEST, PATH: process.env['PATH'] ?? '', HOME: dir, LEGAN_HOME: join(dir, 'home'), LEGAN_CODEX: join(dir, 'no-codex') }
  for (const [name, script] of Object.entries(PROGRAMS)) {
    const file = join(dir, name)
    writeFileSync(file, `#!${process.execPath}\n${script}\n`)
    chmodSync(file, 0o755)
    env[`LEGAN_${name.toUpperCase()}`] = file
  }
  const cli = (args: string[]) => {
    const child = spawn(process.execPath, [CLI, ...args], { env, stdio: 'ignore' })
    children.push(child)
    return child
  }
  const person = await testSignIn(app, platform)
  const { code } = (await (await app.request('/api/machines/pairing', { method: 'POST', headers: person.headers })).json()) as { code: string }
  const [paired] = (await once(cli(['pair', code, '--server', `http://127.0.0.1:${(server.address() as AddressInfo).port}`, '--name', 'Desk']), 'close')) as [number]
  assert.equal(paired, 0)
  cli(['start'])
  const agents = async () => (await handle?.list(person.accountId))?.[0]?.agents.map(({ id }) => id) ?? []
  return { polls, told, agents }
}

test('a real runner names Grok Build only to a server that says it knows it, and every other server keeps the agents it knows', async t => {
  const [older, newer] = await Promise.all([computer(t, null), computer(t, ['claude', 'codex', 'grok'])])
  await waitFor('the older server to hear of the computer', async () => older.polls.length >= 4 && (await older.agents()).length > 0)
  await waitFor('the newer server to hear of the third agent', async () => (await newer.agents()).includes('grok'))
  assert.deepEqual(await older.agents(), ['claude'])
  assert.ok(older.polls.some(({ agentsHeld }) => agentsHeld?.includes('grok')))
  for (const { agentsHeld: _held, ...said } of older.polls) assert.ok(!JSON.stringify(said).includes('grok'), JSON.stringify(said))
  assert.deepEqual(await newer.agents(), ['claude', 'grok'])
  const at = newer.polls.findIndex(({ agents }) => agents?.some(({ id }) => id === 'grok'))
  const heard = newer.polls.findIndex(({ looking, looked }) => looking || (looked?.mark ?? 0) >= newer.told[0]!)
  const held = newer.polls.flatMap(({ agentsHeld }, n) => (agentsHeld?.includes('grok') ? [n] : []))
  assert.ok(held.length > 0 && held.every(n => n < heard) && heard <= at, `held back at the polls ${held}, answer heard before poll ${heard}, named at ${at}`)
})
