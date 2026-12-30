import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import fs, { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { syncBuiltinESMExports } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { pathToFileURL } from 'node:url'
import { buildInstall } from '../install/build.mjs'
import { legan } from '../home.mjs'
import { restarts } from '../restart.mjs'
import { createUpdater, installed, linkKeeper, newer, stageUpdate, switchTo } from '../update.mjs'
import { calls } from './fake-agents.mjs'
import { eventually, setup } from './harness.mjs'

async function serve(t, dist, tamper, asked = []) {
  const server = createServer((req, res) => {
    asked.push(req.url)
    try {
      let bytes = readFileSync(join(dist, decodeURIComponent(new URL(req.url, 'http://x').pathname)))
      if (tamper && req.url.endsWith('/cli.mjs')) bytes = Buffer.concat([bytes, Buffer.from('\n')])
      res.end(bytes)
    } catch {
      res.writeHead(404).end()
    }
  })
  await new Promise(ok => server.listen(0, '127.0.0.1', ok))
  t.after(() => new Promise(ok => server.close(ok)))
  return `http://127.0.0.1:${server.address().port}`
}

function layout(t) {
  const dir = mkdtempSync(join(tmpdir(), 'legan-update-test-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const home = legan(join(dir, 'home'))
  mkdirSync(join(home.home, 'runner/0.0.1'), { recursive: true })
  writeFileSync(join(home.home, 'runner/0.0.1/cli.mjs'), '')
  symlinkSync(join(home.home, 'runner/0.0.1'), join(home.home, 'runner/current'), 'junction')
  return { dir, home }
}

test('versions compare by number, not by text', () => {
  assert.equal(newer('0.10.0', '0.9.9'), true)
  assert.equal(newer('0.2.0', '0.2.0'), false)
  assert.equal(newer('0.1.9', '0.2.0'), false)
})

test('a newer runner is downloaded, checked against the manifest, and switched to in one step', async t => {
  const { dir, home } = layout(t)
  const dist = join(dir, 'dist')
  const { version } = buildInstall(dist, { version: '9.0.0' })
  const origin = await serve(t, dist)
  assert.equal(installed(home), true)
  assert.deepEqual(await stageUpdate({ home, origin, version: '9.0.0' }), { state: 'current' })
  assert.deepEqual(await stageUpdate({ home, origin, version: '0.0.1', nodeVersion: '1.2.3' }), { state: 'needs-installer', version })
  const staged = await stageUpdate({ home, origin, version: '0.0.1' })
  assert.equal(staged.state, 'staged')
  assert.equal(JSON.parse(readFileSync(join(staged.dir, 'package.json'), 'utf8')).version, '9.0.0')
  switchTo(home, staged.dir)
  assert.equal(realpathSync(join(home.home, 'runner/current')), realpathSync(staged.dir))
  assert.equal(JSON.parse(readFileSync(join(home.home, 'runner/current/package.json'), 'utf8')).version, '9.0.0')
})

test('every file of the runner has a name that each earlier runner takes, and the uninstaller among them is the installer itself', async t => {
  const { dir } = layout(t)
  const { version, manifest } = buildInstall(join(dir, 'dist'))
  const at = name => join(dir, 'dist/runner', version, name)
  assert.deepEqual(manifest.files.filter(({ path }) => !/^[\w-]+\.(mjs|json)$/.test(path)), [])
  assert.ok(manifest.files.some(({ path }) => path === 'uninstaller.mjs'))
  for (const { path, sha256 } of manifest.files) assert.equal(createHash('sha256').update(readFileSync(at(path))).digest('hex'), sha256, path)
  const functions = text => text.slice(text.indexOf('\nlegan_say()')).trimEnd()
  const { uninstaller } = await import(pathToFileURL(at('uninstaller.mjs')).href)
  assert.equal(functions(uninstaller), functions(readFileSync(join(dir, 'dist/install.sh'), 'utf8')))
  assert.ok(Buffer.byteLength(uninstaller) < 100_000, 'bin/legan hands the uninstaller to bash as one argument, and Linux takes at most 128 KiB in one')
})

function onWindows(t, home, fails) {
  const current = join(home.home, 'runner/current')
  const refused = step => Object.assign(new Error(`${step} refused`), { code: 'EPERM' })
  const { renameSync: rename, symlinkSync: link } = fs
  if (process.platform !== 'win32') {
    const platform = Object.getOwnPropertyDescriptor(process, 'platform')
    Object.defineProperty(process, 'platform', { ...platform, value: 'win32' })
    t.after(() => Object.defineProperty(process, 'platform', platform))
    t.mock.method(fs, 'rmdirSync', path => unlinkSync(path))
  }
  t.mock.method(fs, 'renameSync', (from, to) => {
    if (to === current) fails.meanwhile?.()
    if (to === current && fails.rename) throw refused('rename')
    return rename(from, to)
  })
  t.mock.method(fs, 'symlinkSync', (target, path, type) => {
    if (path === current && fails.link) throw refused('link')
    return link(target, path, type)
  })
  syncBuiltinESMExports()
  t.after(() => { t.mock.restoreAll(); syncBuiltinESMExports() })
}

test('on Windows, a switch that fails after the old link is gone puts the old link back and reports the failure', t => {
  const { home } = layout(t)
  const at = () => realpathSync(join(home.home, 'runner/current'))
  const next = join(home.home, 'runner/9.0.0')
  mkdirSync(next)
  const fails = { rename: true }
  onWindows(t, home, fails)
  assert.throws(() => switchTo(home, next), /^Error: rename refused$/)
  assert.equal(at(), realpathSync(join(home.home, 'runner/0.0.1')))
  fails.rename = false
  switchTo(home, next)
  assert.equal(at(), realpathSync(next))
})

test('on Windows, a failed switch counts the old link as put back when the background process was first', t => {
  const { home } = layout(t)
  const next = join(home.home, 'runner/9.0.0')
  mkdirSync(next)
  const lines = []
  const keep = linkKeeper(home, line => lines.push(line))
  keep()
  onWindows(t, home, { rename: true, meanwhile: keep })
  assert.throws(() => switchTo(home, next), /^Error: rename refused$/)
  assert.equal(realpathSync(join(home.home, 'runner/current')), realpathSync(join(home.home, 'runner/0.0.1')))
  assert.equal(lines.length, 1)
  assert.match(lines[0], /was missing, so Legan put it back/)
})

test('on Windows, when the old link can’t be put back either, the log says so, the runner goes on, and a later check still switches', async t => {
  const { home, updater, lines, current } = await hinted(t, { firstMs: 1, everyMs: 1500 })
  const fails = { rename: true, link: true }
  onWindows(t, home, fails)
  let closed = 0
  updater.watch({ busy: () => [], close: async () => { closed++ } })
  await eventually(() => lines.some(line => line.startsWith("Couldn't switch")), 'the failed switch')
  const said = lines.find(line => line.startsWith("Couldn't switch"))
  assert.match(said, /This version goes on working and tries again/)
  assert.match(said, /rename refused.*could not be put back.*link refused/)
  assert.deepEqual([closed, updater.switched()], [0, false])
  assert.throws(current, { code: 'ENOENT' })
  Object.assign(fails, { rename: false, link: false })
  await eventually(() => closed, 'the next check')
  assert.deepEqual([updater.switched(), current()], [true, '9.0.0'])
})

test('a file that does not match its checksum stops the update and leaves the running version alone', async t => {
  const { dir, home } = layout(t)
  const dist = join(dir, 'dist')
  buildInstall(dist, { version: '9.0.0' })
  const origin = await serve(t, dist, true)
  await assert.rejects(stageUpdate({ home, origin, version: '0.0.1' }), /did not match the runner manifest/)
  assert.equal(realpathSync(join(home.home, 'runner/current')), realpathSync(join(home.home, 'runner/0.0.1')))
  assert.throws(() => readFileSync(join(home.home, 'runner/9.0.0/cli.mjs')))
})

test('a runner run from a checkout, not installed, never updates itself', t => {
  const dir = mkdtempSync(join(tmpdir(), 'legan-update-test-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  assert.equal(installed(legan(dir)), false)
})

const DAY = 24 * 60 * 60 * 1000

async function hinted(t, { site = '9.0.0', newest, version = '0.0.1', ...options } = {}) {
  const ctx = await setup(t, { backend: { holdMs: 20, newest } })
  const { home, dir, config } = ctx
  mkdirSync(join(home.home, 'runner/0.0.1'), { recursive: true })
  symlinkSync(join(home.home, 'runner/0.0.1'), join(home.home, 'runner/current'), 'junction')
  const publish = (version, cli) => {
    const dist = join(dir, 'dist')
    const { manifest } = buildInstall(dist, { version })
    if (cli === undefined) return
    writeFileSync(join(dist, 'runner', version, 'cli.mjs'), cli)
    const files = manifest.files.map(one => one.path === 'cli.mjs' ? { ...one, sha256: createHash('sha256').update(cli).digest('hex') } : one)
    writeFileSync(join(dist, 'runner/manifest.json'), JSON.stringify({ ...manifest, files }))
  }
  publish(site)
  const asked = []
  const origin = await serve(t, join(dir, 'dist'), false, asked)
  writeFileSync(join(home.home, 'downloads'), origin)
  const time = { now: 1_000_000 }
  const delays = []
  const lines = []
  const again = () => createUpdater({
    home, config, version, log: line => lines.push(line), firstMs: DAY, everyMs: DAY, idleMs: 20, clock: () => time.now,
    later: (run, ms) => { delays.push(ms); setImmediate(run) }, ...options,
  })
  const updater = again()
  const polls = () => ctx.backend.machines.get(config.machineId).polls
  return {
    ...ctx, updater, again, asked, publish, time, delays, lines, polls,
    current: () => realpathSync(join(home.home, 'runner/current')).split(/[\\/]/).at(-1),
    checks: () => asked.filter(url => url === '/runner/manifest.json').length,
    morePolls: async count => { const from = polls(); await eventually(() => polls() >= from + count, 'more polls') },
    begin() {
      const started = ctx.start({ onNewest: updater.hear })
      updater.watch(started.runner)
      return started
    },
  }
}

test('a runner that hears of a newer version from its poll gets it without waiting for its own timer', async t => {
  const { begin, updater, current, backend } = await hinted(t)
  const { ended } = begin()
  await backend.until(() => backend.log.filter(l => l.route === 'POST /api/runner/poll').length > 5, undefined, 'polls from a server without the hint')
  assert.equal(current(), '0.0.1')
  assert.equal(updater.switched(), false)
  backend.behave({ newest: '9.0.0' })
  await eventually(updater.switched, 'the switch')
  assert.equal(await ended, 'closed')
  assert.equal(updater.switched(), true)
  assert.equal(current(), '9.0.0')
})

test('a version the site does not serve yet, or no longer serves, costs one check per few minutes and never a switch', async t => {
  const { begin, checks, morePolls, current, publish, updater, time, delays, lines } = await hinted(t, { newest: '9.0.0', site: '0.0.1' })
  const { ended } = begin()
  await eventually(() => checks() === 1, 'the first check')
  await morePolls(20)
  assert.equal(checks(), 1)
  publish('0.0.0')
  time.now += 3 * 60 * 1000 - 1
  await morePolls(20)
  assert.equal(checks(), 1)
  assert.equal(delays.length, 1)
  time.now += 1
  await eventually(() => checks() === 2, 'the check after a few minutes')
  await morePolls(20)
  assert.equal(checks(), 2)
  assert.equal(current(), '0.0.1')
  assert.deepEqual(lines, [])
  publish('9.0.0')
  time.now += 8 * 60 * 60 * 1000
  await eventually(updater.switched, 'the switch')
  assert.equal(await ended, 'closed')
  assert.equal(current(), '9.0.0')
})

test('after a rollback a runner stays on the version it has, whatever the server and the site name', async t => {
  const { begin, checks, morePolls, current, updater, delays } = await hinted(t, { newest: '0.0.1', site: '0.0.1', version: '9.0.0' })
  begin()
  await morePolls(20)
  for (const named of ['9.0.0', '8.9.9', 'latest', '9.0', '../9.0.1', '', null, 10, ['9.0.1'], {}]) updater.hear(named)
  await morePolls(5)
  assert.deepEqual(delays, [])
  assert.equal(checks(), 0)
  updater.hear('9.0.1')
  await eventually(() => checks() === 1, 'the check of a site that serves an older version')
  await morePolls(5)
  assert.equal(current(), '0.0.1')
  assert.equal(updater.switched(), false)
})

for (const [what, cli] of [['ends with an error', 'process.exit(3)'], ['names another version', "console.log('9.0.1')"], ['can’t be loaded', "import './not-there.mjs'"]]) {
  test(`a downloaded version that ${what} is never switched to, and only a newer one is tried after it`, async t => {
    const { updater, again, publish, current, lines, asked } = await hinted(t)
    publish('9.0.0', cli)
    assert.equal(await updater.takeNow(), false)
    assert.equal(lines.length, 1)
    assert.match(lines[0], /9\.0\.0 didn’t start.*waits for a newer version/)
    asked.length = 0
    assert.equal(await updater.takeNow(), false)
    assert.equal(await again().takeNow(), false)
    assert.deepEqual([asked, current(), lines.length], [['/runner/manifest.json', '/runner/manifest.json'], '0.0.1', 1])
    publish('9.0.1')
    assert.equal(await again().takeNow(), true)
    assert.equal(current(), '9.0.1')
  })
}

test('a downloaded version that gives no answer in time is tried once more, and then only a newer one', async t => {
  const { again, publish, current, lines, asked } = await hinted(t, { tryMs: 500 })
  publish('9.0.0', 'setInterval(() => {}, 1000)')
  assert.equal(await again().takeNow(), false)
  assert.match(lines.at(-1), /gave no answer.*tries it again at a later check/)
  assert.equal(await again().takeNow(), false)
  assert.match(lines.at(-1), /gave no answer.*waits for a newer version/)
  asked.length = 0
  assert.equal(await again().takeNow(), false)
  assert.deepEqual([asked, current(), lines.length], [['/runner/manifest.json'], '0.0.1', 2])
})

const HANDED = ['LEGAN_HOME', 'HOME', 'USERPROFILE', 'SystemRoot', '__CF_USER_TEXT_ENCODING']
const ADDED_BY_WINDOWS = ['HOMEDRIVE', 'HOMEPATH', 'LOGONSERVER', 'PATH', 'SYSTEMDRIVE', 'TEMP', 'USERDOMAIN', 'USERNAME', 'WINDIR']
const PLANTED = ['LEGAN_SETUP', 'LEGAN_CODE', 'ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'CODEX_API_KEY', 'CLAUDE_CODE_SESSION_ID']

function plant(t) {
  const before = { ...process.env }
  t.after(() => { for (const name of PLANTED) if (Object.hasOwn(before, name)) process.env[name] = before[name]; else delete process.env[name] })
  const planted = Object.fromEntries(PLANTED.map(name => [name, `made-up value of ${name}`]))
  Object.assign(process.env, planted)
  return planted
}

test('a version is tried in an empty folder of its own, and learns nothing about the runner that tries it', async t => {
  const { again, publish, current, dir } = await hinted(t)
  const said = join(dir, 'said.json')
  const planted = plant(t)
  publish('9.0.0', `import { readdirSync, writeFileSync } from 'node:fs'
const all = Object.values(process.env)
const values = Object.entries(${JSON.stringify(planted)}).filter(([, value]) => all.some(one => one.includes(value))).map(([name]) => name)
writeFileSync(${JSON.stringify(said)}, JSON.stringify({ names: Object.keys(process.env), values, home: process.env.LEGAN_HOME, at: process.cwd(), held: readdirSync('.') }))
console.log('9.0.0')`)
  assert.equal(await again().takeNow(), true)
  assert.equal(current(), '9.0.0')
  const { names, values, home, at, held } = JSON.parse(readFileSync(said, 'utf8'))
  assert.deepEqual(names.filter(name => PLANTED.includes(name.toUpperCase())), [])
  assert.deepEqual(values, [])
  const known = process.platform === 'win32' ? [...HANDED, ...ADDED_BY_WINDOWS] : HANDED
  assert.deepEqual(names.filter(name => !known.includes(name)), [])
  assert.deepEqual([at.split(/[\\/]/).at(-1), held], [home.split(/[\\/]/).at(-1), []])
  assert.equal(existsSync(home), false)
})

test('computers that hear of a version together check at different moments within two minutes, each once', async t => {
  const { home, config } = await hinted(t)
  const delays = []
  for (let i = 0; i < 200; i++) {
    const { hear } = createUpdater({ home, config, version: '0.0.1', log: () => {}, later: (_run, ms) => delays.push(ms) })
    for (let poll = 0; poll < 5; poll++) hear('9.0.0')
  }
  assert.equal(delays.length, 200)
  assert.ok(delays.every(ms => ms >= 0 && ms <= 2 * 60 * 1000))
  for (const [from, to] of [[0, 40_000], [40_000, 80_000], [80_000, 120_000]]) {
    const count = delays.filter(ms => ms >= from && ms < to).length
    assert.ok(count > 20, `${count} of 200 checks between ${from} and ${to} ms`)
  }
})

test('a check its own timer made during the random delay counts, so the delayed one is left out', async t => {
  const waiting = []
  const { updater, checks, time } = await hinted(t, { site: '0.0.1', firstMs: 0, later: run => waiting.push(run) })
  updater.hear('9.0.0')
  assert.equal(waiting.length, 1)
  updater.watch({ runs: new Map() })
  await eventually(() => checks() === 1, 'the check its timer made')
  waiting.pop()()
  updater.hear('9.0.0')
  assert.equal(waiting.length, 0)
  time.now -= DAY
  await eventually(() => { updater.hear('9.0.0'); return waiting.length === 1 }, 'a hint to count after the clock was set back')
  assert.equal(checks(), 1)
})

test('a version that needs a newer runtime is reported once and its hint asks for no more checks', async t => {
  const { dir, updater, checks, morePolls, begin, time, lines } = await hinted(t, { newest: '9.0.0' })
  const file = join(dir, 'dist/runner/manifest.json')
  const manifest = JSON.parse(readFileSync(file, 'utf8'))
  writeFileSync(file, JSON.stringify({ ...manifest, node: { ...manifest.node, version: '9999.0.0' } }))
  begin()
  await eventually(() => lines.length === 1, 'the line about the runtime')
  assert.match(lines[0], /9\.0\.0 is out and needs a newer Node\.js/)
  time.now += DAY
  await morePolls(20)
  assert.equal(checks(), 1)
  assert.equal(updater.switched(), false)
  updater.hear('9.0.1')
  await eventually(() => checks() === 2, 'the check for the version after it')
})

for (const [names, node] of [['an older Node.js', { version: '1.2.3' }], ['no Node.js', undefined], ['a Node.js version Legan can’t read', { version: 'latest' }]]) test(`a version that names ${names} asks for no command, is logged once, and a later check takes the next good version`, async t => {
  const { dir, home, updater, publish, checks, current, lines } = await hinted(t, { firstMs: 0, everyMs: 50 })
  const file = join(dir, 'dist/runner/manifest.json')
  writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(file, 'utf8')), node }))
  updater.watch({ busy: () => [], close() {} })
  await eventually(() => checks() > 3, 'later checks of the same version')
  assert.equal(updater.notTaken(), null)
  assert.deepEqual(lines, ['Legan runner 9.0.0 is out, but Legan can’t tell whether it works with the Node.js on this computer. Version 0.0.1 goes on, and Legan checks again later. There’s nothing you need to do.'])
  assert.equal(existsSync(join(home.home, 'runner/9.0.0')), false)
  assert.equal(current(), '0.0.1')
  publish('9.0.1')
  await eventually(() => updater.switched(), 'a later check to take the next version')
  assert.equal(current(), '9.0.1')
})

test('a version that needs a newer runtime is told until a check finds none, also after a failed check and beside a version that did not start', async t => {
  const { dir, home, again } = await hinted(t)
  const file = join(dir, 'dist/runner/manifest.json')
  const manifest = JSON.parse(readFileSync(file, 'utf8'))
  const publishes = changed => writeFileSync(file, JSON.stringify({ ...manifest, ...changed }))
  restarts(home, '0.0.1').tried('8.0.0', 'broken')
  const unstarted = { version: '8.0.0', why: 'not_started' }
  const updater = again()
  assert.deepEqual(updater.notTaken(), unstarted)
  publishes({ node: { ...manifest.node, version: '9999.0.0' } })
  assert.equal(await updater.takeNow(), false)
  assert.deepEqual(updater.notTaken(), { version: '9.0.0', why: 'needs_command' })
  assert.deepEqual(again().notTaken(), unstarted)
  writeFileSync(file, 'words')
  assert.equal(await updater.takeNow(), false)
  assert.deepEqual(updater.notTaken(), { version: '9.0.0', why: 'needs_command' })
  publishes({ version: '8.0.0' })
  assert.equal(await updater.takeNow(), false)
  assert.deepEqual(updater.notTaken(), unstarted)
})

test('work holds a downloaded update back, also work given out after the download, and nothing is lost or started twice', async t => {
  const { begin, backend, updater, morePolls, current, lines, dir, start } = await hinted(t)
  const { ended, runner } = begin()
  const first = backend.queueRun({ prompt: '[wait]', folder: 'held-1' })
  await backend.until(() => backend.events(first.id).some(e => e.type === 'started'), undefined, 'the first run to start')
  updater.hear('9.0.0')
  await eventually(() => lines.some(l => l.includes('waits for')), 'the update to wait')
  const second = backend.queueRun({ prompt: '[wait]', folder: 'held-2' })
  await backend.until(() => backend.events(second.id).some(e => e.type === 'started'), undefined, 'the second run to start')
  backend.askStop(first.id)
  await backend.settled(first.id)
  await eventually(() => lines.at(-1).includes(`waits for ${second.id} (running)`), 'the update to wait for the second run')
  await morePolls(20)
  assert.equal(current(), '0.0.1')
  assert.equal(runner.runs.size, 1)
  const { promise, resolve } = Promise.withResolvers()
  backend.answers.hold = promise
  const third = backend.queueRun({ prompt: 'write a note', folder: 'held-3' })
  await backend.until(() => third.status === 'running', undefined, 'the third run to be given out')
  runner.runs.get(second.id).child.kill('SIGKILL')
  await eventually(updater.switched, 'the switch')
  assert.equal(await ended, 'closed')
  assert.equal(current(), '9.0.0')
  backend.answers.hold = null
  resolve()
  start()
  await backend.settled(third.id)
  assert.deepEqual([first, second, third].map(run => run.status), ['stopped', 'failed', 'done'])
  assert.deepEqual(calls(dir).map(call => call.cwd.split(/[\\/]/).at(-1)), ['held-1', 'held-2', 'held-3'])
})

test('manifest updates keep the same requests and messages with either release layout', async t => {
  for (const listed of [false, true]) {
    const { dir, home } = layout(t)
    const version = '1.0.1'
    const folder = join(dir, 'runner', version)
    mkdirSync(folder, { recursive: true })
    const content = { 'package.json': JSON.stringify({ version }), 'cli.mjs': "console.log('1.0.1')" }
    const files = Object.entries(content).map(([path, bytes]) => {
      writeFileSync(join(folder, path), bytes)
      return { path, size: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') }
    })
    const manifest = { version, files, node: { version: process.versions.node } }
    writeFileSync(join(dir, 'runner/manifest.json'), JSON.stringify(manifest))
    if (listed) writeFileSync(join(folder, 'list.json'), JSON.stringify({ format: 1, ...manifest }))
    const asked = []
    const logs = []
    const server = await serve(t, dir, false, asked)
    const updater = createUpdater({ home, config: { server }, version: '0.0.1', log: line => logs.push(line) })
    assert.equal(await updater.takeNow(), true)
    assert.deepEqual(asked, ['/runner/manifest.json', '/runner/1.0.1/package.json', '/runner/1.0.1/cli.mjs'])
    for (const [path, bytes] of Object.entries(content)) assert.equal(readFileSync(join(home.home, 'runner/current', path), 'utf8'), bytes)
    assert.deepEqual(logs, ['Downloaded Legan runner 1.0.1. It takes over as soon as no work is running.', 'Switching to Legan runner 1.0.1.'])
  }
})
