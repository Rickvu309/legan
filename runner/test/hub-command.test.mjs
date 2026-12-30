import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { randomInt } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { once } from 'node:events'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PassThrough } from 'node:stream'
import { fileURLToPath } from 'node:url'
import test, { describe } from 'node:test'
import { Unreachable } from '../api.mjs'
import { signalTo, startOfLiving } from '../family.mjs'
import { legan } from '../home.mjs'
import { hiddenBy, newAccount, readAddress, readKey, readLabel, readModels, readPerson } from '../hub-accounts.mjs'
import { GUIDE, createAsk, hubCommand, hubService } from '../hub-command.mjs'
import { newKey } from '../hub-callers.mjs'
import { newInvitation } from '../hub-invite.mjs'
import { bornAt, foundAgain, hubServiceOf, recordOf } from '../hub-service.mjs'
import { hubStore } from '../hub-store.mjs'
import { secretFiles } from '../reach.mjs'
import { tailnetOf } from '../tailscale.mjs'
import { HOURS, clockIn, ownClock, within } from './clock.mjs'
import { fakeAgent } from './fake-agents.mjs'
import { fakeBackend } from './fake-backend.mjs'
import { WIDE, eventually, pair, sleep } from './harness.mjs'
import { WITH_ME, ask, begin, bytesOf, standInProvider } from './hub-provider.mjs'
import { nodeOptions } from './node-options.mjs'
import { ciOnly } from './real-processes.mjs'

const CLI = fileURLToPath(new URL('../cli.mjs', import.meta.url))
const POSIX = { skip: process.platform === 'win32' && 'a hub runs on macOS and Linux' }
const CI_ONLY = ciOnly(POSIX)
const alive = pid => !!startOfLiving(pid)

async function earlier(t, onTerm = '{}') {
  const child = spawn(process.execPath, ['-e', `process.on("SIGTERM", () => ${onTerm}); console.log("up"); setInterval(() => {}, 1000)`], { env: { ...process.env, NODE_OPTIONS: nodeOptions(WITH_ME) } })
  t.after(() => child.kill('SIGKILL'))
  let up = false
  child.stdout.once('data', () => { up = true })
  await eventually(() => up, 'the program in the place of an earlier hub', undefined, { during: once(child, 'exit') })
  return child
}
const OTHERS = process.platform === 'linux' && existsSync('/proc/2') && process.getuid() !== 0
const KEY = 'sk-planted-provider-key-0123456789abcdef'

function status({ state = 'Running', self = {}, peers = {} } = {}) {
  const node = (id, name, address, rest) => ({ ID: id, HostName: name, DNSName: `${name}.example.ts.net.`, UserID: 1, TailscaleIPs: [address], AllowedIPs: [`${address}/32`], Online: true, ...rest })
  return {
    BackendState: state, Self: node('n1', 'desk', '127.0.0.1', self),
    Peer: Object.fromEntries(Object.entries({
      laptop: node('n2', 'laptop', '100.64.0.2'),
      phone: node('n3', 'phone', '100.64.0.3', { UserID: 2 }),
      server: node('n4', 'server', '100.64.0.4', { Tags: ['tag:ci'] }),
      gate: node('n5', 'gate', '100.64.0.5', { AllowedIPs: ['100.64.0.5/32', '192.168.7.0/24'], PrimaryRoutes: ['192.168.7.0/24'] }),
      ...peers,
    })),
  }
}

function standInTailscale(dir, value) {
  return fakeAgent(dir, 'tailscale', `
    const status = ${JSON.stringify(value)}
    const [command, ...rest] = process.argv.slice(2)
    if (command === 'status') { console.log(JSON.stringify(status)); process.exit(0) }
    const address = rest.at(-1).replace(/^\\[|\\](:\\d+)?$/g, '').replace(/^([\\d.]+):\\d+$/, '$1')
    const node = [status.Self, ...Object.values(status.Peer)].find(one => one.TailscaleIPs.includes(address))
    if (!node) { console.error('peer not found'); process.exit(1) }
    console.log(JSON.stringify({ Node: { ...node, StableID: node.ID, User: node.UserID, Addresses: node.TailscaleIPs.map(ip => ip + '/32') }, UserProfile: { ID: node.UserID } }))`)
}

async function desk(t, { hub = true, tailscale = status() } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'legan-hubcmd-'))
  const backend = await fakeBackend({ me: hub === null ? {} : { hub } })
  const home = legan(join(dir, 'home'))
  const env = { NODE_OPTIONS: nodeOptions(WITH_ME), LEGAN_HOME: home.home, LEGAN_TAILSCALE: standInTailscale(dir, tailscale) }
  const { token } = await pair(backend, home)
  const store = hubStore(home)
  const network = tailnetOf(backend.url, env.LEGAN_TAILSCALE)
  const run = async (args, { input = '' } = {}) => {
    const said = []
    const [typed, shown] = [new PassThrough(), new PassThrough()]
    shown.on('data', chunk => said.push(String(chunk).trimEnd()))
    typed.end(input)
    const code = await hubCommand(home, args, line => said.push(line), { input: typed, output: shown, network, service: hubServiceOf(home, store, { userHome: join(dir, 'person'), env: { ...process.env, ...env } }) })
    return { code, said: `${said.join('\n')}\n` }
  }
  const cli = async (args, { input = '', extra } = {}) => {
    const child = spawn(process.execPath, [CLI, 'hub', ...args], { env: { ...process.env, ...env, ...extra } })
    let said = ''
    child.stdout.on('data', chunk => { said += chunk })
    child.stderr.on('data', chunk => { said += chunk })
    child.stdin.on('error', () => {})
    child.stdin.end(input)
    const [code] = await within(3 * WIDE, once(child, 'close'), `legan hub ${args.join(' ')}`).catch(error => {
      child.kill('SIGKILL')
      throw new Error(`${error.message}. It said: ${said}`)
    })
    return { code, said }
  }
  const stopHub = async () => {
    const live = store.live()
    try {
      store.saveSettings({ on: false, port: null })
    } finally {
      if (live && live.pid > 2 && live.pid !== process.pid && (await foundAgain(live))?.sure) signalTo(live.pid, 'SIGKILL')
    }
  }
  t.after(async () => {
    try {
      await stopHub()
    } finally {
      try {
        await within(WIDE, backend.close(), 'the stand-in hub backend to close')
      } finally {
        rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 })
      }
    }
  })
  return { dir, backend, home, network, store, run, cli, token, env, port: () => store.settings().port, log: () => existsSync(join(home.home, 'hub.log')) ? readFileSync(join(home.home, 'hub.log'), 'utf8') : '' }
}

const answers = (...lines) => ({ input: `${lines.join('\n')}\n` })
const keyOf = said => /\blgh_[\w-]{43}(?![\w-])/.exec(said)?.[0]
const message = (key, model = 'any') => ({ path: '/v1/messages', headers: { 'x-api-key': key, 'content-type': 'application/json' }, body: JSON.stringify({ model }) })
const response = (key, model = 'any') => ({ path: '/v1/responses', headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' }, body: JSON.stringify({ model }) })

test('an address is https, or http on this computer, its own network or Tailscale, and never the hub itself', () => {
  const hub = { port: 20001, own: host => host === '100.64.1.2' }
  for (const [typed, kept] of [
    ['https://api.example.com', 'https://api.example.com'],
    [' https://api.example.com/v1/ ', 'https://api.example.com'],
    ['https://api.example.com/v1/messages', 'https://api.example.com'],
    ['https://example.com/api/v1', 'https://example.com/api'],
    ['https://example.com/v12', 'https://example.com/v12'],
    ['http://localhost:11434/', 'http://localhost:11434'],
    ['http://127.0.0.1:11434', 'http://127.0.0.1:11434'],
    ['http://[::1]:11434', 'http://[::1]:11434'],
    ['http://192.168.1.20:8080', 'http://192.168.1.20:8080'],
    ['http://172.31.0.4', 'http://172.31.0.4'],
    ['http://100.64.1.2:11434', 'http://100.64.1.2:11434'],
    ['http://[fd7a:115c:a1e0::5]:1', 'http://[fd7a:115c:a1e0::5]:1'],
  ]) assert.equal(readAddress(typed, { hub }), kept, typed)
  for (const [typed, why] of [
    ['', /whole address/], ['api.example.com', /whole address/], ['ftp://api.example.com', /whole address/],
    ['https://me:secret@example.com', /without a sign-in/], ['https://example.com/?key=1', /without a sign-in/], ['https://example.com/#a', /without a sign-in/],
    ['http://api.example.com', /not encrypted/], ['http://8.8.8.8', /not encrypted/], ['http://0.0.0.0:80', /not encrypted/], ['http://172.32.0.1', /not encrypted/], ['http://169.254.169.254', /not encrypted/], ['http://127.0.0.1.example.com', /not encrypted/],
    ['http://[::ffff:100.64.1.2]:20001', /short form/], ['http://100.64.1.2:20001', /address of this hub/], ['https://100.64.1.2:20001/v1', /address of this hub/],
  ]) assert.throws(() => readAddress(typed, { hub }), error => why.test(error.message) && !error.message.includes('secret'), typed)
})

test('a name, a list of models and a key are read as a person types them', () => {
  const taken = [{ label: 'Work' }]
  assert.equal(readLabel('  Local one ', taken), 'Local one')
  for (const bad of ['', ' ', 'WORK', 'a\u0007b', 'x'.repeat(61)]) assert.throws(() => readLabel(bad, taken))
  assert.equal(readModels(' '), null)
  assert.deepEqual(readModels('qwen3:30b, org/model , qwen3:30b'), ['qwen3:30b', 'org/model'])
  assert.throws(() => readModels('two words'))
  assert.equal(readKey(`${KEY} `), KEY)
  assert.equal(readKey('k'.repeat(8)), 'k'.repeat(8))
  assert.throws(() => readKey('k'.repeat(7)), { message: 'That key is too short: Legan needs at least 8 characters to keep it out of what it shows. Copy it again.' })
  for (const bad of ['', 'two words', 'sk-é', `sk-1\nsk-2`]) assert.throws(() => readKey(bad), error => !error.message.includes('sk-'))
  const account = (label, form, models) => newAccount({ kind: 'local', label, form, address: 'http://localhost', models })
  const [every, some, other] = [account('every', 'anthropic', null), account('some', 'anthropic', ['a']), account('other', 'responses', null)]
  assert.equal(hiddenBy([every, some, other], some)?.label, 'every')
  assert.equal(hiddenBy([every, some, other], other), null)
  assert.equal(hiddenBy([some, every], every), null)
})

test('a name that can’t be kept is told what is wrong with it', () => {
  for (const [name, message] of [
    [' ', 'Type a name.'],
    ['x'.repeat(61), 'Use at most 60 characters for the name.'],
    ['two\nlines', 'Type the name on one line, without tabs.'],
    ['a\tb', 'Type the name on one line, without tabs.'],
    ['Nhà 👨\u200d👩\u200d👧', 'This name contains an invisible character, such as the one that joins some emoji or letters. Legan can’t keep it. Choose a name without it.'],
    ['می\u200cخواهم', 'This name contains an invisible character, such as the one that joins some emoji or letters. Legan can’t keep it. Choose a name without it.'],
  ]) for (const read of [text => readLabel(text, []), text => readPerson(text)]) assert.throws(() => read(name), { message }, JSON.stringify(name))
  for (const name of ['Nhà của Mai 👋', 'x'.repeat(60)]) assert.deepEqual([readLabel(name, []), readPerson(name)], [name, name])
})

test('the key is asked for without showing it, and Ctrl-C leaves everything as it was', async () => {
  const terminal = () => Object.assign(new PassThrough(), { isTTY: true, setRawMode() {} })
  const input = terminal()
  const output = new PassThrough()
  let shown = ''
  output.on('data', chunk => { shown += chunk })
  const questions = createAsk(input, output)
  const name = questions.ask('Name:', text => readLabel(text, []))
  input.write('Work\r')
  assert.equal(await name, 'Work')
  assert.match(shown, /Name: .*Work/s)
  const key = questions.ask('Key:', readKey, { secret: true })
  for (const letter of `${KEY.slice(0, 5)}é${KEY.slice(5)}`) input.write(letter)
  input.write('\r')
  await eventually(() => /not a key/.test(shown), 'the question again')
  input.write(`${KEY}\r`)
  assert.equal(await key, KEY)
  assert.match(shown, /Key:/)
  assert.ok(!shown.includes('sk-') && !shown.includes(KEY.slice(-8)))
  const cut = questions.ask('Again:', readKey, { secret: true })
  input.write('\u0003')
  await assert.rejects(cut, /Nothing was changed/)
  questions.close()
})

test('a key that was pasted ahead of its question is never shown and never taken, and neither is a second line', async t => {
  const terminal = () => Object.assign(new PassThrough(), { isTTY: true, setRawMode() {} })
  for (const [pasted, title] of [[`\r${KEY}\r`, 'a line'], [`\r${KEY}`, 'a line without its end'], [`\r\none\r\n${KEY}\r\nthree`, 'several lines']]) {
    await t.test(title, async () => {
      const [input, output] = [terminal(), new PassThrough()]
      let shown = ''
      output.on('data', chunk => { shown += chunk })
      const questions = createAsk(input, output)
      const models = questions.ask('Models:', readModels)
      input.write(pasted)
      assert.equal(await models, null)
      const key = questions.ask('Key:', readKey, { secret: true })
      await eventually(() => /Key:/.test(shown), 'the question')
      assert.match(shown, /one answer at a time/i)
      input.write('typed-after\u001b[D\u001b[A\u000c\r')
      assert.equal(await key, 'typed-after')
      const name = questions.ask('Name:', text => text)
      input.write('Work\r')
      assert.equal(await name, 'Work')
      questions.close()
      assert.ok(!shown.includes(KEY.slice(0, 9)) && !shown.includes('typed-after') && !shown.includes('three'), JSON.stringify(shown))
    })
  }
})

test('a key and a local model are added, listed, switched off and removed, and each serves only its own form', POSIX, async t => {
  const here = await desk(t)
  const [paid, local] = [await standInProvider(t, (_, res) => res.end('{"from":"paid"}')), await standInProvider(t, (_, res) => res.end('{"from":"local"}'))]
  assert.equal((await here.run(['on'])).code, 0)
  const added = await here.run(['add', 'key'], answers('Paid', '1', '', `${paid.address}/v1/`, '', KEY))
  assert.equal(added.code, 0, added.said)
  assert.match(added.said, /Added “Paid”.*every model.*Anthropic’s form/)
  assert.ok(!added.said.includes(KEY))
  assert.equal((await here.run(['add', 'local'], answers('Home model', '2', 'yes', local.address, 'qwen3:30b'))).code, 0)
  const [first, second] = here.store.accounts()
  assert.deepEqual([first.kind, first.form, first.address, first.key, first.models, first.on], ['key', 'anthropic', paid.address, KEY, null, true])
  assert.deepEqual([second.kind, second.form, second.address, second.key, second.models], ['local', 'responses', local.address, null, ['qwen3:30b']])

  const { said } = await here.run(['list'])
  assert.match(said, /Paid  \(key, on\)\n.*Anthropic’s form, every model\n  Home model  \(local model, on\)\n.*Responses form and OpenAI’s chat form, qwen3:30b/)
  assert.ok(!said.includes(KEY))

  const key = keyOf((await here.run(['allow', 'desk'])).said)
  assert.match(String((await ask(here.port(), message(key))).body), /paid/)
  assert.match(String((await ask(here.port(), response(key, 'qwen3:30b'))).body), /local/)
  assert.equal((await ask(here.port(), response(key, 'another'))).status, 403)
  assert.deepEqual([paid.requests.map(one => one.path), local.requests.map(one => one.path)], [['/v1/messages'], ['/v1/responses']])
  assert.equal(paid.requests[0].headers['x-api-key'], KEY)
  assert.match((await here.run(['list'])).said, /desk {2}\((?:last used it|has not used it yet)/)

  assert.match((await here.run(['switch', 'home', 'model', 'off'])).said, /“Home model” is off/)
  assert.equal((await ask(here.port(), response(key, 'qwen3:30b'))).status, 403)
  assert.equal((await here.run(['switch', 'Home model', 'on'])).code, 0)
  assert.equal((await ask(here.port(), response(key, 'qwen3:30b'))).status, 200)
  assert.match((await here.run(['remove', 'Paid'])).said, /deleted its key from this computer/)
  assert.ok(!readFileSync(join(here.store.folder, 'accounts.json'), 'utf8').includes(KEY))
  assert.equal((await ask(here.port(), message(key))).status, 403)
  assert.match((await here.run(['remove', 'Paid'])).said, /no account named “Paid”. It has: Home model/)
})

test('a local model is added only with its name, for both forms, and a key may still serve every model', POSIX, async t => {
  const here = await desk(t)
  for (const form of ['1', '2']) {
    const unnamed = await here.run(['add', 'local'], answers('Home', form, '', 'http://localhost:1', ' , '))
    assert.equal(unnamed.code, 1)
    assert.match(unnamed.said, /Type the name of the model/)
    assert.equal((await here.run(['add', 'local'], answers(`Home ${form}`, form, '', 'http://localhost:1', 'org/qwen3:30b, small'))).code, 0)
  }
  const unknown = await here.run(['add', 'local'], answers('Home', '1', '', 'http://localhost:1', '@cf/x'))
  assert.deepEqual([unknown.code, unknown.said.includes('That isn’t a model name that Legan can use.')], [1, true])
  assert.equal((await here.run(['add', 'key'], answers('Paid', '1', '', '', '', KEY))).code, 0)
  assert.deepEqual(here.store.accounts().map(one => one.models), [['org/qwen3:30b', 'small'], ['org/qwen3:30b', 'small'], null])
})

test('in a terminal the name of a local model is asked for until there is one', POSIX, async t => {
  const here = await desk(t)
  const input = Object.assign(new PassThrough(), { isTTY: true, setRawMode() {} })
  const output = new PassThrough()
  let shown = ''
  output.on('data', chunk => { shown += chunk })
  const adding = hubCommand(here.home, ['add', 'local'], line => { shown += `${line}\n` }, { input, output, network: here.network })
  for (const [question, typed] of [['Name for this account:', 'Home'], ['1, 2 or 3:', '1'], ['chat form too', ''], ['11434:', 'http://localhost:1'], ['Name of the model', ''], ['writes it', 'qwen3:30b']]) {
    await eventually(() => shown.includes(question), question)
    input.write(`${typed}\r`)
  }
  assert.equal(await adding, 0, shown)
  assert.deepEqual(here.store.accounts().map(one => one.models), [['qwen3:30b']])
})

test('a key never comes from the command or the environment, and a wrong answer adds nothing', POSIX, async t => {
  const here = await desk(t)
  const typed = await here.cli(['add', 'key', KEY])
  assert.equal(typed.code, 1)
  assert.match(typed.said, /Nothing was added/)
  assert.ok(!typed.said.includes(KEY))
  const kept = await here.cli(['add', 'key'], { ...answers('Paid', '1', '', '', ''), extra: { ANTHROPIC_API_KEY: KEY, OPENAI_API_KEY: KEY, LEGAN_HUB_KEY: KEY } })
  assert.equal(kept.code, 1)
  assert.match(kept.said, /Nothing was changed/)
  const wrong = await here.run(['add', 'local'], answers('Far', '1', '', 'http://api.example.com', 'any'))
  assert.equal(wrong.code, 1)
  assert.match(wrong.said, /not encrypted/)
  assert.deepEqual(here.store.accounts(), [])
  here.store.saveAccounts([])
  writeFileSync(join(here.store.folder, 'accounts.json'), `{"accounts":[{"key":"${KEY}"`)
  const broken = await here.run(['add', 'local'], answers('Near', '1', '', 'http://localhost:1', 'any'))
  assert.equal(broken.code, 1)
  assert.ok(!broken.said.includes('sk-'), broken.said)
  assert.match(readFileSync(join(here.store.folder, 'accounts.json'), 'utf8'), /sk-planted/)
})

test('each reason that keeps a hub off has its own sentence', POSIX, async t => {
  const refused = async (here, options, words) => {
    const said = []
    assert.equal(await hubCommand(here.home, ['on'], line => said.push(line), { service: { start: () => assert.fail('the hub started') }, ...options }), 1)
    assert.match(said.join('\n'), words)
    assert.equal(here.store.settings().on, false)
  }
  const network = { address: async () => null, allowed: () => false, held: () => false }
  const closed = await desk(t, { hub: null })
  await refused(closed, {}, /not open for this workspace yet/)
  await refused(await desk(t, { hub: 'yes' }), {}, /not open for this workspace yet/)
  await refused(closed, { api: { me: async () => ({ hub: true }) }, network }, /Tailscale isn’t running/)
  await refused(closed, { api: { me: async () => { throw new Unreachable('down') } } }, /Couldn’t reach Legan/)
  await refused(closed, { platform: 'win32' }, /can use a hub, but it can’t be one/)
  closed.home.writeConfig({})
  await refused(closed, {}, /not connected to Legan yet/)
  const said = []
  for (const command of ['off', 'status', 'service', 'list']) assert.equal(await hubCommand(closed.home, [command], line => said.push(line), { platform: 'win32' }), 1)
  assert.equal(new Set(said).size, 1)
})

test('two terminals that turn the hub on at once keep one port', POSIX, async t => {
  const here = await desk(t)
  const ports = []
  const start = () => { ports.push(here.port()) }
  let together
  const all = new Promise(ok => { together = ok })
  let arrived = 0
  const network = { async address() { if (++arrived === 3) together(); await all; return '127.0.0.1' } }
  const on = () => hubCommand(here.home, ['on'], () => {}, { network, service: { canTurnOn() {}, start }, startMs: 0 })
  await Promise.all([on(), on(), on()])
  assert.equal(ports.length, 3)
  assert.equal(new Set(ports).size, 1)
})

test('a hub whose start the computer doesn’t say isn’t written down or started, and the person hears why', POSIX, async t => {
  const here = await desk(t)
  const myRecord = async () => { throw new Error('no start') }
  const said = []
  const service = { canTurnOn: () => assert.fail('nothing is changed'), start: () => assert.fail('nothing is started') }
  assert.equal(await within(5000, hubCommand(here.home, ['on'], line => said.push(line), { network: here.network, service, myRecord }), 'on'), 1)
  assert.match(said.join('\n'), /^This computer doesn’t say when a program on it started.* Nothing was changed\. Restart this computer, then run: .*hub on$/)
  assert.equal(here.store.settings().on, false)

  here.store.saveSettings({ on: true, port: 20_000 + randomInt(10_000) })
  const earlier = { pid: 99_999_999, started: 1000, start: 'made-up', address: null, before: [] }
  here.store.setLive(earlier)
  const lines = []
  assert.equal(await within(5000, hubService({ home: here.home, store: here.store, network: here.network, log: line => lines.push(line), myRecord }), 'the hub'), 1)
  assert.deepEqual([lines.length, /doesn’t say when this hub started/.test(lines[0])], [1, true], lines.join('\n'))
  assert.deepEqual(here.store.live(), earlier)
})

async function turnedOn(t, { address = `127.0.0.1:${20_000 + randomInt(10_000)}`, current = () => true, record, againMs = 100 } = {}) {
  const here = await desk(t)
  here.store.saveSettings({ on: true, port: 20_000 + randomInt(10_000) })
  here.store.setLive({ ...record ?? await recordOf(process.pid), address })
  let starts = 0
  const service = { canTurnOn() {}, current, start() { starts++ }, lasts: () => '' }
  const [said, asked] = [[], []]
  const [input, output] = [new PassThrough(), new PassThrough()]
  output.on('data', chunk => asked.push(String(chunk)))
  const code = await within(15_000, hubCommand(here.home, ['on'], line => said.push(line), { input, output, network: here.network, service, startMs: 300, againMs }), 'on')
  return { code, starts, said: said.join('\n'), asked: () => asked.join(''), log: join(here.home.home, 'hub.log') }
}

async function door(t, host = '127.0.0.1') {
  const server = createServer()
  await new Promise(ok => server.listen(0, host, ok))
  t.after(() => server.close())
  return server
}

test('a hub that is started again says which look found it missing', POSIX, async t => {
  const gone = await turnedOn(t, { record: { pid: 99_999_999, started: 1000, start: 'made-up' } })
  assert.deepEqual([gone.starts, /it isn’t running\. Legan starts it again/.test(gone.said)], [1, true], gone.said)
  await sleep(50)
  assert.deepEqual([gone.said.includes(`isn’t listening yet. The reason is in ${gone.log}. Check it again`), gone.said.includes('[object'), gone.asked()], [true, false, ''], gone.said)
  const silent = await turnedOn(t)
  assert.deepEqual([silent.starts, /it doesn’t answer\. Legan starts it again/.test(silent.said)], [1, true], silent.said)
  const { port } = (await door(t)).address()
  const changed = await turnedOn(t, { address: `127.0.0.1:${port}`, current: () => false })
  assert.deepEqual([changed.starts, /background service of the hub has stopped or changed\. Legan starts it again/.test(changed.said)], [1, true], changed.said)
})

test('a hub that runs is not started again because one look failed', POSIX, async t => {
  const late = await door(t)
  const { port } = late.address()
  await new Promise(ok => late.close(ok))
  const opens = setTimeout(() => late.listen(port, '127.0.0.1'), 700)
  t.after(() => clearTimeout(opens))
  const slow = await turnedOn(t, { address: `127.0.0.1:${port}`, againMs: 10_000 })
  assert.deepEqual([slow.code, slow.starts, slow.said.startsWith('The hub is already on')], [0, 0, true], slow.said)
  let asked = 0
  const twice = await turnedOn(t, { address: `127.0.0.1:${port}`, current: () => ++asked > 1 })
  assert.deepEqual([twice.code, twice.starts, twice.said.startsWith('The hub is already on')], [0, 0, true], twice.said)
})

test('turning the hub on twice is one hub, and a file left by a crash fools nobody', POSIX, async t => {
  const here = await desk(t)
  const [one, two] = await Promise.all([here.cli(['on']), here.cli(['on'])])
  assert.deepEqual([one.code, two.code], [0, 0], one.said + two.said)
  const begun = [one, two].filter(({ said }) => !/already on/.test(said)).length
  assert.ok(begun >= 1, one.said + two.said)
  await eventually(() => (here.log().match(/The hub has stopped/g) ?? []).length === begun - 1 && here.store.live()?.address, 'every hub but one to leave')
  const { pid } = here.store.live()
  assert.ok(alive(pid))
  assert.match((await here.run(['on'])).said, /already on, at http:\/\/127\.0\.0\.1:\d+/)
  assert.equal(here.store.live().pid, pid)
  assert.match((await here.run(['status'])).said, /The hub is on, at .* isn’t installed/)

  process.kill(pid, 'SIGKILL')
  await eventually(() => !alive(pid), 'the hub to die')
  writeFileSync(join(here.store.folder, 'live.json'), JSON.stringify({ pid: process.pid, started: 1000, address: `127.0.0.1:${here.port()}` }))
  const crashed = await here.run(['status'])
  assert.equal(crashed.code, 1)
  assert.match(crashed.said, /turned on, but it isn’t running/)
  const port = here.port()
  assert.equal((await here.run(['on'])).code, 0)
  await eventually(() => here.store.live().pid !== process.pid, 'the new hub to name itself')
  assert.equal(here.port(), port)
  const left = here.store.live()
  const next = here.cli(['service'])
  await eventually(() => {
    const now = here.store.live()
    return now?.address && now.pid !== left.pid
  }, 'the new hub to take the place of the one left behind')
  assert.ok(!alive(left.pid))
  assert.match((await here.run(['off'])).said, /The hub is off/)
  assert.equal((await next).code, 0)
})

test('pairing with another account stops a running hub first, lets an open answer finish, and leaves nothing of it', POSIX, async t => {
  const here = await desk(t)
  const held = Promise.withResolvers()
  const provider = await standInProvider(t, async (_, res) => { await held.promise; res.end('{"done":true}') })
  await here.run(['add', 'local'], answers('Home', '1', '', provider.address, 'any'))
  assert.equal((await here.run(['on'])).code, 0)
  const key = keyOf((await here.run(['allow', 'desk'])).said)
  const { pid } = here.store.live()
  const port = here.port()
  const open = ask(port, message(key))
  await eventually(() => provider.requests.length === 1, 'the open request')
  here.backend.behave({ sameAccount: false })
  const child = spawn(process.execPath, [CLI, 'pair', here.backend.pairingCode(), '--server', here.backend.url, '--name', 'Again'], { env: { ...process.env, ...here.env } })
  let said = ''
  for (const stream of [child.stdout, child.stderr]) stream.on('data', chunk => { said += chunk })
  t.after(() => child.kill('SIGKILL'))
  const closed = once(child, 'close')
  await eventually(() => /up to 30 seconds/.test(said), 'the words about open answers')
  await eventually(() => /takes no new requests/.test(here.log()), 'the hub to stop')
  assert.equal(here.home.readConfig().token, here.token)
  held.resolve()
  assert.deepEqual(JSON.parse((await open).body), { done: true })
  assert.equal((await within(3 * WIDE, closed, 'the pairing'))[0], 0, said)
  assert.equal(alive(pid), false)
  assert.notEqual(here.home.readConfig().token, here.token)
  assert.match(said, /deleted the hub on this computer/)
  assert.deepEqual(['hub', 'hub.log'].filter(name => existsSync(join(here.home.home, name))), [])
  await assert.rejects(ask(port, message(key)))
})

async function pairingHeld(t, prepare = () => {}) {
  const here = await desk(t)
  const held = Promise.withResolvers()
  t.after(() => held.resolve())
  const provider = await standInProvider(t, async (_, res) => { await held.promise; res.end('{"done":true}') })
  await here.run(['add', 'local'], answers('Home', '1', '', provider.address, 'any'))
  assert.equal((await here.run(['on'])).code, 0)
  const key = keyOf((await here.run(['allow', 'desk'])).said)
  const open = ask(here.port(), message(key))
  await eventually(() => provider.requests.length === 1, 'the open request')
  here.backend.behave({ sameAccount: false })
  prepare(here)
  const before = here.home.readConfig()
  const answer = here.backend.holdForget()
  t.after(answer)
  const child = spawn(process.execPath, [CLI, 'pair', here.backend.pairingCode(), '--server', here.backend.url, '--name', 'Again'], { env: { ...process.env, ...here.env } })
  let said = ''
  for (const stream of [child.stdout, child.stderr]) stream.on('data', chunk => { said += chunk })
  t.after(() => child.kill('SIGKILL'))
  const ended = once(child, 'exit')
  const closed = once(child, 'close')
  await eventually(() => /up to 30 seconds/.test(said), 'the words about open answers')
  return {
    here, child, answer, finish: held.resolve,
    said: () => said,
    asked: () => eventually(() => here.backend.log.some(({ route }) => route === 'DELETE /api/runner/me'), 'the new connection to be taken back', undefined, { during: ended }),
    end: async () => { await within(3 * WIDE, closed, 'the end of the pairing'); return ended },
    async nothingDeleted() {
      assert.deepEqual(here.home.readConfig(), before)
      assert.equal(here.store.accounts().length, 1)
      held.resolve()
      assert.deepEqual(JSON.parse((await open).body), { done: true })
    },
  }
}
const goneFromAll = ({ backend }) => assert.deepEqual([...backend.machines.values()].map(({ revoked }) => revoked), [true, true])

for (const ending of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
  test(`pairing that the person ends (${ending}), once or more often, leaves no computer in the new account, and deletes nothing`, POSIX, async t => {
    const { here, child, answer, said, asked, end, nothingDeleted } = await pairingHeld(t)
    child.kill(ending)
    await asked()
    for (const again of [ending, ending, 'SIGINT']) {
      child.kill(again)
      await sleep(50)
    }
    answer()
    assert.deepEqual(await end(), [1, null], said())
    assert.match(said(), /Stopped\. This computer is not connected to the new account\. Everything is still on this computer, but the Legan account it was connected to before no longer lists it\./)
    assert.doesNotMatch(said(), /may already list|Connected this computer/)
    goneFromAll(here)
    await nothingDeleted()
  })
}

test('pairing that the person ends keeps the hub’s teammates, their limits and open codes as they were, also when the hub has stopped by then', POSIX, async t => {
  const LISTS = ['guests.json', 'limits.json', 'invites.json', 'forgotten.json', 'callers.json']
  const lists = ({ store }) => LISTS.map(name => readFileSync(join(store.folder, name), 'utf8'))
  let were, pid
  const { here, child, answer, finish, asked, end, nothingDeleted } = await pairingHeld(t, here => {
    here.store.saveGuests([{ id: 'guest_1', name: 'Bo', hash: 'c'.repeat(64), device: { id: 'n3', user: '8' }, invite: 'invite_1' }])
    here.store.saveInvitations([newInvitation({ name: 'An', address: '100.64.0.1:4200' }).invitation])
    here.store.saveLimit('guest_1', { tokens: { max: 1000, per: 'day' }, requests: 2 })
    here.store.mark(['guest_2'])
    were = lists(here)
    pid = here.store.live().pid
  })
  child.kill('SIGINT')
  await asked()
  finish()
  await eventually(() => !alive(pid), 'the hub to stop')
  await sleep(300)
  answer()
  assert.deepEqual(await end(), [1, null])
  assert.deepEqual(lists(here), were)
  await nothingDeleted()
})

test('pairing that ends with its terminal takes the new connection back too', POSIX, async t => {
  const { here, child, answer, asked, end, nothingDeleted } = await pairingHeld(t)
  child.stdout.destroy()
  child.stderr.destroy()
  child.kill('SIGHUP')
  await asked()
  child.kill('SIGHUP')
  await sleep(50)
  answer()
  assert.deepEqual(await end(), [1, null])
  goneFromAll(here)
  await nothingDeleted()
})

test('pairing that the person ends waits a short time for Legan, and says when the computer may still be listed', POSIX, async t => {
  const { child, said, asked, end, nothingDeleted } = await pairingHeld(t)
  child.kill('SIGINT')
  await asked()
  const from = performance.now()
  assert.deepEqual(await end(), [1, null], said())
  assert.ok(performance.now() - from < 20_000)
  assert.match(said(), /Stopped\. This computer is not connected to the new account\..*\nLegan may already list this computer in the new account\. Remove it there \(Router\)\./)
  await nothingDeleted()
})

test('a number and a port that others have now are not a hub', CI_ONLY, async t => {
  const here = await desk(t)
  const other = createServer().listen(0, '127.0.0.1')
  t.after(() => other.close())
  await once(other, 'listening')
  const { port } = other.address()
  const stale = { pid: process.ppid, started: 1000, address: `127.0.0.1:${port}` }
  here.store.saveSettings({ on: true, port })
  here.store.setLive(stale)
  assert.match((await here.run(['status'])).said, /isn’t running/)
  assert.match((await here.run(['allow', 'laptop'])).said, /isn’t running/)
  const lines = []
  let ended = null
  const network = { ...tailnetOf(here.backend.url, here.env.LEGAN_TAILSCALE) }
  const hub = hubService({ home: here.home, store: here.store, network, log: line => lines.push(line), lookMs: 10 }).then(code => { ended = code; return code })
  await eventually(() => lines.some(line => /another program uses/.test(line)), 'the hub to find its port taken')
  here.store.setLive(stale)
  await sleep(200)
  assert.equal(ended, null)
  const from = Date.now()
  assert.equal((await here.run(['off'])).code, 0)
  assert.ok(Date.now() - from < 5000)
  await hub
  assert.equal(ended, 0)
})

test('a hub that waits for Tailscale is one hub that on, status and off know', POSIX, async t => {
  const here = await desk(t, { tailscale: status({ state: 'Stopped' }) })
  here.store.saveSettings({ on: true, port: 20_000 + randomInt(10_000) })
  const hub = here.cli(['service'])
  await eventually(() => here.store.live(), 'the hub to write itself down')
  const { pid, address } = here.store.live()
  assert.equal(address, null)
  await eventually(() => /waiting for Tailscale/.test(here.log()), 'the hub to wait')
  for (const command of [['status'], ['on']]) {
    const { code, said } = await here.run(command)
    assert.deepEqual([code, /waits for Tailscale/.test(said)], [1, true], `${command}: ${said}`)
  }
  assert.equal(here.store.live().pid, pid)
  assert.equal((await here.run(['off'])).code, 0)
  assert.ok(!alive(pid))
  assert.equal((await hub).code, 0)
  assert.equal(here.store.live(), null)
})

test('a hub that is stopped while it still waits for the one before it leaves cleanly and never opens its door', POSIX, async t => {
  const here = await desk(t)
  here.store.saveSettings({ on: true, port: 20_000 + randomInt(10_000) })
  const slow = await earlier(t, 'setTimeout(() => process.exit(), 1500)')
  here.store.setLive({ pid: slow.pid, started: await bornAt(slow.pid), address: null })
  const hub = here.cli(['service'])
  await eventually(() => here.store.live().pid !== slow.pid, 'the new hub to write itself down')
  process.kill(here.store.live().pid, 'SIGTERM')
  assert.equal((await hub).code, 0)
  assert.equal(here.store.live(), null)
  assert.doesNotMatch(here.log(), /hub: on, at/)
})

test('a hub opens only when all the ones before it are gone', POSIX, async t => {
  const here = await desk(t)
  here.store.saveSettings({ on: true, port: 20_000 + randomInt(10_000) })
  const slow = await earlier(t)
  here.store.setLive({ ...await recordOf(slow.pid), address: null })
  for (let last = slow.pid, round = 0; round < 2; round++) {
    const hub = here.cli(['service'])
    await eventually(() => here.store.live().pid !== last, 'the next hub to write itself down')
    last = here.store.live().pid
    process.kill(last, 'SIGKILL')
    await hub
    assert.ok(alive(slow.pid))
    assert.ok(here.store.leftBehind().some(({ pid }) => pid === slow.pid))
  }
  const hub = here.cli(['service'])
  await sleep(1500)
  assert.doesNotMatch(here.log(), /hub: on, at/)
  slow.kill('SIGKILL')
  await eventually(() => /hub: on, at/.test(here.log()), 'the hub to start')
  assert.match((await here.run(['off'])).said, /The hub is off/)
  assert.equal((await hub).code, 0)
})

test('two hubs that wait for the same one before them start one after the other', POSIX, async t => {
  const here = await desk(t)
  here.store.saveSettings({ on: true, port: 20_000 + randomInt(10_000) })
  const slow = await earlier(t)
  here.store.setLive({ ...await recordOf(slow.pid), address: null })
  const hubs = [here.cli(['service']), here.cli(['service'])]
  await sleep(2000)
  slow.kill('SIGKILL')
  await eventually(() => /The hub has stopped/.test(here.log()) && here.store.live()?.address, 'one of them to leave')
  assert.doesNotMatch(here.log(), /another program uses/)
  assert.match((await here.run(['off'])).said, /The hub is off/)
  assert.deepEqual((await Promise.all(hubs)).map(({ code }) => code), [0, 0])
})

test('on and off change nothing when the service can’t be changed', POSIX, async t => {
  const here = await desk(t)
  const refuse = async () => { throw new Error('nothing was changed') }
  const service = { canTurnOn: refuse, canTurnOff: refuse, start: refuse, remove: refuse }
  const say = command => hubCommand(here.home, [command], () => {}, { network: { address: async () => '127.0.0.1' }, service })
  assert.equal(await say('on'), 1)
  assert.equal(existsSync(join(here.store.folder, 'hub.json')), false)
  here.store.saveSettings({ on: true, port: 20_001 })
  assert.equal(await say('off'), 1)
  assert.equal(here.store.settings().on, true)
})

describe('one hub at a time, side by side', { concurrency: 2 }, () => {
  for (const [name, seconds] of [['ahead', HOURS], ['back', -HOURS]]) {
    test(`one hub works at a time, whatever the clock does (${name})`, POSIX, async t => {
      const here = await desk(t)
      const clock = join(here.dir, 'clock')
      const setClock = to => writeFileSync(clock, String(to))
      Object.assign(here.env, { NODE_OPTIONS: nodeOptions(WITH_ME, clockIn(clock)) })
      const held = Promise.withResolvers()
      const provider = await standInProvider(t, async (_, res) => { await held.promise; res.end('{"done":true}') })
      await here.run(['add', 'local'], answers('Home', '1', '', provider.address, 'any'))
      assert.equal((await here.cli(['on'])).code, 0)
      const key = keyOf((await here.cli(['allow', 'desk'])).said)
      const left = here.store.live()
      setClock(seconds)
      assert.match((await here.cli(['status'])).said, /The hub is on, at/)
      const open = ask(here.port(), message(key))
      await eventually(() => provider.requests.length === 1, 'the open request')
      const next = here.cli(['service'])
      await eventually(() => /finishes the open ones/.test(here.log()), 'the first hub to be asked to end')
      await sleep(500)
      setClock(0)
      await sleep(5500)
      assert.ok(alive(left.pid))
      assert.equal(here.log().match(/hub: on, at/g).length, 1)
      held.resolve()
      assert.deepEqual(JSON.parse((await open).body), { done: true })
      await eventually(() => {
        const now = here.store.live()
        return now?.address && now.pid !== left.pid
      }, 'the next hub')
      assert.ok(!alive(left.pid))
      const { pid } = here.store.live()
      setClock(seconds)
      assert.match((await here.cli(['status'])).said, /The hub is on, at/)
      assert.match((await here.cli(['off'])).said, /The hub is off/)
      assert.ok(!alive(pid))
      assert.equal((await next).code, 0)
    })
  }
})

for (const [name, seconds] of [['ahead', HOURS], ['back', -HOURS]]) {
  test(`off waits as long as it says, whatever the clock does (${name})`, CI_ONLY, async t => {
    const here = await desk(t)
    const setClock = ownClock(t)
    const provider = await standInProvider(t, async (_, res) => { await sleep(1500); res.end('{"done":true}') })
    await here.run(['add', 'local'], answers('Home', '1', '', provider.address, 'any'))
    assert.equal((await here.run(['on'])).code, 0)
    const key = keyOf((await here.run(['allow', 'desk'])).said)
    const open = ask(here.port(), message(key))
    await eventually(() => provider.requests.length === 1, 'the open request')
    setTimeout(() => setClock(seconds), 300)
    assert.match((await within(10_000, here.run(['off']), 'off')).said, /The hub is off/)
    assert.deepEqual(JSON.parse((await open).body), { done: true })
    setClock(0)
    if (!OTHERS) return
    here.store.setLive({ ...await recordOf(2), address: null })
    const service = { canTurnOff() {}, remove() {} }
    const from = performance.now()
    setTimeout(() => setClock(seconds), 300)
    assert.equal(await within(10_000, hubCommand(here.home, ['off'], () => {}, { network: here.network, service, finishMs: -4000 }), 'off'), 1)
    assert.ok(performance.now() - from >= 1000)
  })

  test(`a hub moves to a new version when it said it would, whatever the clock does (${name})`, POSIX, async t => {
    const setClock = ownClock(t)
    const patient = await updating(t, { finishMs: 5000, patienceMs: 60_000 })
    const first = await patient.open()
    patient.point('1.0.1')
    await eventually(() => patient.lines.some(line => /1\.0\.1 is here/.test(line)), 'the hub to see the new version')
    setClock(seconds)
    await sleep(300)
    assert.ok(!patient.lines.some(line => /moves to Legan runner/.test(line)))
    patient.finisher()()
    assert.equal(await first.whole, 'first last')
    await within(WIDE, patient.done, 'the hub to finish moving versions')
    setClock(0)
    const hasty = await updating(t, { finishMs: 5000, patienceMs: 500 })
    const second = await hasty.open()
    hasty.point('1.0.1')
    await eventually(() => hasty.lines.some(line => /1\.0\.1 is here/.test(line)), 'the hub to see the new version')
    setClock(seconds)
    await eventually(() => hasty.lines.some(line => /moves to Legan runner/.test(line)), 'the hub to lose its patience', 5000)
    hasty.finisher()()
    assert.equal(await second.whole, 'first last')
    await within(WIDE, hasty.done, 'the hub to finish moving versions')
  })
}

test('a hub that can’t be ended keeps the next one from starting, and status says so', ciOnly({ skip: !OTHERS && 'needs a process of another user' }), async t => {
  const here = await desk(t)
  here.store.saveSettings({ on: true, port: 20_000 + randomInt(10_000) })
  const theirs = await recordOf(2)
  here.store.setLive({ ...theirs, address: '127.0.0.1:1' })
  const lines = []
  const start = () => hubService({ home: here.home, store: here.store, network: here.network, log: line => lines.push(line), endMs: 100, killMs: 100 })
  assert.deepEqual([await start(), await start()], [1, 1])
  assert.deepEqual(here.store.live(), { ...theirs, address: null, stuck: true, before: [] })
  assert.deepEqual([...new Set(lines)], ['An earlier hub can’t be ended (process 2), so this one doesn’t start.'])
  for (let round = 0; round < 2; round++) {
    const service = hubServiceOf(here.home, here.store, { userHome: join(here.dir, 'person'), env: { ...process.env, ...here.env }, endMs: 50, killMs: 50 })
    const off = []
    assert.equal(await hubCommand(here.home, ['off'], line => off.push(line), { network: here.network, service, finishMs: -4900 }), 1)
    assert.equal(off.at(-1), 'The hub that runs on this computer can’t be ended (process 2). Restart this computer, then try again.')
    assert.doesNotMatch(off.join('\n'), /The hub is off/)
    assert.deepEqual([here.store.settings().on, here.store.live().pid], [false, 2])
  }
  here.store.saveSettings({ ...here.store.settings(), on: true })
  const { code, said } = await here.run(['status'])
  assert.deepEqual([code, /can’t start, because an earlier one can’t be ended \(process 2\)\. Restart this computer/.test(said)], [1, true], said)

  const again = hubService({ home: here.home, store: here.store, network: here.network, log: line => lines.push(line), endMs: 1500, killMs: 100 })
  await eventually(() => here.store.live().pid === process.pid, 'the next try')
  assert.equal((await here.run(['status'])).said, said)
  assert.equal(await again, 1)
})

test('a hub says what it waits for, and opens only while it is wanted and is the last one', POSIX, async t => {
  for (const change of [here => here.store.saveSettings({ ...here.store.settings(), on: false }), (here, other) => here.store.setLive({ ...other, address: null })]) {
    const here = await desk(t)
    here.store.saveSettings({ on: true, port: 20_000 + randomInt(10_000) })
    const begin = async () => {
      const child = await earlier(t)
      return { child, record: await recordOf(child.pid) }
    }
    const [slow, other] = [await begin(), await begin()]
    here.store.setLive({ ...slow.record, address: null })
    const lines = []
    const hub = hubService({ home: here.home, store: here.store, network: here.network, log: line => lines.push(line), lookMs: 10 })
    await eventually(() => here.store.live().pid === process.pid, 'the hub to write itself down')
    const { code, said } = await here.run(['status'])
    assert.deepEqual([code, said], [1, `The hub is turned on, and starts by itself when the one before it has ended (process ${slow.child.pid}). That one may still finish its open answers.\n`])
    change(here, other.record)
    slow.child.kill('SIGKILL')
    assert.equal(await hub, 0)
    assert.ok(!lines.some(line => /hub: on, at/.test(line)), lines.join('\n'))
  }
})

test('off lets an open answer finish, and takes no new request', POSIX, async t => {
  const here = await desk(t)
  let finish
  const provider = await standInProvider(t, async (_, res) => {
    res.write('first ')
    await new Promise(ok => { finish = ok })
    res.end('last')
  })
  await here.run(['on'])
  await here.run(['add', 'local'], answers('Slow', '1', '', provider.address, 'any'))
  const key = keyOf((await here.run(['allow', 'desk'])).said)
  const { pid } = here.store.live()
  const { path, headers, body } = message(key)
  const { req, answered } = begin(here.port(), { path, headers })
  req.end(body)
  const res = await answered
  const whole = bytesOf(res)
  const off = here.run(['off'])
  await eventually(() => here.store.live().address === null, 'the hub to close its door')
  assert.equal(here.store.live().pid, pid)
  await assert.rejects(ask(here.port(), message(key)))
  assert.ok(alive(pid))
  finish()
  assert.equal(String(await whole), 'first last')
  const { code, said } = await off
  assert.equal(code, 0, said)
  assert.match(said, /The hub is off/)
  assert.ok(!alive(pid))
  assert.match((await here.run(['status'])).said, /The hub is off/)
  assert.equal((await here.run(['off'])).code, 0)
})

async function updating(t, times) {
  const here = await desk(t)
  const versions = join(here.home.home, 'runner')
  const point = version => {
    mkdirSync(join(versions, version), { recursive: true })
    writeFileSync(join(versions, version, 'cli.mjs'), '')
    rmSync(join(versions, 'current'), { force: true })
    symlinkSync(join(versions, version), join(versions, 'current'))
  }
  point('1.0.0')
  let finish
  const provider = await standInProvider(t, async (_, res) => {
    res.write('first ')
    await new Promise(ok => { finish = ok })
    res.end('last')
  })
  here.store.saveSettings({ on: true, port: 20_000 + randomInt(10_000) })
  await here.run(['add', 'local'], answers('Slow', '1', '', provider.address, 'any'))
  const { key, hash } = newKey()
  here.store.saveCallers([{ id: 'c1', name: 'desk', hash, device: { id: 'n1', user: '1' }, addedAt: '' }])
  const lines = []
  let ended = null
  let stopping = false
  const store = { ...here.store, settings: () => stopping ? { on: false, port: null } : here.store.settings() }
  const done = hubService({ ...here, store, log: line => lines.push(line), lookMs: 10, own: join(realpathSync(versions), '1.0.0'), ...times }).then(code => { ended = code; return code })
  t.after(async () => {
    stopping = true
    try {
      here.store.saveSettings({ on: false, port: null })
    } finally {
      finish?.()
      await within(WIDE, done, 'the updating hub to stop')
    }
  })
  await eventually(() => here.store.live()?.address, 'the hub')
  const open = async () => {
    const { path, headers, body } = message(key)
    const { req, answered } = begin(here.port(), { path, headers })
    req.end(body)
    const whole = bytesOf(await answered).then(String, error => error.code)
    return { whole }
  }
  const off = () => here.store.saveSettings({ ...here.store.settings(), on: false })
  return { off, point, open, finisher: () => finish, lines, done, ended: () => ended }
}

test('a new version cuts no answer: the hub moves when none is open, and takes requests until then', POSIX, async t => {
  const hub = await updating(t, { finishMs: 5000 })
  const first = await hub.open()
  hub.point('1.0.1')
  await eventually(() => hub.lines.some(line => /1\.0\.1 is here/.test(line)), 'the hub to see the new version')
  const finishFirst = hub.finisher()
  const second = await hub.open()
  finishFirst()
  assert.equal(await first.whole, 'first last')
  await sleep(100)
  assert.equal(hub.ended(), null)
  hub.finisher()()
  assert.equal(await second.whole, 'first last')
  await within(WIDE, hub.done, 'the hub to finish moving versions')
  assert.equal(hub.ended(), 75)
})

test('a hub that is never quiet moves in the end, and still finishes what is open', POSIX, async t => {
  const hub = await updating(t, { finishMs: 5000, patienceMs: 50 })
  const first = await hub.open()
  hub.point('1.0.1')
  await eventually(() => hub.lines.some(line => /moves to Legan runner 1\.0\.1/.test(line)), 'the hub to lose its patience')
  await sleep(100)
  assert.equal(hub.ended(), null)
  hub.finisher()()
  assert.equal(await first.whole, 'first last')
  await within(WIDE, hub.done, 'the hub to finish moving versions')
  assert.equal(hub.ended(), 75)
})

test('a hub that is told to stop while it moves stays off', POSIX, async t => {
  for (const [how, stop] of [['SIGTERM', () => process.emit('SIGTERM')], ['off', hub => hub.off()]]) {
    await t.test(how, async t => {
      const hub = await updating(t, { finishMs: 5000, patienceMs: 50 })
      const first = await hub.open()
      hub.point('1.0.1')
      await eventually(() => hub.lines.some(line => /finishes the open ones/.test(line)), 'the hub to move')
      stop(hub)
      hub.finisher()()
      assert.equal(await first.whole, 'first last')
      await within(WIDE, hub.done, 'the hub to finish moving versions')
      assert.equal(hub.ended(), 0)
    })
  }
})

test('allow names the joined computer in the command to end its key', POSIX, async t => {
  const caller = (id, name) => ({ id, name, hash: newKey().hash, device: { id, user: '1' }, addedAt: new Date().toISOString() })
  const laptop = caller('n2', 'Studio')
  for (const others of [[], [caller('n1', 'Laptop')], [caller('n1', 'studio')]]) {
    const here = await desk(t)
    here.store.saveJoined([laptop, ...others])
    const { code, said } = await here.run(['allow', 'laptop'])
    assert.equal(code, 1)
    if (others[0]?.name === 'studio') {
      assert.equal(said.trim(), 'laptop can already use this hub. For a new key, its old one must end first, but legan hub forget Studio would also end others with that name. See them with legan hub list.')
      continue
    }
    const command = said.match(/hub (forget .+) first\./)?.[1]
    assert.ok(command)
    assert.equal((await here.run(command.split(' '))).code, 0)
    assert.deepEqual(here.store.forgotten(), ['n2'])
  }
})

function shellWords(here, command) {
  const words = spawnSync('sh', ['-c', `printf '%s\\0' ${command}`], { cwd: here.dir, encoding: 'utf8' })
  assert.equal(words.status, 0, words.stderr)
  return words.stdout.split('\0').slice(0, -1)
}

test('forget keeps a quoted computer name together as one argument', POSIX, async t => {
  const here = await desk(t)
  const name = "a'; echo x"
  here.store.saveJoined([name, 'a'].map((label, i) => ({
    id: `join-${i}`, name: label, hash: newKey().hash, device: { id: i ? 'n1' : 'n2', user: '1' }, addedAt: new Date().toISOString(),
  })))
  const { code, said } = await here.run(['allow', 'laptop'])
  assert.equal(code, 1)
  const command = said.match(/hub (forget .+) first\./)?.[1]
  assert.ok(command)
  const args = shellWords(here, command)
  assert.deepEqual(args, ['forget', name])
  assert.equal((await here.run(args)).code, 0)
  assert.deepEqual(here.store.forgotten(), ['join-0'])
})

test('allow warns when ending the new key would also cancel an invitation', POSIX, async t => {
  const here = await desk(t)
  assert.equal((await here.run(['on'])).code, 0)
  assert.equal((await here.run(['invite', 'Laptop'], answers('An'))).code, 0)
  const { code, said } = await here.run(['allow', 'laptop'])
  assert.equal(code, 0)
  assert.equal(said.trim().split('\n').at(-1), 'The key works only from laptop. legan hub forget laptop would end it, but also others with that name. See them with legan hub list.')
})

test('allow gives the command to end a teammate’s key by the quoted device name', POSIX, async t => {
  const tailscale = status()
  const name = "An's phone"
  Object.assign(tailscale.Peer.phone, { DNSName: '', HostName: name })
  const here = await desk(t, { tailscale })
  assert.equal((await here.run(['on'])).code, 0)
  const { code, said } = await here.run(['allow', name, '--for', 'An'])
  assert.equal(code, 0)
  const command = said.match(/To end it, run: .*hub (forget .+)/)?.[1]
  assert.ok(command)
  const args = shellWords(here, command)
  assert.deepEqual(args, ['forget', name])
  assert.equal((await here.run(args)).code, 0)
})

test('allow offers only the person’s own devices, and says why another can’t be allowed', POSIX, async t => {
  const here = await desk(t)
  assert.match((await here.run(['allow', 'laptop'])).said, /isn’t running. Turn it on/)
  await here.run(['on'])
  const offered = await here.run(['allow'])
  assert.match(offered.said, /desk {2}\(this computer\)/)
  assert.match(offered.said, /laptop/)
  assert.doesNotMatch(offered.said, /phone|server/)
  for (const [name, why] of [['server', /has a tag in Tailscale/], ['phone', /belongs to another person/], ['gate', /passes on another network/], ['nobody', /no device of yours named “nobody”/]]) {
    const { code, said } = await here.run(['allow', name])
    assert.equal(code, 1)
    assert.match(said, why)
    assert.equal(keyOf(said), undefined)
  }
  assert.deepEqual(here.store.callers(), [])
  assert.equal((await here.run(['allow', 'phone', '--for', 'An'])).code, 0)
  assert.deepEqual(here.store.guests().map(({ name, computer }) => [name, computer]), [['An', 'phone']])
  const { code, said } = await here.run(['allow', 'Laptop'])
  assert.equal(code, 0, said)
  const key = keyOf(said)
  assert.equal(said.split(key).length, 2)
  assert.ok(said.includes(`http://127.0.0.1:${here.port()}`) && said.includes(GUIDE))
  const [caller] = here.store.callers()
  assert.deepEqual([caller.name, caller.device], ['laptop', { id: 'n2', user: '1' }])
  assert.ok(!readFileSync(join(here.store.folder, 'callers.json'), 'utf8').includes(key))
  assert.match((await here.run(['allow', 'laptop'])).said, /can already use this hub/)
  assert.equal((await ask(here.port(), message(key))).status, 401)
  const own = keyOf((await here.run(['allow', 'desk'])).said)
  assert.equal((await ask(here.port(), message(own))).status, 403)
  assert.match((await here.run(['forget', 'desk'])).said, /can no longer use this hub/)
  assert.equal((await ask(here.port(), message(own))).status, 401)
  const tagged = await desk(t, { tailscale: status({ self: { Tags: ['tag:hub'] } }) })
  assert.match((await tagged.run(['allow'])).said, /This computer has a tag/)
})

test('no key leaves the hub: not in a log, an answer, the output, a process or a request to Legan', POSIX, async t => {
  const here = await desk(t)
  const provider = await standInProvider(t, (req, res) => { res.writeHead(500); res.end(`bad key ${req.headers['x-api-key']}`) })
  const said = []
  const run = async (...args) => { const answer = await here.cli(...args); assert.equal(answer.code, 0, args[0].join(' ')); said.push(answer.said) }
  await run(['on'])
  await run(['add', 'key'], answers('Paid', '1', '', provider.address, '', KEY))
  const allowed = await here.cli(['allow', 'desk'])
  const key = keyOf(allowed.said)
  said.push(allowed.said.replace(key, ''))
  const bodies = [await ask(here.port(), message(key)), await ask(here.port(), message(`${key.slice(0, -1)}~`))]
  assert.equal(provider.requests.length, 1)
  for (const command of [['list'], ['status'], ['switch', 'Paid', 'off'], ['forget', 'desk']]) await run(command)
  const { pid } = here.store.live()
  said.push(spawnSync('ps', ['-ww', '-o', 'args=', '-p', String(pid)], { encoding: 'utf8' }).stdout)
  if (process.platform === 'linux') said.push(readFileSync(`/proc/${pid}/environ`, 'utf8'))
  await run(['off'])
  const legans = JSON.stringify(here.backend.log)
  for (const secret of [KEY, key]) {
    for (const [where, text] of Object.entries({ output: said.join('\n'), log: here.log(), answers: JSON.stringify(bodies.map(one => [one.headers, String(one.body)])), legans })) assert.ok(!text.includes(secret), `${where} holds a key`)
  }
  assert.ok(here.log().includes('Paid'))
  assert.ok(!said.join('\n').includes(here.token))
  assert.ok(here.backend.log.every(({ route }) => ['GET /api/runner/me'].includes(route)))
  assert.equal(statSync(here.store.folder).mode & 0o777, 0o700)
  for (const name of readdirSync(here.store.folder)) assert.equal(statSync(join(here.store.folder, name)).mode & 0o777, 0o600, name)
  assert.equal(statSync(join(here.home.home, 'hub.log')).mode & 0o777, 0o600)
})

test('the folder of the hub is on the list of files no run may read', t => {
  const before = process.env.LEGAN_HOME
  process.env.LEGAN_HOME = '/somewhere/legan'
  t.after(() => { if (before === undefined) delete process.env.LEGAN_HOME; else process.env.LEGAN_HOME = before })
  assert.ok(secretFiles().some(path => path.endsWith(join('legan', 'hub'))))
})
