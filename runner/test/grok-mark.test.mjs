import './made-up-homes.mjs'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { signedInNow, watchAccounts } from '../accounts.mjs'
import { grokNamed } from '../grok-mark.mjs'
import { legan } from '../home.mjs'
import { alive, eventually, withEnv } from './harness.mjs'
import { EMAIL, IN, OUT, fakeGrok, listed, named } from './fake-grok.mjs'
import { logsOf } from './otel-record.mjs'

const UNIX = { skip: process.platform === 'win32' && 'Legan doesn’t offer Grok Build on Windows' }
const RAW = ['made-up-user', 'made-up-team', 'other-user', 'other-team', EMAIL]

function place(t, planned) {
  const dir = mkdtempSync(join(tmpdir(), 'legan-grok-mark-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const grok = fakeGrok(dir, planned)
  const signIn = join(dir, 'sign-in', 'auth.json')
  mkdirSync(join(dir, 'sign-in'))
  const replace = (text = '{}') => { writeFileSync(`${signIn}.new`, text); renameSync(`${signIn}.new`, signIn) }
  replace()
  withEnv(t, { GROK_AUTH_PATH: signIn })
  const calls = () => existsSync(grok.calls) ? readFileSync(grok.calls, 'utf8').trim().split('\n').map(line => JSON.parse(line)) : []
  const home = legan(join(dir, 'home'))
  home.writeConfig({ server: 'https://legan.test', machineId: 'mach_1', name: 'Desk', token: 'made-up-device-token' })
  const logged = []
  const accounts = watchAccounts({ commands: { grok: grok.command }, home, log: line => logged.push(line), grokMs: { limitMs: 2500, againMs: 100, lookMs: 50, laterMs: 200 } })
  const seal = value => `sealed ${value}`
  return { ...grok, dir, home, accounts, logged, signIn, replace, calls, marks: (more = {}) => grokNamed({ command: grok.command, scratch: join(dir, 'scratch'), seal, limitMs: 2500, againMs: 100, ...more }) }
}

const filesIn = folder => readdirSync(folder, { recursive: true, withFileTypes: true }).filter(entry => entry.isFile()).map(entry => readFileSync(join(entry.parentPath, entry.name), 'utf8')).join('\n')
const sentOf = ({ agent, method, fingerprint }) => ({ agent, method, fingerprint })

test('the program names its account, and only a mark of it is kept', UNIX, async t => {
  const g = place(t)
  await g.accounts.check()
  const [first] = g.accounts.report()
  assert.match(first.fingerprint, /^[0-9a-f]{64}$/)
  assert.deepEqual([first.method, first.label, first.mark], ['grok.com', 'grok.com account', null])
  const { kept } = await g.accounts.before('grok', sentOf(first))
  assert.equal(kept.mark, first.fingerprint)
  g.plant({ account: named('other-user') })
  const { problem } = await g.accounts.before('grok', sentOf(first))
  assert.equal(problem.reason, 'account_changed')
  await g.accounts.check()
  assert.notEqual(g.accounts.report()[0].fingerprint, first.fingerprint)
  g.plant({ account: named('made-up-user', 'other-team') })
  assert.equal((await g.accounts.problem('grok', sentOf(first))).reason, 'account_changed', 'the same person in another team')
  g.plant({})
  assert.equal(await g.accounts.problem('grok', sentOf(first)), null)
  assert.equal(await signedInNow('grok', { command: g.command, home: g.home }), null, 'it isn’t lent')
  assert.deepEqual(await signedInNow('grok', { command: g.command, home: g.home, own: true }), { method: 'grok.com', fingerprint: first.fingerprint, expiresAt: null })
  const everywhere = [JSON.stringify([g.accounts.report(), kept, problem, g.logged]), filesIn(g.home.home)].join('\n')
  for (const raw of RAW) assert.ok(!everywhere.includes(raw), `${raw} is nowhere`)
})

test('without a clear answer there is no mark', UNIX, async t => {
  const auth = (more = {}) => logsOf({ 'user.id': 'made-up-user', 'team.id': 'made-up-team', auth_method: 'cached_token', ...more })
  const g = place(t)
  for (const [name, account] of [
    ['two accounts in one answer', { team: 'made-up-team', logs: [logsOf({ 'user.id': 'made-up-user', 'team.id': 'made-up-team', auth_method: 'cached_token' }, { 'user.id': 'other-user', 'team.id': 'made-up-team', auth_method: 'cached_token' })] }],
    ['two accounts in two messages', { team: 'made-up-team', logs: [auth(), auth({ 'user.id': 'other-user' })] }],
    ['no account id', { team: 'made-up-team', logs: [logsOf({ 'team.id': 'made-up-team', auth_method: 'cached_token' })] }],
    ['an empty account id', { team: 'made-up-team', logs: [auth({ 'user.id': '' })] }],
    ['a team that only one side names', { team: null, logs: [auth()] }],
    ['a team that the stream leaves out', { team: 'made-up-team', logs: [logsOf({ 'user.id': 'made-up-user', auth_method: 'cached_token' })] }],
    ['an answer without the team’s field', { logs: [auth()] }],
    ['another way of signing in', { team: 'made-up-team', logs: [auth({ auth_method: 'api_key' })] }],
    ['no way of signing in', { team: 'made-up-team', logs: [logsOf({ 'user.id': 'made-up-user', 'team.id': 'made-up-team' })] }],
    ['a message that isn’t one', { team: 'made-up-team', logs: [Buffer.from('not a record').toString('base64')] }],
    ['a message without the secret of this check', { ...named(), secret: 'guessed' }],
    ['a message that is too long', { team: 'made-up-team', logs: [auth({ more: 'x'.repeat(2_000_000) })] }],
    ['a silent stream', { team: 'made-up-team', logs: [] }],
  ]) {
    g.plant({ account })
    const found = await g.marks({ limitMs: 1200 })
    assert.equal(found.mark, undefined, name)
    assert.notEqual(found.state, 'in', name)
  }
  g.plant({ account: named('made-up-user', null) })
  assert.match((await g.marks()).mark, /null/, 'an account without a team says so itself')
})

test('a first message that is lost is asked for again', UNIX, async t => {
  const g = place(t, { account: { ...named(), silent: 3 } })
  assert.equal((await g.marks()).state, 'in')
  assert.ok(g.calls().filter(({ authenticate }) => authenticate).length >= 4)
})

test('a sign-in is never begun by the check', UNIX, async t => {
  const g = place(t, { greeting: ['grok.com'] })
  assert.notEqual((await g.marks()).state, 'in')
  g.plant({ models: [listed(OUT)], greeting: ['grok.com'] })
  assert.equal((await g.marks()).state, 'out')
  g.plant({})
  await g.marks()
  assert.deepEqual([...new Set(g.calls().map(({ authenticate }) => authenticate).filter(Boolean))], ['cached_token'])
  assert.ok(g.calls().every(({ args }) => args[0] !== 'login'))
})

test('a sign-in that isn’t in the file has no mark, and a file that changes meanwhile is asked about again', UNIX, async t => {
  const g = place(t)
  rmSync(g.signIn)
  assert.equal((await g.marks()).state, 'elsewhere')
  assert.equal(g.calls().filter(({ authenticate }) => authenticate).length, 0)
  g.replace()
  g.plant({ account: { ...named(), silent: 4 } })
  const asked = g.marks()
  await eventually(() => g.calls().some(({ authenticate }) => authenticate), 'the question')
  g.replace('{"another":1}')
  g.plant({ account: named('other-user') })
  assert.match((await asked).mark, /other-user/)
})

test('the check closes prompts and contents, holds no key of the person and keeps the maker’s own address', UNIX, async t => {
  const g = place(t)
  withEnv(t, { XAI_API_KEY: 'made-up-key', OTEL_EXPORTER_OTLP_ENDPOINT: 'http://127.0.0.1:9', OTEL_LOG_USER_PROMPTS: '1', HTTPS_PROXY: 'http://127.0.0.1:9' })
  assert.equal((await g.marks()).state, 'in')
  const { names, gates } = g.calls().find(({ args }) => args[0] === 'agent')
  assert.ok(!names.includes('XAI_API_KEY') && !names.includes('GROK_CLI_CHAT_PROXY_BASE_URL'))
  assert.deepEqual(gates, { OTEL_LOG_USER_PROMPTS: '0', OTEL_LOG_ASSISTANT_RESPONSES: '0', OTEL_LOG_TOOL_DETAILS: '0', OTEL_LOG_TOOL_CONTENT: '0', OTEL_METRICS_EXPORTER: 'none', OTEL_TRACES_EXPORTER: 'none' })
})

async function working(t, planned) {
  const g = place(t, planned)
  await g.accounts.check()
  const { kept } = await g.accounts.before('grok', sentOf(g.accounts.report()[0]))
  const ended = []
  const stop = g.accounts.during('grok', kept, problem => ended.push(problem))
  t.after(stop)
  return { ...g, ended, stop, questions: () => g.calls().filter(({ args, ended: over, authenticate }) => args[0] === 'agent' && !over && !authenticate).length }
}

test('another account during the work ends it once, and says so', UNIX, async t => {
  const g = await working(t)
  g.plant({ account: named('other-user') })
  g.replace()
  await eventually(() => g.ended.length, 'the end')
  await new Promise(ok => setTimeout(ok, 300))
  assert.equal(g.ended.length, 1)
  assert.equal(g.ended[0].reason, 'account_changed')
  assert.match(g.ended[0].error, /account on this computer changed/)
})

test('a renewal during the work ends nothing', UNIX, async t => {
  const g = await working(t)
  for (const text of ['{"renewed":1}', '{"renewed":22}']) {
    const before = g.questions()
    g.replace(text)
    await eventually(() => g.questions() > before, 'the question')
    await new Promise(ok => setTimeout(ok, 500))
  }
  const before = g.questions()
  utimesSync(g.signIn, new Date(), new Date(Date.now() - 5000))
  await eventually(() => g.questions() > before, 'a question after a new time alone')
  await new Promise(ok => setTimeout(ok, 400))
  assert.deepEqual(g.ended, [])
})

test('a sign-in that is gone, or that twice has no clear mark, ends the work', UNIX, async t => {
  const gone = await working(t)
  gone.plant({ models: [listed(OUT)], greeting: ['grok.com'] })
  rmSync(gone.signIn)
  await eventually(() => gone.ended.length, 'the end')
  assert.deepEqual([gone.ended[0].reason, /no longer says which account/.test(gone.ended[0].error)], ['account_unnamed', true])
  const unclear = await working(t)
  const before = unclear.questions()
  unclear.plant({ account: { ...named(), team: 'another-team' } })
  unclear.replace()
  await eventually(() => unclear.ended.length, 'the end')
  assert.deepEqual([unclear.ended[0].reason, unclear.questions() - before], ['account_unnamed', 2])
  await unclear.accounts.check()
  assert.deepEqual(unclear.accounts.report().map(({ method, fingerprint }) => [method, fingerprint]), [['grok.com', null]], 'reported, without a mark')
  const stopped = await working(t)
  stopped.stop()
  stopped.plant({ account: named('other-user') })
  stopped.replace()
  await new Promise(ok => setTimeout(ok, 600))
  assert.deepEqual(stopped.ended, [])
})

test('no answer in time ends no work, reports no sign-in and starts nothing new, until a good answer comes', UNIX, async t => {
  const g = await working(t)
  const [known] = g.accounts.report()
  const before = g.questions()
  g.plant({ account: { ...named(), logs: [] } })
  g.replace()
  await eventually(() => g.questions() >= before + 3, 'the question to be asked again')
  assert.deepEqual(g.ended, [])
  await g.accounts.check()
  assert.deepEqual(g.accounts.report(), [])
  assert.equal((await g.accounts.problem('grok', sentOf(known))).reason, 'account_unnamed')
  g.plant({})
  await g.accounts.check()
  assert.deepEqual(g.accounts.report(), [known])
  await new Promise(ok => setTimeout(ok, 1500))
  assert.deepEqual(g.ended, [])
  g.plant({ account: named('other-user') })
  g.replace('{"another":1}')
  await eventually(() => g.ended.length, 'it to be watched on')
  assert.equal(g.ended[0].reason, 'account_changed')
})

test('one answer that fails, then a good one with the same mark, ends nothing', UNIX, async t => {
  for (const once of [{ greeting: null }, { account: { ...named(), team: 'another-team' } }]) {
    const g = await working(t)
    const before = g.questions()
    g.plant(once)
    g.replace()
    await eventually(() => g.questions() > before, 'the first question')
    if (once.account) await eventually(() => g.calls().filter(({ authenticate }) => authenticate).length > 1, 'its answer')
    g.plant({})
    await new Promise(ok => setTimeout(ok, 1500))
    assert.deepEqual(g.ended, [])
  }
})

test('the question for the account is gone when its runner is killed', UNIX, async t => {
  const g = place(t, { account: { ...named(), logs: [] } })
  const code = `import { grokNamed } from ${JSON.stringify(new URL('../grok-mark.mjs', import.meta.url).href)}
await grokNamed({ command: ${JSON.stringify(g.command)}, scratch: ${JSON.stringify(join(g.dir, 'scratch'))}, seal: String })`
  const runner = spawn(process.execPath, ['--input-type=module', '-e', code], { stdio: 'ignore' })
  t.after(() => runner.kill('SIGKILL'))
  await eventually(() => g.calls().some(({ authenticate }) => authenticate), 'the question')
  const { pid } = g.calls().find(({ authenticate }) => authenticate)
  t.after(() => { if (alive(pid)) process.kill(pid, 'SIGKILL') })
  assert.ok(alive(pid))
  runner.kill('SIGKILL')
  await once(runner, 'close')
  await eventually(() => !alive(pid), 'the program to end with its runner')
})

test('each way of having no mark says what to do', UNIX, async t => {
  const g = place(t)
  await g.accounts.check()
  const sent = sentOf(g.accounts.report()[0])
  const says = async planned => { g.plant(planned); return (await g.accounts.problem('grok', sent)) }
  const silent = await says({ account: { ...named(), logs: [] } })
  assert.deepEqual([silent.reason, /can’t tell which account.*internet/.test(silent.error)], ['account_unnamed', true])
  const out = await says({ models: [listed(OUT)], greeting: ['grok.com'] })
  assert.equal(out.reason, 'account_signed_out')
  withEnv(t, { XAI_API_KEY: 'made-up-key' })
  const key = await says({ models: [listed(OUT)], greeting: ['grok.com'] })
  assert.match(key.error, /API key/)
  g.plant({ models: [listed(IN)] })
  rmSync(g.signIn)
  assert.match((await g.accounts.problem('grok', sent)).error, /can’t tell which account/)
})
