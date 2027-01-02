import './made-up-homes.mjs'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { runCheck } from '../checks.mjs'
import { removeTree } from '../place.mjs'
import { triedOn } from '../tried.mjs'
import { tryChecks } from '../work.mjs'
import { FIX, UNIX, builder, editOnly, plainly } from './builder.mjs'
import { commit, run } from './git-fixture.mjs'
import { eventually } from './harness.mjs'

const files = { '.gitignore': 'deps/\n', 'src/sum.js': 'export const sum = (a, b) => a + b\n' }
const VERSION = '9.9.9'

async function trying(t, options = {}) {
  const b = await builder(t, { files, version: VERSION, ...options })
  const ask = (more = {}) => b.order(FIX, { action: 'checks', order: null, key: null, attempt: null, commit: null, install: true, online: true, ...more })
  const note = (at, change = {}) => triedOn({ home: b.home, version: VERSION, repo: b.home.readRepos()[0], ...change }, at)
  const uploaded = name => [...b.backend.files.values()].some(file => file.name === name)
  const notes = () => readdirSync(b.home.work).filter(name => name.startsWith('tried-')).map(name => join(b.home.work, name))
  return { ...b, ask, note, notes, uploaded, labels: task => b.backend.events(task.id).filter(e => e.type === 'step').map(e => e.label), left: () => readdirSync(b.home.work).flatMap(name => name.startsWith('tried-') || name.startsWith('packages-') || name === 'running' ? [] : readdirSync(join(b.home.work, name))) }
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
  assert.deepEqual([checked.install.log, checked.install.reason, b.uploaded('install.log')], [null, undefined, false], 'what a good install printed stays on the computer')
  assert.deepEqual(checked.checks.map(shown), [['passed', 0, undefined], ['failed', 4, undefined]])
  assert.match(b.fileOf(checked.checks[0].log), new RegExp(`installed\n${pushed}`))
  assert.ok(!b.labels(task).some(label => /Saving/.test(label)))
  assert.ok(!b.backend.events(task.id).some(event => event.type === 'started'), 'no agent started')
  assert.deepEqual([run(b.folder, 'branch', '--list'), run(b.folder, 'rev-parse', 'HEAD')], [branches, b.first])
  assert.deepEqual(b.left(), [], 'neither the code nor the packages stay')
})

test('a try runs the online checks and every check after them by itself, and only they and the install get the internet', UNIX, async t => {
  const calls = []
  const contained = (command, place) => {
    if (place.online !== undefined) calls.push([command, place.online])
    return plainly.contained(command, place)
  }
  const b = await trying(t, { install: 'mkdir deps', sandbox: { ...plainly, contained } })
  b.home.writeRepos(b.home.readRepos().map(repo => ({ ...repo, checks: [['echo first'], ['echo sent', true], ['echo last']].map(([command, online = false]) => ({ name: command, command, online })) })))
  const { checked } = await b.last(b.ask())
  assert.deepEqual([checked.commit, checked.checks.map(({ status, waits }) => [status, waits])], [b.first, [['passed', undefined], ['passed', undefined], ['passed', undefined]]])
  assert.deepEqual(calls, [['mkdir deps', true], ['echo first', false], ['echo sent', true], ['echo last', false]])
})

test('the note of a try holds for the same commit, checks, install command and runner only', UNIX, async t => {
  const b = await trying(t, { checks: ['true', 'exit 1'] })
  const { checked } = await b.last(b.ask())
  const [repo] = b.home.readRepos()
  assert.deepEqual(b.note(checked.commit), ['passed', null])
  assert.deepEqual(b.note('0'.repeat(40)), [])
  for (const change of [{ version: '9.9.8' }, { repo: { ...repo, install: 'npm ci' } }, { repo: { ...repo, tools: ['/opt/tool'] } }, { repo: { ...repo, env: ['SHOP_HOST'] } }, { repo: { ...repo, checks: [repo.checks[0], { ...repo.checks[1], online: true }] } }, { repo: { ...repo, checks: repo.checks.toReversed() } }]) assert.deepEqual(b.note(checked.commit, change), [])
})

test('a build uses what passed in a try on the commit it starts from, and runs the rest there', UNIX, async t => {
  const b = await trying(t, { checks: ['test -e never', 'grep -q "a - b" src/sum.js', 'true'], files: { 'src/sum.js': 'export const sum = (a, b) => a - b\n' } })
  const facts = async (order, more) => {
    const task = b.order(order, more)
    const { evidence } = await b.last(task)
    return [evidence.checks.map(({ before }) => before), b.labels(task).filter(label => label.endsWith('on the code from before')).length]
  }
  await b.last(b.ask())
  assert.deepEqual(await facts(FIX), [['failed', 'passed', undefined], 1])
  commit(b.folder, { 'moved.txt': 'x\n' }, 'Main moved on')
  run(b.folder, 'push', '-q', 'origin', 'main')
  assert.deepEqual(await facts(FIX, { attempt: 2 }), [['failed', 'passed', undefined], 2], 'the try was on another commit')
})

test('a check that failed in a try runs again on the code from before, and that result counts', UNIX, async t => {
  const b = await trying(t, { checks: ['test -e ../../../tool && grep -q "a + b" src/sum.js'] })
  assert.equal((await b.last(b.ask())).checked.checks[0].status, 'failed')
  writeFileSync(join(b.home.work, '../tool'), '')
  const { evidence } = await b.last(b.order("fs.writeFileSync('src/sum.js', 'export const sum = 1\\n'); done('Changed.')"))
  assert.deepEqual([evidence.checks[0].status, evidence.checks[0].before], ['failed', 'passed'])
})

test('a new try takes the place of the note of the last one, also when it has no result of its own', UNIX, async t => {
  const b = await trying(t, { checks: ['test ! -e ../../../slow || sleep 60'], buildCheckMs: 2000 })
  await b.last(b.ask())
  assert.deepEqual(b.note(b.first), ['passed'])
  writeFileSync(join(b.home.work, '../slow'), '')
  assert.equal((await b.last(b.ask())).checked.checks[0].status, 'timed_out')
  assert.deepEqual([b.note(b.first), b.notes()], [[], []])
})

test('a try whose note can not be saved keeps its results, and sends no path of the computer', UNIX, async t => {
  const b = await trying(t, { checks: ['true', 'exit 3'] })
  await b.last(b.ask())
  const [note] = b.notes()
  rmSync(note)
  mkdirSync(note)
  const task = b.ask()
  const { type, checked } = await b.last(task)
  assert.deepEqual([type, checked?.checks.map(shown)], ['done', [['passed', 0, undefined], ['failed', 3, undefined]]])
  assert.ok(!JSON.stringify(b.backend.events(task.id)).includes(b.home.work))
})

test('a check that runs again without the packages is not compared with a try that had them, and the next build has them again', UNIX, async t => {
  const b = await trying(t, { install: 'mkdir deps && echo installed > deps/tool' })
  const command = 'cat deps/tool'
  b.home.writeRepos(b.home.readRepos().map(repo => ({ ...repo, checks: [{ name: command, command, online: true }] })))
  const { evidence } = await b.last(b.order("fs.writeFileSync('more.js', 'x\\n'); done('More.')"))
  assert.equal((await b.last(b.ask())).checked.checks[0].status, 'passed')
  const again = async () => (await b.last(b.order('', { action: 'checks', commit: evidence.head, install: false, online: true, shown: { checks: [{ command, online: true }], install: null } }))).checked.checks[0]
  assert.equal((await again()).status, 'passed')
  for (const name of readdirSync(b.home.work).filter(name => name.startsWith('kept-'))) await removeTree(join(b.home.work, name))
  const { status, before, reason } = await again()
  assert.deepEqual([status, before], ['failed', undefined])
  assert.match(reason, /ran without them\. The next build installs them again\.$/)
  await b.last(b.order("fs.writeFileSync('again.js', 'x\\n'); done('Again.')", { attempt: 2, from: evidence.head }))
  assert.equal((await again()).status, 'passed')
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
  assert.equal(b.fileOf(checked.install.log), 'no matching version')
  assert.deepEqual(checked.checks.map(shown), [['not_run', null, 'The install failed, so this check did not run.']])
  assert.ok(!existsSync(join(b.home.work, 'ran')))
  assert.deepEqual(b.note(checked.commit), [])
  assert.deepEqual(b.left(), [])
})

test('of a long install that fails only the end is sent, as much as a build shows', UNIX, async t => {
  const b = await trying(t, { install: 'echo THE-START; for i in 1 2 3 4 5 6 7 8 9; do printf "%0300d\\n" $i; done; echo THE-END; exit 1', checks: ['true'] })
  const sent = b.fileOf((await b.last(b.ask())).checked.install.log)
  assert.ok(sent.length <= 1201, `${sent.length} characters`)
  assert.match(sent, /^…[^]*THE-END$/)
  const { error } = await b.last(b.order(FIX))
  assert.ok(error.endsWith(sent), 'a build shows the same')
})

test('an install that fails without a word says so', UNIX, async t => {
  const b = await trying(t, { install: 'exit 5', checks: ['true'] })
  assert.equal(b.fileOf((await b.last(b.ask())).checked.install.log), 'It printed nothing.')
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

test('work of this kind that the runner does not know is refused, and names what to do', UNIX, async t => {
  const b = await trying(t, { checks: ['true'] })
  const forAttempt = { order: 'wo1', key: 'WO-1', attempt: 1, commit: b.first }
  for (const more of [{ commit: b.first }, { order: 'wo1' }, { install: false }, { online: false }, { ...forAttempt, online: false }, { ...forAttempt, commit: 'main' }, { ...forAttempt, attempt: 0 }, { ...forAttempt, install: 'yes' }]) {
    const end = await b.last(b.ask(more))
    assert.equal(end.type, 'failed')
    assert.match(end.error, /doesn’t know this kind of check/)
  }
})

test('the commands of a try are followed like those of a build, see the same variables, and no check runs beside something that could not be ended', UNIX, async t => {
  const b = await trying(t, { install: 'mkdir deps', checks: ['echo one', 'echo two'] })
  b.home.writeRepos(b.home.readRepos().map(repo => ({ ...repo, env: ['SHOP_HOST'] })))
  const tried = async leftAfter => {
    const places = []
    const kept = []
    let ran = 0
    const { checked } = await tryChecks({ action: 'checks', order: null, key: null, attempt: null, repository: b.key, commit: null, install: true, online: true }, {
      id: `try-${leftAfter}`, home: b.home, version: VERSION, repo: b.home.readRepos()[0], repos: b.home.readRepos(), blocked: null, signal: new AbortController().signal, checkMs: 20000,
      contained: (command, place) => { places.push([place.names, place.online]); return plainly.contained(command, place) },
      emit: () => {}, log: () => {}, send: async () => ({ fileId: 'f' }), onKept: one => kept.push(one),
      runCommand: async (...given) => ({ ...await runCheck(...given), left: ++ran === leftAfter ? 1 : 0 }),
    })
    for (const result of [checked.install, ...checked.checks]) assert.ok(!('left' in result) && !('noSandbox' in result), 'what only the runner needs is not sent')
    return { places: places.filter(([, online]) => online !== undefined), kept: kept.length, results: [checked.install, ...checked.checks].map(({ status, reason }) => [status, /could not be ended, so no check runs beside it/.test(reason)]), note: b.note(checked.commit) }
  }
  const all = await tried(0)
  assert.deepEqual(all.places, [[['SHOP_HOST'], true], [['SHOP_HOST'], false], [['SHOP_HOST'], false]])
  assert.ok(all.kept >= 3, `${all.kept} commands were followed`)
  assert.deepEqual([all.results, all.note], [[['passed', false], ['passed', false], ['passed', false]], ['passed', 'passed']])
  assert.deepEqual((await tried(2)).results, [['passed', false], ['passed', false], ['not_run', true]])
  assert.deepEqual((await tried(1)).results, [['passed', false], ['not_run', true], ['not_run', true]])
})

test('a long reason of a check is sent with the stored values hidden, also one at its end', UNIX, async t => {
  const b = await trying(t, { checks: ['true'] })
  const planted = 'planted value of this test '.repeat(4)
  const before = "This computer can edit but can't run your checks. "
  for (const shown of [10, planted.length - 1]) {
    const { checked } = await tryChecks({ action: 'checks', order: null, key: null, attempt: null, repository: b.key, commit: null, install: true, online: true }, {
      id: `try-${shown}`, home: b.home, version: VERSION, repo: b.home.readRepos()[0], repos: b.home.readRepos(), signal: new AbortController().signal, checkMs: 20000, secrets: [planted],
      blocked: `${'x'.repeat(1999 - before.length - shown)}${planted}and more`, contained: plainly.contained, emit: () => {}, log: () => {}, send: async () => ({ fileId: 'f' }),
    })
    const [{ reason }] = checked.checks
    assert.ok(reason.length <= 2000 && reason.startsWith(before), `${reason.length} characters`)
    assert.ok(!reason.includes('planted'), reason.slice(-80))
  }
})
