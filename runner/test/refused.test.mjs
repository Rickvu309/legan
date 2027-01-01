import './made-up-homes.mjs'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { AGENTS, buildArgs } from '../agents.mjs'
import { legan } from '../home.mjs'
import { holds as within } from '../reach.mjs'
import { SMALLEST, answerText, smaller } from '../smallest.mjs'
import { saying } from './fake-agents.mjs'
import { eventually, grantees, setup, sleep, types } from './harness.mjs'

const INIT = { type: 'system', subtype: 'init', session_id: 'b5a0c2d4-0000-4000-8000-000000000001', model: 'claude-haiku-5-5' }
const TOOL = { type: 'assistant', message: { content: [{ type: 'tool_use', id: 'toolu_1', name: 'Grep', input: { pattern: 'refused words' } }] } }
const TOOL_ENDS = { type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'toolu_1', content: 'ok' }] } }
const says = text => ({ type: 'assistant', message: { content: [{ type: 'text', text }] } })
const ends = result => ({ type: 'result', subtype: 'success', is_error: false, result, total_cost_usd: 0.25, duration_ms: 900, modelUsage: { haiku: { inputTokens: 5, outputTokens: 7, cacheReadInputTokens: 0, cacheCreationInputTokens: 0 } } })
const WHOLE = 'The whole answer, with the refused words.'
const work = result => saying([INIT, TOOL, TOOL_ENDS, says('Looked.'), ends(result)])
const holds = words => event => JSON.stringify(event).includes(words)

function refuses(run, picks, { status = 413, code } = {}) {
  const seen = []
  run.onPost.push(events => {
    seen.push({ at: Date.now(), seqs: events.map(({ seq }) => seq), refused: events.some(picks) })
    return events.some(picks) && { status, code }
  })
  return seen
}
const kept = (home, run) => join(home.home, 'unsent', `${run.id}.txt`)
const unsent = home => { try { return readdirSync(join(home.home, 'unsent')) } catch { return [] } }

test('a step keeps its full text while the database is busy', async t => {
  const { backend, start } = await setup(t)
  const run = backend.queueRun({ prompt: work(WHOLE), folder: 'step' })
  let attempts = 0
  run.onPost.push(events => events.some(e => e.type === 'step') && ++attempts <= 10 && { status: 503, code: 'database_busy' })
  start({ retryMs: [10] })
  await backend.settled(run.id)
  assert.equal(attempts, 11)
  assert.match(backend.events(run.id)[1].label, /refused words/)
  assert.equal(backend.events(run.id).at(-1).text, WHOLE)
})

for (const [status, code] of [[500], [400, 'invalid_request'], [413, 'event_too_large'], [422, 'too_odd']]) test(`a step that is refused with ${status} again and again holds back nothing: it goes out in its smallest form and the rest arrives whole`, async t => {
  const { backend, home, start } = await setup(t)
  const run = backend.queueRun({ prompt: work('All fine.'), folder: 'step' })
  const seen = refuses(run, event => event.type === 'step' && event.label.includes('refused words'), { status, code })
  start()
  await backend.settled(run.id)
  const events = backend.events(run.id)
  assert.deepEqual(events.map(({ seq, type }) => [seq, type]), [[1, 'started'], [2, 'step'], [3, 'stepDone'], [4, 'text'], [5, 'done']])
  assert.deepEqual(events[1], { seq: 2, type: 'step', id: 'toolu_1', tool: 'Legan', label: 'Legan couldn’t store this step.', detail: '' })
  assert.equal(events[3].text, 'Looked.')
  assert.equal(events[4].text, 'All fine.')
  const alone = seen.flatMap(({ refused, seqs }, i) => refused && seqs.length === 1 && seqs[0] === 2 ? [i] : [])
  assert.ok(alone.length >= 3)
  for (const i of alone.slice(-3)) assert.deepEqual([seen[i - 1].refused, seen[i + 1].refused, seen[i + 1].seqs], [false, false, []], 'each refusal stands between two accepted requests')
  assert.deepEqual(unsent(home), [])
})

for (const [what, result, text] of [
  ['answer', WHOLE, WHOLE],
  ['question', `LEGAN_QUESTION: ${WHOLE}`, WHOLE],
]) test(`a refused final ${what} ends the job, and its whole text stays on the computer in a place that the error names`, async t => {
  const { backend, home, start } = await setup(t)
  const run = backend.queueRun({ prompt: work(result), folder: 'last' })
  refuses(run, holds('whole answer'))
  const { runner } = start()
  await backend.settled(run.id)
  const last = backend.events(run.id).at(-1)
  assert.equal(run.status, 'failed')
  assert.match(last.error, new RegExp(`^Legan couldn’t store the ${what}\\b.* still on “test-computer”, in the folder “unsent” of its Legan folder, as ${run.id}\\.txt\\.$`))
  assert.equal(last.costUsd, 0.25)
  assert.equal(last.tokens.total.haiku.output, 7)
  assert.equal(readFileSync(kept(home, run), 'utf8'), `${text}\n`)
  if (process.platform === 'win32') assert.deepEqual(grantees(kept(home, run)), [process.env.USERNAME.toLowerCase()])
  else assert.deepEqual([kept(home, run), join(home.home, 'unsent')].map(path => statSync(path).mode & 0o777), [0o600, 0o700])
  await eventually(() => !runner.runs.size, 'the run to be over')
})

test('a refused answer with files ends as done with its files, and as failed when that is refused too', async t => {
  const { backend, home, start } = await setup(t)
  start()
  const first = backend.queueRun({ prompt: 'write a note', folder: 'files-1' })
  const text = []
  refuses(first, event => event.type === 'done' && !event.text.startsWith('Legan couldn’t') && text.push(event.text))
  const second = backend.queueRun({ prompt: 'write a note', folder: 'files-2' })
  refuses(second, event => event.type === 'done')
  await Promise.all([backend.settled(first.id), backend.settled(second.id)])
  const [done, failed] = [first, second].map(run => backend.events(run.id).at(-1))
  assert.equal(done.type, 'done')
  assert.match(done.text, /^Legan couldn’t store this answer\. .*Its files are here\.$/)
  assert.deepEqual(done.files, first.uploads.map(({ fileId }) => fileId))
  assert.equal(failed.type, 'failed')
  assert.match(failed.error, /^Legan couldn’t store the answer or its files\. /)
  for (const run of [first, second]) {
    const saved = readFileSync(kept(home, run), 'utf8')
    assert.ok(saved.startsWith(text[0]))
    assert.ok(run.uploads.length && run.uploads.every(({ path }) => saved.includes(`\n${path}`)), saved)
  }
})

test('the job is not called lost while an event is refused, however long that lasts', async t => {
  const { backend, start } = await setup(t, { backend: { leaseMs: 900 } })
  const run = backend.queueRun({ prompt: work(WHOLE), folder: 'beats' })
  const began = Date.now()
  refuses(run, event => event.type === 'stepDone' || (event.type === 'done' && Date.now() - began < 5000), { status: 500 })
  start({ retryMs: [200, 400] })
  await sleep(3500)
  assert.equal(run.status, 'running')
  assert.equal(run.refused, 0)
})

for (const [what, fault] of [['answers every request with 503', { status: 503 }], ['cannot be reached', true]]) test(`a server that ${what} for a while gets every event unchanged once it is well`, async t => {
  const { backend, home, start } = await setup(t)
  const run = backend.queueRun({ prompt: work(WHOLE), folder: 'away' })
  let away = true
  let tries = 0
  run.onPost.push(() => { tries++; return away && fault })
  start()
  await eventually(() => tries >= 12, 'many tries')
  assert.equal(run.events.size, 0)
  away = false
  await backend.settled(run.id)
  const events = backend.events(run.id)
  assert.deepEqual(types(events), ['started', 'step', 'stepDone', 'text', 'done'])
  assert.match(events[1].label, /refused words/)
  assert.equal(events[4].text, WHOLE)
  assert.deepEqual(unsent(home), [])
})

test('a refusal that ends before the third time leaves the event as it is, also when the server was away in between', async t => {
  const { backend, home, start } = await setup(t)
  const run = backend.queueRun({ prompt: work(WHOLE), folder: 'short' })
  let alone = 0
  let beats = 0
  run.onPost.push(events => {
    if (!events.length) return alone === 2 && beats++ < 1 && { status: 503 }
    if (!events.some(({ type }) => type === 'step')) return false
    return (events.length > 1 || alone++ < 4) && { status: 503 }
  })
  start()
  await backend.settled(run.id)
  assert.equal(alone, 5, 'four refusals alone, in two rows of two, and then accepted')
  assert.match(backend.events(run.id)[1].label, /refused words/)
  assert.equal(backend.events(run.id).at(-1).text, WHOLE)
  assert.deepEqual(unsent(home), [])
})

test('what replaced a refused answer survives a restart and goes out once', async t => {
  const { backend, home, start } = await setup(t)
  const run = backend.queueRun({ prompt: work(WHOLE), folder: 'again' })
  let away = false
  run.onPost.push(events => (away ? true : events.some(holds('whole answer')) && { status: 413 }))
  const { runner, lines } = start()
  const seen = () => lines.some(line => line.includes('in its smallest form'))
  run.onPost.push(batch => { if (batch.some(({ type }) => type === 'failed')) { away = true; return true } return false })
  await eventually(seen, 'the smallest form')
  await eventually(() => away, 'its first try')
  await runner.close()
  const [saved] = Object.values(home.readState().runs)
  assert.deepEqual(types(saved.pending), ['failed'])
  run.onPost.length = 0
  start()
  await backend.settled(run.id)
  assert.deepEqual(types(backend.events(run.id)), ['started', 'step', 'stepDone', 'text', 'failed'])
  assert.equal(run.duplicates, 0)
  assert.equal(readFileSync(kept(home, run), 'utf8'), `${WHOLE}\n`)
})

async function* heard(body, sent) {
  const parts = []
  try {
    for await (const part of body) {
      parts.push(part)
      yield part
    }
  } finally {
    sent.push(String(Buffer.concat(parts)))
  }
}

test('nothing that was saved is ever sent, not by this runner and not by the next one', async t => {
  const { backend, home, start } = await setup(t)
  const sent = []
  const { fetch } = globalThis
  t.mock.method(globalThis, 'fetch', async (url, options = {}) => {
    const { body } = options
    if (typeof body === 'string') sent.push(body)
    else if (body instanceof FormData) for (const [, value] of body) sent.push(typeof value === 'string' ? value : await value.text())
    else if (body?.[Symbol.asyncIterator]) return fetch(url, { ...options, body: heard(body, sent) })
    else if (body) throw new Error('a body that this test can’t read')
    return fetch(url, options)
  })
  const first = backend.queueRun({ prompt: work(WHOLE), folder: 'same' })
  refuses(first, holds('whole answer'))
  const { runner } = start()
  await backend.settled(first.id)
  await eventually(() => !runner.runs.size, 'the run to be over')
  writeFileSync(kept(home, first), 'planted-in-the-saved-answer')
  const polls = () => [...backend.machines.values()][0].polls
  for (const again of [false, true]) {
    if (again) {
      await runner.close()
      start()
    }
    const next = backend.queueRun({ prompt: 'write a note', folder: again ? 'later' : 'same' })
    await backend.settled(next.id)
    assert.ok(next.uploads.length)
    const before = polls()
    await eventually(() => polls() > before + 1, 'two more polls')
  }
  assert.ok(sent.some(body => body.includes('"running"')) && sent.length > 10)
  assert.ok(sent.filter(body => body.includes('filename="note.md"')).length >= 2, 'the results are read here too')
  assert.deepEqual(sent.filter(body => body.includes('planted-in-the-saved-answer')), [])
  assert.equal(readFileSync(kept(home, first), 'utf8'), 'planted-in-the-saved-answer')
})

test('an answer that can’t be saved on the computer is not replaced', async t => {
  const { backend, home, start } = await setup(t)
  const run = backend.queueRun({ prompt: work(WHOLE), folder: 'full' })
  let blocked = true
  refuses(run, event => blocked && holds('whole answer')(event))
  writeFileSync(join(home.home, 'unsent'), 'in the way')
  const { lines } = start()
  await eventually(() => lines.some(line => line.includes('couldn’t keep what the server refused')), 'the runner to say so')
  blocked = false
  await backend.settled(run.id)
  assert.equal(backend.events(run.id).at(-1).text, WHOLE)
})

test('an event out of order ends the run as before and is never made smaller', async t => {
  const { backend, home, start } = await setup(t)
  for (const code of ['events_gap', 'events_out_of_order', 'events_after_end']) {
    const run = backend.queueRun({ prompt: work(WHOLE), folder: code })
    refuses(run, event => event.type === 'done', { status: 422, code })
    const { runner, lines } = start()
    await eventually(() => lines.some(line => line.includes(`(422 ${code})`)), 'the run to be given up')
    await runner.close()
    assert.ok(!backend.events(run.id).some(({ type }) => type === 'failed'))
  }
  assert.deepEqual(unsent(home), [])
})

const PLACE = '~/.legan/unsent/run_1.txt'
const read = { files: [{ path: 'a.md' }] }
const tokens = { total: { haiku: { fresh: 1, cached: 0, written: 0, output: 2 } } }
const spent = { costUsd: 1, durationMs: 2, tokens }
const FULL = {
  started: [{ sessionId: 's', model: 'haiku', read: { repository: 'r', commit: 'c' }, more: 'x' }, ['sessionId', 'model', 'read']],
  step: [{ id: 'a', tool: 'Grep', label: 'l', detail: 'd' }, ['id']],
  stepDone: [{ id: 'a', ok: false, label: 'l', detail: 'd' }, ['id', 'ok']],
  code: [{ how: 'summary', why: 'proxy_off', more: 'x' }, ['how', 'why']],
  text: [{ id: 'text-1', text: 'x' }, ['id']],
  textDelta: [{ id: 'text-1', text: 'x' }, ['id']],
  writeDelta: [{ id: 'a', text: 'x' }, ['id']],
  plan: [{ items: [{ text: 'x', state: 'completed' }] }, []],
  testPlan: [{ plan: [{ case: 'c1', command: 'x', expected: 'x' }] }, []],
  testResult: [{ result: { case: 'c1', command: 'npm test', exitCode: 1, durationMs: 5, log: 'fil_1', blocked: 'x' } }, []],
  done: [{ text: 'x', files: ['fil_1'], read, unchecked: true, ...spent }, ['files', 'read', 'unchecked', ...Object.keys(spent)]],
  question: [{ text: 'x', read, ...spent }, Object.keys(spent)],
  failed: [{ error: 'x', reason: 'plan_limit', limit: { window: 'five_hour' }, ...spent }, ['reason', 'limit', ...Object.keys(spent)]],
  stopped: [{ ...spent }, Object.keys(spent)],
}

const GIVES_ITS_PLACE = ['message']

test('every kind of event has a smallest form that keeps what the server decides with, and the news of a message gives its place to an empty step', () => {
  const listed = /EVENT_TYPES = \[([^\]]*)\]/.exec(readFileSync(new URL('../../server/src/modules/runs/index.ts', import.meta.url), 'utf8'))[1].match(/\w+/g).sort()
  assert.ok(listed.length > 5)
  assert.deepEqual([...Object.keys(SMALLEST), ...GIVES_ITS_PLACE].sort(), listed)
  assert.deepEqual([...Object.keys(FULL), ...GIVES_ITS_PLACE].sort(), listed)
  for (const [type, [fields, keeps]] of Object.entries(FULL)) {
    const event = { seq: 7, type, ...fields }
    const small = smaller(event, { computer: 'Desk', place: PLACE })
    if (type === 'stopped') { assert.equal(small, null); continue }
    assert.equal(small.seq, 7)
    assert.equal(small.type, ({ question: 'failed', testPlan: 'step' })[type] ?? type)
    for (const name of keeps) assert.deepEqual(small[name], fields[name], `${type} keeps ${name}`)
    assert.ok(!['x', 'l'].some(value => [small.text, small.error, small.label].includes(value)), type)
    if (type !== 'done') assert.equal(smaller(small, { computer: 'Desk', place: PLACE }), null, `${type} has nothing smaller`)
  }
})

test('an answer becomes done only with its files and with what it read, and a build or checks job never does', () => {
  const done = { seq: 1, type: 'done', text: 'x', files: ['fil_1'], read, ...spent }
  const small = smaller(done, { computer: 'Desk', place: PLACE })
  assert.deepEqual(small.read, read)
  const last = smaller(small, { computer: 'Desk', place: PLACE })
  assert.deepEqual([last.type, last.tokens, smaller(last, { computer: 'Desk', place: PLACE })], ['failed', tokens, null], 'the error goes on naming the place')
  assert.equal(smaller({ ...done, files: [] }, { computer: 'Desk', place: PLACE }).type, 'failed')
  assert.equal(smaller(done, { computer: 'Desk', place: PLACE, job: true }).type, 'failed')
  for (const result of [{ evidence: {} }, { checked: {} }, { pullRequest: {} }]) assert.equal(smaller({ ...done, ...result }, { computer: 'Desk', place: PLACE }).type, 'failed')
  assert.match(small.text, /^Legan couldn’t store this answer\. The whole text is still on “Desk”, in ~\/\.legan\/unsent\/run_1\.txt\. Its files are here\.$/)
  assert.match(smaller(done, { place: PLACE }).text, / still on the computer that did the work, in /)
  assert.equal(smaller(smaller(done, { computer: 'Old name', place: PLACE }), { computer: 'Desk', place: PLACE }).type, 'failed', 'a new name of the computer in between changes nothing')
  assert.match(answerText({ type: 'done', text: '', files: [], checked: { commit: 'abc' } }, { folder: '~/x' }), /"commit": "abc"/)
})

test('a place is named from the home folder, an odd id never leaves the folder, and only what is beyond the newest 50 and older than 30 days goes', () => {
  assert.equal(legan(join(homedir(), '.legan')).unsent.place('run_1'), PLACE)
  assert.match(legan(join(tmpdir(), 'other')).unsent.place('../../x'), /^the folder “unsent” of its Legan folder, as [0-9a-f]{32}\.txt$/)
  const home = legan(mkdtempSync(join(tmpdir(), 'unsent-')))
  const idOf = i => `run_${String(i).padStart(26, '0')}`
  const at = i => join(home.home, 'unsent', `${idOf(i)}.txt`)
  for (let i = 0; i < 53; i++) {
    home.unsent.write(idOf(i), 'x')
    utimesSync(at(i), i + 1, i + 1)
  }
  home.unsent.write(idOf(0), 'again')
  assert.equal(unsent(home).length, 50)
  assert.deepEqual([existsSync(at(0)), existsSync(at(3)), existsSync(at(4)), existsSync(at(52))], [true, false, true, true])
  const days = n => Date.now() / 1000 - n * 24 * 60 * 60
  for (let i = 100; i < 153; i++) home.unsent.write(idOf(i), 'x')
  for (const [i, age] of [[100, 29], [101, 31]]) utimesSync(at(i), days(age), days(age))
  home.unsent.write(idOf(153), 'x')
  assert.deepEqual([existsSync(at(100)), existsSync(at(101)), existsSync(at(52)), unsent(home).length], [true, false, false, 54])
})

test('only answers of Legan are cleared from the folder of unsent answers, and other files stay', () => {
  const home = legan(mkdtempSync(join(tmpdir(), 'unsent-')))
  const folder = join(home.home, 'unsent')
  const others = ['letter.txt', 'run_1.txt', 'run_notes.txt', `my-run_${'0'.repeat(26)}.txt`, `${'a'.repeat(31)}.txt`, 'letter.txt.12.tmp', `run_${'0'.repeat(26)}.txt.old`]
  const own = Array.from({ length: 60 }, (_, i) => i % 2 ? `run_${String(i).padStart(26, '0')}.txt` : `${String(i).padStart(32, 'a')}.txt`)
  const half = [`run_${'1'.repeat(26)}.txt.12.tmp`, `${'b'.repeat(32)}.txt.12.tmp`]
  mkdirSync(folder, { recursive: true })
  for (const name of [...others, ...own, ...half]) {
    writeFileSync(join(folder, name), name)
    utimesSync(join(folder, name), 1, 1)
  }
  mkdirSync(join(folder, 'more.txt'))
  const id = `run_${'9'.repeat(26)}`
  home.unsent.write(id, 'x')
  const left = unsent(home)
  assert.deepEqual(left.filter(name => !own.includes(name)).sort(), [...others, 'more.txt', `${id}.txt`].sort())
  assert.equal(left.filter(name => own.includes(name)).length, 49)
})

test('neither agent may read the saved answers, in a document, a chat or a build', { skip: process.platform === 'win32' }, () => {
  const folder = join(homedir(), '.legan', 'unsent')
  const task = join(homedir(), '.legan', 'tasks', 'work-1')
  const settingsIn = args => JSON.parse(args[args.indexOf('--settings') + 1])
  const claude = [
    ...[false, true].map(chat => AGENTS.claude.args({ grants: { added: [], unheld: null }, chat })),
    ...[false, true].map(commands => buildArgs({ agent: 'claude', commands })),
  ].map(settingsIn)
  for (const { permissions } of claude) assert.equal(permissions.blockReadsOutsideWorkingDirectories, true)
  assert.ok(claude.at(-1).sandbox.credentials.files.some(({ path, mode }) => path === folder && mode === 'deny'))
  const codex = [AGENTS.codex.args({ task }), AGENTS.codex.args({ task, closed: true }), buildArgs({ agent: 'codex', commands: true, folder: task })]
  for (const args of codex) {
    const profile = args.find(arg => /^permissions\.\w+\.filesystem=/.test(arg))
    const open = [...profile.matchAll(/"([^"]+)"="(?:read|write)"/g)].map(([, path]) => path)
    assert.ok(open.includes(':minimal'))
    assert.deepEqual(open.filter(path => path.startsWith('/') && (within(path, folder) || within(folder, path))), [])
  }
})
