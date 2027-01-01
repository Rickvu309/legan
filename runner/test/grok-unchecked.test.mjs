import './made-up-homes.mjs'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { markSignedIn, watchAccounts } from '../accounts.mjs'
import { bootOf, startOf } from '../family.mjs'
import { grokUse } from '../grok-account.mjs'
import { legan } from '../home.mjs'
import { calls, fakeAgent } from './fake-agents.mjs'
import { fakeGrok as account, named } from './fake-grok.mjs'
import { eventually, types, withEnv } from './harness.mjs'
import { UNIX, withGrok } from './with-grok.mjs'

const QUICK = { limitMs: 1500, againMs: 50, restMs: 100, waitMs: 100 }
const MINUTE = 60_000
const NO_ANSWER = [['unclear', { greeting: null }], ['silent', { account: { ...named(), logs: [] } }]]
const sentOf = ({ agent, method, fingerprint }) => ({ agent, method, fingerprint })

function otherCheck() {
  const { folder } = grokUse()
  mkdirSync(folder, { recursive: true })
  const note = join(folder, randomUUID())
  writeFileSync(note, JSON.stringify({ kind: 'check', pid: process.pid, started: startOf(process.pid), boot: bootOf() }))
  return () => rmSync(note, { force: true })
}

function place(t) {
  const dir = mkdtempSync(join(tmpdir(), 'legan-grok-unchecked-'))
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
  const at = { now: 0, told: 0 }
  const accounts = watchAccounts({ commands: { grok: grok.command, codex: fakeAgent(dir, 'codex', 'process.exit(1)') }, home, me: async () => ({ accountsKey: 'a1'.repeat(32) }), ticks: () => at.now, onChange: () => { at.told++ }, grokMs: QUICK })
  const seen = () => [accounts.unchecked('grok'), accounts.report().map(({ agent }) => agent)]
  return { ...grok, home, accounts, at, renew, seen }
}

test('a check without an answer says that Grok Build is not checked, until the next one that has an answer, and each change is told', UNIX, async t => {
  for (const [name, plan] of NO_ANSWER) {
    const { accounts, at, plant, renew, seen } = place(t)
    await accounts.check()
    const [known] = accounts.report()
    assert.deepEqual(seen(), [false, ['grok']], name)
    plant(plan)
    renew()
    const before = at.told
    await accounts.check()
    assert.deepEqual([seen(), at.told > before], [[true, []], true], name)
    plant({})
    const again = at.told
    await accounts.check()
    assert.deepEqual([seen(), accounts.report(), at.told > again], [[false, ['grok']], [known], true], name)
  }
})

test('the first check of a computer without an answer is told too, and Codex never gets the word', UNIX, async t => {
  const { accounts, at, plant, seen } = place(t)
  plant({ greeting: null })
  await accounts.check()
  assert.deepEqual([seen(), at.told > 0, accounts.unchecked('codex')], [[true, []], true, false])
})

test('a start without an answer tells the word before the next round', UNIX, async t => {
  const { accounts, at, plant, renew, seen } = place(t)
  await accounts.check()
  const [known] = accounts.report()
  plant({ greeting: null })
  renew()
  const before = at.told
  assert.equal((await accounts.problem('grok', sentOf(known))).reason, 'account_unnamed')
  assert.deepEqual([seen(), at.told > before], [[true, []], true])
})

test('a named account stays while another check holds the sign-in, and a minute later the next check decides', UNIX, async t => {
  for (const [name, frees, after] of [['still held', false, [true, []]], ['free again', true, [false, ['grok']]]]) {
    const { accounts, at, renew, seen } = place(t)
    await accounts.check()
    const [known] = accounts.report()
    const release = otherCheck()
    try {
      renew()
      const told = at.told
      await accounts.check()
      at.now += MINUTE - 1
      await accounts.check()
      const problem = await accounts.problem('grok', sentOf(known))
      assert.deepEqual([problem.reason, seen(), accounts.report(), at.told - told], ['account_unnamed', [false, ['grok']], [known], 0], name)
      await accounts.check()
      assert.equal(accounts.due(), false, name)
      at.now += 1
      assert.equal(accounts.due(), true, name)
      if (frees) release()
      await accounts.check()
      assert.deepEqual([seen(), accounts.due()], [after, false], name)
    } finally {
      release()
    }
  }
})

test('while another check holds the sign-in, an account that nobody named since the last sign-in is not checked', UNIX, async t => {
  for (const [name, before] of [['never named', async () => {}], ['signed in again', async ({ accounts, home }) => { await accounts.check(); markSignedIn(home) }]]) {
    const ctx = place(t)
    await before(ctx)
    const release = otherCheck()
    try {
      ctx.renew()
      await ctx.accounts.check()
      assert.equal(ctx.accounts.unchecked('grok'), true, name)
    } finally {
      release()
    }
  }
})

const wordOf = machine => id => machine()?.agents?.find(agent => agent.id === id)?.problem

test('the computer reports Grok Build as not checked while its account doesn’t answer, and work that runs goes on', UNIX, async t => {
  const { dir, backend, start, signedInAt, machine } = await withGrok(t)
  start({ wakeCheckMs: 100, probeEveryMs: 500, grokMs: { ...QUICK, limitMs: 15_000, waitMs: 10_000, lookMs: 100, laterMs: 100, giveUpMs: MINUTE } })
  const word = wordOf(machine)
  const run = backend.queueRun({ agent: 'grok', mode: 'work', prompt: '[hangs]', folder: 'one', streams: ['textDelta'] })
  await backend.until(() => types(backend.events(run.id)).some(type => ['textDelta', 'failed'].includes(type)), MINUTE, 'the first words')
  assert.ok(types(backend.events(run.id)).includes('textDelta'), JSON.stringify(backend.events(run.id)))
  assert.equal(word('grok'), undefined)
  account(join(dir, 'account'), { greeting: null })
  writeFileSync(signedInAt, '{"renewed":true}')
  await backend.until(() => word('grok') === 'unchecked', 15000, 'the word')
  assert.deepEqual([word('claude'), word('codex'), machine().accounts.some(({ agent }) => agent === 'grok')], [undefined, undefined, false])
  assert.deepEqual(machine().agents.find(({ id }) => id === 'grok').version, '1.0.121')
  account(join(dir, 'account'))
  await backend.until(() => word('grok') === undefined && machine().accounts.some(({ agent }) => agent === 'grok'), 15000, 'the account')
  assert.ok(!types(backend.events(run.id)).some(type => ['done', 'failed', 'stopped'].includes(type)))
  backend.askStop(run.id)
  await backend.settled(run.id)
  assert.equal(backend.events(run.id).at(-1).type, 'stopped')
})

test('what stops Grok Build on the computer goes before a check without an answer', UNIX, async t => {
  const outdated = ({ dir, commands }) => { commands.grok = account(join(dir, 'account'), { version: 'grok 1.0.100 (0000000)' }).command }
  const signedOut = ({ dir, commands }) => { commands.grok = account(join(dir, 'account'), { models: ['You are not authenticated.'], greeting: ['grok.com'] }).command }
  for (const [word, options, prepare] of [['sandbox', { wallProblem: async () => ({ problem: 'sandbox', reason: 'sandbox_unavailable', error: 'made up' }) }, () => {}], ['outdated', {}, outdated], ['signed_out', {}, signedOut]]) {
    const ctx = await withGrok(t)
    prepare(ctx)
    const { runner } = ctx.start({ wakeCheckMs: 100, probeEveryMs: 300, grokMs: QUICK, ...options })
    const from = () => ctx.machine()?.polls ?? 0
    await ctx.backend.until(() => wordOf(ctx.machine)('grok') === word, 15000, word)
    const polls = from()
    await ctx.backend.until(() => from() >= polls + 2, 30000, 'two more reports')
    assert.equal(wordOf(ctx.machine)('grok'), word)
    await runner.close()
  }
})

test('while another check holds the sign-in, a start asks for itself and hands no request over', UNIX, async t => {
  const { dir, start, run, backend, machine } = await withGrok(t)
  start({ wakeCheckMs: 100, grokMs: QUICK })
  await backend.until(() => machine()?.accounts?.some(({ agent }) => agent === 'grok'), 15000, 'the account')
  const release = otherCheck()
  try {
    const { type, reason } = (await run({ prompt: 'Write', folder: 'one' })).events.at(-1)
    assert.deepEqual([type, reason, calls(dir, 'grok').length], ['failed', 'account_unnamed', 0])
    const { polls } = machine()
    await backend.until(() => machine().polls >= polls + 2, 30000, 'two more reports')
    assert.deepEqual([wordOf(machine)('grok'), machine().accounts.some(({ agent }) => agent === 'grok')], [undefined, true])
  } finally {
    release()
  }
  await eventually(async () => (await run({ prompt: 'Write', folder: 'two' })).events.at(-1).type === 'done', 'work that starts again')
})

test('a server that doesn’t name Grok Build hears neither the word nor anything else of it, while its account gives no answer', UNIX, async t => {
  for (const knownAgents of [null, ['claude', 'codex']]) {
    const { dir, start, machine, backend } = await withGrok(t, { knownAgents })
    account(join(dir, 'account'), { greeting: null })
    const { runner } = start({ wakeCheckMs: 100, probeEveryMs: 300, grokMs: QUICK })
    await backend.until(() => machine()?.agents?.length && machine().polls > 5, 15000, 'reports')
    const { agents, accounts, sources, left } = machine()
    assert.doesNotMatch(JSON.stringify([agents, accounts, sources, left]), /grok|unchecked/)
    await runner.close()
  }
})

test('work that was handed over starts once its account answers, also when the last check had no answer', UNIX, async t => {
  const { dir, backend, start, signedInAt, run, machine } = await withGrok(t)
  start({ wakeCheckMs: 100, probeEveryMs: 300, grokMs: QUICK })
  const word = () => wordOf(machine)('grok')
  await backend.until(() => machine()?.accounts?.some(({ agent }) => agent === 'grok'), 15000, 'the account')
  account(join(dir, 'account'), { greeting: null })
  writeFileSync(signedInAt, '{"renewed":true}')
  await backend.until(() => word() === 'unchecked', 15000, 'the word')
  const { version } = machine().agents.find(({ id }) => id === 'grok')
  account(join(dir, 'account'))
  const { events } = await run({ prompt: 'Write', folder: 'one' })
  assert.deepEqual([version, events.at(-1).type], ['1.0.121', 'done'])
})
