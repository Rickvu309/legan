import assert from 'node:assert/strict'
import { existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { removeTree } from '../place.mjs'
import { triedOn } from '../tried.mjs'
import { FIX, UNIX, builder, editOnly } from './builder.mjs'
import { commit, run } from './git-fixture.mjs'
import { eventually } from './harness.mjs'

const files = { '.gitignore': 'deps/\n', 'src/sum.js': 'export const sum = (a, b) => a + b\n' }
const VERSION = '9.9.9'

async function trying(t, options = {}) {
  const b = await builder(t, { files, version: VERSION, ...options })
  const ask = (more = {}) => b.order(FIX, { action: 'checks', order: null, key: null, attempt: null, commit: null, install: true, online: true, ...more })
  const note = (at, change = {}) => triedOn({ home: b.home, version: VERSION, repo: b.home.readRepos()[0], ...change }, at)
  return { ...b, ask, note, labels: task => b.backend.events(task.id).filter(e => e.type === 'step').map(e => e.label), left: () => readdirSync(b.home.work).flatMap(name => name.startsWith('tried-') || name === 'running' ? [] : readdirSync(join(b.home.work, name))) }
}
const shown = ({ status, exitCode, reason }) => [status, exitCode, reason]

test('trying the checks runs them on the newest commit of the default branch, with the packages, no agent and no branch', UNIX, async t => {
  const b = await trying(t, { install: 'mkdir deps && echo installed > deps/tool && echo Packages are in', checks: ['cat deps/tool && git rev-parse HEAD', 'echo broken; exit 4'] })
  const pushed = commit(b.folder, { 'new.txt': 'x\n' }, 'Newer on the remote')
  run(b.folder, 'push', '-q', 'origin', 'main')
  run(b.folder, 'reset', '-q', '--hard', b.first)
  const branches = run(b.folder, 'branch', '--list')
  const task = b.ask()
  const { type, checked, ...rest } = await b.last(task)

  assert.equal(type, 'done', JSON.stringify(rest))
  assert.equal(checked.commit, pushed)
  assert.deepEqual([checked.install.name, checked.install.command, checked.install.status], ['Install', b.home.readRepos()[0].install, 'passed'])
  assert.match(b.fileOf(checked.install.log), /Packages are in/)
  assert.deepEqual(checked.checks.map(shown), [['passed', 0, undefined], ['failed', 4, undefined]])
  assert.match(b.fileOf(checked.checks[0].log), new RegExp(`installed\n${pushed}`))
  assert.ok(!b.labels(task).some(label => /Saving/.test(label)))
  assert.ok(!b.backend.events(task.id).some(event => event.type === 'started'), 'no agent started')
  assert.deepEqual([run(b.folder, 'branch', '--list'), run(b.folder, 'rev-parse', 'HEAD')], [branches, b.first])
  assert.deepEqual(b.left(), [], 'neither the code nor the packages stay')
})

test('the note of a try holds for the same commit, checks, install command and runner only', UNIX, async t => {
  const b = await trying(t, { checks: ['true', 'exit 1'] })
  const { checked } = await b.last(b.ask())
  const [repo] = b.home.readRepos()
  assert.deepEqual(b.note(checked.commit), ['passed', 'failed'])
  assert.deepEqual(b.note('0'.repeat(40)), [])
  for (const change of [{ version: '9.9.8' }, { repo: { ...repo, install: 'npm ci' } }, { repo: { ...repo, tools: ['/opt/tool'] } }, { repo: { ...repo, checks: [repo.checks[0], { ...repo.checks[1], online: true }] } }, { repo: { ...repo, checks: repo.checks.toReversed() } }]) assert.deepEqual(b.note(checked.commit, change), [])
})

test('a build uses the result of a try on the commit it starts from, and runs there only what the try did not', UNIX, async t => {
  const b = await trying(t, { checks: ['test -e never', 'grep -q "a - b" src/sum.js', 'true'], files: { 'src/sum.js': 'export const sum = (a, b) => a - b\n' } })
  const facts = async (order, more) => {
    const task = b.order(order, more)
    const { evidence } = await b.last(task)
    return [evidence.checks.map(({ before }) => before), b.labels(task).filter(label => label.endsWith('on the code from before')).length]
  }
  await b.last(b.ask())
  assert.deepEqual(await facts(FIX), [['failed', 'passed', undefined], 0])
  commit(b.folder, { 'moved.txt': 'x\n' }, 'Main moved on')
  run(b.folder, 'push', '-q', 'origin', 'main')
  assert.deepEqual(await facts(FIX, { attempt: 2 }), [['failed', 'passed', undefined], 2], 'the try was on another commit')
})

test('a build whose packages are gone does not compare itself with a try that had them', UNIX, async t => {
  const b = await trying(t, { install: 'mkdir deps && echo installed > deps/tool', checks: ['cat deps/tool'] })
  const first = (await b.last(b.order("fs.writeFileSync('more.js', 'x\\n'); done('More.')"))).evidence
  assert.equal((await b.last(b.ask())).checked.checks[0].status, 'passed')
  for (const name of readdirSync(b.home.work).filter(name => name.startsWith('kept-'))) await removeTree(join(b.home.work, name))
  const { evidence } = await b.last(b.order("fs.writeFileSync('again.js', 'x\\n'); done('Again.')", { attempt: 2, from: first.head }))
  assert.deepEqual([evidence.checks[0].status, evidence.checks[0].before], ['failed', 'failed'])
})

test('only a check that really ran is in the note', UNIX, async t => {
  const b = await trying(t, { checks: ['sleep 60', 'true'], buildCheckMs: 400 })
  const { checked } = await b.last(b.ask())
  assert.deepEqual(checked.checks.map(({ status }) => status), ['timed_out', 'passed'])
  assert.deepEqual(b.note(checked.commit), [null, 'passed'])
})

test('an install that fails is a result with its output, no check runs, and nothing is noted', UNIX, async t => {
  const b = await trying(t, { install: 'echo no matching version; exit 7', checks: ['touch ../../ran'] })
  const { type, checked } = await b.last(b.ask())
  assert.deepEqual([type, checked.install.status, checked.install.exitCode], ['done', 'failed', 7])
  assert.match(b.fileOf(checked.install.log), /no matching version/)
  assert.deepEqual(checked.checks.map(shown), [['not_run', null, 'The install failed, so this check did not run.']])
  assert.ok(!existsSync(join(b.home.work, 'ran')))
  assert.deepEqual(b.note(checked.commit), [])
  assert.deepEqual(b.left(), [])
})

test('without a sandbox neither the install nor a check runs, and each check says why', UNIX, async t => {
  const b = await trying(t, { install: 'touch ../../ran', checks: ['touch ../../ran'], sandbox: editOnly })
  const { checked } = await b.last(b.ask())
  assert.deepEqual([checked.commit, checked.install], [b.first, null])
  assert.deepEqual(checked.checks.map(shown), [['not_run', null, "This computer can edit but can't run your checks. No sandbox in this test."]])
  assert.ok(!existsSync(join(b.home.work, 'ran')))
  assert.deepEqual(b.note(b.first), [])
})

test('a commit that can not be fetched and a repository that is gone end the try with the reason', UNIX, async t => {
  const b = await trying(t, { checks: ['true'] })
  run(b.folder, 'remote', 'set-url', 'origin', join(b.dir, 'nowhere'))
  assert.equal((await b.last(b.ask())).reason, 'fetch_failed')
  rmSync(b.folder, { recursive: true })
  assert.equal((await b.last(b.ask())).reason, 'repo_missing')
})

test('a stop ends the check that is running, and the next try starts at once', UNIX, async t => {
  const b = await trying(t, { install: 'mkdir deps', checks: ['test ! -e ../../wait || { touch ../../running; sleep 60; }'] })
  mkdirSync(b.home.work, { recursive: true })
  writeFileSync(join(b.home.work, 'wait'), '')
  const stopped = b.ask()
  await eventually(() => existsSync(join(b.home.work, 'running')), 'the check')
  b.backend.askStop(stopped.id)
  assert.equal((await b.last(stopped)).type, 'stopped')
  assert.deepEqual(b.note(b.first), [])
  rmSync(join(b.home.work, 'wait'))
  const { checked } = await b.last(b.ask())
  assert.equal(checked.checks[0].status, 'passed')
})

test('work of this kind that is not a try is refused, and names what to do', UNIX, async t => {
  const b = await trying(t, { checks: ['true'] })
  for (const more of [{ commit: b.first }, { order: 'wo1' }, { install: false }, { online: false }]) {
    const end = await b.last(b.ask(more))
    assert.equal(end.type, 'failed')
    assert.match(end.error, /can only try the checks on the default branch/)
  }
})
