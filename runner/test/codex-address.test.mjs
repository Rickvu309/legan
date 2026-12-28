import assert from 'node:assert/strict'
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { addressNow, addressStamp, follow, readAccount, rulesNow, watchAccounts } from '../accounts.mjs'
import { codexAddress, codexRules, settingsStamp } from '../codex-address.mjs'
import { codexPrints } from '../codex-app.mjs'
import { look, OWN_CASES } from '../install/address-check.mjs'
import { UNIX } from './builder.mjs'
import { fakeAgent } from './fake-agents.mjs'
import { codexEnded, setup, withEnv } from './harness.mjs'

const HOST = 'ai.example.net'
const URL_THERE = `https://${HOST}/v1`
const PLANTED = `https://PLANTED-name:PLANTED-secret@${HOST}/PLANTED-path?key=PLANTED-query#PLANTED-hash`
const there = { host: HOST, custom: false }
const at = host => ({ host, custom: false })
const NAMES = {
  mdm: { domain: 'com.example.made-up', key: 'config' }, system: { file: '/made-up/etc/config.toml' }, enterpriseManaged: { id: 'made-up', name: 'Made up' }, user: { file: '/made-up/home/config.toml', profile: null },
  project: { dotCodexFolder: '/made-up/project/.codex' }, sessionFlags: {}, legacyManagedConfigTomlFromFile: { file: '/made-up/etc/managed_config.toml' }, legacyManagedConfigTomlFromMdm: {},
}
const layer = ([type, config, disabledReason]) => ({ name: { type, ...NAMES[type] }, version: 'sha256:made-up', config, ...(disabledReason && { disabledReason }) })
const read = (config, layers = [], requirements = null) => [{ config, origins: {}, layers: layers.map(layer) }, { requirements }]
const provider = (id, base_url) => ({ model_provider: id, model_providers: { [id]: { name: 'Made up', ...(base_url !== undefined && { base_url }) } } })
const FLAGS = ['sessionFlags', { features: { plugins: false } }]

test('a Codex without settings of its own sends its requests to OpenAI', () => {
  assert.equal(codexAddress(read({}), {}), null)
  assert.equal(codexAddress(read({ model_provider: null, openai_base_url: null, model_providers: {} }, [FLAGS, ['user', { model: 'made-up' }], ['system', {}]]), {}), null)
  for (const url of ['https://api.openai.com/v1', 'https://api.openai.com:443/v1', 'https://chatgpt.com/backend-api/codex', '']) assert.equal(codexAddress(read({ openai_base_url: url }, [['user', { openai_base_url: url }]]), {}), null, url)
})

test('an address that is not exactly OpenAI’s own is named by its host', () => {
  for (const [url, host] of [
    [URL_THERE, HOST], ['http://api.openai.com/v1', 'api.openai.com'], ['https://api.openai.com:8443/v1', 'api.openai.com:8443'], ['https://us.api.openai.com/v1', 'us.api.openai.com'],
    ['https://api.openai.com.example.net/v1', 'api.openai.com.example.net'], ['https://api.openai.com@example.net/v1', 'example.net'], ['http://localhost:4000', 'localhost:4000'], ['http://[::1]:4000', '[::1]:4000'],
  ]) {
    assert.deepEqual(codexAddress(read({ openai_base_url: url }, [['user', { openai_base_url: url }]]), {}), at(host), url)
    assert.deepEqual(codexAddress(read(provider('mine', url), [['user', provider('mine', url)]]), {}), at(host), `${url} of a provider`)
  }
})

for (const type of ['mdm', 'system', 'enterpriseManaged', 'user', 'sessionFlags', 'legacyManagedConfigTomlFromFile', 'legacyManagedConfigTomlFromMdm']) {
  test(`an address that is set in the layer ${type} is seen`, () => {
    for (const config of [{ openai_base_url: URL_THERE }, provider('mine', URL_THERE)]) {
      assert.deepEqual(codexAddress(read(config, [[type, config]]), {}), there)
      assert.equal(codexAddress(read({}, [[type, config, 'made-up reason']]), {}), null, 'a layer that is switched off counts for nothing')
    }
  })
}

test('the layer above decides, and a provider is put together from more than one', () => {
  const official = { openai_base_url: 'https://api.openai.com/v1' }
  const gateway = { openai_base_url: URL_THERE }
  assert.deepEqual(codexAddress(read(gateway, [['legacyManagedConfigTomlFromFile', gateway], ['user', official]]), {}), there)
  assert.equal(codexAddress(read(official, [['legacyManagedConfigTomlFromFile', official], ['user', gateway]]), {}), null)
  const parts = [['user', { model_provider: 'mine' }], ['system', { model_providers: { mine: { name: 'Made up', base_url: URL_THERE } } }]]
  assert.deepEqual(codexAddress(read(provider('mine', URL_THERE), parts), {}), there)
  const renamed = [['user', { model_providers: { mine: { name: 'Mine' } } }], ['system', provider('mine', URL_THERE)]]
  assert.deepEqual(codexAddress(read(provider('mine', URL_THERE), renamed), {}), there)
})

test('a build does not load the person’s settings, and the stricter of the two answers is told', () => {
  const official = { openai_base_url: 'https://api.openai.com/v1' }
  const gateway = { openai_base_url: URL_THERE }
  assert.deepEqual(codexAddress(read(official, [['user', official], ['system', gateway]]), {}), there, 'only builds go elsewhere')
  assert.deepEqual(codexAddress(read(gateway, [['user', gateway]]), {}), there, 'only documents go elsewhere')
  const unknown = { model_provider: 'gone' }
  assert.equal(codexAddress(read(official, [['user', { ...official, model_provider: 'openai' }], ['system', unknown]]), {}), undefined)
  assert.equal(codexAddress(read({ model_provider: 'openai' }, [['user', { model_provider: 'openai' }], ['system', unknown]]), {}), undefined, 'builds are not known')
})

test('company rules put their own providers in place of the person’s', () => {
  const mine = provider('mine', URL_THERE)
  const rules = { allowedModelProviders: ['company'], modelProviders: { company: { name: 'Made up', base_url: 'https://company.example.net/v1' } }, modelProvider: null }
  const company = { model_provider: 'company', model_providers: rules.modelProviders }
  assert.deepEqual(codexAddress(read(company, [], rules), {}), at('company.example.net'))
  assert.deepEqual(codexAddress(read({ ...company, model_provider: 'mine' }, [['user', mine]], rules), {}), at('company.example.net'), 'a build goes to the company, also when Codex starts no document for a provider that is not allowed')
  assert.equal(codexAddress(read({ ...company, model_provider: 'mine' }, [['system', mine]], rules), {}), undefined, 'Codex starts no work at all')
  assert.deepEqual(codexAddress(read(company, [], { ...rules, allowedModelProviders: ['openai', 'company'], modelProvider: 'company' }), {}), at('company.example.net'))
  assert.equal(codexAddress(read({}, [], { ...rules, allowedModelProviders: [] }), {}), undefined)
  assert.equal(codexAddress(read({ model_provider: 'openai', model_providers: {} }, [['user', { openai_base_url: URL_THERE }]], { allowedModelProviders: ['openai'], modelProviders: null, modelProvider: null }), {}), null)
  assert.deepEqual(codexAddress(read(company, [['user', { model_provider: 'company' }], ['system', { model_provider: 'company' }]], { modelProviders: rules.modelProviders }), {}), at('company.example.net'))
  assert.equal(codexAddress(read({}, [], { allowedApprovalPolicies: ['never'] }), {}), null, 'other rules say nothing about the address')
})

test('a provider on the computer itself, one of a cloud and one that is not there', () => {
  const chosen = (id, env = {}) => codexAddress(read({ model_provider: id }, [['user', { model_provider: id }]]), env)
  assert.deepEqual([chosen('ollama'), chosen('lmstudio')], [at('localhost:11434'), at('localhost:1234')])
  assert.deepEqual([chosen('ollama', { CODEX_OSS_PORT: '4000' }), chosen('ollama', { CODEX_OSS_PORT: 'x', CODEX_OSS_BASE_URL: ' ' })], [at('localhost:4000'), at('localhost:11434')])
  assert.deepEqual(chosen('lmstudio', { CODEX_OSS_BASE_URL: URL_THERE }), there)
  for (const id of ['amazon-bedrock', 'amazon-bedrock-runtime', 'gcp', 'gone', 'toString', '__proto__']) assert.equal(chosen(id), undefined, id)
  assert.deepEqual(codexAddress(read(provider('amazon-bedrock', URL_THERE), [['user', provider('amazon-bedrock', URL_THERE)]]), {}), there)
  assert.equal(codexAddress(read(provider('mine'), [['user', provider('mine')]]), {}), null, 'a provider without an address goes to OpenAI')
  assert.equal(codexAddress(read({ openai_base_url: null }), { OPENAI_BASE_URL: URL_THERE }), null, 'Codex does not read this name')
})

test('an answer Legan can’t read for certain is not known, and never OpenAI', () => {
  const [config, rules] = read({}, [['user', {}]])
  for (const answers of [undefined, [], [undefined, rules], [config], [null, rules], [config, null], [config, {}], [{ config: {} }, rules], [{ layers: [] }, rules], [{ config: {}, layers: {} }, rules], [{ config: {}, layers: [null] }, rules], [{ config: {}, layers: [{ name: { type: 'madeUp' }, config: {} }] }, rules]]) {
    assert.equal(codexAddress(answers, {}), undefined, JSON.stringify(answers))
  }
  for (const url of ['not an address', 'ftp://ai.example.net', 'unix:///made-up', 7, {}]) assert.equal(codexAddress(read({ openai_base_url: url }, [['user', { openai_base_url: url }]]), {}), undefined, String(url))
  assert.equal(codexAddress(read({ experimental_thread_config_endpoint: 'http://localhost:1' }, [['user', { experimental_thread_config_endpoint: 'http://localhost:1' }]]), {}), undefined)
  assert.equal(codexAddress(read({ openai_base_url: URL_THERE }, [['user', {}]]), {}), undefined, 'the layers and what Codex uses don’t agree')
})

const KEY = 'a1'.repeat(32)
const ACCOUNT = { account: { type: 'chatgpt', email: 'lan@example.org', planType: 'plus' } }
const FORCED = { modelProvider: 'company', modelProviders: { company: { name: 'Made up' } } }

test('what Codex answers before work is read by its form', () => {
  const says = requirements => codexRules({ id: 2, result: { requirements } })
  for (const free of [null, {}, { modelProvider: null, allowedModelProviders: null }, { modelProviders: FORCED.modelProviders }, { allowedApprovalPolicies: ['never'] }]) assert.equal(says(free), false, JSON.stringify(free))
  for (const decided of [FORCED, { allowedModelProviders: ['openai'] }, { allowedModelProviders: [] }]) assert.equal(says(decided), true, JSON.stringify(decided))
  for (const strange of [undefined, 'none', 7, [], { modelProvider: 7 }, { modelProvider: { id: 'company' } }, { allowedModelProviders: 'openai' }, { allowedModelProviders: [7] }, { ...FORCED, allowedModelProviders: {} }]) assert.equal(says(strange), undefined, JSON.stringify(strange))
  for (const nothing of [undefined, null, {}, { result: null }]) assert.equal(codexRules(nothing), undefined)
  const refused = (code, message) => codexRules({ id: 2, error: { code, message } })
  assert.equal(refused(-32601, 'Method not found'), false)
  assert.equal(refused(-32600, 'Invalid request: unknown variant `configRequirements/read`, expected one of `initialize`'), false)
  assert.equal(refused(-32600, 'failed to load configuration: unknown variant `made-up`'), undefined)
  assert.equal(refused(-32603, 'Internal error'), undefined)
})

const plant = (ctx, what, value) => writeFileSync(join(ctx.dir, `codex.${what}.json`), JSON.stringify(value))
const configured = (ctx, config, requirements = null) => plant(ctx, 'config', { config, layers: [layer(['user', config])], requirements })
const watch = ctx => watchAccounts({ commands: ctx.commands, home: ctx.home, me: async () => ({ accountsKey: KEY }) })
const codexOf = accounts => accounts.report()?.find(a => a.agent === 'codex')
const whole = ctx => readAccount('codex', { command: ctx.commands.codex, home: ctx.home, learnLeft: true })

test('the account says where Codex sends its requests, however it is signed in', async t => {
  const ctx = await setup(t)
  plant(ctx, 'account', ACCOUNT)
  assert.equal((await whole(ctx)).account.address, null)
  configured(ctx, { openai_base_url: URL_THERE })
  const { account } = await whole(ctx)
  assert.deepEqual([account.method, account.label, account.address], ['chatgpt', 'l•••@e•••.org', there])
  plant(ctx, 'account', { account: { type: 'apiKey' } })
  assert.deepEqual((await whole(ctx)).account.address, there)
  withEnv(t, { CODEX_API_KEY: 'sk-PLANTED' })
  const byKey = (await whole(ctx)).account
  assert.deepEqual([byKey.method, byKey.address], ['api_key', there])
  delete process.env.CODEX_API_KEY
  withEnv(t, { LEGAN_FAKE_SIGNED_OUT: '1' })
  plant(ctx, 'account', { account: null, requiresOpenaiAuth: false })
  configured(ctx, provider('mine', URL_THERE))
  const own = (await whole(ctx)).account
  assert.deepEqual([own.method, own.address], ['own_provider', there])
})

test('a Codex that doesn’t answer the question has no address in the report, also when one was known before', async t => {
  const ctx = await setup(t)
  plant(ctx, 'account', ACCOUNT)
  configured(ctx, { openai_base_url: URL_THERE })
  const accounts = watch(ctx)
  await accounts.check()
  assert.deepEqual(codexOf(accounts).address, there)
  plant(ctx, 'config', null)
  await accounts.check()
  assert.ok(codexOf(accounts).fingerprint)
  assert.equal('address' in codexOf(accounts), false)
  configured(ctx, {})
  await accounts.check()
  assert.equal(codexOf(accounts).address, null)
  rmSync(join(ctx.dir, 'codex.account.json'))
  rmSync(join(ctx.dir, 'codex.config.json'))
  writeFileSync(join(ctx.dir, 'codex.status.txt'), 'Logged in using access token')
  await accounts.check()
  assert.ok(codexOf(accounts).fingerprint)
  assert.equal('address' in codexOf(accounts), false)
})

test('the last answer of Codex is kept until it gives another one', async t => {
  const ctx = await setup(t)
  plant(ctx, 'account', ACCOUNT)
  let changes = 0
  const accounts = watchAccounts({ commands: ctx.commands, home: ctx.home, me: async () => ({ accountsKey: KEY }), onChange: () => { changes++ } })
  const look = async answer => {
    plant(ctx, 'config', { config: {}, ...answer })
    const before = changes
    await accounts.check()
    return [accounts.ruled(), changes > before]
  }
  await look({})
  assert.deepEqual(await look({}), [false, false])
  assert.deepEqual(await look({ requirements: FORCED }), [true, true])
  assert.equal((await look({ rules: 'silent' }))[0], true)
  assert.equal((await look({ rules: { error: { code: -32600, message: 'failed to load configuration' } } }))[0], true)
  assert.deepEqual([(await look({}))[0], accounts.ruled()], [false, false])
})

test('a Codex from before the question is not asked it', async t => {
  const ctx = await setup(t)
  plant(ctx, 'config', { config: {}, requirements: FORCED })
  const ask = version => rulesNow({ command: ctx.commands.codex, home: ctx.home, version })
  assert.deepEqual([await ask('0.155.9'), existsSync(join(ctx.dir, 'codex.config.json.asked'))], [false, false])
  assert.deepEqual([await ask('0.156.0'), await ask(undefined)], [true, true])
})

test('what an older runner wrote down about the address of Codex is not reported until it is read again', async t => {
  const ctx = await setup(t)
  plant(ctx, 'account', ACCOUNT)
  configured(ctx, { openai_base_url: URL_THERE })
  const before = watch(ctx)
  await before.check()
  const file = join(ctx.home.home, 'accounts.json')
  const kept = JSON.parse(readFileSync(file, 'utf8'))
  kept.codex.account.address = null
  writeFileSync(file, JSON.stringify(kept))
  const after = watch(ctx)
  assert.equal(codexOf(after).fingerprint, kept.codex.account.fingerprint)
  assert.equal('address' in codexOf(after), false)
  await after.check()
  assert.deepEqual(codexOf(after).address, there)
})

test('a refused sign-in stays refused when its address becomes known, and is tried again when the address changes', () => {
  const account = { agent: 'codex', method: 'chatgpt', fingerprint: 'a', expiresAt: null }
  const refusedAt = '2026-01-01T00:00:00.000Z'
  const seen = address => ({ state: 'in', account: { ...account, address } })
  const known = { account: { ...account, address: there }, refusedAt }
  assert.deepEqual(follow({ account, refusedAt }, seen(there), 0), known)
  assert.deepEqual(follow(known, seen(there), 0), known)
  assert.deepEqual(follow(known, { state: 'in', account }, 0), { account, refusedAt })
  assert.deepEqual(follow(known, { state: 'unclear' }, 0), { account, refusedAt })
  assert.deepEqual(follow(known, seen(null), 0), { account: { ...account, address: null } })
})

test('no key in the settings of Codex reaches a report, a file or a log', async t => {
  const ctx = await setup(t, { backend: { me: { accountsKey: KEY } } })
  plant(ctx, 'account', ACCOUNT)
  const id = 'PLANTED-provider'
  const secret = { name: 'PLANTED-title', base_url: PLANTED, env_key: 'PLANTED_VARIABLE', experimental_bearer_token: 'PLANTED-token', http_headers: { authorization: 'Bearer PLANTED-header' }, query_params: { key: 'PLANTED-parameter' } }
  const config = { model_provider: id, model_providers: { [id]: secret, 'PLANTED-other': secret }, mcp_servers: { 'PLANTED-server': { env: { KEY: 'PLANTED-env' } } } }
  configured(ctx, config, { modelProviders: { [id]: secret } })
  const { runner, lines } = ctx.start({ probeEveryMs: 150 })
  const machine = () => ctx.backend.machines.get(ctx.config.machineId)
  await ctx.backend.until(() => machine().accounts?.find(a => a.agent === 'codex')?.address, 30000, 'the address')
  assert.deepEqual(machine().accounts.find(a => a.agent === 'codex').address, there)
  await runner.close()
  const files = readdirSync(ctx.home.home, { recursive: true, withFileTypes: true }).filter(entry => entry.isFile()).map(entry => [entry.name, readFileSync(join(entry.parentPath, entry.name), 'utf8')])
  assert.ok(files.some(([name, text]) => name === 'accounts.json' && text.split(HOST).length > 1))
  for (const [where, text] of [...files, ...machine().told.map(text => ['report', text]), ['log', lines.join('\n')], ['requests', JSON.stringify(ctx.backend.log)]]) assert.ok(!text.includes('PLANTED'), where)
})

test('Codex is asked about its account and its address in one start', async t => {
  const ctx = await setup(t)
  const started = join(ctx.dir, 'started')
  const command = fakeAgent(ctx.dir, 'counting-codex', `if (process.argv[2] === 'login') { console.log('Logged in using ChatGPT'); process.exit(0) }
require('node:fs').appendFileSync(${JSON.stringify(started)}, '1')
const answers = { 'account/read': ${JSON.stringify(ACCOUNT)}, 'config/read': { config: {}, layers: [] }, 'configRequirements/read': { requirements: null } }
require('node:readline').createInterface({ input: process.stdin }).on('line', line => {
  const { id, method } = JSON.parse(line)
  if (id) console.log(JSON.stringify({ id, result: answers[method] ?? {} }))
})`)
  const { account } = await readAccount('codex', { command, home: ctx.home, learnLeft: true })
  assert.deepEqual([account.address, readFileSync(started, 'utf8')], [null, '1'])
  const { account: beforeWork } = await readAccount('codex', { command, home: ctx.home })
  assert.equal('address' in beforeWork, false)
})

test('the check of the real Codex reads each made-up setting as it should, here with a stand-in', UNIX, async t => {
  const ctx = await setup(t)
  const program = fakeAgent(ctx.dir, 'reading-codex', `const text = require('node:fs').readFileSync(process.env.CODEX_HOME + '/config.toml', 'utf8')
const flag = process.argv.find(arg => arg.startsWith('openai_base_url'))
const value = (from, name) => new RegExp('(?:^|\\\\n)' + name + ' = "([^"]*)"').exec(from)?.[1]
const settings = from => {
  const id = /\\[model_providers\\.(.+)\\]/.exec(from)?.[1]
  return JSON.parse(JSON.stringify({ model_provider: value(from, 'model_provider'), openai_base_url: value(from, 'openai_base_url'), ...(id && { model_providers: { [id]: { base_url: value(from, 'base_url') } } }) }))
}
const user = settings(text)
if (user.model_provider === 'gone') process.exit(1)
const flags = flag ? settings(flag) : {}
const answers = { 'config/read': { config: { ...user, ...flags }, layers: [{ name: { type: 'sessionFlags' }, config: flags }, { name: { type: 'user' }, config: user }] }, 'configRequirements/read': { requirements: null } }
require('node:readline').createInterface({ input: process.stdin }).on('line', line => {
  const { id, method } = JSON.parse(line)
  if (id) console.log(JSON.stringify({ id, result: answers[method] ?? {} }))
})`)
  const found = await Promise.all(OWN_CASES.map((one, i) => look({ ...one, program, folder: join(ctx.dir, `case-${i}`) })))
  assert.deepEqual(found.filter(({ right }) => !right), [])
  assert.ok(found.every(({ line }) => !line.includes('PLANTED')))
  const wrong = await look({ ...OWN_CASES[3], wanted: null, program, folder: join(ctx.dir, 'wrong') })
  assert.deepEqual([wrong.right, wrong.line.startsWith('FAIL')], [false, true])
})

test('another place can ask where Codex sends its requests now, and an answer that fails is not known', async t => {
  const ctx = await setup(t)
  const now = (over = {}) => addressNow('codex', { command: ctx.commands.codex, home: ctx.home, ...over })
  configured(ctx, {})
  assert.equal(await now(), null)
  configured(ctx, { openai_base_url: URL_THERE })
  assert.deepEqual(await now(), there)
  plant(ctx, 'config', null)
  assert.equal(await now(), undefined)
  configured(ctx, {})
  assert.deepEqual([await now({ command: join(ctx.dir, 'no-codex') }), await now({ command: null }), await now({ home: null }), await now({ signal: AbortSignal.abort() }), await addressNow('codex')], Array(5).fill(undefined))
})

test('changed settings of Codex are a reason to ask again at once, and not more than once a minute, also when the computer’s clock is set back', async t => {
  const ctx = await setup(t)
  const own = join(ctx.dir, 'own-codex')
  mkdirSync(own)
  withEnv(t, { CODEX_HOME: own })
  plant(ctx, 'account', ACCOUNT)
  configured(ctx, {})
  let now = 0
  const accounts = watchAccounts({ commands: ctx.commands, home: ctx.home, me: async () => ({ accountsKey: KEY }), clock: () => -now, ticks: () => now })
  await accounts.check()
  assert.deepEqual([codexOf(accounts).address, accounts.due()], [null, false])
  configured(ctx, { openai_base_url: URL_THERE })
  writeFileSync(join(own, 'config.toml'), 'model = "PLANTED"')
  assert.equal(accounts.due(), true)
  await accounts.check()
  assert.deepEqual([codexOf(accounts).address, accounts.due()], [there, false])
  writeFileSync(join(own, 'config.toml'), 'model = "PLANTED-longer"')
  assert.equal(accounts.due(), false, 'a Codex that writes its own settings is not started again and again')
  now = 60_000
  assert.equal(accounts.due(), true)
})

test('a changed address goes out at once, without waiting for the next look at the computer', async t => {
  const ctx = await setup(t)
  const own = join(ctx.dir, 'own-codex')
  mkdirSync(own)
  withEnv(t, { CODEX_HOME: own })
  plant(ctx, 'account', ACCOUNT)
  configured(ctx, {})
  ctx.start({ wakeCheckMs: 100 })
  const reported = () => ctx.backend.machines.get(ctx.config.machineId).accounts?.find(a => a.agent === 'codex')
  await ctx.backend.until(() => reported()?.address === null, 30000, 'the first address')
  const before = addressStamp('codex')
  assert.equal(addressStamp('codex'), before)
  configured(ctx, { openai_base_url: URL_THERE })
  writeFileSync(join(own, 'config.toml'), 'model = "made-up"')
  assert.notEqual(addressStamp('codex'), before)
  assert.equal(addressStamp('claude'), undefined)
  await ctx.backend.until(() => reported()?.address?.host === HOST, 30000, 'the changed address')
})

test('each file that can decide the address changes the stamp, and nothing of its text is in it', async t => {
  const ctx = await setup(t)
  const [own, company] = ['own-codex', 'company'].map(name => join(ctx.dir, name))
  for (const folder of [own, company]) mkdirSync(folder)
  const stamp = () => settingsStamp({ own, company })
  const seen = [stamp()]
  for (const file of [join(own, 'config.toml'), join(own, 'managed_config.toml'), ...['config.toml', 'managed_config.toml', 'requirements.toml'].map(name => join(company, name))]) {
    writeFileSync(file, 'PLANTED')
    seen.push(stamp())
    assert.equal(stamp(), seen.at(-1))
  }
  assert.equal(new Set(seen).size, seen.length)
  assert.ok(!seen.join().includes('PLANTED'))
})

const timed = async work => {
  const began = performance.now()
  const found = await work()
  return { found, ms: performance.now() - began }
}

test('a Codex that never says its address holds up a look only for a short time, and the address is not known', async t => {
  const ctx = await setup(t)
  const command = fakeAgent(ctx.dir, 'quiet-codex', `if (process.argv[2] === 'login') { console.log('Logged in using ChatGPT'); process.exit(0) }
const answers = { initialize: {}, 'account/read': ${JSON.stringify(ACCOUNT)}, 'account/rateLimits/read': {} }
require('node:readline').createInterface({ input: process.stdin }).on('line', line => {
  const { id, method } = JSON.parse(line)
  if (id && answers[method]) console.log(JSON.stringify({ id, result: answers[method] }))
})`)
  t.after(() => codexEnded(command))
  const look = () => timed(() => readAccount('codex', { command, home: ctx.home, learnLeft: true }))
  const signedIn = await look()
  assert.deepEqual([signedIn.found.account.label, 'address' in signedIn.found.account], ['l•••@e•••.org', false])
  withEnv(t, { CODEX_API_KEY: 'sk-PLANTED' })
  const byKey = await look()
  assert.deepEqual([byKey.found.state, byKey.found.account.method, 'address' in byKey.found.account], ['in', 'api_key', false])
  for (const { ms } of [signedIn, byKey]) assert.ok(ms < 8000, `${ms} ms`)
})

test('with a key a look does not wait for a busy Codex, and its address is asked again later', async t => {
  const ctx = await setup(t)
  const go = join(ctx.dir, 'go')
  const command = fakeAgent(ctx.dir, 'busy-codex', `const fs = require('node:fs')
if (process.argv[2] === 'debug') {
  const waiting = setInterval(() => { if (fs.existsSync(${JSON.stringify(go)})) { clearInterval(waiting); console.log('{}') } }, 20)
  return
}
const answers = { initialize: {}, 'config/read': { config: {}, layers: [] }, 'configRequirements/read': { requirements: null } }
require('node:readline').createInterface({ input: process.stdin }).on('line', line => {
  const { id, method } = JSON.parse(line)
  if (id) console.log(JSON.stringify({ id, result: answers[method] }))
})`)
  t.after(() => codexEnded(command))
  withEnv(t, { CODEX_API_KEY: 'sk-PLANTED' })
  let now = 0
  const accounts = watchAccounts({ commands: { ...ctx.commands, codex: command }, home: ctx.home, me: async () => ({ accountsKey: KEY }), clock: () => -now, ticks: () => now })
  await accounts.check()
  assert.equal(codexOf(accounts).address, null)
  const list = codexPrints(command, ['debug', 'models'], ctx.dir, { answerMs: 60_000 })
  const { ms } = await timed(() => accounts.check())
  assert.ok(ms < 8000, `${ms} ms`)
  assert.deepEqual([codexOf(accounts).method, 'address' in codexOf(accounts), accounts.due()], ['api_key', false, false])
  writeFileSync(go, '')
  assert.equal(await list, '{}\n')
  now = 60_000
  assert.equal(accounts.due(), true)
  await accounts.check()
  assert.deepEqual([codexOf(accounts).address, accounts.due()], [null, false])
})
