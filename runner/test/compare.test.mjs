import './made-up-homes.mjs'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { chmodSync, existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { compareResults, sendable } from '../compare.mjs'
import { newestOnRemote } from '../newest.mjs'
import { FIX, SLOW_BUILD, UNIX, builder, plainly } from './builder.mjs'
import { commit, repository, run } from './git-fixture.mjs'
import { eventually } from './harness.mjs'
import { REMOVE } from './remove.mjs'

const KEY = `ghp_${'a'.repeat(36)}`
const files = { 'src/sum.js': 'export const sum = (a, b) => a - b\n', [`config/${KEY}.txt`]: 'start\n' }
const change = (file, text) => `fs.writeFileSync(${JSON.stringify(file)}, ${JSON.stringify(text)}); done('Changed.')`

async function comparing(t, options = {}) {
  const ran = []
  const contained = (...args) => { ran.push(args[0]); return plainly.contained(...args) }
  const b = await builder(t, { files, sandbox: { ...plainly, contained }, ...options })
  const built = async (n, prompt) => {
    const { evidence } = await b.last(b.order(prompt, { order: `wo${n}`, key: `WO-${n}` }, { folder: `wo-${n}` }), SLOW_BUILD)
    return { order: `wo${n}`, key: `WO-${n}`, attempt: 1, commit: evidence.head }
  }
  const push = changes => {
    const pushed = commit(b.folder, changes, 'Merged')
    run(b.folder, 'push', '-q', 'origin', 'main')
    return pushed
  }
  const ask = (results, more = {}) => b.order(FIX, { action: 'compare', order: null, key: null, attempt: null, results, quiet: true, ...more }, { folder: 'fits-1' })
  const compared = async results => (await b.last(ask(results))).compared?.results.map(one => one.fits)
  return { ...b, ran, built, push, ask, compared }
}

test('the results that wait are compared with what reached the default branch since, and nothing of theirs runs', UNIX, async t => {
  const b = await comparing(t, { checks: ['echo checked'] })
  const results = [await b.built(1, change('src/sum.js', 'ours\n')), await b.built(2, change('src/other.js', 'x\n')), await b.built(3, change(`config/${KEY}.txt`, 'ours\n'))]
  const pushed = b.push({ 'src/sum.js': 'theirs\n', [`config/${KEY}.txt`]: 'theirs\n' })
  const known = () => [run(b.folder, 'for-each-ref'), run(b.folder, 'status', '--porcelain'), existsSync(join(b.folder, '.git/FETCH_HEAD'))]
  const before = known()
  b.ran.length = 0
  const task = b.ask(results)
  const end = await b.last(task)
  assert.equal(end.type, 'done', end.error)
  const at = { branch: 'main', commit: pushed }
  assert.deepEqual(end.compared.results, [
    { key: 'WO-1', attempt: 1, commit: results[0].commit, fits: { ...at, answer: 'no', files: ['src/sum.js'] } },
    { key: 'WO-2', attempt: 1, commit: results[1].commit, fits: { ...at, answer: 'yes' } },
    { key: 'WO-3', attempt: 1, commit: results[2].commit, fits: { ...at, answer: 'no', files: ['config/[redacted].txt'] } },
  ])
  assert.deepEqual([b.ran, known()], [[], before])
  assert.deepEqual(b.backend.events(task.id).map(event => event.type), ['done'])
})

test('results are compared with each other, also when the default branch can’t be read, and a commit that is gone is said for its pairs', UNIX, async t => {
  const b = await comparing(t, { compareFetchMs: 300 })
  const [one, two, three] = [await b.built(1, change('src/sum.js', 'ours\n')), await b.built(2, change('src/sum.js', 'theirs\n')), await b.built(3, change('src/other.js', 'x\n'))]
  const gone = { ...three, key: 'WO-4', commit: 'd'.repeat(40) }
  const pairs = [[{ key: 'WO-2', answer: 'no', files: ['src/sum.js'] }, { key: 'WO-3', answer: 'yes' }, { key: 'WO-4', answer: 'unknown', why: 'gone' }], undefined, [{ key: 'WO-2', answer: 'yes' }], [{ key: 'WO-2', answer: 'unknown', why: 'gone' }]]
  const results = [{ ...one, with: ['WO-2', 'WO-3', 'WO-4'] }, two, { ...three, with: ['WO-2'] }, { ...gone, with: ['WO-2'] }]
  b.ran.length = 0
  const others = async () => (await b.last(b.ask(results))).compared.results.map(found => found.others)
  assert.deepEqual(await others(), pairs)
  run(b.folder, 'config', 'remote.origin.uploadpack', 'exec sleep 5; :')
  assert.deepEqual([await others(), b.ran], [pairs, []])
})

test('a commit that Legan did not build here is said to be gone, and the others still get their answer', UNIX, async t => {
  const b = await comparing(t)
  const mine = await b.built(1, change('src/other.js', 'x\n'))
  const own = commit(b.folder, { 'notes.txt': 'of the person\n' }, 'Not pushed')
  const fits = await b.compared([{ ...mine, key: 'WO-8', commit: own }, { ...mine, key: 'WO-9', commit: 'd'.repeat(40) }, mine])
  assert.deepEqual(fits, [{ branch: 'main', answer: 'unknown', why: 'gone' }, { branch: 'main', answer: 'unknown', why: 'gone' }, { branch: 'main', commit: b.first, answer: 'yes' }])
})

function shallow(dir, name, files) {
  const { bare, folder: source, key } = repository(dir, `${name}-source`, files)
  commit(source, { 'src/later.js': 'x\n' })
  run(source, 'push', '-q', 'origin', 'main')
  const folder = join(dir, name)
  const url = `https://${key}.git`
  run(dir, 'clone', '-q', '--depth', '1', `file://${bare}`, folder)
  for (const [setting, value] of [['user.name', 'An'], ['user.email', 'an@kestrel.example'], ['commit.gpgsign', 'false'], [`url.file://${bare}.insteadOf`, url]]) run(folder, 'config', setting, value)
  run(folder, 'remote', 'set-url', 'origin', url)
  return { bare, folder, source, key, first: run(folder, 'rev-parse', 'HEAD') }
}

test('in a shallow clone of one commit the results are compared with what was merged since, and the clone stays shallow', UNIX, async t => {
  const b = await comparing(t, { sourceIn: shallow })
  const results = [await b.built(1, change('src/sum.js', 'ours\n')), await b.built(2, change('src/other.js', 'x\n'))]
  const pushed = commit(b.source, { 'src/sum.js': 'theirs\n' }, 'Merged')
  run(b.source, 'push', '-q', 'origin', 'main')
  const at = { branch: 'main', commit: pushed }
  assert.deepEqual(await b.compared(results), [{ ...at, answer: 'no', files: ['src/sum.js'] }, { ...at, answer: 'yes' }])
  assert.equal(run(b.folder, 'rev-parse', '--is-shallow-repository'), 'true')
  assert.equal(run(b.folder, 'rev-list', '--count', 'main'), '1')
})

test('while a comparison waits for a remote that doesn’t answer, a build of the same repository starts and ends', UNIX, async t => {
  const b = await comparing(t, { compareFetchMs: 60_000 })
  const mine = await b.built(1, change('src/other.js', 'x\n'))
  const [waits, helper] = [join(b.dir, 'waits'), join(b.dir, 'upload-pack')]
  writeFileSync(helper, `#!/bin/sh\nif mkdir ${JSON.stringify(waits)} 2>/dev/null; then exec sleep 60; fi\nexec git-upload-pack "$@"\n`)
  chmodSync(helper, 0o755)
  run(b.folder, 'config', 'remote.origin.uploadpack', helper)
  const task = b.ask([mine])
  await eventually(() => existsSync(waits), 'the comparison asks the remote', SLOW_BUILD)
  assert.equal((await b.last(b.order(FIX, { order: 'wo2', key: 'WO-2' }, { folder: 'wo-2' }), SLOW_BUILD)).type, 'done')
  assert.deepEqual(b.backend.events(task.id).filter(event => event.type === 'done'), [])
})

test('a default branch that can’t be read is said for each result', UNIX, async t => {
  const b = await comparing(t, { compareFetchMs: 300 })
  const mine = await b.built(1, change('src/other.js', 'x\n'))
  run(b.folder, 'config', 'remote.origin.uploadpack', 'exec sleep 5; :')
  assert.deepEqual(await b.compared([mine, { ...mine, key: 'WO-2' }]), [1, 2].map(() => ({ branch: 'main', answer: 'unknown', why: 'not_fetched' })))
})

test('a comparison that names something else than results is refused, and so is a repository Legan may not build in', UNIX, async t => {
  const b = await comparing(t)
  const sound = { order: 'wo1', key: 'WO-1', attempt: 1, commit: b.first }
  const refused = [[], [{ ...sound, commit: 'main' }], [{ ...sound, commit: '--upload-pack=x' }], [{ ...sound, key: '../x' }], [{ ...sound, attempt: 0 }], [{ ...sound, with: ['WO-1'] }], [{ ...sound, with: ['WO-2'] }], [{ ...sound, with: 'WO-1' }], [null], Array.from({ length: 21 }, () => sound), 'WO-1']
  for (const results of refused) assert.equal((await b.last(b.ask(results))).type, 'failed', JSON.stringify(results))
  assert.equal((await b.last(b.ask([sound], { repository: 'git.example.com/acme/other' }))).reason, 'repo_missing')
})

test('190 pairs with long names fit one report', () => {
  const others = n => Array.from({ length: n }, (_, i) => ({ key: `WO-${i}`, answer: 'no', files: Array.from({ length: 5 }, (_file, f) => `${f}`.padEnd(100, '漢')) }))
  const fits = { branch: 'main', commit: 'b'.repeat(40), answer: 'no', files: Array.from({ length: 50 }, (_, f) => `${f}`.padEnd(300, '漢')) }
  const sent = sendable(Array.from({ length: 20 }, (_, n) => ({ key: `WO-${n}`, attempt: 1, commit: 'a'.repeat(40), fits, ...(n && { others: others(n) }) })))
  assert.ok(Buffer.byteLength(JSON.stringify(sent)) <= 200_000)
  for (const pair of sent.flatMap(one => one.others ?? [])) assert.deepEqual([pair.files.length > 0, pair.files.length + (pair.more ?? 0)], [true, 5])
})

test('an answer with more long names than one report holds names fewer files and counts the others', () => {
  const answer = (names, more) => ({ key: 'WO-1', attempt: 1, commit: 'a'.repeat(40), fits: { branch: 'main', commit: 'b'.repeat(40), answer: 'no', files: names, ...(more && { more }) } })
  const short = [answer(['a.ts', 'b.ts'], 3), { ...answer([]), fits: { branch: 'main', answer: 'unknown', why: 'gone' } }]
  assert.deepEqual(sendable(short), short)
  for (const letter of ['a', '漢', '\u0001']) {
    const sent = sendable(Array.from({ length: 20 }, () => answer(Array.from({ length: 50 }, (_, n) => `${n}`.padEnd(300, letter)), 4)))
    assert.ok(Buffer.byteLength(JSON.stringify(sent)) <= 200_000)
    for (const { fits } of sent) assert.deepEqual([fits.files.length > 0, fits.files[0].startsWith('0'), fits.files.length + fits.more], [true, true, 54])
  }
})

function cloned(t) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'legan-compare-test-')))
  t.after(() => rmSync(dir, REMOVE))
  const { bare, folder } = repository(dir)
  const clone = join(dir, 'clone')
  run(dir, 'clone', '-q', `file://${bare}`, clone)
  const push = changes => {
    const pushed = commit(folder, changes)
    run(folder, 'push', '-q', 'origin', 'main')
    return pushed
  }
  return { clone, push, repo: { path: clone, remote: 'origin', defaultBranch: 'main' } }
}

test('asking for the newest commit leaves the remote branch and FETCH_HEAD of the person as they were', UNIX, async t => {
  const { clone, push, repo } = cloned(t)
  push({ 'a.txt': '1\n' })
  run(clone, 'fetch', '-q')
  const known = () => [run(clone, 'rev-parse', 'refs/remotes/origin/main'), readFileSync(join(clone, '.git/FETCH_HEAD'), 'utf8')]
  const before = known()
  const pushed = push({ 'a.txt': '2\n' })
  assert.equal(await newestOnRemote(repo, { signal: t.signal, ms: 30_000 }), pushed)
  assert.equal(run(clone, 'cat-file', '-t', pushed), 'commit')
  assert.deepEqual(known(), before)
})

test('when Git can’t list what was built here, no commit is said to be gone', UNIX, async t => {
  const { clone, repo } = cloned(t)
  const main = run(clone, 'rev-parse', 'HEAD')
  const [bin, path] = [mkdtempSync(join(clone, '../bin-')), process.env.PATH]
  const git = execFileSync('/bin/sh', ['-c', 'command -v git'], { encoding: 'utf8' }).trim()
  writeFileSync(join(bin, 'git'), `#!/bin/sh\ncase " $* " in *" for-each-ref "*) exit 1;; esac\nexec ${JSON.stringify(git)} "$@"\n`)
  chmodSync(join(bin, 'git'), 0o755)
  process.env.PATH = `${bin}:${path}`
  t.after(() => { process.env.PATH = path })
  const { compared } = await compareResults({ results: [{ key: 'WO-1', attempt: 1, commit: main }] }, { repo, signal: t.signal, log() {} })
  assert.deepEqual(compared.results[0].fits, { branch: 'main', commit: main, answer: 'unknown', why: 'failed' })
})

const LOCKED = [['a full clone', []], ['a shallow clone', ['--depth', '1']], ['a shallow clone of two commits', ['--depth', '2']]]
for (const [what, depth] of LOCKED) {
  test(`the newest commit arrives in ${what} while its locks are taken, and no branch there moves`, UNIX, async t => {
    const dir = realpathSync(mkdtempSync(join(tmpdir(), 'legan-compare-test-')))
    t.after(() => rmSync(dir, REMOVE))
    const { bare, folder } = repository(dir)
    commit(folder, { 'a.txt': '1\n' })
    run(folder, 'push', '-q', 'origin', 'main')
    const clone = join(dir, 'clone')
    run(dir, 'clone', '-q', ...depth, `file://${bare}`, clone)
    const pushed = commit(folder, { 'a.txt': '2\n' })
    run(folder, 'push', '-q', 'origin', 'main')
    const before = run(clone, 'for-each-ref')
    for (const lock of ['shallow.lock', 'refs/remotes/origin/main.lock']) writeFileSync(join(clone, '.git', lock), '')
    const repo = { path: clone, remote: 'origin', defaultBranch: 'main' }
    for (let i = 0; i < 2; i++) assert.equal(await newestOnRemote(repo, { signal: t.signal, ms: 30_000 }), pushed)
    assert.equal(run(clone, 'cat-file', '-t', pushed), 'commit')
    assert.equal(run(clone, 'for-each-ref'), before)
    await assert.rejects(newestOnRemote({ ...repo, defaultBranch: 'mai' }, { signal: t.signal, ms: 30_000 }))
  })
}
