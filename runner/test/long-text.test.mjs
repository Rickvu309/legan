import './made-up-homes.mjs'
import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { Server } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { pathToFileURL } from 'node:url'
import { lineHider } from '../proxy-hide.mjs'
import { redact } from '../redact.mjs'
import { pollReport } from '../report.mjs'
import { SLOW_BUILD, UNIX, builder } from './builder.mjs'

const MARK = '[redacted]'
const HEAD = ['ey', 'J'].join('')
const LONG = 9_000_000
const MOMENT_MS = 10_000
const AT_ONCE = 4
const KNOWN = 'made-up-lamp:4471-ZebraQuiet99'
const LATE = 'quiet/harbor+7730=Willow'
const MODULE = new URL('../redact.mjs', import.meta.url)
const long = (start, part, size = LONG) => `${start}${part.repeat(Math.ceil(size / part.length))}`
const block = lines => [`-----BEGIN ${'PRIVATE'} KEY-----`, ...lines, `-----END ${'PRIVATE'} KEY-----`].join('\n')

const dir = mkdtempSync(join(tmpdir(), 'legan-long-'))
after(() => rmSync(dir, { recursive: true, force: true }))
async function withSlices(size) {
  const source = readFileSync(MODULE, 'utf8')
  const changed = source.replace(/^const SLICE = .+$/m, `const SLICE = ${size}`)
  assert.notEqual(changed, source)
  const file = join(dir, `slices-of-${size}.mjs`)
  writeFileSync(file, changed.replaceAll("from './", `from '${new URL('.', MODULE)}`))
  return import(pathToFileURL(file))
}
const [small, whole] = await Promise.all([withSlices(16), withSlices(2 ** 40)])

const KEYS = [
  `sk-${'a1B2'.repeat(6)}`, `ghp_${'a1B2'.repeat(9)}`, `lgg_${'a1B2'.repeat(10)}-_a`, `Bearer ${'a1B2'.repeat(5)}`, 'Bearer cross-functional-Work', `${'https'}://me:made-up@host.example/x`,
  [`${HEAD}${'a1B2'.repeat(4)}`, 'a1B2'.repeat(5), 'a1B2'.repeat(6)].join('.'), block(['a1B2'.repeat(12), 'a1B2'.repeat(3)]), KNOWN,
]
const WORDS = ['The plan is ready. ', 'const sum = (a, b) => a + b\n', 'See https://host.example/a?b=1, ', 'authorization of the team\r\n', '| a | b |\n', 'l', 'é🚀 ', '\\n', '   ']
const ordinary = size => {
  let text = ''
  for (let at = 0; text.length < size; at = (at * 7 + 5) % 99_991) text += at % 11 ? WORDS[at % WORDS.length] : `${KEYS[at % KEYS.length]} `
  return text
}

test('an ordinary long text reads the same in slices as in one pass', () => {
  for (const size of [300, 5_000, 60_000]) assert.equal(small.redact(ordinary(size), [KNOWN]), whole.redact(ordinary(size), [KNOWN]))
  const text = ordinary(3_000_000)
  assert.equal(redact(text, [KNOWN]), whole.redact(text, [KNOWN]))
  assert.ok(!redact(text, [KNOWN]).includes(KNOWN))
})

test('a key at every place across the edge of a slice reads the same in slices as in one pass', () => {
  for (const key of KEYS) for (const [part, after] of [['a ', ' z'], ['a', ' z'], ['.', ''], [`${HEAD}-`, '"']]) for (let before = 256; before < 256 + 40; before++) {
    const text = `${part.repeat(before).slice(0, before)}${key}${after}`
    const shown = small.redact(text, [KNOWN])
    assert.equal(shown, whole.redact(text, [KNOWN]), `${key.slice(0, 12)} after ${before}`)
    if (key === KNOWN) assert.ok(!shown.includes(KNOWN))
  }
  const edge = 16 * (1 << 16)
  const words = `${'a'.repeat(15)} `.repeat(edge / 16)
  for (let before = edge - KNOWN.length; before <= edge; before++) assert.equal(redact(`${words.slice(0, before)}${KNOWN} z`, [KNOWN]), `${words.slice(0, before)}${MARK} z`)
})

test('a value that is stored in the middle of a text reads the same in slices as in one pass', () => {
  for (const key of KEYS) for (let before = 0; before < 40; before += 3) for (const size of [7, 90, 1000]) {
    const text = `${'a '.repeat(150 + before)}${LATE} ${key} ${LATE}${'b'.repeat(300)}${LATE} z`
    for (const stored of [0, 299 + before, 310 + before * 2, 400]) {
      const read = module => {
        const [owner, known] = [{}, [KNOWN]]
        let sent = ''
        let since = 0
        for (let at = 0; at < text.length; at += size) {
          if (at >= stored && !known.includes(LATE)) { known.push(LATE); since = sent.length }
          sent += module.hiding(owner, known).push(text.slice(at, at + size))
        }
        sent += module.hiding(owner, known).end()
        assert.ok(!known.includes(LATE) || !sent.slice(since).includes(LATE))
        return sent
      }
      assert.equal(read(small), read(whole))
    }
  }
})

const TEXTS = [
  long('sk-', 'a'), long('Bearer ', HEAD), long('Bearer ', 'A'), long('Bearer ', 'A-'), long('', `${HEAD}-`), long(`${HEAD}${'a1B2'.repeat(3)}.`, 'a'), long('a://a:', 'a'), long('', 'a'),
  long(`-----BEGIN ${'PRIVATE'} KEY-----\n`, 'aaaa\n'), long('ghp_', 'a1B2'),
]

test('keys in a very long text are hidden', async () => {
  const code = `import { hiding, redact } from ${JSON.stringify(MODULE.href)}
let text = ''
for await (const part of process.stdin.setEncoding('utf8')) text += part
const known = [${JSON.stringify(KNOWN)}]
const shown = redact(text, known)
let sent = ''
for (let at = 0; at < text.length; at += 99_991) { sent += hiding(known, known).push(text.slice(at, at + 99_991)); hiding(process, known).tail(text.slice(at, at + 99_991), 2000) }
const tail = hiding(process, known).tail('', 2000)
if (sent + hiding(known, known).end() !== shown || shown.includes(known[0]) || tail.includes(known[0])) process.exit(2)`
  const late = []
  const texts = TEXTS.entries()
  await Promise.all(Array.from({ length: AT_ONCE }, async () => {
    for (const [at, text] of texts) {
      const child = spawn(process.execPath, ['--input-type=module', '-e', code], { stdio: ['pipe', 'ignore', 'inherit'], timeout: MOMENT_MS, killSignal: 'SIGKILL' })
      child.stdin.on('error', () => {}).end(`see ${text}${KNOWN} now`)
      const [status] = await once(child, 'close')
      if (status !== 0) late.push([at, status])
    }
  }))
  assert.deepEqual(late, [])
})

test('keys in a very long text of a report or of lent work are hidden', () => {
  for (const text of TEXTS.slice(0, 2)) {
    const said = `${text}${KNOWN}`
    const reported = pollReport({ repos: [{ key: 'host.example/a/b', name: 'b', install: said }] }, [KNOWN]).repos[0].install
    const lent = lineHider().line(JSON.stringify({ type: 'result', result: said }), [KNOWN])
    for (const shown of [reported, lent]) assert.ok(shown.includes(MARK) && shown.length < 600, shown.slice(0, 99))
  }
})

function recorded(t) {
  const { emit } = Server.prototype
  const sent = []
  Server.prototype.emit = function (name, req, ...more) {
    if (name === 'request') req.on('data', chunk => sent.push(chunk))
    return emit.call(this, name, req, ...more)
  }
  t.after(() => { Server.prototype.emit = emit })
  return () => Buffer.concat(sent).toString('latin1')
}

const MAKES = [
  `const BIG = 's' + 'k-' + 'a'.repeat(${LONG}) + 'LAST' + '-PART'; `,
  `const BIG = 'Bea' + 'rer ' + ('ey' + 'J').repeat(${LONG / 3}) + 'LAST' + '-PART'; `,
]
const SAYS = {
  'the final reply': 'done(BIG)',
  'a text': "say(BIG); done('ok')",
  'a step': "out({ type: 'assistant', message: { model: 'haiku', content: [{ type: 'tool_use', id: 'x', name: 'Grep', input: { pattern: BIG } }] } }); done('ok')",
  'an error': "out({ type: 'result', subtype: 'success', is_error: true, result: BIG })",
}
const nothingOf = (text, what) => assert.doesNotMatch(text, /LAST-PART|a{60}|(?:eyJ){20}/, what)

for (const [at, make] of MAKES.entries()) test(`a chat with a very long text ends as any other (${at + 1} of ${MAKES.length})`, { ...UNIX, timeout: SLOW_BUILD }, async t => {
  const sent = recorded(t)
  const ctx = await builder(t)
  const beside = ctx.backend.queueRun({ prompt: "setTimeout(() => done('beside'), 3000)", folder: 'beside', model: 'haiku' })
  const runs = Object.entries(SAYS).map(([what, says], n) => [what, ctx.backend.queueRun({ prompt: make + says, folder: `long-${n}`, model: 'haiku', streams: ['textDelta'] })])
  for (const [what, run] of runs) {
    assert.equal((await ctx.last(run, 60_000)).type, what === 'an error' ? 'failed' : 'done', what)
    assert.ok(JSON.stringify(ctx.backend.events(run.id)).includes(MARK), what)
  }
  assert.equal((await ctx.last(beside, 60_000)).text, 'beside')
  assert.ok(sent().includes(MARK))
  nothingOf(sent(), 'sent')
  nothingOf(ctx.lines.join('\n'), 'log')
})

for (const [at, make] of MAKES.entries()) test(`a build with a very long text delivers its change (${at + 1} of ${MAKES.length})`, { ...UNIX, timeout: SLOW_BUILD }, async t => {
  const sent = recorded(t)
  const file = join(dir, `says-${at}.js`)
  writeFileSync(file, `${make}process.stdout.write(BIG)`)
  const ctx = await builder(t, { checks: [`node ${file}`] })
  const end = await ctx.last(ctx.order(`${make}fs.writeFileSync('src/sum.js', 'export const sum = "' + BIG + '"\\n'); say(BIG); done(BIG)`), 80_000)
  assert.equal(end.type, 'done', JSON.stringify(end).slice(0, 500))
  const { head, patch } = end.evidence
  assert.ok(ctx.fileOf(patch).includes(MARK))
  assert.match(execFileSync('git', ['-C', ctx.folder, 'show', `${head}:src/sum.js`], { encoding: 'utf8', maxBuffer: 2 * LONG }), /LAST-PART"\n$/)
  nothingOf(sent(), 'sent')
  nothingOf(ctx.lines.join('\n'), 'log')
})
