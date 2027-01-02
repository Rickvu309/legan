import './made-up-homes.mjs'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import test from 'node:test'
import { grokSignInProblem, readAccount, signedInNow, watchAccounts } from '../accounts.mjs'
import { probeAgents as probed, withModels } from '../agents.mjs'
import { grokAgain, grokDefaultModel, grokReason, grokRefused, grokSaid, grokState, grokUse } from '../grok-account.mjs'
import { grokNamed } from '../grok-mark.mjs'
import { legan } from '../home.mjs'
import { grokSignIn } from '../reach.mjs'
import { reportSources, sourceCommand } from '../own-sources.mjs'
import { alive, eventually, hasPid, pidIn, sleep, wholeLines, withEnv } from './harness.mjs'
import { fakeAgent } from './fake-agents.mjs'
import { IN, OUT, fakeGrok, listed, named } from './fake-grok.mjs'
import { stands } from './open-wall.mjs'

const probeAgents = (commands, scratch, more) => probed(commands, scratch, { wallProblem: stands, ...more })

const UNIX = { skip: process.platform === 'win32' && 'Legan doesn’t offer Grok Build on Windows' }
const KEY = 'made-up-key-of-a-person'
const KEYED = 'You are using XAI_API_KEY.'

function place(t, planned) {
  const dir = mkdtempSync(join(tmpdir(), 'legan-grok-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const grok = fakeGrok(dir, planned)
  const calls = () => wholeLines(grok.calls).map(line => JSON.parse(line))
  const scratch = join(dir, 'scratch')
  return { dir, ...grok, asked: () => calls().filter(({ ended }) => !ended).map(({ args }) => args.join(' ')), calls, scratch, state: (more = {}) => grokState({ command: grok.command, scratch, ...more }), tasks: join(dir, 'probed', 'tasks'), probe: async () => (await probeAgents({ grok: grok.command }, join(dir, 'probed', 'tasks')))[0] ?? null }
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
  assert.deepEqual(await probeAgents({ grok: join(g.dir, 'nowhere') }, g.tasks), [])
  const out = place(t, { models: [listed(OUT)], greeting: ['grok.com'] })
  assert.deepEqual(await out.probe(), { ...ready, problem: 'signed_out' })
  const unclear = place(t, { models: ['Something new.'] })
  assert.deepEqual(await unclear.probe(), { ...ready, unsure: true })
})

test('the list of models stays with the probe', UNIX, async t => {
  const g = place(t, { models: [listed(IN, ['grok-4.6', '../odd', 'own/model'])] })
  const found = await probeAgents({ grok: g.command }, g.tasks)
  assert.deepEqual((await withModels({ grok: g.command }, found, g.tasks))[0].models, ['grok-4.6', 'own/model'])
})

test('no start by Legan makes the program renew a sign-in earlier than it does by itself', UNIX, async t => {
  const g = place(t, { models: [listed(OUT)], account: { ...named(), logs: [] } })
  withEnv(t, { GROK_AUTH_EARLY_INVALIDATION_SECS: '900' })
  await g.probe()
  await grokNamed({ command: g.command, scratch: join(g.dir, 'mark'), seal: String, limitMs: 1000, againMs: 100 })
  g.plant({ account: { ...named(), logs: [] } })
  for (const working of [false, true]) await grokNamed({ command: g.command, scratch: join(g.dir, 'mark'), seal: String, limitMs: 1000, againMs: 100, working })
  const starts = g.calls().filter(({ ended, authenticate }) => !ended && !authenticate)
  assert.deepEqual([...new Set(starts.map(({ args }) => args.join(' ')))].sort(), ['--version', 'agent stdio', 'models'])
  assert.deepEqual(starts.filter(({ early }) => ![undefined, '0'].includes(early)), [])
  const own = new URL('..', import.meta.url)
  const sets = readdirSync(own).filter(name => name.endsWith('.mjs')).flatMap(name => [...readFileSync(new URL(name, own), 'utf8').matchAll(/GROK_AUTH_EARLY_INVALIDATION_SECS\W{0,4}(\w*)/g)].map(([, value]) => [name, value]))
  assert.ok(sets.length)
  assert.deepEqual(sets.filter(([, value]) => value !== '0'), [])
})

test('the default model of the account is known from its last list, wherever it stands, and gone after a sign-out', UNIX, async t => {
  const g = place(t, { models: [`${IN}\n\nAvailable models:\n  - grok-4.5\n  * grok-4.6 (default)`] })
  assert.equal(grokDefaultModel(g.command), null)
  assert.deepEqual((await g.state()).models, ['grok-4.5', 'grok-4.6'])
  assert.equal(grokDefaultModel(g.command), 'grok-4.6')
  g.plant({ models: ['Something new.'] })
  await g.state()
  assert.equal(grokDefaultModel(g.command), 'grok-4.6', 'an answer that says nothing changes nothing')
  for (const [said, name] of [
    [`${IN}\n\nDefault model: grok-4.7\n\nAvailable models:\n  - grok-4.5`, 'grok-4.7'], [`${IN}\n\nAvailable models:\n  - grok-4.5`, null],
    [`${KEYED}\n\nDefault model: grok-4.7`, null],
  ]) {
    g.plant({ models: [said] })
    await g.state()
    assert.equal(grokDefaultModel(g.command), name, said)
  }
  g.plant({})
  await g.state()
  assert.equal(grokDefaultModel(g.command), 'grok-4.6')
  g.plant({ models: [listed(OUT)], greeting: ['grok.com'] })
  assert.equal((await g.state()).state, 'signed_out')
  assert.equal(grokDefaultModel(g.command), null)
})

test('one “not authenticated” is asked again, and twice is signed out only when the program holds no sign-in', UNIX, async t => {
  const renewed = place(t, { models: [listed(OUT), listed(IN)] })
  assert.equal((await renewed.state()).state, 'signed_in')
  assert.deepEqual(renewed.asked(), ['models', 'models'])
  const holds = place(t, { models: [listed(OUT)] })
  assert.equal((await holds.state()).state, 'unknown')
  assert.deepEqual(holds.asked(), ['models', 'models', 'agent stdio'])
  assert.deepEqual(holds.calls().filter(({ ended }) => !ended).map(({ early }) => early), [undefined, '0', '0'], 'the first question keeps the program’s own time of renewing, the others renew nothing that still counts')
  assert.deepEqual(holds.calls().filter(({ ended }) => !ended).map(({ fetches }) => fetches), [undefined, undefined, '0'])
  assert.equal((await place(t, { models: [listed(OUT)], greeting: null }).state()).state, 'unknown')
  assert.equal((await place(t, { models: [listed(OUT)], greeting: ['grok.com'] }).state()).state, 'signed_out')
})

test('models come only from the list of models, and never from what a greeting says of them', UNIX, async t => {
  const own = ['built-in']
  for (const [greeting, state] of [[['cached_token'], 'unknown'], [['grok.com'], 'signed_out']]) {
    const g = place(t, { models: [listed(OUT)], greeting, own })
    assert.deepEqual([await g.state(), grokDefaultModel(g.command)], [{ state, models: [] }, null])
    assert.ok(g.asked().includes('agent stdio'))
  }
})

test('a program that greets late keeps its input for a while longer, and one that greets at once closes', UNIX, async t => {
  for (const [slowMs, least, most] of [[100, 2000, Infinity], [20_000, 0, 1500]]) {
    const g = place(t, { models: [listed(OUT)], greets: '' })
    const greets = join(g.dir, 'greets')
    writeFileSync(greets, '')
    g.plant({ models: [listed(OUT)], greets })
    const asked = g.state({ slowMs, restMs: 2000 })
    const said = () => g.calls().filter(({ args }) => args[0] === 'agent')
    await eventually(() => said().length === 1, 'the question')
    await sleep(300)
    rmSync(greets)
    await eventually(() => said().some(({ greeted }) => greeted), 'the greeting')
    const since = performance.now()
    assert.equal((await asked).state, 'unknown')
    const took = performance.now() - since
    assert.ok(took > least - 200 && took < most, `${slowMs}: ${took} ms`)
  }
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
  const probe = () => probeAgents({ grok: join(dir, 'grok') }, join(dir, 'probed', 'tasks'))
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

test('a check that can’t start isn’t known, harms no other check, and the next one asks anew', UNIX, async t => {
  const g = place(t)
  writeFileSync(g.scratch, 'a file in the place of the folder')
  assert.deepEqual(await g.state(), { state: 'unknown', models: [] })
  const home = legan(join(g.dir, 'own'))
  mkdirSync(home.home, { recursive: true })
  writeFileSync(join(home.home, 'grok'), 'a file in the place of the folder')
  const claude = fakeAgent(g.dir, 'claude', `console.log(JSON.stringify({ loggedIn: true, authMethod: 'claude.ai', email: 'person@mail.example', orgId: 'org', subscriptionType: 'pro' }))`)
  const accounts = watchAccounts({ commands: { grok: g.command, claude }, home })
  await accounts.check()
  assert.deepEqual(accounts.report().map(({ agent }) => agent), ['claude'])
  rmSync(join(home.home, 'grok'))
  await accounts.check()
  assert.deepEqual(accounts.report().map(({ agent }) => agent).sort(), ['claude', 'grok'])
  rmSync(g.scratch)
  assert.equal((await g.state()).state, 'signed_in')
})

test('a computer without Grok Build keeps nothing of its check, and one with it keeps nothing beside the tasks’ files', UNIX, async t => {
  const g = place(t)
  const home = legan(join(g.dir, 'own'))
  await probeAgents({ grok: join(g.dir, 'nowhere') }, home.tasks)
  await watchAccounts({ commands: { grok: join(g.dir, 'nowhere') }, home }).check()
  assert.equal(existsSync(join(home.home, 'grok')), false)
  await probeAgents({ grok: g.command }, home.tasks)
  await watchAccounts({ commands: { grok: g.command }, home }).check()
  assert.deepEqual([readdirSync(home.tasks), readdirSync(join(home.home, 'grok'))], [[], ['check']])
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
    assert.ok(home.startsWith(join(g.dir, 'probed', 'grok')))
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
  assert.deepEqual(g.accounts.report(), [], 'while it isn’t known, no sign-in is reported')
  g.plant({})
  await g.accounts.problem('grok', { method: 'grok.com', fingerprint: null })
  assert.equal(g.accounts.ended('grok', raw), null)
  assert.equal(g.accounts.report()[0].refused, false)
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
    [status(403, 'Forbidden'), 'sentence', 'source_refused'],
    [status(404, 'Not Found'), 'model', 'model'],
    [status(429, 'Too Many Requests'), 'plan_limit', 'plan_limit'],
    ['Internal error: "compact failed: API error (status 400 Bad Request): This model\'s maximum context length is 100 tokens."', 'conversation_too_long', 'conversation_too_long'],
    ['Internal error: "reqwest error stream: error sending request for url (http://127.0.0.1:1/v1/chat/completions)"', 'source_unreachable', 'source_unreachable'],
    ['Internal error: "reqwest error stream: Transport error: error decoding response body"', 'source_unreachable', 'source_unreachable'],
    ['The model did not answer within 300s, the headless retry deadline.', null, null],
    ['Couldn\'t set model \'x\': Invalid params: "unknown model id".', 'model', 'sentence'],
    ['made up refusal', null, null], ['the file has 429 lines', null, null], [undefined, null, null],
  ]) assert.deepEqual([reasons(text, false), reasons(text, true)], [own, address], text)
  assert.deepEqual(grokReason(status(429, 'Too Many Requests')).limit, {}, 'no time is made up')
  for (const text of [unauthorized, status(404, 'Not Found')]) assert.doesNotMatch(grokReason(text, { source: true }).error, /sign/i)
})

test('a lost connection to the service says what to check, names no address and asks for no new sign-in', () => {
  for (const text of ['request error: error sending request for url (http://127.0.0.1:1/v1/chat/completions): client error (Connect): dns error', 'reqwest error stream: Transport error: error decoding response body']) {
    const { error, reason } = grokReason(text)
    assert.equal(reason, 'source_unreachable')
    assert.equal(error, 'Grok Build couldn’t reach its service from this computer. Check that the computer is connected to the internet, then try again. If it is, wait a few minutes first.')
    assert.doesNotMatch(error, /sign.?in|http|127/i)
    assert.equal(grokRefused(text), false)
    assert.match(grokReason(text, { source: true }).error, /AI address/)
  }
})

test('a program that is too old, a privacy setting and a refusal of the account each say what to do, and none is a missing sign-in', () => {
  const service = status => `Internal error: {\n  "message": "made-up words of the service WKE=${status === 403 ? 'privacy-mode:legacy' : 'other'}",\n  "http_status": ${status}\n}`
  for (const text of [service(426), 'API error (status 426 Upgrade Required): made-up words of the service']) {
    const { error, reason } = grokReason(text)
    assert.deepEqual([reason, /Update Grok Build on this computer/.test(error), /made-up/.test(error)], ['agent_outdated', true, false])
  }
  const privacy = grokReason(service(403))
  assert.match(privacy.error, /privacy setting.*try again\.$/)
  const other = grokReason('API error (status 403 Forbidden): made-up words of the service')
  assert.match(other.error, /doesn’t allow this work.*try again\.$/)
  for (const text of [service(426), service(403), 'API error (status 403 Forbidden): no']) assert.equal(grokRefused(text), false)
  for (const { error, reason } of [privacy, other]) assert.deepEqual([reason, /made-up|sign-in|WKE/.test(error)], [undefined, false])
})

test('a healthy Grok Build is asked once, and again after a change, a failure or a request', UNIX, async t => {
  const g = place(t)
  const signIn = join(g.dir, 'auth.json')
  writeFileSync(signIn, '{}')
  withEnv(t, { GROK_AUTH_PATH: signIn })
  const home = legan(join(g.dir, 'own'))
  const [asksClaude, asksCodex] = ['claude', 'codex'].map(name => join(g.dir, `${name}.asked`))
  const claude = fakeAgent(g.dir, 'claude', `require('node:fs').appendFileSync(${JSON.stringify(asksClaude)}, process.argv[2] + '\\n')\nconsole.log('2.1.347 (Claude Code)')`)
  const codex = fakeAgent(g.dir, 'codex', `require('node:fs').appendFileSync(${JSON.stringify(asksCodex)}, process.argv[2] + '\\n')\nconsole.log('codex-cli 0.156.0')`)
  const commands = { claude, codex, grok: g.command }
  const accounts = watchAccounts({ commands, home })
  const others = () => [asksClaude, asksCodex].map(file => readFileSync(file, 'utf8').split('\n').filter(asked => asked === '--version').length)
  const look = async () => { await Promise.all([probeAgents(commands, home.tasks, { whole: true }), accounts.check()]); return g.asked().length }
  const first = await look()
  assert.ok(first > 0)
  const told = others()
  assert.equal(await look(), first)
  for (const [i, times] of others().entries()) assert.ok(times > told[i], 'the others are asked each time')
  let before = first
  const account = accounts.report().find(({ agent }) => agent === 'grok')
  for (const change of [
    () => writeFileSync(signIn, '{"renewed":1}'),
    () => grokAgain(),
    () => accounts.ended('grok', 'Not signed in.'),
    () => accounts.problem('grok', { agent: 'grok', method: account.method, fingerprint: account.fingerprint }),
  ]) {
    await change()
    const now = await look()
    assert.ok(now > before, String(change))
    before = now
  }
  g.plant({ models: [listed(OUT)], greeting: ['grok.com'] })
  grokAgain()
  before = await look()
  assert.ok(await look() > before, 'one that isn’t healthy is asked again')
})

test('a slow Grok Build holds up no other agent, and comes with the list of models', UNIX, async t => {
  const g = held(t)
  const home = legan(join(g.dir, 'own'))
  const claude = fakeAgent(g.dir, 'claude', `console.log(process.argv[2] === '--version' ? '2.1.347 (Claude Code)' : JSON.stringify({ loggedIn: true, authMethod: 'claude.ai', email: 'person@mail.example', orgId: 'org', subscriptionType: 'pro' }))`)
  const commands = { claude, grok: g.command }
  const accounts = watchAccounts({ commands, home })
  const checked = accounts.check()
  const quick = await probeAgents(commands, home.tasks)
  assert.deepEqual(quick.map(({ id }) => id), ['claude'])
  await eventually(() => accounts.report()?.some(({ agent }) => agent === 'claude'), 'the account of Claude Code')
  assert.equal(accounts.report().length, 1)
  const whole = withModels(commands, quick, home.tasks)
  g.release()
  assert.deepEqual((await whole).map(({ id, models }) => [id, models?.length]), [['claude', undefined], ['grok', 2]])
  await checked
  assert.equal(accounts.report().length, 2)
})

test('nothing of Grok Build takes away the report of another agent', UNIX, async t => {
  const g = place(t)
  const claude = fakeAgent(g.dir, 'claude', `console.log(process.argv[2] === '--version' ? '2.1.347 (Claude Code)' : JSON.stringify({ loggedIn: true, authMethod: 'claude.ai', email: 'person@mail.example', orgId: 'org', subscriptionType: 'pro' }))`)
  const folder = join(g.dir, 'a-folder')
  mkdirSync(folder)
  const noSuch = fakeAgent(g.dir, 'broken', 'process.exit(1)')
  const { folder: notes } = grokUse()
  const breaks = {
    'a command that isn’t text': { grok: { toString() { throw new Error('made up') } } },
    'a command that is a folder': { grok: folder },
    'a program that fails': { grok: noSuch },
    'no place for its own folder': { grok: g.command, before: home => writeFileSync(home.grok, 'a file') },
    'no place for its notes': { grok: g.command, before: () => { mkdirSync(dirname(notes), { recursive: true }); writeFileSync(notes, 'a file') } },
    'a sign-in at a place that can’t be': { grok: g.command, env: { GROK_AUTH_PATH: `${'x'.repeat(5000)}/auth.json` } },
  }
  let turn = 0
  for (const [name, { grok, before, env }] of Object.entries(breaks)) {
    const home = legan(join(g.dir, `own-${++turn}`))
    mkdirSync(home.home)
    before?.(home)
    if (env) withEnv(t, env)
    const accounts = watchAccounts({ commands: { claude, grok }, home, grokMs: { limitMs: 1000 } })
    const [agents] = await Promise.all([probeAgents({ claude, grok }, home.tasks, { whole: true }), accounts.check()])
    assert.ok(agents.some(({ id }) => id === 'claude'), name)
    assert.ok(accounts.report().some(({ agent }) => agent === 'claude'), name)
    assert.ok((await withModels({ claude, grok }, agents, home.tasks)).some(({ id }) => id === 'claude'), name)
    rmSync(notes, { recursive: true, force: true })
  }
})

test('an older Grok Build address keeps its protocol until the person chooses another program', UNIX, async t => {
  const g = place(t)
  const home = legan(join(g.dir, 'home'))
  home.writeConfig({ server: 'https://legan.test', machineId: 'mach_1', name: 'Desk', token: 'made-up-device-token' })
  const lines = []
  const add = answers => sourceCommand(home, ['add'], { print: line => lines.push(line), api: { me: async () => ({ sources: true }) }, managed: () => null, terminal: () => ({ ask: async () => answers.shift() ?? '', close() {} }) })
  assert.equal(await add(['Mine', 'https://ai.example.net/v1', KEY, 'big', 'claude']), 0)
  const [[first, entry]] = Object.entries(home.readSources())
  const earlier = { [first]: { ...entry, agent: 'grok', protocol: 'openai-chat' } }
  home.writeSources(earlier)
  assert.equal(await add(['Mine', 'https://ai.example.net/v1', KEY, 'big']), 1)
  assert.match(lines.at(-1), /Choose claude or codex/)
  assert.deepEqual(home.readSources(), earlier)
  assert.ok(!lines.join('\n').includes(KEY))
  assert.equal(await add(['Other', 'https://ai.example.net/v1', KEY, 'big', 'codex']), 0)
  assert.deepEqual(Object.values(home.readSources()).map(({ agent, protocol }) => [agent, protocol]), [['grok', 'openai-chat'], ['codex', 'openai-responses']])
  assert.deepEqual(reportSources(home, { managed: () => null }).map(({ agent }) => agent), ['grok', 'codex'])
  assert.equal(await add(['Third', 'https://ai.example.net/v1', KEY, 'big', 'gemini']), 1)
  const [[id, saved]] = Object.entries(home.readSources())
  home.writeSources({ [id]: { ...saved, protocol: 'openai-responses' } })
  assert.deepEqual(reportSources(home, { managed: () => null }), [])
})
