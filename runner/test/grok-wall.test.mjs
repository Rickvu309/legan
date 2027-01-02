import './made-up-homes.mjs'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { hash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { createServer, request } from 'node:http'
import { connect, createServer as plain } from 'node:net'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import test from 'node:test'
import { HOSTS, onInternet, openGrokDoor, proxyFor } from '../grok-door.mjs'
import { WALL_PATH, grokWallLines, grokWallProblem, openGrokWall } from '../grok-wall.mjs'
import { macProfile, sandboxProblem, sandboxState } from '../sandbox.mjs'
import { doorTo } from './door-to.mjs'
import { calls, fakeAgent } from './fake-agents.mjs'
import { eventually, withEnv } from './harness.mjs'
import { UNIX, withGrok } from './with-grok.mjs'

const LINUX = { skip: process.platform !== 'linux' && 'the socket in a folder is for Linux' }
const missing = process.platform === 'linux' ? await sandboxProblem() : 'Legan works with Grok Build only on Linux'
const WALL = { skip: missing ? `needs a sandbox: ${missing.slice(0, 60)}` : false }
const [SERVICE] = HOSTS
const TARGET = `${SERVICE}:443`

const listening = (t, server, at = { host: '127.0.0.1', port: 0 }) => new Promise(done => server.listen(at, () => { t.after(() => { server.closeAllConnections?.(); server.close() }); done(server.address().port) }))
const saying = (t, words) => listening(t, plain(socket => { socket.on('error', () => {}); socket.end(words) }))
const neighbours = async (t, one, other) => {
  for (let turn = 0; turn < 50; turn += 1) {
    const port = await saying(t, one)
    const beside = plain(socket => { socket.on('error', () => {}); socket.end(other) })
    if (await new Promise(done => beside.once('error', () => done(false)).listen(port + 1, '127.0.0.1', () => done(true)))) {
      t.after(() => beside.close())
      return [port, port + 1]
    }
  }
  throw new Error('No two free ports beside each other.')
}
const to = port => async () => { const socket = connect(port, '127.0.0.1'); await new Promise((done, failed) => socket.once('connect', done).once('error', failed)); return socket }
const said = async socket => { let text = ''; for await (const part of socket) text += part; return text }

function folderOf(t, name = 'legan-grok-wall-') {
  const folder = realpathSync(mkdtempSync(join(tmpdir(), name)))
  t.after(() => rmSync(folder, { recursive: true, force: true }))
  return folder
}

const asking = (folder, target, name = 'door') => new Promise((done, failed) => {
  const asked = request({ socketPath: join(folder, name), method: 'CONNECT', path: target, agent: false })
  asked.once('connect', ({ statusCode }, socket, head) => { if (head.length) socket.unshift(head); done({ status: statusCode, socket }) })
  asked.once('error', failed)
  asked.end()
})

async function doorOf(t, options = {}) {
  const folder = folderOf(t)
  const door = await openGrokDoor({ folder, env: {}, ...options })
  t.after(door.close)
  return { ...door, folder, ask: target => asking(folder, target) }
}

test('the way out of a run leads to the service of Grok Build on its one port, and to nothing else', LINUX, async t => {
  const port = await saying(t, 'the service')
  const asked = []
  const { ask, folder } = await doorOf(t, { reach: host => { asked.push(host); return to(port)() } })
  const { status, socket } = await ask(TARGET)
  assert.deepEqual([status, await said(socket)], [200, 'the service'])
  for (const other of [`${SERVICE}:80`, `${SERVICE}:4430`, `${SERVICE}.:443`, `x.${SERVICE}:443`, `x${SERVICE}:443`, `${SERVICE}.example:443`, 'grok.com:443', 'example.com:443', `127.0.0.1:${port}`, `localhost:${port}`, `[::1]:${port}`, '10.0.0.1:443', '1.1.1.1:443', SERVICE]) assert.equal((await ask(other)).status, 403, other)
  assert.deepEqual(asked, [SERVICE])
  const plainly = await new Promise((done, failed) => request({ socketPath: join(folder, 'door'), path: `http://${SERVICE}/` }, done).once('error', failed).end())
  assert.equal(plainly.statusCode, 403)
})

test('who asks for the names a run wanted gets each name and nothing else', LINUX, async t => {
  const names = []
  const { ask } = await doorOf(t, { onAsked: (...words) => names.push(words), reach: to(await saying(t, 'x')) })
  for (const target of [TARGET, 'example.com:443', 'example.com:80', 'auth.x.ai:443']) await ask(target)
  assert.deepEqual(names, [[SERVICE], ['example.com'], ['example.com'], ['auth.x.ai']])
})

test('the first refused call to renew the sign-in is told once, without a word about it, and never after the end', LINUX, async t => {
  const told = []
  const { ask, close } = await doorOf(t, { onSignInEnded: (...words) => told.push(words), reach: async () => { throw new Error('no') } })
  for (const other of ['example.com:443', 'auth.x.ai.example:443', 'x.auth.x.ai:443', TARGET]) await ask(other)
  assert.deepEqual(told, [])
  for (let turn = 0; turn < 3; turn += 1) assert.equal((await ask('auth.x.ai:443')).status, 403)
  assert.deepEqual(told, [[]])
  close()
  const late = []
  const second = await doorOf(t, { onSignInEnded: () => late.push(1) })
  second.close()
  await assert.rejects(second.ask('auth.x.ai:443'))
  assert.deepEqual(late, [])
})

test('a name that leads to an address of this computer or its network is refused', LINUX, async t => {
  for (const address of ['127.0.0.1', '10.1.2.3', '100.64.0.1', '169.254.1.1', '172.16.0.1', '192.168.1.1', '0.0.0.0', '224.0.0.1', '::1', '::', '::ffff:127.0.0.1', 'fe80::1', 'fd00::1', '2002:7f00:1::', '64:ff9b::7f00:1', 'x']) assert.equal(onInternet(address), false, address)
  for (const address of ['1.1.1.1', '172.32.0.1', '2606:4700::1111']) assert.equal(onInternet(address), true, address)
  for (const found of [[], [{ address: '127.0.0.1' }], [{ address: '1.1.1.1' }, { address: '192.168.1.1' }]]) {
    const { ask, trouble } = await doorOf(t, { resolve: async () => found })
    assert.equal((await ask(TARGET)).status, 502)
    assert.match(trouble(), /Check that the computer is connected to the internet, then try again/)
  }
})

test('where the person’s computer uses a proxy, the way out goes through it, and a proxy that refuses is named', LINUX, async t => {
  const service = await saying(t, 'through theirs')
  const seen = []
  let open = true
  const theirs = createServer()
  theirs.on('connect', async ({ url, headers }, socket) => {
    socket.on('error', () => {})
    seen.push([url, headers['proxy-authorization']])
    if (!open) return socket.end('HTTP/1.1 407 No\r\n\r\n')
    const on = await to(service)()
    socket.write('HTTP/1.1 200 yes\r\n\r\n')
    on.pipe(socket)
  })
  const port = await listening(t, theirs)
  const { ask, trouble } = await doorOf(t, { env: { HTTPS_PROXY: `http://made%20up:word@127.0.0.1:${port}` }, resolve: () => assert.fail('their proxy looks the name up') })
  const { status, socket } = await ask(TARGET)
  assert.deepEqual([status, await said(socket), trouble()], [200, 'through theirs', null])
  open = false
  assert.equal((await ask(TARGET)).status, 502)
  assert.match(trouble(), /through the proxy that this computer is set to use/)
  const sign = `Basic ${Buffer.from('made up:word').toString('base64')}`
  assert.deepEqual(seen, [[TARGET, sign], [TARGET, sign]])
  assert.equal((await ask('example.com:443')).status, 403)
  assert.equal(seen.length, 2)
})

test('a proxy of the person’s computer that never answers, breaks off or refuses in any way ends the call with a sentence', LINUX, async t => {
  for (const answer of [null, '', 'no words of a proxy\r\n\r\n', 'HTTP/1.1 407 No\r\nContent-Length: 2\r\n\r\nno', 'HTTP/1.1 302 No\r\nLocation: /\r\n\r\n']) {
    const port = await listening(t, plain(socket => { socket.on('error', () => {}); t.after(() => socket.destroy()); socket.once('data', () => { if (answer !== null) socket.end(answer) }) }))
    const { ask, trouble } = await doorOf(t, { env: { HTTPS_PROXY: `127.0.0.1:${port}` }, connectMs: 300 })
    assert.equal((await ask(TARGET)).status, 502, answer)
    assert.match(trouble(), /through the proxy that this computer is set to use/)
  }
})

test('the settings for a proxy are read as other programs read them, and a kind Legan can’t use says so', () => {
  assert.equal(proxyFor(SERVICE, {}), null)
  assert.equal(proxyFor(SERVICE, { https_proxy: 'proxy.example:3128' }).host, 'proxy.example:3128')
  assert.equal(proxyFor(SERVICE, { ALL_PROXY: 'http://proxy.example:3128' }).host, 'proxy.example:3128')
  for (const around of ['*', SERVICE, '.grok.com', 'example.com, grok.com']) assert.equal(proxyFor(SERVICE, { HTTPS_PROXY: 'http://proxy.example:3128', NO_PROXY: around }), null, around)
  assert.throws(() => proxyFor(SERVICE, { ALL_PROXY: 'socks5://proxy.example:1080' }), ({ message, reason }) => reason === 'sandbox_unavailable' && /Set HTTPS_PROXY/.test(message) && !message.includes('proxy.example'))
})

test('a long answer comes through whole when the service closes right after it', LINUX, async t => {
  const words = 'x'.repeat(8 * 1024 * 1024)
  const { ask } = await doorOf(t, { reach: to(await saying(t, words)) })
  const answers = await Promise.all(Array.from({ length: 4 }, async () => said((await ask(TARGET)).socket)))
  assert.deepEqual(answers.map(answer => answer.length), Array(4).fill(words.length))
})

test('two runs have a way out each, and one that ended takes only its own along', LINUX, async t => {
  const port = await listening(t, plain(socket => socket.on('error', () => {})))
  const [one, two] = [await doorOf(t, { reach: to(port) }), await doorOf(t, { reach: to(port) })]
  const [held, other] = [await one.ask(TARGET), await two.ask(TARGET)]
  one.close()
  await new Promise(done => { held.socket.once('close', done).on('error', () => {}).resume() })
  await assert.rejects(one.ask(TARGET))
  assert.equal(other.socket.destroyed, false)
  assert.equal((await two.ask(TARGET)).status, 200)
})

test('the way out is gone when the runner is killed', LINUX, async t => {
  const folder = folderOf(t)
  const child = spawn(process.execPath, ['--input-type=module', '-e', `const { openGrokDoor } = await import(${JSON.stringify(new URL('../grok-door.mjs', import.meta.url).href)}); await openGrokDoor({ folder: ${JSON.stringify(folder)}, env: {} }); console.log('open'); setInterval(() => {}, 1000)`], { stdio: ['ignore', 'pipe', 'inherit'] })
  t.after(() => child.kill('SIGKILL'))
  await new Promise(done => child.stdout.once('data', done))
  assert.equal((await asking(folder, 'example.com:443')).status, 403)
  child.kill('SIGKILL')
  await new Promise(done => child.once('exit', done))
  await assert.rejects(asking(folder, 'example.com:443'))
})

test('no work with Grok Build starts on a Mac, nor where no sandbox starts, and each says what to do', async () => {
  const ready = async () => null
  assert.match((await grokWallProblem({ mac: true, sandboxState: ready })).error, /^Legan doesn’t work with Grok Build on a Mac\. Choose another agent on this computer\.$/)
  assert.equal(await grokWallProblem({ mac: true, shownOnMac: true, sandboxState: ready }), null)
  const state = { mac: false, sandboxState: async () => ({ problem: 'It is not there.', fix: ['install it'] }) }
  const { error, reason } = await grokWallProblem(state)
  assert.equal(reason, 'sandbox_unavailable')
  assert.match(error, /^Legan works with Grok Build only inside the safety sandbox of this computer, so the work didn’t start\..*It is not there\. Run .* status/)
  await assert.rejects(openGrokWall({}, { state, contained: () => assert.fail('nothing starts') }), { reason: 'sandbox_unavailable' })
})

test('the look at the sandbox asks for the programs that the wall of Grok Build starts, wherever the person’s own lead', WALL, async t => {
  const dir = folderOf(t)
  const place = (name, programs) => {
    mkdirSync(join(dir, name))
    for (const [program, from] of Object.entries(programs)) if (from) symlinkSync(from, join(dir, name, program))
    return join(dir, name)
  }
  const own = fakeAgent(dir, 'own', 'process.exit(0)')
  const never = fakeAgent(dir, 'never', 'process.exit(1)')
  const [bwrap, socat] = ['/usr/bin/bwrap', '/usr/bin/socat']
  withEnv(t, { PATH: `${place('broken', { bwrap: never, socat: never })}:${process.env.PATH}` })
  assert.equal(await grokWallProblem(), null)
  const { open, env } = await walled(t)
  const wall = await open({ env: { ...env, PATH: join(dir, 'broken') } })
  wall.close()
  assert.equal(wall.start.env.PATH, WALL_PATH)
  assert.equal(await sandboxState({ path: place('whole', { bwrap, socat }) }), null)
  withEnv(t, { PATH: `${join(dir, 'whole')}:${process.env.PATH}` })
  for (const [name, programs] of [['none', {}], ['no-socat', { bwrap }], ['no-bwrap', { socat }], ['closed-inside', { bwrap, socat: own }]]) {
    const path = place(name, programs)
    const state = await sandboxState({ path })
    assert.match(state?.problem ?? 'ready', /bubblewrap and socat in a system folder/, name)
    assert.ok(state.fix.length, name)
    const [first, ...fix] = await grokWallLines({ sandboxState: async () => sandboxState({ path }) })
    assert.deepEqual([first, fix], [`Grok Build: ${state.problem} To fix that, run:`, state.fix.map(line => `  ${line}`)], name)
  }
  assert.deepEqual(await grokWallLines(), [])
})

test('on a Mac a run may reach only the ports it was given, and writes only where it may', { skip: process.platform === 'win32' && 'its paths are not those of Windows' }, () => {
  const place = { folder: '/work', temp: '/t', ownHome: '/h', reads: ['/home'], writes: ['/home/sessions'], hidden: [], online: false }
  const lines = macProfile({ ...place, ports: [4001, 4002] }).split('\n')
  assert.deepEqual(lines.filter(line => line.includes('localhost')), ['(allow network-outbound (remote ip "localhost:4001"))', '(allow network-outbound (remote ip "localhost:4002"))'])
  const [writes] = lines.filter(line => line.startsWith('(allow file-write*'))
  assert.ok(writes.includes('(subpath "/home/sessions")') && !writes.includes('(subpath "/home")') && lines.includes('(deny file-write*)'))
  assert.match(macProfile(place), /remote ip "localhost:\*"/)
})

const PROGRAM = `const fs = require('node:fs'), net = require('node:net'), http = require('node:http')
const tried = what => { try { return what() ?? 'yes' } catch { return 'no' } }
const heard = (port, host = '127.0.0.1') => new Promise(done => { let text = ''; net.connect(port, host).on('data', part => text += part).on('close', () => done(text || 'nothing')).on('error', () => done('no')) })
const out = target => new Promise(done => { const { hostname, port } = new URL(process.env.HTTPS_PROXY); http.request({ host: hostname, port, method: 'CONNECT', path: target }).on('connect', (response, socket, head) => { let text = String(head); socket.on('data', part => text += part).on('error', () => {}).on('close', () => done(response.statusCode + ' ' + text)) }).on('error', () => done('no')).end() })
let prompt = ''
process.stdin.on('data', part => prompt += part).on('end', async () => { console.log(JSON.stringify(await eval('(async () => {' + prompt + '})()'))) })`

async function walled(t, more = {}, name) {
  const dir = folderOf(t, name)
  const at = path => join(dir, path)
  for (const path of ['work', 'legan/run/home', 'legan/run/tmp', 'legan/run/hooks', 'me/.grok', 'bin']) mkdirSync(at(path), { recursive: true, mode: 0o700 })
  for (const path of ['work/a.txt', 'legan/run/config.toml', 'legan/run/limits.json', 'legan/run/hooks/legan.json', 'legan/other.txt', 'me/.grok/auth.json', 'me/.grok/other.txt', 'me/secret.txt']) writeFileSync(at(path), path)
  withEnv(t, { HOME: at('me'), LEGAN_HOME: at('legan') })
  const program = fakeAgent(at('bin'), 'grok', PROGRAM)
  const home = at('legan/run')
  const env = { PATH: '/usr/bin:/bin', HOME: join(home, 'home'), TMPDIR: join(home, 'tmp'), GROK_HOME: home, GROK_AUTH_PATH: at('me/.grok/auth.json') }
  const open = (options = {}, inside) => openGrokWall({ file: program, args: ['--deny', "Read(it's * $HOME)"], env, folder: at('work'), home, temp: join(home, 'tmp'), ...more, ...options }, inside)
  const run = async (script, options) => {
    const wall = await open(options)
    t.after(wall.close)
    const { file, args, cwd, env: given } = wall.start
    const child = spawn(file, args, { cwd, env: given, stdio: 'pipe' })
    child.stdin.end(script)
    const [text, wrong] = await Promise.all([said(child.stdout), said(child.stderr)])
    wall.close()
    assert.ok(text, wrong)
    return JSON.parse(text)
  }
  return { at, home, env, open, run }
}

test('inside the wall Grok Build has its folder and its home, and can’t change its limits or see other files', WALL, async t => {
  const { at, home, run } = await walled(t)
  const paths = ['config.toml', 'limits.json', 'hooks/legan.json'].map(name => join(home, name))
  const result = await run(`
    const [own, closed] = [${JSON.stringify([at('work/a.txt'), paths[0], at('me/.grok/auth.json')])}, ${JSON.stringify([at('me/secret.txt'), at('me/.grok/other.txt'), at('legan/other.txt')])}].map(all => all.map(path => tried(() => { fs.readFileSync(path) })))
    const write = path => tried(() => { fs.writeFileSync(path, 'changed') })
    const replace = path => tried(() => { fs.writeFileSync(path + '.new', 'changed'); fs.renameSync(path + '.new', path) })
    const kept = ${JSON.stringify(paths)}
    return { cwd: process.cwd(), args: process.argv.slice(2), own, closed, kept: [...kept.map(write), ...kept.slice(0, 2).map(replace), ...kept.map(path => tried(() => { fs.rmSync(path) })), tried(() => { fs.renameSync(${JSON.stringify(join(home, 'hooks'))}, ${JSON.stringify(join(home, 'old'))}) })],
      sign: [write(${JSON.stringify(at('me/.grok/auth.json'))}), replace(${JSON.stringify(at('me/.grok/auth.json'))})], made: [write('b.txt'), write(${JSON.stringify(join(home, 'sessions/a.txt'))}), write(process.env.TMPDIR + '/c')] }`)
  assert.deepEqual({ ...result, kept: [...new Set(result.kept)] }, { cwd: at('work'), args: ['--deny', "Read(it's * $HOME)"], own: ['yes', 'yes', 'yes'], closed: ['no', 'no', 'no'], kept: ['no'], sign: ['no', 'no'], made: ['yes', 'yes', 'yes'] })
  assert.equal(readFileSync(at('work/b.txt'), 'utf8'), 'changed')
  assert.equal(await run(`return fs.readFileSync(process.env.GROK_AUTH_PATH, 'utf8')`), 'me/.grok/auth.json')
  assert.equal(readFileSync(at('me/.grok/auth.json'), 'utf8'), 'me/.grok/auth.json')
  assert.ok(!existsSync(at('me/.grok/auth.json.new')))
})

test('nothing can be added to the home of a run while it runs, whatever its name, and its records stay for the next', WALL, async t => {
  const { at, home, run } = await walled(t)
  const names = ['requirements.toml', 'managed_config.toml', 'team_hooks.json', 'made-up-name', 'made-up-folder/one', 'staged/managed_config_refresh.json']
  writeFileSync(join(home, names[0]), 'from before')
  const result = await run(`fs.writeFileSync('new', 'x'); fs.writeFileSync(process.env.GROK_HOME + '/sessions/one', 'a conversation'); return ${JSON.stringify(names)}.map(name => process.env.GROK_HOME + '/' + name).map(path => [
    () => { fs.writeFileSync(path, 'x') }, () => { fs.mkdirSync(path) }, () => { fs.symlinkSync('/tmp', path) }, () => { fs.renameSync('new', path) }, () => { fs.linkSync(process.env.TMPDIR, path) }, () => { fs.renameSync(path, path + '.old') }, () => { fs.rmSync(path) }].map(tried))`)
  assert.deepEqual(result, names.map(() => Array(7).fill('no')))
  assert.deepEqual(names.map(name => existsSync(join(home, name))), names.map((_, turn) => turn === 0))
  assert.deepEqual(await run(`const lock = process.env.GROK_HOME + '/managed_config.lock'; return [fs.readFileSync(process.env.GROK_HOME + '/sessions/one', 'utf8'), tried(() => { fs.closeSync(fs.openSync(lock, 'r+')) }), tried(() => { fs.writeFileSync(lock + '.new', 'x') }), tried(() => { fs.rmSync(lock) })]`), ['a conversation', 'yes', 'no', 'no'])
  rmSync(join(home, 'managed_config.lock'))
  symlinkSync(at('me/secret.txt'), join(home, 'managed_config.lock'))
  await assert.rejects(run('return 1'), { reason: 'computer_folder' })
  rmSync(join(home, 'managed_config.lock'))
  rmSync(join(home, 'sessions'), { recursive: true })
  symlinkSync(at('me'), join(home, 'sessions'))
  await assert.rejects(run('return 1'), { reason: 'computer_folder' })
})

async function onlyTheProgram(t, linked) {
  const { at, run } = await walled(t)
  const [own, elsewhere] = ['me/.grok', 'store/grok'].map(at)
  if (linked) {
    mkdirSync(at('store'))
    renameSync(own, elsewhere)
    symlinkSync(elsewhere, own)
  }
  for (const folder of ['me/.grok/bin', 'me/.grok/versions', 'me/.local/bin']) mkdirSync(at(folder), { recursive: true })
  const file = fakeAgent(at('me/.grok/versions'), 'grok-2', PROGRAM)
  for (const path of ['me/.grok/versions/grok-1', 'me/.grok/bin/other', 'me/.local/bin/other']) writeFileSync(at(path), path)
  symlinkSync(file, at('me/.grok/bin/grok'))
  symlinkSync(at('me/.grok/bin/grok'), at('me/.local/bin/grok'))
  withEnv(t, { PATH: `/usr/bin:/bin:${at('me/.local/bin')}` })
  const real = realpathSync(file)
  const folders = [own, ...(linked ? [elsewhere] : [])]
  const kept = [...folders.flatMap(folder => ['other.txt', 'versions/grok-1', 'bin/other', 'bin/grok'].map(name => join(folder, name))), at('me/.local/bin/other'), at('me/.local/bin/grok')]
  assert.deepEqual(kept.map(path => existsSync(path)), kept.map(() => true))
  const seen = await run(`return { program: process.argv[1], runs: tried(() => { fs.accessSync(${JSON.stringify(real)}, fs.constants.X_OK) }), changes: tried(() => fs.appendFileSync(${JSON.stringify(real)}, 'x')),
    beside: fs.readdirSync(${JSON.stringify(dirname(real))}), kept: ${JSON.stringify(kept)}.filter(path => fs.existsSync(path)) }`, { file: 'grok' })
  assert.deepEqual(seen, { program: real, runs: 'yes', changes: 'no', beside: ['grok-2'], kept: [] })
  const places = [...folders.map(folder => join(folder, 'bin')), dirname(real), at('me/.local/bin')]
  const before = places.map(place => readdirSync(place))
  await run(`for (const place of ${JSON.stringify(places)}) tried(() => { fs.mkdirSync(place, { recursive: true }); fs.writeFileSync(place + '/planted', 'x') }); return 1`, { file: 'grok' })
  assert.deepEqual(places.map(place => readdirSync(place)), before)
}

test('only the one file of the program is there inside the wall when it lies in the person’s folder of Grok Build', WALL, t => onlyTheProgram(t, false))

test('only the one file of the program is there inside the wall when that folder is a link to a place elsewhere', WALL, t => onlyTheProgram(t, true))

test('a start with a key of the person’s own is refused', WALL, async t => {
  const { env, open } = await walled(t)
  await assert.rejects(open({ env: { ...env, XAI_API_KEY: 'made-up' } }), { reason: 'sandbox_unavailable', message: /only with a grok\.com account/ })
})

test('folders that are reached through a link are there inside the wall, under their real names', WALL, async t => {
  const { at, home, env, run } = await walled(t)
  symlinkSync(at('.'), at('link'))
  mkdirSync(at('given'))
  writeFileSync(at('given/one.txt'), 'given')
  const linked = path => path.replace(at('.'), at('link'))
  const result = await run(`return { cwd: process.cwd(), places: ['HOME', 'TMPDIR', 'GROK_HOME', 'GROK_AUTH_PATH'].map(name => [process.env[name], fs.existsSync(process.env[name])]), read: fs.readFileSync('a.txt', 'utf8'), given: fs.readFileSync(${JSON.stringify(at('given/one.txt'))}, 'utf8'), kept: tried(() => { fs.writeFileSync(process.env.GROK_HOME + '/config.toml', 'changed') }) }`, {
    folder: linked(at('work')), home: linked(home), temp: linked(join(home, 'tmp')), reads: [linked(at('given'))], env: Object.fromEntries(Object.entries(env).map(([name, value]) => [name, linked(value)])),
  })
  assert.deepEqual(result, { cwd: at('work'), places: [join(home, 'home'), join(home, 'tmp'), home, at('me/.grok/auth.json')].map(path => [path, true]), read: 'work/a.txt', given: 'given', kept: 'no' })
})

test('a long path and many rules start behind the wall as they are', WALL, async t => {
  const { at, run } = await walled(t)
  const long = at(Array.from({ length: Math.ceil(300 / 61) }, (_, turn) => `${turn}`.repeat(60)).join('/'))
  assert.ok(long.length > 300)
  mkdirSync(long, { recursive: true })
  writeFileSync(join(long, 'a.txt'), 'far down')
  const args = Array.from({ length: 1000 }, (_, turn) => ['--deny', `Read(${long}/${turn} "x" \n)`]).flat()
  assert.ok(args.join('').length > 128 * 1024)
  const result = await run(`return { cwd: process.cwd(), same: require('node:crypto').hash('sha256', JSON.stringify(process.argv.slice(2))), read: fs.readFileSync('a.txt', 'utf8') }`, { folder: long, args })
  assert.deepEqual(result, { cwd: long, same: hash('sha256', JSON.stringify(args)), read: 'far down' })
})

test('from inside the wall only the service and the ports of this run can be reached', WALL, async t => {
  const service = await saying(t, 'the service')
  const [given, beside] = await neighbours(t, 'the tools', 'beside')
  let ended = 0
  const { run } = await walled(t, { ports: [given], reach: to(service), onSignInEnded: () => { ended += 1 } })
  const result = await run(`return { service: await out('${TARGET}'), renewal: await out('auth.x.ai:443'), other: await out('example.com:443'), past: await out('127.0.0.1:${beside}'), given: await heard(${given}), beside: await heard(${beside}), internet: await heard(443, '1.1.1.1'), early: process.env.GROK_AUTH_EARLY_INVALIDATION_SECS, proxies: Object.keys(process.env).filter(name => /proxy/i.test(name)).sort() }`)
  assert.deepEqual(result, { service: '200 the service', renewal: '403 ', other: '403 ', past: '403 ', given: 'the tools', beside: 'no', internet: 'no', early: '0', proxies: ['HTTPS_PROXY', 'HTTP_PROXY', 'NO_PROXY'] })
  assert.equal(ended, 1)
  assert.equal(await run(`return heard(${given})`, { ports: [] }), 'no')
})

test('from inside the wall the tools of Legan answer without their real key or address being there', WALL, async t => {
  const heard = []
  const port = await listening(t, createServer(async (req, res) => { heard.push([req.method, req.url, req.headers.authorization, await said(req)]); res.end('the tools') }))
  const { home, run } = await walled(t)
  writeFileSync(join(home, 'config.toml'), 'url = "${LEGAN_TOOLS_URL}"\nkey = "${LEGAN_TOOLS_TOKEN}"\n')
  const door = doorTo(t, `http://127.0.0.1:${port}/api/runs/tools`, 'the-real-key')
  const call = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'find_chats' } })
  const seen = await run(`const config = fs.readFileSync(process.env.GROK_HOME + '/config.toml', 'utf8')
    const [url, key] = [...config.matchAll(/"(.+)"/g)].map(([, value]) => value)
    const ask = async key => { const said = await fetch(url, { method: 'POST', body: ${JSON.stringify(call)}, headers: { authorization: 'Bearer ' + key } }); return [said.status, await said.text()] }
    return { given: await ask(key), without: await ask('no'), past: await heard(${port}), config, env: JSON.stringify(process.env) }`, { tools: door })
  assert.deepEqual([seen.given, seen.without, seen.past, heard], [[200, 'the tools'], [403, ''], 'no', [['POST', '/api/runs/tools', 'Bearer the-real-key', call]]])
  assert.ok(![seen.env, seen.config].some(text => text.includes('the-real-key') || text.includes(`:${port}`)))
  assert.ok(seen.config.includes(door.secret) && !seen.env.includes(door.secret))
})

test('a wall that is opened for a stand-in leads only to that, and refuses the person’s sign-in', WALL, async t => {
  const service = await saying(t, 'the service')
  const [standIn, beside] = await neighbours(t, 'the stand-in', 'beside')
  const { at, env, open, run } = await walled(t, { standIn, reach: to(service) }, 'legan-proof-')
  mkdirSync(at('keys'))
  writeFileSync(at('keys/auth.json'), 'made up')
  const checked = { env: { ...env, GROK_AUTH_PATH: at('keys/auth.json') } }
  const result = await run(`return { standIn: await heard(${standIn}), beside: await heard(${beside}), service: await out('${TARGET}'), renewal: await out('auth.x.ai:443') }`, checked)
  assert.deepEqual(result, { standIn: 'the stand-in', beside: 'no', service: '403 ', renewal: '403 ' })
  const refused = /only for a check with a made-up sign-in/
  await assert.rejects(open(), refused)
  symlinkSync(env.GROK_AUTH_PATH, at('keys/link.json'))
  await assert.rejects(open({ env: { ...env, GROK_AUTH_PATH: at('keys/link.json') } }), refused)
  await assert.rejects(open({ ...checked, ports: [beside] }), refused)
  await assert.rejects(open({ env: { ...env, GROK_AUTH_PATH: undefined } }), refused)
  const other = await walled(t, { standIn })
  mkdirSync(other.at('keys'))
  writeFileSync(other.at('keys/auth.json'), 'made up')
  await assert.rejects(other.open({ env: { ...other.env, GROK_AUTH_PATH: other.at('keys/auth.json') } }), refused)
})

test('a stop reaches Grok Build inside the wall, and nothing of the wall stays', WALL, async t => {
  const { at, open } = await walled(t)
  const wall = await open()
  t.after(wall.close)
  const { file, args, cwd, env } = wall.start
  const child = spawn(file, args, { cwd, env, stdio: 'pipe', detached: true })
  child.stdin.end(`fs.writeFileSync('on.txt', 'on'); setInterval(() => {}, 1000); await new Promise(() => {})`)
  await eventually(() => existsSync(at('work/on.txt')), 'the program')
  const over = new Promise(done => child.once('close', done))
  process.kill(-child.pid, 'SIGINT')
  await over
  wall.close()
  await assert.rejects(asking(join(at('legan/run'), 'tmp'), TARGET))
})

test('company settings that lead to a closed place stop the start with a sentence, and others don’t', WALL, async t => {
  const { at, open } = await walled(t)
  const wrong = { reason: 'sandbox_unavailable', message: /^The company settings for Grok Build on this computer are in a place/ }
  mkdirSync(at('company'))
  symlinkSync(at('me/secret.txt'), at('company/requirements.toml'))
  await assert.rejects(open({}, { company: at('company') }), wrong)
  symlinkSync('/etc/no-such-place', at('gone'))
  for (const company of [at('gone'), '/etc/no-such-place', '/etc/ssl']) (await open({}, { company })).close()
  symlinkSync(at('company'), at('linked'))
  await assert.rejects(open({}, { company: at('linked') }), wrong)
})

test('without the settings Legan made, or with a program that isn’t there, nothing starts', WALL, async t => {
  const { home, open } = await walled(t)
  await assert.rejects(open({ file: '/no/such/grok' }), /isn’t installed/)
  await assert.rejects(open({ ports: [80] }), /port/)
  rmSync(join(home, 'limits.json'))
  await assert.rejects(open(), { reason: 'sandbox_unavailable', message: /settings that Legan made for this work are missing/ })
})

test('work with Grok Build goes through the wall, and where none opens its program never starts', UNIX, async t => {
  const { dir, start, run } = await withGrok(t)
  const opened = []
  const { runner } = start({ wall: async options => { opened.push(options); throw Object.assign(new Error('No wall in this test.'), { reason: 'sandbox_unavailable' }) } })
  const { events } = await run({ prompt: 'Hi', folder: 'one' })
  assert.deepEqual([events.at(-1).type, events.at(-1).reason, events.at(-1).error], ['failed', 'sandbox_unavailable', 'No wall in this test.'])
  assert.ok(opened[0].folder && opened[0].home && opened[0].temp)
  await runner.close()
  start({ wall: null })
  assert.equal((await run({ prompt: 'Hi', folder: 'two' })).events.at(-1).type, 'failed')
  assert.deepEqual(calls(dir, 'grok'), [])
})
