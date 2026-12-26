import './made-up-homes.mjs'
import assert from 'node:assert/strict'
import test from 'node:test'
import { readSaid, splitReport, withPlaces } from '../said.mjs'
import { FIX, UNIX, builder } from './builder.mjs'

const FENCE = '```'
const fenced = list => `${FENCE}legan\n${typeof list === 'string' ? list : JSON.stringify(list)}\n${FENCE}`
const LIST = {
  criteria: [{ n: 1, claim: 'done', places: ['src/sum.js', 'README.md', 'src/never.js'] }, { n: 2, claim: 'not_sure', places: [] }],
  decisions: [{ chose: 'Plain numbers', instead: 'BigInt', why: 'The callers pass numbers.', path: 'src/sum.js' }],
  differs: [], notRun: ['The browser tests'], missing: [], alsoFound: ['The total rounds down.'],
}
const EMPTY = { criteria: [], decisions: [], differs: [], notRun: [], missing: [], alsoFound: [] }
const ends = text => `fs.writeFileSync('src/sum.js', 'export const sum = (a, b) => a + b\\n'); done(${JSON.stringify(text)})`

test('only a block at the very end is taken out of the report, and of two the last one counts', () => {
  assert.deepEqual(splitReport(`Fixed sum.\n\n${fenced('{"a":1}')}\n`), { report: 'Fixed sum.', list: '\n{"a":1}\n' })
  assert.deepEqual(splitReport(`Fixed sum.\n${fenced('{"a":1}')}\n\n${fenced('{"a":2}')}`), { report: 'Fixed sum.', list: '\n{"a":2}\n' })
  const quoted = `The file holds\n${fenced('{"a":1}')}\nand I left it.`
  assert.deepEqual(splitReport(quoted), { report: quoted, list: null })
  assert.deepEqual(splitReport(`${quoted}\n${fenced('{"a":2}')}`), { report: quoted, list: '\n{"a":2}\n' })
  assert.deepEqual(splitReport(`Fixed sum.\n${FENCE}legan\n{"criteria":[`), { report: 'Fixed sum.', list: '\n{"criteria":[' })
  assert.deepEqual(splitReport(`Run ${FENCE}legan here`), { report: `Run ${FENCE}legan here`, list: null })
  for (const open of [`${FENCE}Legan`, `${FENCE}\`legan`, `${FENCE}legan json`, `> ${FENCE}legan`, `- ${FENCE} legan`]) assert.deepEqual(splitReport(`Fixed sum.\n${open}\n{"a":1}\n${FENCE}`), { report: 'Fixed sum.', list: '\n{"a":1}\n' }, open)
  for (const other of [`${FENCE}legan-config\nx\n${FENCE}`, `${FENCE}json\n{}\n${FENCE}`]) assert.deepEqual(splitReport(other), { report: other, list: null })
  assert.deepEqual([splitReport(''), splitReport(undefined)], [{ report: '', list: null }, { report: '', list: null }])
})

test('text after a block that is never closed stays in the report, and a closing fence that is still arriving does not', () => {
  const open = `Fixed sum.\n${FENCE}legan\n{"differs":["a } and \\" here"]}`
  for (const rest of ['', '\n', '\n`', '\n``', `\n${FENCE}`]) assert.equal(splitReport(open + rest).report, 'Fixed sum.', rest)
  const { report, list } = splitReport(`${open}\n\nImportant: the migration was not run.`)
  assert.equal(report, 'Fixed sum.\n\nImportant: the migration was not run.')
  assert.deepEqual(readSaid(list).differs, ['a } and " here'])
})

test('a report full of fences or blank lines is read at once', () => {
  for (const text of [`${FENCE}legan\n`.repeat(8000), `${FENCE}legan\n{"\n`.repeat(8000), `${FENCE}legan\n"${'\\"'.repeat(40_000)}`, `${FENCE}legan\n{}${'\n'.repeat(80_000)}x`]) {
    const start = performance.now()
    splitReport(text)
    assert.ok(performance.now() - start < 1000, `${Math.round(performance.now() - start)} ms`)
  }
})

test('a line Legan can’t use is dropped alone, and the first line for a criterion counts', () => {
  const said = readSaid(JSON.stringify({
    criteria: [{ n: 1, claim: 'done', places: 'src/a.js' }, { n: 1, claim: 'not_done' }, { n: 0, claim: 'done' }, { n: 2, claim: 'met' }, null, 'x', { n: '3', claim: 'not_done', places: ['./a.js', 'a.js', 7, ''] }],
    decisions: [{ instead: 'nothing chosen' }, ...Array.from({ length: 8 }, (_, i) => ({ chose: `Choice ${i}` }))],
    differs: 'no list', notRun: [null, ' ', 'The browser\u0000 tests\n on  Safari'],
  }))
  assert.deepEqual(said.criteria, [{ n: 1, claim: 'done', places: [] }, { n: 3, claim: 'not_done', places: ['a.js'] }])
  assert.deepEqual(said.decisions.map(({ chose }) => chose), ['Choice 0', 'Choice 1', 'Choice 2', 'Choice 3', 'Choice 4', 'Choice 5'])
  assert.deepEqual([said.differs, said.notRun], [[], ['The browser tests on Safari']])
  for (const bad of ['{"criteria":[', '[]', 'null', '{}', '"done"']) assert.throws(() => readSaid(bad), bad)
})

test('a list that is too long is shortened and says how much, and no line is lost', () => {
  const lines = () => Array.from({ length: 20 }, () => 'ế'.repeat(600))
  const said = readSaid(JSON.stringify({ criteria: [{ n: 1, claim: 'done', places: Array.from({ length: 20 }, (_, i) => `src/${i}.js`) }], alsoFound: lines(), notRun: lines() }))
  assert.ok(Buffer.byteLength(JSON.stringify(said)) <= 64 * 1024)
  assert.deepEqual([said.alsoFound.length, said.notRun.length, said.alsoFound[0].length, said.criteria[0].places.length, said.short], [20, 20, 400, 10, { texts: 40, places: 10 }])
})

test('a line that is too long is cut between whole characters', () => {
  for (const one of ['👨‍👩‍👧', '🇻🇳', 'e\u0302\u0301']) {
    const { alsoFound: [cut] } = readSaid(JSON.stringify({ alsoFound: [`${'x'.repeat(598)}${one} and more`] }))
    assert.equal(cut, `${'x'.repeat(598)}…`)
  }
})

test('a text is cleaned of keys before it is shortened, so no half of a key is left', () => {
  const key = `sk-${'a'.repeat(40)}`
  const { alsoFound: [cut], notRun: [own] } = readSaid(JSON.stringify({ alsoFound: [`${'x '.repeat(290)}${key} and more words to cut away here`], notRun: ['The token is rt_secret.'] }), ['rt_secret'])
  assert.ok(!cut.includes('sk-') && cut.length <= 600, cut)
  assert.equal(own, 'The token is [redacted].')
  const { alsoFound: [short] } = readSaid(JSON.stringify({ alsoFound: [`${'x '.repeat(295)}rt_secret_of_the_owner`] }), ['rt_secret_of_the_owner'])
  assert.ok(!short.includes('rt_'), short)
})

test('a list that holds a private key is left out whole', () => {
  const lines = [`-----BEGIN ${'PRIVATE'} KEY-----`, 'MIIEmadeUpLine', `-----END ${'PRIVATE'} KEY-----`]
  assert.throws(() => readSaid(JSON.stringify({ ...LIST, alsoFound: lines })), /private key/)
  assert.throws(() => readSaid(JSON.stringify({ ...LIST, decisions: [{ chose: 'x', why: lines[0] }] }).replaceAll('-----', '\\u002d----')), /private key/)
})

test('a place is looked up by its file, keeps the agent’s words, and never leaves the repository', async () => {
  const asked = []
  const places = ['src/a.test.ts: sums negatives', 'src/a.test.ts::TestSum', 'src/a.ts:12-20', 'old.ts', 'docs/my file.md', 'gone.ts: x', '/etc/passwd', '../secret', 'C:\\x']
  const said = await withPlaces({ ...EMPTY, criteria: [{ n: 1, claim: 'done', places }], decisions: [{ chose: 'x', instead: '', why: '', path: null }] }, [{ path: 'new.ts', from: 'old.ts' }, { path: 'src/a.ts' }], async names => {
    asked.push(...names)
    return names.filter(name => ['src/a.test.ts', 'docs/my file.md'].includes(name))
  })
  assert.deepEqual(said.criteria[0].places, [
    { path: 'src/a.test.ts', found: true, words: 'src/a.test.ts: sums negatives' }, { path: 'src/a.test.ts', found: true, words: 'src/a.test.ts::TestSum' }, { path: 'src/a.ts', found: true, words: 'src/a.ts:12-20' },
    { path: 'old.ts', found: true }, { path: 'docs/my file.md', found: true }, ...['gone.ts: x', '/etc/passwd', '../secret', 'C:\\x'].map(path => ({ path, found: false })),
  ])
  assert.equal(said.decisions[0].path, null)
  assert.ok(!asked.some(name => /passwd|secret|C:/.test(name)))
})

test('names Git would read as a pattern, and folders, are looked up as they stand and spoil nothing', UNIX, async t => {
  const b = await builder(t, { files: { 'src/sum.js': 'export const sum = (a, b) => a - b\n', 'README.md': 'Sums.\n' } })
  const places = [':(glob)src/**', ':!docs', ':/README.md', 'src', 'README.md']
  const { said } = await b.last(b.order(ends(`Fixed sum.\n${fenced({ ...LIST, criteria: [{ n: 1, claim: 'done', places }] })}`)))
  assert.deepEqual(said?.criteria[0].places, places.map(path => ({ path, found: path === 'README.md' })))
})

test('a list that grows too long with what the runner adds is shortened, and the build is done', UNIX, async t => {
  const b = await builder(t)
  const criteria = Array.from({ length: 22 }, (_, i) => ({ n: i + 1, claim: 'done', places: Array.from({ length: 20 }, (__, j) => `src/sum.js: what test ${i}-${j} says about ${'x'.repeat(90)}`) }))
  assert.ok(readSaid(JSON.stringify({ criteria })))
  const done = await b.last(b.order(ends(`Fixed sum.\n${fenced({ criteria })}`)))
  assert.deepEqual([done.type, done.text, done.said.criteria.length], ['done', 'Fixed sum.', 22])
  const shown = done.said.criteria.reduce((sum, { places }) => sum + places.length, 0)
  assert.deepEqual([shown < 440, shown + done.said.short.places], [true, 440])
})

test('a build sends the agent’s list beside the evidence, with each file looked up in the commit', UNIX, async t => {
  const b = await builder(t, { files: { 'src/sum.js': 'export const sum = (a, b) => a - b\n', 'README.md': 'Sums.\n' }, checks: ['true'] })
  const done = await b.last(b.order(ends(`Fixed sum.\n\n${fenced(LIST)}`)))
  assert.equal(done.text, 'Fixed sum.')
  assert.deepEqual(done.said, {
    ...LIST,
    criteria: [{ n: 1, claim: 'done', places: [{ path: 'src/sum.js', found: true }, { path: 'README.md', found: true }, { path: 'src/never.js', found: false }] }, { n: 2, claim: 'not_sure', places: [] }],
    decisions: [{ ...LIST.decisions[0], path: { path: 'src/sum.js', found: true } }],
  })
  assert.equal(done.evidence.said, undefined)
})

test('a block that can’t be read gives no list and no JSON in the report, and the build is done', UNIX, async t => {
  const b = await builder(t, { checks: ['true'] })
  const done = await b.last(b.order(ends(`Fixed sum.\n${fenced('{"criteria": [oops')}`)))
  assert.deepEqual([done.type, done.text, done.said, done.evidence.checks[0].status], ['done', 'Fixed sum.', undefined, 'passed'])
  assert.deepEqual((await b.last(b.order(FIX, { attempt: 2 }))).said, undefined)
  const broken = await b.last(b.order(ends(`Fixed sum.\n${fenced('{"alsoFound": ["a line\nLEGAN_QUESTION: is a word in a file"]}')}`), { attempt: 3 }))
  assert.deepEqual([broken.type, broken.text, broken.said], ['done', 'Fixed sum.', undefined])
})

test('no part of the block reaches the live view, also when its fence arrives in two pieces', UNIX, async t => {
  const b = await builder(t)
  const report = `Fixed sum.\n\n${fenced(LIST)}`
  const [first, rest] = [report.slice(0, 14), report.slice(14)]
  const piece = text => `out({ type: 'stream_event', event: { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: ${JSON.stringify(text)} } } })`
  const task = b.order(`out({ type: 'stream_event', event: { type: 'message_start' } }); out({ type: 'stream_event', event: { type: 'content_block_start', index: 0, content_block: { type: 'text' } } }); ${piece(first)}; ${piece(rest)}; say(${JSON.stringify(report)}); say(${JSON.stringify(fenced(LIST))}); ${ends(report)}`)
  const done = await b.last(task)
  assert.ok(done.said)
  const shown = b.backend.events(task.id)
  assert.deepEqual(shown.filter(e => e.type.startsWith('text')).map(e => e.text), ['Fixed sum.'])
  assert.ok(!JSON.stringify(shown).includes('```'))
})

test('a question wins over a list, and words inside a list are never a question', UNIX, async t => {
  const b = await builder(t)
  const asked = await b.last(b.order(ends(`LEGAN_QUESTION: Which rounding?\n${fenced(LIST)}`)))
  assert.deepEqual([asked.type, asked.text, asked.said], ['question', 'Which rounding?', undefined])
  const quoted = JSON.stringify({ ...LIST, alsoFound: ['x'] }, null, 1).replace('"x"', '\nLEGAN_QUESTION: really?\n"x"')
  assert.equal((await b.last(b.order(ends(`LEGAN_QUESTION: Which rounding?\n${fenced(quoted)}`), { attempt: 2 }))).type, 'question')
  const done = await b.last(b.order(ends(`Fixed sum.\n${fenced({ ...LIST, alsoFound: ['LEGAN_QUESTION: is a word in a file'] })}`), { attempt: 3 }))
  assert.deepEqual([done.type, done.said.alsoFound], ['done', ['LEGAN_QUESTION: is a word in a file']])
})

test('an agent that changed no file is quoted without its list', UNIX, async t => {
  const b = await builder(t)
  const failed = await b.last(b.order(`done(${JSON.stringify(`Nothing to do.\n${fenced(LIST)}`)})`))
  assert.equal(failed.reason, 'no_changes')
  assert.match(failed.error, /It said: Nothing to do\.$/)
})
