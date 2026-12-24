import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { readAccount, signedInNow, watchAccounts } from '../accounts.mjs'
import { probeAgents } from '../agents.mjs'
import { closeCodex, codexAsker, codexPrints, openCodex, usesOwnProvider } from '../codex-app.mjs'
import { alive } from '../home.mjs'
import { UNIX } from './builder.mjs'
import { fakeAgent } from './fake-agents.mjs'
import { eventually, setup, sleep } from './harness.mjs'

const QUESTION = ['account/read', { refreshToken: false }]
const NEW = 'new '.repeat(1000)

function slow(t, writesAfterMs) {
  const dir = mkdtempSync(join(tmpdir(), 'legan-codex-app-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const file = name => join(dir, name)
  writeFileSync(file('sign-in'), 'old')
  const command = fakeAgent(dir, 'slow-codex', `const fs = require('node:fs')
if (!['app-server', 'debug'].includes(process.argv[2])) { console.log(process.argv[2] === 'login' ? 'Logged in using ChatGPT' : 'codex-cli 0.177.3'); process.exit(0) }
fs.appendFileSync(${JSON.stringify(file('started'))}, process.pid + ' ' + Date.now() + '\\n')
process.on('exit', () => fs.appendFileSync(${JSON.stringify(file('ended'))}, process.pid + ' ' + Date.now() + '\\n'))
if (${writesAfterMs} === Infinity) {
  fs.appendFileSync(${JSON.stringify(file('started'))}, require('node:child_process').spawn('sleep', ['60']).pid + ' ' + Date.now() + '\\n')
  return setInterval(() => {}, 1000)
}
const work = () => {
  fs.writeFileSync(${JSON.stringify(file('sign-in'))}, ${JSON.stringify(NEW)})
  if (process.argv[2] !== 'app-server') return console.log('list')
  require('node:readline').createInterface({ input: process.stdin }).on('line', line => {
    const { id } = JSON.parse(line)
    if (id) console.log(JSON.stringify({ id, result: { account: { type: 'chatgpt', email: 'lan@example.org' } } }))
  })
}
if (${writesAfterMs} !== null) return setTimeout(work, ${writesAfterMs})
const asked = setInterval(() => { if (fs.existsSync(${JSON.stringify(file('go'))})) { clearInterval(asked); work() } }, 20)`)
  const times = name => (existsSync(file(name)) ? readFileSync(file(name), 'utf8').trim().split('\n').map(line => line.split(' ').map(Number)) : [])
  const none = () => eventually(() => times('started').every(([pid]) => !alive(pid)), 'every program to end', 20000)
  return { dir, command, times, none, go: () => writeFileSync(file('go'), ''), signIn: () => readFileSync(file('sign-in'), 'utf8') }
}

test('a question to Codex that is not answered in time ends by itself, and the next one waits for it', UNIX, async t => {
  const { dir, command, times, none, go, signIn } = slow(t, null)
  const ask = codexAsker({ answerMs: 200 })
  assert.deepEqual(await ask(command, dir, QUESTION), [])
  await eventually(() => times('started').length, 'the first program')
  assert.equal(await codexAsker({ turnMs: 200 })(command, dir, QUESTION), null, 'a turn that never came is not an empty answer')
  assert.deepEqual([times('started').length, signIn()], [1, 'old'])
  const next = codexAsker({ answerMs: 3000 })(command, dir, QUESTION)
  await sleep(3500)
  go()
  const [answer] = await next
  assert.equal(answer.account.email, 'lan@example.org')
  await none()
  assert.equal(signIn(), NEW)
  const [[, firstEnded], [, secondStarted]] = [times('ended')[0], times('started')[1]]
  assert.ok(secondStarted >= firstEnded)
})

test('Ctrl-C in the terminal of the runner does not reach a question to Codex', UNIX, async t => {
  const { dir, command, times, none, go, signIn } = slow(t, null)
  const asked = codexAsker({ answerMs: 20000 })(command, dir, QUESTION)
  await eventually(() => times('started').length, 'the program')
  const [[pid]] = times('started')
  const group = Number(execFileSync('ps', ['-o', 'pgid=', '-p', String(pid)], { encoding: 'utf8' }))
  go()
  await asked
  await none()
  assert.equal(signIn(), NEW)
  assert.equal(group, pid, 'a group of its own')
})

test('several questions at once are asked one after the other', UNIX, async t => {
  const { dir, command, times, none } = slow(t, 100)
  const ask = codexAsker({ answerMs: 10000 })
  const answers = await Promise.all([ask(command, dir, QUESTION), codexPrints(command, ['debug', 'models'], dir, { answerMs: 10000 }), ask(command, dir, QUESTION), usesOwnProvider(command, dir)])
  assert.deepEqual([answers[0].length, answers[1], answers[2].length, answers[3]], [1, 'list\n', 1, false])
  await none()
  const [started, ended] = [times('started'), times('ended')]
  assert.equal(started.length, 4)
  for (const i of [1, 2, 3]) assert.ok(started[i][1] >= ended[i - 1][1])
})

test('a list from Codex that is not there in time, or not wanted any more, also ends by itself', UNIX, async t => {
  for (const name of ['late', 'stopped']) {
    const { dir, command, times, none, signIn } = slow(t, 1500)
    const stopping = new AbortController()
    const list = codexPrints(command, ['debug', 'models'], dir, { answerMs: name === 'late' ? 500 : 20000, signal: stopping.signal })
    await eventually(() => times('started').length, 'the list command')
    if (name === 'stopped') stopping.abort()
    assert.equal(await list, null, name)
    assert.equal(signIn(), 'old', name)
    await none()
    assert.equal(signIn(), NEW, name)
  }
})

test('a Codex that never ends is stopped after the longest time', UNIX, async t => {
  const { dir, command, times, none } = slow(t, Infinity)
  assert.deepEqual(await codexAsker({ answerMs: 1000, longestMs: 2000 })(command, dir, QUESTION), [])
  const [[pid]] = times('started')
  assert.ok(alive(pid))
  await none()
})

test('a runner that stops lets a question to Codex end by itself first, and asks nothing more', UNIX, async t => {
  const { command, times, signIn } = slow(t, 1500)
  const ctx = await setup(t, { codexEndsMs: 8000 })
  const { runner } = ctx.start({ commands: { ...ctx.commands, codex: command } })
  await eventually(() => times('started').length, 'a question')
  assert.equal(signIn(), 'old')
  await runner.close()
  assert.deepEqual([times('started').every(([pid]) => !alive(pid)), signIn() === NEW], [true, true])
  const asked = times('started').length
  assert.equal(await codexAsker({})(command, ctx.dir, QUESTION), null)
  assert.equal(times('started').length, asked)
})

test('stopping gives up on a Codex that never ends, and leaves none behind', UNIX, async t => {
  const { dir, command, times, none } = slow(t, Infinity)
  const asked = codexAsker({})(command, dir, QUESTION)
  await eventually(() => times('started').length === 2, 'a question and the program it started')
  await closeCodex(command, 300)
  assert.equal(await asked, null, 'a question that was stopped is not an empty answer')
  await none()
  openCodex(command)
})

test('an account check that hears nothing for ten seconds goes on, and Codex still finishes', UNIX, async t => {
  const { command, none, signIn } = slow(t, 12000)
  const ctx = await setup(t)
  const accounts = watchAccounts({ commands: { ...ctx.commands, codex: command }, home: ctx.home })
  await accounts.check()
  assert.equal(signIn(), 'old')
  const codex = accounts.report().find(({ agent }) => agent === 'codex')
  assert.deepEqual([codex.label, codex.fingerprint], ['ChatGPT account', null])
  await none()
  assert.equal(signIn(), NEW)
})

async function busyCodex(t) {
  const ctx = await setup(t)
  const signedInAs = email => writeFileSync(join(ctx.dir, 'codex.account.json'), JSON.stringify({ account: { type: 'chatgpt', email, planType: 'pro' } }))
  signedInAs('lan@example.org')
  const accounts = watchAccounts({ commands: ctx.commands, home: ctx.home })
  await accounts.check()
  const { method, fingerprint } = accounts.report().find(({ agent }) => agent === 'codex')
  process.env.LEGAN_FAKE_MODEL_LIST = 'hang'
  t.after(() => { delete process.env.LEGAN_FAKE_MODEL_LIST; openCodex(ctx.commands.codex) })
  const open = longestMs => codexPrints(ctx.commands.codex, ['debug', 'models'], ctx.dir, { answerMs: 100, longestMs })
  const hung = () => eventually(() => existsSync(join(ctx.dir, 'codex.hung')), 'the open question')
  return { ...ctx, accounts, signedInAs, sent: { method, fingerprint }, open, hung }
}

test('while a question to Codex is open, work waits for its own: it stops on another account and starts on the right one', UNIX, async t => {
  await Promise.all([['mai@example.net', 'account_changed'], ['lan@example.org', undefined]].map(async ([email, reason]) => {
    const b = await busyCodex(t)
    void b.open(21000)
    await b.hung()
    b.signedInAs(email)
    const [problem, now] = await Promise.all([b.accounts.problem('codex', b.sent), signedInNow('codex', { command: b.commands.codex, home: b.home })])
    assert.equal(problem?.reason, reason, email)
    assert.ok(now.fingerprint, 'work for another computer is told the account by name')
    assert.equal(now.fingerprint === b.sent.fingerprint, reason === undefined)
  }))
})

test('work never starts on a question that did not get its turn, and a stop ends the wait at once', UNIX, async t => {
  const b = await busyCodex(t)
  void b.open(20000)
  await b.hung()
  const stopping = new AbortController()
  const stopped = b.accounts.problem('codex', b.sent, stopping.signal)
  const closed = b.accounts.problem('codex', b.sent)
  const check = b.accounts.check()
  await sleep(300)
  const began = performance.now()
  stopping.abort()
  assert.equal((await stopped).reason, 'account_changed')
  assert.ok(performance.now() - began < 500)
  const before = b.accounts.report()
  const closing = closeCodex(b.commands.codex, 1000)
  assert.equal((await closed).reason, 'account_changed')
  await check
  assert.ok(performance.now() - began < 1000)
  assert.deepEqual(b.accounts.report(), before, 'the regular check changes nothing')
  await closing
})

test('a Codex that could not be asked is not called signed out', UNIX, async t => {
  const { commands: { codex }, home, dir } = await setup(t)
  process.env.LEGAN_FAKE_SIGNED_OUT = '1'
  t.after(() => { delete process.env.LEGAN_FAKE_SIGNED_OUT; openCodex(codex) })
  writeFileSync(join(dir, 'codex.account.json'), JSON.stringify({ account: null, requiresOpenaiAuth: false }))
  const seen = async () => {
    const [[agent], { state, account }] = await Promise.all([probeAgents({ codex }, join(dir, 'scratch')), readAccount('codex', { command: codex, home })])
    return [agent.problem, agent.ownProvider, state, account?.method]
  }
  assert.deepEqual(await seen(), [undefined, true, 'in', 'own_provider'])
  await closeCodex(codex, 1000)
  assert.deepEqual(await seen(), [undefined, null, 'unclear', undefined])
})
