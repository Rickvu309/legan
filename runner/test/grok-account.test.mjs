import './made-up-homes.mjs'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { grokSignInProblem, readAccount, signedInNow, watchAccounts } from '../accounts.mjs'
import { probeAgents, withModels } from '../agents.mjs'
import { grokReason, grokSaid, grokState } from '../grok-account.mjs'
import { legan } from '../home.mjs'
import { grokSignIn } from '../reach.mjs'
import { reportSources, sourceCommand } from '../own-sources.mjs'
import { alive, eventually, hasPid, pidIn, withEnv } from './harness.mjs'
import { fakeAgent } from './fake-agents.mjs'
import { IN, OUT, fakeGrok, listed } from './fake-grok.mjs'

const UNIX = { skip: process.platform === 'win32' && 'Legan doesn’t offer Grok Build on Windows' }
const KEY = 'made-up-key-of-a-person'

function place(t, planned) {
  const dir = mkdtempSync(join(tmpdir(), 'legan-grok-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const grok = fakeGrok(dir, planned)
  const calls = () => existsSync(grok.calls) ? readFileSync(grok.calls, 'utf8').trim().split('\n').map(line => JSON.parse(line)) : []
  const scratch = join(dir, 'scratch')
  return { dir, ...grok, asked: () => calls().filter(({ ended }) => !ended).map(({ args }) => args.join(' ')), calls, scratch, state: (more = {}) => grokState({ command: grok.command, scratch, ...more }), probe: async () => (await probeAgents({ grok: grok.command }, scratch))[0] ?? null }
}

function held(t) {
  const g = place(t)
  const gate = join(g.dir, 'held')
  writeFileSync(gate, '')
  const release = () => rmSync(gate, { force: true })
  t.after(release)
  g.plant({ held: gate })
  return { ...g, release }
}

test('the words of the program decide the state, and words that aren’t known never mean signed in', () => {
  const models = ['grok-4.6', 'grok-4.5']
  assert.deepEqual(grokSaid(listed(IN)), { state: 'signed_in', models })
  assert.deepEqual(grokSaid(listed('You are using XAI_API_KEY.')), { state: 'key', models })
  assert.deepEqual(grokSaid(listed(OUT)), { state: 'signed_out', models: [] })
  for (const text of ['', null, 'You are logged in.', 'You are logged in with another place.', listed('Welcome back.'), `Not that You are logged in with grok.com.`]) assert.deepEqual(grokSaid(text), { state: 'unknown', models: [] }, String(text))
})

test('not installed, too old, signed out, not known and ready are told apart', UNIX, async t => {
  const g = place(t)
  const ready = { id: 'grok', name: 'Grok Build', model: null, version: '1.0.121' }
  assert.deepEqual(await g.probe(), { ...ready, models: ['grok-4.6', 'grok-4.5'] })
  g.plant({ version: 'grok 1.0.120 (0000000)' })
  const before = g.asked().length
  assert.deepEqual(await g.probe(), { ...ready, version: '1.0.120', problem: 'outdated' })
  assert.deepEqual(g.asked().slice(before), ['--version'], 'a program that is too old is asked nothing more')
  g.plant({ version: 'another grok, 9.9.9' })
  assert.equal(await g.probe(), null)
  assert.deepEqual(await probeAgents({ grok: join(g.dir, 'nowhere') }, g.scratch), [])
  const out = place(t, { models: [listed(OUT)], greeting: ['grok.com'] })
  assert.deepEqual(await out.probe(), { ...ready, problem: 'signed_out' })
  const unclear = place(t, { models: ['Something new.'] })
  assert.deepEqual(await unclear.probe(), ready)
})

test('the list of models stays with the probe', UNIX, async t => {
  const g = place(t, { models: [listed(IN, ['grok-4.6', '../odd', 'own/model'])] })
  const found = await probeAgents({ grok: g.command }, g.scratch)
  assert.deepEqual((await withModels({ grok: g.command }, found, g.scratch))[0].models, ['grok-4.6', 'own/model'])
})

test('one “not authenticated” is asked again, and twice is signed out only when the program holds no sign-in', UNIX, async t => {
  const renewed = place(t, { models: [listed(OUT), listed(IN)] })
  assert.equal((await renewed.state()).state, 'signed_in')
  assert.deepEqual(renewed.asked(), ['models', 'models'])
  const holds = place(t, { models: [listed(OUT)] })
  assert.equal((await holds.state()).state, 'unknown')
  assert.deepEqual(holds.asked(), ['models', 'models', 'agent stdio'])
  assert.equal((await place(t, { models: [listed(OUT)], greeting: null }).state()).state, 'unknown')
  assert.equal((await place(t, { models: [listed(OUT)], greeting: ['grok.com'] }).state()).state, 'signed_out')
})

test('a stop lets go of the check at once, and the program still ends by itself', UNIX, async t => {
  const { release, ...g } = held(t)
  const stop = new AbortController()
  const asked = g.state({ signal: stop.signal })
  await eventually(() => g.asked().length === 1, 'the program to start')
  stop.abort()
  assert.equal((await asked).state, 'unknown')
  assert.deepEqual(g.calls().filter(({ ended }) => ended), [])
  const next = g.state()
  release()
  assert.equal((await next).state, 'signed_in', 'the next check waits for the same answer')
  assert.deepEqual(g.asked(), ['models'])
  const late = held(t)
  assert.equal((await late.state({ answerMs: 50 })).state, 'unknown')
  late.release()
  await eventually(() => late.calls().some(({ ended }) => ended), 'the program to end by itself')
})

test('a program that is installed later is found by the next check', UNIX, async t => {
  const dir = mkdtempSync(join(tmpdir(), 'legan-grok-later-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const probe = () => probeAgents({ grok: join(dir, 'grok') }, join(dir, 'scratch'))
  assert.deepEqual(await probe(), [])
  fakeGrok(dir)
  assert.equal((await probe())[0]?.version, '1.0.121')
})

for (const [name, apart] of [['of the same group', false], ['that left the group', true]]) test(`a check that hangs behind a process ${name} is given up at its limit, and the next one asks anew`, UNIX, async t => {
  const dir = mkdtempSync(join(tmpdir(), 'legan-grok-hangs-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const file = join(dir, 'pid')
  const command = fakeAgent(dir, 'grok', `const fs = require('node:fs')
if (fs.existsSync(${JSON.stringify(file)})) console.log(${JSON.stringify(listed(IN))})
else {
  const held = require('node:child_process').spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60000)'], { stdio: ['ignore', 'inherit', 'ignore'], detached: ${apart} })
  fs.writeFileSync(${JSON.stringify(file)}, String(held.pid))
}
`)
  t.after(() => { if (hasPid(file)) try { process.kill(pidIn(file), 'SIGKILL') } catch {} })
  const state = more => grokState({ command, scratch: join(dir, 'scratch'), answerMs: 30_000, ...more })
  const began = performance.now()
  assert.equal((await state({ lastMs: 8000 })).state, 'unknown')
  assert.ok(performance.now() - began < 20_000, 'the limit gives the answer, not the wait of the caller')
  if (!apart) await eventually(() => !alive(pidIn(file)), 'the process behind the program to end')
  assert.equal((await state()).state, 'signed_in')
})

test('a command that gave the check up ends at once, and the program still ends by itself', UNIX, async t => {
  const g = held(t)
  const code = `import { grokState } from ${JSON.stringify(new URL('../grok-account.mjs', import.meta.url).href)}
console.log((await grokState({ command: ${JSON.stringify(g.command)}, scratch: ${JSON.stringify(g.scratch)}, answerMs: 1500 })).state)`
  const child = spawn(process.execPath, ['--input-type=module', '-e', code], { stdio: ['ignore', 'pipe', 'inherit'] })
  let said = ''
  child.stdout.on('data', part => { said += part })
  await eventually(() => g.asked().length === 1, 'the program to start')
  assert.deepEqual([(await once(child, 'close', { signal: AbortSignal.timeout(25_000) }))[0], said.trim()], [0, 'unknown'])
  assert.deepEqual(g.calls().map(({ ended }) => !!ended), [false], 'the program is still at work')
  g.release()
  await eventually(() => g.calls().some(({ ended }) => ended), 'the program to end by itself')
})

test('the check starts from an empty environment, and names the sign-in without opening it', UNIX, async t => {
  const g = place(t)
  const signIn = join(g.dir, 'own-place', 'auth.json')
  withEnv(t, { XAI_API_KEY: KEY, GROK_CODE_XAI_API_KEY: KEY, GROK_MODELS_BASE_URL: 'http://127.0.0.1:9', GROK_AUTH_PATH: signIn, GROK_HOME: join(g.dir, 'own-place'), OWN_THING: 'x' })
  await g.probe()
  for (const { names, signIn: named, home } of g.calls()) {
    assert.deepEqual(['XAI_API_KEY', 'GROK_CODE_XAI_API_KEY', 'GROK_MODELS_BASE_URL', 'OWN_THING'].filter(name => names.includes(name)), [])
    assert.equal(named, signIn)
    assert.ok(home.startsWith(g.scratch))
  }
  assert.equal(existsSync(signIn), false)
  assert.equal(grokSignIn({ GROK_HOME: '/made-up' }), join('/made-up', 'auth.json'))
  assert.equal(grokSignIn({}), join(homedir(), '.grok', 'auth.json'))
})

function watched(t, planned) {
  const g = place(t, planned)
  const home = legan(join(g.dir, 'home'))
  home.writeConfig({ server: 'https://legan.test', machineId: 'mach_1', name: 'Desk', token: 'made-up-device-token' })
  return { ...g, home, accounts: watchAccounts({ commands: { grok: g.command }, home }) }
}

test('an account of Grok Build is a method and a label, and nothing that names the person', UNIX, async t => {
  const g = watched(t)
  await g.accounts.check()
  assert.deepEqual(g.accounts.report(), [{ agent: 'grok', method: 'grok.com', plan: null, label: 'grok.com account', fingerprint: null, mark: null, address: null, expiresAt: null, refused: false }])
  assert.equal(await signedInNow('grok', { command: g.command, home: g.home }), null, 'it isn’t lent')
})

test('work of Grok Build starts only when both sides name the same grok.com account', () => {
  const [one, two] = ['1', '2'].map(digit => digit.repeat(64))
  const sent = { agent: 'grok', method: 'grok.com', fingerprint: one }
  const seen = (more = {}) => ({ state: 'in', account: { method: 'grok.com', fingerprint: one, ...more } })
  assert.equal(grokSignInProblem(sent, seen()), null)
  for (const [name, asked, found, reason] of [
    ['an API key on both sides', { ...sent, method: 'api_key', fingerprint: null }, seen({ method: 'api_key', fingerprint: null }), 'account_unnamed'],
    ['an API key in place of the account', sent, seen({ method: 'api_key', fingerprint: null }), 'account_changed'],
    ['a sign-in that couldn’t be read', sent, { state: 'unclear' }, 'account_unnamed'],
    ['no mark from the server', { ...sent, fingerprint: null }, seen(), 'account_unnamed'],
    ['a server that sent no sign-in', undefined, seen(), 'account_unnamed'],
    ['no mark on this computer', sent, seen({ fingerprint: null }), 'account_unnamed'],
    ['no mark on either side', { ...sent, fingerprint: null }, seen({ fingerprint: null }), 'account_unnamed'],
    ['another account since the server looked', sent, seen({ fingerprint: two }), 'account_changed'],
    ['signed out', sent, { state: 'out' }, 'account_signed_out'],
  ]) {
    const problem = grokSignInProblem(asked, found)
    assert.equal(problem?.reason, reason, name)
    assert.match(problem.error, /did(?:n’t| not) start/, name)
  }
})

test('a sign-in that was known before counts for nothing when it can’t be named now', UNIX, async t => {
  const g = watched(t)
  await g.accounts.check()
  const sent = { agent: 'grok', method: 'grok.com', fingerprint: '1'.repeat(64) }
  assert.equal((await g.accounts.problem('grok', sent)).reason, 'account_unnamed')
  assert.equal((await g.accounts.problem('grok', null)).reason, 'account_unnamed')
  assert.equal(await g.accounts.problem('grok', null, undefined, { address: true }), null, 'an own address has no sign-in to compare')
})

test('signed out, and not known, are reported as neither signed in', UNIX, async t => {
  const out = watched(t, { models: [listed(OUT)], greeting: ['grok.com'] })
  await out.accounts.check()
  assert.deepEqual(out.accounts.report(), [])
  assert.equal((await out.accounts.problem('grok', { method: 'grok.com' })).reason, 'account_signed_out')
  const unclear = watched(t, { models: ['Something new.'] })
  await unclear.accounts.check()
  assert.deepEqual(unclear.accounts.report(), [])
  assert.equal((await readAccount('grok', { command: unclear.command, home: unclear.home })).state, 'unclear')
})

test('work that ends without a model says the sign-in wasn’t confirmed, only while that is so', UNIX, async t => {
  const g = watched(t)
  const raw = 'Couldn\'t set model \'grok-4.6\': Invalid params: "unknown model id".'
  const said = grokReason(raw).error
  await g.accounts.check()
  for (const error of [raw, said]) assert.equal(g.accounts.ended('grok', error), null)
  g.plant({ models: [listed(OUT)] })
  await g.accounts.problem('grok', { method: 'grok.com', fingerprint: null })
  for (const error of [raw, said]) assert.equal(g.accounts.ended('grok', error).reason, 'account_unasked')
  assert.equal(g.accounts.report()[0].refused, false)
  g.plant({})
  await g.accounts.problem('grok', { method: 'grok.com', fingerprint: null })
  assert.equal(g.accounts.ended('grok', raw), null)
})

test('a refused sign-in is marked as expired, by the program’s words and by Legan’s', UNIX, async t => {
  for (const error of ['Not signed in. To authenticate without a browser, run:', grokReason('Not signed in.').error]) {
    const g = watched(t)
    await g.accounts.check()
    const { reason, error: told } = g.accounts.ended('grok', error)
    assert.equal(reason, 'account_expired')
    assert.match(told, /“Desk”.*account login grok/)
    assert.equal(g.accounts.report()[0].refused, true)
  }
})

const status = (code, words) => `Internal error: {\n  "message": "API error (status ${code} ${words}): made up",\n  "http_status": ${code}\n}`
test('errors of the program become reasons that Legan has, and an unknown one stays the program’s own', () => {
  const reasons = (text, source) => { const found = grokReason(text, { source }); return found && (found.reason ?? 'sentence') }
  const unauthorized = 'Internal error: {\n  "message": "Unauthorized (401) from http://127.0.0.1:1/v1/chat/completions: made up",\n  "http_status": 401\n}'
  for (const [text, own, address] of [
    [unauthorized, 'account_expired', 'source_refused'],
    ['Not signed in. To authenticate without a browser, run:\n  grok login', 'account_expired', 'source_refused'],
    [status(402, 'Payment Required'), 'plan_limit', 'plan_limit'],
    [status(403, 'Forbidden'), null, 'source_refused'],
    [status(404, 'Not Found'), 'model', 'model'],
    [status(429, 'Too Many Requests'), 'plan_limit', 'plan_limit'],
    ['Internal error: "compact failed: API error (status 400 Bad Request): This model\'s maximum context length is 100 tokens."', 'conversation_too_long', 'conversation_too_long'],
    ['Internal error: "reqwest error stream: error sending request for url (http://127.0.0.1:1/v1/chat/completions)"', null, 'source_unreachable'],
    ['Couldn\'t set model \'x\': Invalid params: "unknown model id".', 'model', 'sentence'],
    ['made up refusal', null, null], ['the file has 429 lines', null, null], [undefined, null, null],
  ]) assert.deepEqual([reasons(text, false), reasons(text, true)], [own, address], text)
  assert.deepEqual(grokReason(status(429, 'Too Many Requests')).limit, {}, 'no time is made up')
  for (const text of [unauthorized, status(404, 'Not Found')]) assert.doesNotMatch(grokReason(text, { source: true }).error, /sign/i)
})

test('an address for Grok Build is saved with its agent and protocol, and one saved for another agent keeps its own', UNIX, async t => {
  const g = place(t)
  const home = legan(join(g.dir, 'home'))
  home.writeConfig({ server: 'https://legan.test', machineId: 'mach_1', name: 'Desk', token: 'made-up-device-token' })
  const lines = []
  const add = answers => sourceCommand(home, ['add'], { print: line => lines.push(line), api: { me: async () => ({ sources: true }) }, managed: () => null, terminal: () => ({ ask: async () => answers.shift() ?? '', close() {} }) })
  assert.equal(await add(['Mine', 'https://ai.example.net/v1', KEY, 'big', 'grok']), 0)
  assert.ok(lines.some(line => /Chat Completions/.test(line)))
  assert.ok(!lines.join('\n').includes(KEY))
  assert.equal(await add(['Other', 'https://ai.example.net/v1', KEY, 'big', 'codex']), 0)
  assert.deepEqual(Object.values(home.readSources()).map(({ agent, protocol }) => [agent, protocol]), [['grok', 'openai-chat'], ['codex', 'openai-responses']])
  assert.deepEqual(reportSources(home, { managed: () => null }).map(({ agent }) => agent), ['grok', 'codex'])
  assert.equal(await add(['Third', 'https://ai.example.net/v1', KEY, 'big', 'gemini']), 1)
  const [[id, saved]] = Object.entries(home.readSources())
  home.writeSources({ [id]: { ...saved, protocol: 'openai-responses' } })
  assert.deepEqual(reportSources(home, { managed: () => null }), [])
})
