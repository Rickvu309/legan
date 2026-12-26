import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { newTests, rulesOf, touchedBy, touchedIn } from '../facts.mjs'
import { must } from '../work.mjs'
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
  assert.ok(JSON.stringify(listed).length < 45000 && listed[0].how === 'deleted')
})

test('test evidence keeps Git blob boundaries and falls back for unusual paths, missing objects and oversized batches', UNIX, async t => {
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
  const reads = []
  const mine = async args => {
    reads.push(args.at(-1))
    return must(args, { cwd: folder })
  }
  const check = (files, own = folder, signal) => touchedIn(files, rulesOf([]), { base, head }, { own, mine }, { signal })
  const changed = [{ path: 'test/gone.js', change: 'deleted' }, { path: renamed, from: old, change: 'renamed' }, { path: newline, change: 'added' }, { path: 'test/empty.js', change: 'added' }, { path: 'package.json', change: 'modified' }]
  const expected = [{ path: 'package.json', how: 'decides' }, { path: renamed, how: 'switched_off' }, { path: newline, how: 'switched_off' }, { path: 'test/gone.js', how: 'deleted' }, { path: 'test/empty.js', how: 'added' }]
  assert.deepEqual(await check(changed), expected)
  assert.deepEqual(reads.splice(0), [`${head}:${newline}`])
  const added = path => ({ path, change: 'added' })
  for (const path of ['test/absent.js', 'test/big.js']) {
    assert.deepEqual(await check([added(path), added(renamed)]), path.endsWith('big.js')
      ? [{ path, how: 'switched_off' }, { path: renamed, how: 'switched_off' }]
      : [{ path: renamed, how: 'switched_off' }, { path, how: 'added' }])
    assert.deepEqual(reads.splice(0), [`${head}:${path}`, `${head}:${renamed}`])
  }
  assert.deepEqual(await check(changed, join(dir, 'missing')), expected)
  assert.equal(reads.splice(0).length, 6)
  await assert.rejects(check(changed, folder, AbortSignal.abort()), { name: 'AbortError' })
  assert.deepEqual(reads, [])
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
      touched: [{ path: 'package.json', how: 'decides' }, { path: 'test/old.sh', how: 'deleted' }, { path: 'test/new.sh', how: 'added' }], fits: 0, without: { result: 'fail', log: 'WITHOUT' }, packages: { changed: ['package.json'] },
    },
    said: { criteria: [{ n: 1, claim: 'done', places: [{ path: 'src/sum.js', found: true }, { path: 'test/old.sh', found: true }, { path: 'src/none.js', found: false }] }], decisions: [], differs: [], notRun: [], missing: [], alsoFound: [] },
  }))
})
