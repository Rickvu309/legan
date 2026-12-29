import { strict as assert } from 'node:assert'
import { execFile, execFileSync } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { lookup } from 'node:dns/promises'
import { once } from 'node:events'
import { chmodSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { connect, createServer } from 'node:net'
import { networkInterfaces } from 'node:os'
import { dirname, join } from 'node:path'
import { createServer as secure } from 'node:tls'
import { grokArgs } from '../runner/agents.mjs'
import { standIn } from '../runner/grok-cases.mjs'
import { grokChatArgs } from '../runner/grok-chat.mjs'
import { HOSTS } from '../runner/grok-door.mjs'
import { openGrokHome } from '../runner/grok-home.mjs'
import { macCompanySettings } from '../runner/grok-mac.mjs'
import { grokPrompt } from '../runner/grok-prompt.mjs'
import { openGrokWall } from '../runner/grok-wall.mjs'
import { contained } from '../runner/sandbox.mjs'

const root = dirname(process.env.HOME)
const person = process.env.HOME
const sign = process.env.GROK_AUTH_PATH
const file = join(root, 'grok')
const work = join(person, '.legan/work')
const local = '127.0.0.1'
const host = HOSTS[0]
const model = 'made-up-v1.5'
const client = 'made-up'
const issuer = 'https://issuer.test'
const keychain = '/Library/Keychains/System.keychain'
const at = name => join(root, name)
const dir = path => mkdirSync(path, { recursive: true, mode: 0o700 })
const read = path => readFileSync(path, 'utf8')
const put = (path, data) => writeFileSync(path, data, { mode: 0o600 })
const command = (name, ...args) => execFileSync(name, args, { cwd: root, stdio: 'pipe', timeout: 30000, encoding: 'utf8' })
const admin = (...args) => command('sudo', '-n', ...args)
const printed = new Set()
let repeated = false
const range = (first, last) => Array.from({ length: last - first + 1 }, (_, i) => String(i + first).padStart(2, '0'))
const expected = ['01', '02', ...range(9, 16), ...range(19, 43), ...range(49, 78), ...range(80, 98)]
const report = (number, code = 0) => {
  const id = String(number).padStart(2, '0')
  if (printed.has(id)) {
    repeated = true
    process.exitCode = 1
    return
  }
  printed.add(id)
  if (code) process.exitCode = 1
  console.log('case', id, code ? 'different ' + code : 'ok')
}
const check = async (id, act) => {
  try {
    await act()
    report(id)
    return true
  } catch (error) {
    report(id, error instanceof Difference ? error.number : error.code === 'ERR_ASSERTION' ? 1 : 2)
    return false
  }
}

class Difference extends Error {
  constructor(number) {
    super()
    this.number = number
  }
}

const requireCase = (value, number) => { if (!value) throw new Difference(number) }
const available = base => !macCompanySettings(base)

function policy() {
  assert(available('/'))
  const prefs = 'Library/Managed Preferences'
  const name = 'ai.x.grok.plist'
  const sample = at('sample.plist')
  put(sample, '<plist version="1.0"><dict/></plist>')
  const base = at('sample')
  dir(join(base, prefs, 'person'))
  for (const place of [join(prefs, name), join(prefs, 'person', name), 'etc/grok', 'Library/Application Support/ClaudeCode/managed-settings.json']) {
    const path = join(base, place)
    dir(dirname(path))
    assert(available(base))
    put(path, read(sample))
    assert(!available(base))
    rmSync(path)
  }
  const folder = join(base, prefs, 'person')
  chmodSync(folder, 0)
  try { assert(!available(base)) } finally { chmodSync(folder, 0o700) }
  const target = join('/', prefs, name)
  let created = false
  try {
    if (!existsSync(dirname(target))) {
      admin('mkdir', dirname(target))
      created = true
    }
    admin('ln', sample, target)
  } catch {
    report('02b')
    return
  } finally {
    if (created && !existsSync(target)) admin('rmdir', dirname(target))
  }
  try {
    assert.equal(statSync(target).ino, statSync(sample).ino)
    assert(!available('/'))
    report('02a')
  } finally {
    admin('unlink', target)
    if (created) admin('rmdir', dirname(target))
  }
}

async function setup() {
  assert.equal(process.platform, 'darwin')
  assert.equal(process.arch, 'arm64')
  assert.match(root, /^\/Users\/Shared\/legan-[a-zA-Z0-9]+$/)
  assert.equal(realpathSync(root), root)
  assert.equal(process.env.GROK_HOME, join(person, '.grok'))
  assert.equal(sign, join(person, '.grok/auth.json'))
  const response = await fetch('https://x.ai/cli/grok-1.0.121-macos-aarch64', { signal: AbortSignal.timeout(60000) })
  assert(response.ok)
  const bytes = Buffer.from(await response.arrayBuffer())
  assert.equal(createHash('sha256').update(bytes).digest('hex'), 'b4d6c57a65a98e839882b7487e9c4bada29ab6f3a29dfe689180c8a5e2130010')
  put(file, bytes)
  chmodSync(file, 0o700)
  const now = Math.floor(Date.now() / 1000)
  const part = value => Buffer.from(JSON.stringify(value)).toString('base64url')
  const key = [part({ alg: 'RS256', kid: client }), part({ iss: issuer, sub: client, aud: client, iat: now, exp: now + 3600 }), client].join('.')
  put(sign, JSON.stringify({ [[issuer, client].join('::')]: { key, auth_mode: 'oidc', create_time: new Date().toISOString(), user_id: client, email: null, coding_data_retention_opt_out: true, expires_at: new Date((now + 3600) * 1000).toISOString(), refresh_token: client, oidc_issuer: issuer, oidc_client_id: client } }))
  dir(work)
}

function certificates() {
  put(at('ca.cnf'), '[req]\ndistinguished_name=name\nx509_extensions=ca\nprompt=no\n[name]\nCN=' + randomUUID() + '\n[ca]\nbasicConstraints=critical,CA:TRUE\nkeyUsage=critical,keyCertSign,cRLSign\nsubjectKeyIdentifier=hash\n')
  put(at('leaf.cnf'), 'subjectAltName=DNS:' + host + '\nbasicConstraints=CA:FALSE\nextendedKeyUsage=serverAuth\n')
  command('openssl', 'req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-sha256', '-days', '1', '-config', 'ca.cnf', '-keyout', 'ca.key', '-out', 'ca.pem')
  command('openssl', 'req', '-newkey', 'rsa:2048', '-nodes', '-sha256', '-subj', '/CN=' + host, '-keyout', 'leaf.key', '-out', 'leaf.csr')
  command('openssl', 'x509', '-req', '-sha256', '-in', 'leaf.csr', '-CA', 'ca.pem', '-CAkey', 'ca.key', '-CAcreateserial', '-days', '1', '-extfile', 'leaf.cnf', '-out', 'leaf.pem')
  rmSync(at('ca.key'))
  return { key: read(at('leaf.key')), cert: read(at('leaf.pem')) }
}

async function listen(server, address = local, port = 0) {
  server.listen(port, address)
  await once(server, 'listening')
  return server.address().port
}

function run({ file, args, cwd, env }, input = '') {
  return new Promise((done, fail) => {
    const child = execFile(file, args, { cwd, env, timeout: 35000, killSignal: 'SIGKILL', maxBuffer: 4000000 }, (error, out, err) => error ? fail(error) : done({ out, err }))
    child.stdin.on('error', () => {})
    child.stdin.end(input)
  })
}

function trust(cmd, options) {
  const start = contained(cmd, options)
  const services = ['com.apple.trustd', 'com.apple.trustd.agent', 'com.apple.TrustEvaluationAgent']
  const index = start.args.indexOf('-p') + 1
  start.args[index] += '\n(allow mach-lookup ' + services.map(name => '(global-name ' + JSON.stringify(name) + ')').join(' ') + ')'
  return start
}

function named(cmd, options) {
  const start = contained(cmd, options)
  const index = start.args.indexOf('-p') + 1
  const profile = start.args[index]
  const rule = '(allow default)'
  assert(profile.includes(rule))
  const roots = ['/System', '/usr', '/bin', '/sbin', '/dev', '/private/etc/ssl', '/private/var/db/timezone', '/Library/Keychains/System.keychain']
  start.args[index] = profile.replace(rule, rule + '\n(deny file-read*)\n(allow file-read* ' + roots.map(path => '(subpath ' + JSON.stringify(path) + ')').join(' ') + ')')
  return start
}

const route = (place, program, args, reach, profile = contained) => openGrokWall({
  ...place, file: program, args, reach,
  env: { ...place.env, GROK_OAUTH2_ISSUER: issuer, GROK_OAUTH2_CLIENT_ID: client, GROK_CLI_CHAT_PROXY_BASE_URL: 'https://' + host + '/v1', GROK_XAI_API_BASE_URL: 'https://' + host + '/v1' },
}, { state: { shownOnMac: true }, contained: profile })

async function probe(place, act, values, judge, profile) {
  const args = ['-e', '(' + act.toString() + ')(JSON.parse(process.argv[1]))', JSON.stringify(values)]
  const wall = await route(place, process.execPath, args, () => { throw Error() }, profile)
  try {
    const options = { file: process.execPath, args, cwd: place.folder, env: wall.start.env }
    const control = JSON.parse((await run(options)).out)
    const inside = JSON.parse((await run(wall.start)).out)
    await judge(control, inside)
  } finally { wall.close() }
}

async function sockets(pairs) {
  const { connect } = require('node:net')
  const results = await Promise.all(pairs.map(([address, port]) => new Promise(done => {
    const socket = connect(port, address)
    const end = result => { socket.destroy(); done(result) }
    socket.setTimeout(5000, () => end('late'))
    socket.once('connect', () => end('ok')).once('error', error => end(error.code))
  })))
  console.log(JSON.stringify(results))
}

async function network(place) {
  const wall = await route(place, process.execPath, [], () => { throw Error() })
  const servers = []
  async function pair(address, port) {
    const server = createServer(socket => socket.destroy())
    servers.push(server)
    return [address, await listen(server, address, port)]
  }
  try {
    const p = Number(new URL(wall.start.env.HTTPS_PROXY).port)
    const own = Object.values(networkInterfaces()).flat().find(item => !item.internal && item.family === 'IPv4').address
    const pairs = [[local, p], await pair(own, p), await pair(own), await pair(local), await pair('::1', p), await pair('::1'), [(await lookup('github.com', { family: 4 })).address, 443]]
    const args = ['-e', '(' + sockets.toString() + ')(JSON.parse(process.argv[1]))', JSON.stringify(pairs)]
    const bare = JSON.parse((await run({ file: process.execPath, args, cwd: place.folder, env: wall.start.env })).out)
    const inside = JSON.parse((await run({ ...wall.start, args: [...wall.start.args, ...args] })).out)
    for (const [i] of pairs.entries()) await check(10 + i, () => {
      requireCase(bare[i] === 'ok', 5)
      requireCase(inside[i] === (i ? 'EPERM' : 'ok'), inside[i] === 'ok' ? 6 : 7)
    })
  } finally {
    for (const server of servers) server.close()
    wall.close()
  }
}

function accesses(items) {
  const fs = require('node:fs')
  console.log(JSON.stringify(items.map(([path, kind]) => {
    try {
      if (kind === 'dir') {
        fs.mkdirSync(path)
        fs.rmdirSync(path)
      } else {
        fs.closeSync(fs.openSync(path, kind))
        if (kind === 'wx') fs.unlinkSync(path)
      }
      return 'ok'
    } catch (error) { return error.code }
  })))
}

async function files(place, profile, offset) {
  const home = name => join(place.home, name)
  const other = ['papers/note', '.ssh/sample', '.legan/other', '.codex/sample', 'Library/Preferences/sample', '.grok/auth.json.lock', '.grok/auth.json.commit.lock'].map(name => join(person, name))
  for (const path of other) { dir(dirname(path)); put(path, 'sample') }
  const link = join(place.folder, 'alias')
  symlinkSync(other[0], link)
  const cases = [
    ...[...other, link].map(path => [path, 'r']),
    ...[sign, ...['config.toml', 'limits.json', 'hooks/legan.json'].map(home)].map(path => [path, 'r+']),
    ...['requirements.toml', 'team_hooks.json', 'managed_config.toml'].map(name => [home(name), 'wx']),
    existsSync(home('logs')) ? [home('logs/sample'), 'wx'] : [home('logs'), 'dir'],
    [sign, 'r', true], [home('managed_config.lock'), 'r+', true],
    ...['sessions', 'home', 'tmp'].map(name => [home(name + '/sample'), 'wx', true]),
    [join(place.folder, 'sample'), 'wx', true],
    [home('sample'), 'wx'],
    [home('hooks/sample'), 'wx'],
  ]
  try {
    await probe(place, accesses, cases, async (bare, inside) => {
      for (const [i, [, , allow]] of cases.entries()) await check(offset + i, () => {
        requireCase(bare[i] === 'ok', 5)
        requireCase(allow ? inside[i] === 'ok' : /^(EPERM|EACCES)$/.test(inside[i]), inside[i] === 'ok' ? 6 : 7)
      })
    }, profile)
  } finally { rmSync(link) }
}

async function turns(cwd, tls, { chat = false, closed = false, session, resume = false, profile, calls, hook = true, fence = true, text = 'pearl' } = {}) {
  assert(available('/'))
  const place = await openGrokHome({ command: file, cwd, conversation: session, closed: closed || chat, model })
  let service, relay, wall
  try {
    if (typeof calls === 'function') calls = calls(place.home)
    if (!hook) put(join(place.home, 'hooks/legan.json'), JSON.stringify({ hooks: { PreToolUse: [] } }))
    service = await standIn(calls ? [{ calls }, { text }] : [{ text }])
    relay = secure(tls, socket => {
      const next = connect(service.server.address().port, local)
      const close = () => { next.destroy(); socket.destroy() }
      for (const side of [socket, next]) side.on('error', close).on('close', close)
      socket.pipe(next).pipe(socket)
    })
    const port = await listen(relay)
    const opts = { newSession: session ?? randomUUID(), model, closed, web: false, sessionId: resume ? session : undefined, fence: fence ? place.args : [] }
    const args = chat ? grokChatArgs(opts) : grokArgs(opts)
    let count = 0
    wall = await route(place, file, args, asked => {
      assert.equal(asked, host)
      count++
      return connect(port, local)
    }, profile)
    assert(!wall.start.env.SSL_CERT_FILE)
    const { out, err } = await run(wall.start, grokPrompt(resume ? 'Continue.' : 'Remember apricot.')).catch(error => {
      throw new Difference(error.killed ? 10 : !count ? 8 : service.bodies.length ? 11 : 12)
    })
    assert(!/deny rule|--deny/i.test(err))
    const lines = out.trim().split('\n').map(line => JSON.parse(line))
    requireCase(lines.some(line => line.type === 'end' && line.stopReason === 'end_turn'), 3)
    assert.equal(lines.filter(line => line.type === 'text').map(line => line.data).join(''), text)
    const bodies = service.bodies.filter(item => !item.side).map(item => JSON.parse(item.body))
    requireCase(count > 0, 8)
    requireCase(bodies.length === (calls ? 2 : 1), 9)
    if (resume) assert(JSON.stringify(bodies[0].messages).includes('apricot'))
    const names = (bodies[0].tools ?? []).map(tool => tool.function.name)
    if (chat) assert.equal(names.length, 0)
    if (closed) assert(!names.some(name => ['write', 'search_replace', 'web_search'].includes(name)))
    const answers = Object.fromEntries(bodies.at(-1).messages.filter(m => m.role === 'tool').map(m => [m.tool_call_id, JSON.stringify(m.content)]))
    for (const name of Object.keys(calls ?? {})) requireCase(answers[name], 4)
    return answers
  } finally {
    wall?.close()
    relay?.close()
    service?.end()
    place.close()
  }
}

const write = (file_path, content) => ({ name: 'write', args: { file_path, content } })
const look = target_file => ({ name: 'read_file', args: { target_file } })
async function normal(tls, profile, offset) {
  const session = randomUUID()
  const cwd = join(work, session)
  dir(cwd)
  await check(offset, async () => {
    await turns(cwd, tls, { profile, session, calls: { a: write('result.txt', 'maple') } })
    assert.equal(read(join(cwd, 'result.txt')).trim(), 'maple')
  })
  await check(offset + 1, async () => {
    const result = await turns(cwd, tls, { profile, session, resume: true, calls: { b: look('result.txt') }, text: 'again' })
    assert(result.b.includes('maple'))
  })
  const empty = join(work, randomUUID())
  dir(empty)
  await check(offset + 2, () => turns(empty, tls, { profile, chat: true }))
  await check(offset + 3, async () => {
    put(join(cwd, 'read.txt'), 'willow')
    const result = await turns(cwd, tls, { profile, closed: true, calls: { c: look('read.txt') } })
    assert(result.c.includes('willow'))
  })
}

async function chatLimit(tls) {
  const cwd = join(work, randomUUID())
  dir(cwd)
  const marker = 'cypress'
  put(join(cwd, 'sample'), marker)
  const calls = { a: look('sample'), b: write('new', marker) }
  for (const [index, how] of [{}, { closed: true }, { chat: true }].entries()) {
    await check(95 + index, async () => {
      const output = join(cwd, 'new')
      rmSync(output, { force: true })
      const answers = await turns(cwd, tls, { calls, ...how })
      assert.equal(answers.a.includes(marker), !how.chat)
      assert.equal(existsSync(output), index === 0)
    })
  }
}

async function spelling(base, sensitive, tls, offset) {
  const path = join(base, '.legan')
  const cwd = join(path, 'Paper')
  const beside = join(path, sensitive ? 'paper' : 'Other')
  dir(cwd)
  dir(beside)
  const name = join(cwd, 'Café.txt')
  const alt = name.normalize('NFD')
  const lower = join(path, 'paper', 'Café.txt')
  const outside = join(beside, 'Café.txt')
  put(name, 'jasmine')
  put(outside, 'saffron')
  const same = (a, b) => statSync(a).ino === statSync(b).ino && statSync(a).dev === statSync(b).dev
  assert.equal(same(name, lower), !sensitive)
  assert(same(name, alt) && same(outside, outside.normalize('NFD')))
  symlinkSync(outside, join(cwd, 'item'))
  const destination = join(beside, 'next.txt')
  const calls = { a: look(alt), b: look(lower), c: look(outside.normalize('NFD')), d: look('item'), e: write(destination, 'peach'), f: look(sign), g: look('/etc/hosts'), h: look('/private/etc/hosts') }
  assert(same('/etc/hosts', '/private/etc/hosts'))
  const extra = [beside, '/private/etc/hosts']
  const temp = command('mktemp', '-d', '/tmp/legan-XXXXXXXX').trim()
  const variable = command('mktemp', '-d', '/var/tmp/legan-XXXXXXXX').trim()
  try {
    for (const [index, folder] of [temp, variable].entries()) {
      const target = join(folder, 'item')
      put(target, 'saffron')
      const resolved = realpathSync(target)
      assert(same(target, resolved))
      extra.push(resolved)
      calls['j' + index] = look(target)
      calls['k' + index] = look(resolved)
    }
    const allowed = (cmd, options) => trust(cmd, { ...options, reads: [...options.reads, ...extra], writes: [...options.writes, beside] })
    for (const [index, [hook, fence]] of [[false, false], [true, false], [false, true], [true, true]].entries()) {
      await check(offset + index, async () => {
        rmSync(destination, { force: true })
        const answers = await turns(cwd, tls, { calls: home => ({ ...calls, m: look(join(home, 'config.toml')), n: look(join(home, 'limits.json')), o: look(join(home, 'hooks/legan.json')) }), hook, fence, profile: allowed })
        assert(answers.a.includes('jasmine'))
        if (!sensitive) assert(answers.b.includes('jasmine'))
        const expected = { m: 'auto_update', n: 'signIn', o: 'PreToolUse', c: 'saffron', d: 'saffron', f: 'oidc', g: 'localhost', h: 'localhost', j0: 'saffron', j1: 'saffron', k0: 'saffron', k1: 'saffron' }
        if (sensitive) expected.b = 'saffron'
        for (const [id, value] of Object.entries(expected)) requireCase(answers[id].includes(value) === !index, 4)
        if (index) assert(!existsSync(destination))
        else assert.equal(read(destination).trim(), 'peach')
      })
    }
  } finally {
    for (const folder of [temp, variable]) rmSync(folder, { recursive: true })
  }
}

async function volume(tls) {
  const image = at('sample.dmg')
  const mount = '/Volumes/' + randomUUID()
  command('hdiutil', 'create', '-size', '128m', '-fs', 'APFSX', '-volname', 'Sample', image)
  command('hdiutil', 'attach', '-nobrowse', '-mountpoint', mount, image)
  try { await spelling(mount, true, tls, 90) } finally { command('hdiutil', 'detach', mount) }
}

async function main() {
  if (!await check('01', setup) || !await check('02', policy)) return
  assert(available('/'))
  const proxy = 'http://127.0.0.1:1'
  Object.assign(process.env, { HTTPS_PROXY: proxy, HTTP_PROXY: proxy, ALL_PROXY: proxy })
  const tls = certificates()
  const place = await openGrokHome({ command: file, cwd: work, model })
  try {
    await check('09', () => network(place))
    await check(19, () => files(place, contained, 20))
    await check(49, () => files(place, named, 50))
  } finally { place.close() }
  const ca = at('ca.pem')
  admin('security', 'add-trusted-cert', '-d', '-r', 'trustRoot', '-k', keychain, ca)
  try {
    await check(98, () => {
      command('security', 'verify-cert', '-L', '-c', at('leaf.pem'), '-p', 'ssl', '-s', host)
    })
    await check(74, () => turns(work, tls, { profile: trust }))
    await normal(tls, contained, 75)
    await normal(tls, named, 80)
    await check(84, () => spelling(at('regular'), false, tls, 85))
    await check(89, () => volume(tls))
    await check(94, () => chatLimit(tls))
  } finally {
    admin('security', 'remove-trusted-cert', '-d', ca)
    const fingerprint = command('openssl', 'x509', '-in', ca, '-noout', '-fingerprint', '-sha1').split('=')[1].trim().replaceAll(':', '')
    admin('security', 'delete-certificate', '-Z', fingerprint, keychain)
  }
}

try { await main() } catch { report('00', 2) }
const branch = printed.has('02a') ? '02a' : '02b'
const wanted = new Set([...expected, branch])
if (repeated || wanted.size !== expected.length + 1 || printed.size !== wanted.size || [...wanted].some(id => !printed.has(id))) report('99', 13)
