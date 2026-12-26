import './made-up-homes.mjs'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { invalidRun } from '../agents.mjs'
import { createCodexParser } from '../codex-json.mjs'
import { checkName } from '../command.mjs'
import { firstPart, lastPart } from '../cut.mjs'
import { detailOf } from '../deliver.mjs'
import { checkReply } from '../files.mjs'
import { gitSaid, lastLine } from '../git.mjs'
import { plain } from '../proxy-wire.mjs'
import { errorLine, hiding } from '../redact.mjs'
import { repository as reported } from '../report.mjs'
import { repo } from '../repos.mjs'
import { createStreamParser } from '../stream-json.mjs'
import { FIX, UNIX, builder } from './builder.mjs'
import { repository } from './git-fixture.mjs'
import { setup } from './harness.mjs'

const WHOLE = ['\u{1F5A5}\uFE0F', '\u{1F44D}\u{1F3FD}', '\u{1F1FB}\u{1F1F3}', 'e\u0323\u0302']
const FAMILY = '\u{1F468}\u200D\u{1F469}\u200D\u{1F467}'
const STORED = 'made-up-QZQZQZQZQZQZ'
const LATE = 'made-up-later-value-7319'
const segments = new Intl.Segmenter('en', { granularity: 'grapheme' })
const edges = text => new Set([...segments.segment(text)].map(({ index }) => index).concat(text.length))
const texts = length => WHOLE.flatMap(one => Array.from({ length: one.length + 1 }, (_, shift) => `${'x'.repeat(shift + 1)} ${`${one} `.repeat(length)}`.trim()))

function wholeStart(text, shown, place) {
  const kept = shown.replace(/…$/, '')
  assert.ok(kept && text.startsWith(kept), `${place}: ${JSON.stringify(shown.slice(-20))}`)
  assert.ok(kept.length < text.length && edges(text).has(kept.length), `${place} ends inside a character: ${JSON.stringify(shown.slice(-8))}`)
}

function wholeEnd(text, shown, place) {
  assert.ok(shown && text.endsWith(shown), `${place}: ${JSON.stringify(shown.slice(0, 20))}`)
  assert.ok(shown.length < text.length && edges(text).has(text.length - shown.length), `${place} begins inside a character: ${JSON.stringify(shown.slice(0, 8))}`)
}

const claudeStep = pattern => createStreamParser({ cwd: '/srv/task' })(JSON.stringify({ type: 'assistant', message: { content: [{ type: 'tool_use', id: '1', name: 'Grep', input: { pattern } }] } }))[0].label.match(/“(.*)”/s)[1]
const codexStep = command => createCodexParser({ cwd: '/srv/task' })(JSON.stringify({ type: 'item.started', item: { id: '2', type: 'command_execution', command } }))[0].detail

test('a cut keeps whole characters and as many as fit', () => {
  for (const one of [...WHOLE, FAMILY]) {
    const text = `ab${one}cd`
    for (let most = 0; most <= text.length; most++) {
      const inside = at => at > 2 && at < 2 + one.length
      assert.equal(firstPart(text, most), text.slice(0, inside(most) ? 2 : most))
      const from = text.length - most
      assert.equal(lastPart(text, most), text.slice(inside(from) ? 2 + one.length : from))
    }
  }
})

const ENDLESS = [`e${'\u0301'.repeat(1000)}`, Array(1000).fill('\u{1F469}').join('\u200D')]

test('a character that joins without end is cut too, so the text never comes out empty', () => {
  for (const one of ENDLESS) for (const before of ['', 'ab ']) for (const most of [40, 41, 42, 300, 999]) {
    const [first, last] = [firstPart(before + one, most), lastPart(one + before, most)]
    assert.ok((before + one).startsWith(first) && (one + before).endsWith(last))
    for (const kept of [first, last]) assert.ok(kept.isWellFormed() && kept.length <= most && kept.length >= most - 1, `${kept.length} of ${most}`)
  }
  const marked = `e${'\u0301'.repeat(60)}`
  assert.deepEqual([firstPart(marked, 40), lastPart(marked, 40)], [marked.slice(0, 40), marked.slice(-40)])
  assert.deepEqual([firstPart('\u{1F5A5}', 1), lastPart('\u{1F5A5}', 1), firstPart('ab', 0), lastPart('ab', 0)], ['', '', '', ''])
  for (const stack of [ENDLESS[0].repeat(3), ENDLESS[1]]) {
    const line = errorLine({ stack })
    assert.ok(line.isWellFormed() && line.length <= 2000 && line.length >= 1999, `an error of ${line.length}`)
  }
})

test('the end of an install that fails is shown also when it is one endless character', UNIX, async t => {
  for (const one of ["'e' + '\\u0301'.repeat(3000)", "Array(1000).fill('\\u{1F469}').join('\\u200D')"]) {
    const b = await builder(t, { install: `node -e "process.stdout.write(${one}); process.exit(1)"` })
    const end = await b.last(b.order(FIX))
    assert.equal(end.reason, 'install_failed')
    const [, kept] = end.error.split('…')
    assert.ok(end.error.isWellFormed() && kept.length <= 1200 && kept.length >= 1199, `${kept.length} kept`)
  }
})

for (const [place, length, shownOf] of [
  ['a step of Claude Code', 60, claudeStep],
  ['a step of Codex', 60, codexStep],
  ['the name of a check', 80, checkName],
  ['the name of a check in a report', 80, name => reported({ key: 'github.com/acme/app', name: 'app', checks: [{ name, command: 'true', online: false }] }, []).checks[0].name],
  ['the name of a repository in a report', 100, name => reported({ key: 'github.com/acme/app', name }, []).name],
  ['a model that can’t be used', 40, model => /^"(.*)" is not a model name\.$/s.exec(invalidRun({ agent: 'claude', model }))[1]],
  ['what Git says about a push', 300, detailOf],
  ['a reason from another computer', 1000, text => plain(text)],
  ['an error', 2000, stack => errorLine({ stack: stack.slice(0, 3000) })],
  ['a long error', 2000, stack => errorLine({ stack })],
]) test(`${place} is cut between whole characters`, () => {
  for (const text of texts(length + 1)) wholeStart(text, shownOf(text), place)
})

test('the last line of Git is cut between words', () => {
  for (const text of texts(301)) for (const shown of [lastLine(text), gitSaid(`fatal: ${text}`).replace('fatal: ', '')]) wholeStart(text, shown, 'the last line')
})

test('the answer of a check is cut between whole characters', async t => {
  const folder = mkdtempSync(join((await setup(t)).dir, 'reply-'))
  for (const text of texts(1001)) {
    writeFileSync(join(folder, 'reply.md'), text)
    wholeStart(text, await checkReply(folder, 'reply.md'), 'the answer of a check')
  }
})

test('the kept end of an error output begins with a whole character, also when it waits for the rest of a key', () => {
  for (const one of WHOLE) for (const end of ['', STORED.slice(0, 6)]) for (let most = 60; most < 60 + 2 * one.length + 2; most++) {
    const text = `${`${one} `.repeat(100)}${end}`
    for (const size of [text.length, 33]) {
      const owner = {}
      let kept = ''
      for (let at = 0; at < text.length; at += size) kept = hiding(owner, [STORED]).tail(text.slice(at, at + size), most)
      wholeEnd(text, kept, `the last ${most}, pieces of ${size}`)
    }
  }
})

test('the name given to a repository is cut between whole characters, and says that it was cut', UNIX, async t => {
  const { home, dir } = await setup(t)
  const { folder } = repository(dir)
  for (const text of texts(101)) {
    assert.equal(await repo(home, ['add', folder, '--name', text], () => {}), 0)
    const [{ name }] = JSON.parse(readFileSync(home.repos, 'utf8')).repositories
    assert.ok(name.endsWith('…') && name.length <= 100)
    wholeStart(text, name, 'the name')
    assert.equal(home.readRepos()[0].name, name)
  }
})

test('a name that was cut inside a key shows no part of it once the key is saved', UNIX, async t => {
  const { home, dir } = await setup(t)
  const { folder } = repository(dir)
  const before = []
  for (const [mark, most] of [['', STORED.length], ['\u0301', STORED.length + 1]]) for (let into = 4; into <= most; into++) {
    assert.equal(await repo(home, ['add', folder, '--name', `${'x'.repeat(98 - into)} ${STORED}${mark} and more words`], () => {}), 0)
    before.push(...JSON.parse(readFileSync(home.repos, 'utf8')).repositories)
  }
  assert.ok(before.some(({ name }) => /[QZ]…$/.test(name)) && before.some(({ name }) => name.length < 100))
  home.writeRepos([...before, { ...before[0], name: `${'x'.repeat(89)} ${STORED.slice(0, 10)}` }])
  home.writeSources({ own: { address: 'https://models.example', key: STORED } })
  for (const { name } of home.readRepos()) {
    assert.match(name, /^x{70}/)
    assert.doesNotMatch(name, /made|[QZ]/)
  }
})

test('a cut beside a key or inside its mark never brings a part of the key back', () => {
  const parts = Array.from({ length: STORED.length - 3 }, (_, at) => STORED.slice(at, at + 4))
  const clear = (shown, place) => { for (const part of parts) assert.ok(!shown.includes(part), `${place}: ${shown.slice(-40)}`) }
  for (const one of ['', ...WHOLE, FAMILY]) for (let into = 0; into < STORED.length + 12; into++) for (const length of [2000, 4000]) {
    const stack = `${'x '.repeat(length).slice(0, length - into - 2)} ${STORED}${one} ${one}${STORED} and more ${'y '.repeat(1200)}`
    clear(errorLine({ stack }, { secrets: [STORED] }), `an error, ${into}`)
  }
  for (const one of ['', ...WHOLE, FAMILY]) for (let most = 6; most < 60; most++) for (const size of [1, 7, 400]) {
    const owner = {}
    const text = `See ${one}${STORED}${one} and ${one}${STORED}${one}, now`
    let kept = ''
    for (let at = 0; at < text.length; at += size) kept = hiding(owner, [STORED]).tail(text.slice(at, at + size), most)
    clear(kept, `the kept end of ${most}, pieces of ${size}`)
  }
})

test('the kept end that began inside a key shows no part of it once the key is known', () => {
  const parts = Array.from({ length: LATE.length - 3 }, (_, at) => LATE.slice(at, at + 4))
  for (const one of ['', ...WHOLE, FAMILY]) for (let most = 10; most < 60; most++) {
    const owner = {}
    hiding(owner, [STORED]).tail(`See ${one}${LATE}${one} and`, most)
    const kept = hiding(owner, [STORED, LATE]).tail(' more', most)
    for (const part of parts) assert.ok(!kept.includes(part), `${most} kept: ${kept}`)
  }
})

test('what an agent says without changing a file, and the log of its checks, are cut between whole characters', UNIX, async t => {
  const one = WHOLE[2]
  const said = `x ${`${one} `.repeat(1000)}`.trim()
  const b = await builder(t, { checks: [`test ! -e sum.test.js || test -e src/new.js || { node -e "process.stdout.write('${one}'.repeat(60000)); process.stdout.write('..')"; exit 1; }`] })
  const end = await b.last(b.order(`done(${JSON.stringify(said)})`))
  assert.equal(end.reason, 'no_changes')
  wholeStart(said, end.error.split(' It said: ')[1], 'what the agent said')
  const { evidence } = await b.last(b.order("fs.writeFileSync('sum.test.js', 'x'); fs.writeFileSync('src/new.js', 'x'); done('Done.')"))
  const [, kept] = b.fileOf(evidence.without.log).split('[The start is left out]\n')
  assert.equal(kept.replace(/\.\.\n\[Failed[^]*$/, '').length % one.length, 0, JSON.stringify(kept.slice(-30)))
})
