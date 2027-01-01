import assert from 'node:assert/strict'
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { join } from 'node:path'
import test from 'node:test'
import { codexProfileOf } from '../agents.mjs'
import { hubUse } from '../hub-join.mjs'
import { createDoor } from '../hub.mjs'
import { repo } from '../repos.mjs'
import { plainly } from './builder.mjs'
import { fakeAgent } from './fake-agents.mjs'
import { repository } from './git-fixture.mjs'
import { eventually, setup, wholeLines, withEnv } from './harness.mjs'
import { listen, standInProvider } from './hub-provider.mjs'
import { lookFor, RECORDED } from './recorded.mjs'

const UNIX = { skip: process.platform === 'win32' && 'a hub is a source on Linux and macOS' }
const HUB_KEY = `lgh_${'h'.repeat(43)}`
const PROVIDER_KEY = 'made-up-provider-key'
const SIGN_IN = 'made-up-chatgpt-sign-in'
const KINDS = ['document', 'build']
const TOKENS = { fresh: 5, cached: 3, output: 7 }

const EVENTS = [
  { type: 'response.created', response: { id: 'r', model: 'gpt-made-up' } },
  { type: 'response.output_item.done', output_index: 0, item: { type: 'message', role: 'assistant', id: 'm', content: [{ type: 'output_text', text: 'hello' }] } },
  { type: 'response.completed', response: { id: 'r', model: 'gpt-made-up', output: [], usage: { input_tokens: 8, input_tokens_details: { cached_tokens: 3 }, output_tokens: 7, total_tokens: 15 } } },
]
const answers = (_, res) => res.writeHead(200, { 'content-type': 'text/event-stream' }).end(EVENTS.map(event => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`).join(''))

const PROGRAM = `
const fs = require('node:fs')
const given = key => { const found = process.argv.find(arg => arg.startsWith(key + '=')); return found && JSON.parse(found.slice(key.length + 1)) }
const own = key => given('model_providers.' + given('model_provider') + '.' + key)
const model = process.argv.includes('-m') ? process.argv[process.argv.indexOf('-m') + 1] : 'its-own'
const out = event => console.log(JSON.stringify(event))
const wait = ms => new Promise(ok => setTimeout(ok, ms))
const say = text => out({ type: 'item.completed', item: { id: 'i', type: 'agent_message', text } })
const write = () => fs.writeFileSync(fs.existsSync('src/sum.js') ? 'src/sum.js' : 'note.md', 'export const sum = (a, b) => a + b\\n')
const fail = message => { out({ type: 'turn.failed', error: { message } }); process.exitCode = 1 }
const signedIn = () => { const { tokens } = JSON.parse(fs.readFileSync(process.env.CODEX_HOME + '/auth.json', 'utf8')); return { authorization: 'Bearer ' + tokens.access_token, 'chatgpt-account-id': tokens.account_id } }
const headers = () => own('requires_openai_auth') === false ? { authorization: 'Bearer ' + require('node:child_process').execFileSync(own('auth.command'), own('auth.args'), { encoding: 'utf8' }) } : signedIn()
async function ask() {
  for (let tries = 1; ; tries++) {
    const answer = await fetch(own('base_url') + '/responses', { method: 'POST', headers: { ...headers(), 'content-type': 'application/json' }, body: JSON.stringify({ model, stream: true, store: false }) })
    const text = await answer.text()
    if (answer.ok) return true
    const refused = 'unexpected status ' + answer.status + ' Refused: ' + text
    if (tries > 5) { fail(refused); return false }
    out({ type: 'error', message: 'Reconnecting... ' + tries + '/5 (' + refused + ')' })
    await wait(1000)
  }
}
let prompt = ''
process.stdin.on('data', d => prompt += d).on('end', async () => {
  fs.appendFileSync(process.argv[1] + '.calls', JSON.stringify({ args: process.argv.slice(2), ...recorded(process.env, ['NO_PROXY', 'CLAUDE_CODE_DISABLE_NONSTREAMING_FALLBACK']) }) + '\\n')
  out({ type: 'thread.started', thread_id: '01a27d0b-9e00-7483-9b3b-68167cd22470' })
  await eval('(async () => {' + prompt + '})()')
})
`
const DONE = `write(); say('Done.'); out({ type: 'turn.completed', usage: { input_tokens: 8, cached_input_tokens: 3, output_tokens: 7 } })`
const WORKS = `if (await ask()) { ${DONE} }`
const LINGERS = 'await ask(); write(); say("asked"); while (!fs.existsSync(process.argv[1] + ".again")) await wait(20); await ask(); await wait(60000)'

async function standInHub(t, { answer = answers, accounts = [{}] } = {}) {
  const provider = await standInProvider(t, answer)
  const [saw, counted] = [[], []]
  const door = createDoor({
    admit: async req => {
      const own = [req.headers['x-api-key'], req.headers.authorization].some(given => given?.replace('Bearer ', '') === HUB_KEY)
      saw.push({ path: req.url, own, work: req.headers['x-legan-work'], headers: JSON.stringify(req.rawHeaders) })
      return own ? { caller: { id: 'c1', name: 'Laptop' }, done() {} } : { status: 401, reason: 'wrong_key' }
    },
    accounts: () => accounts.map(more => ({ id: 'openai', label: 'OpenAI key', form: 'responses', address: provider.address, key: PROVIDER_KEY, on: true, models: null, ...more })),
    usage: { begin: () => 'one', add: count => counted.push(count) },
  })
  const port = await listen(door.server)
  t.after(() => door.close({ waitMs: 0 }))
  return { provider, saw, counted, port, asked: () => saw.filter(({ path }) => path === '/v1/responses').length, close: () => door.close({ waitMs: 0 }) }
}

async function answersOnly(t, answer) {
  let asked = 0
  const server = createServer((req, res) => { req.resume().on('end', () => { asked += req.method === 'POST'; answer(req, res) }) })
  const port = await listen(server)
  t.after(() => { server.closeAllConnections(); server.close() })
  return { port, asked: () => asked }
}

const DESKTOP = { id: 'nDESKTOP', user: '1', tagged: false, routes: [], addresses: ['127.0.0.1'] }
const network = { allowed: address => address === '127.0.0.1', held: () => true, address: async () => '127.0.0.2', whois: async () => DESKTOP, devices: async () => [] }

async function computer(t, { port, env = { LEGAN_FAKE_SIGNED_OUT: '1' }, ...options }) {
  withEnv(t, env)
  const ctx = await setup(t, { backend: { joins: false }, sandbox: plainly, hubLimits: { connectMs: 1500 }, network, ...options })
  const own = join(ctx.dir, 'codex-of-the-person')
  mkdirSync(own)
  writeFileSync(join(own, 'auth.json'), JSON.stringify({ OPENAI_API_KEY: `${SIGN_IN}-key`, tokens: { access_token: `${SIGN_IN}-access`, refresh_token: `${SIGN_IN}-refresh`, id_token: `${SIGN_IN}-id`, account_id: `${SIGN_IN}-account` } }))
  withEnv(t, { CODEX_HOME: own })
  const usual = ctx.commands.codex
  ctx.commands.codex = fakeAgent(ctx.dir, 'codex-of-the-hub', `${RECORDED}if (process.argv[2] !== 'exec') return require(${JSON.stringify(usual)})\n${PROGRAM}`)
  const use = hubUse(ctx.home)
  use.save({ join: 'join-1', name: 'Desktop', address: `127.0.0.1:${port}`, device: { id: 'nDESKTOP', user: '1' }, key: HUB_KEY })
  const code = repository(ctx.dir)
  assert.equal(await repo(ctx.home, ['add', code.folder], () => {}), 0)
  const started = ctx.start()
  const kinds = {
    document: { folder: 'task-1' },
    build: { folder: 'wo-1', work: { action: 'build', order: 'wo1', key: 'WO-1', attempt: 1, title: 'Fix the sum', repository: code.key, from: null, account: 'acc_1', proxy: null } },
  }
  const send = (kind, spec) => ctx.backend.queueRun({ agent: 'codex', model: null, hub: { join: 'join-1', name: 'Desktop', kind }, prompt: WORKS, ...kinds[kind], ...spec })
  const endOf = async run => {
    await ctx.backend.settled(run.id)
    return ctx.backend.events(run.id).at(-1)
  }
  const calls = () => existsSync(`${ctx.commands.codex}.calls`) ? wholeLines(`${ctx.commands.codex}.calls`).map(line => JSON.parse(line)) : []
  const left = () => existsSync(ctx.home.sources) ? readdirSync(ctx.home.sources) : []
  return { ...ctx, ...started, use, send, endOf, calls, left, ask: async (kind, spec) => endOf(send(kind, spec)) }
}

const modelsAsked = ({ provider }) => provider.requests.map(({ body }) => JSON.parse(body).model)

for (const kind of KINDS) {
  test(`a Codex ${kind} runs through the hub while this computer is signed out, and is counted under the hub’s account`, UNIX, async t => {
    const hub = await standInHub(t)
    const c = await computer(t, hub)
    const held = lookFor(c.commands.codex, ['lg[hj]_[\\w-]{20}'])
    const end = await c.ask(kind, { model: 'gpt-made-up', prompt: `const key = headers().authorization; say('It is ' + key); ${WORKS}` })
    assert.equal(end.type, 'done', JSON.stringify(end))
    assert.deepEqual(end.tokens, { total: { 'gpt-made-up': { ...TOKENS, written: 0 } } })
    assert.deepEqual(hub.saw.map(({ path, own, work }) => [path, own, work]), [['/v1/responses', true, kind]])
    assert.deepEqual(hub.provider.requests.map(({ path, headers }) => [path, headers.authorization]), [['/v1/responses', `Bearer ${PROVIDER_KEY}`]])
    assert.deepEqual(hub.counted.map(({ caller, account, model, kind, fresh, cached, output, result }) => ({ caller, account, model, kind, fresh, cached, output, result })), [{ caller: 'c1', account: 'openai', model: 'gpt-made-up', kind, ...TOKENS, result: 'done' }])
    const [{ args, ...call }] = c.calls()
    held(call)
    assert.match(call.env.NO_PROXY, /127\.0\.0\.1/)
    assert.equal(call.env.CLAUDE_CODE_DISABLE_NONSTREAMING_FALLBACK, undefined)
    const events = JSON.stringify(c.backend.events([...c.backend.runs.keys()].at(-1)))
    assert.match(events, /It is Bearer \[redacted\]/)
    for (const [what, text] of Object.entries({ args: args.join('\n'), events, log: c.lines.join('\n') })) assert.doesNotMatch(text, /lg[hj]_[\w-]{20}/, what)
    assert.deepEqual(c.left(), [])
    assert.equal((await c.ask(kind, { hub: undefined })).reason, 'agent_signed_out')
  })

  test(`a Codex ${kind} never gives the hub or its provider the ChatGPT sign-in or a key of this computer`, UNIX, async t => {
    const hub = await standInHub(t)
    const c = await computer(t, { ...hub, env: { OPENAI_API_KEY: `${SIGN_IN}-env`, CODEX_API_KEY: `${SIGN_IN}-env`, CODEX_ACCESS_TOKEN: `${SIGN_IN}-env` } })
    assert.equal((await c.ask(kind)).type, 'done')
    assert.deepEqual([hub.asked(), hub.provider.requests.length], [1, 1])
    const received = hub.provider.requests.map(({ path, headers, body }) => `${path}\n${JSON.stringify(headers)}\n${body}`)
    for (const text of [...received, ...hub.saw.map(({ path, headers }) => `${path}\n${headers}`), c.calls()[0].args.join('\n')]) assert.ok(!text.includes(SIGN_IN), text)
    assert.ok(received.every(text => text.includes(PROVIDER_KEY) && !text.includes('chatgpt-account-id')))
    assert.ok(c.calls()[0].args.some(arg => arg.endsWith('requires_openai_auth=false')))
  })

  test(`a Codex ${kind} that names no model asks for the one the hub’s OpenAI account names, and keeps its own on a hub that names none`, UNIX, async t => {
    const hub = await standInHub(t, { accounts: [{ id: 'other', form: 'anthropic', models: ['for-claude'] }, { models: ['for-codex', 'another'] }] })
    const c = await computer(t, hub)
    assert.equal((await c.ask(kind)).type, 'done')
    assert.equal((await c.ask(kind, { model: 'another', folder: `${kind}-2` })).type, 'done')
    assert.deepEqual(modelsAsked(hub), ['for-codex', 'another'])
    const open = await standInHub(t)
    c.use.save({ ...c.use.read(), address: `127.0.0.1:${open.port}` })
    assert.equal((await c.ask(kind, { folder: `${kind}-3` })).type, 'done')
    assert.deepEqual(modelsAsked(open), ['its-own'])
    assert.equal(new Set(c.calls().map(({ args }) => args.find(arg => arg.startsWith('model_provider=')))).size, 1)
  })

  test(`a hub that goes off stops a Codex ${kind} at once, in the words Claude Code’s work gets`, UNIX, async t => {
    const hub = await standInHub(t)
    const c = await computer(t, hub)
    const run = c.send(kind, { prompt: LINGERS })
    await eventually(() => c.backend.events(run.id).some(event => event.text === 'asked'), 'Codex to have asked')
    await hub.close()
    writeFileSync(`${c.commands.codex}.again`, '')
    const end = await c.endOf(run)
    assert.deepEqual([end.type, end.reason, end.error], ['failed', 'hub_off', 'The hub on Desktop doesn’t answer.'])
    assert.deepEqual(c.left(), [])
  })

  for (const status of [401, 403]) test(`a key that the provider refuses with ${status} ends a Codex ${kind} at the first answer`, UNIX, async t => {
    const hub = await standInHub(t, { answer: (_, res) => res.writeHead(status).end('{}') })
    const end = await (await computer(t, hub)).ask(kind)
    assert.deepEqual([end.type, end.reason, end.error], ['failed', 'hub_account_refused', 'The provider refused the account that the hub on Desktop used.'])
    assert.equal(hub.provider.requests.length, 1)
  })

  test(`a Codex ${kind} says when no account on the hub answers it`, UNIX, async t => {
    const hub = await standInHub(t, { accounts: [{ form: 'anthropic' }] })
    const end = await (await computer(t, hub)).ask(kind)
    assert.deepEqual([end.type, end.reason, end.error], ['failed', 'hub_no_account', 'No account on the hub on Desktop answers this kind of request or this model.'])
    assert.deepEqual([hub.asked(), hub.provider.requests.length], [1, 0])
  })

  test(`a Codex ${kind} without a model on a hub with an older Legan says what to do, and only when no account answered it`, UNIX, async t => {
    let refuses = true
    const older = await answersOnly(t, (req, res) => {
      if (req.method === 'GET') return res.end('{"model":null}')
      if (refuses) return res.writeHead(403, { 'content-type': 'application/json' }).end('{"error":{"message":"No account."}}')
      return answers(req, res)
    })
    const c = await computer(t, older)
    const end = await c.ask(kind)
    assert.deepEqual([end.type, end.reason, end.error], ['failed', undefined, 'No account on the hub on Desktop answered Codex. Check on the hub’s computer that the account for Codex is on and that Legan there is up to date, then try again.'])
    assert.equal((await c.ask(kind, { model: 'gpt-made-up' })).reason, 'hub_no_account')
    refuses = false
    assert.equal((await c.ask(kind)).type, 'done')
  })

  test(`a Codex ${kind} says that the provider wants payment, and asks it only once`, UNIX, async t => {
    const hub = await standInHub(t, { answer: (_, res) => res.writeHead(402, { 'content-type': 'application/json' }).end('{"error":{"message":"Insufficient credit"}}') })
    const c = await computer(t, hub)
    const end = await c.ask(kind, { model: 'gpt-made-up' })
    assert.deepEqual([end.type, end.reason, end.error], ['failed', undefined, 'The provider of the account on the hub on Desktop answered that payment is needed. Check the credit of that account with its provider, then try again.'])
    assert.equal(hub.asked(), 1)
  })

  test(`a model list that is answered after the refusal of a Codex ${kind} doesn’t change what the job says`, UNIX, async t => {
    let held
    const hub = await answersOnly(t, (req, res) => {
      if (req.url.startsWith('/v1/models')) return void (held = res)
      if (req.method === 'GET') return res.end('{"model":null,"responses":null}')
      res.writeHead(403, { 'content-type': 'application/json' }).end('{"error":{"message":"No account."}}')
      setTimeout(() => held?.writeHead(200, { 'content-type': 'application/json' }).end('{"models":[]}'), 5)
    })
    const c = await computer(t, hub)
    const end = await c.ask(kind, { prompt: `const list = fetch(own('base_url') + '/models', { headers: headers() }).then(r => r.text(), () => ''); await wait(200); ${WORKS}` })
    assert.ok(held)
    assert.deepEqual([end.type, end.reason, end.error], ['failed', 'hub_no_account', 'No account on the hub on Desktop answers this kind of request or this model.'])
  })

  test(`a Codex ${kind} on a teammate’s hub sends the person to its owner when no account answers or the provider wants payment`, UNIX, async t => {
    let [told, status] = ['{"model":null}', 403]
    const hub = await answersOnly(t, (req, res) => req.method === 'GET' ? res.end(told) : res.writeHead(status, { 'content-type': 'application/json' }).end('{"error":{"message":"No."}}'))
    const c = await computer(t, hub)
    c.use.save({ ...c.use.read(), join: 'guest_anna', name: 'Mira' })
    const said = async () => { const { reason, error } = await c.ask(kind, { hub: { join: 'guest_anna', name: 'Mira', kind } }); return [reason, error] }
    assert.deepEqual(await said(), [undefined, 'No account on Mira’s hub answered Codex. Ask its owner to check that the account for Codex is on and that Legan there is up to date, then try again.'])
    ;[told, status] = ['{"model":null,"responses":null}', 402]
    assert.deepEqual(await said(), [undefined, 'The provider of the account on Mira’s hub answered that payment is needed. Ask the hub’s owner to check the credit of that account, then try again.'])
  })

  test(`when every account on the hub rests, a Codex ${kind} ends at the limit, with the time`, UNIX, async t => {
    const until = new Date(Date.now() + 3600e3).toISOString()
    const hub = await answersOnly(t, (_, res) => res.writeHead(429, { 'x-legan-hub': 'all_rest', 'x-legan-until': until }).end('{}'))
    const end = await (await computer(t, hub)).ask(kind)
    assert.deepEqual([end.type, end.reason, end.limit, hub.asked()], ['failed', 'plan_limit', { resetsAt: until }, 1])
  })

  test(`a Codex ${kind} on a hub that turns this computer away, or that it no longer uses, says so`, UNIX, async t => {
    const hub = await standInHub(t)
    const c = await computer(t, hub)
    c.use.save({ ...c.use.read(), key: `lgh_${'x'.repeat(43)}` })
    assert.equal((await c.ask(kind)).reason, 'hub_refused')
    const started = c.calls().length
    assert.equal((await c.ask(kind, { hub: { join: 'join-2', name: 'Studio' }, folder: `${kind}-2` })).reason, 'hub_left')
    assert.deepEqual([c.calls().length, hub.provider.requests.length], [started, 0])
  })

  test(`a Codex ${kind} whose answer broke off behind a living hub says so in one line, and other words stay`, UNIX, async t => {
    const c = await computer(t, await standInHub(t))
    const cut = 'stream disconnected before completion: '
    const said = async words => (await c.ask(kind, { prompt: `await ask(); fail(${JSON.stringify(words)})` })).error
    for (const words of ['stream closed before response.completed', 'idle timeout waiting for SSE', 'Transport error: network error: error decoding response body']) assert.equal(await said(cut + words), 'The answer from the hub on Desktop broke off. Try again to go on.')
    for (const words of [`${cut}The model is overloaded.`, `The page says: ${cut}stream closed before response.completed`]) assert.equal(await said(words), words)
  })

  test(`a signed-out Codex whose sandbox can’t start gets no ${kind} through a hub`, UNIX, async t => {
    const hub = await standInHub(t)
    const c = await computer(t, { ...hub, env: { LEGAN_FAKE_SIGNED_OUT: '1', LEGAN_FAKE_NO_SANDBOX: '1' } })
    assert.match((await c.ask(kind)).error, /sandbox can't start/)
    assert.deepEqual([c.calls(), hub.saw], [[], []])
  })
}

const OUTSIDE = { mode: 'outside', web: false }
function settingsIn(args) {
  const profile = codexProfileOf(args)
  return args.filter(arg => arg !== '-c' && !/^model_providers?[.=]/.test(arg)).map(arg => arg.replaceAll(profile, 'profile'))
}

test('Codex work with a text from someone else gets the same rights through a hub as without one, and only the key of the hub', UNIX, async t => {
  const hub = await standInHub(t)
  const c = await computer(t, { ...hub, env: { OPENAI_API_KEY: `${SIGN_IN}-env`, CODEX_API_KEY: `${SIGN_IN}-env` } })
  await c.backend.until(() => [...c.backend.machines.values()][0]?.agents?.some(({ id, version }) => id === 'codex' && version), 30000, 'the version of Codex')
  for (const spec of [OUTSIDE, { ...OUTSIDE, hub: undefined, prompt: DONE }]) assert.equal((await c.ask('document', spec)).type, 'done')
  const [through, beside] = c.calls().map(({ args }) => args)
  assert.ok(beside.includes('web_search="disabled"'))
  assert.deepEqual(settingsIn(through), [...settingsIn(beside).slice(0, -1), 'web_search="disabled"', 'analytics.enabled=false', 'features.plugins=false', '-'])
  assert.ok(through.some(arg => arg.endsWith('requires_openai_auth=false')))
  assert.deepEqual(hub.provider.requests.map(({ headers }) => headers.authorization), [`Bearer ${PROVIDER_KEY}`])
  for (const { headers, body } of hub.provider.requests) assert.ok(!`${JSON.stringify(headers)}${body}`.includes(SIGN_IN))
  for (const { headers } of hub.saw) assert.ok(!headers.includes(SIGN_IN))
})

test('Codex work with a text from someone else doesn’t start through a hub with another version than the one Legan was told', UNIX, async t => {
  const hub = await standInHub(t)
  const c = await computer(t, hub)
  const reported = () => [...c.backend.machines.values()][0]?.agents?.find(({ id }) => id === 'codex')?.version
  await c.backend.until(reported, 30000, 'the version of Codex')
  const told = reported()
  c.commands.codex = fakeAgent(c.dir, 'newer-codex', `if (process.argv.includes('--version')) process.stdout.write('codex-cli 0.999.0')\nelse require(${JSON.stringify(c.commands.codex)})`)
  const { type, error } = await c.ask('document', OUTSIDE)
  assert.deepEqual([type, error], ['failed', `Codex on this computer is now version 0.999.0, and this work was given to version ${told}. So it didn’t start. Try again.`])
  assert.deepEqual([c.calls(), hub.asked(), hub.provider.requests], [[], 0, []])
})

test('a hub that refuses to shorten a long Codex conversation is not told as a provider that wants payment', UNIX, async t => {
  const hub = await standInHub(t, { accounts: [{ on: false }] })
  const c = await computer(t, hub)
  const end = await c.ask('document', { model: 'gpt-made-up', prompt: `const answer = await fetch(own('base_url') + '/responses/compact', { method: 'POST', headers: { ...headers(), 'content-type': 'application/json' }, body: JSON.stringify({ model }) }); fail('unexpected status ' + answer.status + ' Refused: ' + await answer.text())` })
  assert.deepEqual([end.reason, end.error], ['hub_no_account', 'No account on the hub on Desktop answers this kind of request or this model.'])
})

test('company settings for Codex keep a document and a build from a hub, and leave nothing behind', UNIX, async t => {
  const hub = await standInHub(t)
  const c = await computer(t, hub)
  writeFileSync(join(process.env.CODEX_HOME, 'managed_config.toml'), 'model_provider = "company"\n')
  for (const kind of KINDS) assert.equal((await c.ask(kind)).reason, 'source_managed')
  assert.deepEqual([c.calls(), hub.asked(), c.left()], [[], 0, []])
})

test('the commands of a Codex build through a hub can’t read the key of the hub or of its door', UNIX, async t => {
  const c = await computer(t, await standInHub(t))
  assert.equal((await c.ask('build')).type, 'done')
  const rights = c.calls()[0].args.find(arg => arg.startsWith('permissions.legan_build.filesystem='))
  const open = [...rights.matchAll(/"(\/[^"]*)"="(?:read|write)"/g)].map(([, path]) => path)
  assert.ok(open.length)
  for (const secret of [c.home.sources, join(c.home.home, 'hub-use.json')]) assert.deepEqual(open.filter(path => path === secret || secret.startsWith(`${path}/`) || path.startsWith(`${secret}/`)), [], secret)
  assert.ok(c.calls()[0].args.includes('permissions.legan_build.network.enabled=false'))
  assert.ok(readFileSync(join(c.home.home, 'hub-use.json'), 'utf8').includes(HUB_KEY))
})
