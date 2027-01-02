import assert from 'node:assert/strict'
import { chmodSync, copyFileSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import test from 'node:test'
import { markSignedIn, watchAccounts } from '../accounts.mjs'
import { AGENTS } from '../agents.mjs'
import { keepCodexSignIn, usesSignInFile } from '../codex-sign-in.mjs'
import { legan } from '../home.mjs'
import { UNIX } from './builder.mjs'
import { codexEnded, eventually, setup, withEnv } from './harness.mjs'
import { REMOVE } from './remove.mjs'

const MINUTE = 60_000
const signIn = (email, token = 'token-1') => JSON.stringify({ OPENAI_API_KEY: null, tokens: { id_token: email, access_token: token, refresh_token: 'made-up' } })

function ownCodex(dir, name, script) {
  const file = join(dir, `${name}-files`, 'node_modules', '@openai', 'codex', 'bin', 'codex.js')
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, `#!${process.execPath}\n${script}`, { mode: 0o755 })
  const command = join(dir, process.platform === 'win32' ? `${name}.cmd` : name)
  if (process.platform === 'win32') writeFileSync(command, `@ECHO off\r\n"%_prog%"  "%~dp0\\${name}-files\\node_modules\\@openai\\codex\\bin\\codex.js" %*\r\n`)
  else symlinkSync(file, command)
  return command
}

const PROGRAM = (dir, folder) => `const fs = require('node:fs')
const { join } = require('node:path')
const at = name => join(${JSON.stringify(dir)}, name)
const read = path => { try { return JSON.parse(fs.readFileSync(path, 'utf8')) } catch { return null } }
const kept = () => read(at('key-store.json')) ?? read(join(${JSON.stringify(folder)}, 'auth.json'))
const account = () => { const own = kept(); return own && (own.tokens ? { type: 'chatgpt', email: own.tokens.id_token, planType: 'plus' } : { type: 'apiKey' }) }
const does = process.argv.includes('mcp') ? 'list' : process.argv[2] === 'login' ? 'login' : 'account'
const note = what => fs.appendFileSync(at('programs'), does + ' ' + what + ';')
const wait = name => { while (fs.existsSync(at(name))) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20) }
note('began')
process.on('exit', () => { if (fs.existsSync(at('lingers'))) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 300); note('ended') })
wait('hold-' + does)
if (does === 'list') { console.log('[]'); process.exit(0) }
if (process.argv[2] === 'login') { console.log(kept() ? 'Logged in using ChatGPT' : 'Not logged in'); process.exit(kept() ? 0 : 1) }
fs.appendFileSync(at('asked'), 'x')
if (fs.existsSync(at('during'))) { fs.copyFileSync(at('during'), join(${JSON.stringify(folder)}, 'auth.json')); fs.rmSync(at('during')) }
const first = account()
require('node:readline').createInterface({ input: process.stdin }).on('line', line => {
  const { id, method } = JSON.parse(line)
  const answers = { initialize: { codexHome: fs.existsSync(at('names')) ? read(at('names')) ?? undefined : ${JSON.stringify(folder)} }, 'account/read': { account: first, requiresOpenaiAuth: true }, 'config/read': read(at('config.json')) }
  if (id && answers[method] === null) console.log(JSON.stringify({ id, error: { code: -32600, message: 'unknown variant' } }))
  else if (id) console.log(JSON.stringify({ id, result: answers[method] ?? {} }))
})`

async function started(t, { config = { config: {} }, email = 'lan@example.org', command: given } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'legan-codex-sign-in-'))
  t.after(async () => {
    await codexEnded(command)
    rmSync(dir, REMOVE)
  })
  const folder = join(dir, 'own')
  mkdirSync(folder)
  withEnv(t, { CODEX_HOME: folder })
  const auth = join(folder, 'auth.json')
  const time = { now: Date.now() + 10 * MINUTE, ticks: 0, version: '0.177.3' }
  const own = ownCodex(dir, 'codex-program', PROGRAM(dir, folder))
  const command = given?.(own) ?? own
  const home = legan(join(dir, 'home'))
  const logged = []
  writeFileSync(join(dir, 'config.json'), JSON.stringify(config))
  writeFileSync(auth, signIn(email))
  const accounts = watchAccounts({ commands: { codex: command }, home, log: line => logged.push(line), open: agent => agent === 'codex', clock: () => time.now, ticks: () => time.ticks, versionOf: () => time.version })
  await accounts.check()
  const programs = () => readFileSync(join(dir, 'programs'), 'utf8').split(';').slice(0, -1)
  await eventually(() => programs().filter(what => what.endsWith('began')).length === programs().filter(what => what.endsWith('ended')).length, 'the programs of the first look to end')
  const { method, fingerprint } = accounts.report()[0]
  const asked = () => readFileSync(join(dir, 'asked'), 'utf8').length
  const check = async (options, sent = { method, fingerprint }) => {
    const before = asked()
    const problem = await accounts.problem('codex', sent, undefined, options)
    return [problem?.reason ?? null, asked() - before]
  }
  return { dir, folder, auth, time, command, home, accounts, logged, check, programs, sent: { method, fingerprint } }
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

test('a sign-in file that was just written is not remembered by its times, because it can be written again in the same moment', async t => {
  const { check, auth, folder, time } = await started(t)
  const write = (path, text) => { writeFileSync(path, text); return Date.now() }
  for (const [path, text] of [[auth, signIn('lan@example.org')], [join(folder, 'config.toml'), 'model = "a"\n']]) {
    for (const later of [0, 2000, -10 * MINUTE]) {
      time.now = write(path, text) + later
      for (let i = 0; i < 2; i++) assert.deepEqual(await check(), FRESH, `${path} ${later}`)
    }
    time.now = Date.now() + 4000
    assert.deepEqual(await check(), FRESH)
    assert.deepEqual(await check(), KEPT)
  }
  time.now = write(auth, signIn('lan@example.org'))
  await check()
  write(auth, signIn('mai@example.org'))
  assert.deepEqual(await check(), ['account_changed', 1], 'written again with the same size')
})

test('a check counts from three seconds after the last change of a file', () => {
  const seen = { state: 'in', inFile: true, account: { method: 'chatgpt', fingerprint: 'made-up' } }
  for (const [age, isKept] of [[-1, false], [0, false], [2999, false], [3000, true]]) {
    const kept = keepCodexSignIn({ clock: () => 10_000, ticks: () => 0 })
    const now = { mark: 'same', changedAt: 10_000 - age }
    kept.keep(seen, kept.begin(), now)
    assert.equal(kept.known(now), isKept ? seen : null, String(age))
  }
})

test('Legan never opens the sign-in file: with one that only Codex can read, what Codex says counts', UNIX, async t => {
  const { check, auth, dir } = await started(t)
  const store = join(dir, 'key-store.json')
  writeFileSync(store, signIn('lan@example.org'))
  chmodSync(auth, 0o000)
  assert.deepEqual(await check(), FRESH)
  assert.deepEqual(await check(), KEPT, 'known by its place, size and times alone')
  chmodSync(auth, 0o200)
  writeFileSync(store, signIn('mai@example.org'))
  assert.deepEqual(await check(), ['account_changed', 1])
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
    ...(process.platform !== 'win32' && { 'a program': () => { const file = realpathSync(command); copyFileSync(file, `${file}.new`); renameSync(`${file}.new`, file) } }),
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

test('Codex before 0.177.3 is checked at every start, and a newer one is not', async t => {
  const { check, time } = await started(t)
  for (const version of ['0.139.0', '0.177.2']) {
    time.version = version
    for (let i = 0; i < 3; i++) assert.deepEqual(await check(), FRESH, version)
  }
  for (const version of ['0.177.3', '0.180.0', '1.0.0']) {
    time.version = version
    assert.deepEqual(await check(), FRESH, version)
    for (let i = 0; i < 2; i++) assert.deepEqual(await check(), KEPT, version)
  }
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

test('only a plain sign-in in a file of the watched folder counts as one', t => {
  const folder = mkdtempSync(join(tmpdir(), 'legan-codex-sign-in-'))
  t.after(() => rmSync(folder, REMOVE))
  withEnv(t, { CODEX_HOME: folder })
  const config = { cli_auth_credentials_store: 'file', model_provider: 'openai', openai_base_url: null, chatgpt_base_url: 'https://chatgpt.com/backend-api/' }
  for (const answer of [{ config: {} }, { config }]) assert.ok(usesSignInFile(answer, folder))
  for (const answer of [undefined, {}, { config: null }, { config: { cli_auth_credentials_store: 'ephemeral' } }]) assert.ok(!usesSignInFile(answer, folder))
  for (const named of [undefined, null, '', tmpdir(), join(folder, 'gone')]) assert.ok(!usesSignInFile({ config }, named), String(named))
})

test('a check is not remembered when Codex names another folder than the watched one, or none', async t => {
  const { check, dir } = await started(t)
  for (const named of [dir, null]) {
    writeFileSync(join(dir, 'names'), JSON.stringify(named))
    for (let i = 0; i < 2; i++) assert.deepEqual(await check(), FRESH, String(named))
  }
  rmSync(join(dir, 'names'))
  assert.deepEqual(await check(), FRESH)
  assert.deepEqual(await check(), KEPT)
})

test('a script of the person that starts Codex is checked each time, because it can choose another folder', UNIX, async t => {
  const through = own => {
    const script = join(dirname(own), 'codex')
    writeFileSync(script, `#!/bin/sh\nexec '${own}' "$@"\n`, { mode: 0o755 })
    return script
  }
  const { check } = await started(t, { command: through })
  for (let i = 0; i < 2; i++) assert.deepEqual(await check(), FRESH)
})

test('an account that Codex doesn’t name is checked each time', async t => {
  const { check, auth } = await started(t, { email: null })
  for (let i = 0; i < 2; i++) assert.deepEqual(await check(), [null, 2])
  writeFileSync(auth, signIn('lan@example.org'))
  assert.deepEqual(await check(), FRESH)
  assert.deepEqual(await check(), KEPT)
})

test('a check that runs while another turn fails is not remembered', async t => {
  const { check, dir, accounts, programs } = await started(t)
  writeFileSync(join(dir, 'hold-account'), '')
  const before = programs().length
  const checking = check()
  await eventually(() => programs().slice(before).includes('account began'), 'the question')
  accounts.lookAnew('codex')
  rmSync(join(dir, 'hold-account'))
  assert.deepEqual(await checking, FRESH)
  assert.deepEqual(await check(), FRESH)
  assert.deepEqual(await check(), KEPT)
})

const ORDER = ['login began', 'login ended', 'account began', 'account ended', 'list began', 'list ended']

test('a start of Codex runs one Codex program after the other, each to its end', async t => {
  const { check, dir, command, programs, home } = await started(t)
  const cwd = join(home.tasks, 'chat')
  mkdirSync(cwd, { recursive: true })
  const reach = async () => rmSync((await AGENTS.codex.reachOf({ command, cwd, prompt: 'Hello' })).temp, REMOVE)
  writeFileSync(join(dir, 'lingers'), '')
  for (const order of [ORDER, ORDER.slice(4)]) {
    const before = programs().length
    await check()
    await reach()
    await eventually(() => programs().slice(before).at(-1) === 'list ended', 'the list to end')
    assert.deepEqual(programs().slice(before), order)
  }
})

test('a stop ends the start at once, leaves the Codex program that runs to its end, and the next start waits for it', async t => {
  const { dir, command, programs, accounts, sent, home } = await started(t)
  const cwd = join(home.tasks, 'chat')
  mkdirSync(cwd, { recursive: true })
  const starts = {
    login: signal => accounts.problem('codex', sent, signal),
    account: signal => accounts.problem('codex', sent, signal),
    list: async signal => rmSync((await AGENTS.codex.reachOf({ command, cwd, prompt: 'Hello', signal })).temp, REMOVE),
  }
  for (const [name, start] of Object.entries(starts)) {
    const hold = join(dir, `hold-${name}`)
    writeFileSync(hold, '')
    accounts.lookAnew('codex')
    const before = programs().length
    const since = () => programs().slice(before)
    const stop = new AbortController()
    const stopped = start(stop.signal)
    await eventually(() => since().includes(`${name} began`), name)
    stop.abort()
    await stopped
    const atStop = since()
    assert.equal(atStop.at(-1), `${name} began`, 'the start is over while the program still runs')
    const next = accounts.problem('codex', sent)
    await new Promise(done => setTimeout(done, 300))
    assert.deepEqual(since(), atStop, 'the next start waits')
    rmSync(hold)
    assert.equal(await next, null)
    assert.deepEqual(since(), [...atStop, `${name} ended`, ...ORDER.slice(0, 4)])
  }
})

test('after a turn of Codex that failed or was stopped, the next one checks the sign-in in full', UNIX, async t => {
  const ctx = await setup(t)
  const own = join(ctx.dir, 'own-codex')
  mkdirSync(own)
  writeFileSync(join(own, 'auth.json'), '{}')
  withEnv(t, { CODEX_HOME: own })
  const [asked, stays] = ['asked', 'stays'].map(name => join(ctx.dir, name))
  writeFileSync(asked, '')
  const real = ctx.commands.codex
  ctx.commands.codex = ownCodex(ctx.dir, 'counted-codex', `const fs = require('node:fs')
if (process.argv.includes('app-server')) process.stdin.on('data', text => { if (String(text).includes('"includeLayers":false')) fs.appendFileSync(${JSON.stringify(asked)}, 'x') })
if (process.argv[2] === 'exec' && fs.existsSync(${JSON.stringify(stays)})) {
  fs.appendFileSync(${JSON.stringify(stays)}, 'x')
  setInterval(() => {}, 1000)
} else require(${JSON.stringify(real)})`)
  writeFileSync(join(ctx.dir, 'codex.account.json'), JSON.stringify({ account: { type: 'chatgpt', email: 'lan@example.org', planType: 'plus' } }))
  ctx.start({ clock: () => Date.now() + 10 * MINUTE })
  const machine = ctx.backend.machines.get(ctx.config.machineId)
  const account = () => machine.accounts?.find(({ agent }) => agent === 'codex')
  await eventually(() => account() && machine.agents?.find(({ id }) => id === 'codex')?.version, 'the account and the version')
  const { method, fingerprint } = account()
  const count = () => readFileSync(asked, 'utf8').length
  const turn = async (prompt, during = () => {}) => {
    const before = count()
    const run = ctx.backend.queueRun({ agent: 'codex', prompt, signIn: { method, fingerprint } })
    await during(run)
    await ctx.backend.settled(run.id)
    return [ctx.backend.events(run.id).at(-1).type, count() - before]
  }
  assert.deepEqual(await turn('Write a note.'), ['done', 1])
  assert.deepEqual(await turn('Write a note.'), ['done', 0])
  assert.deepEqual(await turn('[ends]{"words":"made-up trouble","inside":true}\n'), ['failed', 0])
  assert.deepEqual(await turn('Write a note.'), ['done', 1])
  writeFileSync(stays, '')
  const stopped = await turn('Write a note.', async run => {
    await eventually(() => readFileSync(stays, 'utf8'), 'the turn to work')
    ctx.backend.askStop(run.id)
  })
  assert.deepEqual(stopped, ['stopped', 0])
  rmSync(stays)
  assert.deepEqual(await turn('Write a note.'), ['done', 1])
  assert.deepEqual(await turn('Write a note.'), ['done', 0])
})
