import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { readAccount } from '../accounts.mjs'
import { buildArgs, buildEnv, codexArgs, probeAgents } from '../agents.mjs'
import { closeCodex, openCodex } from '../codex-app.mjs'
import { installOf } from '../reach.mjs'
import { repo } from '../repos.mjs'
import { managedCodex, openSource } from '../source.mjs'
import { plainly } from './builder.mjs'
import { calls, fakeAgent, fakeCodex } from './fake-agents.mjs'
import { KEY, codexThatOutranksASource, modelServer } from './fake-source.mjs'
import { repository } from './git-fixture.mjs'
import { alive, eventually, setup, withEnv } from './harness.mjs'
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

test('each piece of work names its provider anew, and without a source the arguments stay as they were', UNIX, t => {
  const opened = () => openSource({ address: 'https://models.example/v1/', key: KEY }, { agent: 'codex', sources: place(t), managed: null })
  for (const kind of ['document', 'chat', 'build']) {
    const [first, second, without] = [opened(), opened(), null].map(source => argsFor(kind, source, '/work'))
    const [name] = first.join('\n').match(NAMED)
    assert.notEqual(name, second.join('\n').match(NAMED)[0])
    assert.ok(first.includes(`model_provider="${name}"`))
    assert.ok(first.includes(`model_providers.${name}.requires_openai_auth=false`))
    assert.ok(first.includes(`model_providers.${name}.base_url="https://models.example/v1"`))
    assert.equal(first.findLast(arg => arg.startsWith('web_search=')), 'web_search="disabled"')
    const seen = kind === 'build' ? /^shell_environment_policy\.include_only=\[/ : /^shell_environment_policy\.inherit="core"$/
    assert.ok(first.some(arg => seen.test(arg)))
    assert.ok(!without.some(arg => /model_provider|legan_[0-9a-f]{12}/.test(arg)))
  }
})

test('company settings for Codex stop a source, and an empty file does not', UNIX, t => {
  const [folder, own] = [place(t), place(t)]
  assert.equal(managedCodex({ folder, own }), null)
  writeFileSync(join(folder, 'requirements.toml'), '')
  assert.equal(managedCodex({ folder, own }), null)
  writeFileSync(join(own, 'managed_config.toml'), 'model_provider = "company"\n')
  const managed = managedCodex({ folder, own })
  assert.equal(managed, join(own, 'managed_config.toml'))
  assert.throws(() => openSource({ address: 'https://models.example', key: KEY }, { agent: 'codex', sources: place(t), managed }), { reason: 'source_managed', message: /^Your company’s settings for Codex can decide which AI it uses \(.*managed_config\.toml\), so / })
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

const FORCED = { config: {}, requirements: { modelProvider: 'company' } }
const NOT_ASKED = /^Legan couldn’t ask Codex on this computer .* and was not sent to any AI\. Try again\.$/
const askedIn = c => { try { return readFileSync(join(c.dir, 'codex.config.json.asked'), 'utf8').trim().split('\n').map(Number) } catch { return [] } }
const worksIn = c => calls(c.dir, 'codex').filter(({ args }) => args[0] === 'exec').length
const looked = c => eventually(() => askedIn(c).length && !askedIn(c).some(alive), 'the first look at Codex')

for (const kind of ['document', 'build']) {
  test(`a Codex ${kind} on a source begins only after an answer that lets it`, UNIX, async t => {
    const c = await computer(t, { backend: { me: { sources: true } } })
    await looked(c)
    const problems = () => c.backend.machines.get(c.config.machineId).sources?.map(({ agent, problem }) => `${agent} ${problem}`)
    let turn = 0
    const ask = async answer => {
      c.says({ config: {}, ...answer })
      const [sent, works] = [c.models[200].asked.length, worksIn(c)]
      const { type, error, reason } = (await c.ask(kind, { folder: `${kind}-${++turn}` })).at(-1)
      return { type, error, reason, sent: c.models[200].asked.length - sent, works: worksIn(c) - works, asked: askedIn(c).length }
    }
    for (const requirements of [FORCED.requirements, { allowedModelProviders: ['openai'] }]) {
      const { error, ...rest } = await ask({ requirements })
      assert.deepEqual(rest, { type: 'failed', reason: 'source_managed', sent: 0, works: 0, asked: 1 })
      assert.equal(error, 'Your company’s settings for Codex can decide which AI it uses, so Legan sends no work to another source here.')
    }
    await eventually(() => problems()?.includes('codex company_settings'), 'the report to say so')
    assert.ok(problems().includes('claude null'))
    for (const rules of ['ends', { error: { code: -32600, message: 'failed to load configuration' } }, { result: { requirements: { modelProvider: 7 } } }]) {
      const { error, ...rest } = await ask({ rules })
      assert.deepEqual(rest, { type: 'failed', reason: undefined, sent: 0, works: 0, asked: 2 }, JSON.stringify(rules))
      assert.match(error, NOT_ASKED)
    }
    assert.ok(problems().includes('codex company_settings'), 'no answer changes nothing in the report')
    assert.deepEqual(c.left(), ['list.json'])
    assert.deepEqual(await ask({ rules: ['ends', null] }), { type: 'done', error: undefined, reason: undefined, sent: 1, works: 1, asked: 2 })
    await eventually(() => problems()?.includes('codex null'), 'the report to be free again')
  })

  test(`a Codex ${kind} keeps its lease while Codex is asked, and no Codex is left after it`, UNIX, async t => {
    const c = await computer(t, { backend: { leaseMs: 1500 }, rules: { answerMs: 2500, limitMs: 4000 } })
    await looked(c)
    c.says({ config: {}, rules: 'silent' })
    const last = (await c.ask(kind)).at(-1)
    assert.deepEqual([last.type, NOT_ASKED.test(last.error)], ['failed', true], JSON.stringify(last))
    assert.equal(worksIn(c), 0)
    await eventually(() => !askedIn(c).some(alive), 'every Codex to end')
  })

  test(`a Codex ${kind} can be stopped while Codex is asked, and no Codex is left after it`, UNIX, async t => {
    const c = await computer(t)
    await looked(c)
    c.says({ config: {}, rules: 'silent' })
    const run = c.queue(kind)
    await eventually(() => askedIn(c).length === 1, 'the question')
    const began = performance.now()
    c.backend.askStop(run.id)
    await c.backend.settled(run.id)
    assert.ok(performance.now() - began < 10_000)
    assert.equal(c.backend.events(run.id).at(-1).type, 'stopped')
    await eventually(() => !askedIn(c).some(alive), 'every Codex to end')
    assert.deepEqual([worksIn(c), askedIn(c).length, c.left()], [0, 1, ['list.json']])
  })
}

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

const NO_RULES = { config: {} }

async function computer(t, { real = false, version, ...options } = {}) {
  withEnv(t, { LEGAN_FAKE_SIGNED_OUT: '1' })
  const ctx = await setup(t, { sandbox: plainly, ...options })
  const says = answer => {
    rmSync(join(ctx.dir, 'codex.config.json.asked'), { force: true })
    writeFileSync(join(ctx.dir, 'codex.config.json'), JSON.stringify(answer))
  }
  says(NO_RULES)
  if (version) ctx.commands.codex = fakeAgent(ctx.dir, 'old-codex', `if (process.argv.includes('--version')) console.log('codex-cli ${version}'); else process.exitCode = 1`)
  if (real) {
    ctx.commands.codex = REAL
    const own = place(t)
    withEnv(t, { CODEX_HOME: own, HTTPS_PROXY: 'http://127.0.0.1:9', HTTP_PROXY: 'http://127.0.0.1:9' })
  }
  const models = Object.fromEntries(await Promise.all([200, 401, 403, 500].map(async status => [status, await modelServer(t, { refuses: status === 200 ? 0 : status })])))
  ctx.home.writeSources({ ...Object.fromEntries(Object.entries(models).map(([status, { address }]) => [`source-${status}`, { agent: 'codex', name: `Gateway ${status}`, address: `${address}/v1`, key: KEY }])), other: { agent: 'claude', name: 'Other', address: models[200].address, key: KEY } })
  const code = repository(ctx.dir)
  assert.equal(await repo(ctx.home, ['add', code.folder], () => {}), 0)
  const started = ctx.start()
  const queue = (kind, spec) => ctx.backend.queueRun({ agent: 'codex', source: 'source-200', prompt: 'Say hello.', folder: `${kind}-1`, ...(kind === 'build' && { work: { action: 'build', order: 'wo1', key: 'WO-1', attempt: 1, title: 'Fix the sum', repository: code.key, from: null, account: 'acc_1', proxy: null } }), ...spec })
  const ask = async (kind, spec) => {
    const run = queue(kind, spec)
    await ctx.backend.settled(run.id)
    return ctx.backend.events(run.id)
  }
  return { ...ctx, ...started, models, queue, ask, says, left: () => readdirSync(ctx.home.sources) }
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
