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
import { keptLastAsked, keptRequest, lastAskedIn, requestIn } from '../grok-session.mjs'
import { WHY_NOT } from '../tools.mjs'
import { calls } from './fake-agents.mjs'
import { OUT, fakeGrok as account, listed, named } from './fake-grok.mjs'
import { alive, eventually, sleep, types } from './harness.mjs'
import { UNIX, withGrok } from './with-grok.mjs'

async function walled(t, { atWall = () => {}, door, answersTools, ...options } = {}) {
  const ctx = await withGrok(t, { answersTools })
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

for (const [name, own, note] of [['why the tools of Legan are not there', true, `The tools of Legan are not here in this work, because ${WHY_NOT.server_name}. Do not look for them.`], ['what to do when the tools of Legan are missing', false, 'If they are missing, say so to the person. Do not try to get the same result another way.']]) test(`a run that goes on is told once more ${name}`, UNIX, async t => {
  const { dir, home, backend, opened, over } = await walled(t, { answersTools: (_, __, res) => res.end('{"result":{"tools":[]}}') })
  writeFileSync(join(dir, 'grok.prompts'), '')
  if (own) {
    mkdirSync(join(home.tasks, 'one', '.grok'), { recursive: true })
    writeFileSync(join(home.tasks, 'one', '.grok/config.toml'), '[mcp_servers.legan]\nurl = "http://127.0.0.1:9"\n')
  }
  const run = backend.queueRun({ agent: 'grok', mode: 'work', prompt: '[hangs]', folder: 'one', streams: ['textDelta'], tools: { path: '/api/runs/tools', token: 'runs_made-up', allow: ['mcp__legan__find_chats'] } })
  await backend.until(() => types(backend.events(run.id)).includes('textDelta'), 15000, 'textDelta')
  opened[0].over()
  const events = await over(run)
  assert.deepEqual([events.at(-1).text, events[0].toolsOff], ['Whole answer.', own ? 'server_name' : undefined])
  const asked = readFileSync(join(dir, 'grok.prompts'), 'utf8').trim().split('\n').map(line => JSON.parse(line))
  assert.deepEqual(asked.map(([flag]) => flag), ['-s', '-r'])
  for (const [flag, , prompt] of asked) assert.ok(prompt.endsWith(note), flag)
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
  const accounts = join(home.home, 'accounts.json')
  const keeps = () => JSON.parse(readFileSync(accounts, 'utf8'))
  await eventually(() => existsSync(accounts) && keeps().grok?.account, 'the account of Grok Build')
  const asked = () => readFileSync(join(dir, 'account', 'grok.calls'), 'utf8').split('"authenticate":').length
  const before = asked()
  const { events } = await does({ prompt: '[refused]', folder: 'one' })
  assert.deepEqual([types(events), events.at(-1).text], [['started', 'step', 'stepDone', 'text', 'done'], 'Whole answer.'])
  assert.deepEqual(events.at(-1).tokens, { total: { 'grok-one': COUNTS }, turn: COUNTS })
  const [one, two] = calls(dir, 'grok')
  assert.equal(flagged(two.args, '-r'), flagged(one.args, '-s'))
  assert.ok(asked() - before >= 2)
  const kept = keeps()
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

async function cutOnce(t, { before = [], prompt, until = 'started' }) {
  const ctx = await walled(t)
  const { dir, backend, opened, over } = ctx
  writeFileSync(join(dir, 'cut-once'), '')
  let resumeSessionId
  for (const earlier of before) {
    const run = backend.queueRun({ agent: 'grok', mode: 'work', prompt: earlier, folder: 'one', ...(resumeSessionId && { resumeSessionId }) })
    resumeSessionId = (await over(run))[0].sessionId
  }
  writeFileSync(join(dir, 'grok.prompts'), '')
  rmSync(join(dir, 'cut-once'), { force: true })
  const run = backend.queueRun({ agent: 'grok', mode: 'work', prompt, folder: 'one', ...(resumeSessionId && { resumeSessionId }) })
  await backend.until(() => types(backend.events(run.id)).includes(until) && existsSync(join(dir, 'cut-once')), 15000, until)
  await sleep(200)
  opened.at(-1).over()
  const events = await over(run)
  const asked = readFileSync(join(dir, 'grok.prompts'), 'utf8').trim().split('\n').map(line => JSON.parse(line))
  return { ...ctx, run, events, asked, resumeSessionId }
}
const LEGANS_WORDS = /^Your last answer in this conversation was cut off/
const NOT_FOUND_OUT = 'The Grok Build sign-in on this computer expired or was refused, and Legan couldn’t check whether Grok Build has your request, so this work ended. If it changed files, they were not sent. Send your request again.'

test('new work that Grok Build had not kept yet when the sign-in ran out starts again with its whole request, in the conversation that Legan knows', UNIX, async t => {
  const { run, events, asked, backend, over } = await cutOnce(t, { prompt: 'Write a note [cut:unsaved]' })
  const { sessionId } = events[0]
  assert.deepEqual(asked, [['-s', sessionId, 'Write a note [cut:unsaved]'], ['-s', sessionId, 'Write a note [cut:unsaved]']])
  assert.deepEqual([run.status, types(events), events.at(-1).tokens.turn], ['done', ['started', 'text', 'step', 'stepDone', 'text', 'done'], { fresh: 60, cached: 40, written: 0, output: 20 }])
  const next = backend.queueRun({ agent: 'grok', mode: 'work', prompt: 'And on', folder: 'one', resumeSessionId: sessionId })
  assert.equal((await over(next)).at(-1).type, 'done')
})

test('a follow-up that Grok Build had not kept yet starts again with its own whole request, and nothing of the one before is asked again', UNIX, async t => {
  const { run, events, asked, resumeSessionId } = await cutOnce(t, { before: ['The first wish'], prompt: 'The second wish [cut:unsaved]' })
  assert.deepEqual(asked, [['-r', resumeSessionId, 'The second wish [cut:unsaved]'], ['-r', resumeSessionId, 'The second wish [cut:unsaved]']])
  assert.deepEqual([run.status, events[0].sessionId, types(events).filter(type => type === 'started').length], ['done', resumeSessionId, 1])
})

test('a follow-up in the same words as the message before is not taken for that one', UNIX, async t => {
  const same = 'Shorten it [cut:unsaved]'
  const { run, asked, resumeSessionId } = await cutOnce(t, { before: [same, same], prompt: same })
  assert.deepEqual([run.status, asked], ['done', [['-r', resumeSessionId, same], ['-r', resumeSessionId, same]]])
})

test('a request that Grok Build has kept is gone on with and not sent again, for new work and for a follow-up', UNIX, async t => {
  for (const before of [[], ['The first wish']]) {
    const { run, events, asked } = await cutOnce(t, { before, prompt: '\nWrite @notes  [cut:saved]\n\n' })
    const { sessionId } = events[0]
    assert.deepEqual([run.status, asked.length, asked[1].slice(0, 2), events.at(-1).text], ['done', 2, ['-r', sessionId], 'Whole answer.'])
    assert.match(asked[1][2], LEGANS_WORDS)
  }
})

for (const [name, cut, until] of [['its last line is broken off', 'torn', 'started'], ['it can’t be opened', 'closed', 'started'], ['it is not there though a step was done', 'step', 'step'], ['it is not there though a word was said', 'word', 'text']]) test(`when Legan can’t tell from what Grok Build keeps whether it has the request, because ${name}, the work ends and is not started again`, UNIX, async t => {
  const { run, events, asked } = await cutOnce(t, { prompt: `Write a note [cut:${cut}]`, until: until === 'text' ? 'started' : until })
  assert.deepEqual([run.status, events.at(-1).error, events.at(-1).reason, asked.length, run.uploads], ['failed', NOT_FOUND_OUT, undefined, 1, []])
})

test('the request of a run is found in what Grok Build keeps by its place and its words', () => {
  const line = (index, text) => `${JSON.stringify({ type: 'user', content: [{ type: 'text', text }], ...(index !== null && { prompt_index: index }) })}\n`
  const answer = `${JSON.stringify({ type: 'assistant', content: 'Done.' })}\n`
  const long = 'A long wish. '.repeat(30000)
  const [first, broken] = [line(0, 'Shorten it') + answer, '{"type":"us']
  assert.deepEqual(['', line(null, 'About this computer'), first, first + line(null, 'x') + line(1, 'More'), first + broken].map(lastAskedIn), [-1, -1, 0, 1, 0])
  for (const [kept, last, said, found] of [
    ['', -1, 'Shorten it', 'missing'],
    [line(null, 'Shorten it'), -1, 'Shorten it', 'missing'],
    [first, 0, 'Shorten it', 'missing'],
    [first + line(1, 'Shorten it'), 0, 'Shorten it', 'there'],
    [line(0, 'Shorten it') + broken, -1, 'Shorten it', 'there'],
    [line(0, long.trim()), -1, `${long}\n\n`, 'there'],
    [line(0, 'Write to @\u2060notes'), -1, 'Write to @\u2060notes ', 'there'],
    [broken, -1, 'Shorten it', 'unclear'],
    [first + broken, 0, 'Shorten it', 'unclear'],
    [`${broken}\n${first}`, 0, 'Shorten it', 'missing'],
    [line(0, 'Shorten'), -1, 'Shorten it', 'unclear'],
  ]) assert.equal(requestIn(kept, last, said), found, `${kept.slice(0, 200)} | ${last}`)
})

test('a conversation that could not be read before the start counts as unclear after it, and one without any file as new', UNIX, async t => {
  const { dir } = await withGrok(t)
  const [home, id] = [join(dir, 'made-up'), randomUUID()]
  assert.deepEqual([keptLastAsked(home, id), keptRequest(home, id, -1, 'Write')], [-1, 'missing'])
  const history = join(home, 'sessions', 'work', id, 'chat_history.jsonl')
  mkdirSync(history, { recursive: true })
  assert.deepEqual([keptLastAsked(home, id), keptRequest(home, id, -1, 'Write')], [null, 'unclear'])
  rmSync(history, { recursive: true })
  writeFileSync(history, `${JSON.stringify({ type: 'user', content: [{ type: 'text', text: 'Write' }], prompt_index: 0 })}\n`)
  assert.deepEqual([-1, 0, null].map(last => keptRequest(home, id, last, 'Write')), ['there', 'missing', 'unclear'])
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

const OTHER = { account: named('another-user') }
const SAME = {}
const SILENT = { greeting: null }
const KINDS = [{ folder: 'one' }, { folder: 'c0', mode: 'chat' }]
const QUICK = { lookMs: 1000, laterMs: 100, limitMs: 2000, againMs: 50 }

async function handed(t, options = {}) {
  const ctx = await walled(t, { grokMs: QUICK, ...options })
  const [prompts, asked] = [join(ctx.dir, 'grok.prompts'), join(ctx.dir, 'account', 'grok.calls')]
  writeFileSync(prompts, '')
  const looks = () => readFileSync(asked, 'utf8').trim().split('\n').map(line => JSON.parse(line)).filter(({ args, ended }) => args[0] === 'agent' && ended).length
  return { ...ctx, looks, words: () => readFileSync(prompts, 'utf8').split('\n').filter(Boolean).length, queue: spec => ctx.backend.queueRun({ agent: 'grok', mode: 'work', prompt: 'Write', ...spec }) }
}
const signsIn = plan => ({ dir, signedInAt }) => {
  account(join(dir, 'account'), plan)
  writeFileSync(signedInAt, '{"another":true}')
}
const endOf = events => { const { type, reason } = events.at(-1); return [type, reason, events.some(event => ['text', 'done', 'question'].includes(event.type))] }

test('when the account changes while an input loads, no words go to the other one', UNIX, async t => {
  const ctx = await handed(t)
  const { backend, looks, words, queue, over } = ctx
  assert.equal((await over(queue({ folder: 'zero' }))).at(-1).type, 'done')
  const before = looks()
  backend.stranger.now = { only: /\/inputs\//, status: 503 }
  const run = queue({ folder: 'one', inputs: [{ fileId: backend.addFile('brief.md', 'brief\n'), path: 'brief.md' }] })
  await eventually(() => looks() > before && backend.stranger.sent.length, 'the account to be asked while the input loads')
  await sleep(200)
  signsIn(OTHER)(ctx)
  backend.stranger.now = null
  assert.deepEqual([endOf(await over(run)), words(), run.uploads], [['failed', 'account_changed', false], 1, []])
})

test('when the account changes before the words are handed over, none go to the other one, in a document and in a chat', UNIX, async t => {
  for (const kind of KINDS) {
    const { words, queue, over } = await handed(t, { atWall: signsIn(OTHER) })
    const run = queue(kind)
    assert.deepEqual([endOf(await over(run)), words(), run.uploads], [['failed', 'account_changed', false], 0, []])
  }
})

test('a renewed sign-in of the same person before the words are handed over lets the work go on', UNIX, async t => {
  const { looks, words, queue, over } = await handed(t, { atWall: signsIn(SAME) })
  const before = looks()
  assert.deepEqual([endOf(await over(queue({ folder: 'one' }))), words(), looks() - before >= 2], [['done', undefined, true], 1, true])
})

test('when nobody can say who is signed in before the words are handed over, the work ends at the limit and none go out', UNIX, async t => {
  const { words, queue, over } = await handed(t, { atWall: signsIn(SILENT), grokMs: { ...QUICK, giveUpMs: 1500 } })
  assert.deepEqual([endOf(await over(queue({ folder: 'one' }))), words()], [['failed', 'account_unnamed', false], 0])
})

test('an answer that is there before the account was looked at again goes out only for the same account, in a document and in a chat', UNIX, async t => {
  for (const kind of KINDS) for (const [plan, end, files] of [[OTHER, ['failed', 'account_changed', false], []], [SAME, ['done', undefined, true], ['note.md']]]) {
    const { dir, words, queue, over } = await handed(t, { atWall: ({ dir }) => account(join(dir, 'account'), plan) })
    const run = queue({ ...kind, prompt: '[signs-in]' })
    assert.deepEqual([endOf(await over(run)), words(), run.uploads.map(({ path }) => path), calls(dir, 'grok').length], [end, 1, files, 1])
  }
})

test('an answer whose program is still open when another account is found does not go out', UNIX, async t => {
  const { dir, words, queue, over } = await handed(t, { atWall: ({ dir }) => account(join(dir, 'account'), OTHER), grokMs: { ...QUICK, lookMs: 50 } })
  const run = queue({ folder: 'one', prompt: '[signs-in-stays]' })
  assert.deepEqual([endOf(await over(run)), words(), run.uploads, calls(dir, 'grok').length], [['failed', 'account_changed', false], 1, [], 1])
})

test('a run that goes on after its sign-in ran out hands over no words when the account changes before that', UNIX, async t => {
  let walls = 0
  const { opened, words, begins, over } = await handed(t, { atWall: ctx => { if (++walls === 2) signsIn(OTHER)(ctx) } })
  const run = await begins('[hangs]')
  opened[0].over()
  assert.deepEqual([(await over(run)).at(-1).reason, words(), walls], ['account_changed', 1, 2])
})

test('a stop while the account is looked at ends the work at once and leaves no program, before the words and before the answer', UNIX, async t => {
  for (const [prompt, atWall, sent] of [['Write', signsIn(SILENT), 0], ['[signs-in]', ({ dir }) => account(join(dir, 'account'), SILENT), 1]]) {
    const { dir, backend, looks, words, queue, over } = await handed(t, { atWall, grokMs: { ...QUICK, giveUpMs: 60_000 } })
    const run = queue({ folder: 'one', prompt })
    const works = () => alive(calls(dir, 'grok')[0].pid)
    await eventually(() => words() === sent && calls(dir, 'grok').length && works() === !sent, sent ? 'the program to end after its words' : 'the program to start')
    const before = looks()
    await eventually(() => looks() > before + 1, 'the account to be asked again')
    assert.deepEqual([words(), works(), types(backend.events(run.id)).filter(type => ['text', 'done', 'failed'].includes(type))], [sent, !sent, []])
    const began = performance.now()
    backend.askStop(run.id)
    assert.deepEqual([(await over(run)).at(-1).type, words(), run.uploads], ['stopped', sent, []])
    assert.ok(performance.now() - began < 10_000)
    await eventually(() => !works(), 'the program to be gone')
  }
})

test('a run without a line from the program for the longest time ends, but not while a step is open', UNIX, async t => {
  const { begins, over } = await walled(t, { silentMs: 900 })
  const run = await begins('[long-step]', 'step')
  const events = await over(run)
  assert.equal(events.find(({ type }) => type === 'stepDone').ok, true)
  assert.equal(events.at(-1).type, 'failed')
  assert.match(events.at(-1).error, /gave no sign of work for/)
})
