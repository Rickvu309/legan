import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { after, test } from 'node:test'
import { newId, parseId, type AccountId, type Module, type RunId } from '../../platform/index.ts'
import { NO_MIGRATIONS, testApp, type TestPlatformOptions } from '../../platform/testing/index.ts'
import { identity, testSignIn } from '../identity/index.ts'
import { workspace, type WorkspaceHandle } from '../workspace/index.ts'
import days from './days.json' with { type: 'json' }
import { LATEST_RUNNER_VERSION, machines, setPollHold, type MachinesHandle } from './index.ts'
import { isBehind, LENDS_CODEX_FROM } from './install.ts'

const CODE = /^[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{8}$/
const UNREPORTED = { detailsOld: false, lookedAt: null, pausedAt: null, atOnce: 2, repos: null, commands: null, proxy: null, github: null }
const closers: Array<() => Promise<void>> = []
after(() => Promise.all(closers.map(close => close())))

async function setup(options: TestPlatformOptions = {}) {
  let handle: MachinesHandle | undefined
  let records: WorkspaceHandle | undefined
  const probe: Module = {
    name: 'probe',
    migrations: NO_MIGRATIONS,
    start(_platform, use) {
      handle = use(machines)
      records = use(workspace)
      return {}
    },
  }
  const { app, platform } = await testApp([identity, workspace, machines, probe], options)
  closers.push(() => platform.close())
  if (!handle || !records) throw new Error('machines did not start')
  const workspaceHandle: WorkspaceHandle = records
  const machinesHandle: MachinesHandle = handle
  const request = (method: string, path: string, init: { token?: string; body?: unknown; headers?: Record<string, string>; signal?: AbortSignal } = {}) =>
    app.request(path, {
      method,
      headers: {
        ...(init.body === undefined ? {} : { 'content-type': 'application/json' }),
        ...(init.token ? { authorization: `Bearer ${init.token}` } : {}),
        ...init.headers,
      },
      ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
      ...(init.signal ? { signal: init.signal } : {}),
    })
  const pair = async (accountId: AccountId, name = 'Quan laptop', os = 'Ubuntu 24.04') => {
    const { code } = await machinesHandle.createPairingCode(accountId)
    const res = await request('POST', '/api/runner/pair', { body: { code, name, os } })
    assert.equal(res.status, 200)
    return { code, ...((await res.json()) as { token: string; machineId: ReturnType<typeof newId<'mach'>> }) }
  }
  const poll = (token: string, body: unknown = { agents: [], running: [] }, signal?: AbortSignal) =>
    request('POST', '/api/runner/poll', { token, body, ...(signal ? { signal } : {}) })
  return { app, platform, handle: machinesHandle, records: workspaceHandle, request, pair, poll }
}

async function pairFailures() {
  const jobs: Array<() => unknown> = []
  const { request, platform } = await setup({ every: (_ms, job) => void jobs.push(job) })
  return {
    platform,
    minutes: days.pairingFailureMinutes,
    wrong: async (ip: string) => assert.equal((await request('POST', '/api/runner/pair', { body: { code: 'WRONGCDE', name: 'A', os: 'Linux' }, headers: { 'x-legan-client-ip': ip } })).status, 400),
    stored: async () => (await platform.db.query<{ client: string }>('select client from machines_pair_failures order by client')).rows.map(row => row.client),
    tick: () => Promise.all(jobs.map(job => job())),
  }
}

async function until(check: () => Promise<boolean> | boolean, label: string) {
  for (const end = Date.now() + 5000; Date.now() < end; await new Promise(resolve => setTimeout(resolve, 10))) if (await check()) return
  throw new Error(`Timed out waiting for ${label}`)
}

const errorCode = async (res: Response) => ((await res.json()) as { error: { code: string } }).error.code

test('a pairing code links a computer once, and the device token opens the runner routes', async () => {
  const { handle, request, platform } = await setup()
  setPollHold(platform, 0)
  const account = newId('acct')
  const { code, expiresAt } = await handle.createPairingCode(account)
  assert.match(code, CODE)
  assert.equal(new Date(expiresAt).getTime() - platform.clock.now().getTime(), 10 * 60_000)

  const typed = `${code.slice(0, 4).toLowerCase()}-${code.slice(4)}`
  const paired = await request('POST', '/api/runner/pair', { body: { code: typed, name: ' Quan laptop ', os: 'Ubuntu 24.04' } })
  assert.equal(paired.status, 200)
  const { token, machineId } = (await paired.json()) as { token: string; machineId: string }
  assert.match(machineId, /^mach_/)
  assert.ok(token.length >= 40)

  const again = await request('POST', '/api/runner/pair', { body: { code, name: 'Other', os: 'macOS' } })
  assert.equal(again.status, 400)
  assert.equal(await errorCode(again), 'pairing_code_invalid')

  const me = await request('GET', '/api/runner/me', { token })
  assert.equal(me.status, 200)
  const answered = (await me.json()) as { machineId: string; accountsKey: string }
  assert.equal(answered.machineId, machineId)
  assert.match(answered.accountsKey, /^[0-9a-f]{64}$/)
  assert.equal((await request('GET', '/api/runner/me', { token: 'lgn_not-a-token' })).status, 401)
  assert.equal((await request('GET', '/api/runner/me')).status, 401)
  const fromPage = await request('GET', '/api/runner/me', { token, headers: { origin: 'https://legan.test' } })
  assert.equal(fromPage.status, 403)

  assert.deepEqual(await handle.list(account), [{ id: machineId, owner: account, name: 'Quan laptop', os: 'Ubuntu 24.04', status: 'offline', lastSeenAt: null, agents: [], runnerVersion: null, updateAvailable: false, ...UNREPORTED }])
})

test('a computer belongs to the person who made its code, and one paired by an earlier server to the person of the workspace', async () => {
  const { handle, request, platform } = await setup()
  const [account, colleague] = [newId('acct'), newId('acct')]
  const { code } = await handle.createPairingCode(account, colleague)
  await request('POST', '/api/runner/pair', { body: { code, name: 'Theirs', os: 'Linux' } })
  const owners = async () => (await handle.list(account)).map(c => c.owner)
  assert.deepEqual(await owners(), [colleague])
  await platform.db.query('update machines_computers set owner_id = null')
  assert.deepEqual(await owners(), [account])
})

test('a pairing code expires after 10 minutes', async () => {
  const { handle, request, platform } = await setup()
  const account = newId('acct')
  const late = await handle.createPairingCode(account)
  const inTime = await handle.createPairingCode(account)
  platform.clock.advance(10 * 60_000 - 1)
  const ok = await request('POST', '/api/runner/pair', { body: { code: inTime.code, name: 'A', os: 'Linux' } })
  assert.equal(ok.status, 200)
  platform.clock.advance(1)
  const expired = await request('POST', '/api/runner/pair', { body: { code: late.code, name: 'B', os: 'Linux' } })
  assert.equal(expired.status, 400)
  assert.equal(await errorCode(expired), 'pairing_code_invalid')
})

test('ten wrong codes from one address lock that address out for ten minutes', async () => {
  const { handle, request, platform } = await setup()
  const account = newId('acct')
  const from = (ip: string, code: string) => request('POST', '/api/runner/pair', { body: { code, name: 'A', os: 'Linux' }, headers: { 'x-legan-client-ip': ip } })
  for (let i = 0; i < 10; i++) assert.equal((await from('203.0.113.7', 'WRONGCD' + i)).status, 400)
  const { code } = await handle.createPairingCode(account)
  const locked = await from('203.0.113.7', code)
  assert.equal(locked.status, 429)
  assert.equal(await errorCode(locked), 'too_many_tries')
  assert.equal((await from('198.51.100.2', code)).status, 200)
  platform.clock.advance(10 * 60_000)
  const fresh = await handle.createPairingCode(account)
  assert.equal((await from('203.0.113.7', fresh.code)).status, 200)
})

test('the address of a wrong pairing code is deleted after its window, also when nobody fails again', async () => {
  const { minutes, wrong, stored, tick, platform } = await pairFailures()
  await wrong('203.0.113.7')
  platform.clock.advance(minutes * 60_000 - 1)
  await wrong('198.51.100.2')
  await tick()
  assert.deepEqual(await stored(), ['198.51.100.2', '203.0.113.7'])
  platform.clock.advance(1)
  await tick()
  assert.deepEqual(await stored(), ['198.51.100.2'])
  platform.clock.advance(minutes * 60_000)
  await tick()
  assert.deepEqual(await stored(), [])
})

test('the device token and the pairing code are never stored or logged in the clear', async () => {
  const { pair, poll, request, platform } = await setup()
  setPollHold(platform, 0)
  const { code, token } = await pair(newId('acct'))
  assert.equal((await poll(token)).status, 200)
  assert.equal((await request('GET', '/api/runner/me', { token })).status, 200)
  for (const table of ['machines_pairing_codes', 'machines_computers', 'machines_pair_failures']) {
    const { rows } = await platform.db.query(`select * from ${table}`)
    const dump = JSON.stringify(rows)
    assert.ok(!dump.includes(token), `${table} holds the token`)
    assert.ok(!dump.includes(code), `${table} holds the code`)
  }
  const logs = JSON.stringify(platform.logs)
  assert.ok(logs.includes('/api/runner/poll'))
  assert.ok(!logs.includes(token))
  assert.ok(!logs.includes(code))
})

test('a computer is online while it polls and offline 45 seconds after its last poll, with no flicker through a held poll', async () => {
  const { handle, pair, poll, platform } = await setup()
  setPollHold(platform, 0)
  const account = newId('acct')
  const { token, machineId } = await pair(account)
  const status = async () => (await handle.get(account, machineId))?.status
  assert.equal(await status(), 'offline')
  await poll(token)
  const seen = platform.clock.now().toISOString()
  assert.equal(await status(), 'online')
  assert.equal((await handle.get(account, machineId))?.lastSeenAt, seen)
  platform.clock.advance(25_000)
  await poll(token)
  platform.clock.advance(25_000)
  assert.equal(await status(), 'online')
  platform.clock.advance(19_999)
  assert.equal(await status(), 'online')
  platform.clock.advance(1)
  assert.equal(await status(), 'offline')
})

test('a poll keeps the models an agent reports, and a list it cannot read never costs the computer its link', async () => {
  const { handle, pair, poll, platform } = await setup()
  setPollHold(platform, 0)
  const account = newId('acct')
  const { token, machineId } = await pair(account)
  const codex = { id: 'codex', name: 'Codex', version: '0.177.3', model: null }
  const kept = async (models: unknown) => {
    assert.equal((await poll(token, { agents: [{ ...codex, models }], running: [] })).status, 200)
    return (await handle.get(account, machineId))?.agents
  }
  assert.deepEqual(await kept(['gpt-6.3-astra', 'gpt-6.2-sol']), [{ ...codex, models: ['gpt-6.3-astra', 'gpt-6.2-sol'] }])
  for (const bad of [[], 'gpt-6.3-astra', [7], ['--yolo'], Array.from({ length: 51 }, (_, i) => `gpt-${i}`)]) assert.deepEqual(await kept(bad), [codex])
})

test('an agent older than Legan can use is kept as outdated, and a problem the runner found stays', async () => {
  const { handle, pair, poll, platform } = await setup()
  setPollHold(platform, 0)
  const account = newId('acct')
  const { token, machineId } = await pair(account)
  const problems = async (id: string, version: string, problem?: string) => {
    await poll(token, { agents: [{ id, name: id, version, model: null, ...(problem && { problem }) }], running: [] })
    return (await handle.get(account, machineId))?.agents[0]?.problem
  }
  assert.equal(await problems('codex', '0.138.0'), 'outdated')
  assert.equal(await problems('codex', '0.139.0'), undefined)
  assert.equal(await problems('codex', '0.139.0', 'constructor'), 'unknown')
  assert.equal(await problems('codex', '0.138.0', 'signed_out'), 'signed_out')
  assert.equal(await problems('claude', '1.0.88'), 'outdated')
  assert.equal(await problems('claude', '2.0.30'), 'outdated')
  assert.equal(await problems('claude', '2.1.318'), 'outdated')
  assert.equal(await problems('claude', '2.1.319'), undefined)
})

test('the oldest Codex that Legan uses depends on the system of the computer', async () => {
  const { handle, pair, poll, platform } = await setup()
  setPollHold(platform, 0)
  const account = newId('acct')
  for (const [os, oldest, before] of [['macOS 15.2', '0.156.0', '0.155.9'], ['Ubuntu 24.04', '0.139.0', '0.138.9']] as const) {
    const { token, machineId } = await pair(account, os, os)
    for (const [version, problem] of [[oldest, undefined], [before, 'outdated']] as const) {
      await poll(token, { agents: [{ id: 'codex', name: 'Codex', version, model: null }], running: [] })
      assert.equal((await handle.get(account, machineId))?.agents[0]?.problem, problem, `${os} ${version}`)
    }
  }
})

test('a poll keeps the agents the runner reports and refuses a malformed list', async () => {
  const { handle, pair, poll, platform } = await setup()
  setPollHold(platform, 0)
  const account = newId('acct')
  const { token, machineId } = await pair(account)
  const agents = [
    { id: 'claude', name: 'Claude Code', version: '2.1.347', model: 'sonnet' },
    { id: 'codex', name: 'Codex', version: '0.177.3', model: null, problem: 'sandbox' },
  ]
  assert.equal((await poll(token, { agents, running: [] })).status, 200)
  assert.deepEqual((await handle.get(account, machineId))?.agents, agents)

  const bad = await poll(token, { agents: [{ id: 'Claude Code', name: 'x', version: '1' }], running: [] })
  assert.equal(bad.status, 400)
  assert.equal(await errorCode(bad), 'invalid_request')
  assert.equal((await poll(token, { agents: 'claude', running: [] })).status, 400)
  assert.deepEqual((await handle.get(account, machineId))?.agents, agents)

  assert.equal((await poll(token, { agents: [], running: [] })).status, 200)
  assert.deepEqual((await handle.get(account, machineId))?.agents, [])
})

test('revoking a computer ends its held poll with 401, and every later request is refused', async () => {
  const { handle, pair, poll, request, platform } = await setup()
  setPollHold(platform, 60_000)
  const account = newId('acct')
  const { token, machineId } = await pair(account)
  const started = Date.now()
  const held = poll(token)
  await until(async () => (await handle.get(account, machineId))?.status === 'online', 'the poll to arrive')
  assert.equal(await handle.revoke(account, machineId), true)
  const res = await held
  assert.equal(res.status, 401)
  assert.equal(await errorCode(res), 'device_unauthorized')
  assert.ok(Date.now() - started < 5000)
  assert.equal((await poll(token)).status, 401)
  assert.equal((await request('GET', '/api/runner/me', { token })).status, 401)
  assert.equal(await handle.get(account, machineId), null)
  assert.deepEqual(await handle.list(account), [])
  assert.equal(await handle.revoke(account, machineId), true)
})

test('a revoke committed by another server process ends the poll this process holds', async () => {
  const first = await setup()
  setPollHold(first.platform, 60_000)
  const second = await setup({ database: first.platform.database })
  const account = newId('acct')
  const { token, machineId } = await first.pair(account)
  const held = first.poll(token)
  await until(async () => (await first.handle.get(account, machineId))?.status === 'online', 'the poll to arrive')
  assert.equal(await second.handle.revoke(account, machineId), true)
  assert.equal((await held).status, 401)
})

test('one account can never see or remove another account’s computer', async () => {
  const { handle, pair } = await setup()
  const a = newId('acct')
  const b = newId('acct')
  const { machineId } = await pair(a)
  await pair(b, 'B desktop')
  assert.equal(await handle.get(b, machineId), null)
  assert.equal(await handle.revoke(b, machineId), false)
  assert.deepEqual((await handle.list(b)).map(m => m.name), ['B desktop'])
  assert.equal((await handle.get(a, machineId))?.name, 'Quan laptop')
})

test('the poll handler gets the computer, its agents and its runs, and its commands go back to the runner', async () => {
  const { handle, pair, poll } = await setup()
  const account = newId('acct')
  const { token, machineId } = await pair(account)
  const runId = newId('run') as RunId
  const seen: unknown[] = []
  handle.onPoll(async ({ signal, replaced, ...request }) => {
    seen.push({ ...request, aborted: signal.aborted || replaced.aborted })
    return [{ type: 'stop', runId }]
  })
  assert.throws(() => handle.onPoll(async () => []), /already has a handler/)
  const agents = [{ id: 'claude', name: 'Claude Code', version: '2.1.347', model: 'sonnet' }]
  const res = await poll(token, { agents, running: [runId, 'not-a-run'], version: '0.2.14', closes: true })
  assert.equal(res.status, 200)
  assert.deepEqual(await res.json(), { commands: [{ type: 'stop', runId }], newestRunner: LATEST_RUNNER_VERSION })
  assert.deepEqual(seen, [{ machineId, accountId: account, agents, version: '0.2.14', closes: true, running: [runId], stopping: null, aborted: false }])
})

test('with no handler a poll is held until the hold time, the runner leaving, or shutdown', async () => {
  const { pair, poll, platform } = await setup()
  const { token } = await pair(newId('acct'))

  setPollHold(platform, 50)
  const timed = await poll(token)
  assert.equal(timed.status, 200)
  assert.deepEqual(await timed.json(), { commands: [] })

  setPollHold(platform, 60_000)
  const leaving = new AbortController()
  const left = poll(token, undefined, leaving.signal)
  await new Promise(resolve => setTimeout(resolve, 50))
  leaving.abort()
  assert.deepEqual(await (await left).json(), { commands: [] })

  const started = Date.now()
  const held = poll(token)
  await new Promise(resolve => setTimeout(resolve, 50))
  await platform.close()
  const res = await held
  assert.equal(res.status, 200)
  assert.deepEqual(await res.json(), { commands: [] })
  assert.ok(Date.now() - started < 5000)
})

const chunks = (res: Response) => {
  if (!res.body) throw new Error('no body')
  const reader = res.body.getReader()
  const decoder = new TextDecoder()
  return { reader, next: async () => decoder.decode((await reader.read()).value) }
}

test('a held poll beats through the whole app, uncompressed, and ends as plain JSON', async () => {
  const { pair, request, platform } = await setup()
  const { token } = await pair(newId('acct'))
  setPollHold(platform, 5000, 100)
  const send = () => request('POST', '/api/runner/poll', { token, body: { agents: [], running: [] }, headers: { 'accept-encoding': 'gzip, deflate, br' } })
  const res = await send()
  assert.deepEqual(
    [res.status, res.headers.get('x-legan-answer'), res.headers.get('x-legan-poll-beat'), res.headers.get('content-encoding'), res.headers.get('cache-control'), res.headers.get('x-accel-buffering')],
    [200, '1', '100', null, 'no-cache, no-transform', 'no'],
  )
  const { reader, next } = chunks(res)
  assert.equal(await next(), ' ')
  assert.equal(await next(), ' ')
  setPollHold(platform, 400, 100)
  await reader.cancel()
  assert.match(await (await send()).text(), /^ +\{"commands":\[\]\}$/)
})

test('asking a computer to look ends its held poll with that command, and only its owner can ask', async () => {
  const { app, pair, poll, platform, handle, request } = await setup()
  const owner = await testSignIn(app, platform, 'owner@example.com')
  const other = await testSignIn(app, platform, 'other@example.com')
  const { token, machineId } = await pair(owner.accountId)
  const ask = (who: typeof owner, id: string = machineId) => app.request(`/api/machines/${id}/look`, { method: 'POST', headers: who.headers })
  setPollHold(platform, 60_000)
  let ended = false
  const holding = async () => {
    const res = await poll(token)
    ended = true
    return res.json()
  }
  const held = holding()
  await until(async () => (await handle.get(owner.accountId, machineId))?.status === 'online', 'the poll to arrive')
  assert.equal((await ask(other)).status, 404)
  assert.equal((await ask(owner, newId('mach'))).status, 404)
  assert.equal((await request('POST', `/api/machines/${machineId}/look`)).status, 401)
  assert.equal(ended, false)
  assert.equal((await ask(owner)).status, 202)
  assert.deepEqual(await held, { commands: [{ type: 'look' }] })
  setPollHold(platform, 0)
  assert.deepEqual(await (await poll(token)).json(), { commands: [] }, 'one ask is one look')
})

test('an ask that comes between two polls is given to the next one, unless that takes too long', async () => {
  const { app, pair, poll, platform } = await setup()
  const owner = await testSignIn(app, platform, 'owner@example.com')
  const { token, machineId } = await pair(owner.accountId)
  setPollHold(platform, 0)
  await poll(token)
  const ask = () => app.request(`/api/machines/${machineId}/look`, { method: 'POST', headers: owner.headers })
  const commands = async () => ((await (await poll(token)).json()) as { commands: unknown[] }).commands
  await ask()
  await until(async () => (await commands()).length === 1, 'the look')
  assert.deepEqual(await commands(), [])
  await ask()
  await new Promise(resolve => setTimeout(resolve, 200))
  platform.clock.advance(31_000)
  assert.deepEqual(await commands(), [])
})

for (const waits of [true, false]) {
  test(`an ask to look ${waits ? 'taken by a poll the runner has cut' : 'that comes between two polls'} is given to each new poll until the runner says it is looking or has looked`, async () => {
    const { app, pair, poll, platform, handle } = await setup()
    const owner = await testSignIn(app, platform, 'owner@example.com')
    const { token, machineId } = await pair(owner.accountId)
    const commands = async (more: object = {}) => ((await (await poll(token, { agents: [], running: [], stopping: [], ...more })).json()) as { commands: unknown[] }).commands
    const LOOK = [{ type: 'look' }]
    setPollHold(platform, 0)
    await commands()
    const ask = async () => {
      setPollHold(platform, waits ? 60_000 : 0)
      const taken = waits ? commands() : null
      if (waits) await until(async () => (await handle.get(owner.accountId, machineId))?.status === 'online', 'the poll to arrive')
      await new Promise(resolve => setTimeout(resolve, 100))
      assert.equal((await app.request(`/api/machines/${machineId}/look`, { method: 'POST', headers: owner.headers })).status, 202)
      if (taken) assert.deepEqual(await taken, LOOK)
      else await new Promise(resolve => setTimeout(resolve, 200))
      setPollHold(platform, 0)
      platform.clock.advance(1000)
    }
    for (const heard of [{ looking: true }, { looked: { mark: 5, agoMs: 900 } }]) {
      await ask()
      assert.deepEqual(await commands(), LOOK)
      assert.deepEqual(await commands({ looked: { mark: 4, agoMs: 5000 } }), LOOK, 'a look from before the ask is no answer to it')
      assert.deepEqual(await commands(heard), [])
      assert.deepEqual(await commands(), [])
    }
    await ask()
    platform.clock.advance(30_000)
    assert.deepEqual(await commands(), [], 'after thirty seconds nobody waits for it')
  })
}

test('an ask to look is a message that a server from before it reads as nothing', async () => {
  const { app, pair, platform } = await setup()
  const owner = await testSignIn(app, platform, 'owner@example.com')
  const { machineId } = await pair(owner.accountId)
  const heard: Array<string | null> = []
  await platform.db.listen('machines_revoked', payload => void heard.push(payload))
  assert.equal((await app.request(`/api/machines/${machineId}/look`, { method: 'POST', headers: owner.headers })).status, 202)
  await until(() => heard.length === 1, 'the message')
  assert.deepEqual(heard, [`look:${machineId}`])
  assert.equal(parseId('mach', heard[0]), null, 'only a bare computer id ends a poll, and only null starts a check of every poll')
})

test('a poll is answered when the server can’t listen, and the next poll tries again', async () => {
  const { pair, poll, platform } = await setup()
  setPollHold(platform, 0)
  const { token } = await pair(newId('acct'))
  const { listen } = platform.db
  let tries = 0
  platform.db.listen = async () => {
    tries++
    throw new Error('too many connections')
  }
  try {
    for (const expected of [1, 2]) {
      const answer = await poll(token)
      assert.deepEqual([answer.status, await answer.json(), tries], [200, { commands: [] }, expected])
    }
  } finally {
    platform.db.listen = listen
  }
})

test('a computer says how long ago it looked, and a runner that never says so has no such time', async () => {
  const { handle, pair, poll, platform } = await setup()
  setPollHold(platform, 0)
  const account = newId('acct', Date.parse('2026-12-26T07:20:00Z'))
  assert.match(account, /MARK/)
  const { token, machineId } = await pair(account)
  const looked = async (more: object) => {
    assert.equal((await poll(token, { agents: [], running: [], ...more })).status, 200, JSON.stringify(more))
    return (await handle.get(account, machineId))?.lookedAt
  }
  const at = new Date(platform.clock.now().getTime() - 60_000).toISOString()
  assert.equal(await looked({ looked: { mark: 7, agoMs: 60_000 } }), at)
  platform.clock.advance(1000)
  assert.equal(await looked({ looked: { mark: 7, agoMs: 60_000 } }), at, 'a request that took a second longer is not a new look')
  assert.equal(await looked({ looked: { mark: 8, agoMs: 0 } }), platform.clock.now().toISOString())
  platform.clock.advance(50)
  assert.equal(await looked({ looked: { mark: 9, agoMs: 0 } }), platform.clock.now().toISOString(), 'two looks 50 ms apart are two')
  const keysOf = (value: unknown): string[] => value && typeof value === 'object' ? Object.entries(value).flatMap(([key, inner]) => [key, ...keysOf(inner)]) : []
  const names = keysOf(await handle.get(account, machineId))
  assert.ok(names.includes('lookedAt'))
  assert.deepEqual(names.filter(name => /mark/i.test(name)), [], 'the mark of a look is not given out')
  for (const bad of [{}, { looked: { mark: 9 } }, { looked: { mark: 9, agoMs: -1 } }, { looked: { mark: 'now', agoMs: 0 } }]) assert.equal(await looked(bad), null)
})

test('a poll says that an agent’s own settings stop its chats and documents with one word, and nothing else is kept', async () => {
  const { handle, pair, poll, platform } = await setup()
  setPollHold(platform, 0)
  const account = newId('acct')
  const { token, machineId } = await pair(account)
  const claude = { id: 'claude', name: 'Claude Code', version: '2.1.347', model: null }
  const kept = async (settings?: unknown) => {
    assert.equal((await poll(token, { agents: [{ ...claude, settings }], running: [] })).status, 200)
    return (await handle.get(account, machineId))?.agents
  }
  assert.deepEqual(await kept('too_wide'), [{ ...claude, settings: 'too_wide' }])
  for (const other of [undefined, '/home/someone', { path: '/home/someone' }]) assert.deepEqual(await kept(other), [claude])
})

test('the server knows which agents can answer from a copy of a chat and take a message while they work, and pages are not sent it', async () => {
  const { handle, pair, poll, platform } = await setup()
  setPollHold(platform, 0)
  const account = newId('acct')
  const { token, machineId } = await pair(account)
  const claude = { id: 'claude', name: 'Claude Code', version: '2.1.347', model: null }
  const kept = async (can?: unknown) => {
    assert.equal((await poll(token, { agents: [{ ...claude, forks: can, takesMessages: can, messagesStay: can }], running: [] })).status, 200)
    return (await handle.get(account, machineId))?.agents
  }
  assert.deepEqual(await kept(true), [{ ...claude, forks: true, takesMessages: true, messagesStay: true }])
  const { rows: [row] } = await platform.db.query<{ shown: { agents: object[] } }>('select shown from machines_computers where id = $1', [machineId])
  assert.deepEqual(row?.shown.agents, [claude])
  for (const other of [undefined, false, 'yes']) assert.deepEqual(await kept(other), [claude])
})

test('only a runner that is behind is told the newest version, in a quick answer and at the end of a beating one', async () => {
  const { handle, pair, poll, platform } = await setup()
  const { token } = await pair(newId('acct'))
  const runId = newId('run') as RunId
  handle.onPoll(({ signal }) => new Promise(resolve => {
    const answer = () => resolve([{ type: 'stop', runId }])
    if (signal.aborted) answer()
    else signal.addEventListener('abort', answer, { once: true })
  }))
  const commands = [{ type: 'stop', runId }]
  for (const [holdMs, beatMs] of [[0, 1000], [300, 50]] as const) {
    setPollHold(platform, holdMs, beatMs)
    const text = async (version?: string) => (await poll(token, { agents: [], running: [], ...(version && { version }) })).text()
    const behind = await text('0.0.1')
    assert.equal(behind.startsWith(' '), holdMs > 0)
    assert.deepEqual(JSON.parse(behind), { commands, newestRunner: LATEST_RUNNER_VERSION })
    for (const version of [LATEST_RUNNER_VERSION, '9999.0.0', undefined]) assert.deepEqual(JSON.parse(await text(version)), { commands })
  }
})

test('a computer revoked while its poll beats gets an empty answer, and its next poll gets the 401', async () => {
  const { handle, pair, poll, platform } = await setup()
  setPollHold(platform, 60_000, 50)
  const account = newId('acct')
  const { token, machineId } = await pair(account)
  handle.onPoll(({ signal }) => new Promise(resolve => signal.addEventListener('abort', () => resolve([{ type: 'stop', runId: newId('run') as RunId }]), { once: true })))
  const res = await poll(token)
  assert.equal(res.status, 200)
  await handle.revoke(account, machineId)
  assert.deepEqual(await res.json(), { commands: [] })
  const next = await poll(token)
  assert.equal(next.status, 401)
  assert.equal(await errorCode(next), 'device_unauthorized')
})

test('a runner that leaves a beating poll ends its wait, and a failure is an error before the beats and a broken answer after', async () => {
  const { handle, pair, poll, platform } = await setup()
  setPollHold(platform, 60_000, 50)
  const { token } = await pair(newId('acct'))
  let ended = false
  let act: (signal: AbortSignal) => Promise<never[]> = signal => new Promise(resolve => signal.addEventListener('abort', () => { ended = true; resolve([]) }, { once: true }))
  handle.onPoll(({ signal }) => act(signal))
  await chunks(await poll(token)).reader.cancel()
  await until(() => ended, 'the wait to end')
  act = async () => { throw new Error('early') }
  assert.equal((await poll(token)).status, 500)
  act = async () => { await new Promise(resolve => setTimeout(resolve, 150)); throw new Error('late') }
  const late = await poll(token)
  assert.equal(late.status, 200)
  await assert.rejects(late.text())
  assert.ok(platform.logs.some(l => l['event'] === 'machines.poll_failed'))
})

test('a signed-in browser makes a pairing code, lists its computers and removes one, and never touches another account’s', async () => {
  const { app, platform, request, poll } = await setup()
  setPollHold(platform, 60_000)
  const a = await testSignIn(app, platform)
  const b = await testSignIn(app, platform)
  const browser = (who: { headers: Record<string, string> }, method: string, path: string) => app.request(path, { method, headers: who.headers })

  const made = await browser(a, 'POST', '/api/machines/pairing')
  assert.equal(made.status, 200)
  const { code } = (await made.json()) as { code: string }
  assert.match(code, CODE)
  const paired = await request('POST', '/api/runner/pair', { body: { code, name: 'Quan laptop', os: 'macOS 26.1' } })
  const { token, machineId } = (await paired.json()) as { token: string; machineId: string }

  const held = poll(token, { agents: [{ id: 'claude', name: 'Claude Code', version: '2.1.347', model: 'sonnet' }], running: [] })
  const listed = async (who: { headers: Record<string, string> }) => ((await (await browser(who, 'GET', '/api/machines')).json()) as { computers: Array<{ id: string; status: string }> }).computers
  await until(async () => (await listed(a))[0]?.status === 'online', 'the computer to come online')
  assert.deepEqual(await listed(a), [
    { id: machineId, name: 'Quan laptop', os: 'macOS 26.1', status: 'online', lastSeenAt: platform.clock.now().toISOString(), agents: [{ id: 'claude', name: 'Claude Code', version: '2.1.347', model: 'sonnet' }], runnerVersion: null, updateAvailable: true, updateCommand: `curl -fsSL ${platform.config.siteOrigin}/install.sh | LEGAN_SERVER=${platform.config.siteOrigin} bash`, ...UNREPORTED },
  ])
  assert.deepEqual(await listed(b), [])

  const theirs = await browser(b, 'DELETE', `/api/machines/${machineId}`)
  assert.equal(theirs.status, 404)
  assert.equal(await errorCode(theirs), 'not_found')
  assert.equal((await browser(a, 'DELETE', '/api/machines/mach_nope')).status, 404)
  assert.equal((await app.request('/api/machines')).status, 401)
  assert.equal((await app.request('/api/machines/pairing', { method: 'POST', headers: { cookie: a.cookie } })).status, 403)

  assert.equal((await browser(a, 'DELETE', `/api/machines/${machineId}`)).status, 204)
  assert.equal((await held).status, 401)
  assert.equal((await poll(token)).status, 401)
  assert.equal((await browser(a, 'DELETE', `/api/machines/${machineId}`)).status, 204)
  assert.deepEqual(await listed(a), [])
})

test('the account’s workspace shows each computer, written only when what the browser shows changes', async () => {
  const first = await setup()
  setPollHold(first.platform, 0)
  const second = await setup({ database: first.platform.database })
  const { app, platform, records, handle, poll } = first
  const browser = await testSignIn(app, platform)
  const account = browser.accountId
  const { code } = (await (await app.request('/api/machines/pairing', { method: 'POST', headers: browser.headers })).json()) as { code: string }
  const paired = await first.request('POST', '/api/runner/pair', { body: { code, name: 'Quan laptop', os: 'Ubuntu 24.04' } })
  const { token, machineId } = (await paired.json()) as { token: string; machineId: string }

  const writes = async () => {
    const changes = await records.changesSince(account, 0)
    assert.equal(changes.resync, false)
    return changes.resync ? [] : changes.changes.filter(change => change.collection === 'computers')
  }
  const shown = async () => (await records.snapshot(account)).records.find(record => record.collection === 'computers' && record.id === machineId)?.data
  const fresh = { runnerVersion: null, updateAvailable: false, ...UNREPORTED }
  const current = { runnerVersion: LATEST_RUNNER_VERSION, pullOptions: true, readsGithub: true, readsIssues: true, updateAvailable: false, ...UNREPORTED }
  assert.deepEqual(await shown(), { name: 'Quan laptop', os: 'Ubuntu 24.04', status: 'offline', lastSeenAt: null, agents: [], ...fresh })

  const claude = { id: 'claude', name: 'Claude Code', version: '2.1.347', model: 'sonnet' }
  await poll(token, { agents: [claude], running: [], version: LATEST_RUNNER_VERSION })
  const onlineAt = platform.clock.now().toISOString()
  assert.deepEqual(await shown(), { name: 'Quan laptop', os: 'Ubuntu 24.04', status: 'online', lastSeenAt: onlineAt, agents: [claude], ...current })
  assert.equal((await writes()).length, 2)

  for (let i = 0; i < 3; i++) {
    platform.clock.advance(20_000)
    await poll(token, { agents: [claude], running: [], version: LATEST_RUNNER_VERSION })
  }
  assert.equal((await handle.sweep()), 0)
  assert.equal((await writes()).length, 2)

  const codex = { id: 'codex', name: 'Codex', version: '0.177.3', model: null, problem: 'sandbox' }
  await poll(token, { agents: [claude, codex], running: [], version: LATEST_RUNNER_VERSION })
  const lastPoll = platform.clock.now().toISOString()
  assert.equal((await writes()).length, 3)
  assert.deepEqual((await shown())?.['agents'], [claude, codex])

  platform.clock.advance(44_999)
  assert.equal(await handle.sweep(), 0)
  platform.clock.advance(1)
  second.platform.clock.set(platform.clock.now())
  const swept = await Promise.all([handle.sweep(), second.handle.sweep(), handle.sweep()])
  assert.ok(swept.reduce((a, b) => a + b, 0) >= 1)
  assert.deepEqual(await shown(), { name: 'Quan laptop', os: 'Ubuntu 24.04', status: 'offline', lastSeenAt: lastPoll, agents: [claude, codex], ...current })
  assert.equal((await writes()).length, 4)
  assert.equal(await handle.sweep(), 0)

  const refused = await app.request('/api/sync/mutations', {
    method: 'POST',
    headers: browser.headers,
    body: JSON.stringify({ mutations: [{ mutationId: 'm1', collection: 'computers', id: machineId, op: 'patch', data: { status: 'online' } }] }),
  })
  assert.equal(refused.status, 200)
  assert.deepEqual(((await refused.json()) as { results: Array<{ status: string; reason?: string }> }).results.map(r => [r.status, r.reason]), [['refused', 'server_owned']])
  const wholeRecord = await app.request('/api/sync/mutations', {
    method: 'POST',
    headers: browser.headers,
    body: JSON.stringify({
      mutations: [
        { mutationId: 'm2', collection: 'computers', id: machineId, op: 'delete' },
        { mutationId: 'm3', collection: 'computers', id: machineId, op: 'put', data: { name: 'Quan laptop' } },
        { mutationId: 'm4', collection: 'computers', id: 'mach_made_up', op: 'put', data: { name: 'Fake' } },
      ],
    }),
  })
  assert.deepEqual(((await wholeRecord.json()) as { results: Array<{ status: string; reason?: string }> }).results.map(r => [r.status, r.reason]), [['refused', 'server_owned'], ['refused', 'server_owned'], ['refused', 'server_owned']])
  assert.equal((await shown())?.['name'], 'Quan laptop')

  await poll(token, { agents: [claude, codex], running: [] })
  assert.equal((await shown())?.['status'], 'online')
  assert.equal((await app.request(`/api/machines/${machineId}`, { method: 'DELETE', headers: browser.headers })).status, 204)
  assert.equal(await shown(), undefined)
  const all = await writes()
  assert.deepEqual(all.map(change => change.op), ['put', 'put', 'put', 'put', 'put', 'delete'])
  assert.ok(all.every(change => change.origin === 'server:machines'))
  assert.deepEqual(all.map(change => change.mutationId), [1, 2, 3, 4, 5, 6].map(n => `machines:${machineId}:${n}`))
})

test('the pairing answer carries the command to copy, with the code inside, pointed at this site', async () => {
  const { app, platform } = await setup()
  const browser = await testSignIn(app, platform)
  const made = (await (await app.request('/api/machines/pairing', { method: 'POST', headers: browser.headers })).json()) as { code: string; expiresAt: string; commands: { unix: string; windows: string } }
  assert.match(made.code, CODE)
  assert.ok(made.expiresAt)
  assert.equal(made.commands.unix, `curl -fsSL ${platform.config.siteOrigin}/install.sh | LEGAN_SERVER=${platform.config.siteOrigin} LEGAN_CODE=${made.code} bash`)
  assert.equal(made.commands.windows, `$env:LEGAN_SERVER='${platform.config.siteOrigin}'; $env:LEGAN_CODE='${made.code}'; irm ${platform.config.siteOrigin}/install.ps1 | iex`)
})

test('with a task address set, the command to copy still installs from the site, whichever address asks', async () => {
  const { app, platform } = await setup({ taskOrigin: 'https://task.legan.test' })
  const { headers } = await testSignIn(app, platform)
  for (const origin of [platform.config.siteOrigin, platform.config.taskOrigin]) {
    const { commands } = (await (await app.request('/api/machines/pairing', { method: 'POST', headers: { ...headers, origin } })).json()) as { commands: { unix: string; windows: string } }
    for (const command of Object.values(commands)) assert.deepEqual([...new Set(command.match(/https:\/\/[^/ ';]+/g))], ['https://legan.test'])
  }
})

test('the real site gets the short command with no server in it', async () => {
  const { installCommands } = await import('./install.ts')
  assert.deepEqual(installCommands('https://legan.app', 'ABCD2345'), {
    unix: 'curl -fsSL https://legan.app/install.sh | LEGAN_CODE=ABCD2345 bash',
    windows: "$env:LEGAN_CODE='ABCD2345'; irm https://legan.app/install.ps1 | iex",
  })
})

test('the command that updates a connected computer has no code, fits its system and names any other site', async () => {
  const { updateCommand } = await import('./install.ts')
  assert.deepEqual(['macOS 16.2', 'Ubuntu 24.04', 'Windows 11'].map(os => updateCommand('https://legan.app', os)), [
    'curl -fsSL https://legan.app/install.sh | bash', 'curl -fsSL https://legan.app/install.sh | bash', 'irm https://legan.app/install.ps1 | iex',
  ])
  assert.deepEqual(['Ubuntu 24.04', 'Windows 11'].map(os => updateCommand('https://legan.test', os)), [
    'curl -fsSL https://legan.test/install.sh | LEGAN_SERVER=https://legan.test bash', "$env:LEGAN_SERVER='https://legan.test'; irm https://legan.test/install.ps1 | iex",
  ])
})

test('a computer shows its runner version, and is behind when it is older than the newest or never said', async () => {
  const { handle, pair, poll, platform } = await setup()
  setPollHold(platform, 0)
  const account = newId('acct')
  const { token, machineId } = await pair(account)
  assert.equal((await poll(token, { agents: [], running: [] })).status, 200)
  assert.deepEqual(await handle.get(account, machineId).then(c => [c?.runnerVersion, c?.updateAvailable]), [null, true])
  assert.equal((await poll(token, { agents: [], running: [], version: '0.0.1' })).status, 200)
  assert.deepEqual(await handle.get(account, machineId).then(c => [c?.runnerVersion, c?.updateAvailable]), ['0.0.1', true])
  assert.equal((await poll(token, { agents: [], running: [], version: LATEST_RUNNER_VERSION })).status, 200)
  assert.deepEqual(await handle.get(account, machineId).then(c => [c?.runnerVersion, c?.updateAvailable]), [LATEST_RUNNER_VERSION, false])
  assert.equal((await poll(token, { agents: [], running: [], version: 'not a version' })).status, 400)
  assert.equal(isBehind('0.2.0', '0.10.0'), true)
  assert.equal(isBehind('1.0.0', '0.10.0'), false)
  assert.equal(isBehind('0.10.0', '0.10.0'), false)
})

test('a computer says which newer version it doesn’t take, and why, until it runs another one or a newer one is out', async () => {
  const { handle, pair, poll, platform } = await setup()
  setPollHold(platform, 0)
  const account = newId('acct')
  const { token, machineId } = await pair(account)
  const shown = async () => {
    const computer = await handle.get(account, machineId)
    assert.ok(computer)
    return [computer.runnerVersion, computer.updateAvailable, computer.notTaken]
  }
  const says = async (version: string | undefined, notTaken?: unknown) => {
    assert.equal((await poll(token, { agents: [], running: [], ...(version && { version }), ...(notTaken !== undefined && { notTaken }) })).status, 200)
    return shown()
  }
  const newest = LATEST_RUNNER_VERSION
  assert.deepEqual(await says('0.0.2'), ['0.0.2', true, undefined], 'an older runner')
  for (const why of ['went_back', 'not_started', 'needs_command']) {
    const fact = { version: newest, why }
    for (const time of ['at first', 'after a restart']) assert.deepEqual(await says('0.0.2', fact), ['0.0.2', true, fact], time)
    assert.deepEqual(await says('0.0.2'), ['0.0.2', true, undefined], 'a runner that doesn’t send it clears it')
    await says('0.0.2', fact)
    platform.clock.advance(60_000)
    assert.equal((await handle.get(account, machineId))?.status, 'offline')
    assert.deepEqual(await shown(), ['0.0.2', true, fact], 'offline')
    for (const other of ['0.0.2', '0.0.1', 'words', `${newest} and more`, '', null, 7, [newest]]) assert.deepEqual(await says('0.0.2', { version: other, why }), ['0.0.2', true, undefined], JSON.stringify(other))
    assert.deepEqual(await says(undefined, fact), [null, true, undefined])
    assert.deepEqual(await says('0.0.2', { version: '0.0.3', why }), ['0.0.2', true, undefined], 'a newer version is out')
    await says('0.0.2', fact)
    assert.deepEqual(await says(newest), [newest, false, undefined], 'installed again')
    assert.deepEqual(await says(newest, { version: '9999.0.0', why }), [newest, false, undefined], 'nothing newer to install')
  }
  const command = async () => (await handle.get(account, machineId))?.updateCommand
  const installs = `curl -fsSL ${platform.config.siteOrigin}/install.sh | LEGAN_SERVER=${platform.config.siteOrigin} bash`
  for (const [fact, expected] of [
    [{ version: newest, why: 'needs_command' }, installs], [undefined, installs], [{ version: '0.0.3', why: 'went_back' }, installs],
    [{ version: newest, why: 'went_back' }, undefined], [{ version: newest, why: 'not_started' }, undefined],
  ] as const) {
    await says('0.0.2', fact)
    assert.equal(await command(), expected, JSON.stringify(fact))
  }
  await says(newest)
  assert.equal(await command(), undefined, 'nothing to install')
  await says('0.0.2', { version: newest, why: 'went_back' })
  for (const other of [newest, null, 7, [], {}, { version: newest }, { version: newest, why: 'words' }]) {
    assert.deepEqual(await says('0.0.2', other), ['0.0.2', true, undefined], JSON.stringify(other))
    await says('0.0.2', { version: newest, why: 'went_back' })
  }
  assert.deepEqual(await says('0.0.2', { version: newest, why: 'not_started', more: 'words' }), ['0.0.2', true, { version: newest, why: 'not_started' }])
})

test('the account’s workspace shows which version a computer doesn’t take, and that it no longer says so', async () => {
  const { app, platform, records, request, poll } = await setup()
  setPollHold(platform, 0)
  const browser = await testSignIn(app, platform)
  const { code } = (await (await app.request('/api/machines/pairing', { method: 'POST', headers: browser.headers })).json()) as { code: string }
  const { token } = (await (await request('POST', '/api/runner/pair', { body: { code, name: 'Quan laptop', os: 'Ubuntu 24.04' } })).json()) as { token: string }
  const shown = async () => (await records.snapshot(browser.accountId)).records.find(record => record.collection === 'computers')?.data
  const fact = { version: LATEST_RUNNER_VERSION, why: 'went_back' }
  await poll(token, { agents: [], running: [], version: '0.0.2', notTaken: fact })
  assert.deepEqual((await shown())?.['notTaken'], fact)
  await poll(token, { agents: [], running: [], version: LATEST_RUNNER_VERSION })
  assert.equal('notTaken' in ((await shown()) ?? {}), false)
})

test('the newest runner version the server knows is the one in runner/package.json', async () => {
  const runnerPackage = JSON.parse(readFileSync(new URL('../../../../runner/package.json', import.meta.url), 'utf8')) as { version: string }
  assert.equal(LATEST_RUNNER_VERSION, runnerPackage.version)
  assert.equal(isBehind(LATEST_RUNNER_VERSION, LENDS_CODEX_FROM), false, 'the newest Legan may lend its Codex')
})

test('linking again from the same computer retires its old key, and the answer says whether it is the same account', async () => {
  const { handle, request, pair } = await setup()
  const account = newId('acct')
  const first = await pair(account)
  const { code } = await handle.createPairingCode(account)
  const again = await request('POST', '/api/runner/pair', { body: { code, name: 'Quan laptop', os: 'Ubuntu 24.04', previousToken: first.token } })
  assert.equal(again.status, 200)
  const second = (await again.json()) as { token: string; machineId: string; sameAccount: boolean }
  assert.equal(second.sameAccount, true)
  assert.equal((await request('GET', '/api/runner/me', { token: first.token })).status, 401)
  assert.equal((await request('GET', '/api/runner/me', { token: second.token })).status, 200)
  assert.deepEqual((await handle.list(account)).map(c => c.id), [second.machineId])

  const other = newId('acct')
  const theirs = await pair(other)
  const mine = await handle.createPairingCode(account)
  const moved = await request('POST', '/api/runner/pair', { body: { code: mine.code, name: 'x', os: 'y', previousToken: theirs.token } })
  assert.equal(moved.status, 200)
  assert.equal(((await moved.json()) as { sameAccount: boolean }).sameAccount, false)
  assert.equal((await request('GET', '/api/runner/me', { token: theirs.token })).status, 401)
  assert.deepEqual(await handle.list(other), [])
})

test('only the account of the earlier link is the same one: a removed computer still counts, no earlier key or a strange one never does', async () => {
  const { handle, request, pair } = await setup()
  const account = newId('acct')
  const link = async (previousToken?: string, owner = account) => {
    const { code } = await handle.createPairingCode(account, owner)
    const answer = await request('POST', '/api/runner/pair', { body: { code, name: 'Laptop', os: 'Linux', previousToken } })
    return (await answer.json()) as { token: string; machineId: string; sameAccount: boolean }
  }
  const first = await pair(account)
  assert.equal(await handle.revoke(account, first.machineId), true)
  const back = await link(first.token)
  assert.equal(back.sameAccount, true)
  assert.equal((await link()).sameAccount, false)
  assert.equal((await link('a-key-nobody-has-ever-seen-before-now')).sameAccount, false)
  const colleague = await link(back.token, newId('acct'))
  assert.equal(colleague.sameAccount, false)
  assert.equal((await request('GET', '/api/runner/me', { token: back.token })).status, 401)
})

test('a runner can ask to be forgotten when it is removed from the computer', async () => {
  const { handle, request, pair } = await setup()
  const account = newId('acct')
  const { token } = await pair(account)
  assert.equal((await request('DELETE', '/api/runner/me', { token })).status, 204)
  assert.equal((await request('GET', '/api/runner/me', { token })).status, 401)
  assert.equal((await request('DELETE', '/api/runner/me', { token })).status, 401)
  assert.deepEqual(await handle.list(account), [])
})

const REPO = { key: 'github.com/acme/app', name: 'app', defaultBranch: 'main', host: 'github', checks: [{ name: 'Tests', command: 'npm test' }] }

test('a poll keeps the repositories, whether commands can run, and the proxy, and an older runner that never says leaves them unknown', async () => {
  const { handle, pair, poll, platform } = await setup()
  setPollHold(platform, 0)
  const account = newId('acct')
  const { token, machineId } = await pair(account)
  const details = async (extra: Record<string, unknown>) => {
    assert.equal((await poll(token, { agents: [], running: [], ...extra })).status, 200)
    const computer = await handle.get(account, machineId)
    return [computer?.repos, computer?.commands, computer?.proxy]
  }
  const proxy = { address: '100.101.102.103:4460', name: 'desk' }
  assert.deepEqual(await details({}), [null, null, null])
  assert.deepEqual(await details({ repos: [], commands: false, proxy: null }), [[], false, null])
  assert.deepEqual(await details({ repos: [REPO], commands: true, proxy }), [[REPO], true, proxy])
  const checks = [{ name: 'Tests', command: 'npm test', online: false }, { name: 'Links', command: 'npm run links', online: true }, { name: 'Lint', command: 'npm run lint', online: 'yes' }]
  assert.deepEqual((await details({ repos: [{ ...REPO, checks }] }))[0], [{ ...REPO, checks: [checks[0], checks[1], { name: 'Lint', command: 'npm run lint' }] }])
  assert.deepEqual((await details({ repos: [{ ...REPO, install: 'npm ci' }] }))[0], [{ ...REPO, install: 'npm ci' }])
  assert.deepEqual((await details({ repos: [{ ...REPO, tests: ['checks/**'] }] }))[0], [{ ...REPO, tests: ['checks/**'] }])
  for (const tests of [[], 'checks/**', ['x'.repeat(201)]]) assert.deepEqual((await details({ repos: [{ ...REPO, tests }] }))[0], [REPO])
  assert.deepEqual((await details({ repos: [{ ...REPO, env: ['DATABASE_HOST'] }] }))[0], [{ ...REPO, env: ['DATABASE_HOST'] }])
  for (const env of [[], ['A=b'], 'A']) assert.deepEqual((await details({ repos: [{ ...REPO, env }] }))[0], [REPO], 'variable names Legan can’t read are left out, and the repository stays')
  for (const install of ['', 7, 'x'.repeat(501)]) assert.deepEqual((await details({ repos: [{ ...REPO, install }] }))[0], [REPO], 'an install command Legan can’t read is left out, and the repository stays')
  assert.deepEqual(await details({}), [null, null, null])
})

test('a computer shows the default branch of its latest report, and none when the report names none', async () => {
  const { handle, pair, poll, platform } = await setup()
  setPollHold(platform, 0)
  const account = newId('acct')
  const { token, machineId } = await pair(account)
  for (const defaultBranch of ['main', 'trunk', null]) {
    assert.equal((await poll(token, { agents: [], running: [], repos: [{ ...REPO, defaultBranch }] })).status, 200)
    assert.deepEqual((await handle.get(account, machineId))?.repos, [{ ...REPO, defaultBranch }])
  }
})

test('a repository or proxy Legan cannot read is left out, and never costs the computer its link', async () => {
  const { handle, pair, poll, platform } = await setup()
  setPollHold(platform, 0)
  const account = newId('acct')
  const { token, machineId } = await pair(account)
  const kept = async (repos: unknown) => {
    assert.equal((await poll(token, { agents: [], running: [], repos, commands: 'yes' })).status, 200)
    return (await handle.get(account, machineId))?.repos?.map(repo => repo.key) ?? null
  }
  for (const key of ['https://user:secret@github.com/acme/app', 'token@github.com/acme/app', '../../etc', 'github.com/../app', 'app', `github.com/${'a'.repeat(200)}`]) assert.deepEqual(await kept([{ ...REPO, key }, REPO]), [REPO.key], key)
  assert.deepEqual(await kept([{ ...REPO, checks: [{ name: 'Tests', command: 'x'.repeat(501) }] }]), [])
  assert.deepEqual(await kept('github.com/acme/app'), null)
  await kept([{ ...REPO, problem: 'The folder is gone from this computer.' }])
  assert.equal((await handle.get(account, machineId))?.repos?.[0]?.problem, 'The folder is gone from this computer.')
  assert.equal((await kept(Array.from({ length: 150 }, (_, i) => ({ ...REPO, key: `github.com/acme/app-${i}` }))))?.length, 100)
  assert.deepEqual(await kept([REPO, { ...REPO, name: 'again' }]), [REPO.key])

  for (const address of ['0.0.0.0:4460', '192.168.1.4:4460', '100.200.1.1:4460', 'example.com:4460', '127.0.0.1:4460', 'https://100.101.102.103:4460/x']) {
    await poll(token, { agents: [], running: [], proxy: { address, name: null } })
    assert.equal((await handle.get(account, machineId))?.proxy, null, address)
  }
})

test('details go old a day after the last poll, are never shown as current while offline, and a reconnect makes them current again', async () => {
  const { handle, records, pair, poll, platform } = await setup()
  setPollHold(platform, 0)
  const account = newId('acct')
  const { token, machineId } = await pair(account)
  const shown = async () => {
    await handle.sweep()
    const data = (await records.get(account, 'computers', machineId))?.data
    return [data?.['status'], data?.['detailsOld'], data?.['lastSeenAt'], (data?.['repos'] as unknown[] | null)?.length]
  }
  await poll(token, { agents: [], running: [], repos: [REPO] })
  const seen = platform.clock.now().toISOString()
  assert.deepEqual(await shown(), ['online', false, seen, 1])
  platform.clock.advance(45_000)
  assert.deepEqual(await shown(), ['offline', false, seen, 1])
  platform.clock.advance(24 * 60 * 60_000 - 45_001)
  assert.deepEqual(await shown(), ['offline', false, seen, 1])
  platform.clock.advance(1)
  assert.deepEqual(await shown(), ['offline', true, seen, 1])
  assert.equal(await handle.sweep(), 0)
  await poll(token, { agents: [], running: [], repos: [] })
  assert.deepEqual(await shown(), ['online', false, platform.clock.now().toISOString(), 0])
})

test('only the owner pauses a computer, the pause outlives a restart and its own polls, and no answer or record holds a secret', async () => {
  const s = await setup()
  setPollHold(s.platform, 0)
  const owner = await testSignIn(s.app, s.platform)
  const other = await testSignIn(s.app, s.platform)
  const { token, code, machineId } = await s.pair(owner.accountId)
  await s.poll(token)
  const put = (who: { headers: Record<string, string> }, paused: unknown, id: string = machineId) =>
    s.app.request(`/api/machines/${id}/paused`, { method: 'PUT', headers: who.headers, body: JSON.stringify({ paused }) })

  assert.equal((await put(other, true)).status, 404)
  assert.equal((await put(owner, true, 'mach_nope')).status, 404)
  assert.equal((await put(owner, 'yes')).status, 400)
  assert.equal((await s.request('PUT', `/api/machines/${machineId}/paused`, { token, body: { paused: true } })).status, 401)
  assert.equal((await s.handle.get(owner.accountId, machineId))?.pausedAt, null)

  const changes: string[] = []
  s.handle.onChange(async (_tx, machine, change) => void changes.push(`${machine.name} ${change}`))
  const pausedAt = s.platform.clock.now().toISOString()
  const answer = await (await put(owner, true)).text()
  assert.equal((JSON.parse(answer) as { computer: { pausedAt: string } }).computer.pausedAt, pausedAt)
  s.platform.clock.advance(1000)
  await put(owner, true)
  await s.poll(token)

  const restarted = await setup({ database: s.platform.database })
  assert.equal((await restarted.handle.get(owner.accountId, machineId))?.pausedAt, pausedAt)
  assert.equal((await s.records.get(owner.accountId, 'computers', machineId))?.data?.['pausedAt'], pausedAt)
  assert.equal((await put(owner, false)).status, 200)
  assert.equal((await s.records.get(owner.accountId, 'computers', machineId))?.data?.['pausedAt'], null)
  assert.deepEqual(changes, ['Quan laptop paused', 'Quan laptop resumed'])

  const listed = await (await s.app.request('/api/machines', { headers: owner.headers })).text()
  const everything = answer + listed + JSON.stringify(await s.records.snapshot(owner.accountId))
  for (const secret of [token, code, 'token_hash', 'code_hash']) assert.ok(!everything.includes(secret), secret)

  await s.handle.revoke(owner.accountId, machineId)
  assert.equal((await put(owner, true)).status, 404)
})

test('a computer that reports far too much can’t hide its pause or that it is offline, and text no database can hold costs it nothing', async () => {
  const { handle, records, pair, poll, platform } = await setup()
  setPollHold(platform, 0)
  const account = newId('acct')
  const { token, machineId } = await pair(account)
  const shown = async () => (await records.get(account, 'computers', machineId))?.data
  const huge = Array.from({ length: 100 }, (_, i) => ({ ...REPO, key: `github.com/acme/${'r'.repeat(150)}${i}`, checks: Array.from({ length: 20 }, () => ({ name: '漢'.repeat(80), command: '漢'.repeat(500) })) }))
  assert.equal((await poll(token, { agents: [], running: [], repos: huge })).status, 200)
  await handle.setPaused(account, machineId, true)
  assert.ok((await shown())?.['pausedAt'])
  platform.clock.advance(45_000)
  await handle.sweep()
  assert.equal((await shown())?.['status'], 'offline')
  assert.ok(!platform.logs.some(l => l['event'] === 'machines.mirror_refused'))
  for (const bad of ['a\u0000b', 'a\ud800', '\u202eevil']) {
    assert.equal((await poll(token, { agents: [], running: [], repos: [REPO, { ...REPO, key: 'github.com/acme/other', name: bad }] })).status, 200)
    assert.deepEqual((await handle.get(account, machineId))?.repos?.map(r => r.key), [REPO.key])
    assert.equal((await poll(token, { agents: [], running: [], repos: [{ ...REPO, problem: bad }] })).status, 200)
    assert.equal((await handle.get(account, machineId))?.repos?.[0]?.problem, 'Something is wrong with it.')
  }
})

test('linking again while the old link still polls and is paused never fails', async () => {
  const { handle, request, pair, poll, platform } = await setup()
  setPollHold(platform, 0)
  for (let i = 0; i < 25; i++) {
    const account = newId('acct')
    const old = await pair(account)
    await poll(old.token, { agents: [], running: [], version: '0.1.0' })
    const { code } = await handle.createPairingCode(account)
    const [again, ...polls] = await Promise.all([
      request('POST', '/api/runner/pair', { body: { code, name: 'New', os: 'Linux', previousToken: old.token } }),
      poll(old.token, { agents: [], running: [], version: '0.2.1' }),
      poll(old.token, { agents: [], running: [], version: '0.2.2' }),
      handle.setPaused(account, old.machineId, true).then(() => new Response()),
    ])
    assert.equal(again?.status, 200)
    for (const answer of polls) assert.ok([200, 401].includes(answer.status), String(answer.status))
    assert.deepEqual((await handle.list(account)).map(c => c.name), ['New'])
  }
})

test('what a computer says about its GitHub sign-in is kept as said, and anything else is unknown, never a failed poll', async () => {
  const { handle, pair, request, platform } = await setup()
  setPollHold(platform, 0)
  const account = newId('acct')
  const { token } = await pair(account)
  const told = async (extra: object) => {
    const answer = await request('POST', '/api/runner/poll', { token, body: { agents: [], running: [], ...extra } })
    assert.equal(answer.status, 200, JSON.stringify(extra))
    return (await handle.list(account))[0]?.github
  }
  for (const state of ['signed_in', 'signed_out', 'no_cli']) assert.deepEqual(await told({ github: { host: 'github.com', state } }), { host: 'github.com', state })
  assert.equal(await told({}), null, 'an older runner says nothing')
  for (const github of [null, 'signed_in', { host: 'github.com', state: 'later' }, { host: 'other.example', state: 'signed_in' }, { state: 'signed_in' }, []]) assert.equal(await told({ github }), null, JSON.stringify(github))
  assert.deepEqual(await told({ github: { host: 'github.com', state: 'signed_in', account: 'someone', token: 'secret' } }), { host: 'github.com', state: 'signed_in' }, 'nothing more is kept')
  assert.equal(await told({ aFieldFromLater: { any: 'thing' } }), null, 'a field this server does not know is no failure')
})
