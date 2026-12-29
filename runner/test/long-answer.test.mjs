import './made-up-homes.mjs'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { EVENT_BYTES, withMarksThatFit } from '../copy.mjs'
import { redactAll } from '../redact.mjs'
import { holdsAnswer, listsWithin, shortened, smaller } from '../smallest.mjs'
import { SLOW_BUILD, UNIX, builder } from './builder.mjs'
import { fakeAgent, saying } from './fake-agents.mjs'
import { eventually, setup, types } from './harness.mjs'

const PLACE = '~/.legan/unsent/run_1.txt'
const SAYS = `This answer was too long for Legan, so it is shortened here. The whole text is still on “Desk”, in ${PLACE}.`
const where = () => ({ computer: 'Desk', place: PLACE })
const bytes = value => Buffer.byteLength(JSON.stringify(value))
const LONG = 'Một câu dài. '.repeat(30_000).trim()
const COST = { costUsd: 0.25, durationMs: 900 }
const TOKENS = { total: { haiku: { fresh: 5, cached: 0, written: 0, output: 7 } } }
const answers = result => saying([
  { type: 'system', subtype: 'init', session_id: 'b5a0c2d4-0000-4000-8000-000000000001', model: 'claude-haiku-5-5' },
  { type: 'result', subtype: 'success', is_error: false, result, total_cost_usd: 0.25, duration_ms: 900, modelUsage: { haiku: { inputTokens: 5, outputTokens: 7, cacheReadInputTokens: 0, cacheCreationInputTokens: 0 } } },
])
const WRITER = `
if (process.argv.includes('--version')) { console.log('2.1.347 (Claude Code)'); process.exit(0) }
if (process.argv[2] === 'auth') { console.log('{"loggedIn":true}'); process.exit(0) }
let prompt = ''
process.stdin.setEncoding('utf8').on('data', d => prompt += d).on('end', () => {
  require('node:fs').writeFileSync('note.md', 'A note.')
  for (const line of JSON.parse(prompt.slice(5)).lines) console.log(JSON.stringify(line))
})
`
const kept = (home, run) => readFileSync(join(home.home, 'unsent', `${run.id}.txt`), 'utf8')
const unsent = home => { try { return readdirSync(join(home.home, 'unsent')) } catch { return [] } }
const REFUSED = /couldn't send events|refused event/

test('a build with a very long answer counts as done, with its evidence unchanged and the whole answer on the computer', UNIX, async t => {
  const b = await builder(t, { checks: ['grep "a + b" src/sum.js'] })
  const build = said => `fs.writeFileSync('src/sum.js', 'export const sum = (a, b) => a + b\\n'); done(${said})`
  const usual = await b.last(b.order(build("'Fixed sum.'")), SLOW_BUILD)
  const task = b.order(build("'Một câu dài. '.repeat(30000)"), { order: 'wo2', key: 'WO-2' })
  const done = await b.last(task, SLOW_BUILD)
  assert.equal(done.type, 'done', done.error)
  assert.deepEqual(b.lines.filter(line => REFUSED.test(line)), [], 'the first try is the one that is stored')
  assert.match(done.text, /^Một câu dài\. .*\n\nThis answer was too long for Legan, so it is shortened here\. The whole text is still on “test-computer”, in .*\.$/s)
  const plainly = ({ evidence: { base, files, checks, patchTruncated } }) => ({ base, files, patchTruncated, checks: checks.map(({ name, command, status, exitCode }) => ({ name, command, status, exitCode })) })
  assert.deepEqual(plainly(done), plainly(usual))
  assert.deepEqual([done.tokens, done.costUsd], [usual.tokens, usual.costUsd])
  const saved = kept(b.home, task)
  assert.ok(saved.startsWith(LONG))
  assert.ok(saved.includes(JSON.stringify(done.evidence, null, 2)), 'the evidence that was sent is the evidence from before')
  await eventually(() => !b.runner.runs.size, 'the run to be over')
})

test('a very long answer with files keeps its files and what it cost', async t => {
  const { backend, commands, dir, home, start } = await setup(t)
  commands.claude = fakeAgent(dir, 'writer', WRITER)
  const run = backend.queueRun({ prompt: answers(LONG), folder: 'files' })
  const { lines } = start()
  await backend.settled(run.id)
  const done = backend.events(run.id).at(-1)
  assert.equal(done.type, 'done', done.error)
  assert.equal(done.files.length, 1)
  assert.deepEqual(done.files, run.uploads.map(({ fileId }) => fileId))
  assert.deepEqual([done.costUsd, done.durationMs, done.tokens.total.haiku.output], [0.25, 900, 7])
  assert.deepEqual(lines.filter(line => REFUSED.test(line)), [])
  assert.match(kept(home, run).slice(LONG.length), /^\n\nFiles in .*:\nnote\.md\n$/)
  assert.ok(kept(home, run).startsWith(LONG))
})

test('at the limit an answer stays as it is, and one byte more shortens it', () => {
  for (const letter of ['a', 'ế', '語', '👩‍🚀', '"']) {
    const event = { seq: 3, type: 'done', text: letter.repeat(2000), files: ['fil_1'], ...COST, tokens: TOKENS }
    const limit = bytes(event)
    assert.equal(shortened(event, where, limit), null)
    const short = shortened(event, where, limit - 1)
    assert.ok(bytes(short) < limit)
    assert.deepEqual({ ...short, text: event.text }, event)
    const [head, says] = short.text.split('\n\n')
    assert.equal(says, SAYS)
    assert.equal(head, letter.repeat(head.length / letter.length), `no half ${letter}`)
    assert.ok(limit - 1 - bytes(short) < bytes(letter), 'nothing more would fit')
  }
  assert.equal(shortened({ type: 'done', text: 'a'.repeat(EVENT_BYTES) }, where).text.endsWith(SAYS), true)
  assert.equal(shortened({ type: 'question', text: 'a'.repeat(EVENT_BYTES) }, where), null)
})

test('mixed text stops at the last whole character whose JSON bytes fit', () => {
  const pieces = ['a', '"', '\\', '\r\n', '\0', 'ế', 'e\u0301', '👩🏽‍🚀', '🇻🇳', '\ud800', '!', '\udc00', 'x' + '\u0301'.repeat(2000), 'z']
  const event = { seq: 3, type: 'done', text: pieces.join('') + 'a'.repeat(8000), ...COST }
  const shown = head => [head.trimEnd(), SAYS].filter(Boolean).join('\n\n')
  let head = ''
  for (const piece of pieces) {
    const next = head + piece
    const limit = bytes({ ...event, text: [next, SAYS].join('\n\n') })
    assert.equal(shortened(event, where, limit - 1).text, shown(head))
    assert.equal(shortened(event, where, limit).text, shown(next))
    head = next
  }
})

const lines = (n, word = 'const a = 1') => `${word}\n`.repeat(n)
const cutIn = text => {
  const event = { seq: 3, type: 'done', text }
  const limit = 3000
  const short = shortened(event, where, limit)
  assert.ok(bytes(short) <= limit, 'the closing line counts toward the limit')
  assert.ok(short.text.endsWith(`\n\n${SAYS}`))
  return short.text.slice(0, -SAYS.length - 2)
}

test('a cut inside a block of code closes the block before the last sentence', () => {
  for (const [what, before, end] of [
    ['a block', '```js\n', '```'],
    ['a block of waves', '~~~\n', '~~~'],
    ['a longer fence with a shorter one in it', '````md\n```\ninner\n```\n', '````'],
    ['a longer fence that a shorter one does not close', '`````\n```\n', '`````'],
    ['a fence of the other kind in it', '~~~\n```\n', '~~~'],
    ['a fence with words after it, which closes nothing', '```\n```js\n', '```'],
    ['a block in a list', '- Do this:\n\n  ```sh\n', '  ```'],
    ['the second of two blocks', '```\na\n```\n\nThen:\n\n~~~~\n', '~~~~'],
  ]) {
    const head = cutIn(`${before}${lines(500)}`)
    assert.ok(head.startsWith(before), what)
    assert.equal(head.split('\n').at(-1), end, what)
    assert.notEqual(head.split('\n').at(-2).trim(), end.trim(), what)
  }
})

test('a cut outside every block of code adds no fence', () => {
  for (const before of ['', '```js\nconst a = 1\n```\n\n', '~~~\n```\n~~~\n', '```\na\n`````\n', '```not a block```\n', 'In a line: ``` and ~~~\n']) {
    const text = `${before}${lines(500, 'Some words.')}\n\`\`\`\nlater\n\`\`\`\n`
    const head = cutIn(text)
    assert.ok(text.startsWith(head), before)
    assert.match(head, /[Smewords. ]$/)
  }
})

test('wherever the cut falls among fences, the shortened answer fits', () => {
  const text = ['Words.', '```js', 'a "quoted" line', '```', '~~~~~', '```', 'ế 語 👩‍🚀', '~~~~~', '\t````md', '```', '\t````', '```a```'].join('\n').repeat(8)
  const event = { seq: 3, type: 'done', text }
  for (let limit = bytes({ ...event, text: SAYS }) + 4; limit < bytes(event); limit++) {
    const short = shortened(event, where, limit)
    assert.ok(bytes(short) <= limit && short.text.endsWith(SAYS), `at ${limit}`)
  }
})

test('a result with one fact over the limit is not cut there: it goes on as it was', () => {
  const event = { seq: 3, type: 'done', text: LONG, evidence: { branch: 'x'.repeat(EVENT_BYTES), files: [] }, files: [] }
  assert.equal(shortened(event, where), null)
  assert.match(smaller(event, where()).error, /^Legan couldn’t store the result of this work, so it doesn’t count as done\./)
  assert.equal(shortened({ ...event, text: undefined }, where), null)
})

const ABOUT = 'The result of this work was too long for Legan, so parts of it are left out here.'
const LONG_NAME = 'a-long-folder/'.repeat(12)
const changedFile = (path, more) => ({ path, change: 'modified', added: 1, removed: 0, ...more })
function veryLarge({ files = 5000, letter = 'n', text = LONG } = {}) {
  const word = letter.repeat(2000)
  const paths = Array.from({ length: files }, (_, i) => `${LONG_NAME}${i}.js`)
  const list = listsWithin({
    repository: 'git.example.com/acme/app', base: 'a'.repeat(40), head: 'b'.repeat(40), branch: 'legan/wo-1-attempt-1',
    files: [...paths.map(path => changedFile(path)), changedFile('check.sh'), changedFile('web/.npmrc'), changedFile('package.json'), changedFile('logo.png', { added: null, removed: null })],
    patch: 'fil_1', patchTruncated: false, redacted: false,
    checks: Array.from({ length: 10 }, (_, i) => ({ name: letter.repeat(200), command: letter.repeat(500), status: 'failed', exitCode: 1, durationMs: 9, log: `fil_${i}`, reason: word, before: 'failed', beforeNote: word })),
    touched: [{ path: 'check.sh', how: 'decides' }, ...paths.slice(0, 1500).map(path => ({ path, how: 'added' }))],
    fits: { branch: 'main', commit: 'c'.repeat(40), answer: 'no', files: paths.slice(0, 50), more: 9 },
    packages: { changed: ['package.json', ...paths.slice(0, 80).map(path => `${path}/package.json`)] },
    without: { result: 'not_run', log: null, note: word },
  })
  const places = paths.slice(0, 20).map(path => ({ path, found: true }))
  const said = { criteria: Array.from({ length: 15 }, (_, i) => ({ n: i + 1, claim: 'done', places })), decisions: [], differs: [], notRun: [], missing: [], alsoFound: Array.from({ length: 4 }, () => letter.repeat(600)) }
  return { seq: 3, type: 'done', text, files: [], evidence: list, said, ...COST }
}

test('a very large result fits, whatever it is made of, and keeps every check, its log and what decides', () => {
  for (const [what, event] of Object.entries({ usual: veryLarge(), vietnamese: veryLarge({ letter: 'ế' }), noText: veryLarge({ letter: 'ế', text: '' }), shortText: veryLarge({ letter: 'ế', text: 'Done.' }) })) {
    assert.ok(bytes({ ...event, text: '' }) > EVENT_BYTES - 40_000, what)
    const short = shortened(event, where)
    const { evidence, text } = short
    assert.ok(bytes(short) <= EVENT_BYTES, what)
    const plain = ({ reason: _reason, beforeNote: _note, ...check }) => check
    assert.deepEqual(evidence.checks.map(plain), event.evidence.checks.map(plain), what)
    for (const path of ['check.sh', 'web/.npmrc', 'package.json', 'logo.png']) assert.ok(evidence.files.some(file => file.path === path), `${what}: ${path}`)
    assert.equal(evidence.files.length + evidence.left.files, 5004, what)
    assert.equal(evidence.touched.length + evidence.left.touched, 1501, what)
    assert.equal(evidence.packages.changed.length + evidence.left.packages, 81, what)
    assert.equal(evidence.fits.files.length + evidence.fits.more, 59, what)
    assert.deepEqual([evidence.patchTruncated, evidence.patchWhole, evidence.left.unseen, evidence.packages.changed[0], evidence.touched[0].path], [true, true, undefined, 'package.json', 'check.sh'], what)
    if (event.text === LONG) assert.ok(text.endsWith(SAYS) && Buffer.byteLength(text) > 16_000, what)
    else assert.equal(text, [event.text, ABOUT].filter(Boolean).join('\n\n'), what)
    assert.equal(holdsAnswer(event, PLACE), true)
    assert.equal(holdsAnswer(short, PLACE), false, 'the longer version stays on the computer')
  }
})

test('a list of files that is cut keeps a renamed file that decides, whichever of its names does', () => {
  const file = (path, from) => ({ path, change: 'renamed', from, added: 0, removed: 0 })
  const kept = [file('check.sh', 'test/old.sh'), file('npmrc.txt', '.npmrc'), file('old/pom.txt', 'pom.xml')]
  const cut = listsWithin({ files: [...Array.from({ length: 5000 }, (_, i) => changedFile(`${LONG_NAME}${i}.js`)), ...kept], patchTruncated: false, touched: [{ path: 'check.sh', how: 'decides' }], packages: { changed: ['pom.xml'] } })
  assert.ok(cut.left.files > 0)
  assert.deepEqual(cut.files.filter(({ from }) => from), kept)
})

test('the lists are shortened one after another, and only as far as needed', () => {
  const event = veryLarge({ letter: 'ế', text: '' })
  const lengths = ({ evidence: { files, touched, fits, packages, checks }, said }) => [files.length, touched.length, fits.files.length, packages.changed.length, bytes(said), bytes(checks)]
  let before = lengths(event)
  let steps = 0
  for (let limit = bytes(event) - 1; limit > 60_000; limit -= 4_000) {
    const short = shortened(event, where, limit)
    if (!short) break
    assert.ok(bytes(short) <= limit)
    const now = lengths(short)
    now.forEach((length, i) => assert.ok(length <= before[i], `${i} at ${limit}`))
    if (short.evidence.touched.length < event.evidence.touched.length) assert.deepEqual(short.evidence.files.map(({ path }) => path), ['check.sh', 'web/.npmrc', 'package.json', 'logo.png'])
    if (short.said.short) assert.equal(short.evidence.packages.changed.length, 1)
    assert.ok(short.evidence.packages.changed.length >= 1 && short.evidence.fits.files.length >= 1)
    before = now
    steps++
  }
  assert.ok(steps > 20)
})

test('files that nobody can see here are counted once they fall out of the list too', () => {
  const pictures = Array.from({ length: 5000 }, (_, i) => changedFile(`${LONG_NAME}${i}.png`, { added: null, removed: null }))
  const { files, left } = listsWithin({ files: [...pictures, changedFile('a.js')], touched: [], patchTruncated: false })
  assert.ok(files.length > 100 && files.every(({ added }) => added === null))
  assert.deepEqual(left, { files: 5001 - files.length, unseen: 5000 - files.length })
})

test('a test to look at yourself stays in the list of changed files too', () => {
  const event = veryLarge()
  const own = `${LONG_NAME}4999.js`
  const short = shortened({ ...event, evidence: { ...event.evidence, files: [...event.evidence.files, changedFile(own)], unread: { files: [own] } } }, where, 100_000)
  assert.deepEqual([short.evidence.unread, short.evidence.files.some(({ path }) => path === own)], [{ files: [own] }, true])
})

test('a short list of one kind stays whole while the long list of another kind gets shorter', () => {
  const listed = (how, n) => Array.from({ length: n }, (_, i) => ({ path: `test/${how}-${i}.js`, how }))
  const [long, short] = [listed('deleted', 800), listed('added', 3)]
  const event = { type: 'done', text: '', evidence: { files: [], touched: [...long, ...short], checks: [], patchTruncated: false } }
  const { evidence } = shortened(event, where, bytes(event) - 10_000)
  assert.deepEqual(evidence.touched.filter(({ how }) => how === 'added'), short)
  assert.ok(evidence.touched.length > 500 && evidence.touched.length < 803)
  assert.equal(evidence.touched.length + evidence.left.touched, 803)
})

test('a result that fits is not touched', () => {
  const evidence = { files: [changedFile('a.js')], touched: [{ path: 'a.test.js', how: 'added' }], packages: { changed: ['package.json'] }, patchTruncated: false }
  assert.equal(listsWithin(evidence), evidence)
  assert.equal(shortened({ type: 'done', text: 'Done.', evidence }, where), null)
})

const numbered = (n, make) => Array.from({ length: n }, (_, i) => make(i + 1))
const smallLimit = (attempt, limit) => {
  const evidence = listsWithin({
    repository: 'github.com/acme/app', base: 'a'.repeat(40), head: 'b'.repeat(40), branch: `legan/wo-1-attempt-${attempt}`,
    files: [...numbered(30, i => changedFile(`src/${i}.js`)), ...numbered(10, i => changedFile(`img/${i}.png`, { added: null, removed: null }))],
    patch: null, patchTruncated: false, redacted: false,
    checks: [{ name: 'Tests', command: 'npm test', status: 'passed', exitCode: 0, durationMs: 9, log: null }],
    touched: numbered(12, i => ({ path: `test/${i}.test.js`, how: 'added' })),
    packages: { changed: numbered(5, i => `web/${i}/package.json`) },
    unread: { files: numbered(6, i => `test/odd-${i}.test.js`) },
  })
  const said = { criteria: [{ n: 1, claim: 'done', places: numbered(6, i => ({ path: `src/${i}.js`, words: `src/${i}.js`, in: 'change' })) }], decisions: [], differs: ['It differs. '.repeat(30).trim()], notRun: [], missing: [], alsoFound: [] }
  return shortened(withMarksThatFit({ seq: 1, ...redactAll({ type: 'done', text: 'Added it.', files: [], evidence, said }, []) }), where, limit)
}

test('two results with small limits are exactly the ones that the server’s test takes', () => {
  const results = JSON.parse(readFileSync(new URL('../fixtures/short-results.json', import.meta.url), 'utf8'))
  assert.deepEqual(JSON.parse(JSON.stringify([smallLimit(1, 2000), smallLimit(2, 1300)])), results)
})

test('a stored value is hidden before the answer is cut', async t => {
  const { backend, config, home, start } = await setup(t)
  const run = backend.queueRun({ prompt: answers(`${config.token} `.repeat(30_000)), folder: 'hidden' })
  start()
  await backend.settled(run.id)
  const { type, text } = backend.events(run.id).at(-1)
  assert.equal(type, 'done')
  for (const shown of [text, kept(home, run)]) assert.ok(!shown.includes(config.token.slice(0, 8)))
})

test('an answer that can’t be saved on the computer is not shortened', async t => {
  const { backend, home, start } = await setup(t)
  writeFileSync(join(home.home, 'unsent'), 'in the way')
  const run = backend.queueRun({ prompt: answers(LONG), folder: 'full' })
  const { lines } = start()
  await eventually(() => lines.some(line => line.includes('couldn’t keep what the server refused')), 'three refusals')
  assert.equal(lines.filter(line => line.includes('couldn’t keep the whole answer')).length, 1)
  assert.deepEqual(Object.values(home.readState().runs).flatMap(({ pending }) => pending).map(({ type, text }) => [type, text]), [['done', LONG]])
  assert.equal(run.status, 'running')
})

test('a runner that stops between saving and sending sends the shortened answer once', async t => {
  const { backend, home, start } = await setup(t)
  const run = backend.queueRun({ prompt: answers(LONG), folder: 'again' })
  let away = true
  let tried = 0
  run.onPost.push(events => away && events.some(({ type }) => type === 'done') && !!++tried)
  const { runner } = start()
  await eventually(() => tried, 'the first try')
  await runner.close()
  const [saved] = Object.values(home.readState().runs)
  assert.deepEqual(types(saved.pending), ['done'])
  away = false
  start()
  await backend.settled(run.id)
  assert.deepEqual(backend.events(run.id).filter(({ type }) => type === 'done'), saved.pending)
  assert.equal(run.duplicates, 0)
  assert.ok(kept(home, run).startsWith(LONG))
  assert.deepEqual(unsent(home), [`${run.id}.txt`])
})

test('a shortened answer that is refused for another reason leaves the whole text as it was saved', async t => {
  const { backend, home, start } = await setup(t)
  const run = backend.queueRun({ prompt: answers(LONG), folder: 'other' })
  run.onPost.push(events => events.some(({ type }) => type === 'done') && { status: 422, code: 'too_odd' })
  start()
  await backend.settled(run.id)
  const last = backend.events(run.id).at(-1)
  assert.equal(last.type, 'failed')
  assert.match(last.error, /^Legan couldn’t store the answer\. The whole text is still on “test-computer”, in /)
  assert.equal(kept(home, run), `${LONG}\n`)
  const short = shortened({ type: 'done', text: LONG }, where)
  assert.deepEqual([holdsAnswer(short, PLACE), holdsAnswer({ type: 'done', text: `${SAYS} And more.\nLast line.` }, PLACE)], [false, true])
})
