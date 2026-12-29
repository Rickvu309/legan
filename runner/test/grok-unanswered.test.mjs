import './made-up-homes.mjs'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { watchAccounts } from '../accounts.mjs'
import { legan } from '../home.mjs'
import { fakeAgent } from './fake-agents.mjs'
import { fakeGrok as account, listed, named, OUT } from './fake-grok.mjs'
import { withEnv } from './harness.mjs'
import { UNIX, withGrok } from './with-grok.mjs'

const QUICK = { limitMs: 800, againMs: 50, restMs: 100, waitMs: 100 }
const MINUTE = 60_000
const QUIET = { greeting: null }

function place(t, more = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'legan-grok-unanswered-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const grok = account(dir)
  mkdirSync(join(dir, 'sign-in'))
  const signIn = join(dir, 'sign-in', 'auth.json')
  let turn = 0
  const renew = () => { writeFileSync(`${signIn}.new`, JSON.stringify({ turn: turn++ })); renameSync(`${signIn}.new`, signIn) }
  renew()
  withEnv(t, { GROK_AUTH_PATH: signIn })
  const home = legan(join(dir, 'home'))
  home.writeConfig({ server: 'https://legan.test', machineId: 'mach_1', name: 'Desk', token: 'made-up-device-token' })
  const at = { now: 0 }
  const accounts = watchAccounts({ commands: { grok: grok.command }, home, me: async () => ({ accountsKey: 'a1'.repeat(32) }), ticks: () => at.now, grokMs: QUICK, ...more })
  const starts = () => existsSync(grok.calls) ? readFileSync(grok.calls, 'utf8').split('\n').filter(line => line.includes('"args"') && !line.includes('"ended"') && !line.includes('"authenticate"')).length : 0
  const waits = () => {
    const from = at.now
    while (!accounts.due() && at.now - from < 60 * MINUTE) at.now += MINUTE / 2
    return accounts.due() ? (at.now - from) / MINUTE : null
  }
  return { ...grok, accounts, at, renew, starts, waits, reported: () => accounts.report().map(({ agent }) => agent) }
}

test('a check of Grok Build without an answer is made again after 1, 2 and 5 minutes, and then only in the usual rounds', UNIX, async t => {
  for (const [name, plan] of [['unclear', QUIET], ['silent', { account: { ...named(), logs: [] } }]]) {
    const { accounts, plant, waits, reported } = place(t)
    plant(plan)
    const waited = []
    for (let i = 0; i < 5; i++) { await accounts.check(); waited.push(waits()) }
    assert.deepEqual([waited, reported()], [[1, 2, 5, null, null], []], name)
  }
})

test('only an answer begins the row again: a named account, a sign-out or a version that is too old', UNIX, async t => {
  for (const [name, plan, shown] of [['named', {}, ['grok']], ['signed out', { models: [listed(OUT)], greeting: ['grok.com'] }, []], ['too old', { version: 'grok 1.0.100 (0000000)' }, []]]) {
    const { accounts, command, plant, renew, waits, reported } = place(t)
    plant(QUIET)
    await accounts.check()
    assert.equal(waits(), 1, name)
    renew()
    await accounts.check()
    assert.equal(waits(), 2, `${name}: a changed sign-in without an answer goes on with the row`)
    plant(plan)
    writeFileSync(command, `${readFileSync(command, 'utf8')}\n`)
    await accounts.check()
    assert.deepEqual([waits(), reported()], [null, shown], name)
    plant(QUIET)
    renew()
    await accounts.check()
    assert.equal(waits(), 1, name)
  }
})

test('a check for another reason in the meantime leaves the next one where it was', UNIX, async t => {
  const { accounts, at, plant, renew, waits } = place(t)
  plant(QUIET)
  await accounts.check()
  at.now += MINUTE / 2
  renew()
  await accounts.check()
  await accounts.checkOne('grok')
  assert.equal(waits(), 0.5)
  await accounts.check()
  assert.equal(waits(), 2)
})

test('an earlier check that finds the account reports it, and asks nothing more', UNIX, async t => {
  const { accounts, plant, waits, starts, reported } = place(t)
  plant(QUIET)
  await accounts.check()
  assert.equal(waits(), 1)
  plant({})
  await accounts.check()
  const asked = starts()
  assert.deepEqual([reported(), accounts.due()], [['grok'], false])
  await accounts.check()
  assert.equal(starts(), asked)
})

test('checks that are asked for together are one', UNIX, async t => {
  const alone = place(t)
  alone.plant(QUIET)
  await alone.accounts.check()
  const together = place(t)
  together.plant(QUIET)
  await Promise.all([together.accounts.check(), together.accounts.check(), together.accounts.check()])
  assert.deepEqual([together.starts(), together.waits()], [alone.starts(), 1])
})

test('a check of Grok Build alone and one of every agent at the same time are one look, with an answer and without', UNIX, async t => {
  for (const [name, plan, shown, next] of [['answered', {}, ['grok'], null], ['unanswered', QUIET, [], 1]]) {
    const looked = async checks => {
      const { accounts, plant, renew, starts, waits, reported } = place(t)
      await accounts.check()
      const before = starts()
      plant(plan)
      renew()
      await checks(accounts)
      return [starts() - before, reported(), waits()]
    }
    const [asked, ...rest] = await looked(accounts => accounts.checkOne('grok'))
    assert.deepEqual(rest, [shown, next], name)
    assert.deepEqual(await looked(accounts => Promise.all([accounts.checkOne('grok'), accounts.check()])), [asked, ...rest], name)
  }
})

test('Claude Code and Codex without an answer bring no earlier check, and neither does a computer that uses no Grok Build', UNIX, async t => {
  const mute = dir => fakeAgent(dir, 'mute', 'process.exit(1)')
  const dir = mkdtempSync(join(tmpdir(), 'legan-mute-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const others = place(t, { commands: { claude: mute(dir), codex: mute(dir) } })
  await others.accounts.check()
  assert.equal(others.waits(), null)
  let shut = null
  const closed = place(t, { shut: async () => shut })
  closed.plant(QUIET)
  await closed.accounts.check()
  shut = { reason: 'sandbox_unavailable', error: 'made up' }
  await closed.accounts.check()
  assert.equal(closed.waits(), null, 'where it can’t start')
  let open = true
  const unknown = place(t, { open: agent => agent !== 'grok' || open })
  unknown.plant(QUIET)
  await unknown.accounts.check()
  open = false
  assert.equal(unknown.waits(), null, 'where the server doesn’t know it')
})

test('the runner names the account again by itself a minute after a check without an answer', UNIX, async t => {
  const real = performance.now.bind(performance)
  let ahead = 0
  t.mock.method(performance, 'now', () => real() + ahead)
  const { dir, backend, start, signedInAt, machine } = await withGrok(t)
  const named = () => !!machine()?.accounts?.some(({ agent }) => agent === 'grok')
  start({ wakeCheckMs: 100, grokMs: QUICK })
  await backend.until(named, 15000, 'the account')
  const { calls } = account(join(dir, 'account'), QUIET)
  const looks = () => readFileSync(calls, 'utf8').split('\n').filter(line => line.includes('"args":["models"]')).length
  writeFileSync(signedInAt, '{"renewed":true}')
  await backend.until(() => !named(), 15000, 'a report without the account')
  account(join(dir, 'account'))
  const before = looks()
  await new Promise(ok => setTimeout(ok, 1500))
  assert.deepEqual([looks(), named()], [before, false])
  ahead += MINUTE
  await backend.until(named, 15000, 'the account again')
})
