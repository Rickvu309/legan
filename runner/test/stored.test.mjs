import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { buildArgs } from '../agents.mjs'
import { legan } from '../home.mjs'
import { hubUse, useSecrets } from '../hub-join.mjs'
import { hubSecrets, hubStore } from '../hub-store.mjs'
import { mayOpen } from '../reach.mjs'
import { redact } from '../redact.mjs'
import { fakeAgent } from './fake-agents.mjs'
import { setup, withEnv } from './harness.mjs'

const UNIX = { skip: process.platform === 'win32' && 'stand-ins and links are for Linux and macOS' }

function fresh(t) {
  const dir = mkdtempSync(join(tmpdir(), 'legan-stored-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  return legan(join(dir, 'home'))
}
const account = (id, key, on = true) => ({ id, kind: 'key', label: id, form: 'anthropic', address: 'https://provider.example', key, models: null, on })

test('every key saved on this computer is known: its own, of its sources, of the accounts of its hub and of the hub it uses', t => {
  const home = legan(fresh(t).home)
  assert.deepEqual([home.secrets(), hubSecrets(home), useSecrets(home)], [[], [], []])
  assert.equal(existsSync(home.home), false)
  home.writeConfig({ token: 'made-up-device' })
  home.writeSources({ own: { key: 'made-up-source' } })
  hubStore(home).saveAccounts([account('on', 'made-up-account'), account('off', 'made-up-account-off', false), account('local', null), account('short', 'short')])
  hubUse(home).save({ join: 'join_1', key: 'made-up-hub-key', address: '100.64.0.1:4200', device: { id: 'n1', user: '7' } })
  assert.deepEqual(home.secrets(), ['made-up-device', 'made-up-source', 'made-up-account', 'made-up-account-off', 'made-up-hub-key'])
})

test('asking for the keys of a hub makes no folder', t => {
  const home = fresh(t)
  home.writeConfig({ token: 'made-up-device' })
  assert.deepEqual([hubSecrets(home), useSecrets(home), home.secrets()], [[], [], ['made-up-device']])
  assert.equal(existsSync(join(home.home, 'hub')), false)
})

test('a list that can’t be read keeps the other keys known', t => {
  const home = fresh(t)
  home.writeConfig({ token: 'made-up-device' })
  hubStore(home).saveAccounts([null, account('on', 'made-up-account')])
  assert.deepEqual(home.secrets(), ['made-up-device', 'made-up-account'])
  writeFileSync(join(home.home, 'hub', 'accounts.json'), '{')
  assert.deepEqual(legan(home.home).secrets(), ['made-up-device'])
})

test('a key that was read once stays known while its list can’t be read', t => {
  const home = fresh(t)
  home.writeConfig({ token: 'made-up-device' })
  home.writeSources({ own: { key: 'made-up-source' } })
  hubStore(home).saveAccounts([account('on', 'made-up-account')])
  hubUse(home).save({ join: 'join_1', key: 'made-up-hub-key', address: '100.64.0.1:4200', device: { id: 'n1', user: '7' } })
  const all = ['made-up-device', 'made-up-source', 'made-up-account', 'made-up-hub-key']
  assert.deepEqual(home.secrets(), all)
  for (const file of [['runner.json'], ['sources', 'list.json'], ['hub', 'accounts.json'], ['hub-use.json']]) writeFileSync(join(home.home, ...file), '{')
  assert.deepEqual(home.secrets(), all)
})

const [OWN, SHARED] = ['5a', 'c3'].map(pair => pair.repeat(32))
const put = (home, name, text) => { home.ensure(); writeFileSync(join(home.home, name), text, { mode: 0o600 }) }

test('the two keys of the accounts are known as they are read and as they are written', t => {
  const home = fresh(t)
  put(home, 'accounts.key', OWN)
  put(home, 'accounts.shared-key', `${JSON.stringify({ machineId: 'mach_1', key: SHARED })}\n`)
  assert.deepEqual(home.secrets(), [OWN, SHARED])
  const written = SHARED.replace('c', '\\u0063')
  put(home, 'accounts.shared-key', `{ "machineId": "mach_1", "key" : "${written}" }`)
  put(home, 'accounts.key', `${OWN}\n`)
  assert.deepEqual(legan(home.home).secrets().sort(), [OWN, written, SHARED].sort())
  put(home, 'accounts.shared-key', `{ "key": "${SHARED}", `)
  assert.deepEqual(legan(home.home).secrets(), [OWN, SHARED])
  for (const text of ['', '{}', 'null', '{"key":7}', '{"key":"short"}', 'words']) {
    put(home, 'accounts.key', text)
    put(home, 'accounts.shared-key', text)
    assert.deepEqual(legan(home.home).secrets(), [], text)
    assert.deepEqual(home.secrets().sort(), [OWN, SHARED].sort(), 'what was read once stays known')
  }
})

test('one key of the accounts that can’t be read keeps the other one known', { skip: process.platform === 'win32' || process.getuid?.() === 0 }, t => {
  const home = fresh(t)
  put(home, 'accounts.key', OWN)
  put(home, 'accounts.shared-key', JSON.stringify({ key: SHARED }))
  chmodSync(join(home.home, 'accounts.key'), 0)
  assert.deepEqual(legan(home.home).secrets(), [SHARED])
})

const closedTo = () => {
  const args = buildArgs({ agent: 'claude', model: 'haiku', commands: true })
  return JSON.parse(args[args.indexOf('--settings') + 1]).sandbox.credentials.files.filter(({ mode }) => mode === 'deny').map(({ path }) => path)
}

test('no command of a build may read the keys of the accounts, also when their folder has another place or is a link', UNIX, t => {
  const home = fresh(t)
  put(home, 'accounts.key', OWN)
  put(home, 'accounts.shared-key.77.tmp', SHARED)
  const link = `${home.home}-link`
  symlinkSync(home.home, link)
  t.after(() => rmSync(link, { force: true }))
  const names = ['accounts.key', 'accounts.shared-key']
  for (const at of [home.home, link]) {
    withEnv(t, { LEGAN_HOME: at })
    const closed = closedTo()
    for (const folder of new Set([at, home.home])) for (const name of [...names, 'accounts.shared-key.77.tmp']) assert.ok(closed.includes(join(folder, name)), join(folder, name))
    assert.equal(new Set(closed).size, closed.length)
    for (const name of names) assert.equal(mayOpen(join(at, name)), null, 'and no folder that holds one is opened')
  }
  delete process.env.LEGAN_HOME
  for (const name of names) assert.ok(closedTo().includes(join(homedir(), '.legan', name)))
})

test('no command of a build may read what a broken-off save of a closed file left beside it', UNIX, t => {
  const home = fresh(t)
  withEnv(t, { LEGAN_HOME: home.home })
  const left = ['runner.json.12.tmp', 'hub-use.json.3456.tmp', 'accounts.key.1.tmp', 'accounts.shared-key.77.tmp', 'runner-state.json.5.tmp', 'accounts.json.6.tmp', 'repos.json.12.tmp']
  const others = ['runner.json.tmp', 'runner.json.a1.tmp', 'runner.json.12.tmp.txt', 'my-runner.json.12.tmp', 'proxy.json.12.tmp']
  for (const name of [...left, ...others]) put(home, name, 'made-up')
  const closed = closedTo().filter(path => path.startsWith(home.home)).map(path => path.slice(home.home.length + 1))
  assert.deepEqual(closed.sort(), ['accounts.json', 'accounts.key', 'accounts.shared-key', 'grok', 'hub', 'hub-sessions', 'hub-use.json', 'repos.json', 'runner-left', 'runner-runs', 'runner-state.json', 'runner.json', 'sources', 'unsent', ...left].sort())
})

test('a shared key that arrives while a job runs is hidden at once in what that job says', UNIX, async t => {
  const ctx = await setup(t, { backend: { me: { accountsKey: SHARED } } })
  ctx.commands.claude = fakeAgent(ctx.dir, 'waits', `
if (process.argv.includes('--version')) { console.log('2.1.347 (Claude Code)'); process.exit(0) }
if (process.argv.includes('auth')) { setTimeout(() => console.log(JSON.stringify({ loggedIn: true, authMethod: 'claude.ai', email: 'a@b.org' })), 600); return }
const fs = require('node:fs')
const out = m => console.log(JSON.stringify(m))
process.stdin.resume().on('end', () => {
  out({ type: 'system', subtype: 'init', session_id: 'b5a0c2d4-0000-4000-8000-000000000001', model: 'haiku' })
  const timer = setInterval(() => { if (!fs.existsSync(${JSON.stringify(join(ctx.home.home, 'accounts.shared-key'))})) return; clearInterval(timer); out({ type: 'result', subtype: 'success', is_error: false, result: 'It is ${SHARED} and ${OWN}.' }) }, 50)
})`)
  put(ctx.home, 'accounts.key', OWN)
  const run = ctx.backend.queueRun({ prompt: 'x', folder: 'one' })
  ctx.backend.stranger.now = { only: /\/me$/, status: 503 }
  const { lines } = ctx.start({ probeEveryMs: 1500 })
  await ctx.backend.until(() => run.events.size, 30000, 'the job to run')
  ctx.backend.stranger.now = null
  await ctx.backend.settled(run.id)
  assert.equal(ctx.backend.events(run.id).at(-1).text, 'It is [redacted] and [redacted].')
  assert.ok(![lines.join('\n'), JSON.stringify([...ctx.backend.machines.values()])].some(text => text.includes(SHARED) || text.includes(OWN)))
})

test('this computer makes the key for its accounts before its first job, and hides it in what that job says of it', UNIX, async t => {
  const ctx = await setup(t)
  ctx.commands.claude = fakeAgent(ctx.dir, 'reads', `
if (process.argv.includes('--version')) { console.log('2.1.347 (Claude Code)'); process.exit(0) }
if (process.argv.includes('auth')) { setTimeout(() => console.log(JSON.stringify({ loggedIn: true, authMethod: 'claude.ai', email: 'a@b.org' })), 600); return }
const fs = require('node:fs')
const file = ${JSON.stringify(join(ctx.home.home, 'accounts.key'))}
const out = m => console.log(JSON.stringify(m))
process.stdin.resume().on('end', () => {
  out({ type: 'system', subtype: 'init', session_id: 'b5a0c2d4-0000-4000-8000-000000000001', model: 'haiku' })
  const timer = setInterval(() => { if (!fs.existsSync(file)) return; clearInterval(timer); out({ type: 'result', subtype: 'success', is_error: false, result: 'It is ' + fs.readFileSync(file, 'utf8') + '.' }) }, 5)
})`)
  const run = ctx.backend.queueRun({ prompt: 'x', folder: 'one' })
  ctx.start()
  assert.ok(existsSync(join(ctx.home.home, 'accounts.key')))
  await ctx.backend.settled(run.id)
  assert.equal(ctx.backend.events(run.id).at(-1).text, 'It is [redacted].')
})

test('each part that keeps keys can be loaded on its own', () => {
  for (const name of ['home', 'hub-store', 'hub-join', 'source', 'redact', 'report', 'proxy-hide', 'account-keys']) execFileSync(process.execPath, ['--input-type=module', '-e', `await import(${JSON.stringify(new URL(`../${name}.mjs`, import.meta.url).href)})`])
})

const VALUES = [
  'ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'ANTHROPIC_AWS_API_KEY', 'ANTHROPIC_FOUNDRY_API_KEY', 'ANTHROPIC_IDENTITY_TOKEN', 'CLAUDE_CODE_OAUTH_TOKEN',
  'AWS_BEARER_TOKEN_BEDROCK', 'AWS_SECRET_ACCESS_KEY', 'AWS_SESSION_TOKEN', 'OPENAI_API_KEY', 'CODEX_API_KEY', 'CODEX_ACCESS_TOKEN',
]
const settings = (t, env) => {
  const folder = join(process.env.HOME, '.claude')
  mkdirSync(folder, { recursive: true })
  t.after(() => rmSync(folder, { recursive: true, force: true }))
  writeFileSync(join(folder, 'settings.json'), typeof env === 'string' ? env : JSON.stringify({ env }))
  withEnv(t, { CLAUDE_CONFIG_DIR: folder })
}

test('the sign-in values the person set are known, from the environment and from the settings', t => {
  const home = fresh(t)
  withEnv(t, Object.fromEntries(VALUES.map(name => [name, `outside ${name}`])))
  settings(t, Object.fromEntries(VALUES.map(name => [name, `settings ${name}`])))
  assert.deepEqual(home.secrets(), [...VALUES.map(name => `outside ${name}`), ...VALUES.map(name => `settings ${name}`)])
  settings(t, '{')
  assert.equal(legan(home.home).secrets().length, VALUES.length)
  assert.equal(home.secrets().length, VALUES.length * 2, 'what was read once stays known')
})

test('of the headers a person adds only the value of one that is named like a key is known', t => {
  const lines = ['x-api-key: made-up-1', 'Authorization: Bearer made-up-2', ' x-team-token :  made-up-3 ', 'proxy-authorization: basic made-up-4', 'x-client-secret: made-up-5', 'x-password: made:up:6', 'anthropic-beta: context-1m-2025', 'x-team: engineering', 'x-request-from: made-up-place', 'no header at all', 'x-key: short']
  settings(t, { ANTHROPIC_CUSTOM_HEADERS: lines.join('\n') })
  const wanted = ['made-up-1', 'made-up-2', 'made-up-3', 'made-up-4', 'made-up-5', 'made:up:6']
  assert.deepEqual(fresh(t).secrets(), wanted)
  settings(t, {})
  withEnv(t, { ANTHROPIC_CUSTOM_HEADERS: lines.join('\r\n') })
  assert.deepEqual(fresh(t).secrets(), wanted)
})

test('a short value, an empty one and an address are no key, and nothing else is hidden for them', t => {
  settings(t, { ANTHROPIC_API_KEY: 'test', OPENAI_API_KEY: '', CODEX_API_KEY: 12345678, ANTHROPIC_AUTH_TOKEN: null, ANTHROPIC_CUSTOM_HEADERS: 7 })
  withEnv(t, { ANTHROPIC_AUTH_TOKEN: '1234567', ANTHROPIC_BASE_URL: 'https://models.example/v1', AWS_REGION: 'eu-central-1' })
  const known = fresh(t).secrets()
  assert.deepEqual(known, [])
  assert.equal(redact('The test in eu-central-1 took 1234567 ms at https://models.example/v1', known), 'The test in eu-central-1 took 1234567 ms at https://models.example/v1')
})
