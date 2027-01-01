import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { once } from 'node:events'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { readAccount } from '../accounts.mjs'
import { buildArgs, buildEnv, codexArgs, probeAgents } from '../agents.mjs'
import { closeCodex, openCodex } from '../codex-app.mjs'
import { legan } from '../home.mjs'
import { installOf } from '../reach.mjs'
import { repo } from '../repos.mjs'
import { managedCodex, openSource } from '../source.mjs'
import { conversationGone } from '../stream-json.mjs'
import { plainly } from './builder.mjs'
import { calls, fakeAgent, fakeCodex } from './fake-agents.mjs'
import { KEY, codexThatOutranksASource, modelServer } from './fake-source.mjs'
import { repository } from './git-fixture.mjs'
import { eventually, setup, withEnv } from './harness.mjs'
import { literal, lookFor } from './recorded.mjs'

const UNIX = { skip: process.platform === 'win32' && 'a source with a key is for Linux and macOS' }
const REAL = process.env.LEGAN_REAL_CODEX
const NAMED = /legan_[0-9a-f]{12}/g

function place(t) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'legan-codex-source-')))
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 }))
  return dir
}

function argsFor(kind, source, task, reads = []) {
  return kind === 'build' ? buildArgs({ agent: 'codex', model: null, commands: true, reads, source }) : codexArgs({ model: null, task, reads, closed: kind === 'chat', servers: [], source })
}

const CASES = { 'nothing of their own': () => ({}), 'a signed-out computer': () => ({ signedOut: true }), 'a source on ::1': () => ({ host: '::1' }), ...Object.fromEntries(Object.keys(codexThatOutranksASource('')).map(name => [name, theirs => codexThatOutranksASource(theirs)[name]])) }

for (const kind of ['document', 'chat', 'build']) {
  test(`Codex asks only the source for a ${kind}, with the source’s own key`, { ...UNIX, concurrency: 6 }, async t => {
    await Promise.all(Object.entries(CASES).map(([name, own]) => t.test(name, async t => {
      const dir = place(t)
      const [theirs, outside] = await Promise.all([modelServer(t), modelServer(t)])
      const { config = '', terminal = {}, signedOut, host } = own(theirs.address)
      const source = await modelServer(t, { host })
      const [work, codexHome] = ['work', 'codex-home'].map(name => join(dir, name))
      for (const folder of [work, codexHome]) mkdirSync(folder)
      writeFileSync(join(codexHome, 'config.toml'), config)
      if (!signedOut) writeFileSync(join(codexHome, 'auth.json'), JSON.stringify({ OPENAI_API_KEY: 'THEIRS', tokens: null }))
      const opened = openSource({ address: `${source.address}/v1`, key: KEY }, { agent: 'codex', sources: join(dir, "it's here"), managed: null })
      const command = REAL || fakeCodex(dir)
      const args = argsFor(kind, opened, work, installOf(command))
      const env = { PATH: process.env.PATH, HOME: dir, CODEX_HOME: codexHome, HTTPS_PROXY: outside.address, HTTP_PROXY: outside.address, NODE_USE_ENV_PROXY: '1', ...terminal }
      const child = spawn(command, args, { cwd: work, env: buildEnv('codex', env, opened), stdio: ['pipe', 'pipe', 'pipe'] })
      let said = ''
      for (const stream of [child.stdout, child.stderr]) stream.on('data', chunk => { said += chunk })
      child.stdin.end('Say hello.')
      const timer = setTimeout(() => child.kill('SIGKILL'), 40000)
      await once(child, 'close')
      clearTimeout(timer)
      assert.ok(source.asked.length, `the source was asked: ${said.slice(-900)}`)
      for (const asked of source.asked) assert.deepEqual(asked, [null, KEY, null])
      assert.deepEqual(theirs.asked, [], 'nobody else was asked')
      assert.deepEqual(outside.asked, [], 'no other host was tried')
      assert.ok(!args.join('\n').includes(KEY), 'no argument holds the key')
      if (REAL) console.log(`Tested with a Codex ${kind} and ${name}: ${source.asked.length} requests with the source’s key, 0 elsewhere, no other host tried`)
    })))
  })
}

test('a model server counts the questions to a model, not the calls of a runner', async t => {
  const { address, asked } = await modelServer(t)
  const headers = { authorization: `Bearer ${KEY}` }
  assert.equal((await fetch(`${address}/api/runner/poll`, { method: 'POST', headers, body: '{}' })).status, 404)
  assert.deepEqual(asked, [])
  await fetch(`${address}/v1/responses`, { method: 'POST', headers, body: '{}' })
  assert.deepEqual(asked, [[null, KEY, null]])
})

test('an address keeps its name on a computer, nobody can guess it, and without a source the arguments stay as they were', UNIX, t => {
  const [home, other] = [legan(place(t)), legan(place(t))]
  const ADDRESS = 'https://models.example/v1'
  const opened = (more = {}, address = `${ADDRESS}/`, key = KEY) => openSource({ address, key }, { agent: 'codex', sources: place(t), managed: null, home, ...more })
  const nameIn = args => args.join('\n').match(NAMED)[0]
  for (const kind of ['document', 'chat', 'build']) {
    const named = source => nameIn(argsFor(kind, source, '/work'))
    const [first, without] = [opened(), null].map(source => argsFor(kind, source, '/work'))
    const name = nameIn(first)
    assert.deepEqual([opened({}, ADDRESS), opened({}, ADDRESS, `${KEY}-new`)].map(named), [name, name])
    const others = [opened({}, 'https://models.example/v2'), opened({ home: other }), opened({ home: null }), opened({ home: null }), opened({ place: 'hub join-1' })].map(named)
    assert.equal(new Set([name, ...others]).size, 6)
    assert.equal(named(opened({ place: 'hub join-1' }, 'http://127.0.0.1:1/v1')), others.at(-1))
    assert.deepEqual([ADDRESS, `${ADDRESS}/`, KEY].filter(text => createHash('sha256').update(text).digest('hex').includes(name.slice('legan_'.length))), [])
    assert.ok(first.includes(`model_provider="${name}"`))
    assert.ok(first.includes(`model_providers.${name}.requires_openai_auth=false`))
    assert.ok(first.includes(`model_providers.${name}.base_url="https://models.example/v1"`))
    assert.equal(first.findLast(arg => arg.startsWith('web_search=')), 'web_search="disabled"')
    const seen = kind === 'build' ? /^shell_environment_policy\.include_only=\[/ : /^shell_environment_policy\.inherit="core"$/
    assert.ok(first.some(arg => seen.test(arg)))
    assert.ok(!without.some(arg => /model_provider|legan_[0-9a-f]{12}/.test(arg)))
  }
})

test('the second message of a chat with an own address names the provider of the first', UNIX, async t => {
  const c = await computer(t)
  for (const spec of [{}, { resumeSessionId: '01a27d0b-9e00-7483-9b3b-68167cd22470' }]) assert.equal((await c.ask('document', spec)).at(-1).type, 'done')
  const [first, second] = calls(c.dir, 'codex').filter(({ args }) => args[0] === 'exec').map(({ args }) => args)
  assert.deepEqual([first.includes('resume'), second.includes('resume')], [false, true])
  assert.equal(second.join('\n').match(NAMED)[0], first.join('\n').match(NAMED)[0])
})

test('a conversation that Codex ties to another provider is gone, in both ways that it says so', () => {
  const id = '01a27d0b-9e00-7483-9b3b-68167cd22470'
  const said = [
    'thread/resume: thread/resume failed: This chat uses model provider “legan_0e6cf380c114”, which is no longer configured. Restore this provider’s configuration to continue. (code -32600)',
    "thread/resume: thread/resume failed: failed to load configuration: Cannot change this thread's model provider from `openai` to `legan_0e6cf380c114` on resume. (code -32600)",
  ]
  for (const words of said) assert.deepEqual([conversationGone(id, `warning: made up\nError: ${words}`), conversationGone(id, `It said: ${words}`), conversationGone(null, `Error: ${words}`)], [true, false, false], words)
})

test('company settings for Codex stop a source, and an empty file does not', UNIX, t => {
  const [folder, own] = [place(t), place(t)]
  assert.equal(managedCodex({ folder, own }), null)
  writeFileSync(join(folder, 'requirements.toml'), '')
  assert.equal(managedCodex({ folder, own }), null)
  writeFileSync(join(own, 'managed_config.toml'), 'model_provider = "company"\n')
  const managed = managedCodex({ folder, own })
  assert.equal(managed, join(own, 'managed_config.toml'))
  assert.throws(() => openSource({ address: 'https://models.example', key: KEY }, { agent: 'codex', sources: place(t), managed }), { reason: 'source_managed', message: /company’s Codex settings/ })
})

test('company settings for Codex on this computer stop a document and a build before Codex starts, and without them both run', UNIX, async t => {
  const c = await computer(t)
  const own = place(t)
  withEnv(t, { CODEX_HOME: own })
  const company = join(own, 'managed_config.toml')
  const works = () => calls(c.dir, 'codex').filter(({ args }) => args[0] === 'exec').length
  for (const kind of ['document', 'build']) {
    const [asked, started] = [c.models[200].asked.length, works()]
    writeFileSync(company, 'model_provider = "company"\n')
    assert.equal((await c.ask(kind)).at(-1).reason, 'source_managed')
    assert.deepEqual([c.models[200].asked.length, works()], [asked, started], 'nothing was started or asked')
    rmSync(company)
    assert.equal((await c.ask(kind, { folder: `${kind}-2` })).at(-1).type, 'done')
    assert.deepEqual([c.models[200].asked.length, works()], [asked + 1, started + 1])
  }
})

test('only a refusal of the key counts as one, not a word of the work', UNIX, t => {
  const opened = openSource({ address: 'https://models.example', key: KEY }, { agent: 'codex', sources: place(t), managed: null })
  const said = [
    { type: 'item.completed', item: { type: 'agent_message', text: 'unexpected status 401 Unauthorized' } }, { type: 'error', message: 'It said: unexpected status 401' },
    { type: 'error', message: 'unexpected status 500 Internal Server Error' }, { type: 'error', message: 'Reconnecting... 1/5 (unexpected status 429 Too Many Requests)' }, { type: 'error' },
  ]
  for (const event of said) assert.equal(opened.refuses(JSON.stringify(event)), false, JSON.stringify(event))
  assert.equal(opened.refused(), false)
  assert.equal(opened.refuses(JSON.stringify({ type: 'error', message: 'Reconnecting... 1/5 (unexpected status 403 Forbidden: no)' })), true)
  assert.equal(opened.refused(), true)
})

async function computer(t, { real = false, version } = {}) {
  withEnv(t, { LEGAN_FAKE_SIGNED_OUT: '1' })
  const ctx = await setup(t, { sandbox: plainly })
  if (version) ctx.commands.codex = fakeAgent(ctx.dir, 'old-codex', `if (process.argv.includes('--version')) console.log('codex-cli ${version}'); else process.exitCode = 1`)
  if (real) {
    ctx.commands.codex = REAL
    const own = place(t)
    withEnv(t, { CODEX_HOME: own, HTTPS_PROXY: 'http://127.0.0.1:9', HTTP_PROXY: 'http://127.0.0.1:9' })
  }
  const models = Object.fromEntries(await Promise.all([200, 401, 403, 500].map(async status => [status, await modelServer(t, { refuses: status === 200 ? 0 : status })])))
  ctx.home.writeSources({ ...Object.fromEntries(Object.entries(models).map(([status, { address }]) => [`source-${status}`, { agent: 'codex', address: `${address}/v1`, key: KEY }])), other: { agent: 'claude', address: models[200].address, key: KEY } })
  const code = repository(ctx.dir)
  assert.equal(await repo(ctx.home, ['add', code.folder], () => {}), 0)
  const started = ctx.start()
  const queue = (kind, spec) => ctx.backend.queueRun({ agent: 'codex', source: 'source-200', prompt: 'Say hello.', folder: `${kind}-1`, ...(kind === 'build' && { work: { action: 'build', order: 'wo1', key: 'WO-1', attempt: 1, title: 'Fix the sum', repository: code.key, from: null, account: 'acc_1', proxy: null } }), ...spec })
  const ask = async (kind, spec) => {
    const run = queue(kind, spec)
    await ctx.backend.settled(run.id)
    return ctx.backend.events(run.id)
  }
  return { ...ctx, ...started, models, queue, ask, left: () => readdirSync(ctx.home.sources) }
}

for (const kind of ['document', 'build']) {
  test(`a Codex ${kind} runs on a source while this computer is signed out, and its key is nowhere to see`, UNIX, async t => {
    const c = await computer(t)
    const held = lookFor(c.commands.codex, [literal(KEY)])
    const events = await c.ask(kind)
    assert.equal(events.at(-1).type, 'done', JSON.stringify(events.at(-1)))
    assert.deepEqual(c.models[200].asked, [[null, KEY, null]])
    const { args, ...call } = calls(c.dir, 'codex').at(-1)
    held(call)
    for (const [what, text] of Object.entries({ arguments: args.join('\n'), events: JSON.stringify(events), log: c.lines.join('\n') })) assert.ok(!text.includes(KEY), what)
    assert.match(JSON.stringify(events), /It is \[redacted\]/)
    assert.deepEqual(c.left(), ['list.json'])
    assert.equal((await c.ask(kind, { source: 'other' })).at(-1).reason, 'source_unsupported')
    assert.equal((await c.ask(kind, { source: undefined })).at(-1).reason, 'agent_signed_out')
  })

  const throughProxy = async (t, at) => {
    const c = await computer(t)
    const [proxy, near] = await Promise.all([modelServer(t), modelServer(t, { host: '::1' })])
    c.home.writeSources({ 'source-200': { agent: 'codex', address: at ?? `${near.address}/v1`, key: KEY } })
    const person = join(c.dir, 'settings-of-the-person')
    mkdirSync(person)
    writeFileSync(join(person, 'settings.json'), JSON.stringify({ env: { NO_PROXY: 'claude.example' } }))
    withEnv(t, { HTTP_PROXY: proxy.address, http_proxy: proxy.address, NO_PROXY: 'terminal.example', no_proxy: 'lower.example', NODE_USE_ENV_PROXY: '1', CLAUDE_CONFIG_DIR: person })
    const { type } = (await c.ask(kind)).at(-1)
    const { env } = calls(c.dir, 'codex').at(-1)
    return { type, near: near.asked, proxied: proxy.asked, lists: [env.NO_PROXY, env.no_proxy] }
  }

  test(`a Codex ${kind} asks a source on this computer past the proxy that a person has set`, UNIX, async t => {
    assert.deepEqual(await throughProxy(t), { type: 'done', near: [[null, KEY, null]], proxied: [], lists: ['terminal.example,[::1],::1', 'lower.example,[::1],::1'] })
  })

  test(`a Codex ${kind} asks a source at another address through the proxy that a person has set`, UNIX, async t => {
    const { near, proxied, lists } = await throughProxy(t, 'http://models.local:8080/v1')
    assert.deepEqual([near, lists], [[], ['terminal.example', 'lower.example']])
    assert.ok(proxied.length)
  })

  test(`stopping a Codex ${kind} leaves no key folder`, UNIX, async t => {
    const c = await computer(t)
    const run = c.queue(kind, { prompt: '[wait]' })
    await eventually(() => c.models[200].asked.length === 1, 'Codex to ask')
    c.backend.askStop(run.id)
    await c.backend.settled(run.id)
    await eventually(() => c.left().join() === 'list.json', 'the folder to go after a stop')
  })
}

test('a model whose name has a slash reaches Codex whole, for a document and a build on a source', UNIX, async t => {
  const c = await computer(t)
  for (const kind of ['document', 'build']) {
    const end = (await c.ask(kind, { model: 'vendor/model-1' })).at(-1)
    assert.equal(end.type, 'done', JSON.stringify(end))
    const { args } = calls(c.dir, 'codex').at(-1)
    assert.deepEqual([args[0], args.filter((_, i) => args[i - 1] === '-m')], ['exec', ['vendor/model-1']], kind)
  }
  assert.equal(c.models[200].asked.length, 2)
})

test('a refused key, 401 or 403, ends a Codex document and build within seconds, and the key the server repeats is taken out', UNIX, async t => {
  const c = await computer(t, { real: !!REAL })
  await Promise.all([401, 403].flatMap(status => ['document', 'build'].map(async kind => {
    const began = Date.now()
    const events = await c.ask(kind, { source: `source-${status}`, folder: `${kind}-${status}`, ...(kind === 'build' && { work: { action: 'build', order: `wo${status}`, key: `WO-${status}`, attempt: 1, title: 'Fix the sum', repository: c.home.readRepos()[0].key, from: null, account: 'acc_1', proxy: null } }) })
    const seconds = (Date.now() - began) / 1000
    const end = events.at(-1)
    assert.deepEqual([end.type, end.reason], ['failed', 'source_refused'], JSON.stringify(end))
    assert.ok(seconds < 15, `${kind} ${status} took ${seconds} s`)
    assert.ok(c.models[status].asked.length > 0)
    for (const text of [JSON.stringify(events), c.lines.join('\n')]) assert.ok(!text.includes(KEY))
    if (REAL) console.log(`Tested with a Codex ${kind} that gets a ${status}: ended as source_refused after ${seconds.toFixed(1)} s`)
  })))
  assert.deepEqual(c.left(), ['list.json'])
})

test('Codex work that fails on a source never asks this computer’s own account about its limit', UNIX, async t => {
  const c = await computer(t)
  const limits = join(c.dir, 'codex.limits.json')
  writeFileSync(limits, JSON.stringify({ ordinaryUsageAllowed: false, rateLimits: { primary: { usedPercent: 100, windowDurationMins: 300, resetsAt: 4e9 }, secondary: null, rateLimitReachedType: null } }))
  for (const kind of ['document', 'build']) {
    const { type, error, reason } = (await c.ask(kind, { source: 'source-500' })).at(-1)
    assert.deepEqual([type, error, reason], ['failed', 'unexpected status 500', undefined])
  }
  assert.equal(existsSync(`${limits}.asked`), false)
})

test('a signed-out Codex whose sandbox can’t start gets no work, also with a source', UNIX, async t => {
  withEnv(t, { LEGAN_FAKE_NO_SANDBOX: '1' })
  const c = await computer(t)
  assert.match((await c.ask('document')).at(-1).error, /sandbox can't start/)
  assert.deepEqual(c.models[200].asked, [])
})

test('a Codex that is too old says so when its work goes to a source, and not that its sandbox can’t start', UNIX, async t => {
  const c = await computer(t, { version: '0.138.0' })
  const error = `Codex 0.138.0 is too old to be kept inside the folder of its work. Update it to ${process.platform === 'darwin' ? '0.156.0' : '0.139.0'} or newer on this computer.`
  for (const [kind, reason] of [['document', undefined], ['build', 'agent_outdated']]) {
    const last = (await c.ask(kind)).at(-1)
    assert.deepEqual([last.type, last.error, last.reason], ['failed', error, reason], kind)
  }
  assert.deepEqual(c.models[200].asked, [])
})

test('Codex with only a provider of its own is ready for documents, and is told apart from a sign-in', UNIX, async t => {
  withEnv(t, { LEGAN_FAKE_SIGNED_OUT: '1' })
  const { commands, home, dir, backend, start } = await setup(t, { sandbox: plainly })
  const codex = async () => (await probeAgents({ codex: commands.codex }, join(dir, 'scratch')))[0]
  const says = requiresOpenaiAuth => writeFileSync(join(dir, 'codex.account.json'), JSON.stringify({ account: null, requiresOpenaiAuth }))
  says(true)
  assert.equal((await codex()).problem, 'signed_out')
  assert.equal((await readAccount('codex', { command: commands.codex, home })).state, 'out')
  says(false)
  assert.equal((await codex()).problem, undefined)
  const { account } = await readAccount('codex', { command: commands.codex, home })
  assert.deepEqual([account.method, account.label], ['own_provider', 'Own provider in Codex’s settings'])
  const code = repository(dir)
  assert.equal(await repo(home, ['add', code.folder], () => {}), 0)
  start()
  const end = async spec => {
    const run = backend.queueRun({ agent: 'codex', prompt: 'Say hello.', ...spec })
    await backend.settled(run.id)
    return backend.events(run.id).at(-1)
  }
  assert.equal((await end({ folder: 'document' })).type, 'done')
  const signIn = { method: account.method, fingerprint: account.fingerprint ?? null, mark: account.mark ?? null }
  assert.equal((await end({ folder: 'same', signIn })).type, 'done')
  const replaced = await end({ folder: 'replaced', signIn: { method: 'chatgpt', fingerprint: 'a'.repeat(64), mark: null } })
  assert.deepEqual([replaced.type, replaced.reason], ['failed', 'account_changed'])
  const build = await end({ folder: 'build', work: { action: 'build', order: 'wo1', key: 'WO-1', attempt: 1, title: 'Fix the sum', repository: code.key, from: null, account: 'acc_1', proxy: null } })
  assert.deepEqual([build.type, build.reason], ['failed', 'agent_signed_out'])
  assert.match(build.error, /documents only/)
  delete process.env.LEGAN_FAKE_SIGNED_OUT
  writeFileSync(join(dir, 'codex.account.json'), JSON.stringify({ account: { type: 'chatgpt', email: 'person@example.com', planType: 'plus' }, requiresOpenaiAuth: true }))
  const changed = await end({ folder: 'changed', signIn })
  assert.deepEqual([changed.type, changed.reason], ['failed', 'account_changed'])
})

test('a build is refused while nobody could ask Codex whether it has a provider of its own, and that looks again', UNIX, async t => {
  withEnv(t, { LEGAN_FAKE_SIGNED_OUT: '1' })
  const { commands, home, dir, backend, config, start } = await setup(t, { sandbox: plainly })
  writeFileSync(join(dir, 'codex.account.json'), JSON.stringify({ account: null, requiresOpenaiAuth: false }))
  const code = repository(dir)
  assert.equal(await repo(home, ['add', code.folder], () => {}), 0)
  start()
  await closeCodex(commands.codex, 1000)
  await eventually(() => backend.machines.get(config.machineId).agents?.some(({ id, problem }) => id === 'codex' && !problem), 'the first look at the agents')
  openCodex(commands.codex)
  const build = async attempt => {
    const run = backend.queueRun({ agent: 'codex', prompt: 'Fix it.', folder: `build-${attempt}`, work: { action: 'build', order: `wo${attempt}`, key: 'WO-1', attempt, title: 'Fix the sum', repository: code.key, from: null, account: 'acc_1', proxy: null } })
    await backend.settled(run.id)
    return backend.events(run.id).at(-1)
  }
  const refused = await build(1)
  assert.deepEqual([refused.type, refused.reason], ['failed', 'account_unasked'])
  assert.match(refused.error, /couldn’t ask Codex/)
  let attempt = 1
  await eventually(async () => /documents only/.test((await build(++attempt)).error), 'the next look')
})
