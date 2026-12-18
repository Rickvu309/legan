import test from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { main } from './verify.mjs'
import { processesUnder } from './verify/core/homes.mjs'
import { checkHistory } from './verify/core/history.mjs'
import { readAccount, scratchDir, statePath } from './verify/core/runs.mjs'

const TOKEN = 'planted-session-token-0123456789abcdefghijklmnopq'
const CODE = '482913'

const capture = cwd => {
  const lines = { out: [], err: [] }
  return { lines, text: () => [...lines.out, ...lines.err].join('\n'), io: { out: l => lines.out.push(l), err: l => lines.err.push(l), env: {}, cwd } }
}

async function fakeSite(t, { computers = [], events = null, final = 'done' } = {}) {
  const state = { computers: [...computers], deleted: [], runs: [], signedIn: null }
  const runEvents = events ?? [
    { seq: 1, type: 'started', at: '2026-12-18T10:00:00Z' },
    { seq: 2, type: 'text', text: 'PLANTED AGENT TEXT', at: '2026-12-18T10:00:01Z' },
    { seq: 3, type: 'step', at: '2026-12-18T10:00:02Z' },
    { seq: 4, type: 'done', at: '2026-12-18T10:00:03Z' },
  ]
  const server = createServer(async (req, res) => {
    const chunks = []
    for await (const chunk of req) chunks.push(chunk)
    const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {}
    const url = new URL(req.url, 'http://x')
    const signed = (req.headers.cookie ?? '').includes(`__Host-legan_session=${TOKEN}`)
    const send = (status, data, headers = {}) => {
      res.writeHead(status, { 'content-type': 'application/json', ...headers })
      res.end(data === undefined ? '' : JSON.stringify(data))
    }
    const route = `${req.method} ${url.pathname}`
    if (route === 'POST /mail/code') return send(200, { code: CODE })
    if (route === 'POST /api/auth/start') return send(204)
    if (route === 'POST /api/auth/verify') {
      if (body.code !== CODE) return send(400, { error: { code: 'bad_code' } })
      state.signedIn = body.email
      return send(200, { account: { id: 'acct_1', email: body.email }, workspace: null }, { 'set-cookie': `__Host-legan_session=${TOKEN}; Path=/; HttpOnly; Secure` })
    }
    if (!signed) return send(401, { error: { code: 'unauthenticated' } })
    if (route === 'POST /api/auth/workspace') return send(201, { account: { id: 'acct_1', email: state.signedIn }, workspace: { slug: 'verify-shop', name: body.name } })
    if (route === 'GET /api/auth/session') return send(200, { account: { id: 'acct_1', email: 'owner@example.test' }, workspace: { slug: 'verify-shop', name: 'Verify' } })
    if (route === 'GET /api/machines') return send(200, { computers: state.computers })
    let m = /^DELETE \/api\/machines\/(\w+)$/.exec(route)
    if (m) {
      if (!String(req.headers['content-type']).startsWith('application/json')) return send(415, { error: { code: 'unsupported_media_type' } })
      state.deleted.push(m[1])
      state.computers = state.computers.filter(c => c.id !== m[1])
      return send(204)
    }
    if (route === 'POST /api/runs') {
      state.runs.push(body)
      return send(200, { run: { id: 'run_1', state: 'queued' } })
    }
    if (route === 'GET /api/runs/run_1') return send(200, { run: { id: 'run_1', state: final, files: [{ path: 'report.md' }] } })
    m = /^GET \/api\/runs\/run_1\/events$/.exec(route)
    if (m) {
      const after = Number(url.searchParams.get('after'))
      return send(200, { events: runEvents.filter(e => e.seq > after || after === 0), lastSeq: runEvents.at(-1)?.seq ?? 0, more: false })
    }
    send(404, { error: { code: 'not_found' } })
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => {
    server.closeAllConnections()
    server.close()
  })
  return { origin: `http://127.0.0.1:${server.address().port}`, state }
}

function cookieFile(dir) {
  const file = join(dir, 'cookie')
  writeFileSync(file, `__Host-legan_session=${TOKEN}\n`, { mode: 0o600 })
  return file
}

async function fakeRun(t, site) {
  const run = `v-t${process.pid.toString(16)}${Math.floor(Math.random() * 1e4)}`
  const holder = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)', 'supervisor.mjs', run], { stdio: 'ignore' })
  t.after(() => {
    holder.kill('SIGKILL')
    rmSync(scratchDir(run), { recursive: true, force: true })
  })
  mkdirSync(scratchDir(run), { recursive: true })
  writeFileSync(statePath(run), JSON.stringify({ run, repo: '/nowhere', pid: holder.pid, ready: true, site: site.origin, control: site.origin }))
  for (let i = 0; i < 40 && !existsSync(`/proc/${holder.pid}`); i++) await new Promise(r => setTimeout(r, 25))
  await new Promise(r => setTimeout(r, 100))
  return run
}

test('every new command answers --help with its usage', async () => {
  for (const command of ['session', 'runner', 'run']) {
    const c = capture(process.cwd())
    assert.equal(await main([command, '--help'], c.io), 0)
    assert.match(c.lines.out[0], new RegExp(`node ci/verify.mjs ${command}`))
  }
})

test('session new signs in with the captured code, writes a 600 file and never prints the cookie or the code', async t => {
  const site = await fakeSite(t)
  const run = await fakeRun(t, site)
  const dir = mkdtempSync(join(tmpdir(), 'verify-session-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const c = capture(dir)
  assert.equal(await main(['session', 'new', run, '--workspace', 'Verify shop', '--out', 'session.txt'], c.io), 0, c.text())
  const file = join(dir, 'session.txt')
  assert.equal(statSync(file).mode & 0o777, 0o600)
  assert.equal(readFileSync(file, 'utf8'), `__Host-legan_session=${TOKEN}\n`)
  assert.equal(readAccount(run).session, TOKEN)
  assert.match(c.text(), /signed in ve…@verify-legan\.test with workspace verify-shop/)
  assert.ok(!c.text().includes(TOKEN), 'the cookie leaked')
  assert.ok(!c.text().includes(CODE), 'the code leaked')
})

test('session check prints the alias and slug, nothing secret, and refuses a file others can read', async t => {
  const site = await fakeSite(t)
  const dir = mkdtempSync(join(tmpdir(), 'verify-session-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const c = capture(dir)
  assert.equal(await main(['session', 'check', '--site', site.origin, '--cookie-file', cookieFile(dir)], c.io), 0, c.text())
  assert.match(c.lines.out[0], /as ow…@example\.test \(acct_1\), workspace verify-shop/)
  assert.ok(!c.text().includes(TOKEN))
  writeFileSync(join(dir, 'open'), `${TOKEN}\n`, { mode: 0o644 })
  const open = capture(dir)
  assert.equal(await main(['session', 'check', '--site', site.origin, '--cookie-file', 'open'], open.io), 2)
  assert.match(open.text(), /readable by others/)
  assert.ok(!open.text().includes(TOKEN))
  writeFileSync(join(dir, 'stale'), 'stale-token\n', { mode: 0o600 })
  const stale = capture(dir)
  assert.equal(await main(['session', 'check', '--site', site.origin, '--cookie-file', 'stale'], stale.io), 1)
  assert.match(stale.text(), /answered 401/)
})

test('runner up refuses while the account has another computer online, in the acceptance wording', async t => {
  const site = await fakeSite(t, { computers: [{ id: 'mach_a', name: 'Lead laptop', status: 'online' }, { id: 'mach_b', name: 'Old', status: 'offline' }] })
  const dir = mkdtempSync(join(tmpdir(), 'verify-runner-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const c = capture(dir)
  assert.equal(await main(['runner', 'up', '--site', site.origin, '--cookie-file', cookieFile(dir)], c.io), 1)
  assert.match(c.lines.err[0], /^This account already has 1 computer online\. .*"Lead laptop".*--alongside/)
  assert.ok(!c.text().includes(TOKEN))
})

test('runner down kills what points at the home, deletes the computer and proves nothing is left', async t => {
  const site = await fakeSite(t)
  const run = await fakeRun(t, site)
  const id = 'abc123'
  const home = join(scratchDir(run), 'runners', id)
  mkdirSync(join(home, '.legan'), { recursive: true })
  writeFileSync(join(scratchDir(run), 'account.json'), JSON.stringify({ session: TOKEN }), { mode: 0o600 })
  writeFileSync(join(home, 'verify-runner.json'), JSON.stringify({ id, name: `verify-${id}`, home, site: site.origin, run, live: false, machineId: 'mach_v' }))
  site.state.computers.push({ id: 'mach_v', name: `verify-${id}`, status: 'online' }, { id: 'mach_old', name: `verify-${id}`, status: 'offline' })
  const env = { PATH: process.env.PATH, HOME: home, LEGAN_HOME: join(home, '.legan') }
  const service = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore', env })
  const supervisor = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore', env })
  t.after(() => [service, supervisor].forEach(c => c.kill('SIGKILL')))
  for (let i = 0; i < 40 && processesUnder(home).length < 2; i++) await new Promise(r => setTimeout(r, 50))
  assert.deepEqual(processesUnder(home).sort(), [service.pid, supervisor.pid].sort())
  const listed = capture(process.cwd())
  assert.equal(await main(['runner', 'list'], listed.io), 0)
  assert.match(listed.text(), new RegExp(`${id}  alive  verify-${id}`))
  const c = capture(process.cwd())
  assert.equal(await main(['runner', 'down', id], c.io), 0, c.text())
  assert.match(c.text(), /ok   no process whose command or environment points at the home/)
  assert.match(c.text(), /ok   the home is gone/)
  assert.match(c.text(), new RegExp(`ok   no computer named verify-${id} on the account`))
  assert.deepEqual(site.state.deleted.sort(), ['mach_old', 'mach_v'])
  assert.equal(existsSync(home), false)
  assert.ok(!c.text().includes(TOKEN))
  assert.equal(await main(['runner', 'down', id], capture(process.cwd()).io), 2)
})

test('run on a site follows the run, keeps only kinds, seqs and times, and passes its checks', async t => {
  const site = await fakeSite(t)
  const dir = mkdtempSync(join(tmpdir(), 'verify-run-'))
  const out = mkdtempSync(join(tmpdir(), 'verify-out-'))
  t.after(() => [dir, out].forEach(d => rmSync(d, { recursive: true, force: true })))
  const c = capture(dir)
  assert.equal(await main(['run', '--site', site.origin, '--cookie-file', cookieFile(dir), 'Write a report', '--file', 'report.md', '--json'], c.io), 0, c.text())
  const result = JSON.parse(c.lines.out[0])
  assert.equal(result.state, 'done')
  assert.deepEqual(result.checks.map(x => x.ok), [true, true, true, true])
  const history = readFileSync(result.history, 'utf8')
  assert.equal(history.trim().split('\n').length, 4)
  assert.ok(!history.includes('PLANTED AGENT TEXT'))
  assert.deepEqual(Object.keys(JSON.parse(history.split('\n')[1])), ['seq', 'type', 'at'])
  assert.equal(site.state.runs[0].message, 'Write a report')
  assert.ok(!c.text().includes(TOKEN))
  rmSync(join(result.history, '..'), { recursive: true, force: true })
})

test('run refuses a nemesis against a deployed site', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'verify-run-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  for (const nemesis of ['restart-server', 'kill-runner']) {
    const c = capture(dir)
    assert.equal(await main(['run', '--site', 'https://legan.app', '--cookie-file', cookieFile(dir), 'x', '--nemesis', nemesis], c.io), 2)
    assert.match(c.text(), /local run only/)
  }
})

test('a planted gap, duplicate or second agent start in a saved history fails run check', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'verify-history-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const write = (name, seqs, extra = {}) => {
    mkdirSync(join(dir, name))
    writeFileSync(join(dir, name, 'history.jsonl'), seqs.map((seq, i) => JSON.stringify({ seq, type: i === 0 || extra.twice === seq ? 'started' : 'step' })).join('\n') + '\n')
    writeFileSync(join(dir, name, 'run.json'), JSON.stringify({ state: 'done', expect: 'done', files: ['report.md'], wantFiles: ['report.md'] }))
    return join(name, 'history.jsonl')
  }
  const good = capture(dir)
  assert.equal(await main(['run', 'check', write('good', [1, 2, 3, 4])], good.io), 0, good.text())
  const gap = capture(dir)
  assert.equal(await main(['run', 'check', write('gap', [1, 2, 4, 5])], gap.io), 1)
  assert.match(gap.text(), /FAIL sequence numbers are contiguous and unique \(missing seq 3\)/)
  const dup = capture(dir)
  assert.equal(await main(['run', 'check', write('dup', [1, 2, 2, 3])], dup.io), 1)
  assert.match(dup.text(), /duplicate seq 2/)
  const twice = capture(dir)
  assert.equal(await main(['run', 'check', write('twice', [1, 2, 3], { twice: 3 })], twice.io), 1)
  assert.match(twice.text(), /FAIL the agent started once \(2 started events\)/)
  const state = capture(dir)
  assert.equal(await main(['run', 'check', 'good/history.jsonl', '--expect', 'lost'], state.io), 1)
  assert.match(state.text(), /FAIL the run ended lost \(state done\)/)
})

test('the checker names unordered sequence numbers and an empty history', () => {
  assert.match(checkHistory([{ seq: 2, type: 'started' }, { seq: 1, type: 'step' }])[0].detail, /seq 1 out of order/)
  assert.equal(checkHistory([])[0].ok, false)
})
