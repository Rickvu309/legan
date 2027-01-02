import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { chmodSync, existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, truncateSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { newTests, rulesOf, touchedBy } from '../facts.mjs'
import { fileReader } from '../git.mjs'
import { FIX, SLOW_BUILD, UNIX, builder, plainly } from './builder.mjs'
import { commit, repository, run } from './git-fixture.mjs'
import { eventually } from './harness.mjs'
import { REMOVE } from './remove.mjs'

const files = { 'src/sum.js': 'export const sum = (a, b) => a - b\n', 'test/old.sh': 'grep -q sum src/sum.js\n', 'package.json': '{"scripts":{"test":"sh test/old.sh"}}\n' }
const ALL = 'for f in test/*.sh; do sh $f || exit 1; done'
const NEW = `fs.writeFileSync('test/new.sh', 'grep -q "a + b" src/sum.js\\n')`
const steps = (b, task) => b.backend.events(task.id).filter(e => e.type === 'step').map(e => e.label)

test('a check that failed on the code from before says so, and one that passed there fails since this build', UNIX, async t => {
  const b = await builder(t, { files, checks: ['test -e never', 'grep -q "a - b" src/sum.js', 'true'] })
  const task = b.order(FIX)
  const { evidence } = await b.last(task, SLOW_BUILD)
  assert.deepEqual(evidence.checks.map(({ status, before }) => [status, before]), [['failed', 'failed'], ['failed', 'passed'], ['passed', undefined]])
  assert.equal(evidence.without, undefined, 'the comparison needs every check to pass')
  const labels = steps(b, task)
  assert.equal(labels.filter(label => label.endsWith('on the code from before')).length, 2, 'nothing runs again after the last check that failed')
})

test('without the change, the checks fail when the new test notices it, and its output is there', UNIX, async t => {
  const b = await builder(t, { files, checks: [ALL] })
  const { evidence } = await b.last(b.order(`${NEW.replace('src/sum.js\\n', 'src/sum.js || { echo the sum is wrong; exit 1; }\\n')}; ${FIX}`))
  assert.deepEqual([evidence.checks[0].status, evidence.checks[0].before, evidence.without.result], ['passed', undefined, 'fail'])
  assert.match(b.fileOf(evidence.without.log), /the sum is wrong\n[\s\S]*Failed with code 1/)
  assert.deepEqual(evidence.touched, [{ path: 'test/new.sh', how: 'added' }])
  assert.equal(run(b.folder, 'rev-parse', `${evidence.head}^`), evidence.base, 'the commit of the build stays as it was')
})

test('a new test that passes without the change shows nothing, and no new test is said as such', UNIX, async t => {
  const b = await builder(t, { files, checks: [ALL] })
  const weak = (await b.last(b.order(`fs.writeFileSync('test/new.sh', 'true\\n'); ${FIX}`))).evidence
  assert.equal(weak.without.result, 'pass')
  const none = (await b.last(b.order(FIX, { attempt: 2 }))).evidence
  assert.deepEqual([none.without, none.touched], [{ result: 'none', log: null }, []])
})

test('the code without the change is a clean commit of its own, so a check that looks at Git sees nothing left over', UNIX, async t => {
  const b = await builder(t, { files, checks: ['git diff --quiet HEAD && test -z "$(git status --porcelain)" && git cat-file -e HEAD~1:src/sum.js && git log -1 --format=%s'] })
  const { evidence } = await b.last(b.order(`${NEW}; ${FIX}`))
  assert.equal(evidence.without.result, 'pass')
  assert.match(b.fileOf(evidence.without.log), /The code from before with the tests of this change/)
})

test('only the tests of the build are laid over the code from before', UNIX, async t => {
  const b = await builder(t, { files, checks: ['test ! -e src/helper.js || sh test/new.sh'] })
  const { evidence } = await b.last(b.order(`fs.writeFileSync('src/helper.js', 'x\\n'); ${NEW}; ${FIX}`))
  assert.equal(evidence.without.result, 'pass')
})

test('a build that deletes a test, switches one off and edits a package script lists all three first', UNIX, async t => {
  const b = await builder(t, { files: { ...files, 'src/a.test.js': "test('a', () => {})\ntest('b', () => {})\n" } })
  const { evidence } = await b.last(b.order(`fs.rmSync('test/old.sh'); fs.writeFileSync('src/a.test.js', "test('a', () => {})\\ntest.skip('b', () => {})\\n"); fs.writeFileSync('package.json', '{"scripts":{"test":"true"}}\\n'); ${NEW}; ${FIX}`))
  assert.deepEqual(evidence.touched, [{ path: 'package.json', how: 'decides' }, { path: 'src/a.test.js', how: 'switched_off' }, { path: 'test/old.sh', how: 'deleted' }, { path: 'test/new.sh', how: 'added' }])
})

test('a later attempt is measured against the code its work stands on, even when the default branch has moved', UNIX, async t => {
  const b = await builder(t, { files, checks: ['grep -q "a - b" src/sum.js && test ! -e moved.txt'] })
  const first = (await b.last(b.order(FIX))).evidence
  assert.equal(first.checks[0].before, 'passed')
  commit(b.folder, { 'moved.txt': 'x\n' }, 'Main moved on')
  run(b.folder, 'push', '-q', 'origin', 'main')
  const second = (await b.last(b.order("fs.writeFileSync('more.js', 'x\\n'); done('More.')", { attempt: 2, from: first.head }))).evidence
  assert.deepEqual([second.base, second.checks[0].before], [first.base, 'passed'], 'the first attempt broke it, so it fails since this work')
})

test('what could not be measured says so, and the build is still done', UNIX, async t => {
  const b = await builder(t, { files, checks: ['test -e src/new.js || sleep 60; exit 1'], buildCheckMs: 1500 })
  const slow = await b.last(b.order(`fs.writeFileSync('src/new.js', 'x\\n'); ${FIX}`))
  assert.deepEqual([slow.type, slow.evidence.checks[0].before], ['done', 'failed'], 'a check that never ends failed there too')
  b.home.writeRepos(b.home.readRepos().map(repo => ({ ...repo, checks: ['sleep 0.6', 'test ! -e src/new.js || exit 1; sleep 60'].map(command => ({ name: command, command, online: false })) })))
  const { evidence } = await b.last(b.order(`fs.writeFileSync('src/new.js', 'x\\n'); ${FIX}`, { attempt: 2 }))
  assert.deepEqual([evidence.checks[1].before, evidence.checks[1].beforeNote], ['not_run', 'The checks took too long to run once more.'])
})

test('a run without the change that has no time left is not run, and says nothing about the tests', UNIX, async t => {
  const b = await builder(t, { files, checks: ['sleep 0.5', 'grep -q "a + b" src/sum.js || sleep 60'], buildCheckMs: 2000 })
  const { evidence } = await b.last(b.order(`${NEW}; ${FIX}`), SLOW_BUILD)
  assert.deepEqual([evidence.checks.map(({ status }) => status), evidence.without], [['passed', 'passed'], { result: 'not_run', log: null, note: 'The checks took too long to run once more.' }])
})

function breaksAt(breaking) {
  let problem = null
  let ran = 0
  const contained = (command, place) => {
    if (command.startsWith('git ') || !command.includes('# check')) return plainly.contained(command, place)
    if (++ran !== breaking) return plainly.contained(command, place)
    problem = 'It is gone.'
    return plainly.contained('echo "bwrap: No permissions to create a new namespace" >&2; exit 1', place)
  }
  return { sandbox: { problem: async () => problem, contained }, ran: () => ran }
}

const GONE = /^The safety sandbox stopped working on this computer while the checks ran\. It is gone\./

test('once the sandbox is gone no extra run starts, and the facts say so', UNIX, async t => {
  const { sandbox, ran } = breaksAt(2)
  const b = await builder(t, { files, checks: ['false # check', 'true # check'], sandbox })
  const { evidence } = await b.last(b.order(`${NEW}; ${FIX}`))
  assert.deepEqual(evidence.checks.map(({ status, before }) => [status, before]), [['failed', 'not_run'], ['not_run', undefined]])
  assert.match(evidence.checks[0].beforeNote, GONE)
  assert.deepEqual([evidence.without, ran()], [undefined, 2])
})

test('a sandbox that goes away during an extra run gives no result for that run', UNIX, async t => {
  const first = await builder(t, { files, checks: ['false # check'], sandbox: breaksAt(2).sandbox })
  const before = (await first.last(first.order(FIX))).evidence.checks[0]
  assert.deepEqual([before.status, before.before], ['failed', 'not_run'])
  assert.match(before.beforeNote, GONE)

  const second = await builder(t, { files, checks: [`${ALL} # check`, 'true # check'], sandbox: breaksAt(4).sandbox })
  const { checks, without } = (await second.last(second.order(`${NEW}; ${FIX}`))).evidence
  assert.deepEqual([checks.map(({ status }) => status), without.result, without.log], [['passed', 'passed'], 'not_run', null])
  assert.match(without.note, GONE)
})

test('after a restart the checks run again, and nothing is run a second time on other code', UNIX, async t => {
  const b = await builder(t, { files, checks: [`test -e "$GO" || { touch "$GO.checking"; sleep 60; }; ${ALL}`] })
  process.env.GO = join(b.dir, 'go')
  t.after(() => { delete process.env.GO })
  const task = b.order(`${NEW}; ${FIX}`)
  await eventually(() => existsSync(join(b.dir, 'go.checking')), 'the check')
  await b.runner.close()
  writeFileSync(join(b.dir, 'go'), '')
  b.start()
  const { evidence } = await b.last(task)
  assert.deepEqual([evidence.checks[0].status, evidence.without.result, evidence.without.note], ['passed', 'not_run', 'Legan restarted during the checks, so it didn’t run them once more.'])
})

test('a file that the install command names decides what the checks run', UNIX, async t => {
  const b = await builder(t, { files: { ...files, 'setup.sh': 'true\n' }, checks: [ALL], install: 'sh setup.sh' })
  const { evidence } = await b.last(b.order(`${NEW}; fs.writeFileSync('setup.sh', 'exit 0\\n'); ${FIX}`))
  assert.deepEqual(evidence.touched.filter(({ how }) => how === 'decides'), [{ path: 'setup.sh', how: 'decides' }])
})

test('the extra runs leave no copies behind', UNIX, async t => {
  const b = await builder(t, { files, checks: [ALL] })
  const task = b.order(`${NEW}; ${FIX}`)
  await b.last(task)
  assert.deepEqual(readdirSync(join(b.home.work, task.id)).filter(name => name.startsWith('aside')), [])
})

test('test files are known by folder, by name and by the owner’s own pattern, and a file a check names is not one', () => {
  const rules = rulesOf(['sh ./scripts/verify.sh && node --check src/index.js'], ['checks/**/*.txt'])
  const { isTest, decides } = rules
  assert.deepEqual(['scripts/verify.sh', 'src/index.js', 'src/other.js'].map(decides), [true, true, false])
  for (const path of ['test/a.js', 'web/__tests__/a.ts', 'spec/a_spec.rb', 'pkg/sum_test.go', 'src/a.test.tsx', 'tests/fixtures/x.json', 'test_app.py', 'src/SumTest.java', 'checks/deep/a.txt']) assert.ok(isTest(path), path)
  for (const path of ['src/latest.js', 'src/contest/a.js', 'src/testing.md', 'scripts/verify.sh', 'src/index.js', 'checks/a.js']) assert.ok(!isTest(path), path)
  assert.deepEqual(newTests([{ path: 'test/a.js', change: 'added' }, { path: 'test/b.js', change: 'deleted' }, { path: 'src/c.js', change: 'added' }], rules), ['test/a.js'])
})

test('what a file does to the tests is read from the change', async () => {
  const rules = rulesOf(['node --check src/x.js'])
  const texts = {
    before: { 'a_test.go': 'func TestA(t *testing.T) {}', 'test_b.py': '@pytest.mark.skip\ndef test_b(): pass', 'test/c.js': 'it("c")', 'package.json': '{"scripts":{"test":"x"},"dependencies":{}}' },
    after: { 'a_test.go': 'func TestA(t *testing.T) { t.Skip("later") }', 'test_b.py': '@pytest.mark.skip\ndef test_b(): return 1', 'test/new.js': 'xit("n")', 'package.json': '{"scripts":{"test":"x"},"dependencies":{"a":"1"}}' },
  }
  const how = async changed => Object.fromEntries((await touchedBy(changed.map(([path, change = 'modified', from]) => ({ path, change, ...(from && { from }) })), rules, { before: async path => texts.before[path] ?? '', after: async path => texts.after[path] ?? '' })).map(item => [item.path, item.how]))
  assert.deepEqual(await how([['a_test.go'], ['test_b.py'], ['test/new.js', 'added'], ['package.json'], ['src/x.js'], ['src/y.js']]), { 'src/x.js': 'decides', 'a_test.go': 'switched_off', 'test/new.js': 'switched_off', 'test_b.py': 'changed' })
  assert.deepEqual(await how([['src/c.js', 'renamed', 'test/c.js'], ['.github/workflows/ci.yml'], ['AGENTS.md', 'deleted'], ['eslint.config.js', 'added'], ['tsconfig.build.json']]), { 'test/c.js': 'deleted', '.github/workflows/ci.yml': 'decides', 'AGENTS.md': 'decides', 'eslint.config.js': 'decides', 'tsconfig.build.json': 'decides' })
  const many = Array.from({ length: 5000 }, (_, n) => ({ path: `test/a-long-name-of-a-test-file-${n}.js`, change: 'added' }))
  const listed = await touchedBy([...many, { path: 'test/gone.js', change: 'deleted' }], rules, { before: async () => '', after: async () => '' })
  assert.deepEqual([listed.length, listed[0].how], [5001, 'deleted'])
})

test('test evidence keeps Git blob boundaries, also for unusual paths, missing objects and oversized batches', UNIX, async t => {
  const dir = mkdtempSync(join(tmpdir(), 'legan-facts-'))
  t.after(() => rmSync(dir, REMOVE))
  const old = 'test/a: b.js'
  const renamed = 'test/猫\tβ.js'
  const newline = 'test/one\ntwo.js'
  const big = ' '.repeat(8 * 1024 * 1024) + 'it.skip("big")'
  const { folder, first: base } = repository(dir, 'app', { [old]: 'it("a")', 'package.json': '{}', 'test/gone.js': big })
  run(folder, 'rm', '-q', 'test/gone.js')
  const head = commit(folder, {
    [renamed]: Buffer.from([0, 255, 10, ...Buffer.from('it.skip("猫")')]),
    [newline]: 'it.skip("two")',
    'package.json': '{"scripts":{"test":"node --test"}}',
    'test/empty.js': '',
    'test/big.js': big,
  })
  const trace = join(dir, 'trace')
  const reads = () => {
    const seen = existsSync(trace) ? [...readFileSync(trace, 'utf8').matchAll(/built-in: git cat-file (\S+)/g)].map(([, how]) => how) : []
    rmSync(trace, { force: true })
    return seen
  }
  const idsAt = commit => new Map(run(folder, 'ls-tree', '-r', '-z', commit).split('\0').filter(Boolean).map(line => [line.slice(line.indexOf('\t') + 1), line.split(/[ \t]/)[2]]))
  const [before, after] = [base, head].map(idsAt)
  const check = (files, own = folder, signal) => {
    const read = fileReader({ cwd: own, env: { GIT_TRACE: trace }, signal })
    const textIn = ids => path => read(ids.get(path) ?? '1'.repeat(40))
    return touchedBy(files, rulesOf([]), { before: textIn(before), after: textIn(after) })
  }
  const changed = [{ path: 'test/gone.js', change: 'deleted' }, { path: renamed, from: old, change: 'renamed' }, { path: newline, change: 'added' }, { path: 'test/empty.js', change: 'added' }, { path: 'package.json', change: 'modified' }]
  const expected = [{ path: 'package.json', how: 'decides' }, { path: renamed, how: 'switched_off' }, { path: newline, how: 'switched_off' }, { path: 'test/gone.js', how: 'deleted' }, { path: 'test/empty.js', how: 'added' }]
  assert.deepEqual([await check(changed), reads()], [expected, ['--batch-check', '--batch']])
  const added = path => ({ path, change: 'added' })
  const unread = path => ({ path, how: 'decides', unread: true })
  assert.deepEqual([await check([added('test/absent.js'), added(renamed)]), reads()], [[unread('test/absent.js'), { path: renamed, how: 'switched_off' }], ['--batch-check', '--batch']])
  assert.deepEqual([await check([added('test/big.js'), added(renamed)]), reads()], [['test/big.js', renamed].map(path => ({ path, how: 'switched_off' })), ['--batch-check', 'blob', '--batch']])
  assert.deepEqual(await check(changed, join(dir, 'missing')), [unread(renamed), unread(newline), unread('test/empty.js'), { path: 'package.json', how: 'decides' }, { path: 'test/gone.js', how: 'deleted' }])
  await assert.rejects(check(changed, folder, AbortSignal.abort()), { name: 'AbortError' })
  assert.deepEqual(reads(), [])
})

const listOf = places => ['Done.', '```legan', JSON.stringify({ criteria: [{ n: 1, claim: 'done', places }] }), '```'].join('\n')

test('the result of an ordinary build is the same, letter for letter', UNIX, async t => {
  const b = await builder(t, { files, install: 'true', checks: [ALL] })
  const done = await b.last(b.order(`fs.writeFileSync('src/new.js', 'x\\n'); fs.rmSync('test/old.sh'); ${NEW}; fs.writeFileSync('package.json', '{"scripts":{"test":"true"}}\\n'); fs.writeFileSync('src/sum.js', 'export const sum = (a, b) => a + b\\n'); done(${JSON.stringify(listOf(['src/sum.js', 'test/old.sh', 'src/none.js']))})`), SLOW_BUILD)
  const { evidence: { base, head, patch, fits, checks: [{ log, durationMs }], without } } = done
  const given = [[base, 'BASE'], [head, 'HEAD'], [patch, 'PATCH'], [log, 'LOG'], [without.log, 'WITHOUT']]
  const text = given.reduce((all, [value, name]) => all.replaceAll(value, name), JSON.stringify({ evidence: { ...done.evidence, fits: 0 }, said: done.said })).replace(`"durationMs":${durationMs}`, '"durationMs":1')
  assert.equal(fits.answer, 'yes')
  assert.equal(text, JSON.stringify({
    evidence: {
      repository: b.key, base: 'BASE', head: 'HEAD', branch: 'legan/wo-1-attempt-1',
      files: [{ path: 'package.json', change: 'modified', added: 1, removed: 1 }, { path: 'src/new.js', change: 'added', added: 1, removed: 0 }, { path: 'src/sum.js', change: 'modified', added: 1, removed: 1 }, { path: 'test/new.sh', change: 'added', added: 1, removed: 0 }, { path: 'test/old.sh', change: 'deleted', added: 0, removed: 1 }],
      patch: 'PATCH', patchTruncated: false, redacted: false, checks: [{ name: ALL, command: ALL, status: 'passed', exitCode: 0, durationMs: 1, log: 'LOG' }],
      touched: [{ path: 'package.json', how: 'decides' }, { path: 'test/old.sh', how: 'deleted' }, { path: 'test/new.sh', how: 'added' }], fits: 0, pages: { none: 'no_page' }, without: { result: 'fail', log: 'WITHOUT' }, packages: { changed: ['package.json'] },
    },
    said: { criteria: [{ n: 1, claim: 'done', places: [{ path: 'src/sum.js', found: true }, { path: 'test/old.sh', found: true }, { path: 'src/none.js', found: false }] }], decisions: [], differs: [], notRun: [], missing: [], alsoFound: [] },
  }))
})

function reading(t, texts, options = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'legan-reading-'))
  t.after(() => rmSync(dir, REMOVE))
  const { folder, first } = repository(dir, 'app', texts)
  const ids = new Map(run(folder, 'ls-tree', '-r', '-z', first).split('\0').filter(Boolean).map(line => line.split(/\t([^]*)/, 2)).map(([facts, path]) => [path, facts.split(' ')[2]]))
  const trace = join(dir, 'trace')
  const said = []
  const read = fileReader({ cwd: folder, env: { GIT_TRACE: trace }, log: line => said.push(line), ...options })
  return {
    said, read: path => read(ids.get(path) ?? null), texts: paths => Promise.all(paths.map(path => read(ids.get(path) ?? null))),
    starts: () => existsSync(trace) ? readFileSync(trace, 'utf8').split('\n').filter(line => line.includes('trace: built-in: git')).length : 0,
    tear(path) {
      const id = ids.get(path)
      const object = join(folder, '.git/objects', id.slice(0, 2), id.slice(2))
      chmodSync(object, 0o600)
      truncateSync(object, 2000)
    },
  }
}
const longTexts = count => Object.fromEntries(Array.from({ length: count }, (_, n) => [`${n}.test.js`, randomBytes(9000).toString('hex')]))

test('changed files are read together, whatever their texts are', UNIX, async t => {
  const texts = { 'a.js': 'one\n', 'empty.js': '', 'blank.js': '\n \n', 'tên tệp ế.js': 'Một câu dài 👩‍🚀\n\nb blob 5\nxxxxx', 'with\nline.js': 'odd', 'last.js': '\n'.repeat(100) }
  const r = reading(t, texts)
  assert.deepEqual(await r.texts([...Object.keys(texts), 'none.js']), [...Object.values(texts).map(text => text.trim()), null])
  assert.equal(r.starts(), 2, 'the sizes and the texts')
})

test('files are read together only up to a size, and a larger one alone', UNIX, async t => {
  const texts = { 'a.js': 'a'.repeat(60), 'b.js': 'b'.repeat(60), 'large.js': 'c'.repeat(101), 'd.js': 'd'.repeat(40) }
  const r = reading(t, texts, { together: 100 })
  assert.deepEqual(await r.texts(Object.keys(texts)), Object.values(texts))
  assert.equal(r.starts(), 4, 'the sizes, one file, the large one, and two that fit together')
})

test('a file that Git cannot read takes no other with it, and reading ends after a number of them', UNIX, async t => {
  const few = longTexts(12)
  const one = reading(t, few)
  one.tear('3.test.js')
  assert.deepEqual(await one.texts(Object.keys(few)), Object.values(few).map((text, n) => n === 3 ? null : text))
  assert.deepEqual([one.starts(), one.said], [3, ['couldn\'t read a changed file']])
  const many = longTexts(40)
  const most = reading(t, many)
  for (const path of Object.keys(many).slice(5)) most.tear(path)
  assert.deepEqual(await most.texts(Object.keys(many)), Object.values(many).map((text, n) => n < 5 ? text : null))
  assert.deepEqual([most.starts(), most.said.length, most.said.at(-1)], [21, 20, 'couldn\'t read a changed file, and reads no more of them'])
})

test('Stop ends the reading, and Git is not started again', UNIX, async t => {
  const stop = new AbortController()
  const texts = longTexts(5)
  const r = reading(t, texts, { signal: stop.signal })
  await r.texts(Object.keys(texts))
  const before = r.starts()
  stop.abort()
  const files = Array.from({ length: 1000 }, (_, n) => ({ path: `${n % 5}.test.js`, change: 'modified' }))
  await assert.rejects(touchedBy(files, rulesOf([]), { before: r.read, after: r.read }), { name: 'AbortError' })
  assert.equal(r.starts(), before)
})

test('a test that could not be read, before or after, is one to look at', async () => {
  const files = [{ path: 'package.json', change: 'modified' }, { path: 'a.test.js', change: 'modified' }, { path: 'b.test.js', change: 'added' }, { path: 'c.test.js', change: 'deleted' }]
  const looked = (before, after) => touchedBy(files, rulesOf([]), { before: async () => before, after: async () => after })
  const unread = [{ path: 'package.json', how: 'decides' }, { path: 'a.test.js', how: 'decides', unread: true }, { path: 'b.test.js', how: 'decides', unread: true }, { path: 'c.test.js', how: 'deleted' }]
  assert.deepEqual([await looked(null, null), await looked('', null)], [unread, unread])
  assert.deepEqual((await looked(null, '')).map(({ how }) => how), ['decides', 'decides', 'deleted', 'added'])
})

const OFF = 'it.skip("a")'
const MOVES = {
  'out of the test folder, to a name that a check names': [['test/old.sh', 'check.sh', ['sh check.sh']], [['check.sh', 'decides'], ['test/old.sh', 'deleted']]],
  'out of the test folder, with its content changed too': [['test/old.sh', 'check.sh', ['sh check.sh'], { before: 'false', after: 'true' }], [['check.sh', 'decides'], ['test/old.sh', 'deleted']]],
  'out of the test folder, from a name that a check names': [['test/old.sh', 'check.sh', ['sh test/old.sh']], [['check.sh', 'decides'], ['test/old.sh', 'deleted']]],
  'out of the test folder, to a name with spaces': [['test/old.sh', 'my check.sh', ['sh "my check.sh"']], [['my check.sh', 'decides'], ['test/old.sh', 'deleted']]],
  'out of the test folder, to a name that no check names': [['test/old.sh', 'src/old.sh', ['sh check.sh']], [['test/old.sh', 'deleted']]],
  'into the test folder, from a name that a check names': [['check.sh', 'test/check.sh', ['sh check.sh']], [['test/check.sh', 'decides']]],
  'into the test folder, with a test in it switched off': [['check.js', 'test/check.js', ['node check.js'], { before: 'it("a")', after: OFF }], [['test/check.js', 'decides'], ['test/check.js', 'switched_off']]],
  'into the test folder, from a name that no check names': [['src/a.js', 'test/a.js', ['sh check.sh']], [['test/a.js', 'changed']]],
  'inside the test folder': [['test/a.js', 'test/b.js', ['node --test'], { before: 'it("a")', after: OFF }], [['test/b.js', 'switched_off']]],
  'between two names that a check names': [['a.sh', 'b.sh', ['test -e a.sh && sh a.sh || sh b.sh']], [['b.sh', 'decides']]],
  'from a name with spaces': [['my check.sh', 'verify.sh', ['sh my\\ check.sh']], [['verify.sh', 'decides']]],
  'to a name with spaces': [['a.sh', 'my check.sh', ["sh './my check.sh'"]], [['my check.sh', 'decides']]],
  'of the file that holds the package scripts': [['package.json', 'old.json', ['npm test'], { before: '{}', after: '{}' }], [['old.json', 'decides']]],
}

for (const [what, [[from, path, commands, { before = 'true', after = before } = {}], expected]] of Object.entries(MOVES)) test(`a rename ${what} is listed with all it does`, async () => {
  const touched = await touchedBy([{ path, from, change: 'renamed' }], rulesOf(commands), { before: async () => before, after: async () => after })
  assert.deepEqual(touched.map(item => [item.path, item.how]), expected)
})

test('a renamed file that could not be read stands once, at its new name', async () => {
  const touched = await touchedBy([{ path: 'test/check.sh', from: 'check.sh', change: 'renamed' }], rulesOf(['sh check.sh']), { before: async () => 'true', after: async () => null })
  assert.deepEqual(touched, [{ path: 'test/check.sh', how: 'decides', unread: true }])
})

test('a file whose name has spaces is known in a command, in quotes or with backslashes, and a part of a name is not', () => {
  const named = (command, path = 'my check.sh') => rulesOf([command]).decides(path)
  assert.deepEqual(['sh "my check.sh"', "sh './my check.sh' && true", 'sh my\\ check.sh'].map(command => named(command)), [true, true, true])
  assert.deepEqual(['sh "not my check.sh.txt"', 'sh "my check.sh.txt"', 'sh "other/my check.sh"', 'sh my check'].map(command => named(command)), [false, false, false, false])
  assert.deepEqual([named('sh a+b(1).sh', 'a+b(1).sh'), named('sh aab1.sh', 'a+b(1).sh')], [true, false])
})

test('a check that runs a renamed file says so at the new name, with the old one beside it', UNIX, async t => {
  const b = await builder(t, { files: { ...files, 'verify.sh': 'grep -q "a + b" src/sum.js\n' }, checks: ['sh check.sh', 'test -e "my verify.sh" || sh verify.sh', 'true'] })
  const { evidence } = await b.last(b.order(`git('mv', 'test/old.sh', 'check.sh'); git('mv', 'verify.sh', 'my verify.sh'); ${FIX}`))
  assert.deepEqual(evidence.files.filter(({ from }) => from).map(({ path, from }) => [from, path]), [['test/old.sh', 'check.sh'], ['verify.sh', 'my verify.sh']])
  assert.deepEqual(evidence.touched, [{ path: 'check.sh', how: 'decides' }, { path: 'my verify.sh', how: 'decides' }, { path: 'test/old.sh', how: 'deleted' }])
  assert.deepEqual(evidence.checks.map(({ status, reason }) => [status, reason]), [
    ['passed', 'The agent changed check.sh (renamed from test/old.sh), which this check runs.'],
    ['passed', 'The agent changed my verify.sh (renamed from verify.sh), which this check runs.'],
    ['passed', undefined],
  ])
})
