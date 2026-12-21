import test from 'node:test'
import assert from 'node:assert/strict'
import { execFile, execFileSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { promisify } from 'node:util'
import { openBrowser } from '../verify/core/browser.mjs'

const repo = resolve(import.meta.dirname, '../..')
const run = promisify(execFile)

function copyCheckout(copy) {
  const files = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], { cwd: repo, encoding: 'utf8' }).split('\0').filter(Boolean)
  for (const file of files) {
    if (!existsSync(join(repo, file))) continue
    mkdirSync(dirname(join(copy, file)), { recursive: true })
    cpSync(join(repo, file), join(copy, file), { recursive: true, verbatimSymlinks: true })
  }
  for (const dir of ['app', 'server', 'site']) {
    const from = join(repo, dir, 'node_modules')
    if (!existsSync(from)) continue
    try {
      execFileSync('cp', ['-al', from, join(copy, dir)])
    } catch {
      execFileSync('cp', ['-a', from, join(copy, dir)])
    }
  }
  return copy
}

const dev = async (copy, ...args) => {
  try {
    const { stdout } = await run(process.execPath, [join(copy, 'ci/dev.mjs'), ...args, '--json'], { cwd: copy, timeout: 240_000 })
    return { code: 0, out: JSON.parse(stdout) }
  } catch (error) {
    return { code: error.code, out: error.stdout ? JSON.parse(error.stdout) : null, err: error.stderr }
  }
}

const processesOf = copy => execFileSync('ps', ['-eo', 'pid=,command='], { encoding: 'utf8' }).split('\n').filter(line => line.includes(copy))
const status = async (url, init) => (await fetch(url, init)).status
const curlSession = (copy, site) => execFileSync('curl', ['-s', '-o', '/dev/null', '-w', '%{http_code}', '-b', join(copy, '.legan/cookie'), `${site}/api/auth/session`], { encoding: 'utf8' })

test('dev up gives each worktree its own signed-in Legan with hot reload, and down leaves nothing behind', { timeout: 600_000 }, async t => {
  const [a, b] = [mkdtempSync(join(tmpdir(), 'legan-dev-test-')), mkdtempSync(join(tmpdir(), 'legan-dev-test-'))]
  t.after(async () => {
    for (const copy of [a, b]) {
      if (existsSync(join(copy, 'ci/dev.mjs'))) await dev(copy, 'down')
      rmSync(copy, { recursive: true, force: true })
    }
  })
  copyCheckout(a)
  copyCheckout(b)

  const [upA, upB] = await Promise.all([dev(a, 'up', '--account', 'dev@legan.test'), dev(b, 'up')])
  assert.equal(upA.code, 0, upA.err)
  assert.equal(upB.code, 0, upB.err)
  const first = upA.out
  t.diagnostic(`up to a usable page: ${first.seconds} s and ${upB.out.seconds} s`)
  assert.equal(first.already, false)

  const ports = up => [up.site, up.server, up.vite].map(url => new URL(url).port)
  assert.equal(new Set([...ports(first), ...ports(upB.out)]).size, 6, 'two worktrees take six different ports')

  for (const up of [first, upB.out]) {
    assert.equal(await status(`${up.site}/api/health`), 200)
    assert.equal(await status(`${up.site}/login`), 200)
    assert.equal(await status(`${up.site}/assets/app/@vite/client`), 200)
  }
  const shell = await fetch(`${first.site}/login`)
  assert.match(await shell.text(), /\/assets\/app\/@vite\/client/, 'the Worker serves the page Vite renders')
  assert.match(shell.headers.get('content-security-policy'), /script-src 'self' 'unsafe-inline'/)

  const cookie = join(a, '.legan/cookie')
  assert.equal(statSync(cookie).mode & 0o777, 0o600)
  assert.equal(curlSession(a, first.site), '200')
  assert.equal(curlSession(b, upB.out.site), '401', 'the session of one worktree means nothing to another')
  assert.ok(!JSON.stringify(first).includes(readFileSync(cookie, 'utf8').trim().split('\t').at(-1)), 'up never prints the session')

  const workspace = await fetch(`${first.site}/api/auth/workspace`, {
    method: 'POST', body: JSON.stringify({ slug: 'devspace', name: 'Dev space' }),
    headers: { origin: first.site, 'content-type': 'application/json', cookie: `__Host-legan_session=${readFileSync(cookie, 'utf8').trim().split('\t').at(-1)}` },
  })
  assert.equal(workspace.status, 201)
  const browser = await openBrowser()
  try {
    await browser.setSession(first.site, readFileSync(cookie, 'utf8').trim().split('\t').at(-1))
    await browser.go(`${first.site}/devspace`)
    for (let i = 0; i < 60 && !(await browser.text()).includes('Dev space'); i++) await browser.sleep(250)
    assert.match(await browser.text(), /Dev space/, 'the signed-in app renders in a real browser')
    assert.equal(await browser.js(`fetch('/api/sync/snapshot').then(r => r.json().then(() => r.status), e => String(e))`), 200, 'the browser reads the gzipped snapshot through the Worker')
  } finally {
    await browser.close()
  }

  const client = await (await fetch(`${first.site}/assets/app/@vite/client`)).text()
  const token = /const wsToken = "([^"]+)"/.exec(client)?.[1]
  const socket = new WebSocket(`${first.site.replace('http', 'ws')}/assets/app/?token=${token}`, 'vite-hmr')
  const hello = await new Promise((done, fail) => {
    socket.onmessage = message => done(JSON.parse(message.data))
    socket.onerror = () => fail(new Error('the hot reload socket did not open through the Worker'))
  })
  assert.equal(hello.type, 'connected')
  const reload = new Promise(done => {
    socket.onmessage = message => JSON.parse(message.data).type === 'full-reload' && done()
  })
  await fetch(`${first.site}/assets/app/src/lib/mode.ts`)
  const file = join(a, 'app/src/lib/mode.ts')
  writeFileSync(file, readFileSync(file, 'utf8') + '\n')
  await reload
  socket.close()

  const main = join(a, 'server/src/main.ts')
  writeFileSync(main, readFileSync(main, 'utf8') + '\n')
  const restarted = () => /Restarting[\s\S]*server\.listening/.test(readFileSync(join(a, '.legan/server.log'), 'utf8'))
  for (let i = 0; i < 120 && !restarted(); i++) await new Promise(r => setTimeout(r, 250))
  assert.ok(restarted(), 'the server restarts when a file it loads changes')
  const serverLog = () => readFileSync(join(a, '.legan/server.log'), 'utf8').split('\n').filter(line => !line.includes('http.request')).slice(-12).join('\n')
  assert.equal(curlSession(a, first.site), '200', `the restarted server still knows the session\n${serverLog()}`)

  const again = await dev(a, 'up')
  assert.equal(again.out.already, true)
  assert.deepEqual([again.out.site, again.out.server, again.out.vite], [first.site, first.server, first.vite])
  assert.equal((await dev(a, 'status')).out.up, true)

  const downB = await dev(b, 'down')
  assert.equal(downB.code, 0)
  assert.deepEqual(downB.out.busy, [])
  assert.deepEqual(processesOf(b), [])
  assert.equal(await status(`${first.site}/api/health`), 200, 'stopping one worktree leaves the other up')

  assert.equal((await dev(a, 'down')).code, 0)
  const back = await dev(a, 'up')
  assert.equal(back.code, 0, back.err)
  assert.equal(curlSession(a, back.out.site), '200', 'the database survives down and up')
  const fresh = await dev(a, 'up', '--fresh')
  assert.equal(fresh.code, 0, fresh.err)
  assert.equal(fresh.out.already, false)
  assert.equal(curlSession(a, fresh.out.site), '401', '--fresh drops the database')

  const downA = await dev(a, 'down')
  assert.equal(downA.code, 0)
  assert.deepEqual(downA.out.busy, [])
  assert.ok(downA.out.processes > 0)
  assert.deepEqual(processesOf(a), [])
  for (const port of ports(fresh.out)) await assert.rejects(fetch(`http://127.0.0.1:${port}/`), `port ${port} is free`)
  assert.equal((await dev(a, 'status')).out.up, false)
  assert.equal((await dev(a, 'down')).out.stopped, false)
})
