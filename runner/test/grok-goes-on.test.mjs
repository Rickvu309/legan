import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { join } from 'node:path'
import test from 'node:test'
import { watchAccounts } from '../accounts.mjs'
import { bootOf, startOf } from '../family.mjs'
import { grokUse } from '../grok-account.mjs'
import { calls } from './fake-agents.mjs'
import { OUT, fakeGrok as account, listed, named } from './fake-grok.mjs'
import { eventually, sleep, types } from './harness.mjs'
import { UNIX, withGrok } from './with-grok.mjs'

async function walled(t, { atWall = () => {}, door, ...options } = {}) {
  const ctx = await withGrok(t)
  const opened = []
  const wall = async ({ file, args, env, folder, onSignInEnded }) => {
    const one = { over: onSignInEnded, closed: 0 }
    opened.push(one)
    await atWall(ctx)
    return { start: { file, args, cwd: folder, env: { ...env, ...(door && { HTTPS_PROXY: door.address }) } }, trouble: () => null, close() { one.closed = 1; door?.close() } }
  }
  ctx.start({ wall, ...options })
  const begins = async (prompt, until = 'textDelta') => {
    const run = ctx.backend.queueRun({ agent: 'grok', mode: 'work', prompt, folder: 'one', streams: ['textDelta'] })
    await ctx.backend.until(() => types(ctx.backend.events(run.id)).includes(until), 15000, until)
    return run
  }
  const over = async run => {
    await ctx.backend.settled(run.id)
    return ctx.backend.events(run.id)
  }
  return { ...ctx, opened, begins, over }
}
const flagged = (args, flag) => args[args.indexOf(flag) + 1]
const COUNTS = { fresh: 66, cached: 44, written: 0, output: 22 }

test('a run whose sign-in ran out in the middle goes on once in the same conversation, and reads as one answer', UNIX, async t => {
  const { dir, home, opened, begins, over } = await walled(t)
  const run = await begins('[hangs]')
  opened[0].over()
  const events = await over(run)
  assert.deepEqual(types(events).filter(type => type !== 'textDelta'), ['started', 'step', 'stepDone', 'text', 'done'])
  const texts = events.filter(({ type }) => type.startsWith('text'))
  assert.deepEqual([new Set(texts.map(({ id }) => id)).size, texts.at(-1).text, events.at(-1).text], [1, 'Whole answer.', 'Whole answer.'])
  assert.deepEqual(events.at(-1).tokens, { total: { 'grok-one': COUNTS }, turn: COUNTS })
  const [one, two] = calls(dir, 'grok')
  assert.deepEqual([flagged(two.args, '-r'), flagged(one.args, '-s')], [events[0].sessionId, events[0].sessionId])
  assert.deepEqual(opened.map(({ closed }) => closed), [1, 1])
  assert.equal(readFileSync(join(home.tasks, 'one', 'note.md'), 'utf8'), '# Note\n')
})

test('nothing more is sent for a run from the moment its sign-in ran out, also while its program still ends', UNIX, async t => {
  let sent = 0
  const service = createServer((_, res) => { sent++; res.end('{}') }).listen(0, '127.0.0.1')
  await once(service, 'listening')
  const close = () => { service.closeAllConnections(); service.close() }
  t.after(close)
  const { opened, begins, over } = await walled(t, { door: { address: `http://127.0.0.1:${service.address().port}`, close } })
  const run = await begins('[asks-on]')
  await eventually(() => sent > 2, 'a program that goes on asking')
  opened[0].over()
  const until = sent
  assert.equal((await over(run)).at(-1).text, 'Whole answer.')
  assert.equal(sent, until)
})

test('the second time the sign-in runs out the work ends with what to do, and is not started again', UNIX, async t => {
  const { dir, opened, begins, over } = await walled(t)
  writeFileSync(join(dir, 'hangs-again'), '')
  const run = await begins('[hangs]')
  opened[0].over()
  await eventually(() => opened.length === 2, 'the second start')
  await sleep(500)
  opened[1].over()
  const { type, reason, error } = (await over(run)).at(-1)
  assert.deepEqual([type, reason, calls(dir, 'grok').length], ['failed', 'account_signed_out', 2])
  assert.match(error, /Sign in to Grok Build there again, then start the work again\.$/)
})

test('a run whose sign-in the service refused goes on once, after the account was asked again', UNIX, async t => {
  const { dir, home, run: does } = await walled(t)
  const asked = () => readFileSync(join(dir, 'account', 'grok.calls'), 'utf8').split('"authenticate":').length
  const before = asked()
  const { events } = await does({ prompt: '[refused]', folder: 'one' })
  assert.deepEqual([types(events), events.at(-1).text], [['started', 'step', 'stepDone', 'text', 'done'], 'Whole answer.'])
  assert.deepEqual(events.at(-1).tokens, { total: { 'grok-one': COUNTS }, turn: COUNTS })
  const [one, two] = calls(dir, 'grok')
  assert.equal(flagged(two.args, '-r'), flagged(one.args, '-s'))
  assert.ok(asked() - before >= 2)
  const kept = JSON.parse(readFileSync(join(home.home, 'accounts.json'), 'utf8'))
  assert.deepEqual([!!kept.grok.account, kept.grok.refusedAt], [true, undefined])
})

test('an answer in a chat starts again with its own question, and not after a tool was used', UNIX, async t => {
  const { dir, run: does } = await walled(t)
  const { events } = await does({ mode: 'chat', prompt: 'the question [early-401]', folder: 'c1' })
  assert.deepEqual([types(events), calls(dir, 'grok').length], [['started', 'text', 'done'], 2])
  assert.match(events.at(-1).text, /^Answered: the question/)
  assert.ok(calls(dir, 'grok').every(({ args }) => args.includes('-s') && !args.includes('-r')))
  const used = await does({ mode: 'chat', prompt: '[refused]', folder: 'c2' })
  assert.deepEqual([used.events.at(-1).reason, calls(dir, 'grok').length], ['account_expired', 3])
})

test('a refused and an ended sign-in share the one new start', UNIX, async t => {
  const { dir, opened, begins, over } = await walled(t)
  writeFileSync(join(dir, 'refused-again'), '')
  const run = await begins('[hangs]')
  opened[0].over()
  const { type, reason, error } = (await over(run)).at(-1)
  assert.deepEqual([type, reason, calls(dir, 'grok').length], ['failed', 'account_expired', 2])
  assert.match(error, /refused the sign-in on this computer/)
})

test('a refused run ends when the computer is signed out', UNIX, async t => {
  const { dir, run: does } = await walled(t, { atWall: ({ dir }) => { account(join(dir, 'account'), { models: [listed(OUT)], greeting: ['grok.com'] }) } })
  const { type, reason, error } = (await does({ prompt: '[refused]', folder: 'one' })).events.at(-1)
  assert.deepEqual([type, reason, calls(dir, 'grok').length], ['failed', 'account_signed_out', 1])
  assert.match(error, /refused the sign-in on this computer/)
})

test('the words of an answer or a tool do not start a run again', UNIX, async t => {
  const { dir, run: does } = await walled(t)
  for (const [prompt, folder] of [['[tells-401]', 'one'], ['[tool-401]', 'two']]) {
    const { events } = await does({ prompt, folder })
    assert.equal(events.at(-1).type, 'done', prompt)
  }
  assert.equal(calls(dir, 'grok').length, 2)
})

const checking = () => {
  const { folder } = grokUse()
  mkdirSync(folder, { recursive: true })
  const note = join(folder, randomUUID())
  writeFileSync(note, JSON.stringify({ kind: 'check', pid: process.pid, started: startOf(process.pid), boot: bootOf() }))
  return () => rmSync(note)
}

test('a run waits for a check of the sign-in and starts when it has ended', UNIX, async t => {
  let ends
  const { dir, backend, over } = await walled(t, { atWall: () => { ends = checking() } })
  const run = backend.queueRun({ agent: 'grok', mode: 'work', prompt: 'write', folder: 'one' })
  await eventually(() => ends, 'the check')
  await sleep(1500)
  assert.deepEqual([backend.events(run.id).length, calls(dir, 'grok').length], [0, 0])
  ends()
  assert.deepEqual([(await over(run)).at(-1).type, calls(dir, 'grok').length], ['done', 1])
})

test('a run that waited for a check to its limit has not started and says to try again', UNIX, async t => {
  const { dir, run: does } = await walled(t, { atWall: checking, useWaitMs: 300 })
  const { events } = await does({ prompt: 'write', folder: 'one' })
  assert.deepEqual([types(events), events[0].reason, calls(dir, 'grok').length], [['failed'], 'account_unnamed', 0])
  assert.match(events[0].error, /Another check of its sign-in is still running\./)
})

test('a stop while a run waits for a check ends it before it has started', UNIX, async t => {
  let ends
  const { dir, backend, over } = await walled(t, { atWall: () => { ends = checking() } })
  const run = backend.queueRun({ agent: 'grok', mode: 'work', prompt: 'write', folder: 'one' })
  await eventually(() => ends, 'the check')
  await sleep(300)
  backend.askStop(run.id)
  assert.deepEqual([types(await over(run)), calls(dir, 'grok').length], [['stopped'], 0])
  ends()
  await sleep(700)
  assert.equal(calls(dir, 'grok').length, 0)
})

test('a sign-in that runs out while a run waits to start counts once the run has started, and ends nothing else', UNIX, async t => {
  const ends = []
  const { dir, backend, opened, over } = await walled(t, { atWall: () => { ends.push(checking()) } })
  const queued = folder => backend.queueRun({ agent: 'grok', mode: 'work', prompt: 'write', folder })
  const stopped = queued('one')
  await eventually(() => ends.length === 1, 'the first check')
  await sleep(300)
  backend.askStop(stopped.id)
  await eventually(() => { opened[0].over(); return opened[0].closed }, 'the stop')
  assert.deepEqual(types(await over(stopped)), ['stopped'])
  ends[0]()
  const run = queued('two')
  await eventually(() => ends.length === 2, 'the second check')
  opened[1].over()
  ends[1]()
  await eventually(() => ends.length === 3, 'the start with a new sign-in')
  ends[2]()
  assert.equal((await over(run)).at(-1).type, 'done')
  assert.equal(opened.length, 3)
  assert.ok(calls(dir, 'grok').length <= 2)
})

test('a step that is still open ends first, and is not done a second time', UNIX, async t => {
  const { home, opened, begins, over } = await walled(t)
  const run = await begins('[long-step]', 'step')
  opened[0].over()
  await sleep(700)
  assert.equal(opened[0].closed, 0)
  const events = await over(run)
  assert.deepEqual([run.status, events.filter(({ type }) => type === 'step').length, events.find(({ type }) => type === 'stepDone').ok], ['done', 1, true])
  assert.ok(existsSync(join(home.tasks, 'one', 'note.md')))
})

test('a run that had not begun to answer starts with its own request', UNIX, async t => {
  const { dir, backend, opened, over } = await walled(t)
  const run = backend.queueRun({ agent: 'grok', mode: 'work', prompt: '[mute] write', folder: 'one' })
  await eventually(() => existsSync(join(dir, 'spoke')), 'the silent start')
  opened[0].over()
  const events = await over(run)
  assert.deepEqual([run.status, types(events)[0], events.at(-1).text], ['done', 'started', 'Wrote note.md.'])
  assert.ok(calls(dir, 'grok').every(({ args }) => args.includes('-s') && !args.includes('-r')))
})

test('a stop while the sign-in is renewed wins at once, and the renewal goes on to its end', UNIX, async t => {
  const { dir, backend, opened, begins, over } = await walled(t)
  const run = await begins('[hangs]')
  const held = join(dir, 'held')
  writeFileSync(held, '')
  const { calls: asked } = account(join(dir, 'account'), { held })
  const looks = () => readFileSync(asked, 'utf8').trim().split('\n').map(line => JSON.parse(line)).filter(({ args }) => args[0] === 'models')
  const before = looks().length
  opened[0].over()
  await eventually(() => looks().length > before, 'the check of the account')
  backend.askStop(run.id)
  const events = await over(run)
  assert.deepEqual([events.at(-1).type, calls(dir, 'grok').length], ['stopped', 1])
  assert.ok(!looks().at(-1).ended)
  account(join(dir, 'account'))
  rmSync(held)
  await eventually(() => looks().at(-1).ended, 'the check to end by itself')
})

test('a run does not go on with another account', UNIX, async t => {
  const { dir, opened, begins, over } = await walled(t)
  const run = await begins('[hangs]')
  account(join(dir, 'account'), { account: named('another-user') })
  opened[0].over()
  const { type, reason } = (await over(run)).at(-1)
  assert.deepEqual([type, reason, calls(dir, 'grok').length], ['failed', 'account_changed', 1])
})

test('a run ends when the account on the computer changes while it works', UNIX, async t => {
  const { dir, signedInAt, begins, over } = await walled(t, { grokMs: { lookMs: 50, laterMs: 50 } })
  const run = await begins('[hangs]')
  account(join(dir, 'account'), { account: named('another-user') })
  writeFileSync(signedInAt, '{"another":true}')
  const { type, reason } = (await over(run)).at(-1)
  assert.deepEqual([type, reason], ['failed', 'account_changed'])
})

const DOUBT = { lookMs: 50, laterMs: 100, limitMs: 2000, againMs: 50 }

async function doubted(t, grokMs) {
  const ctx = await walled(t, { grokMs: { ...DOUBT, ...grokMs } })
  const first = await ctx.begins('[hangs]')
  account(join(ctx.dir, 'account'), { greeting: null })
  writeFileSync(ctx.signedInAt, '{"another":true}')
  const queue = spec => ctx.backend.queueRun({ agent: 'grok', mode: 'work', prompt: 'Write', ...spec })
  return { ...ctx, first, queue }
}

test('while the account of a working run is in doubt no other work starts with it, and the same account lets it start', UNIX, async t => {
  const { dir, home, commands, backend, first, queue, over } = await doubted(t, { giveUpMs: 60_000 })
  const [second, left] = ['two', 'three'].map(folder => queue({ folder }))
  const other = queue({ agent: 'claude', folder: 'four' })
  assert.equal((await over(other)).at(-1).type, 'done')
  backend.askStop(left.id)
  assert.equal((await over(left)).at(-1).type, 'stopped')
  for (const turn of ['first', 'second', 'third']) {
    const ofItsOwn = await watchAccounts({ commands, home, grokMs: DOUBT }).problem('grok', undefined, AbortSignal.timeout(60_000))
    assert.equal(ofItsOwn.reason, 'account_unnamed', `a work that asks for itself now would fail, the ${turn} time`)
  }
  assert.deepEqual([types(backend.events(second.id)), calls(dir, 'grok').length], [[], 1])
  account(join(dir, 'account'))
  assert.equal((await over(second)).at(-1).type, 'done')
  assert.equal(types(backend.events(first.id)).includes('failed'), false)
})

test('a doubt that nobody clears ends the working run with its files still there, and the next work asks for itself', UNIX, async t => {
  const { dir, home, backend, first, queue, over } = await doubted(t, { giveUpMs: 2500 })
  const second = queue({ folder: 'two' })
  const ended = (await over(first)).at(-1)
  assert.deepEqual([ended.type, ended.reason, first.uploads], ['failed', 'account_unnamed', []])
  assert.match(ended.error, /couldn’t check whether Grok Build still uses the same account/)
  assert.equal(readFileSync(join(home.tasks, 'one', 'note.md'), 'utf8'), '# Note\n')
  const asked = (await over(second)).at(-1)
  assert.deepEqual([asked.reason, types(backend.events(second.id)), calls(dir, 'grok').length], ['account_unnamed', ['failed'], 1])
})

test('a run without a line from the program for the longest time ends, but not while a step is open', UNIX, async t => {
  const { begins, over } = await walled(t, { silentMs: 900 })
  const run = await begins('[long-step]', 'step')
  const events = await over(run)
  assert.equal(events.find(({ type }) => type === 'stepDone').ok, true)
  assert.equal(events.at(-1).type, 'failed')
  assert.match(events.at(-1).error, /gave no sign of work for/)
})
