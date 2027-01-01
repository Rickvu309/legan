import assert from 'node:assert/strict'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { markSignedIn, watchAccounts } from '../accounts.mjs'
import { usesSignInFile } from '../codex-sign-in.mjs'
import { legan } from '../home.mjs'
import { UNIX } from './builder.mjs'
import { fakeAgent } from './fake-agents.mjs'
import { codexEnded, eventually, setup, withEnv } from './harness.mjs'
import { REMOVE } from './remove.mjs'

const MINUTE = 60_000
const signIn = (email, token = 'token-1') => JSON.stringify({ OPENAI_API_KEY: null, tokens: { id_token: email, access_token: token, refresh_token: 'made-up' } })

const PROGRAM = (dir, folder) => `const fs = require('node:fs')
const { join } = require('node:path')
const at = name => join(${JSON.stringify(dir)}, name)
const read = path => { try { return JSON.parse(fs.readFileSync(path, 'utf8')) } catch { return null } }
const kept = () => read(at('key-store.json')) ?? read(join(${JSON.stringify(folder)}, 'auth.json'))
const account = () => { const own = kept(); return own && (own.tokens ? { type: 'chatgpt', email: own.tokens.id_token, planType: 'plus' } : { type: 'apiKey' }) }
if (process.argv[2] === 'login') { console.log(kept() ? 'Logged in using ChatGPT' : 'Not logged in'); process.exit(kept() ? 0 : 1) }
fs.appendFileSync(at('asked'), 'x')
if (fs.existsSync(at('during'))) { fs.copyFileSync(at('during'), join(${JSON.stringify(folder)}, 'auth.json')); fs.rmSync(at('during')) }
const first = account()
require('node:readline').createInterface({ input: process.stdin }).on('line', line => {
  const { id, method } = JSON.parse(line)
  const answers = { 'account/read': { account: first, requiresOpenaiAuth: true }, 'config/read': read(at('config.json')) }
  if (id && answers[method] === null) console.log(JSON.stringify({ id, error: { code: -32600, message: 'unknown variant' } }))
  else if (id) console.log(JSON.stringify({ id, result: answers[method] ?? {} }))
})`

async function started(t, { config = { config: {} } } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'legan-codex-sign-in-'))
  t.after(async () => {
    await codexEnded(command)
    rmSync(dir, REMOVE)
  })
  const folder = join(dir, 'own')
  mkdirSync(folder)
  withEnv(t, { CODEX_HOME: folder })
  const auth = join(folder, 'auth.json')
  const time = { now: 10 * MINUTE, ticks: 0, version: '0.177.3' }
  const command = fakeAgent(dir, 'codex-program', PROGRAM(dir, folder))
  const home = legan(join(dir, 'home'))
  const logged = []
  writeFileSync(join(dir, 'config.json'), JSON.stringify(config))
  writeFileSync(auth, signIn('lan@example.org'))
  const accounts = watchAccounts({ commands: { codex: command }, home, log: line => logged.push(line), open: agent => agent === 'codex', clock: () => time.now, ticks: () => time.ticks, versionOf: () => time.version })
  await accounts.check()
  const { method, fingerprint } = accounts.report()[0]
  const asked = () => readFileSync(join(dir, 'asked'), 'utf8').length
  const check = async (options, sent = { method, fingerprint }) => {
    const before = asked()
    const problem = await accounts.problem('codex', sent, undefined, options)
    return [problem?.reason ?? null, asked() - before]
  }
  return { dir, folder, auth, time, command, home, accounts, logged, check, sent: { method, fingerprint } }
}

const FRESH = [null, 1]
const KEPT = [null, 0]

test('the sign-in of Codex is checked once, and again only after five minutes', async t => {
  const { check, time } = await started(t)
  assert.deepEqual(await check(), FRESH)
  assert.deepEqual(await check(), KEPT)
  Object.assign(time, { now: time.now + 5 * MINUTE, ticks: 5 * MINUTE })
  assert.deepEqual(await check(), KEPT)
  time.ticks++
  assert.deepEqual(await check(), FRESH, 'a time that only the running clock shows')
  time.now += 5 * MINUTE + 1
  assert.deepEqual(await check(), FRESH, 'the time that a computer slept')
  time.now -= MINUTE
  assert.deepEqual(await check(), FRESH, 'a clock that was set back')
  assert.deepEqual(await check(), KEPT)
})

test('another account, a renewed token and a sign-out between two turns are seen at once', async t => {
  const { check, auth } = await started(t)
  await check()
  writeFileSync(auth, signIn('mai@example.net'))
  assert.deepEqual(await check(), ['account_changed', 1])
  assert.deepEqual(await check(), ['account_changed', 1], 'work that stops is always checked anew')
  writeFileSync(auth, signIn('lan@example.org', 'token-2'))
  assert.deepEqual(await check(), FRESH)
  assert.deepEqual(await check(), KEPT)
  rmSync(auth)
  assert.equal((await check())[0], 'account_signed_out')
})

test('work for another account than the one of the last check is checked anew and stops', async t => {
  const { check, sent } = await started(t)
  await check()
  assert.deepEqual(await check({}, { ...sent, fingerprint: 'f'.repeat(64) }), ['account_changed', 1])
  assert.deepEqual(await check({}, { method: 'api_key' }), ['account_changed', 1])
})

test('a sign-in file that was replaced with the same size and the same time is seen', async t => {
  const { check, auth, dir } = await started(t)
  const time = new Date(1_700_000_000_000)
  utimesSync(auth, time, time)
  await check()
  assert.deepEqual(await check(), KEPT)
  const { size } = statSync(auth)
  const other = join(dir, 'other.json')
  writeFileSync(other, signIn('mai@example.org'))
  utimesSync(other, time, time)
  renameSync(other, auth)
  assert.deepEqual([statSync(auth).size, statSync(auth).mtimeMs], [size, time.getTime()])
  assert.deepEqual(await check(), ['account_changed', 1])
  writeFileSync(auth, signIn('lan@example.org'))
  utimesSync(auth, time, time)
  assert.deepEqual(await check(), FRESH, 'written again in its place')
})

test('a sign-in file behind a link is followed to where it points', UNIX, async t => {
  const { check, auth, dir } = await started(t)
  for (const [name, email] of [['one.json', 'lan@example.org'], ['two.json', 'mai@example.org']]) writeFileSync(join(dir, name), signIn(email))
  rmSync(auth)
  symlinkSync(join(dir, 'one.json'), auth)
  await check()
  assert.deepEqual(await check(), KEPT)
  rmSync(auth)
  symlinkSync(join(dir, 'two.json'), auth)
  assert.deepEqual(await check(), ['account_changed', 1])
})

test('a sign-in that changes while Codex is asked is not remembered', async t => {
  const { check, dir } = await started(t)
  writeFileSync(join(dir, 'during'), signIn('lan@example.org', 'token-2'))
  assert.deepEqual(await check(), FRESH)
  assert.deepEqual(await check(), FRESH)
  assert.deepEqual(await check(), KEPT)
})

test('a sign-in in the key store, or one that Legan can’t place, is checked each time', async t => {
  for (const config of [{ config: { cli_auth_credentials_store: 'keyring' } }, { config: { cli_auth_credentials_store: 'auto' } }, null, {}]) {
    const { check, dir, sent } = await started(t, { config })
    writeFileSync(join(dir, 'key-store.json'), signIn('lan@example.org'))
    for (let i = 0; i < 2; i++) assert.deepEqual(await check(), FRESH, JSON.stringify(config))
    writeFileSync(join(dir, 'key-store.json'), signIn('mai@example.org'))
    assert.deepEqual(await check({}, sent), ['account_changed', 1], JSON.stringify(config))
  }
})

test('a sign-in from the key store without a file is checked each time', async t => {
  const { check, dir, auth } = await started(t)
  renameSync(auth, join(dir, 'key-store.json'))
  for (let i = 0; i < 2; i++) assert.deepEqual(await check(), FRESH)
})

test('with an address or a provider of the person’s own, and for work through a hub, the sign-in is checked each time', async t => {
  for (const config of [{ openai_base_url: 'https://ai.example.com/v1' }, { model_provider: 'own' }, { chatgpt_base_url: 'https://ai.example.com' }, { profile: 'work' }]) {
    const { check } = await started(t, { config: { config } })
    for (let i = 0; i < 2; i++) assert.deepEqual(await check(), FRESH, JSON.stringify(config))
  }
  const { check } = await started(t)
  await check()
  for (let i = 0; i < 2; i++) assert.deepEqual(await check({ address: true }), FRESH)
})

test('new settings, another program, another version, another environment and a new sign-in by Legan start a new check', async t => {
  const { check, folder, command, time, home, dir, auth } = await started(t)
  await check()
  const changes = {
    'a settings file': () => writeFileSync(join(folder, 'config.toml'), 'model = "a"\n'),
    'other settings of the same size': () => writeFileSync(join(folder, 'config.toml'), 'model = "b"\n'),
    'a version': () => { time.version = '0.178.0' },
    'a variable': () => withEnv(t, { LEGAN_MADE_UP: '1' }),
    'a sign-in by Legan': () => markSignedIn(home),
    ...(process.platform !== 'win32' && { 'a program': () => { copyFileSync(command, `${command}.new`); renameSync(`${command}.new`, command) } }),
    'another folder': () => {
      const other = join(dir, 'other')
      mkdirSync(other)
      copyFileSync(auth, join(other, 'auth.json'))
      withEnv(t, { CODEX_HOME: other })
    },
  }
  for (const [what, change] of Object.entries(changes)) {
    assert.deepEqual(await check(), KEPT, `before ${what}`)
    change()
    assert.deepEqual(await check(), FRESH, what)
  }
  time.version = undefined
  for (let i = 0; i < 2; i++) assert.deepEqual(await check(), FRESH, 'an unknown version')
})

test('a key or a token in the environment is checked each time', async t => {
  const { check } = await started(t)
  await check()
  withEnv(t, { CODEX_ACCESS_TOKEN: 'made-up' })
  for (let i = 0; i < 2; i++) assert.deepEqual(await check(), FRESH)
})

test('after a turn that failed and after a look at all accounts the sign-in is checked anew', async t => {
  const { check, accounts } = await started(t)
  await check()
  accounts.ended('codex', null)
  assert.deepEqual(await check(), KEPT)
  accounts.ended('codex', 'unexpected status 401 Unauthorized')
  assert.deepEqual(await check(), FRESH)
  await accounts.check()
  assert.deepEqual(await check(), FRESH)
})

test('nothing of the sign-in file is written or logged', async t => {
  const { check, home, logged, folder } = await started(t)
  await check()
  await check()
  const files = readdirSync(home.home, { recursive: true, withFileTypes: true }).filter(entry => entry.isFile()).map(entry => readFileSync(join(entry.parentPath, entry.name), 'utf8'))
  for (const text of [...files, ...logged]) for (const part of ['token-1', 'lan@example.org', folder]) assert.ok(!text.includes(part))
})

test('only a plain sign-in in a file counts as one', () => {
  assert.ok(usesSignInFile({ config: {} }))
  assert.ok(usesSignInFile({ config: { cli_auth_credentials_store: 'file', model_provider: 'openai', openai_base_url: null, chatgpt_base_url: 'https://chatgpt.com/backend-api/' } }))
  for (const answer of [undefined, {}, { config: null }, { config: { cli_auth_credentials_store: 'ephemeral' } }]) assert.ok(!usesSignInFile(answer))
})

test('the other tool servers of Codex are read beside the check, and the work waits for both', UNIX, async t => {
  const ctx = await setup(t)
  const gate = join(ctx.dir, 'beside')
  mkdirSync(gate)
  const real = ctx.commands.codex
  ctx.commands.codex = fakeAgent(ctx.dir, 'beside-codex', `const fs = require('node:fs')
const say = name => fs.writeFileSync(${JSON.stringify(gate)} + '/' + name, '')
if (process.argv.includes('mcp')) say('servers')
if (process.argv[2] === 'exec') say('work')
if (process.argv[2] === 'login' && fs.existsSync(${JSON.stringify(gate)} + '/hold')) {
  say('check')
  while (fs.existsSync(${JSON.stringify(gate)} + '/hold')) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20)
}
require(${JSON.stringify(real)})`)
  writeFileSync(join(ctx.dir, 'codex.account.json'), JSON.stringify({ account: { type: 'chatgpt', email: 'lan@example.org', planType: 'plus' } }))
  ctx.start()
  const machine = ctx.backend.machines.get(ctx.config.machineId)
  const account = () => machine.accounts?.find(({ agent }) => agent === 'codex')
  await eventually(account, 'the account')
  const { method, fingerprint } = account()
  for (const name of readdirSync(gate)) rmSync(join(gate, name))
  writeFileSync(join(gate, 'hold'), '')
  const run = ctx.backend.queueRun({ agent: 'codex', prompt: 'Write a note.', signIn: { method, fingerprint } })
  await eventually(() => existsSync(join(gate, 'check')) && existsSync(join(gate, 'servers')), 'both to be asked')
  assert.ok(!existsSync(join(gate, 'work')))
  rmSync(join(gate, 'hold'))
  await ctx.backend.settled(run.id)
  assert.equal(ctx.backend.events(run.id).at(-1).type, 'done')
})
