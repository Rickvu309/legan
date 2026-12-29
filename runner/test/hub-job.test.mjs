import assert from 'node:assert/strict'
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { Server } from 'node:net'
import { join } from 'node:path'
import test from 'node:test'
import { ME } from '../hub-invite.mjs'
import { hubUse } from '../hub-join.mjs'
import { createDoor } from '../hub.mjs'
import { repo } from '../repos.mjs'
import { plainly } from './builder.mjs'
import { fakeAgent } from './fake-agents.mjs'
import { repository } from './git-fixture.mjs'
import { eventually, setup, sleep, wholeLines } from './harness.mjs'
import { RECORDED, lookFor } from './recorded.mjs'
import { listen, standInProvider } from './hub-provider.mjs'

const UNIX = { skip: process.platform === 'win32' && 'a hub is a source on Linux and macOS' }
const HUB_KEY = `lgh_${'h'.repeat(43)}`
const PROVIDER_KEY = 'made-up-provider-key'
const KINDS = ['document', 'build']

const opened = []
const { listen: listens } = Server.prototype
Server.prototype.listen = function (...given) {
  this.once('listening', () => opened.push({ server: this, port: this.address().port }))
  return listens.apply(this, given)
}
function listensOn(address) {
  const doors = opened.filter(({ port }) => port === Number(new URL(address).port))
  assert.ok(doors.length, 'this process opened the small door')
  return doors.some(({ server }) => server.listening)
}

const PROGRAM = `${RECORDED}
const fs = require('node:fs')
if (process.argv.includes('--version')) { console.log('2.1.347 (Claude Code)'); process.exit(0) }
if (process.argv.includes('auth')) { const file = process.argv[1] + '.signed-in'; const loggedIn = fs.existsSync(file); console.log(JSON.stringify({ loggedIn, ...(loggedIn && JSON.parse(fs.readFileSync(file, 'utf8'))) })); process.exit(loggedIn ? 0 : 1) }
const given = process.argv[process.argv.indexOf('--settings') + 1]
const own = given.startsWith('{') ? JSON.parse(given) : JSON.parse(fs.readFileSync(given, 'utf8'))
const key = own.apiKeyHelper ? require('node:child_process').execSync(own.apiKeyHelper, { encoding: 'utf8' }).trim() : null
const out = m => console.log(JSON.stringify(m))
const wait = ms => new Promise(ok => setTimeout(ok, ms))
const say = text => out({ type: 'assistant', message: { model: 'haiku', content: [{ type: 'text', text }] } })
const write = () => fs.writeFileSync(fs.existsSync('src/sum.js') ? 'src/sum.js' : 'note.md', 'export const sum = (a, b) => a + b\\n')
const done = (text = 'Done.', modelUsage) => { write(); out({ type: 'result', subtype: 'success', is_error: false, result: text, modelUsage }) }
const fail = (text, modelUsage) => { out({ type: 'result', subtype: 'success', is_error: true, result: text, modelUsage }); process.exitCode = 1 }
const ask = async (model = 'm') => {
  const answer = await fetch(own.env.ANTHROPIC_BASE_URL + '/v1/messages', { method: 'POST', headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01' }, body: JSON.stringify({ model }) })
  return { status: answer.status, text: await answer.text() }
}
let prompt = ''
process.stdin.on('data', d => prompt += d).on('end', async () => {
  fs.appendFileSync(process.argv[1] + '.calls', JSON.stringify({ args: process.argv.slice(2), ...recorded(process.env, ['NO_PROXY', 'no_proxy', 'HTTP_PROXY', 'CLAUDE_CODE_DISABLE_NONSTREAMING_FALLBACK', 'CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC']), settings: own }) + '\\n')
  const init = more => out({ type: 'system', subtype: 'init', session_id: 'b5a0c2d4-0000-4000-8000-000000000001', model: 'haiku', ...more })
  if (!prompt.startsWith('/*own start*/')) init({ apiKeySource: key ? 'apiKeyHelper' : 'none' })
  await eval('(async () => {' + prompt + '})()')
})
`
const WORKS = 'const { status, text } = await ask(); status === 200 ? done() : fail("API Error: " + status + " " + text)'
const LINGERS = 'await ask(); write(); say("asked"); while (true) { await wait(50); if (fs.existsSync(process.argv[1] + ".again")) { fs.rmSync(process.argv[1] + ".again"); await ask() } }'

async function standInHub(t, { answer, models = null, accounts } = {}) {
  const provider = await standInProvider(t, answer)
  const saw = []
  const door = createDoor({
    admit: async req => { const own = req.headers['x-api-key'] === HUB_KEY; saw.push({ method: req.method, path: req.url, own, work: req.headers['x-legan-work'] }); return own ? { caller: { id: 'c1', name: 'Laptop' }, done() {} } : { status: 401, reason: 'wrong_key' } },
    accounts: () => (accounts?.() ?? [{ models }]).map(more => ({ id: 'a', label: 'Work key', form: 'anthropic', address: provider.address, key: PROVIDER_KEY, on: true, models: null, ...more })),
  })
  const port = await listen(door.server)
  t.after(() => door.close({ waitMs: 0 }))
  return { provider, saw, port, close: () => door.close({ waitMs: 0 }) }
}

const DESKTOP = { id: 'nDESKTOP', user: '1', tagged: false, routes: [], addresses: ['127.0.0.1'] }
const tailnet = who => ({ allowed: address => address === '127.0.0.1', held: () => true, address: async () => '127.0.0.2', whois: async () => who, devices: async () => [] })

const GOES_OFF = { hubLimits: { connectMs: 1500 } }

async function computer(t, { port, signedIn = false, checks = [], ...options }) {
  const ctx = await setup(t, { backend: { joins: false }, sandbox: { problem: async () => 'No sandbox in this test.' }, hubLimits: { connectMs: 5000 }, network: tailnet(DESKTOP), ...options })
  ctx.commands.claude = fakeAgent(ctx.dir, 'claude-of-the-hub', PROGRAM)
  if (signedIn) writeFileSync(`${ctx.commands.claude}.signed-in`, JSON.stringify(signedIn === true ? {} : signedIn))
  const use = hubUse(ctx.home)
  use.save({ join: 'join-1', name: 'Desktop', address: `127.0.0.1:${port}`, device: { id: 'nDESKTOP', user: '1' }, key: HUB_KEY })
  const code = repository(ctx.dir)
  assert.equal(await repo(ctx.home, ['add', code.folder, ...checks.flatMap(check => ['--check', check])], () => {}), 0)
  const started = ctx.start()
  const kinds = {
    document: { folder: 'task-1' },
    build: { folder: 'wo-1', work: { action: 'build', order: 'wo1', key: 'WO-1', attempt: 1, title: 'Fix the sum', repository: code.key, from: null, account: 'acc_1', proxy: null } },
  }
  const send = (kind, spec) => ctx.backend.queueRun({ agent: 'claude', model: 'haiku', hub: { join: 'join-1', name: 'Desktop', kind: kind === 'build' ? 'build' : 'chat' }, prompt: WORKS, ...kinds[kind], ...spec })
  const endOf = async run => {
    await ctx.backend.settled(run.id)
    return ctx.backend.events(run.id).at(-1)
  }
  const calls = () => wholeLines(`${ctx.commands.claude}.calls`).map(line => JSON.parse(line))
  const shut = async () => {
    for (const { settings } of calls()) if (settings.env?.ANTHROPIC_BASE_URL) assert.equal(listensOn(settings.env.ANTHROPIC_BASE_URL), false, 'the small door is closed')
    assert.deepEqual(existsSync(ctx.home.sources) ? readdirSync(ctx.home.sources) : [], [])
  }
  return { ...ctx, ...started, use, send, calls, shut, endOf, ask: async (kind, spec) => endOf(send(kind, spec)) }
}

test('a local model that is busy leaves the program’s own error on a failed document', UNIX, async t => {
  const hub = await standInHub(t, {
    accounts: () => [{ kind: 'local', key: null }],
    answer: (_, res) => res.writeHead(429, { 'retry-after': '7' }).end('The local model is busy. Try again.'),
  })
  const c = await computer(t, hub)
  const end = await c.ask('document')
  assert.deepEqual([end.type, end.reason ?? null, end.limit, end.error], ['failed', null, undefined, 'API Error: 429 The local model is busy. Try again.'])
})

for (const when of ['seconds', 'an HTTP date', 'no time', 'an invalid time']) test(`a failed document keeps the provider’s limit with ${when}`, UNIX, async t => {
  const date = new Date(Date.now() + 3600000).toUTCString()
  const value = { seconds: '60', 'an HTTP date': date, 'an invalid time': '-1' }[when]
  let sent
  const hub = await standInHub(t, { answer: (_, res) => {
    sent = Date.now()
    res.writeHead(429, value ? { 'retry-after': value } : {}).end('{"error":"try later"}')
  } })
  const c = await computer(t, hub)
  const end = await c.ask('document', { prompt: 'await ask(); await wait(300); fail("Stopped.")' })
  assert.deepEqual([end.type, end.reason], ['failed', 'plan_limit'])
  if (when === 'seconds') {
    const at = Date.parse(end.limit.resetsAt)
    assert.ok(at >= sent + 60000 && at < Date.now() + 60000 - 200)
  } else assert.deepEqual(end.limit, when === 'an HTTP date' ? { resetsAt: new Date(date).toISOString() } : {})
  if (end.limit.resetsAt) assert.match(end.error, /^The account that the hub on Desktop used is at its provider’s limit until .+\.$/)
  assert.doesNotMatch(end.error, /try later|Stopped/)
  assert.equal(hub.provider.requests.length, 1)
})

test('a document can finish after the provider’s limit, even when a side request meets it last', UNIX, async t => {
  let calls = 0
  const hub = await standInHub(t, { answer: (_, res) => res.writeHead([2, 3].includes(++calls) ? 200 : 429).end('{}') })
  const c = await computer(t, hub)
  assert.equal((await c.ask('document', { prompt: `await ask(); ${WORKS}` })).type, 'done')
  assert.equal((await c.ask('document', { prompt: 'await ask(); await ask("title"); done()' })).type, 'done')
  assert.equal(calls, 4)
})

for (const kind of KINDS) test(`a ${kind} through the hub of another person uses that hub’s model and calls the hub by its owner`, UNIX, async t => {
  const hub = await standInHub(t, { models: ['qwen3:30b'] })
  const c = await computer(t, hub)
  const through = { join: 'guest_1', name: 'Mira', kind: 'chat' }
  c.use.save({ ...c.use.read(), join: 'guest_1', by: 'code', name: 'Mira' })
  assert.equal((await c.ask(kind, { hub: through, model: null, prompt: 'const { status } = await ask(process.argv[process.argv.indexOf("--model") + 1]); status === 200 ? done() : fail("no")' })).type, 'done')
  assert.deepEqual(hub.provider.requests.map(({ body }) => JSON.parse(body).model), ['qwen3:30b'])
  const [{ env, settings }] = c.calls().filter(({ settings: { env } = {} }) => env?.ANTHROPIC_BASE_URL)
  assert.deepEqual([env, settings.env].map(one => one.CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC), ['1', '1'], 'Claude Code asks this hub and nothing else')
  assert.equal((await c.ask(kind, { hub: through, prompt: 'await ask("qwen3:30b"); fail("API Error: Connection closed before the response finished")' })).error, 'The answer from Mira’s hub broke off. Try again to go on.')
  c.use.clear()
  const left = await c.ask(kind, { hub: through })
  assert.deepEqual([left.reason, left.error], ['hub_left', 'This computer no longer uses Mira’s hub.'])
  await c.shut()
})

for (const kind of KINDS) {
  test(`a ${kind} runs through the hub while this computer is signed out, and leaves no key and no door behind`, UNIX, async t => {
    const hub = await standInHub(t)
    const c = await computer(t, hub)
    const held = lookFor(c.commands.claude, ['lg[hj]_[\\w-]{20}'])
    const end = await c.ask(kind, { prompt: `say("It is " + key + " and " + JSON.stringify("\\n" + key)); ${WORKS}` })
    assert.equal(end.type, 'done', JSON.stringify(end))
    assert.equal(hub.saw.length, 1)
    assert.equal(hub.saw[0].work, kind === 'build' ? 'build' : 'chat')
    const [{ args, settings, ...call }] = c.calls()
    held(call)
    const key = /^cat '(.+)'$/.exec(settings.apiKeyHelper)
    assert.ok(key)
    assert.deepEqual([call.env, settings.env].map(one => one.CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC), ['1', '1'])
    const events = JSON.stringify(c.backend.events([...c.backend.runs.keys()].at(-1)))
    assert.match(events, /It is \[redacted\]/)
    const files = readdirSync(c.dir, { recursive: true, withFileTypes: true }).filter(file => file.isFile() && file.name !== 'hub-use.json').map(file => readFileSync(join(file.parentPath, file.name), 'latin1'))
    for (const [what, text] of Object.entries({ args: args.join('\n'), events, log: c.lines.join('\n'), files: files.join('\n') })) assert.doesNotMatch(text, /lg[hj]_[\w-]{20}/, what)
    await c.shut()
    assert.equal((await c.ask(kind, { hub: undefined })).reason, 'agent_signed_out')
  })

  test(`the hub hears the kind of work that Legan names for a ${kind}`, UNIX, async t => {
    const hub = await standInHub(t)
    const c = await computer(t, hub)
    for (const named of ['thread', 'two\nlines']) assert.equal((await c.ask(kind, { hub: { join: 'join-1', name: 'Desktop', kind: named } })).type, 'done')
    assert.deepEqual(hub.saw.map(({ work }) => work), ['thread', undefined])
  })

  test(`a hub that goes off stops a ${kind} at once, and its work is kept`, UNIX, async t => {
    const hub = await standInHub(t)
    const c = await computer(t, { ...hub, ...GOES_OFF })
    const run = c.send(kind, { prompt: LINGERS })
    await eventually(() => c.backend.events(run.id).some(event => event.text === 'asked'), 'the program to have asked')
    await hub.close()
    writeFileSync(`${c.commands.claude}.again`, '')
    const end = await c.endOf(run)
    assert.deepEqual([end.type, end.reason, end.error], ['failed', 'hub_off', 'The hub on Desktop doesn’t answer.'])
    const where = kind === 'build' ? c.home.work : c.home.tasks
    assert.ok(readdirSync(where, { recursive: true, withFileTypes: true }).some(file => file.isFile() && ['note.md', 'sum.js'].includes(file.name) && readFileSync(join(file.parentPath, file.name), 'utf8').includes('a + b')))
    await c.shut()
  })

  test(`when every account on the hub rests, a ${kind} ends at the limit, with the time`, UNIX, async t => {
    const until = new Date(Date.now() + 3600e3).toISOString()
    const server = createServer((req, res) => { req.resume().on('end', () => res.writeHead(429, { 'x-legan-hub': 'all_rest', 'x-legan-until': until }).end('{}')) })
    const port = await listen(server)
    t.after(() => { server.closeAllConnections(); server.close() })
    const c = await computer(t, { port })
    const end = await c.ask(kind, { prompt: 'await ask(); await wait(60000)' })
    assert.deepEqual([end.type, end.reason, end.limit], ['failed', 'plan_limit', { resetsAt: until }])
    assert.match(end.error, /^Every account on the hub that you may use rests until (.+ )?\d\d:\d\d\.$/)
    await c.shut()
  })

  test(`Legan hears that this person’s limit is reached before the ${kind} that met it ends`, UNIX, async t => {
    const until = new Date(Date.now() + 3600e3).toISOString()
    let over = false
    const server = createServer((req, res) => { req.resume().on('end', () => {
      if (req.url === ME) return res.end(JSON.stringify({ name: 'Mira', forms: [{ form: 'anthropic', kind: 'key' }], ledger: 'made-up-ledger', days: [], limited: over ? { until } : null }))
      over = true
      res.writeHead(429, { 'x-legan-hub': 'person_limit', 'x-legan-until': until }).end('{}')
    }) })
    const port = await listen(server)
    t.after(() => { server.closeAllConnections(); server.close() })
    const c = await computer(t, { port, backend: {} })
    c.use.save({ ...c.use.read(), join: 'guest_1', by: 'code', name: 'Mira' })
    const uses = () => c.backend.machines.get(c.config.machineId).hub?.uses
    await eventually(() => uses()?.state === 'answers', 'the first answer of the hub')
    const sent = []
    const { fetch } = globalThis
    t.mock.method(globalThis, 'fetch', (url, options) => { sent.push(String(options?.body)); return fetch(url, options) })
    const end = await c.ask(kind, { hub: { join: 'guest_1', name: 'Mira', kind: 'chat' }, prompt: 'await ask(); await wait(60000)' })
    assert.deepEqual([end.type, end.reason, end.limit], ['failed', 'plan_limit', { resetsAt: until }])
    assert.match(end.error, /^You have used the tokens that the owner of Mira’s hub allows you, until .+\. If you need more, ask them\.$/)
    const [heard, ended] = ['"limited":{', '"type":"failed"'].map(text => sent.findIndex(body => body.includes(text)))
    assert.ok(heard >= 0 && heard < ended, `${heard} before ${ended} of ${sent.length}`)
    assert.deepEqual(uses().limited, { until })
    await c.shut()
  })

  test(`a 401 and a 429 through the hub leave this computer’s sign-in as it was, for a ${kind}`, UNIX, async t => {
    let status = 401
    const hub = await standInHub(t, { answer: (_, res) => res.writeHead(status).end('{"error":"Failed to authenticate. API Error: 401 authentication_error"}') })
    const c = await computer(t, { ...hub, signedIn: true })
    const state = () => { try { return readFileSync(join(c.home.home, 'accounts.json'), 'utf8') } catch { return null } }
    await eventually(state, 'the sign-in to be known')
    const before = state()
    const program = 'await ask(); fail("Failed to authenticate. API Error: 401 {\\"type\\":\\"authentication_error\\"}")'
    const refused = await c.ask(kind, { prompt: program })
    assert.deepEqual([refused.type, refused.reason], ['failed', 'hub_account_refused'])
    status = 429
    const limited = await c.ask(kind, { prompt: program })
    assert.deepEqual([limited.type, limited.reason, limited.limit], ['failed', 'plan_limit', {}])
    assert.equal(limited.error, 'The account that the hub on Desktop used is at its provider’s limit.')
    assert.equal(state(), before)
    assert.ok(!c.lines.some(line => /sign-in on this computer no longer works/.test(line)))
  })

  test(`a model that no account has fails a ${kind} only when the program fails`, UNIX, async t => {
    const c = await computer(t, await standInHub(t, { models: ['m'] }))
    assert.equal((await c.ask(kind, { prompt: `await ask("other"); ${WORKS}` })).type, 'done')
    const end = await c.ask(kind, { prompt: 'await ask("other"); fail("API Error: 403")' })
    assert.deepEqual([end.reason, end.error], ['hub_no_account', 'No account on the hub on Desktop answers this kind of request or this model.'])
  })

  test(`a ${kind} that finished stays finished when the hub goes away right after`, UNIX, async t => {
    const hub = await standInHub(t)
    const c = await computer(t, { ...hub, ...GOES_OFF })
    const run = c.send(kind, { prompt: 'await ask(); done(); fs.writeFileSync(process.argv[1] + ".finished", ""); while (!fs.existsSync(process.argv[1] + ".again")) await wait(20); await ask()' })
    await eventually(() => existsSync(`${c.commands.claude}.finished`), 'the program to finish')
    await hub.close()
    writeFileSync(`${c.commands.claude}.again`, '')
    assert.equal((await c.endOf(run)).type, 'done')
    await c.shut()
  })

  test(`a ${kind} on a hub this computer no longer uses, or with a source as well, starts nothing`, UNIX, async t => {
    const hub = await standInHub(t)
    const c = await computer(t, { ...hub, signedIn: true })
    for (const spec of [{ source: 'source-1' }, { hub: { join: 'join-1' } }, { hub: { join: '', name: 'Desktop' } }, { hub: 'join-1' }]) {
      const end = await c.ask(kind, spec)
      assert.deepEqual([end.type, end.error], ['failed', 'The run names an AI address that the runner cannot use.'])
    }
    const gone = await c.ask(kind, { hub: { join: 'join-2', name: 'Studio' } })
    assert.deepEqual([gone.reason, gone.error], ['hub_left', 'This computer no longer uses the hub on Studio.'])
    assert.equal((await c.ask(kind, { agent: 'codex' })).reason, 'source_unsupported')
    assert.deepEqual([c.calls().length, hub.saw], [0, []])
    await c.shut()
  })

  test(`a ${kind} ends when the address belongs to another device, and nothing is sent`, UNIX, async t => {
    const hub = await standInHub(t)
    const c = await computer(t, { ...hub, network: tailnet({ ...DESKTOP, id: 'nOTHER' }) })
    const end = await c.ask(kind, { prompt: 'await ask(); await wait(60000)' })
    assert.deepEqual([end.type, end.reason, hub.saw], ['failed', 'hub_off', []])
    await c.shut()
  })

  test(`a ${kind} that is stopped, and one the runner leaves, close the door`, UNIX, async t => {
    const c = await computer(t, await standInHub(t))
    const first = c.send(kind, { prompt: LINGERS })
    await eventually(() => c.calls().length === 1 && c.backend.events(first.id).some(event => event.text === 'asked'), 'the program to have asked')
    c.backend.askStop(first.id)
    assert.equal((await c.endOf(first)).type, 'stopped')
    await eventually(() => c.shut().then(() => true, () => false), 'the door to close')
    const second = c.send(kind, { prompt: LINGERS })
    await eventually(() => c.calls().length === 2 && c.backend.events(second.id).some(event => event.text === 'asked'), 'the second program to have asked')
    await c.runner.close()
    await c.shut()
  })
}

const OWN_MODEL = 'const model = process.argv[process.argv.indexOf("--model") + 1]; const { status, text } = await ask(model); status === 200 ? done("Done.", { [model]: { inputTokens: 5, outputTokens: 7 } }) : fail("API Error: " + status + " " + text)'
const JOBS = {
  'a document': ['document', {}], 'a chat turn': ['document', { mode: 'chat' }], 'a build': ['build', {}],
  'a check of a build': ['document', { closed: true, hub: { join: 'join-1', name: 'Desktop', kind: 'check' } }],
}
const modelsAsked = provider => provider.requests.map(({ method, path, body }) => (body?.length ? JSON.parse(body).model : `${method} ${path}`))

for (const [what, [kind, spec]] of Object.entries(JOBS).filter(([what]) => what !== 'a chat turn')) {
  test(`${what} that names no model asks for the model the hub’s account names, and is counted under it`, UNIX, async t => {
    const hub = await standInHub(t, { models: ['qwen3:30b', 'another'] })
    const c = await computer(t, hub)
    const end = await c.ask(kind, { ...spec, model: null, prompt: OWN_MODEL })
    assert.deepEqual([end.type, end.reason ?? null], ['done', null])
    assert.deepEqual(modelsAsked(hub.provider), ['qwen3:30b'])
    assert.deepEqual(end.tokens, { total: { 'qwen3:30b': { fresh: 5, cached: 0, written: 0, output: 7 } } })
    await c.shut()
  })

  test(`${what} keeps the model it names`, UNIX, async t => {
    const hub = await standInHub(t, { models: ['qwen3:30b', 'haiku'] })
    const c = await computer(t, hub)
    assert.equal((await c.ask(kind, { ...spec, prompt: OWN_MODEL })).type, 'done')
    assert.deepEqual([modelsAsked(hub.provider), hub.saw.length], [['haiku'], 1])
  })

  test(`${what} on a hub whose account takes every model asks as before`, UNIX, async t => {
    const hub = await standInHub(t)
    const c = await computer(t, hub)
    assert.equal((await c.ask(kind, { ...spec, model: null, prompt: OWN_MODEL })).type, 'done')
    assert.deepEqual(modelsAsked(hub.provider), ['sonnet'])
  })
}

test('the first account that is on decides the model of a job that names none', UNIX, async t => {
  let accounts = [{ form: 'responses', models: ['for-codex'] }, { models: ['first'] }, { models: ['second'] }]
  const hub = await standInHub(t, { accounts: () => accounts })
  const c = await computer(t, hub)
  const job = { model: null, prompt: OWN_MODEL }
  assert.equal((await c.ask('document', job)).type, 'done')
  accounts = accounts.map(account => ({ ...account, on: account.models[0] !== 'first' }))
  assert.equal((await c.ask('document', job)).type, 'done')
  assert.deepEqual(modelsAsked(hub.provider), ['first', 'second'])
})

function setEnv(t, names) {
  const before = Object.keys(names).map(name => [name, process.env[name]])
  t.after(() => { for (const [name, value] of before) if (value === undefined) delete process.env[name]; else process.env[name] = value })
  Object.assign(process.env, names)
}

for (const kind of KINDS) test(`a ${kind} asks its hub past the proxy that a person has set`, UNIX, async t => {
  const heard = []
  const proxy = createServer((req, res) => { heard.push('asked'); req.resume().on('end', () => res.writeHead(502).end()) }).on('connect', (_, socket) => { heard.push('connected'); socket.on('error', () => {}).end('HTTP/1.1 502 No\r\n\r\n') })
  const at = `http://127.0.0.1:${await listen(proxy)}`
  t.after(() => { proxy.closeAllConnections(); proxy.close() })
  const c = await computer(t, await standInHub(t))
  const person = join(c.dir, 'settings-of-the-person')
  mkdirSync(person)
  writeFileSync(join(person, 'settings.json'), JSON.stringify({ env: { HTTP_PROXY: at, NO_PROXY: 'person.example' } }))
  setEnv(t, { HTTP_PROXY: at, http_proxy: at, HTTPS_PROXY: at, https_proxy: at, NO_PROXY: 'terminal.example', no_proxy: 'lower.example', NODE_USE_ENV_PROXY: '1', CLAUDE_CONFIG_DIR: person })
  const end = await c.ask(kind)
  assert.deepEqual([end.type, heard], ['done', []], end.error)
  const [{ env, settings }] = c.calls()
  const upper = `${kind === 'build' ? 'terminal' : 'person'}.example,127.0.0.1`
  const lower = 'lower.example,127.0.0.1'
  assert.deepEqual([env.NO_PROXY, env.no_proxy, settings.env.NO_PROXY, settings.env.no_proxy], [upper, lower, upper, lower])
  assert.equal(env.HTTP_PROXY, at)
})

for (const kind of KINDS) test(`on a computer with a hub and a source of its own, a ${kind} reaches only the one it was given`, UNIX, async t => {
  const answer = (_, res) => res.writeHead(401).end('{}')
  const [hub, own] = [await standInHub(t, { answer }), await standInProvider(t, answer)]
  const c = await computer(t, hub)
  c.home.writeSources({ 'src-0123456789abcdef': { agent: 'claude', name: 'My gateway', address: own.address, key: 'made-up-key-of-a-source', model: null, rev: 1 } })
  const prompt = 'await ask(); fail("Failed to authenticate. API Error: 401 {\\"type\\":\\"authentication_error\\"}")'
  const through = await c.ask(kind, { prompt })
  assert.deepEqual([through.reason, hub.provider.requests.length, own.requests.length], ['hub_account_refused', 1, 0])
  const direct = await c.ask(kind, { prompt, hub: undefined, source: 'src-0123456789abcdef' })
  assert.deepEqual([direct.reason, hub.provider.requests.length, own.requests.length], ['source_refused', 1, 1])
  assert.deepEqual([hub.saw.length, own.requests[0].headers['x-api-key'], own.requests[0].headers['x-legan-work']], [1, 'made-up-key-of-a-source', undefined])
  const [first, second] = c.calls().map(({ settings }) => settings)
  assert.notEqual(first.env.ANTHROPIC_BASE_URL, second.env.ANTHROPIC_BASE_URL)
  assert.equal(second.env.ANTHROPIC_BASE_URL, own.address)
})

const BEFORE_ITS_KEY = 'Claude Code reported an error before it named the key it uses, so Legan stopped it. Nothing else was tried. Try again. If it happens again, run “claude” in a terminal on this computer to see what is wrong.'

const STARTS = {
  'the computer’s own sign-in': 'init({ apiKeySource: "none" })',
  'another key': 'init({ apiKeySource: "ANTHROPIC_API_KEY" })',
  'a key it doesn’t name': 'init({})',
  'an answer before it names its key': 'say("Hello.")',
  'a result before it names its key': 'out({ type: "result", subtype: "success", is_error: false, result: "Done." })',
}

for (const kind of KINDS) {
  for (const [what, first] of Object.entries(STARTS)) test(`a ${kind} through a hub stops when Claude Code starts with ${what}`, UNIX, async t => {
    const hub = await standInHub(t)
    const c = await computer(t, { ...hub, signedIn: true })
    const end = await c.ask(kind, { prompt: `/*own start*/ ${first}; await wait(60000)` })
    assert.deepEqual([end.type, end.reason], ['failed', 'account_changed'])
    assert.match(end.error, /^Claude Code didn’t start with the key of the hub on Desktop, so Legan stopped it\. Nothing else was tried\./)
    assert.deepEqual([hub.saw, c.calls().length], [[], 1])
    await c.shut()
  })

  test(`a ${kind} through a hub stops when Claude Code fails before it names its key, and nobody is sent to look for a wrong one`, UNIX, async t => {
    const hub = await standInHub(t)
    const c = await computer(t, hub)
    const end = await c.ask(kind, { prompt: '/*own start*/ out({ type: "result", subtype: "error_during_execution", is_error: true, result: "The settings can’t be read." }); await wait(60000)' })
    assert.deepEqual([end.type, end.reason ?? null, end.error, hub.saw, c.calls().length], ['failed', null, BEFORE_ITS_KEY, [], 1])
  })

  test(`a wrong key ends a ${kind} before what the hub has to say`, UNIX, async t => {
    const c = await computer(t, await standInHub(t, { models: ['m'] }))
    assert.equal((await c.ask(kind, { prompt: '/*own start*/ await ask("other"); init({ apiKeySource: "none" }); await wait(60000)' })).reason, 'account_changed')
  })

  test(`a ${kind} through a hub goes on after other lines that come before its key is named`, UNIX, async t => {
    const c = await computer(t, await standInHub(t))
    assert.equal((await c.ask(kind, { prompt: `/*own start*/ out({ type: "system", subtype: "status" }); console.log("not json"); init({ apiKeySource: "apiKeyHelper" }); ${WORKS}` })).type, 'done')
  })

  test(`a ${kind} that fails after the hub answered again gives the program’s own error`, UNIX, async t => {
    const c = await computer(t, await standInHub(t, { models: ['m'] }))
    const end = await c.ask(kind, { prompt: 'await ask("other"); await ask(); fail("The disk is full.")' })
    assert.deepEqual([end.type, end.reason ?? null, end.error], ['failed', null, 'The disk is full.'])
  })
}

test('a document whose conversation is gone from this computer says so, and no other result passes before the key is named', UNIX, async t => {
  const hub = await standInHub(t)
  const c = await computer(t, hub)
  const [resumeSessionId, another] = ['1', '2'].map(last => `0ad5bb8e-0000-4000-8000-00000000000${last}`)
  const says = (result, id) => c.ask('document', { resumeSessionId, prompt: `/*own start*/ out(${JSON.stringify({ type: 'result', ...result, errors: [`No conversation found with session ID: ${id}`], result: `No conversation found with session ID: ${id}` })}); process.exitCode = 1` })
  const failed = { subtype: 'error_during_execution', is_error: true }
  const gone = await says(failed, resumeSessionId)
  assert.deepEqual([gone.type, gone.reason], ['failed', 'conversation_gone'])
  assert.deepEqual([(await says(failed, another)).reason ?? null, (await says(failed, another)).error], [null, BEFORE_ITS_KEY])
  assert.equal((await says({ subtype: 'success', is_error: false }, resumeSessionId)).reason, 'account_changed')
  const fresh = await c.ask('document', { prompt: '/*own start*/ init({ apiKeySource: "none" }); await wait(60000)' })
  assert.deepEqual([fresh.reason, hub.saw], ['account_changed', []])
})

test('a document that is stopped while the door opens starts no program', UNIX, async t => {
  const c = await computer(t, await standInHub(t))
  await eventually(() => c.backend.log.some(({ route }) => route === 'POST /api/runner/poll'), 'the first poll')
  const { listen: opens } = Server.prototype
  const held = Promise.withResolvers()
  let asked = false
  t.mock.method(Server.prototype, 'listen', function (...given) {
    asked = true
    void held.promise.then(() => opens.apply(this, given))
    return this
  })
  const run = c.send('document')
  try {
    await eventually(() => asked, 'the document job to open its door', undefined, { during: c.ended })
    c.backend.askStop(run.id)
    assert.equal((await c.endOf(run)).type, 'stopped')
  } finally {
    held.resolve()
    t.mock.restoreAll()
  }
  await sleep(300)
  assert.deepEqual(c.calls(), [])
  await c.shut()
})

for (const kind of KINDS) test(`a ${kind} that company settings keep from a hub leaves no door open`, UNIX, async t => {
  const c = await computer(t, await standInHub(t))
  await eventually(() => c.backend.log.some(({ route }) => route === 'POST /api/runner/poll'), 'the first poll')
  mkdirSync(process.env.CLAUDE_CONFIG_DIR, { recursive: true })
  writeFileSync(join(process.env.CLAUDE_CONFIG_DIR, 'remote-settings.json'), '{"model":"theirs"}')
  const { ports } = await openPorts()
  assert.equal((await c.ask(kind)).reason, 'source_managed')
  await sleep(50)
  assert.deepEqual([(await openPorts()).ports, c.calls()], [ports, []])
})

for (const kind of KINDS) test(`a ${kind} through a hub with Codex starts nothing`, UNIX, async t => {
  const hub = await standInHub(t)
  const c = await computer(t, { ...hub, sandbox: plainly })
  const started = join(c.dir, 'codex-started')
  c.commands.codex = fakeAgent(c.dir, 'codex-of-this-computer', `if (process.argv.includes('--version')) console.log('codex-cli 0.150.0'); else if (process.argv.includes('exec')) require('node:fs').writeFileSync(${JSON.stringify(started)}, '')`)
  const end = await c.ask(kind, { agent: 'codex' })
  assert.deepEqual([end.type, end.reason, hub.saw, existsSync(started)], ['failed', 'source_unsupported', [], false], end.error)
  await c.shut()
})

test('a program that can’t be started leaves no door open', UNIX, async t => {
  const hub = await standInHub(t)
  const c = await computer(t, hub)
  await eventually(() => c.backend.log.some(({ route }) => route === 'POST /api/runner/poll'), 'the first poll')
  const { ports } = await openPorts()
  c.commands.claude = join(c.dir, 'gone')
  for (const kind of KINDS) assert.equal((await c.ask(kind)).type, 'failed')
  await sleep(50)
  assert.deepEqual((await openPorts()).ports, ports)
  assert.deepEqual(existsSync(c.home.sources) ? readdirSync(c.home.sources) : [], [])
})

const openPorts = async () => ({ ports: process.getActiveResourcesInfo().filter(name => name === 'TCPServerWrap').length })

const REST = { 'x-legan-hub': 'all_rest', 'x-legan-until': new Date(Date.now() + 3600e3).toISOString() }
const ENDS = { hub_off: null, hub_refused: [401], hub_left: [200], plan_limit: [429, REST] }

async function onceGood(t, then) {
  let asked = 0
  const server = createServer((req, res) => { req.resume().on('end', () => { asked += 1; res.writeHead(...(asked > 1 && then ? then : [200])).end('{}') }) })
  const port = await listen(server)
  const close = () => { server.closeAllConnections(); server.close() }
  t.after(close)
  return { port, close }
}

const written = c => readdirSync(c.home.work, { recursive: true, withFileTypes: true }).filter(file => file.isFile() && file.name === 'sum.js').map(file => readFileSync(join(file.parentPath, file.name), 'utf8').includes('a + b'))

for (const [reason, then] of Object.entries(ENDS)) for (const writes of reason === 'hub_off' ? [false] : [true, false]) test(`a build that ends with ${reason} ${writes ? 'keeps what it had written' : 'before it wrote anything leaves only the checkout'}`, UNIX, async t => {
  const hub = await onceGood(t, then)
  const c = await computer(t, { ...hub, ...(reason === 'hub_off' && GOES_OFF) })
  const run = c.send('build', { prompt: `await ask(); ${writes ? 'write();' : ''} say("asked"); while (!fs.existsSync(process.argv[1] + ".again")) await wait(20); await ask(); await wait(60000)` })
  await eventually(() => c.backend.events(run.id).some(event => event.text === 'asked'), 'the program to have asked')
  if (reason === 'hub_off') hub.close()
  if (reason === 'hub_left') c.use.clear()
  writeFileSync(`${c.commands.claude}.again`, '')
  const end = await c.endOf(run)
  assert.deepEqual([end.type, end.reason], ['failed', reason])
  assert.deepEqual(written(c), [writes])
  await c.shut()
})

test('a build that the hub no longer takes before it starts leaves no folder', UNIX, async t => {
  const c = await computer(t, await onceGood(t))
  assert.equal((await c.ask('build', { hub: { join: 'join-2', name: 'Desktop', kind: 'build' } })).reason, 'hub_left')
  assert.deepEqual(existsSync(c.home.work) ? readdirSync(c.home.work) : [], [])
})

for (const kind of KINDS) test(`a ${kind} through a hub is not held to the sign-in of this computer, whatever it was sent with`, UNIX, async t => {
  for (const signedIn of [false, true]) {
    const hub = await standInHub(t)
    const c = await computer(t, { ...hub, signedIn, sandbox: plainly })
    const end = await c.ask(kind, { signIn: { method: 'api_key', address: 'api.anthropic.com' } })
    assert.deepEqual([end.type, hub.saw.length], ['done', 1], end.error)
  }
})

test('the commands of a build through a hub are denied its address and the folder of its key', UNIX, async t => {
  const c = await computer(t, { ...await standInHub(t), sandbox: plainly })
  assert.equal((await c.ask('build')).type, 'done')
  const [{ args, names, settings }] = c.calls()
  const { files, envVars } = settings.sandbox.credentials
  const denied = envVars.filter(({ mode }) => mode === 'deny').map(({ name }) => name)
  assert.ok(['ANTHROPIC_BASE_URL', 'ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN'].every(name => denied.includes(name)))
  for (const name of ['sources', 'hub-use.json']) assert.ok(files.some(({ path, mode }) => mode === 'deny' && path.endsWith(`/${name}`)), name)
  assert.equal(settings.sandbox.network.strictAllowlist, true)
  assert.deepEqual([names.includes('ANTHROPIC_BASE_URL'), args[args.indexOf('--setting-sources') + 1]], [false, ''])
})

test('a check of a build through a hub finds neither the address nor the key', UNIX, async t => {
  const own = Object.fromEntries(Object.entries(process.env).filter(([name]) => name.startsWith('ANTHROPIC_')))
  for (const name of Object.keys(own)) delete process.env[name]
  t.after(() => Object.assign(process.env, own))
  const hub = await standInHub(t)
  const look = 'if env | grep -q -e "lg[hj]_" -e "^ANTHROPIC_"; then exit 3; fi'
  const c = await computer(t, { ...hub, sandbox: plainly, checks: [look] })
  const end = await c.ask('build')
  assert.equal(end.type, 'done', end.error)
  assert.deepEqual(end.evidence.checks.map(({ status, exitCode }) => [status, exitCode]), [['passed', 0]])
  await c.shut()
})

for (const kind of KINDS) test(`what a ${kind} through a hub hears of a plan is not told as the plan of this computer`, UNIX, async t => {
  const hub = await standInHub(t)
  const c = await computer(t, { ...hub, signedIn: { authMethod: 'claude.ai', email: 'person@example.com', orgId: 'org-1', subscriptionType: 'max' } })
  const told = () => c.backend.machines.get(c.config.machineId)
  await c.backend.until(() => told().accounts?.length, 30000, 'the account')
  const hears = utilization => `out({ type: 'rate_limit_event', rate_limit_info: { status: 'allowed', rateLimitType: 'five_hour', resetsAt: 4e9, utilization: ${utilization} } })`
  const share = () => told().left?.map(({ used }) => used)
  assert.equal((await c.ask(kind, { hub: undefined, prompt: `${hears(0.4)}; done()` })).type, 'done')
  await c.backend.until(() => share()?.join() === '40', 30000, 'the share of the plan of this computer')
  assert.equal((await c.ask(kind, { folder: `${kind}-2`, prompt: `${hears(0.7)}; ${WORKS}` })).type, 'done')
  const { polls } = told()
  await c.backend.until(() => told().polls > polls + 1, 30000, 'more polls')
  assert.deepEqual(share(), [40])
})

for (const kind of KINDS) test(`a ${kind} through a hub that fails never asks a program of this computer for its limit`, UNIX, async t => {
  const c = await computer(t, { ...await standInHub(t), signedIn: true })
  await eventually(() => c.backend.log.some(({ route }) => route === 'POST /api/runner/poll'), 'the first poll')
  const codex = join(c.dir, 'codex-calls')
  c.commands.codex = fakeAgent(c.dir, 'codex-that-counts', `require('node:fs').appendFileSync(${JSON.stringify(codex)}, process.argv.slice(2).join(' ') + '\\n')`)
  const end = await c.ask(kind, { prompt: 'await ask(); fail("It broke.")' })
  assert.deepEqual([end.type, end.reason ?? null, end.error, end.limit], ['failed', null, 'It broke.', undefined])
  assert.ok(!(existsSync(codex) ? readFileSync(codex, 'utf8') : '').includes('app-server'))
})

test('after a restart of the runner a hub job is one that lost its program, and no door is opened for it', UNIX, async t => {
  const hub = await standInHub(t)
  const c = await computer(t, hub)
  const run = c.send('document', { prompt: LINGERS })
  await eventually(() => c.backend.events(run.id).some(event => event.text === 'asked'), 'the program to have asked')
  await c.runner.close()
  const again = c.start()
  const end = await c.endOf(run)
  assert.deepEqual([end.type, end.reason], ['failed', 'runner_restarted'])
  await again.runner.close()
  assert.equal(hub.saw.length, 1)
  await c.shut()
})

const ONCE = 'CLAUDE_CODE_DISABLE_NONSTREAMING_FALLBACK'

for (const [what, [kind, spec]] of Object.entries(JOBS)) test(`${what} through a hub, and no other one, tells Claude Code to send nothing again without streaming`, UNIX, async t => {
  delete process.env[ONCE]
  const own = await standInProvider(t)
  const c = await computer(t, { ...await standInHub(t), signedIn: true, sandbox: plainly })
  c.home.writeSources({ 'src-0123456789abcdef': { agent: 'claude', name: 'My gateway', address: own.address, key: 'made-up-key-of-a-source', model: null, rev: 1 } })
  for (const [through, prompt] of [[{}, WORKS], [{ hub: undefined, source: 'src-0123456789abcdef' }, WORKS], [{ hub: undefined }, 'done()']]) {
    const end = await c.ask(kind, { ...spec, prompt, ...through })
    assert.equal(end.type, 'done', end.error)
  }
  assert.deepEqual(c.calls().map(({ env, settings }) => [env[ONCE], settings.env?.[ONCE]]), [['1', undefined], [undefined, undefined], [undefined, undefined]])
  assert.equal(process.env[ONCE], undefined)
})

const BROKE = [
  'Stream idle timeout - no chunks received',
  'Stream ended without receiving any events',
  'Connection to the API was lost (ECONNRESET). This is usually temporary — try again.',
  'Connection closed before the response finished',
  'Connection lost mid-response. The response above may be incomplete.',
  'Server error mid-response. The response above may be incomplete.',
  'The response stopped arriving. The response above may be incomplete.',
  'The response stalled before a response was produced. Try again.',
  'The response stream was malformed and no response was produced. Try again.',
  'Part of the response never arrived. The response above may be incomplete.',
]

for (const kind of KINDS) {
  const fails = words => `await ask(); fail(${JSON.stringify(words)}, { haiku: { inputTokens: 5, outputTokens: 7 } })`

  test(`a ${kind} whose answer broke off behind a living hub says so in one line and keeps its tokens`, UNIX, async t => {
    const c = await computer(t, await standInHub(t))
    for (const words of kind === 'build' ? BROKE.slice(0, 2) : BROKE) {
      const end = await c.ask(kind, { prompt: fails(`API Error: ${words}`) })
      assert.deepEqual([end.type, end.reason ?? null, end.error], ['failed', null, 'The answer from the hub on Desktop broke off. Try again to go on.'], words)
      assert.deepEqual(end.tokens, { total: { haiku: { fresh: 5, cached: 0, written: 0, output: 7 } } })
    }
    for (const words of ['API Error: 400 The prompt is too long.', `The page says: ${BROKE[0]}`]) assert.equal((await c.ask(kind, { prompt: fails(words) })).error, words)
    await c.shut()
  })

  test(`a ${kind} without a hub keeps Claude Code’s words for an answer that broke off`, UNIX, async t => {
    const c = await computer(t, { ...await standInHub(t), signedIn: true, sandbox: plainly })
    const words = `API Error: ${BROKE[0]}`
    assert.equal((await c.ask(kind, { hub: undefined, prompt: `fail(${JSON.stringify(words)})` })).error, words)
  })
}
