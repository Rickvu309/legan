import assert from 'node:assert/strict'
import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { branchOf } from '../git.mjs'
import { repo } from '../repos.mjs'
import { build } from '../work.mjs'
import { TOKENS, FIX, SLOW_BUILD, UNIX } from './builder.mjs'
import { commit, put, run } from './git-fixture.mjs'
import { alive, eventually, hasPid, keeperMisses, pidIn, types } from './harness.mjs'
import { builder, stateOf } from './builds-setup.mjs'

test('a build starts from the remote, commits on its own branch, and returns the evidence', UNIX, async t => {
  const b = await builder(t, { checks: ['grep "a + b" src/sum.js', 'echo gone wrong; exit 3'] })
  const pushed = commit(b.folder, { 'src/new.js': 'export {}\n' }, 'Newer on the remote')
  run(b.folder, 'push', '-q', 'origin', 'main')
  run(b.folder, 'reset', '-q', '--hard', b.first)
  commit(b.folder, { 'mine.txt': 'never pushed\n' }, 'Local only')
  put(b.folder, { 'README.md': '# Half an edit\n', 'draft.txt': 'untracked\n' })
  const before = stateOf(b.folder)
  const task = b.order(`${FIX}`)
  const done = await b.last(task, SLOW_BUILD)

  assert.equal(done.type, 'done', JSON.stringify(done))
  assert.deepEqual(stateOf(b.folder), before, 'the checkout, its branch, worktrees and settings are as they were')
  const { evidence } = done
  assert.equal(evidence.base, pushed)
  assert.equal(evidence.branch, 'legan/wo-1-attempt-1')
  assert.equal(run(b.folder, 'rev-parse', evidence.branch), evidence.head)
  assert.equal(run(b.folder, 'rev-parse', `${evidence.head}^`), pushed)
  assert.equal(run(b.folder, 'log', '-1', '--format=%an <%ae>|%B', evidence.head), 'Tuấn Đỗ <tuan@kestrel.example>|Fix the sum\n\nWO-1, attempt 1')
  assert.deepEqual(evidence.files, [{ path: 'src/sum.js', change: 'modified', added: 1, removed: 1 }])
  assert.match(b.fileOf(evidence.patch), /\+export const sum = \(a, b\) => a \+ b/)
  assert.equal(evidence.patchTruncated, false)
  assert.deepEqual(evidence.checks.map(({ status, exitCode }) => [status, exitCode]), [['passed', 0], ['failed', 3]])
  assert.match(b.fileOf(evidence.checks[1].log), /gone wrong/)
  assert.deepEqual(evidence.checks.map(check => check.reason), ['The agent changed src/sum.js, which this check runs.', undefined])
  assert.deepEqual(done.files, [])
  const labels = b.backend.events(task.id).filter(e => e.type === 'step').map(e => e.label)
  assert.deepEqual(labels, [`Getting ${b.key} ready`, 'Saving the changes', 'Running grep "a + b" src/sum.js', 'Running echo gone wrong; exit 3', 'Running grep "a + b" src/sum.js on the code from before', 'Running echo gone wrong; exit 3 on the code from before', 'Comparing with the default branch'])
  assert.ok(!types(b.backend.events(task.id)).includes('textDelta'))
})

test('a second attempt starts from the first one’s files, and is one commit on the same base', UNIX, async t => {
  const b = await builder(t)
  const first = (await b.last(b.order(FIX))).evidence
  commit(b.folder, { 'later.txt': 'x\n' }, 'Main moved on')
  run(b.folder, 'push', '-q', 'origin', 'main')
  const second = (await b.last(b.order("if (!fs.readFileSync('src/sum.js', 'utf8').includes('a + b')) throw 1; fs.writeFileSync('test.js', 'x\\n'); done('Added a test.')", { attempt: 2, from: first.head }))).evidence
  assert.equal(second.base, first.base)
  assert.equal(second.branch, 'legan/wo-1-attempt-2')
  assert.equal(run(b.folder, 'rev-list', '--parents', '-n1', second.head), `${second.head} ${first.base}`)
  assert.deepEqual(second.files.map(f => f.path), ['src/sum.js', 'test.js'])
  assert.equal(run(b.folder, 'rev-parse', first.branch), first.head)
  const unknown = await b.last(b.order(FIX, { attempt: 3, from: 'a'.repeat(40) }))
  assert.equal(unknown.reason, 'commit_missing')
})

test('a build has only the commits it needs, and a second attempt can still save and show its work', UNIX, async t => {
  const b = await builder(t, { checks: ['git log --all --format=%H; git cat-file --batch-all-objects --batch-check'] })
  const older = b.first
  const base = commit(b.folder, { 'big.txt': `${'line\n'.repeat(500)}` }, 'Second')
  run(b.folder, 'push', '-q', 'origin', 'main')
  run(b.folder, 'checkout', '-qb', 'aside')
  const aside = commit(b.folder, { 'aside.txt': 'kept here\n' }, 'Aside')
  put(b.folder, { 'README.md': '# Set aside\n' })
  run(b.folder, 'stash')
  const stash = run(b.folder, 'rev-parse', 'refs/stash')
  run(b.folder, 'checkout', '-q', 'main')
  const LIST = "fs.writeFileSync('has.txt', git('cat-file', '--batch-all-objects', '--batch-check')); fs.writeFileSync('log.txt', git('log', '--all', '--format=%H'));"
  const hashes = (text, kind) => text.split('\n').map(line => line.split(' ')).filter(([, type]) => type === kind).map(([hash]) => hash).toSorted()
  const at = (head, name) => run(b.folder, 'show', `${head}:${name}`)

  const first = (await b.last(b.order(`${LIST} ${FIX}`))).evidence
  assert.deepEqual(hashes(at(first.head, 'has.txt'), 'commit'), [base])
  assert.equal(at(first.head, 'log.txt'), base)
  assert.deepEqual(hashes(b.fileOf(first.checks[0].log), 'commit'), [base, first.head].toSorted())

  const second = (await b.last(b.order(`${LIST} fs.writeFileSync('more.js', 'x\\n'); done('More.')`, { attempt: 2, from: first.head }))).evidence
  assert.deepEqual(hashes(at(second.head, 'has.txt'), 'commit'), [base, first.head].toSorted())
  assert.equal(second.base, base)
  assert.deepEqual(second.files.map(file => file.path), ['has.txt', 'log.txt', 'more.js', 'src/sum.js'])
  assert.match(b.fileOf(second.patch), /\+export const sum = \(a, b\) => a \+ b/)
  for (const text of [at(first.head, 'has.txt'), at(second.head, 'has.txt'), b.fileOf(second.checks[0].log)]) for (const other of [older, aside, stash]) assert.ok(!text.includes(other))
  assert.equal(run(b.folder, 'rev-list', '--count', second.head), '3', 'the owner’s history is whole')
  assert.equal(existsSync(join(b.folder, '.git/shallow')), false)
})

test('a repository in a folder with an odd name, and a worktree of it, are copied the same way', UNIX, async t => {
  const b = await builder(t)
  const folder = join(b.dir, 'odd: "nämn"')
  run(b.folder, 'worktree', 'add', '-q', '-b', 'beside', folder)
  assert.equal(await repo(b.home, ['remove', b.key], () => {}), 0)
  assert.equal(await repo(b.home, ['add', folder], () => {}), 0)
  const done = await b.last(b.order(FIX))
  assert.equal(done.type, 'done', JSON.stringify(done))
  assert.equal(run(folder, 'rev-parse', done.evidence.branch), done.evidence.head)
})

test('the same attempt given out twice never moves the first one’s branch or folder', UNIX, async t => {
  const b = await builder(t)
  const first = (await b.last(b.order(FIX))).evidence
  const second = (await b.last(b.order("fs.writeFileSync('other.js', 'x\\n'); done('Other.')"))).evidence
  assert.equal(run(b.folder, 'rev-parse', 'legan/wo-1-attempt-1'), first.head)
  assert.equal(second.branch, 'legan/wo-1-attempt-1-2')
  assert.equal(readdirSync(b.home.work).length, 2)
})

test('a build uses the branch the server names, so two workspaces with the same work order number never meet', UNIX, async t => {
  const b = await builder(t)
  const names = ['legan/wo-1-attempt-1-7f3a2c', 'legan/wo-1-attempt-1-0b91de']
  const built = []
  for (const [i, branch] of names.entries()) built.push((await b.last(b.order(FIX, { order: `wo${i}`, branch }, { folder: `wo-${i}` }))).evidence)
  assert.deepEqual(built.map(evidence => evidence.branch), names)
  for (const { branch, head } of built) assert.equal(run(b.folder, 'rev-parse', branch), head)
  const again = (await b.last(b.order("fs.writeFileSync('other.js', 'x\\n'); done('Other.')", { order: 'wo0', branch: names[0] }, { folder: 'wo-0' }))).evidence
  assert.equal(again.branch, `${names[0]}-2`)
  assert.equal(run(b.folder, 'rev-parse', names[0]), built[0].head, 'a name that is taken is never moved')
  const next = (await b.last(b.order("fs.writeFileSync('more.js', 'x\\n'); done('More.')", { order: 'wo0', attempt: 2, from: built[0].head, branch: 'legan/wo-1-attempt-2-7f3a2c' }, { folder: 'wo-0' }))).evidence
  assert.deepEqual([next.branch, run(b.folder, 'rev-parse', `${next.head}^`)], ['legan/wo-1-attempt-2-7f3a2c', next.base])
})

test('a name that isn’t this attempt’s own branch, or no name at all, falls back to the old one', () => {
  const own = 'legan/wo-1-attempt-1'
  const wrong = [
    undefined, null, '', 7, ['legan/wo-1-attempt-1-7f3a2c'], 'main', 'HEAD', '-f', '--force', 'refs/heads/main', 'legan/../main', 'legan/a/b', 'legan/x.lock', 'legan/wo-2-attempt-1-7f3a2c', 'legan/wo-1-attempt-2-7f3a2c',
    `${own}-7f3a2c/x`, `${own}-7f3a2c.lock`, `${own}-..`, `${own}-7f 3a`, `${own}-7f3a2c\n`, `${own}-7f3a:main`, `+${own}-7f3a2c`, `${own}-2`, `${own}-${'a'.repeat(90)}`,
  ]
  for (const branch of wrong) assert.equal(branchOf({ key: 'WO-1', attempt: 1, branch }), own, String(branch))
  assert.equal(branchOf({ key: 'WO-1', attempt: 1, branch: `${own}-7f3a2c` }), `${own}-7f3a2c`)
})

test('an agent that changes nothing, or only commits nothing new, ends as no_changes', UNIX, async t => {
  const b = await builder(t)
  const failed = await b.last(b.order("done('It already works.')"))
  assert.equal(failed.type, 'failed')
  assert.equal(failed.reason, 'no_changes')
  assert.match(failed.error, /finished without changing a file\. It said: It already works\./)
  assert.deepEqual([failed.costUsd, failed.tokens], [0.002, TOKENS])
  assert.equal(run(b.folder, 'branch', '--list', 'legan/*'), '')
})

test('after an accepted attempt, an agent with nothing to add keeps those files and the checks still run', UNIX, async t => {
  const b = await builder(t, { checks: ['grep "a + b" src/sum.js'] })
  const accepted = (await b.last(b.order(FIX))).evidence
  const again = await b.last(b.order("done('Nothing to add.')", { attempt: 2, from: accepted.head, acceptUnchanged: true }))
  assert.equal(again.type, 'done', JSON.stringify(again))
  assert.deepEqual([again.evidence.unchanged, again.evidence.base, again.evidence.branch], [true, accepted.base, 'legan/wo-1-attempt-2'])
  assert.equal(run(b.folder, 'rev-parse', `${again.evidence.head}^{tree}`), run(b.folder, 'rev-parse', `${accepted.head}^{tree}`))
  assert.ok(!('unchanged' in accepted))
  assert.deepEqual(again.evidence.files, accepted.files)
  assert.equal(again.evidence.checks[0].status, 'passed')
  assert.equal(run(b.folder, 'rev-parse', 'legan/wo-1-attempt-2'), again.evidence.head)
  const asked = await b.last(b.order("done('Nothing to add.')", { attempt: 3, from: accepted.head }))
  assert.equal(asked.reason, 'no_changes')
  const first = await b.last(b.order("done('Nothing to add.')", { attempt: 4, acceptUnchanged: true }))
  assert.equal(first.reason, 'no_changes')
})

test('nothing the agent plants in its folder runs when Legan saves the work', UNIX, async t => {
  const b = await builder(t)
  const mark = join(b.dir, 'ran')
  const plant = `
    const mark = ${JSON.stringify(mark)}
    fs.mkdirSync('.git/hooks', { recursive: true })
    for (const hook of ['pre-commit', 'post-commit', 'post-index-change', 'reference-transaction']) fs.writeFileSync('.git/hooks/' + hook, '#!/bin/sh\\ntouch ' + mark + '\\n', { mode: 0o755 })
    git('config', 'core.fsmonitor', 'touch ' + mark)
    git('config', 'filter.evil.clean', 'touch ' + mark + '; cat')
    git('config', 'diff.evil.textconv', 'touch ' + mark + '; cat')
    fs.writeFileSync('.gitattributes', '* filter=evil diff=evil\\n')
    ${FIX}`
  const done = await b.last(b.order(plant))
  assert.equal(done.type, 'done', JSON.stringify(done))
  assert.deepEqual(done.evidence.files.map(f => f.path), ['.gitattributes', 'src/sum.js'])
  assert.equal(existsSync(mark), false)
})

test('hooks and filters set in the owner’s repository do not run either', UNIX, async t => {
  const b = await builder(t)
  const mark = join(b.dir, 'ran')
  put(b.folder, { '.git/hooks/reference-transaction': `#!/bin/sh\ntouch ${mark}\n` })
  run(b.folder, 'config', 'filter.own.clean', `touch ${mark}; cat`)
  chmodSync(join(b.folder, '.git/hooks/reference-transaction'), 0o755)
  const done = await b.last(b.order(`fs.writeFileSync('.gitattributes', '* filter=own\\n'); ${FIX}`))
  assert.equal(done.type, 'done', JSON.stringify(done))
  assert.equal(existsSync(mark), false)
})

test('a shallow clone builds, and new submodules or Git LFS on the remote are refused by name', UNIX, async t => {
  const b = await builder(t)
  commit(b.folder, { 'a.txt': 'a\n' }, 'Two')
  run(b.folder, 'push', '-q', 'origin', 'main')
  const shallow = join(b.dir, 'shallow')
  run(b.dir, 'clone', '-q', '--depth', '1', `file://${b.bare}`, shallow)
  for (const [key, value] of [['user.name', 'Tuấn Đỗ'], ['user.email', 'tuan@kestrel.example'], [`url.${b.bare}.insteadOf`, 'https://git.example.com/acme/app.git']]) run(shallow, 'config', key, value)
  run(shallow, 'remote', 'set-url', 'origin', 'https://git.example.com/acme/app.git')
  assert.equal(await repo(b.home, ['add', shallow], () => {}), 0)
  const done = await b.last(b.order(`git('log', '--oneline'); ${FIX}`))
  assert.equal(done.type, 'done', JSON.stringify(done))
  assert.equal(run(shallow, 'rev-parse', done.evidence.branch), done.evidence.head)

  commit(b.folder, { '.gitattributes': '*.psd filter=lfs\n' }, 'LFS')
  run(b.folder, 'push', '-q', 'origin', 'main')
  const refused = await b.last(b.order(FIX, { attempt: 2 }))
  assert.equal(refused.reason, 'repo_unsupported')
  assert.match(refused.error, /Git LFS/)
})

test('a repository Legan was not given, one that is gone, and a remote that does not answer each say so', UNIX, async t => {
  const b = await builder(t)
  const stranger = await b.last(b.order(FIX, { repository: 'github.com/acme/secret' }))
  assert.equal(stranger.reason, 'repo_missing')
  assert.match(stranger.error, /may not build in github\.com\/acme\/secret/)
  rmSync(b.bare, { recursive: true })
  const away = await b.last(b.order(FIX))
  assert.equal(away.reason, 'fetch_failed')
  assert.match(away.error, /^This computer couldn't get the latest main branch of git\.example\.com\/acme\/app\. Its remote can't be reached/)
  assert.ok(b.lines.some(line => /couldn't fetch .*does not appear to be a git repository/s.test(line)), 'what Git said is in the log')
  rmSync(b.folder, { recursive: true })
  assert.equal((await b.last(b.order(FIX))).reason, 'repo_missing')
  const odd = await b.last(b.order(FIX, { key: '../../x' }))
  assert.match(odd.error, /cannot use/)
})

test('a stop ends the agent, or the check that is running, and keeps what was done', UNIX, async t => {
  const b = await builder(t, { checks: [`echo $$ > ../check.pid; sleep 60`] })
  const early = b.order("fs.writeFileSync('half.js', 'x\\n'); fs.writeFileSync('../agent.pid', String(process.pid)); wait()")
  const at = id => join(b.home.work, id)
  await eventually(() => hasPid(join(at(early.id), 'agent.pid')), 'the agent')
  b.backend.askStop(early.id)
  assert.equal((await b.last(early)).type, 'stopped')
  assert.ok(existsSync(join(at(early.id), 'code/half.js')))
  await eventually(() => !alive(pidIn(join(at(early.id), 'agent.pid'))), 'the agent to end')

  const late = b.order(FIX, { attempt: 2 })
  await eventually(() => hasPid(join(at(late.id), 'check.pid')), 'the check')
  b.backend.askStop(late.id)
  assert.equal((await b.last(late)).type, 'stopped')
  await eventually(() => !alive(pidIn(join(at(late.id), 'check.pid'))), 'the check to end')
  assert.match(run(b.folder, 'show', '--stat', 'legan/wo-1-attempt-2'), /src\/sum\.js/, 'the saved work stays on its branch')
})

const WRITES = `while :; do echo x >> "$WHERE"; sleep 0.1; done`
const leaves = "require('node:child_process').spawn('/bin/sh', ['-c', " + JSON.stringify(WRITES) + "], { detached: true, stdio: 'ignore', env: { ...process.env, WHERE: process.cwd() + '/../written' } }).unref(); "
const still = async file => {
  const size = statSync(file).size
  await new Promise(ok => setTimeout(ok, 500))
  return statSync(file).size === size
}

test('what an agent started has ended when its build is reported as stopped, too slow or done', UNIX, async t => {
  const b = await builder(t, { buildMs: 3000 })
  const written = id => join(b.home.work, id, 'written')
  const stopped = b.order(leaves + 'wait()')
  await eventually(() => existsSync(written(stopped.id)), 'the first line')
  b.backend.askStop(stopped.id)
  assert.equal((await b.last(stopped)).type, 'stopped')
  assert.ok(await still(written(stopped.id)), 'after a stop')

  const slow = b.order(leaves + 'wait()', { attempt: 2 })
  assert.equal((await b.last(slow)).reason, 'timed_out')
  assert.ok(await still(written(slow.id)), 'after the time limit')

  const done = b.order(leaves + `setTimeout(() => { ${FIX} }, 300)`, { attempt: 3 })
  assert.equal((await b.last(done)).type, 'done')
  assert.ok(await still(written(done.id)), 'after a normal end')
})

test('a check ends when its command does, even when something it started still holds the output', UNIX, async t => {
  const holds = `"${process.execPath}" -e "require('node:child_process').spawn('sleep', ['60'], { detached: true, stdio: 'inherit' }).unref()"; echo ready`
  const b = await builder(t, { checks: [holds], buildCheckMs: 20000 })
  const { evidence } = await b.last(b.order(FIX))
  assert.equal(evidence.checks[0].status, 'passed')
  assert.match(b.fileOf(evidence.checks[0].log), /ready/)
})

for (const [what, ending, given] of [
  ['the install command', 'stop', command => ({ install: command })],
  ['a check', 'stop', command => ({ checks: [command] })],
  ['a check', 'time limit', command => ({ checks: [command], buildCheckMs: 2500 })],
]) {
  test(`a ${ending} during ${what} also ends a command that starts at the same moment`, UNIX, async t => {
    const late = keeperMisses(t)
    const b = await builder(t, given(late.command))
    const order = b.order(FIX)
    await eventually(late.begun, what)
    if (ending === 'stop') b.backend.askStop(order.id)
    const { type, evidence } = await b.last(order)
    assert.deepEqual([type, evidence?.checks[0].status], ending === 'stop' ? ['stopped', undefined] : ['done', 'timed_out'])
    assert.ok(late.pids().length >= 2)
    assert.deepEqual(late.pids().filter(alive), [])
    assert.ok(!b.lines.some(line => line.includes('could not be ended')), b.lines.join('\n'))
  })
}
