import './made-up-homes.mjs'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { inShell, letSandboxStart } from '../install/let-sandbox-start.mjs'
import { NEEDS_SANDBOX, SANDBOX_TESTS, inTurn, listed, only, sandboxSkips, skippedOrFailed, titlesOf } from '../install/sandbox-tests.mjs'

const NAMES = ['one (a), also b', 'two']
const HEAD = "import test from 'node:test'\n"
const ONE = "test('one (a), also b', () => {})\n"

function ran(t, text, { reporter = 'tap', args = only(NAMES) } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'legan-sandbox-tests-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const file = join(dir, 'small.test.mjs')
  if (text !== null) writeFileSync(file, text)
  const { NODE_TEST_CONTEXT: _, ...env } = process.env
  return spawnSync(process.execPath, ['--test', `--test-reporter=${reporter}`, ...args, file], { encoding: 'utf8', env })
}

test('every runner test file that skips without a sandbox is on the list, and every listed one is there', () => {
  const found = readdirSync(import.meta.dirname).filter(name => name.endsWith('.test.mjs') && !['sandbox-tests.test.mjs', 'install-check.test.mjs'].includes(name) && NEEDS_SANDBOX.test(readFileSync(join(import.meta.dirname, name), 'utf8')))
  const onList = SANDBOX_TESTS.map(({ file }) => file).filter(file => file.startsWith('runner/test/'))
  assert.deepEqual(found.map(name => `runner/test/${name}`).toSorted(), onList.toSorted())
  const check = readFileSync(join(import.meta.dirname, '../install/check.mjs'), 'utf8')
  for (const { file, ownStep } of SANDBOX_TESTS.filter(({ file }) => file.startsWith('runner/test/'))) {
    const name = file.slice('runner/test/'.length, -'.test.mjs'.length)
    assert.ok(check.includes(ownStep ? `../test/${name}.test.mjs'` : `'${name}'`), `the install check runs ${name}`)
  }
  assert.throws(() => listed('not-there'), /No test file not-there is on the list/)
})

test('named tests count only when each of them passed once', t => {
  assert.deepEqual(skippedOrFailed(ran(t, `${HEAD}${ONE}test('two', () => {})\ntest('three', () => { throw new Error('not asked for') })\n`), NAMES), { problems: [], passed: 2 })
  for (const [what, text, expected] of [
    ['one is skipped', `${HEAD}${ONE}test('two', { skip: 'needs a sandbox' }, () => {})\n`, /# SKIP needs a sandbox[^]*did not pass once: two/],
    ['one is skipped from within', `${HEAD}${ONE}test('two', t => t.skip('no sandbox'))\n`, /# SKIP no sandbox[^]*did not pass once: two/],
    ['one fails', `${HEAD}${ONE}test('two', () => { throw new Error('red') })\n`, /not ok \d+ - two[^]*it ended with 1[^]*did not pass once: two/],
    ['one has another name', `${HEAD}${ONE}test('second', () => {})\n`, /^did not pass once: two$/],
    ['none ran', HEAD, /did not pass once: one \(a\), also b\ndid not pass once: two/],
    ['the file does not start', `import './nowhere.mjs'\n${ONE}`, /not ok[^]*it ended with 1[^]*did not pass once: one/],
    ['the file is not there', null, /it ended with 1[^]*did not pass once: one/],
  ]) assert.match(skippedOrFailed(ran(t, text), NAMES).problems.join('\n'), expected, what)
  assert.deepEqual(skippedOrFailed({ status: 0, signal: null, stdout: '' }, []).problems, ['no test is named'])
})

test('the files share one time budget: a file that hangs is named with the ones that did not start', t => {
  const dir = mkdtempSync(join(tmpdir(), 'legan-sandbox-tests-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const FILES = { quick: `${HEAD}test('quick', () => {})\n`, hangs: `${HEAD}test('hangs', () => new Promise(() => setInterval(() => {}, 1000)))\n`, last: `${HEAD}test('last', () => {})\n` }
  for (const [name, text] of Object.entries(FILES)) writeFileSync(join(dir, `${name}.test.mjs`), text)
  const list = Object.keys(FILES).map(name => ({ file: `${name}.test.mjs`, names: [name] }))
  const { NODE_TEST_CONTEXT: _, ...env } = process.env
  const start = (args, timeout) => spawnSync(process.execPath, ['--test', '--test-isolation=none', '--test-reporter=tap', ...args.slice(0, -1), join(dir, args.at(-1).split(/[\\/]/).at(-1))], { encoding: 'utf8', env, timeout, killSignal: 'SIGKILL' })
  assert.equal(inTurn(['quick'], start, { list })('quick'), '1 named tests passed, 0 skipped')
  assert.throws(() => inTurn(['hangs', 'last'], start, { fileMs: 2000, list })('hangs'), /^Error: hangs: still ran after 2 s and was stopped; .*did not pass once: hangs\. Not started: last\.$/)

  let clock = 0
  const given = []
  const slow = inTurn(['quick', 'hangs', 'last'], (args, timeout) => {
    given.push(timeout)
    clock += 300
    return { status: 0, signal: null, stdout: `ok 1 - ${list[given.length - 1].names[0]}`, stderr: '' }
  }, { fileMs: 390, budgetMs: 480, now: () => clock, list })
  slow('quick')
  slow('hangs')
  assert.deepEqual(given, [390, 180])
  assert.throws(() => slow('last'), /^Error: last: did not start, because the 0\.48 s for these files are used up\. Not started: last\.$/)
})

test('a sandbox that doesn’t start is set up with the commands Legan shows, and anything short of a working one is an error', async () => {
  const state = { problem: 'Ubuntu stops it.', fix: ['install it', 'allow it'] }
  const place = (states, ...answers) => {
    const asked = []
    const said = []
    return { asked, said, sudo: true, say: line => said.push(line), look: async () => states.shift(), run: (commands, seconds) => { asked.push([seconds, ...commands]); return { status: 0, signal: null, ...answers[asked.length - 1] } } }
  }
  const works = place([null])
  await letSandboxStart(works)
  assert.deepEqual(works.asked, [])
  const repaired = place([state, null])
  await letSandboxStart(repaired)
  assert.deepEqual(repaired.asked, [[60, 'sudo apt-get update', 'install it', 'allow it']])
  const slow = place([state, null], { status: 124 })
  await letSandboxStart(slow)
  assert.deepEqual(slow.asked.map(([seconds]) => seconds), [60, 90])
  assert.match(slow.asked[1][1], /azure\\\.archive/)
  assert.deepEqual(slow.asked[1].slice(2), slow.asked[0].slice(1))
  assert.equal(slow.said[1], 'The commands were not done after 60 s.')
  await assert.rejects(letSandboxStart(place([state, null], { status: null, signal: 'SIGKILL' }, { status: 100 })), /the commands were not done after 60 s, and then ended with 100\./)
  await assert.rejects(letSandboxStart(place([state, null], { status: null, signal: 'SIGHUP' }, { status: null, error: new Error('no sudo here') })), /ended with SIGHUP, and then ended with no sudo here/)
  await assert.rejects(letSandboxStart(place([state, state])), /still doesn’t start\. Ubuntu stops it\./)
  await assert.rejects(letSandboxStart(place([{ ...state, fix: [] }, { ...state, fix: [] }])), /still doesn’t start/)
  const closed = place([state, null])
  await assert.rejects(letSandboxStart({ ...closed, sudo: false }), /Nothing was changed here/)
  assert.deepEqual(closed.asked, [])
})

test('the commands for the sandbox end at their limit with everything they started, and keep how they ended before it', { skip: process.platform !== 'linux' && 'for Linux' }, () => {
  const from = Date.now()
  assert.equal(inShell(['sleep 60 & sleep 60'], 1, []).status, 124)
  const deaf = inShell(["trap '' TERM", 'for n in 1 2 3; do sleep 20 || true; done'], 1, [])
  assert.ok(deaf.signal === 'SIGKILL' || deaf.status === 137)
  assert.ok(Date.now() - from < 15000)
  assert.equal(inShell(['true'], 5, []).status, 0)
  assert.equal(inShell(['false', 'true'], 5, []).status, 1)
})

test('a skip for want of a sandbox is named with the job that runs it, one that no job runs is said so, and no other skip is', t => {
  const { stdout } = ran(t, `${HEAD}test('two', { skip: 'needs a sandbox: none here' }, () => {})\ntest('from within', t => t.skip('this computer has no sandbox'))\ntest('without a word', t => t.skip('bwrap is missing'))\ntest('elsewhere', { skip: 'for a Mac' }, () => {})\ntest('fine, with a sandbox', () => {})\n`, { reporter: 'spec', args: [] })
  assert.deepEqual(sandboxSkips(stdout, [{ file: 'x', job: 'X', names: ['two'] }]), {
    told: ['skipped here, because it needs a sandbox, and run in the job X: two'],
    nowhere: ['from within', 'without a word'].map(name => `skipped here, because it needs a sandbox, and run nowhere: ${name}. Add it to runner/install/sandbox-tests.mjs.`),
  })
  assert.equal(sandboxSkips('\u001b[90m﹣ two (0.1ms) # needs a sandbox: x\u001b[39m', []).nowhere.length, 1)
})

test('the titles of a file are read as they are written, with every kind of quote', () => {
  assert.deepEqual(titlesOf("test('it\\'s one', () => {})\ntest(\"Legan's\", () => {})\n  test('inner', () => {})\ntest(`three`, () => {})\n"), ["it's one", "Legan's", 'three'])
})
