import './made-up-homes.mjs'
import assert from 'node:assert/strict'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { FIX, UNIX, builder, editOnly } from './builder.mjs'
import { run } from './git-fixture.mjs'
import { eventually } from './harness.mjs'

const files = { '.gitignore': 'deps/\n', 'package.json': '{}\n', 'src/sum.js': 'export const sum = (a, b) => a - b\n' }
const MAX_NOTE = 2000
const INSTALL = 'mkdir -p deps && cp package.json deps/from'
const NEEDS = 'It needs the internet, and this build changed the code.'
const WAITS = 'It waits for the check before it.'

function shownNow(home, install = false) {
  const [repo] = home.readRepos()
  return { checks: repo.checks.map(({ command, online = false }) => ({ command, online })), install: install ? repo.install ?? null : null }
}

async function pressing(t, { checks, ...options }) {
  const calls = []
  const contained = (command, place) => {
    if (place.online !== undefined) calls.push([command, place.online])
    return { file: '/bin/sh', args: ['-c', command], cwd: place.folder, env: { ...process.env, HOME: place.ownHome, ...place.env } }
  }
  const b = await builder(t, { files, sandbox: { problem: async () => null, contained }, ...options })
  const setChecks = list => b.home.writeRepos(b.home.readRepos().map(repo => ({ ...repo, checks: list.map(([command, online = false]) => ({ name: command, command, online })) })))
  setChecks(checks)
  const press = (commit, more = {}) => b.last(b.order('', { action: 'checks', order: 'wo1', key: 'WO-1', attempt: 1, commit, install: false, online: true, shown: shownNow(b.home, more.install), ...more }))
  return { ...b, setChecks, press, ran: () => calls.splice(0) }
}
const shown = checks => checks.map(({ command, status, online, waits, reason }) => [command, status, online, waits, reason])

test('after a build the checks before the first online one run, and that one and all after it wait', UNIX, async t => {
  const b = await pressing(t, { checks: [['true'], ['echo sent', true], ['echo after'], ['echo again', true]] })
  const { evidence } = await b.last(b.order(FIX))
  assert.deepEqual(shown(evidence.checks), [
    ['true', 'passed', undefined, undefined, undefined], ['echo sent', 'not_run', true, true, NEEDS],
    ['echo after', 'not_run', undefined, true, WAITS], ['echo again', 'not_run', true, true, WAITS],
  ])
  assert.deepEqual([b.ran(), evidence.without], [[['true', false]], undefined])
})

test('nothing of a second attempt gets the internet, not even a check that runs once more on the code from before', UNIX, async t => {
  const b = await pressing(t, { install: INSTALL, checks: [['test ! -e src/new.js'], ['echo sent', true]] })
  const first = (await b.last(b.order(FIX))).evidence
  assert.deepEqual(b.ran().map(([, online]) => online), [true, false], 'the install on the default branch, then the check')
  const second = (await b.last(b.order("fs.writeFileSync('src/new.js', 'x\\n'); done('More.')", { attempt: 2, from: first.head }))).evidence
  assert.deepEqual([second.checks[0].status, second.checks[0].before, second.checks[1].waits], ['failed', 'passed', true])
  assert.deepEqual(b.ran().map(([, online]) => online), [false, false])
})

test('a press runs the online checks and every check after them on the commit of the build, and only they get the internet', UNIX, async t => {
  const b = await pressing(t, { install: INSTALL, checks: [['echo first'], ['git rev-parse HEAD && test -e deps/from', true], ['grep -q "a + b" src/sum.js'], ['exit 3', true], ['echo last']] })
  const { evidence } = await b.last(b.order(FIX))
  b.ran()
  const branches = run(b.folder, 'branch', '--list')
  const end = await b.press(evidence.head)
  assert.equal(end.type, 'done', JSON.stringify(end))
  const { commit, install, checks } = end.checked
  assert.deepEqual([commit, install, checks.map(({ status, online, waits }) => [status, online, waits])], [evidence.head, null, [['passed', true, undefined], ['passed', undefined, undefined], ['failed', true, undefined], ['passed', undefined, undefined]]])
  assert.match(b.fileOf(checks[0].log), new RegExp(evidence.head))
  assert.deepEqual(b.ran().map(([, online]) => online), [true, false, true, false])
  assert.equal(run(b.folder, 'branch', '--list'), branches)
})

test('packages installed after a press are for that press only, and the next attempt gets the ones from before', UNIX, async t => {
  const has = 'cat deps/from'
  const b = await pressing(t, { install: INSTALL, checks: [[has], ['echo sent', true]] })
  const { evidence } = await b.last(b.order(`fs.writeFileSync('package.json', '{"new":1}\\n'); ${FIX}`))
  assert.deepEqual([b.fileOf(evidence.checks[0].log), evidence.packages], ['{}\n', { changed: ['package.json'] }])
  b.ran()
  const { checked } = await b.press(evidence.head, { install: true })
  assert.equal(checked.install.log, null, 'an install that passed sends no log')
  assert.deepEqual([checked.install.status, checked.install.command, checked.checks.map(({ status }) => status)], ['passed', INSTALL, ['passed', 'passed']])
  assert.equal(b.fileOf(checked.checks[0].log), '{"new":1}\n')
  assert.deepEqual(b.ran(), [[INSTALL, true], [has, false], ['echo sent', true]])
  const later = (await b.last(b.order("fs.writeFileSync('more.js', 'x\\n'); done('More.')", { attempt: 2, from: evidence.head }))).evidence
  assert.equal(b.fileOf(later.checks[0].log), '{}\n')
  for (const name of readdirSync(b.home.work).filter(name => name.startsWith('kept-'))) assert.equal(readFileSync(join(b.home.work, name, 'code/deps/from'), 'utf8'), '{}\n')
  for (const name of readdirSync(b.home.work).filter(name => !name.startsWith('kept-'))) assert.ok(!existsSync(join(b.home.work, name, 'kept')), name)
})

test('an install that fails after a press ends it with the output, and no check runs', UNIX, async t => {
  const b = await pressing(t, { install: 'grep -q new package.json && { echo no such version; exit 7; } || true', checks: [['true']] })
  const { evidence } = await b.last(b.order(`fs.writeFileSync('package.json', '{"new":1}\\n'); ${FIX}`))
  b.ran()
  const end = await b.press(evidence.head, { install: true })
  assert.deepEqual([end.type, end.reason, b.ran().length], ['failed', 'install_failed', 1])
  assert.match(end.error, /ended with code 7, so no check ran\.[\s\S]*no such version/)
})

test('a check that runs a file the agent changed says so after a press, and a check that a try saw pass is named as failing since the build', UNIX, async t => {
  const b = await pressing(t, { files: { ...files, 'send.sh': 'exit 0\n' }, checks: [['sh send.sh', true], ['grep -q "a - b" src/sum.js', true], ['exit 5', true]] })
  const trial = await b.last(b.order('', { action: 'checks', order: null, key: null, attempt: null, commit: null, install: true, online: true }))
  assert.deepEqual(trial.checked.checks.map(({ status }) => status), ['passed', 'passed', 'failed'])
  const { evidence } = await b.last(b.order(`fs.writeFileSync('send.sh', 'true\\n'); ${FIX}`))
  const { checked } = await b.press(evidence.head)
  assert.deepEqual(checked.checks.map(({ status, reason, before }) => [status, reason, before]), [['passed', 'The agent changed send.sh, which this check runs.', undefined], ['failed', 'The agent changed src/sum.js, which this check runs.', 'passed'], ['failed', undefined, undefined]])
})

test('a press runs only the commands the page named: when the computer has others now, nothing runs', UNIX, async t => {
  const checks = [['echo first'], ['echo sent', true], ['echo last']]
  const b = await pressing(t, { install: INSTALL, checks })
  const { evidence } = await b.last(b.order(FIX))
  b.ran()
  const shown = shownNow(b.home, true)
  const refused = async more => {
    const end = await b.press(evidence.head, { shown, ...more })
    assert.deepEqual([end.type, end.reason, end.error, end.checked, b.ran()], ['failed', 'checks_changed', 'The checks of this repository changed on this computer since this build. Build again to use the new ones.', undefined, []])
  }
  for (const now of [
    [['echo first'], ['echo other', true], ['echo last']],
    [...checks, ['echo added']],
    checks.slice(0, 2),
    [['echo first', true], ['echo sent', true], ['echo last']],
    [checks[1], checks[0], checks[2]],
    [],
  ]) {
    b.setChecks(now)
    await refused()
  }
  b.setChecks(checks)
  assert.equal((await b.press(evidence.head, { shown })).type, 'done')
  b.ran()
  b.home.writeRepos(b.home.readRepos().map(repo => ({ ...repo, install: 'echo other' })))
  await refused({ install: true })
  assert.equal((await b.press(evidence.head, { shown })).type, 'done', 'without an install its command does not matter')
})

test('a command with a secret in it is compared the way the page shows it', UNIX, async t => {
  const command = `echo ghp_${'a'.repeat(30)}`
  const b = await pressing(t, { checks: [[command, true]] })
  const { evidence } = await b.last(b.order(FIX))
  assert.equal(evidence.checks[0].command, 'echo [redacted]')
  const end = await b.press(evidence.head, { shown: { checks: evidence.checks.map(check => ({ command: check.command, online: !!check.online })), install: null } })
  assert.deepEqual([end.type, end.checked?.checks[0].status], ['done', 'passed'])
})

test('a note of a press that is cut hides a token at the cut', UNIX, async t => {
  const token = `ghp_${'M4deUp'.repeat(6)}`
  const lead = `${Array.from({ length: 9 }, () => 'd'.repeat(210)).join('/')}/`
  const path = `${lead}${'e'.repeat(MAX_NOTE - 'The agent changed '.length - lead.length - 12)}-${token}.sh`
  const b = await pressing(t, { checks: [[`true ${path}`, true]] })
  const { evidence } = await b.last(b.order(`fs.mkdirSync(${JSON.stringify(lead)}, { recursive: true }); fs.writeFileSync(${JSON.stringify(path)}, 'x\\n'); ${FIX}`))
  const { checked } = await b.press(evidence.head)
  const [{ reason }] = checked.checks
  assert.equal(reason.length, MAX_NOTE)
  assert.match(reason, /^The agent changed d+/)
  assert.ok(!reason.includes('ghp_'), reason.slice(-40))
})

test('a press without the commands the page named, without its commit or without a sandbox says why', UNIX, async t => {
  const b = await pressing(t, { checks: [['true', true]] })
  const { evidence } = await b.last(b.order(FIX))
  b.ran()
  assert.equal((await b.press(evidence.head, { shown: undefined })).type, 'failed')
  const missing = await b.press('c'.repeat(40))
  assert.deepEqual([missing.type, missing.reason, b.ran()], ['failed', 'commit_missing', []])
  const closed = await builder(t, { sandbox: editOnly, checks: ['true'] })
  const end = await closed.last(closed.order('', { action: 'checks', order: 'wo1', key: 'WO-1', attempt: 1, commit: closed.first, install: false, online: true, shown: { checks: [{ command: 'true', online: true }], install: null } }))
  assert.deepEqual([end.type, end.reason], ['failed', 'sandbox_unavailable'])
})

test('a stop ends the check of a press that is running', UNIX, async t => {
  const b = await pressing(t, { checks: [['touch ../started; sleep 60', true]] })
  const { evidence } = await b.last(b.order(FIX))
  const task = b.order('', { action: 'checks', order: 'wo1', key: 'WO-1', attempt: 1, commit: evidence.head, install: false, online: true, shown: shownNow(b.home) })
  await eventually(() => readdirSync(b.home.work).some(name => existsSync(join(b.home.work, name, 'started'))), 'the check')
  b.backend.askStop(task.id)
  assert.equal((await b.last(task)).type, 'stopped')
})
