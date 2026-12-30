import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { serve } from '@hono/node-server'
import type { Hub, HubLimit, HubUsageWeek, HubUse, HubUsedWeek } from '../../../../shared/index.ts'
import type { Module } from '../../platform/index.ts'
import { NO_MIGRATIONS, testApp } from '../../platform/testing/index.ts'
import { files } from '../files/index.ts'
import { identity, testSignIn } from '../identity/index.ts'
import { machines } from '../machines/index.ts'
import { workspace, type WorkspaceHandle } from '../workspace/index.ts'
import { runs, type RunsHandle, type RunView } from './index.ts'

const RUNNER = new URL('../../../../runner/cli.mjs', import.meta.url)
const CLI = RUNNER.pathname
const PROVIDER_KEY = 'made-up-provider-key'
const TOKENS = 12
const LOOK_EVERY_MS = 50
const DAY_MS = 24 * 60 * 60_000
const PEOPLE = { '127.0.0.1': 8, '127.0.0.2': 7 }

const CLAUDE = `const fs = require('node:fs')
if (process.argv.includes('--version')) { console.log('2.1.347 (Claude Code)'); process.exit(0) }
if (process.argv.includes('auth')) { console.log('{"loggedIn":false}'); process.exit(1) }
const given = process.argv[process.argv.indexOf('--settings') + 1]
const own = JSON.parse(given.startsWith('{') ? given : fs.readFileSync(given, 'utf8'))
const key = own.apiKeyHelper && require('node:child_process').execSync(own.apiKeyHelper, { encoding: 'utf8' }).trim()
const out = message => console.log(JSON.stringify(message))
process.stdin.resume().on('end', async () => {
  out({ type: 'system', subtype: 'init', session_id: 'b5a0c2d4-0000-4000-8000-000000000001', model: 'made-up', apiKeySource: key ? 'apiKeyHelper' : 'none' })
  const answer = await fetch(own.env.ANTHROPIC_BASE_URL + '/v1/messages', { method: 'POST', headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01' }, body: '{"model":"made-up"}' })
  const text = await answer.text()
  out({ type: 'result', subtype: 'success', is_error: !answer.ok, result: answer.ok ? 'Done.' : 'API Error: ' + answer.status + ' ' + text })
  process.exitCode = answer.ok ? 0 : 1
})`

const at = (one: { address(): AddressInfo | string | null }) => `http://127.0.0.1:${(one.address() as AddressInfo).port}`

const JOIN = `import { PassThrough, Readable } from 'node:stream'
import { legan } from ${JSON.stringify(new URL('home.mjs', RUNNER).href)}
import { hubCommand } from ${JSON.stringify(new URL('hub-command.mjs', RUNNER).href)}
const people = ${JSON.stringify(PEOPLE)}
const network = {
  allowed: address => address.startsWith('127.'), held: address => address === '127.0.0.1', address: async () => '127.0.0.1',
  whois: async address => ({ id: 'device-' + address, user: String(people[address]), tagged: false, routes: [], addresses: [address] }),
}
const input = Readable.from(['yes\\n', process.env.CODE + '\\n'])
process.exitCode = await hubCommand(legan(), ['join'], line => console.log(line), { network, input, output: new PassThrough().resume() })`

async function joinWith(home: string, code: string) {
  const child = spawn(process.execPath, ['--input-type=module', '-e', JOIN], { env: { PATH: process.env['PATH'] ?? '', HOME: home, LEGAN_HOME: home, CODE: code }, stdio: ['ignore', 'pipe', 'pipe'] })
  let said = ''
  for (const stream of [child.stdout, child.stderr]) stream.on('data', chunk => { said += String(chunk) })
  assert.equal((await once(child, 'close'))[0], 0, said)
}

async function hubWithTeammate(t: TestContext) {
  let opened: { runs: RunsHandle; records: WorkspaceHandle } | undefined
  const probe: Module = {
    name: 'probe',
    migrations: NO_MIGRATIONS,
    start(_platform, use) {
      opened = { runs: use(runs), records: use(workspace) }
      return {}
    },
  }
  const { app, platform } = await testApp([identity, workspace, files, machines, runs, probe], { loopbackProxies: true, hub: { mode: 'on' }, start: new Date() })
  const heard: string[] = []
  const server = serve({
    fetch: async (request: Request) => {
      heard.push(JSON.stringify([...request.headers]), await request.clone().text())
      return app.fetch(request)
    },
    port: 0, hostname: '127.0.0.1',
  })
  const provider = createServer((req, res) => {
    asked.push(req.headers)
    if (holds) return void req.resume().on('end', () => res.writeHead(200, { 'content-type': 'text/event-stream' }).write('event: message_start\ndata: {"type":"message_start","message":{"model":"made-up","usage":{"input_tokens":5,"output_tokens":1}}}\n\n'))
    req.resume().on('end', () => res.end(JSON.stringify({ type: 'message', model: 'made-up', stop_reason: 'end_turn', usage: { input_tokens: 5, output_tokens: TOKENS - 5 } })))
  }).listen(0, '127.0.0.1')
  const asked: object[] = []
  let holds = false
  await Promise.all([once(server, 'listening'), once(provider, 'listening')])
  const dir = mkdtempSync(join(tmpdir(), 'legan-guest-'))
  const children = new Set<ReturnType<typeof spawn>>()
  const stop = async (child: ReturnType<typeof spawn>, signal: NodeJS.Signals = 'SIGTERM') => {
    if (!children.has(child)) return
    const closed = once(child, 'close')
    child.kill(signal)
    await closed
  }
  t.after(async () => {
    await Promise.all([...children].map(child => stop(child)))
    if ('closeAllConnections' in server) server.closeAllConnections()
    provider.closeAllConnections()
    await Promise.all([server, provider].map(one => new Promise(resolve => one.close(resolve))))
    await platform.close()
    rmSync(dir, { recursive: true, force: true })
  })
  if (!opened) throw new Error('runs did not start')
  const { runs: handle, records } = opened

  let output = ''
  async function until<T>(read: () => Promise<T | null | undefined | false>, label: string): Promise<T> {
    for (const end = performance.now() + 60_000; performance.now() < end; await new Promise(ok => setTimeout(ok, LOOK_EVERY_MS))) {
      platform.clock.advance(LOOK_EVERY_MS)
      const found = await read()
      if (found) return found
    }
    throw new Error(`Timed out waiting for ${label}. The runners said:\n${output}`)
  }

  async function computer(name: string, address: keyof typeof PEOPLE) {
    const browser = await testSignIn(app, platform)
    const own = join(dir, name)
    mkdirSync(own)
    const program = (file: string, script: string) => {
      writeFileSync(join(own, file), `#!${process.execPath}\n${script}`)
      chmodSync(join(own, file), 0o755)
      return join(own, file)
    }
    const status = { BackendState: 'Running', Self: { HostName: name, TailscaleIPs: [address] }, CurrentTailnet: { StableID: `network-${PEOPLE[address]}` }, Peer: {} }
    const tailscale = program('tailscale', `const [action, , ip] = process.argv.slice(2)
const people = ${JSON.stringify(PEOPLE)}
if (action === 'whois') console.log(JSON.stringify({ Node: { StableID: 'device-' + ip, ComputedName: 'computer-' + people[ip], User: people[ip], Addresses: [ip + '/32'], AllowedIPs: [ip + '/32'] } }))
else console.log(action === 'get' ? 'false' : ${JSON.stringify(JSON.stringify(status))})`)
    const env = { PATH: process.env['PATH'] ?? '', HOME: own, LEGAN_HOME: join(own, 'home'), LEGAN_CLAUDE: program('claude', CLAUDE), LEGAN_CODEX: join(own, 'none'), LEGAN_GROK: join(own, 'no-grok'), LEGAN_TAILSCALE: tailscale }
    const legan = (args: string[]) => {
      const child = spawn(process.execPath, ['--import=' + join(process.cwd(), '../ci/calendar-clock.mjs'), CLI, ...args], { env, stdio: ['ignore', 'pipe', 'pipe'] })
      let said = ''
      for (const stream of [child.stdout, child.stderr]) stream.on('data', chunk => { said += String(chunk); output += String(chunk) })
      children.add(child)
      child.on('close', () => children.delete(child))
      return { child, said: async () => { assert.equal((await once(child, 'close'))[0], 0, output); return said } }
    }
    const home = join(own, 'home')
    const pair = async () => {
      const { code } = (await (await app.request('/api/machines/pairing', { method: 'POST', headers: browser.headers })).json()) as { code: string }
      await legan(['pair', code, '--server', at(server), '--name', name]).said()
      return (JSON.parse(readFileSync(join(home, 'runner.json'), 'utf8')) as { machineId: string }).machineId
    }
    const machineId = await pair()
    let running = legan(['start']).child
    const shown = async <Shown extends object>(collection: string) => (await records.list(browser.accountId, collection)).flatMap(({ data }) => (data ? [data as Shown] : []))
    const begin = () => { running = legan(['start']).child }
    const connectAgain = async (meanwhile: () => Promise<void>) => {
      await stop(running)
      await meanwhile()
      await pair()
      begin()
    }
    return { browser, home, machineId, legan, shown, pair, begin, connectAgain, rest: () => stop(running), again: async () => { await stop(running); begin() } }
  }
  const [desktop, laptop] = [await computer('Desktop', '127.0.0.2'), await computer('Laptop', '127.0.0.1')]

  const folder = join(desktop.home, 'hub')
  mkdirSync(folder, { recursive: true })
  writeFileSync(join(folder, 'hub.json'), JSON.stringify({ on: true, port: 24_000 + Math.floor(Math.random() * 8000), owner: 'Tuấn' }))
  writeFileSync(join(folder, 'accounts.json'), JSON.stringify({ accounts: [{ id: 'one', kind: 'key', label: 'Work key', form: 'anthropic', address: at(provider), key: PROVIDER_KEY, models: null, on: true, addedAt: '2026-12-24T00:00:00.000Z' }] }))
  let hubProgram = desktop.legan(['hub', 'service']).child
  const hub = async () => (await desktop.shown<Hub>('hubs'))[0]
  const guest = async () => (await hub())?.guests?.[0]
  const use = async () => (await laptop.shown<HubUse>('hubUses'))[0]
  await until(async () => (await hub())?.on, 'the hub')

  const joins = async (name: string) => {
    const [code] = /lgi_[\w-]+/.exec(await desktop.legan(['hub', 'invite', name]).said()) ?? []
    assert.ok(code, output)
    await joinWith(laptop.home, code)
    return { code, ...(JSON.parse(readFileSync(join(laptop.home, 'hub-use.json'), 'utf8')) as { key: string; join: string }) }
  }
  const { code, key, join: mark } = await joins('Lan')
  assert.deepEqual(await until(async () => (await use())?.state === 'answers' && use(), 'the teammate’s own account to know the hub'), { machine: laptop.machineId, mark, name: 'Tuấn', state: 'answers', forms: [{ form: 'anthropic', kind: 'key' }], limited: null })
  const { lastUsedAt: _, ...first } = await until(guest, 'the owner to see the teammate')
  assert.deepEqual(first, { id: mark, by: 'code', name: 'Lan', computer: 'computer-8', limit: null, used: null, reached: false, removed: false })
  const cutting = {
    folder, holdAnswers: (now: boolean) => { holds = now },
    killHub: () => stop(hubProgram, 'SIGKILL'), startHub: () => { hubProgram = desktop.legan(['hub', 'service']).child },
  }
  return { app, platform, handle, heard, asked, desktop, laptop, hub, guest, use, joins, code, key, mark, until, output: () => output, ...cutting }
}

const ON_LINUX = { skip: process.platform !== 'linux' && 'only Linux has more than one loopback address' }

test('a teammate joins a hub with a code, works through it until the owner’s limit, waits, goes on when the limit ends, joins again before the owner removes the name, and is refused after a removal that waited while the hub’s computer was away', ON_LINUX, async t => {
  const { app, platform, handle, heard, asked, desktop, laptop, hub, guest, use, code, key, mark, until, output } = await hubWithTeammate(t)

  let sent = 0
  const start = async (pick: object = { pick: { source: `claude/hub/${mark}` } }) => {
    const res = await app.request('/api/runs', { method: 'POST', headers: laptop.browser.headers, body: JSON.stringify({ requestId: `job-${++sent}`, sessionId: `ses-${sent}`, agent: 'claude', message: 'Write a note.', ...pick }) })
    assert.equal(res.status, 200, await res.clone().text())
    return ((await res.json()) as { run: RunView }).run.id
  }
  const now = (id: RunView['id']) => handle.get(laptop.browser.accountId, id)
  const ended = (id: RunView['id']) => until(async () => { const run = await now(id); return run && ['done', 'failed'].includes(run.state) && run }, `the end of ${id}`)
  const limit = async (to: HubLimit | null) => {
    const res = await app.request(`/api/machines/${desktop.machineId}/hub/guests/${mark}/limit`, { method: 'PUT', headers: desktop.browser.headers, body: JSON.stringify({ limit: to }) })
    assert.equal(res.status, 204, await res.text())
    await until(async () => { const one = await guest(); return one && !one.wanted && JSON.stringify(one.limit) === JSON.stringify(to) }, 'the hub to have the limit')
  }

  const unchosen = await start({})
  const offered = await until(async () => { const run = await now(unchosen); return run?.queuedReason ? run : null }, 'the work without a choice to wait')
  assert.match(offered.queuedReason ?? '', /Tuấn’s hub is used only when you choose it/)
  assert.equal((await ended(await start())).state, 'done', output())
  assert.deepEqual([(await now(unchosen))?.state, asked.length], ['queued', 1])
  await limit({ tokens: { max: 2 * TOKENS, per: 'week' }, requests: null })
  assert.equal((await ended(await start())).state, 'done', output())
  const reached = await until(async () => { const one = await guest(); return one?.reached && one }, 'the owner to see that the limit is reached')
  assert.equal(reached.used?.tokens, 2 * TOKENS)

  const over = await ended(await start())
  assert.deepEqual([over.state, over.reason], ['failed', 'plan_limit'], over.error ?? '')
  assert.match(over.error ?? '', /^You have used the tokens that the owner of Tuấn’s hub allows you, until .+\. If you need more, ask them\.$/)
  assert.equal(asked.length, 2)
  assert.deepEqual(await until(async () => (await use())?.limited, 'the teammate’s own account to know the limit'), { until: reached.used?.until })
  const waiting = await start()
  const held = await until(async () => { const run = await now(waiting); return run?.queuedCause && run }, 'the reason to wait')
  assert.deepEqual([held.state, held.queuedCause, held.queuedReason], ['queued', 'hub_limit', 'Your limit on Tuấn’s hub is reached. Wait until it starts again, or ask its owner for a higher one, and the work begins.'])

  await limit(null)
  await laptop.again()
  assert.equal((await ended(waiting)).state, 'done', output())
  assert.equal(asked.length, 3)

  const ofHub = async (method: string, path: string) => {
    const res = await app.request(`/api/machines/${desktop.machineId}/hub/${path}`, { method, headers: desktop.browser.headers })
    return { status: res.status, body: (await res.json().catch(() => null)) as unknown }
  }
  const from = new Date(Date.now() - 3 * DAY_MS).toISOString().slice(0, 10)
  const counted = async () => ((await ofHub('GET', `usage?from=${from}`)).body as HubUsageWeek).callers.map(({ id, name, former }) => [id, name, !!former])
  await desktop.again()
  await until(async () => (await counted()).length, 'the hub’s counts with the name')
  assert.deepEqual(await counted(), [[mark, 'Lan', false]])
  const [secondCode] = /lgi_[\w-]+/.exec(await desktop.legan(['hub', 'invite', 'Lan again']).said()) ?? []
  assert.ok(secondCode, output())
  await joinWith(laptop.home, secondCode)
  const { key: secondKey, join: secondMark } = JSON.parse(readFileSync(join(laptop.home, 'hub-use.json'), 'utf8')) as { key: string; join: string }
  assert.notEqual(secondMark, mark)
  await until(async () => (await guest())?.id === secondMark, 'the owner to see the new access')
  assert.deepEqual(await ofHub('GET', 'former'), { status: 200, body: { guests: [] } }, 'the hub’s report says which earlier mark is still a teammate’s')
  assert.equal((await ofHub('DELETE', `former/${mark}/name`)).status, 409)
  assert.equal((await ofHub('DELETE', `guests/${secondMark}`)).status, 204)
  await until(async () => (await hub())?.guests?.length === 0, 'the hub to end the access')
  assert.deepEqual(await ofHub('GET', 'former'), { status: 200, body: { guests: [{ id: mark, name: 'Lan' }] } })
  assert.equal((await ofHub('DELETE', `former/${mark}/name`)).status, 204)
  assert.deepEqual(await ofHub('GET', 'former'), { status: 200, body: { guests: [] } })
  assert.deepEqual(await counted(), [[mark, null, true]])

  const more: { key: string; join: string; address: string; code: string }[] = []
  for (const name of ['Lan third', 'Lan fourth']) {
    const [invitation] = /lgi_[\w-]+/.exec(await desktop.legan(['hub', 'invite', name]).said()) ?? []
    assert.ok(invitation, output())
    await joinWith(laptop.home, invitation)
    const entry = { ...(JSON.parse(readFileSync(join(laptop.home, 'hub-use.json'), 'utf8')) as { key: string; join: string; address: string }), code: invitation }
    more.push(entry)
    await until(async () => (await guest())?.id === entry.join, `the owner to see ${name}`)
  }
  const [third, fourth] = more
  assert.ok(third && fourth && third.join !== fourth.join)
  const asTeammate = async () => (await fetch(`http://${fourth.address}/hub/me`, { headers: { authorization: `Bearer ${fourth.key}` } })).status
  assert.equal(await asTeammate(), 200)
  await desktop.connectAgain(async () => {
    assert.equal((await ofHub('DELETE', `guests/${third.join}`)).status, 204)
    assert.equal((await app.request(`/api/machines/${desktop.machineId}`, { method: 'DELETE', headers: desktop.browser.headers })).status, 204)
    assert.equal(await hub(), undefined)
  })
  await until(async () => (await hub())?.guests?.length === 0, 'the hub to carry out the removal that waited')
  assert.notEqual((await hub())?.machine, desktop.machineId)
  assert.equal(await asTeammate(), 401, 'the hub refuses the teammate')

  const { rows: tables } = await platform.db.query<{ name: string }>("select tablename as name from pg_tables where schemaname = 'public'")
  const stored = await Promise.all(tables.map(async ({ name }) => JSON.stringify((await platform.db.query(`select to_jsonb(r) as row from ${name} r`)).rows)))
  assert.ok(stored.some(text => text.includes(mark)))
  for (const secret of [key, secondKey, PROVIDER_KEY, code, secondCode, ...more.flatMap(one => [one.key, one.code])]) for (const text of [...stored, ...heard]) assert.ok(!text.includes(secret), 'Legan’s server never receives a key')
  assert.ok(!output().includes(key) && !output().includes(secondKey) && !output().includes(PROVIDER_KEY) && more.every(one => !output().includes(one.key)))
})

test('the counts of a teammate hold for a month and for a hub that was cut off, and what waits for the hub reaches a teammate who joined again', ON_LINUX, async t => {
  const { app, platform, heard, desktop, laptop, hub, guest, code, key, mark, until, output, folder, holdAnswers, killHub, startHub } = await hubWithTeammate(t)
  const { address } = JSON.parse(readFileSync(join(laptop.home, 'hub-use.json'), 'utf8')) as { address: string }
  const ask = (more: object = {}) => fetch(`http://${address}/v1/messages`, { method: 'POST', headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01' }, body: JSON.stringify({ model: 'made-up', ...more }) })
  const answer = await ask()
  assert.equal(answer.status, 200)
  await answer.text()
  const kept = join(folder, 'usage', 'days')
  const today = new Date()
  const dayAgo = (days: number) => {
    const one = new Date(today.getFullYear(), today.getMonth(), today.getDate() - days, 12)
    return [one.getFullYear(), one.getMonth() + 1, one.getDate()].map(part => String(part).padStart(2, '0')).join('-')
  }
  const ledger = await until(async () => {
    try {
      return (JSON.parse(readFileSync(join(kept, `${dayAgo(0)}.json`), 'utf8')) as { ledger: string }).ledger
    } catch {
      return null
    }
  }, 'the hub to save its count of today')
  for (let days = 1; days < 34; days++) writeFileSync(join(kept, `${dayAgo(days)}.json`), JSON.stringify({ ledger, totals: [{ caller: mark, account: 'one', model: 'made-up', kind: 'chat', fresh: 1000 + days, cached: 0, written: 0, output: 0, requests: 1, notCounted: 0 }] }))
  await laptop.again()
  const week = async <Week>(of: typeof desktop, what: 'usage' | 'used', from: string) => {
    const res = await app.request(`/api/machines/${of.machineId}/hub/${what}?from=${from}`, { headers: of.browser.headers })
    assert.equal(res.status, 200)
    return (await res.json()) as Week
  }
  const told = async () => {
    const weeks = await Promise.all([34, 27, 20, 13, 6].map(days => week<HubUsedWeek>(laptop, 'used', dayAgo(days))))
    return [...new Set(weeks.flatMap(({ rows }) => rows.map(({ day }) => day)))].toSorted()
  }
  const month = [...Array(31).keys()].map(dayAgo).toReversed()
  await until(async () => (await told()).length >= 31, 'the teammate’s account to have its last 31 days')
  assert.deepEqual(await told(), month)

  holdAnswers(true)
  const cut = await ask({ stream: true })
  assert.equal(cut.status, 200)
  await until(async () => {
    const rows = readdirSync(join(folder, 'usage', 'records')).flatMap(file => readFileSync(join(folder, 'usage', 'records', file), 'utf8').split('\n').filter(Boolean).map(row => JSON.parse(row) as { begun?: string; id?: string }))
    return rows.some(({ begun }) => begun && !rows.some(({ id }) => id === begun))
  }, 'the hub to write that an answer began')
  await killHub()
  await cut.text().catch(() => null)
  holdAnswers(false)
  startHub()
  await desktop.again()
  const lost = async () => (await week<HubUsageWeek>(desktop, 'usage', dayAgo(6))).rows.filter(({ caller }) => caller === mark).reduce((sum, { notCounted }) => sum + notCounted, 0)
  await until(async () => {
    if (await lost() === 1) return true
    await new Promise(ok => setTimeout(ok, 1000))
    await desktop.again()
    return false
  }, 'the owner’s account to have the request whose hub was killed, as not counted')

  let times = 1
  const using = () => JSON.parse(readFileSync(join(laptop.home, 'hub-use.json'), 'utf8')) as { key: string; join: string; address: string }
  async function joinedAgain(act?: (id: string) => Promise<Response>) {
    const { join: old } = using()
    await desktop.rest()
    if (act) {
      while ((await guest())?.id !== old) {
        desktop.begin()
        await until(async () => (await guest())?.id === old, 'the owner to see the teammate whom the hub lists')
        await desktop.rest()
      }
      const res = await act(old)
      assert.equal(res.status, 204, await res.text())
    }
    const [next] = /lgi_[\w-]+/.exec(await desktop.legan(['hub', 'invite', `Lan ${++times}`]).said()) ?? []
    assert.ok(next, output())
    await joinWith(laptop.home, next)
    codes.push(next)
    const { key: later, join: id } = using()
    codes.push(later)
    assert.notEqual(id, old)
    await desktop.again()
    return id
  }
  const codes: string[] = []
  const guests = `/api/machines/${desktop.machineId}/hub/guests`
  const waited: HubLimit = { tokens: { max: 1000, per: 'week' }, requests: null }
  const second = await joinedAgain(id => Promise.resolve(app.request(`${guests}/${id}/limit`, { method: 'PUT', headers: desktop.browser.headers, body: JSON.stringify({ limit: waited }) })))
  await until(async () => { const one = await guest(); return one?.id === second && !one.wanted && JSON.stringify(one.limit) === JSON.stringify(waited) }, 'the limit that waited to be on the hub, for the teammate who joined again')
  const remove = (id: string) => Promise.resolve(app.request(`${guests}/${id}`, { method: 'DELETE', headers: desktop.browser.headers }))
  const third = await joinedAgain(remove)
  const answered = async () => (await fetch(`http://${using().address}/hub/me`, { headers: { 'x-api-key': using().key } })).status
  await until(async () => await answered() === 401, 'the removal that waited to end the access of the teammate who joined again')
  await until(async () => { const one = await hub(); return one && !one.guests?.some(({ id }) => id === second || id === third) }, 'the owner to see that the teammate is gone')

  const fourth = await joinedAgain()
  await until(async () => (await guest())?.id === fourth, 'the owner to see who joined once more')
  assert.equal(await answered(), 200)
  await joinedAgain(async id => {
    const res = await remove(id)
    Object.assign(platform.config.hub, { mode: 'list', accounts: new Set([laptop.browser.accountId]) })
    return res
  })
  await until(async () => await answered() === 401, 'the removal to reach a hub whose workspace left the list')

  const { rows: tables } = await platform.db.query<{ name: string }>("select tablename as name from pg_tables where schemaname = 'public'")
  const stored = await Promise.all(tables.map(async ({ name }) => JSON.stringify((await platform.db.query(`select to_jsonb(r) as row from ${name} r`)).rows)))
  assert.ok(stored.some(text => text.includes(mark)))
  for (const secret of [key, PROVIDER_KEY, code, ...codes]) for (const text of [...stored, ...heard]) assert.ok(!text.includes(secret), 'Legan’s server never receives a key')
  assert.ok(!output().includes(key) && !output().includes(PROVIDER_KEY))
})

for (const what of ['removal', 'limit'] as const) for (const joinedAgain of [false, true]) {
  test(`a ${what} that waits while the hub’s computer is paired again reaches ${joinedAgain ? 'the teammate who joined again meanwhile' : 'the teammate'}`, ON_LINUX, async t => {
    const { app, desktop, hub, joins, mark, until } = await hubWithTeammate(t)
    await desktop.rest()
    const limit = { tokens: { max: 2 * TOKENS, per: 'week' }, requests: null }
    const res = await app.request(`/api/machines/${desktop.machineId}/hub/guests/${mark}${what === 'limit' ? '/limit' : ''}`, { method: what === 'limit' ? 'PUT' : 'DELETE', headers: desktop.browser.headers, ...(what === 'limit' && { body: JSON.stringify({ limit }) }) })
    assert.equal(res.status, 204, await res.text())
    const last = joinedAgain ? (await joins('Lan again')).join : mark
    assert.equal(last !== mark, joinedAgain)
    const machineId = await desktop.pair()
    assert.notEqual(machineId, desktop.machineId)
    desktop.begin()
    const settled = await until(async () => {
      const now = await hub()
      const [one, ...more] = now?.guests ?? []
      if (now?.machine !== machineId || !now.guests || more.length) return null
      return what === 'removal' ? !one && now : one?.id === last && !one.wanted && one.limit && now
    }, `the hub to take the ${what}`)
    assert.deepEqual(settled.guests?.map(one => [one.id, one.removed, one.limit]), what === 'removal' ? [] : [[last, false, limit]])
    if (what === 'removal') assert.ok((JSON.parse(readFileSync(join(desktop.home, 'hub', 'forgotten.json'), 'utf8')) as { joins: string[] }).joins.includes(last))
  })
}
