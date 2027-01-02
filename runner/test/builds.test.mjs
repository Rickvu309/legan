import assert from 'node:assert/strict'
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import test from 'node:test'
import { buildArgs, buildEnv, buildProblem, localAgent } from '../agents.mjs'
import { branchOf } from '../git.mjs'
import { runCheck } from '../checks.mjs'
import { anywhere } from '../command.mjs'
import { repo } from '../repos.mjs'
import { NotArranged, codexFix, contained, linuxFix, switchedOff, told } from '../sandbox.mjs'
import { legan } from '../home.mjs'
import { claimFolder } from '../place.mjs'
import { build, forgetOld, parseChanges } from '../work.mjs'
import { TOKENS, FIX, SLOW_BUILD, UNIX, builder as anyBuilder, editOnly, plainly } from './builder.mjs'
import { commit, put, repository, run } from './git-fixture.mjs'
import { alive, WIDE, eventually, hasPid, keeperMisses, linkedHome, pidIn, setup, types, withEnv } from './harness.mjs'
import { offerUpdate } from './offered.mjs'

const ready = mkdtempSync(join(tmpdir(), 'legan-builds-source-'))
process.on('exit', () => rmSync(ready, { recursive: true, force: true }))
let made = null
function copied(dir, name) {
  made ??= repository(ready, name)
  const [bare, folder] = [join(dir, `${name}.git`), join(dir, name)]
  for (const [from, to] of [[made.bare, bare], [made.folder, folder]]) cpSync(from, to, { recursive: true })
  const config = join(folder, '.git/config')
  writeFileSync(config, readFileSync(config, 'utf8').replaceAll(made.bare, bare))
  return { ...made, bare, folder }
}
const builder = (t, options) => anyBuilder(t, { sourceIn: copied, ...options })

const stateOf = folder => ({ head: run(folder, 'rev-parse', 'HEAD'), branch: run(folder, 'branch', '--show-current'), status: run(folder, 'status', '--porcelain'), worktrees: run(folder, 'worktree', 'list'), config: readFileSync(join(folder, '.git/config'), 'utf8') })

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

test('a build gets its pictures as files beside the code, which the agent can read and Git never sees', UNIX, async t => {
  const b = await builder(t, { checks: ['test ! -e pictures && test ! -e ../pictures/1-hero.png || true'] })
  b.backend.files.set('file_hero', { bytes: Buffer.from('A drawing that says: Your first time on the sea') })
  const LOOK = "const where = prompt.split('are in this folder: ').at(-1).trim(); const added = process.argv[process.argv.indexOf('--add-dir') + 1]; if (added !== where) throw new Error('not opened'); fs.writeFileSync('heading.txt', fs.readFileSync(require('node:path').join(where, '1-hero.png'), 'utf8')); done('Used the drawing.')"
  const done = await b.last(b.order(LOOK, {}, { inputs: [{ fileId: 'file_hero', path: 'pictures/1-hero.png' }] }), SLOW_BUILD)
  assert.equal(done.type, 'done', JSON.stringify(done))
  assert.deepEqual(done.evidence.files.map(file => file.path), ['heading.txt'])
  assert.equal(run(b.folder, 'show', `${done.evidence.head}:heading.txt`), 'A drawing that says: Your first time on the sea')
  assert.equal(run(b.folder, 'ls-tree', '-r', '--name-only', done.evidence.head).includes('hero'), false)
  assert.equal(b.backend.downloads(), 1)
})

test('a build takes only pictures from what it is sent, and never writes one outside its folder', UNIX, async t => {
  const b = await builder(t)
  b.backend.files.set('file_hero', { bytes: Buffer.from('x') })
  const send = (path, attempt) => b.last(b.order(FIX, { attempt }, { inputs: [{ fileId: 'file_hero', path }] }), SLOW_BUILD)
  for (const [i, path] of ['pictures/../escaped.png', 'pictures/deeper/x.png'].entries()) {
    const last = await send(path, i + 1)
    assert.deepEqual([last.type, last.reason], ['failed', 'bad_input'], path)
  }
  for (const [i, path] of ['../escaped.png', 'report.md'].entries()) assert.equal((await send(path, i + 3)).type, 'done', path)
  assert.equal(b.backend.downloads(), 0)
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

test('the last words of a build are shown without a path, an address or a key, and its reason is found in the whole of them', UNIX, async t => {
  const b = await builder(t)
  const said = 'could not read /srv/lan/config.toml for lan@mail.example at https://host.example/v1?key=made-up-9f3a, x-api-key: made-up-7c1b'
  const shown = 'could not read [path] for [address] at [address] x-api-key: [redacted]'
  const inside = words => `out({ type: 'result', subtype: 'success', is_error: true, result: ${JSON.stringify(words)} })`
  const beside = words => `console.error(${JSON.stringify(words)}); process.exitCode = 1`
  for (const [i, [prompt, error, reason]] of [
    [beside(said), shown, undefined],
    [inside(said), shown, undefined],
    [beside(`${said} sandbox required but unavailable`), /did not run\. could not read \[path\] for \[address\] at \[address\] x-api-key: \[redacted\] sandbox required/, 'sandbox_unavailable'],
    [inside("'/srv/lan Failed to authenticate. API Error: 401 made up'"), /was refused/, 'account_expired'],
  ].entries()) {
    const last = await b.last(b.order(prompt, { attempt: i + 1 }))
    assert.deepEqual([last.type, last.reason], ['failed', reason], last.error)
    if (typeof error === 'string') assert.equal(last.error, error)
    else assert.match(last.error, error)
  }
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

test('work ends without a command that can not be ended, and the log says how many are left', UNIX, async t => {
  const late = keeperMisses(t, { always: true })
  const b = await builder(t, { checks: [late.command] })
  const order = b.order(FIX)
  await eventually(late.begun, 'the check')
  const asked = performance.now()
  b.backend.askStop(order.id)
  assert.equal((await b.last(order)).type, 'stopped')
  assert.ok(performance.now() - asked < 15000)
  assert.deepEqual(late.pids().map(alive), [true])
  assert.equal(b.lines.filter(line => line === `run ${order.id}: 1 of the processes that this build started could not be ended.`).length, 1, b.lines.join('\n'))
})

test('checks that lose their sandbox halfway are not run, and the ones that passed keep their result', UNIX, async t => {
  let problem = null
  const sandbox = { problem: async () => problem, contained: (command, place) => command === 'second' ? (problem = 'It is gone.', plainly.contained('echo "bwrap: No permissions to create a new namespace" >&2; exit 1', place)) : plainly.contained(command, place) }
  const b = await builder(t, { checks: ['true', 'second', 'echo third'], sandbox })
  const { evidence } = await b.last(b.order(FIX))
  assert.deepEqual(evidence.checks.map(({ status, exitCode }) => [status, exitCode]), [['passed', 0], ['not_run', null], ['not_run', null]])
  for (const check of evidence.checks.slice(1)) assert.match(check.reason, /safety sandbox stopped working on this computer while the checks ran\. It is gone\./)

  const c = await builder(t, { checks: ['echo "bwrap: made up" >&2; exit 1'] })
  assert.equal((await c.last(c.order(FIX))).evidence.checks[0].status, 'failed', 'a check that only says so has failed')
})

test('a command that its sandbox can’t be arranged for is not run, and the result and its log say why', UNIX, async t => {
  const why = 'Make that folder readable for your user.'
  const without = stopped => ({ ...plainly, contained: (command, place) => { if (command === stopped) throw new NotArranged(why); return plainly.contained(command, place) } })
  const b = await builder(t, { checks: ['true', 'touch ../ran-second', 'echo third'], sandbox: without('touch ../ran-second') })
  const { evidence } = await b.last(b.order(FIX))
  assert.deepEqual(evidence.checks.map(({ status, exitCode }) => [status, exitCode]), [['passed', 0], ['not_run', null], ['passed', 0]])
  assert.equal(evidence.checks[1].reason, why)
  assert.equal(b.fileOf(evidence.checks[1].log).includes(why), true)

  const c = await builder(t, { install: 'touch ../installed', checks: ['true'], sandbox: without('touch ../installed') })
  const failed = await c.last(c.order(FIX))
  assert.equal(failed.reason, 'install_failed')
  assert.match(JSON.stringify(failed), /install command could not start.*Make that folder readable for your user\./s)
})

const WHY = 'Make that folder readable for your user.'
const refusing = when => {
  let saved = false
  return { ...plainly, contained: (command, place) => {
    saved ||= command === 'git add -A'
    if (saved && when(command)) throw new NotArranged(WHY)
    return plainly.contained(command, place)
  } }
}
const PREPARES = command => command.startsWith('git read-tree')
const nth = (at, is) => { let seen = 0; return command => is(command) && ++seen === at }

test('a check whose code can’t be put back safely is not run and says why, and the checks around it keep their results', UNIX, async t => {
  const b = await builder(t, { checks: ['true', 'echo second', 'echo third'], sandbox: refusing(nth(2, PREPARES)) })
  const done = await b.last(b.order(FIX))
  assert.equal(done.type, 'done', done.error)
  assert.deepEqual(done.evidence.checks.map(({ status, reason }) => [status, reason]), [['passed', undefined], ['not_run', WHY], ['passed', undefined]])
})

test('when the code for the checks can’t be prepared safely, the build keeps its changes and each check says why', UNIX, async t => {
  const b = await builder(t, { checks: ['true', 'echo second'], sandbox: refusing(PREPARES) })
  const done = await b.last(b.order(FIX))
  assert.equal(done.type, 'done', done.error)
  assert.deepEqual(done.evidence.checks.map(({ status, reason }) => [status, reason]), [['not_run', WHY], ['not_run', WHY]])
  assert.deepEqual(done.evidence.files.map(({ path }) => path), ['src/sum.js'])
})

test('the copies of a build are removed also when the command that tidies it can’t start', UNIX, async t => {
  const refused = []
  const b = await builder(t, { install: 'true', sandbox: { ...plainly, contained: (command, place) => {
    if (!command.startsWith('chmod -R')) return plainly.contained(command, place)
    refused.push({ folder: basename(join(place.folder, '..')), copies: ['tmp', 'home'].filter(name => existsSync(join(place.folder, '..', name))) })
    throw new NotArranged(WHY)
  } } })
  const asked = await b.last(b.order("done('LEGAN_QUESTION: Which rounding?')"))
  assert.equal(asked.type, 'question', asked.error)
  const [folder] = readdirSync(b.home.work).filter(name => name.startsWith('order-'))
  await eventually(() => refused.length, 'the tidying to be refused')
  assert.deepEqual(refused, [{ folder, copies: ['tmp', 'home'] }])
  await eventually(() => !readdirSync(join(b.home.work, folder)).some(name => /^(?:aside-|keeping|kept|tmp|home)/.test(name)), 'every copy to go')
})

test('a build with Codex says why its commands can’t start when a folder is the reason', UNIX, async t => {
  const b = await builder(t, { sandbox: { ...plainly, problem: async () => WHY, arrangedState: () => ({ problem: WHY, fix: [] }) } })
  const last = await b.last(b.order(FIX, {}, { agent: 'codex', model: undefined }))
  assert.deepEqual([last.type, last.reason, last.error], ['failed', 'sandbox_unavailable', WHY])
})

test('no check runs beside something that could not be ended, and each one says why', UNIX, async t => {
  const b = await builder(t, { checks: ['echo one > ../ran-one', 'echo two > ../ran-two'] })
  const lines = []
  const built = async (id, agentLeft, checkLeft) => {
    const { evidence } = await build({ action: 'build', order: id, key: 'WO-1', attempt: 1, title: 'Fix the sum', repository: b.key, from: null }, {
      id, home: b.home, repo: b.home.readRepos()[0], blocked: null, signal: new AbortController().signal, checkMs: 20000, limitMs: 20000, contained: plainly.contained,
      agent: 'claude', model: null, prompt: 'Fix it', agentEnded: () => null, emit: () => {}, onAgent: () => {}, onSpent: () => {}, onDone: () => {}, onBuilt: () => {}, log: line => lines.push(line), send: async () => ({ fileId: 'f' }),
      runAgent: async ({ cwd, onLine }) => {
        writeFileSync(join(cwd, 'src/sum.js'), 'export const sum = (a, b) => a + b\n')
        onLine(JSON.stringify({ type: 'result', subtype: 'success', is_error: false, result: 'Fixed.' }))
        return { code: 0, signal: null, stderr: '', left: agentLeft }
      },
      runCommand: async (...given) => ({ ...await runCheck(...given), left: checkLeft }),
    })
    for (const check of evidence.checks) assert.ok(!('left' in check) && !('noSandbox' in check), 'what only the runner needs is not sent')
    return evidence.checks.map(({ status, reason }) => [status, /could not be ended, so no check runs beside it/.test(reason)])
  }
  assert.deepEqual(await built('agent-left', 2, 0), [['not_run', true], ['not_run', true]])
  assert.deepEqual(await built('check-left', 0, 1), [['passed', false], ['not_run', true]])
  assert.deepEqual(await built('none-left', 0, 0), [['passed', false], ['passed', false]])
  assert.equal(lines.filter(line => /could not be ended/.test(line)).length, 2)
})

const LINGERS = `echo $$ > ../command.pid; "${process.execPath}" -e "require('node:child_process').spawn('sleep', ['1'], { detached: true, stdio: 'inherit' }).unref()"; touch ../lingers; sleep 60`

for (const [what, options] of [['the install command', { install: LINGERS }], ['a check', { checks: [LINGERS] }]]) {
  test(`a stop during ${what} is reported when the work has ended, and closing the runner waits for it too`, UNIX, async t => {
    const b = await builder(t, options)
    const lingering = async attempt => {
      const order = b.order(FIX, { attempt })
      await eventually(() => b.runner.busy().length && existsSync(b.home.work) && readdirSync(b.home.work).some(name => existsSync(join(b.home.work, name, 'lingers'))), what)
      return order
    }
    const stopped = await lingering(1)
    let busy = null
    stopped.onEvent.push(event => { if (event.type === 'stopped') busy = b.runner.busy() })
    b.backend.askStop(stopped.id)
    assert.equal((await b.last(stopped)).type, 'stopped')
    assert.deepEqual(busy, [])
    for (const name of readdirSync(b.home.work)) rmSync(join(b.home.work, name, 'lingers'), { force: true })

    const lost = await lingering(2)
    b.backend.loseLease(lost.id)
    await eventually(() => !b.runner.runs.has(lost.id), 'the run to be given up')
    await b.runner.close()
    assert.deepEqual(b.runner.busy(), [])
  })
}

test('a build handed out before the runner heard that the one before it is over waits for it, and only a folder that stays busy refuses it', UNIX, async t => {
  const b = await builder(t)
  const wait = 'setInterval(() => {}, 1000)'
  const first = b.order(wait)
  await eventually(() => b.lines.some(line => line.includes(`run ${first.id}: preparing → running`)), 'the first agent')
  const second = b.order(FIX)
  await eventually(() => b.lines.some(line => line.includes(`run ${second.id}: claimed`)), 'the second build')
  b.backend.loseLease(first.id)
  const done = await b.last(second)
  assert.deepEqual([done.type, done.evidence?.files.map(({ path }) => path)], ['done', ['src/sum.js']], JSON.stringify(done))

  const third = b.order(wait)
  await eventually(() => b.lines.some(line => line.includes(`run ${third.id}: preparing → running`)), 'the third agent')
  const refused = await b.last(b.order(FIX))
  assert.deepEqual([refused.type, refused.reason], ['failed', 'folder_busy'])
  b.backend.loseLease(third.id)
})

test('a log that can not be written still ends the check, and the build says so', UNIX, async t => {
  const b = await builder(t, { checks: ['mkdir ../out/check-1.log && exit 3', 'exit 0'] })
  const { type, evidence } = await b.last(b.order(FIX))
  assert.equal(type, 'done')
  assert.deepEqual(evidence.checks.map(({ status, exitCode, log, reason }) => [status, exitCode, !!log, reason]), [
    ['failed', 3, false, "Its log could not be saved on the computer (EISDIR)."], ['passed', 0, true, undefined],
  ])
  const c = await builder(t, { install: 'mkdir ../out/install.log && exit 3' })
  const failed = await c.last(c.order(FIX))
  assert.equal(failed.reason, 'install_failed')
  assert.match(failed.error, /ended with code 3[^]*Its log could not be saved on the computer \(EISDIR\)\./)
})

test('an agent or a check that takes too long is stopped and reported as such', UNIX, async t => {
  const b = await builder(t, { checks: ['sleep 60'], buildMs: 1500, buildCheckMs: 300 })
  const slow = await b.last(b.order('wait()'))
  assert.equal(slow.reason, 'timed_out')
  const { evidence } = await b.last(b.order(FIX))
  assert.deepEqual([evidence.checks[0].status, evidence.checks[0].exitCode], ['timed_out', null])
  assert.match(b.fileOf(evidence.checks[0].log), /Stopped after/)
})

test('a lost lease ends the agent, and a runner that restarts reports the build as cut off', UNIX, async t => {
  const b = await builder(t)
  const wait = "fs.writeFileSync('../agent.pid', String(process.pid)); wait()"
  const pidOf = id => pidIn(join(b.home.work, id, 'agent.pid'))
  const lost = b.order(wait)
  await eventually(() => hasPid(join(b.home.work, lost.id, 'agent.pid')), 'the agent')
  b.backend.loseLease(lost.id)
  await eventually(() => !alive(pidOf(lost.id)), 'the agent to end')
  assert.ok(!types(b.backend.events(lost.id)).some(type => ['done', 'failed', 'stopped'].includes(type)))

  const cut = b.order(wait, { attempt: 2 })
  await eventually(() => hasPid(join(b.home.work, cut.id, 'agent.pid')), 'the agent')
  await b.runner.close()
  assert.equal(alive(pidOf(cut.id)), false)
  b.start()
  const failed = await b.last(cut)
  assert.equal(failed.reason, 'runner_restarted')
  assert.ok(existsSync(join(b.home.work, cut.id, 'code')))
})

const TRIES_IN_TWO_MINUTES = 30

test('a server that is away for two minutes after the checks still gets the finished build', UNIX, async t => {
  const b = await builder(t, { checks: ['true'], retryMs: [1, 1, 1, 1, 1], backend: { cutUploads: TRIES_IN_TWO_MINUTES } })
  const done = await b.last(b.order(FIX))
  assert.equal(done.type, 'done', JSON.stringify(done))
  assert.match(b.fileOf(done.evidence.patch), /\+export const sum = \(a, b\) => a \+ b/)
  assert.equal(done.evidence.checks[0].status, 'passed')
})

test('a finished build keeps trying while its files do not get through, though Legan itself can be reached', UNIX, async t => {
  const b = await builder(t, { retryMs: [1, 1, 1], heartbeatMs: 50 })
  b.backend.stranger.now = { status: 503, only: /artifacts$/ }
  const task = b.order(FIX)
  await b.backend.until(() => b.backend.stranger.sent.length, WIDE, 'the first try')
  const { posts } = task
  await b.backend.until(() => task.posts >= posts + 10 || task.status === 'failed', WIDE, 'ten heartbeats')
  b.backend.stranger.now = null
  const done = await b.last(task)
  assert.equal(done.type, 'done', JSON.stringify(done))
})

test('a finished build that waits for the server ends when the person stops it or the lease is lost', UNIX, async t => {
  const b = await builder(t, { retryMs: [20], backend: { cutUploads: Infinity } })
  const waiting = async attempt => {
    const task = b.order(FIX, { attempt })
    const tries = () => b.backend.log.filter(({ route }) => route === 'POST /api/runner/runs/:/artifacts').length
    const before = tries()
    await eventually(() => tries() - before > 5, 'the build to go on trying')
    assert.ok(b.runner.busy().some(run => run.includes(task.id) && run.includes('uploading')), 'an update waits for it')
    return task
  }
  const stopped = await waiting(1)
  b.backend.askStop(stopped.id)
  assert.equal((await b.last(stopped)).type, 'stopped')
  const lost = await waiting(2)
  b.backend.loseLease(lost.id)
  await eventually(() => !b.runner.busy().length, 'the lost build to end')
  assert.ok(!types(b.backend.events(lost.id)).some(type => ['done', 'failed', 'stopped'].includes(type)))
})

const DAY_MS = 24 * 60 * 60 * 1000
const buildId = number => `run_${String(number).padStart(26, '0')}`

test('the folder of a build that still waits for the server is never tidied away', UNIX, async t => {
  const b = await builder(t, { checks: ['true'], keepWorkMs: 0, probeEveryMs: 500, backend: { cutUploads: Infinity } })
  const task = b.order(FIX, {}, { id: buildId(1) })
  await eventually(() => b.runner.busy().some(run => run.includes(task.id) && run.includes('uploading')), 'the finished build')
  put(join(b.home.work, buildId(2)), { 'x.txt': 'x' })
  await eventually(() => !existsSync(join(b.home.work, buildId(2))), 'the tidying')
  assert.ok(existsSync(join(b.home.work, task.id)))
  b.backend.behave({ cutUploads: 0 })
  assert.equal((await b.last(task)).type, 'done')
  await eventually(() => !existsSync(join(b.home.work, task.id)), 'the folder of the sent build to go')
})

const KEY = `ghp_${'a1B2'.repeat(9)}`

const REPORT = [`Fixed sum with ${KEY}.`, '```legan', `{"criteria":[{"n":1,"claim":"done","places":["src/sum.js"]}],"alsoFound":["${KEY} is in the open"]}`, '```'].join('\\n')

async function cutInTheChecks(t) {
  const b = await builder(t, { checks: ['test -e "$GO" || { touch ../checking; sleep 60; }'], sandbox: { ...plainly, contained: (command, place) => plainly.contained(command, { ...place, env: { ...place.env, GO: join(b.dir, 'go') } }) } })
  const task = b.order(`fs.appendFileSync('../../../agent-runs', 'x'); ${FIX.replace('Fixed sum.', REPORT)}`)
  await eventually(() => existsSync(join(b.home.work, task.id, 'checking')), 'the check')
  await b.runner.close()
  writeFileSync(join(b.dir, 'go'), '')
  const journals = join(b.home.home, 'runner-runs')
  const [name] = readdirSync(journals)
  return { ...b, task, journals, journal: join(journals, name) }
}

test('a build that is stopped while its checks run again after a restart still reports what the program counted', UNIX, async t => {
  const b = await cutInTheChecks(t)
  rmSync(join(b.dir, 'go'))
  const checking = () => readdirSync(b.home.work).map(name => join(b.home.work, name, 'checking')).filter(existsSync)
  for (const mark of checking()) rmSync(mark)
  b.start()
  await eventually(() => checking().length, 'the check to run again')
  b.backend.askStop(b.task.id)
  const { type, tokens } = await b.last(b.task)
  assert.deepEqual([type, tokens], ['stopped', TOKENS])
})

test('a build that was stopped, or that asks a question, reports what the program counted', UNIX, async t => {
  const b = await builder(t)
  const stopped = b.order("process.on('SIGINT', () => { done('Fixed sum.'); setTimeout(() => process.exit(0), 100) }); say('Working.'); wait()")
  await b.backend.until(() => b.backend.events(stopped.id).some(e => e.type === 'text'), 20_000, 'the first words')
  b.backend.askStop(stopped.id)
  const { type, tokens, costUsd } = await b.last(stopped)
  assert.deepEqual([type, tokens, costUsd], ['stopped', TOKENS, 0.002])
  const asked = await b.last(b.order("done('LEGAN_QUESTION: Which sum?')", { attempt: 2 }))
  assert.deepEqual([asked.type, asked.tokens], ['question', TOKENS])
})

test('a restart during the checks runs them again and the build arrives as finished', UNIX, async t => {
  const b = await cutInTheChecks(t)
  const kept = readFileSync(b.journal, 'utf8')
  for (const secret of [KEY, b.config.token, 'appendFileSync']) assert.ok(!kept.includes(secret), `the journal holds ${secret}`)
  b.start()
  const done = await b.last(b.task)
  assert.deepEqual([done.type, done.text, done.costUsd], ['done', 'Fixed sum with [redacted].', 0.002], JSON.stringify(done))
  assert.deepEqual([done.tokens, 'tokens' in done.evidence], [TOKENS, false])
  assert.deepEqual([done.said.criteria, done.said.alsoFound], [[{ n: 1, claim: 'done', places: [{ path: 'src/sum.js', found: true }] }], ['[redacted] is in the open']])
  assert.equal(done.evidence.head, run(b.folder, 'rev-parse', 'legan/wo-1-attempt-1'))
  assert.deepEqual([done.evidence.base, done.evidence.checks[0].status], [b.first, 'passed'])
  assert.deepEqual(done.evidence.files.map(file => file.path), ['src/sum.js'])
  assert.equal(readFileSync(join(b.home.home, 'agent-runs'), 'utf8'), 'x', 'the agent ran once')
  await eventually(() => !readdirSync(b.journals).length, 'the journal to be removed')
})

test('checks that three restarts cut off are not started again, and the build still arrives as finished', UNIX, async t => {
  const b = await cutInTheChecks(t)
  writeFileSync(b.journal, readFileSync(b.journal, 'utf8').replace('{"built":{', '{"built":{"restarts":3,'))
  b.start()
  const done = await b.last(b.task)
  assert.equal(done.type, 'done', JSON.stringify(done))
  assert.deepEqual([done.evidence.checks[0].status, done.evidence.restarts], ['not_run', undefined])
  assert.match(done.evidence.checks[0].reason, /restarted 4 times/)
})

for (const [what, left] of [['an older runner', () => ''], ['a save that was cut short', record => record.slice(0, record.length / 2)]]) {
  test(`a build in the journal of ${what} is reported as cut off`, UNIX, async t => {
    const b = await cutInTheChecks(t)
    const records = readFileSync(b.journal, 'utf8').split('\n')
    assert.ok(records.some(record => record.startsWith('{"built"')))
    writeFileSync(b.journal, records.map(record => record.startsWith('{"built"') ? left(record) : record).join('\n'))
    b.start()
    assert.equal((await b.last(b.task)).reason, 'runner_restarted')
  })
}

test('a commit on top of an attempt’s branch does not hide the attempt, and deleting the branch forgets it', UNIX, async t => {
  const b = await builder(t)
  const first = (await b.last(b.order(FIX))).evidence
  run(b.folder, 'checkout', '-q', first.branch)
  commit(b.folder, { 'mine.txt': 'a small fix\n' }, 'My own fix')
  const next = attempt => b.last(b.order(`fs.writeFileSync('test-${attempt}.js', 'x\\n'); done('Added a test.')`, { attempt, from: first.head }))
  const second = await next(2)
  assert.equal(second.type, 'done', JSON.stringify(second))
  assert.deepEqual(second.evidence.files.map(file => file.path), ['src/sum.js', 'test-2.js'])
  run(b.folder, 'checkout', '-q', 'main')
  run(b.folder, 'branch', '-qD', first.branch)
  assert.equal((await next(3)).reason, 'commit_missing')
  await b.last(b.order(FIX, { attempt: 4 }))
  assert.deepEqual(run(b.folder, 'for-each-ref', '--format=%(refname)', 'refs/legan/').split('\n'), ['refs/legan/wo-1-attempt-2', 'refs/legan/wo-1-attempt-4'])
})

test('without a sandbox Claude Code only edits, no check runs, and each one says why', UNIX, async t => {
  const b = await builder(t, { checks: ['touch ../check-ran'], sandbox: editOnly })
  await b.backend.until(() => b.backend.machines.get(b.config.machineId).runsCommands === false)
  const task = b.order(`fs.writeFileSync('../args.json', JSON.stringify(process.argv)); ${FIX}`)
  const { evidence } = await b.last(task)
  const [check] = evidence.checks
  assert.equal(check.status, 'not_run')
  assert.equal(check.reason, 'This computer can edit but can\'t run your checks. No sandbox in this test.')
  assert.equal(existsSync(join(b.home.work, task.id, 'check-ran')), false)
  assert.ok(!readFileSync(join(b.home.work, task.id, 'args.json'), 'utf8').includes('Bash'))
  assert.equal((await b.last(b.order(FIX, {}, { agent: 'codex' }))).reason, 'sandbox_unavailable')
})

test('the runner refuses a Claude Code too old to build by itself, and no agent runs', UNIX, async t => {
  withEnv(t, { LEGAN_FAKE_VERSION: '2.1.340' })
  const b = await builder(t)
  const task = b.order(`fs.writeFileSync('../ran', ''); ${FIX}`)
  const { type, reason, error } = await b.last(task)
  assert.deepEqual([type, reason], ['failed', 'agent_outdated'])
  assert.match(error, /2\.1\.340 is too old.*2\.1\.341 or newer/)
  assert.ok(!existsSync(join(b.home.work, task.id, 'ran')))
})

test('a token never reaches the events, the patch or a check log', UNIX, async t => {
  const token = `ghp_${'a1B2'.repeat(9)}`
  const b = await builder(t, { checks: [`echo ${token.slice(0, 20)}${token.slice(20)}`] })
  const key = b.config.token
  const task = b.order(`say('Found ${token} and ${key}'); fs.writeFileSync('env.txt', '${token} ${key}\\n'); done('Used ${token}.')`)
  const { evidence } = await b.last(task)
  const seen = [JSON.stringify(b.backend.events(task.id)), b.fileOf(evidence.patch), b.fileOf(evidence.checks[0].log)].join('\n')
  assert.ok(!seen.includes(token) && !seen.includes(key))
  assert.match(seen, /Found \[redacted\]/)
})

test('a nested repository is refused, and a question waits without a commit', UNIX, async t => {
  const b = await builder(t)
  const nested = await b.last(b.order("git('init', '-q', 'lib'); fs.writeFileSync('lib/a', 'a'); git('-C', 'lib', 'add', '-A'); git('-C', 'lib', '-c', 'user.name=a', '-c', 'user.email=a@example.com', 'commit', '-qm', 'a'); done('Done.')"))
  assert.equal(nested.reason, 'patch_refused')
  const asked = await b.last(b.order("done('LEGAN_QUESTION: Which rounding?')"))
  assert.deepEqual([asked.type, asked.text], ['question', 'Which rounding?'])
})

test('a build whose last line says it has no question is kept, and neither its answer nor a failure shows that line', UNIX, async t => {
  const b = await builder(t)
  const done = await b.last(b.order(FIX.replace(/done\((['"])(.*?)\1\)/, (_, mark, said) => `done(${mark}${said}\\n\\nLEGAN_QUESTION: none${mark})`)))
  assert.equal(done.type, 'done', JSON.stringify(done))
  assert.ok(done.text && !done.text.includes('LEGAN_QUESTION'), done.text)
  assert.deepEqual(done.evidence.files.map(file => file.path), ['src/sum.js'])
  const failed = await b.last(b.order("done('It already works.\\n\\nLEGAN_QUESTION: None.')", { attempt: 2 }))
  assert.equal(failed.reason, 'no_changes')
  assert.match(failed.error, /It said: It already works\.$/)
})

test('build folders older than the limit are removed, and newer ones stay', UNIX, async t => {
  const b = await builder(t)
  const old = b.order(FIX, {}, { id: buildId(1) })
  await b.last(old)
  const fresh = b.order(FIX, { attempt: 2 }, { id: buildId(2) })
  await b.last(fresh)
  await eventually(() => b.runner.runs.size === 0, 'both runs to be over')
  await b.runner.close()
  const past = new Date(Date.now() - 8 * 24 * 60 * 60 * 1000)
  utimesSync(join(b.home.work, old.id), past, past)
  b.start()
  await eventually(() => !existsSync(join(b.home.work, old.id)), 'the old folder to go')
  assert.ok(existsSync(join(b.home.work, fresh.id)))
  assert.ok(run(b.folder, 'rev-parse', 'legan/wo-1-attempt-1'), 'its commit stays')
})

test('a held build folder stays in place through either name of a link', UNIX, async t => {
  const { home } = linkedHome(t, 'inside')
  const claim = await claimFolder({ repository: 'app', key: 'WO-1' }, { id: buildId(1), home, repo: { install: 'true' }, signal: new AbortController().signal, log: assert.fail })
  mkdirSync(claim.kept)
  const work = legan(realpathSync(home.home)).work
  await forgetOld(work, [], { olderThanMs: 0, now: Date.now() + DAY_MS, log: () => {} })
  assert.ok(existsSync(claim.dir) && existsSync(claim.kept))
  await claim.release()
})

test('the Linux sandbox gives a command the home it mounts through a link', { skip: process.platform !== 'linux' }, t => {
  const { root } = linkedHome(t, 'home')
  const box = contained('true', { folder: root, temp: root, ownHome: root })
  assert.equal(box.env.HOME, join(root, 'person'))
})

test('the runner clears only its own old entries from the work folder', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'legan-tidy-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const work = join(dir, 'work')
  const hash = 'a1b2c3d4e5'.repeat(4)
  const running = buildId(9)
  const own = [buildId(1), `${buildId(1)}-2`, `${buildId(1)}-before`, `${buildId(1)}-before-2`, `order-${hash.slice(0, 20)}`, `kept-${hash.slice(0, 20)}`, `packages-${hash.slice(0, 20)}-${hash.slice(0, 32)}`, `shared-packages-${hash.slice(0, 20)}-making-${hash.slice(0, 12)}`]
  const note = `tried-${hash.slice(0, 32)}.json`
  const kept = [running, `${running}-2`]
  const folders = ['letters', 'run', 'run_0001', `${buildId(1)}-notes`, `my-${buildId(1)}`, 'order-of-service', `order-${hash.slice(0, 21)}`, 'kept-letters', 'tried-recipes', 'packages-letters', `packages-${hash.slice(0, 20)}`]
  const files = ['list.txt', 'tried-it.json', `${note}.txt`, `my-${note}`]
  for (const name of [...own, ...kept, ...folders]) put(join(work, name), { 'deep/file.txt': name })
  put(work, Object.fromEntries([note, ...files].map(name => [name, name])))
  put(join(dir, 'elsewhere'), { 'file.txt': 'x' })
  symlinkSync(join(dir, 'elsewhere'), join(work, 'link'), 'junction')
  symlinkSync(join(dir, 'gone'), join(work, 'loose-link'), 'junction')
  const { dir: place, release } = await claimFolder({ repository: 'app', key: 'WO-1' }, { id: buildId(8), home: { work }, repo: { install: 'true' }, signal: new AbortController().signal, log: assert.fail })
  const held = basename(place)
  const said = []
  const tidy = now => forgetOld(work, [running], { olderThanMs: 7 * DAY_MS, now, log: line => said.push(line) })
  await tidy(Date.now() + 6 * DAY_MS)
  assert.deepEqual([readdirSync(work).length, said], [own.length + kept.length + folders.length + files.length + 4, []])
  await tidy(Date.now() + 8 * DAY_MS)
  assert.deepEqual(readdirSync(work).sort(), [held, ...kept, ...folders, ...files, 'link', 'loose-link'].sort())
  for (const name of [...kept, ...folders]) assert.equal(readFileSync(join(work, name, 'deep/file.txt'), 'utf8'), name)
  assert.equal(readFileSync(join(work, 'link', 'file.txt'), 'utf8'), 'x')
  assert.deepEqual(said.sort(), [...own, note].map(name => `Removed the old build folder ${name}.`).sort())
  await release()
  await tidy(Date.now() + 8 * DAY_MS)
  assert.ok(!existsSync(place), 'it goes once no build holds it')
})

test('the arguments hold Claude Code to its folder and leave the person’s own settings out', UNIX, async () => {
  const settings = args => JSON.parse(args[args.indexOf('--settings') + 1])
  const edit = buildArgs({ agent: 'claude', model: 'haiku' })
  assert.equal(edit[edit.indexOf('--tools') + 1], 'Read,Write,Edit,Glob,Grep,TodoWrite')
  assert.ok(!edit.includes('--allowedTools') && !edit.includes('--resume'))
  assert.equal(edit[edit.indexOf('--setting-sources') + 1], '')
  assert.ok(edit.includes('--strict-mcp-config'))
  assert.deepEqual(settings(edit).permissions.blockWritesOutsideWorkingDirectories, true)
  assert.deepEqual(settings(edit).permissions.deny, ['WebFetch(domain:*)'])
  assert.equal(settings(edit).sandbox, undefined)
  const { sandbox } = settings(buildArgs({ agent: 'claude', model: 'haiku', commands: true, reads: ['/opt/tool'], folder: '/work/code' }))
  assert.deepEqual(sandbox.filesystem.allowRead, ['/opt/tool', '/work/code'])
  assert.deepEqual([sandbox.enabled, sandbox.failIfUnavailable, sandbox.allowUnsandboxedCommands, sandbox.network.strictAllowlist], [true, true, false, true])
  assert.equal(buildEnv('claude', { CLAUDE_CODE_SAFE_MODE: '0', GIT_DIR: '/x' }).CLAUDE_CODE_SAFE_MODE, '1')
  assert.equal(buildEnv('claude', { GIT_DIR: '/x' }).GIT_DIR, undefined)
  assert.equal(buildEnv('claude', {}).CLAUDE_CODE_ENABLE_FINE_GRAINED_TOOL_STREAMING, '1')

  const codex = buildArgs({ agent: 'codex', model: null, commands: true })
  assert.ok(!codex.includes('--sandbox'), 'an older sandbox setting would switch the profile off')
  assert.ok(!codex.some(arg => /":root"|"~"/.test(arg)), 'the profile opens neither the whole disk nor the home folder')
  assert.ok(codex.includes('permissions.legan_build.network.enabled=false'))
  for (const wanted of ['--ignore-user-config', 'features.apps=false', 'web_search="disabled"', 'features.browser_use=false', 'features.browser_use_external=false']) assert.ok(codex.includes(wanted), wanted)
  assert.throws(() => buildArgs({ agent: 'codex', model: null }), { reason: 'sandbox_unavailable' })

  assert.equal((await buildProblem({ agent: 'claude', version: '2.1.340', commands: false })).reason, 'agent_outdated')
  assert.equal((await buildProblem({ agent: 'codex', version: '0.177.3', commands: false })).reason, 'sandbox_unavailable')
})

test('a Codex build doesn’t use the settings a repository brings', UNIX, async t => {
  const dir = mkdtempSync(join(tmpdir(), 'legan-codex-build-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const codex = join(dir, 'codex')
  writeFileSync(codex, `#!${process.execPath}\nprocess.stdin.resume().on('end', () => console.log(JSON.stringify(process.argv.slice(2))))\n`, { mode: 0o755 })
  mkdirSync(join(dir, 'code'))
  symlinkSync(join(dir, 'code'), join(dir, 'link'))
  const lines = []
  const start = localAgent({ commands: { codex }, sandboxed: true, killGraceMs: 1000, onKept() {} })
  const { code } = await start({ agent: 'codex', model: null, prompt: 'Go.', cwd: join(dir, 'link'), signal: AbortSignal.timeout(20_000), onLine: line => lines.push(line), onStderr() {} })
  assert.equal(code, 0)
  const args = JSON.parse(lines[0])
  assert.deepEqual(args.filter(arg => arg.startsWith('projects=')), [`projects={${JSON.stringify(realpathSync(join(dir, 'code')))}={"trust_level"="untrusted"}}`])
})

test('commands and checks see the variables on Legan’s list and the ones the owner named, and no others', UNIX, async t => {
  const planted = { JAVA_HOME: '/opt/java', LC_ALL: 'C.UTF-8', SHOP_HOST: 'db.test', SHOP_REGION: 'eu', SHOP_TOKEN: 'planted', 'BASH_FUNC_x%%': '() { :; }' }
  const before = { ...process.env }
  t.after(() => { for (const name of Object.keys(planted)) if (Object.hasOwn(before, name)) process.env[name] = before[name]; else delete process.env[name] })
  Object.assign(process.env, planted)
  const seen = env => Object.keys(planted).filter(name => name in env)
  const open = ['JAVA_HOME', 'LC_ALL', 'SHOP_HOST']

  const places = []
  const b = await builder(t, { install: 'true', checks: ['true'], sandbox: { ...plainly, contained: (command, place) => { places.push(place); return plainly.contained(command, place) } } })
  b.home.writeRepos(b.home.readRepos().map(repo => ({ ...repo, env: ['SHOP_HOST'] })))
  const task = b.order(`fs.writeFileSync(${JSON.stringify(join(b.dir, 'args.json'))}, JSON.stringify(process.argv)); fs.writeFileSync(${JSON.stringify(join(b.dir, 'env.json'))}, JSON.stringify(Object.keys(process.env))); ${FIX}`)
  const done = await b.last(task)
  assert.equal(done.type, 'done', done.error)
  assert.deepEqual(places.filter(({ online }) => online !== undefined).map(({ names, online }) => [names, online]), [[['SHOP_HOST'], true], [['SHOP_HOST'], false]])
  const place = { folder: b.dir, temp: b.dir, ownHome: b.dir }
  for (const online of [true, false]) assert.deepEqual(seen(contained('true', { ...place, online, names: ['SHOP_HOST'] }).env), open)
  assert.deepEqual(seen(contained('true', place).env), ['JAVA_HOME', 'LC_ALL'])

  const kept = name => JSON.parse(readFileSync(join(b.dir, name), 'utf8'))
  const args = kept('args.json')
  const hidden = JSON.parse(args[args.indexOf('--settings') + 1]).sandbox.credentials.envVars.map(({ name }) => name)
  assert.deepEqual(['JAVA_HOME', 'LC_ALL', 'SHOP_HOST', 'SHOP_REGION', 'SHOP_TOKEN', 'PATH', 'HOME'].filter(name => hidden.includes(name)), ['SHOP_REGION', 'SHOP_TOKEN'])
  assert.deepEqual(kept('env.json').filter(name => name.startsWith('CLAUDE_') && !hidden.includes(name)), [], 'what Legan adds for the agent is not for its commands')
  assert.ok(!hidden.some(name => name.includes('%')) && !kept('env.json').includes('BASH_FUNC_x%%'))

  const codex = buildArgs({ agent: 'codex', model: null, commands: true, names: ['SHOP_HOST'] })
  const only = JSON.parse(codex.find(arg => arg.startsWith('shell_environment_policy.include_only=')).split('=')[1])
  assert.deepEqual(Object.keys(planted).filter(name => only.includes(name)), open)
  assert.ok(only.includes('GIT_CONFIG_GLOBAL'), 'Git gets the setting that replaces the person’s own')
})

test('a build needs a sign-in that works without the person’s own settings, and says so before anything is installed', UNIX, async t => {
  const b = await builder(t, { install: 'touch ../installed' })
  const done = await b.last(b.order(FIX))
  assert.equal(done.type, 'done', done.error)
  process.env.LEGAN_FAKE_SETTINGS_ONLY = '1'
  t.after(() => { delete process.env.LEGAN_FAKE_SETTINGS_ONLY })
  const order = b.order(FIX, { attempt: 2 })
  const failed = await b.last(order)
  assert.deepEqual([failed.type, failed.reason], ['failed', 'agent_signed_out'])
  assert.match(failed.error, /^Claude Code isn't signed in for builds on this computer\. .*account login claude$/)
  assert.ok(!existsSync(join(b.home.work, order.id, 'code')), 'no copy was made')
})

test('added, deleted, renamed and binary files are all listed', () => {
  assert.deepEqual(parseChanges('A\0a\tb.txt\0', '1\t0\ta\tb.txt\0'), [{ path: 'a\tb.txt', change: 'added', added: 1, removed: 0 }])
  assert.deepEqual(parseChanges('A\0a b.txt\0D\0old\0R090\0from\0to\0M\0logo.png\0', '3\t0\ta b.txt\x000\t2\told\x001\t1\t\0from\0to\0-\t-\tlogo.png\0'), [
    { path: 'a b.txt', change: 'added', added: 3, removed: 0 }, { path: 'old', change: 'deleted', added: 0, removed: 2 },
    { path: 'to', from: 'from', change: 'renamed', added: 1, removed: 1 }, { path: 'logo.png', change: 'modified', added: null, removed: null },
  ])
})

test('each computer without a sandbox is told the steps for its own case', () => {
  const steps = state => linuxFix({ missing: false, restricted: true, strict: false, apt: true, ...state })
  const [profile, reload] = steps({})
  assert.match(profile, /profile bwrap \/usr\/bin\/bwrap flags=\(unconfined\)/)
  assert.equal(reload, 'sudo systemctl reload apparmor')
  assert.deepEqual(steps({ missing: true }), ['sudo apt-get install -y bubblewrap socat', profile, reload])
  assert.deepEqual(steps({ strict: true }).slice(0, 2), ['sudo ln -sf /etc/apparmor.d/bwrap-userns-restrict /etc/apparmor.d/disable/', 'sudo apparmor_parser -R /etc/apparmor.d/bwrap-userns-restrict'])
  assert.deepEqual(steps({ missing: true, restricted: false }), ['sudo apt-get install -y bubblewrap socat'])
  assert.match(steps({ missing: true, restricted: false, apt: false })[0], /package manager/)
})

const STRICT = '/etc/apparmor.d/bwrap-userns-restrict'
const STOPPED = { restricted: true, starts: false, bwrap: '/usr/bin/bwrap', installed: true, strict: false, shipped: false, off: false, apt: true }
const codexSteps = state => codexFix({ ...STOPPED, ...state })

test('when only Codex is stopped, the steps load Ubuntu’s own rule and install only what is missing', () => {
  const copy = `sudo install -m 0644 /usr/share/apparmor/extra-profiles/bwrap-userns-restrict ${STRICT}`
  const load = `sudo apparmor_parser -r ${STRICT}`
  assert.deepEqual(codexSteps({}).fix, ['sudo apt-get install -y apparmor-profiles', copy, load])
  assert.deepEqual(codexSteps({ bwrap: null, installed: false }).fix, ['sudo apt-get install -y bubblewrap apparmor-profiles', copy, load])
  assert.deepEqual(codexSteps({ shipped: true }).fix, [copy, load])
  assert.deepEqual(codexSteps({ bwrap: null, installed: false, strict: true }).fix, ['sudo apt-get install -y bubblewrap', load])
  assert.match(codexSteps({ bwrap: null, installed: false }).change, /^The commands below change this computer: they install bubblewrap and apparmor-profiles from Ubuntu, and load Ubuntu’s own rule/)
  for (const state of [{}, { strict: true }, { shipped: true }, { bwrap: null, installed: false }]) assert.doesNotMatch(codexSteps(state).fix.join(), /unconfined|socat/)
  assert.deepEqual(codexSteps({ apt: false }).fix, ['https://learn.chatgpt.com/docs/sandboxing'])
})

test('Ubuntu’s rule counts as switched off only where its entry is seen', () => {
  const refused = () => { throw Object.assign(new Error('made up'), { code: 'EACCES' }) }
  assert.deepEqual([() => ({}), () => undefined, refused].map(look => switchedOff(look)), [true, false, false])
})

test('no steps for Codex are shown where Ubuntu doesn’t stop it, or where they couldn’t help', () => {
  assert.equal(codexSteps({ starts: true }), null)
  assert.equal(codexSteps({ restricted: false }), null)
  assert.equal(codexSteps({ restricted: false, bwrap: null, installed: false }), null)
  const { change, fix } = codexSteps({ bwrap: '/opt/tools/bin/bwrap', installed: false })
  assert.deepEqual(fix, [])
  assert.match(change, /here that is \/opt\/tools\/bin\/bwrap\. .* put \/usr\/bin before \/opt\/tools\/bin in the PATH\.$/)
})

test('the error of a failed run says to run status, and status says which bwrap comes first', () => {
  const state = codexSteps({ bwrap: '/opt/tools/bin/bwrap', installed: false })
  assert.equal(told(state), `Ubuntu stops Codex’s safety sandbox from starting. Run ${anywhere(process.platform)} status on it to see how to fix that.`)
  assert.match(state.change, /\/opt\/tools\/bin\/bwrap/)
  assert.doesNotMatch(told(codexSteps({})), /\/etc|\/usr/)
})

test('a rule that was switched off is switched on again before it is loaded', () => {
  assert.deepEqual(codexSteps({ strict: true, off: true }).fix, ['sudo rm /etc/apparmor.d/disable/bwrap-userns-restrict', `sudo apparmor_parser -r ${STRICT}`])
  assert.doesNotMatch(codexSteps({ strict: true }).fix.join(), /disable/)
})

test('a repository that is added later replaces the rule that Codex alone needed', () => {
  const loaded = codexSteps({}).fix.at(-1).split(' ').at(-1)
  const [disable, unload, profile] = linuxFix({ missing: false, restricted: true, strict: true, apt: true })
  assert.deepEqual([disable, unload], [`sudo ln -sf ${loaded} /etc/apparmor.d/disable/`, `sudo apparmor_parser -R ${loaded}`])
  assert.match(profile, /profile bwrap \/usr\/bin\/bwrap flags=\(unconfined\)/)
})

test('every first poll carries the repositories and what a build can do here, also when a restart finds the checks slow', UNIX, async t => {
  const b = await builder(t)
  const first = async () => {
    const machine = b.backend.machines.get(b.config.machineId)
    machine.polls = 0
    await b.backend.until(() => machine.polls > 0, 5000, 'the first poll')
    return [machine.polls, machine.repos?.map(({ key }) => key), machine.runsCommands]
  }
  assert.deepEqual(await first(), [1, [b.key], true])
  await b.runner.close()
  b.start({ sandbox: { ...editOnly, problem: () => new Promise(() => {}) } })
  assert.deepEqual(await first(), [1, [b.key], true])
})

test('an update waits for the agent, then for the checks, and goes ahead right after the build', UNIX, async t => {
  const b = await builder(t, { checks: ['while [ ! -e ../go ]; do sleep 0.05; done'] })
  const task = b.order(`fs.writeFileSync('../started', ''); const go = () => fs.existsSync('../agent') ? (() => { ${FIX} })() : setTimeout(go, 20); go()`)
  const at = name => join(b.home.work, task.id, name)
  await eventually(() => existsSync(at('started')), 'the agent')
  const update = await offerUpdate(t, b)
  assert.ok(await update.waitsFor(/\(running\)/), 'the agent keeps its runner')
  writeFileSync(at('agent'), '')
  assert.ok(await update.waitsFor(/\(uploading\)/), 'the checks keep their runner')
  writeFileSync(at('go'), '')
  await update.switched()
  b.start()
  assert.equal((await b.last(task)).evidence.checks[0].status, 'passed', 'the result arrives, from this runner or the next')
})

test('an update waits until the agent of a lost build has really ended', UNIX, async t => {
  const b = await builder(t, { killGraceMs: 1500 })
  const task = b.order("for (const s of ['SIGINT', 'SIGTERM']) process.on(s, () => {}); fs.writeFileSync('../agent.pid', String(process.pid)); wait()")
  const file = join(b.home.work, task.id, 'agent.pid')
  await eventually(() => hasPid(file), 'the agent')
  const pid = pidIn(file)
  const update = await offerUpdate(t, b)
  b.backend.loseLease(task.id)
  assert.ok(await update.waitsFor(/\(ending\)/))
  await update.switched()
  assert.equal(alive(pid), false)
})

test('the agent of a build gets the same Claude Code settings in its environment as a document run', UNIX, async t => {
  const b = await builder(t)
  const task = b.order(`fs.writeFileSync('../env.json', JSON.stringify([process.env.CLAUDE_CODE_SAFE_MODE, process.env.CLAUDE_CODE_ENABLE_FINE_GRAINED_TOOL_STREAMING])); ${FIX}`)
  await b.last(task)
  assert.deepEqual(JSON.parse(readFileSync(join(b.home.work, task.id, 'env.json'), 'utf8')), ['1', '1'])
})

test('the first start after an update polls within seconds, though it does not know yet what a build can do here', async t => {
  const { backend, config, start } = await setup(t)
  start({ sandbox: { problem: () => new Promise(() => {}) } })
  await backend.until(() => backend.machines.get(config.machineId).polls > 0, 8000, 'the first poll')
  const machine = backend.machines.get(config.machineId)
  assert.deepEqual([machine.repos, machine.runsCommands], [[], undefined])
})
