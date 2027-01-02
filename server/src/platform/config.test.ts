import assert from 'node:assert/strict'
import { test } from 'node:test'
import list from './products.json' with { type: 'json' }
import { loadConfig, type Config } from './index.ts'

const base = { DATABASE_URL: 'postgres://legan@127.0.0.1/legan', SITE_ORIGIN: 'https://legan.app' }
const SHA = '0123456789abcdef0123456789abcdef01234567'

test('the server binds every IPv4 address unless HOST says otherwise', () => {
  assert.equal(loadConfig(base).host, '0.0.0.0')
  assert.equal(loadConfig({ ...base, HOST: '::' }).host, '::')
  assert.throws(() => loadConfig({ ...base, HOST: ' ' }), /HOST/)
})

test('the version is the Railway commit, then LEGAN_VERSION, then the package version', () => {
  assert.equal(loadConfig(base).version, '0.1.1')
  assert.equal(loadConfig({ ...base, LEGAN_VERSION: SHA }).version, SHA)
  assert.equal(loadConfig({ ...base, LEGAN_VERSION: 'stale', RAILWAY_GIT_COMMIT_SHA: SHA }).version, SHA)
  assert.equal(loadConfig({ ...base, LEGAN_VERSION: '', RAILWAY_GIT_COMMIT_SHA: ' ' }).version, '0.1.1')
})

test('CHANNELS_TOKEN_KEY is 32 bytes of base64 or absent, and never prints', () => {
  const key = Buffer.alloc(32, 7).toString('base64')
  const config = loadConfig({ ...base, CHANNELS_TOKEN_KEY: key })
  assert.deepEqual(Buffer.from(config.channels.tokenKey?.reveal() ?? []), Buffer.alloc(32, 7))
  assert.equal(JSON.stringify(config.channels).includes(key), false)
  assert.equal(loadConfig(base).channels.tokenKey, null)
  assert.equal(loadConfig({ ...base, CHANNELS_TOKEN_KEY: ' ' }).channels.tokenKey, null)
  assert.throws(() => loadConfig({ ...base, CHANNELS_TOKEN_KEY: Buffer.alloc(16).toString('base64') }), /CHANNELS_TOKEN_KEY: must be 32 random bytes/)
  assert.throws(() => loadConfig({ ...base, CHANNELS_TOKEN_KEY: 'not base64 at all!' }), /CHANNELS_TOKEN_KEY/)
})

test('the hourly limits for messages are 20 pieces of work and 60 chat turns unless they are set', () => {
  assert.deepEqual(loadConfig(base).channels.perHour, { work: 20, chat: 60 })
  assert.deepEqual(loadConfig({ ...base, CHANNELS_WORK_PER_HOUR: '5', CHANNELS_CHAT_TURNS_PER_HOUR: '100' }).channels.perHour, { work: 5, chat: 100 })
  assert.throws(() => loadConfig({ ...base, CHANNELS_WORK_PER_HOUR: '0' }), /CHANNELS_WORK_PER_HOUR/)
})

test('loopback proxy addresses are off by default and refused anywhere but a local site', () => {
  assert.equal(loadConfig(base).loopbackProxies, false)
  assert.throws(() => loadConfig({ ...base, LEGAN_LOOPBACK_PROXIES: 'on' }), /LEGAN_LOOPBACK_PROXIES: works only when SITE_ORIGIN is localhost/)
  assert.throws(() => loadConfig({ ...base, SITE_ORIGIN: 'https://localhost.example.com', LEGAN_LOOPBACK_PROXIES: 'on' }), /works only when/)
  assert.equal(loadConfig({ ...base, SITE_ORIGIN: 'http://localhost:5173', LEGAN_LOOPBACK_PROXIES: 'on' }).loopbackProxies, true)
  assert.throws(() => loadConfig({ ...base, SITE_ORIGIN: 'http://localhost:5173', TASK_ORIGIN: 'https://task.legan.app', LEGAN_LOOPBACK_PROXIES: 'on' }), /LEGAN_LOOPBACK_PROXIES: works only when TASK_ORIGIN is localhost/)
  assert.equal(loadConfig({ ...base, SITE_ORIGIN: 'http://localhost:5173', TASK_ORIGIN: 'http://127.0.0.1:5174', LEGAN_LOOPBACK_PROXIES: 'on' }).loopbackProxies, true)
  assert.throws(() => loadConfig({ ...base, SITE_ORIGIN: 'http://localhost:5173', FACTORY_ORIGIN: 'https://factory.legan.app', LEGAN_LOOPBACK_PROXIES: 'on' }), /works only when FACTORY_ORIGIN is localhost/)
})

const elsewhere = { ...base, SITE_ORIGIN: 'https://legan.test' }

test('anywhere but the published site an app has an address only when a setting names it, by the same rules', () => {
  assert.deepEqual([loadConfig(elsewhere).taskOrigin, loadConfig(elsewhere).apps, loadConfig(elsewhere).ownOrigins], ['https://legan.test', {}, ['https://legan.test']])
  assert.equal(loadConfig({ ...elsewhere, TASK_ORIGIN: '' }).taskOrigin, 'https://legan.test')
  assert.deepEqual(loadConfig({ ...elsewhere, TASK_ORIGIN: 'https://legan.test', FACTORY_ORIGIN: '' }).ownOrigins, ['https://legan.test'])
  const both = loadConfig({ ...elsewhere, TASK_ORIGIN: 'https://Task.Legan.test:443/inbox?x=1', FACTORY_ORIGIN: 'https://Factory.legan.test/x' })
  assert.deepEqual([both.siteOrigin, both.taskOrigin, both.apps], ['https://legan.test', 'https://task.legan.test', { task: 'https://task.legan.test', factory: 'https://factory.legan.test' }])
  assert.deepEqual(both.ownOrigins, ['https://legan.test', 'https://task.legan.test', 'https://factory.legan.test'])
  assert.throws(() => loadConfig({ ...elsewhere, TASK_ORIGIN: 'task.legan.test' }), /TASK_ORIGIN/)
  const next = loadConfig({ ...elsewhere, TASK_ORIGIN: 'https://task.legan.test', OFFICE_ORIGIN: 'https://office.legan.test' })
  assert.equal(next.taskOrigin, 'https://office.legan.test')
  assert.deepEqual(next.apps, { office: 'https://office.legan.test', task: 'https://task.legan.test' })
})

type Products = NonNullable<Parameters<typeof loadConfig>[1]>
const isTask = (product: Products['products'][number]) => product.key === 'task'

test('on the published site the list gives every address, so a new product and Office need no setting, and an address that is not open is refused', () => {
  const two = { ...list, products: list.products.filter(product => product.key === 'task' || product.key === 'factory') }
  const today = loadConfig(base, two)
  assert.deepEqual([today.siteOrigin, today.taskOrigin], ['https://legan.app', 'https://office.legan.app'])
  assert.deepEqual(today.ownOrigins, ['https://legan.app', 'https://office.legan.app', 'https://task.legan.app', 'https://factory.legan.app'])
  assert.deepEqual(today.apps, { office: 'https://office.legan.app', task: 'https://task.legan.app', factory: 'https://factory.legan.app' })
  const crm = { key: 'crm', address: 'https://crm.legan.app', open: true, pages: ['customers'], oldAddresses: [] }
  const more = loadConfig(base, { ...two, products: [...two.products, crm] })
  assert.equal(more.apps['crm'], 'https://crm.legan.app')
  assert.deepEqual(more.ownOrigins, ['https://legan.app', 'https://office.legan.app', 'https://task.legan.app', 'https://factory.legan.app', 'https://crm.legan.app'])
  for (const env of [base, { ...base, TASK_ORIGIN: 'https://task.legan.app', FACTORY_ORIGIN: 'https://factory.legan.app' }]) assert.equal(loadConfig(env).taskOrigin, 'https://office.legan.app')
  const before = { ...two, products: two.products.map(product => (isTask(product) ? { ...product, address: 'https://task.legan.app', nextAddress: 'https://office.legan.app', oldAddresses: [] } : product)) }
  assert.equal(loadConfig(base, before).taskOrigin, 'https://task.legan.app')
  assert.deepEqual([...loadConfig(base, before).ownOrigins].toSorted(), [...today.ownOrigins].toSorted())
})

test('a ready address is accepted before it opens and in the same way after it, never as the main one, and a closed one that is not ready is refused', () => {
  const crm = { key: 'crm', address: 'https://crm.legan.app', pages: ['customers'], oldAddresses: [] }
  const at = (state: { open: boolean; ready?: boolean }) => loadConfig(base, { ...list, products: [...list.products, { ...crm, ...state }] })
  const [closed, ready, open] = [at({ open: false }), at({ open: false, ready: true }), at({ open: true })]
  assert.equal(closed.ownOrigins.includes(crm.address), false)
  assert.deepEqual([ready.apps, ready.ownOrigins, ready.taskOrigin], [open.apps, open.ownOrigins, 'https://office.legan.app'])
  assert.equal(ready.apps['crm'], crm.address)
  for (const { address } of list.products) assert.ok(loadConfig(base).ownOrigins.includes(address), address)
})

test('an address without http or https is refused, because its origin reads as null and would let any sandboxed page in', () => {
  for (const name of ['SITE_ORIGIN', 'TASK_ORIGIN', 'FACTORY_ORIGIN']) {
    for (const value of ['legan.app:443', 'data:text/html,x', 'ftp://legan.app']) assert.throws(() => loadConfig({ ...base, [name]: value }), new RegExp(name), `${name}=${value}`)
  }
})

test('jobs follow the one rule unless ROUTER says off, and a misspelt value is refused', () => {
  assert.deepEqual([loadConfig(base).router, loadConfig({ ...base, ROUTER: 'off' }).router], [true, false])
  assert.throws(() => loadConfig({ ...base, ROUTER: 'Off' }), /ROUTER/)
})

test('messages into work that goes on are off until MESSAGES_NOW says on, and a misspelt value is refused', () => {
  assert.deepEqual([{}, { MESSAGES_NOW: 'off' }, { MESSAGES_NOW: 'on' }].map(env => loadConfig({ ...base, ...env }).messagesNow), [false, false, true])
  for (const wrong of ['yes', 'On', '']) assert.throws(() => loadConfig({ ...base, MESSAGES_NOW: wrong }), /MESSAGES_NOW/)
})

const ownSources = (env: Record<string, string>) => loadConfig({ ...base, ...env }).ownSourcesFor

test('nobody uses an AI address with a key until OWN_SOURCES says so, its list holds workspace ids, and a misspelt value is refused', () => {
  const workspace = `acct_${'0'.repeat(26)}`
  assert.deepEqual([ownSources({}), ownSources({ OWN_SOURCES: 'on' })], [{ mode: 'off', accounts: new Set() }, { mode: 'on', accounts: new Set() }])
  assert.deepEqual(ownSources({ OWN_SOURCES: 'list', OWN_SOURCES_ACCOUNTS: ` ${workspace}, ` }), { mode: 'list', accounts: new Set([workspace]) })
  for (const wrong of ['yes', 'On', '']) assert.throws(() => ownSources({ OWN_SOURCES: wrong }), /OWN_SOURCES/)
})

test('nobody gives Codex a text from someone else until CODEX_OUTSIDE_TEXT says so, for the workspaces on its list or for all, and Claude Code always gets it', () => {
  const [mine, other] = [`acct_${'0'.repeat(26)}`, `acct_${'1'.repeat(26)}`]
  const open = (env: Record<string, string>) => [mine, other].map(workspace => ['claude', 'codex'].filter(loadConfig({ ...base, ...env }).outsideTextFor(workspace)))
  assert.deepEqual(open({}), [['claude'], ['claude']])
  assert.deepEqual(open({ CODEX_OUTSIDE_TEXT_ACCOUNTS: mine }), [['claude'], ['claude']])
  assert.deepEqual(open({ CODEX_OUTSIDE_TEXT: 'list', CODEX_OUTSIDE_TEXT_ACCOUNTS: mine }), [['claude', 'codex'], ['claude']])
  assert.deepEqual(open({ CODEX_OUTSIDE_TEXT: 'on' }), [['claude', 'codex'], ['claude', 'codex']])
  for (const wrong of ['yes', 'On', '']) assert.throws(() => open({ CODEX_OUTSIDE_TEXT: wrong }), /CODEX_OUTSIDE_TEXT/)
})

test('new decks come from the new engine unless the setting says off, and a misspelt value is refused', () => {
  assert.equal(loadConfig(base).decks.on, true)
  assert.equal(loadConfig({ ...base, DECK_ENGINE: 'on' }).decks.on, true)
  assert.equal(loadConfig({ ...base, DECK_ENGINE: 'off' }).decks.on, false)
  assert.throws(() => loadConfig({ ...base, DECK_ENGINE: 'Off' }), /DECK_ENGINE/)
})

test('up to two deck calls run at once, and the memory all deck processes share holds at least one of them', () => {
  const { working, memoryMb, togetherMb } = loadConfig(base).decks
  assert.deepEqual([working, memoryMb, togetherMb], [2, 700, 1_940])
  assert.equal(loadConfig({ ...base, DECK_MEMORY_MB: '900', DECKS_TOGETHER_MB: '900' }).decks.togetherMb, 900)
  assert.throws(() => loadConfig({ ...base, DECK_MEMORY_MB: '900', DECKS_TOGETHER_MB: '899' }), /DECKS_TOGETHER_MB/)
})

test('the workspaces that may build, those whose builds wait at a plan limit, those that may try Windows, those that may have a hub and those that may use an address of their own are the ids in their setting, nobody when it is not set, and a wrong entry stops the server without showing it', () => {
  const [one, two] = [`acct_${'0'.repeat(26)}`, `acct_${'1'.repeat(26)}`]
  for (const [name, read] of [['FACTORY_BUILDERS', (config: Config) => config.factoryBuilders], ['FACTORY_LIMIT_HOLD', (config: Config) => config.factoryLimitHold], ['WINDOWS_TRIES', (config: Config) => config.windowsTries], ['HUB_ACCOUNTS', (config: Config) => config.hub.accounts], ['OWN_SOURCES_ACCOUNTS', (config: Config) => config.ownSourcesFor.accounts]] as const) {
    for (const none of [undefined, '', ' ', ',']) assert.deepEqual([...read(loadConfig({ ...base, [name]: none }))], [])
    assert.deepEqual([...read(loadConfig({ ...base, [name]: ` ${one}, ${two},${one}` }))], [one, two])
    for (const wrong of ['owner@example.com', '*', `${one} ${two}`, `${one};${two}`]) {
      assert.throws(() => loadConfig({ ...base, [name]: wrong }), (error: Error) => error.message.includes(`${name}: must be workspace ids`) && !error.message.includes(wrong))
    }
  }
})

test('bots connected earlier are left alone unless TELEGRAM_BUTTONS is on', () => {
  assert.equal(loadConfig(base).channels.telegramButtons, false)
  assert.equal(loadConfig({ ...base, TELEGRAM_BUTTONS: 'on' }).channels.telegramButtons, true)
  assert.throws(() => loadConfig({ ...base, TELEGRAM_BUTTONS: 'yes' }), /TELEGRAM_BUTTONS/)
})

test('the conversation is off unless BOT_THREAD says so, its list holds workspace ids, and a wrong entry stops the server without showing it', () => {
  const [one, two] = [`acct_${'0'.repeat(26)}`, `acct_${'1'.repeat(26)}`]
  assert.deepEqual(loadConfig(base).bot, { thread: 'off', accounts: new Set(), notices: true })
  assert.deepEqual(loadConfig({ ...base, BOT_THREAD: 'list', BOT_THREAD_ACCOUNTS: ` ${one}, ${two},` }).bot, { thread: 'list', accounts: new Set([one, two]), notices: true })
  assert.throws(() => loadConfig({ ...base, BOT_THREAD: 'On' }), /BOT_THREAD/)
  assert.throws(() => loadConfig({ ...base, BOT_THREAD_ACCOUNTS: 'owner@example.com' }), (error: Error) => /BOT_THREAD_ACCOUNTS: must be workspace ids/.test(error.message) && !error.message.includes('owner@'))
})

test('Legan writes first unless BOT_NOTICES is off, and a wrong value stops the server', () => {
  for (const [value, notices] of [['on', true], ['off', false]] as const) assert.equal(loadConfig({ ...base, BOT_NOTICES: value }).bot.notices, notices)
  for (const wrong of ['', 'Off', 'false', '0']) assert.throws(() => loadConfig({ ...base, BOT_NOTICES: wrong }), /BOT_NOTICES/)
})

const hub = (env: Record<string, string>) => {
  const { mode, accounts } = loadConfig({ ...base, ...env }).hub
  return [mode, ...accounts]
}

test('nobody has a hub until the setting says so, and a misspelt value is refused', () => {
  const workspace = `acct_${'0'.repeat(26)}`
  assert.deepEqual(hub({}), ['off'])
  assert.deepEqual(hub({ HUB: 'on' }), ['on'])
  assert.deepEqual(hub({ HUB: 'list', HUB_ACCOUNTS: ` ${workspace}, ` }), ['list', workspace])
  assert.throws(() => loadConfig({ ...base, HUB: 'yes' }), /HUB/)
})

const mcp = (env: Record<string, string>) => loadConfig({ ...base, SITE_ORIGIN: 'https://legan.app', BACKEND_ORIGIN: 'https://api-one.up.railway.app', ...env }).mcp

test('no outside agent connects until MCP says so, and a misspelt value is refused', () => {
  assert.deepEqual([mcp({}), mcp({ MCP: 'on' })], [{ mode: 'off', accounts: new Set(), host: null }, { mode: 'on', accounts: new Set(), host: null }])
  for (const wrong of ['yes', 'On', '']) assert.throws(() => mcp({ MCP: wrong }), /MCP: /)
})

test('MCP=list needs workspaces in MCP_ACCOUNTS, and the server says so when there is none', () => {
  const workspace = `acct_${'0'.repeat(26)}`
  assert.deepEqual(mcp({ MCP: 'list', MCP_ACCOUNTS: ` ${workspace}, ` }), { mode: 'list', accounts: new Set([workspace]), host: null })
  assert.throws(() => mcp({ MCP: 'list' }), /MCP_ACCOUNTS: required when MCP is list/)
  for (const none of ['', ' , ']) assert.throws(() => mcp({ MCP: 'list', MCP_ACCOUNTS: none }), /MCP_ACCOUNTS: required when MCP is list/)
  assert.deepEqual([mcp({ MCP: 'off', MCP_ACCOUNTS: '' }).mode, mcp({ MCP: 'on', MCP_ACCOUNTS: '' }).mode], ['off', 'on'])
})

test('MCP_HOST is a bare name, and empty is the same as not set', () => {
  assert.equal(mcp({ MCP_HOST: 'mcp.legan.app' }).host, 'mcp.legan.app')
  assert.equal(mcp({ MCP_HOST: ' ' }).host, null)
  for (const wrong of ['https://mcp.legan.app', 'mcp.legan.app:443', 'mcp.legan.app.', 'Mcp.legan.app', 'mcp']) assert.throws(() => mcp({ MCP_HOST: wrong }), /MCP_HOST: must be a lowercase name like mcp\.legan\.app/, wrong)
})

test('MCP_HOST lies under SITE_ORIGIN', () => {
  for (const name of ['mcp.example.com', 'mcp-legan.app', 'mcp.legan.app.example.com']) assert.throws(() => mcp({ MCP_HOST: name }), /MCP_HOST: must be a name under the address in SITE_ORIGIN/, name)
})

test('MCP_HOST begins with mcp', () => {
  for (const name of ['agents.legan.app', 'my-mcp.legan.app']) assert.throws(() => mcp({ MCP_HOST: name }), /MCP_HOST: must begin with mcp/, name)
})

test('MCP_HOST and RUNNER_HOST are never the same name', () => {
  const both = { MCP_HOST: 'mcp.legan.app', RUNNER_HOST: 'runner.legan.app' }
  assert.equal(mcp(both).host, 'mcp.legan.app')
  for (const name of Object.values(both)) assert.throws(() => mcp({ MCP_HOST: name, RUNNER_HOST: name }), /_HOST: must begin with/, name)
})

test('MCP_HOST is not the host of BACKEND_ORIGIN, which has to be set', () => {
  assert.throws(() => mcp({ MCP_HOST: 'mcp.legan.app', BACKEND_ORIGIN: 'https://mcp.legan.app' }), /MCP_HOST: must not be the host of BACKEND_ORIGIN/)
  assert.throws(() => mcp({ MCP_HOST: 'mcp.legan.app', BACKEND_ORIGIN: '' }), /MCP_HOST: needs BACKEND_ORIGIN/)
})

test('MCP_HOST is no address people open, old and coming ones included', () => {
  const product = { key: 'mcp', address: 'https://mcp.legan.app', nextAddress: 'https://mcp-next.legan.app', open: false, pages: '*', oldAddresses: ['https://mcp-old.legan.app'] }
  const load = (name: string) => loadConfig({ ...base, SITE_ORIGIN: 'https://legan.app', BACKEND_ORIGIN: 'https://api-one.up.railway.app', MCP_HOST: name }, { site: 'https://legan.app', products: [product] })
  for (const name of ['mcp.legan.app', 'mcp-next.legan.app', 'mcp-old.legan.app']) assert.throws(() => load(name), /MCP_HOST: must not be an address people open/, name)
  assert.equal(load('mcp-agents.legan.app').mcp.host, 'mcp-agents.legan.app')
  assert.throws(() => mcp({ TASK_ORIGIN: 'https://mcp.legan.app', MCP_HOST: 'mcp.legan.app' }), /MCP_HOST: must not be an address people open/)
})

const subagents = (env: Record<string, string>) => loadConfig({ ...base, ...env }).subagents

test('no agent works with other chats until SUBAGENTS says so, and a misspelt value is refused', () => {
  assert.deepEqual([subagents({}).mode, subagents({ SUBAGENTS: 'on' }).mode], ['off', 'on'])
  for (const wrong of ['yes', 'On', '']) assert.throws(() => subagents({ SUBAGENTS: wrong }), /SUBAGENTS: /)
})

test('SUBAGENTS=list needs workspaces in SUBAGENTS_ACCOUNTS, and the server says so when there is none', () => {
  const workspace = `acct_${'0'.repeat(26)}`
  const listed = subagents({ SUBAGENTS: 'list', SUBAGENTS_ACCOUNTS: ` ${workspace}, ` })
  assert.deepEqual([listed.mode, listed.accounts], ['list', new Set([workspace])])
  assert.throws(() => subagents({ SUBAGENTS: 'list' }), /SUBAGENTS_ACCOUNTS: required when SUBAGENTS is list/)
  for (const none of ['', ' , ']) assert.throws(() => subagents({ SUBAGENTS: 'list', SUBAGENTS_ACCOUNTS: none }), /SUBAGENTS_ACCOUNTS: required when SUBAGENTS is list/)
  assert.throws(() => subagents({ SUBAGENTS: 'list', SUBAGENTS_ACCOUNTS: 'somebody' }), /SUBAGENTS_ACCOUNTS: must be workspace ids/)
})

test('SUBAGENTS is on for nobody, for the named workspaces only, or for everybody', () => {
  const [named, other] = [`acct_${'0'.repeat(26)}`, `acct_${'1'.repeat(26)}`]
  const on = (SUBAGENTS: string) => [named, other].map(subagents({ SUBAGENTS, SUBAGENTS_ACCOUNTS: named }).on)
  assert.deepEqual([on('off'), on('list'), on('on')], [[false, false], [true, false], [true, true]])
})

const office = (env: Record<string, string>) => loadConfig({ ...base, ...env }).office

test('Office is open to everybody until OFFICE says so, and a list needs workspaces', () => {
  const [named, other] = [`acct_${'0'.repeat(26)}`, `acct_${'1'.repeat(26)}`]
  const on = (env: Record<string, string>) => [named, other].map(office(env).on)
  assert.deepEqual([on({}), on({ OFFICE: 'on' }), on({ OFFICE: 'list', OFFICE_ACCOUNTS: named }), on({ OFFICE: 'off', OFFICE_ACCOUNTS: named })], [[true, true], [true, true], [true, false], [false, false]])
  for (const none of ['', ' , ']) assert.throws(() => office({ OFFICE: 'list', OFFICE_ACCOUNTS: none }), /OFFICE_ACCOUNTS: required when OFFICE is list/)
  assert.throws(() => office({ OFFICE: 'list', OFFICE_ACCOUNTS: 'somebody' }), /OFFICE_ACCOUNTS: must be workspace ids/)
  for (const wrong of ['yes', 'Off', '']) assert.throws(() => office({ OFFICE: wrong }), /OFFICE: /)
})

const builders = (value: string) => loadConfig({ ...base, FACTORY_BUILDERS: value }).factoryBuilders

test('FACTORY_BUILDERS opens building for everybody only with exactly all', () => {
  assert.equal(builders(' all '), 'all')
  for (const wrong of ['ALL', 'All', `all,acct_${'0'.repeat(26)}`]) assert.throws(() => builders(wrong), /FACTORY_BUILDERS/)
})

const invitationsFor = (value?: string) => loadConfig({ ...base, INVITES_OPEN_FOR: value }).invitesOpenFor

test('invitations open for listed workspaces or all and stay closed by default', () => {
  const one = 'acct_' + '0'.repeat(26)
  const two = 'acct_' + '1'.repeat(26)
  for (const empty of [undefined, '', ' ', ',']) assert.deepEqual(invitationsFor(empty), new Set())
  assert.deepEqual(invitationsFor(` ${one}, ${two},${one}`), new Set([one, two]))
  assert.equal(invitationsFor(' all '), 'all')
  for (const wrong of ['*', 'ALL', 'private-value', `all,${one}`]) {
    assert.throws(() => invitationsFor(wrong), (error: Error) => error.message.includes('INVITES_OPEN_FOR') && !error.message.includes(wrong))
  }
})

const factoryMembersFor = (value?: string) => loadConfig({ ...base, FACTORY_MEMBERS_FOR: value }).factoryMembersFor

test('the software factory for members opens for listed workspaces or all and stays closed by default', () => {
  const one = 'acct_' + '0'.repeat(26)
  const two = 'acct_' + '1'.repeat(26)
  for (const empty of [undefined, '', ' ', ',']) assert.deepEqual(factoryMembersFor(empty), new Set())
  assert.deepEqual(factoryMembersFor(` ${one}, ${two},${one}`), new Set([one, two]))
  assert.equal(factoryMembersFor(' all '), 'all')
  for (const wrong of ['*', 'ALL', 'private-value', `all,${one}`]) {
    assert.throws(() => factoryMembersFor(wrong), (error: Error) => error.message.includes('FACTORY_MEMBERS_FOR') && !error.message.includes(wrong))
  }
})
