import './made-up-homes.mjs'
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'
import test from 'node:test'
import { pathToFileURL } from 'node:url'
import { conflictTree } from '../conflicts.mjs'
import { trialMerges } from '../fits.mjs'
import { redact } from '../redact.mjs'
import { put, repository, run } from './git-fixture.mjs'

const UNIX = process.platform !== 'win32'
const LINES = '1\n2\n3\n4\n5\n6\n7\n8\n9\n'
const changed = (line, to) => LINES.replace(`${line}\n`, `${to}\n`)

function sandbox(t) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'legan-fits-test-')))
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }))
  const temp = join(dir, 'temp')
  mkdirSync(temp)
  return { dir, temp }
}

function given(folder, args, input) {
  return execFileSync('git', args, { cwd: folder, input, env: { ...process.env, GIT_CONFIG_NOSYSTEM: '1' }, stdio: ['pipe', 'pipe', 'pipe'] }).toString().trim()
}

function treeOf(folder, files) {
  const entries = Object.entries(files).map(([name, content]) => {
    if (content.submodule) return [`160000 commit ${content.submodule}`, name]
    if (typeof content === 'string' || Buffer.isBuffer(content)) return [`100644 blob ${given(folder, ['hash-object', '-w', '--stdin'], content)}`, name]
    return [`040000 tree ${treeOf(folder, content)}`, name]
  })
  return given(folder, ['mktree', '--missing', '-z'], Buffer.concat(entries.map(([kind, name]) => Buffer.concat([Buffer.from(`${kind}\t`), Buffer.from(name, 'latin1'), Buffer.from([0])]))))
}

function save(folder, files, ...parents) {
  return run(folder, 'commit-tree', '-m', 'Change', ...parents.flatMap(parent => ['-p', parent]), treeOf(folder, files))
}

function project(t) {
  const { dir, temp } = sandbox(t)
  const repo = repository(dir)
  const ask = (result, against, options) => trialMerges(repo.folder, { result, against: Object.entries(against).map(([name, commit]) => ({ name, commit })), temp, ...options })
  const pair = async (base, one, two) => {
    const start = save(repo.folder, base)
    const [answer] = await ask(save(repo.folder, one, start), { other: save(repo.folder, two, start) })
    return answer
  }
  return { ...repo, dir, temp, ask, pair }
}

function everything(folder) {
  return Object.fromEntries(readdirSync(folder, { recursive: true, withFileTypes: true }).filter(entry => !entry.isDirectory()).map(entry => {
    const path = join(entry.parentPath, entry.name)
    return [path, createHash('sha256').update(readFileSync(path)).digest('hex')]
  }).sort())
}

function marker(dir) {
  const mark = join(dir, 'started')
  const script = join(dir, 'mark.mjs')
  writeFileSync(script, `import { appendFileSync } from 'node:fs'\nappendFileSync(${JSON.stringify(mark)}, process.argv[2] + '\\n')\nprocess.exit(1)\n`)
  const quoted = path => `"${path.replaceAll('\\', '/')}"`
  return { command: name => `${quoted(process.execPath)} ${quoted(script)} ${name}`, started: () => existsSync(mark) ? readFileSync(mark, 'utf8') : '' }
}

function livingIn(t, home) {
  const own = { HOME: process.env.HOME, USERPROFILE: process.env.USERPROFILE, XDG_CONFIG_HOME: process.env.XDG_CONFIG_HOME, GIT_CONFIG_GLOBAL: process.env.GIT_CONFIG_GLOBAL }
  const set = env => { for (const [key, value] of Object.entries(env)) if (value === undefined) delete process.env[key]; else process.env[key] = value }
  t.after(() => set(own))
  set({ HOME: home, USERPROFILE: home, XDG_CONFIG_HOME: join(home, '.config'), GIT_CONFIG_GLOBAL: undefined })
}

test('two results that change the same lines collide, and the file is named', async t => {
  const { pair } = project(t)
  assert.deepEqual(await pair({ src: { 'a.js': LINES }, 'b.js': 'b\n' }, { src: { 'a.js': changed(5, 'one') }, 'b.js': 'b\n' }, { src: { 'a.js': changed(5, 'two') }, 'b.js': 'b\n' }), { name: 'other', fits: false, files: ['src/a.js'] })
})

test('results that change different files, or lines far apart, fit, and each answer keeps its name and place', async t => {
  const { folder, ask } = project(t)
  const start = save(folder, { a: LINES, b: 'b\n' })
  const result = save(folder, { a: changed(1, 'one'), b: 'b\n' }, start)
  assert.deepEqual(await ask(result, {
    main: start, far: save(folder, { a: changed(9, 'nine'), b: 'b\n' }, start), near: save(folder, { a: changed(1, 'two'), b: 'b\n' }, start), file: save(folder, { a: LINES, b: 'new\n' }, start), itself: result,
  }), [{ name: 'main', fits: true }, { name: 'far', fits: true }, { name: 'near', fits: false, files: ['a'] }, { name: 'file', fits: true }, { name: 'itself', fits: true }])
})

test('a result that collides only since the default branch moved is found when it runs again', async t => {
  const { folder, ask } = project(t)
  const start = save(folder, { a: LINES })
  const result = save(folder, { a: changed(5, 'result') }, start)
  assert.deepEqual(await ask(result, { main: start }), [{ name: 'main', fits: true }])
  assert.deepEqual(await ask(result, { main: save(folder, { a: changed(5, 'main') }, start) }), [{ name: 'main', fits: false, files: ['a'] }])
})

test('a rename meets a change: it fits when the lines are apart and names the new path when they are not', async t => {
  const { pair } = project(t)
  assert.deepEqual(await pair({ old: LINES }, { new: LINES }, { old: changed(5, 'two') }), { name: 'other', fits: true })
  assert.deepEqual(await pair({ old: LINES }, { new: changed(5, 'one') }, { old: changed(5, 'two') }), { name: 'other', fits: false, files: ['new'] })
})

test('a file renamed two ways names every path once, in order', async t => {
  const { pair } = project(t)
  assert.deepEqual(await pair({ m: LINES }, { z: LINES }, { b: LINES }), { name: 'other', fits: false, files: ['b', 'm', 'z'] })
})

test('a deleted file meets a change, and a folder meets a file of the same name, under the path a person knows', async t => {
  const { pair } = project(t)
  assert.deepEqual(await pair({ a: LINES, k: 'k\n' }, { k: 'k\n' }, { a: changed(5, 'two'), k: 'k\n' }), { name: 'other', fits: false, files: ['a'] })
  assert.deepEqual(await pair({ a: LINES }, { a: changed(5, 'one') }, { a: { inside: 'new\n' } }), { name: 'other', fits: false, files: ['a'] })
})

test('binary files collide when both sides change them and fit when one side does', async t => {
  const { pair } = project(t)
  const bytes = n => Buffer.from([0, 1, 2, n, 0, 255])
  assert.deepEqual(await pair({ p: bytes(1) }, { p: bytes(2) }, { p: bytes(3) }), { name: 'other', fits: false, files: ['p'] })
  assert.deepEqual(await pair({ p: bytes(1), a: 'a\n' }, { p: bytes(2), a: 'a\n' }, { p: bytes(1), a: 'b\n' }), { name: 'other', fits: true })
})

test('a submodule moved on both sides collides under its path, and moved on one side it fits', async t => {
  const { pair } = project(t)
  const at = n => ({ libs: { shared: { submodule: String(n).repeat(40) } }, a: 'a\n' })
  assert.deepEqual(await pair(at(1), at(2), at(3)), { name: 'other', fits: false, files: ['libs/shared'] })
  assert.deepEqual(await pair(at(1), at(2), { ...at(1), a: 'b\n' }), { name: 'other', fits: true })
})

test('unrelated histories, a missing commit and a name in place of a commit are unknown, and the rest is still answered', async t => {
  const { folder, ask } = project(t)
  const start = save(folder, { a: LINES })
  const result = save(folder, { a: changed(5, 'one') }, start)
  const against = { unrelated: save(folder, { z: 'z\n' }), missing: 'a'.repeat(40), branch: 'main', option: '--help', nothing: undefined, main: start }
  assert.deepEqual(await ask(result, against), [
    { name: 'unrelated', unknown: 'history' },
    { name: 'missing', unknown: 'history' },
    ...['branch', 'option', 'nothing'].map(name => ({ name, unknown: 'failed' })),
    { name: 'main', fits: true },
  ])
  assert.deepEqual(await ask('b'.repeat(40), { main: start }), [{ name: 'main', unknown: 'history' }])
  assert.deepEqual(await ask('main', { main: start }), [{ name: 'main', unknown: 'failed' }])
})

test('a conflict that Git ties to no file is unknown', async t => {
  const { pair } = project(t)
  const other = 'a\nb\nc\nd\ne\nf\n'
  assert.deepEqual(await pair({ d: { a: LINES, b: other } }, { x: { a: LINES }, y: { b: other } }, { d: { a: LINES, b: other, c: 'new\n' } }), { name: 'other', unknown: 'failed' })
})

test('a folder that is no repository is unknown', async t => {
  const { temp } = sandbox(t)
  assert.deepEqual(await trialMerges(temp, { result: 'a'.repeat(40), against: [{ name: 'main', commit: 'b'.repeat(40) }], temp }), [{ name: 'main', unknown: 'failed' }])
})

test('a repository with a missing tree never reads as fitting', async t => {
  const { folder, ask } = project(t)
  const start = save(folder, { a: LINES, b: 'b\n' })
  const result = save(folder, { a: changed(5, 'one'), b: 'b\n' }, start)
  const main = save(folder, { a: LINES, b: 'c\n' }, start)
  const tree = run(folder, 'rev-parse', `${result}^{tree}`)
  rmSync(join(folder, '.git/objects', tree.slice(0, 2), tree.slice(2)), { force: true })
  assert.deepEqual(await ask(result, { main }), [{ name: 'main', unknown: 'history' }])
})

test('a partial clone is unknown where files are missing, and nothing is fetched', async t => {
  const { dir, temp, bare, folder } = project(t)
  const start = save(folder, { a: LINES })
  const [one, two] = ['one', 'two'].map(to => save(folder, { a: changed(5, to) }, start))
  for (const [name, commit] of Object.entries({ one, two })) run(folder, 'push', '-q', bare, `${commit}:refs/heads/${name}`)
  run(bare, 'config', 'uploadpack.allowFilter', 'true')
  const partial = join(dir, 'partial')
  run(dir, 'clone', '-q', '--no-checkout', '--filter=blob:none', pathToFileURL(bare).href, partial)
  const { command, started } = marker(dir)
  run(partial, 'config', 'remote.origin.uploadpack', command('fetch'))
  const before = everything(partial)
  assert.deepEqual(await trialMerges(partial, { result: one, against: [{ name: 'two', commit: two }], temp }), [{ name: 'two', unknown: 'history' }])
  assert.equal(started(), '')
  assert.deepEqual(everything(partial), before)
})

test('a shallow clone is unknown where the shared start is cut off, and answers where it is there', async t => {
  const { dir, temp, bare, folder } = project(t)
  const start = save(folder, { a: LINES })
  const [one, two] = ['one', 'two'].map(to => save(folder, { a: changed(5, to) }, start))
  const next = save(folder, { a: changed(5, 'one'), b: 'b\n' }, one)
  for (const [name, commit] of Object.entries({ next, two })) run(folder, 'push', '-q', bare, `${commit}:refs/heads/${name}`)
  const shallow = join(dir, 'shallow')
  run(dir, 'clone', '-q', '--no-checkout', '--no-single-branch', '--depth=2', pathToFileURL(bare).href, shallow)
  const ask = (result, commit) => trialMerges(shallow, { result, against: [{ name: 'other', commit }], temp })
  assert.deepEqual(await ask(next, one), [{ name: 'other', fits: true }])
  assert.deepEqual(await ask(next, two), [{ name: 'other', unknown: 'history' }])
})

test('no program that the repository or the person’s settings name is started', async t => {
  const { dir, folder, ask } = project(t)
  const { command, started } = marker(dir)
  const drivers = [
    ['merge.planted.driver', command('merge')], ['merge.default', 'planted'], ['filter.planted.clean', command('clean')], ['filter.planted.smudge', command('smudge')], ['filter.planted.process', command('process')], ['filter.planted.required', 'true'],
    ['diff.planted.command', command('diff')], ['diff.planted.textconv', command('textconv')], ['diff.external', command('external')], ['core.fsmonitor', command('fsmonitor')], ['core.pager', command('pager')], ['core.alternateRefsCommand', command('alternates')], ['merge.renormalize', 'true'],
  ]
  const attributes = '* merge=planted filter=planted diff=planted text\n'
  put(folder, { a: LINES })
  run(folder, 'add', '-A')
  run(folder, 'commit', '-qm', 'Start')
  const branches = Object.fromEntries(['one', 'two'].map(name => {
    run(folder, 'checkout', '-q', '-b', name, 'main')
    put(folder, { a: changed(5, name), '.gitattributes': attributes })
    run(folder, 'add', '-A')
    run(folder, 'commit', '-qm', name)
    return [name, run(folder, 'rev-parse', 'HEAD')]
  }))
  put(folder, { '.git/info/attributes': attributes })
  const hooks = join(folder, '.git/hooks')
  mkdirSync(hooks, { recursive: true })
  for (const hook of ['post-checkout', 'post-index-change', 'pre-merge-commit', 'reference-transaction']) {
    writeFileSync(join(hooks, hook), `#!/bin/sh\n${command(hook)}\n`)
    chmodSync(join(hooks, hook), 0o755)
  }
  const home = join(dir, 'home')
  put(home, { '.config/git/attributes': attributes, '.gitconfig': '' })
  for (const [key, value] of drivers) {
    run(folder, 'config', key, value)
    run(dir, 'config', '--file', join(home, '.gitconfig'), key, value)
  }
  livingIn(t, home)
  const before = everything(folder)
  assert.deepEqual(await ask(branches.one, { two: branches.two }), [{ name: 'two', fits: false, files: ['a'] }])
  assert.equal(started(), '')
  assert.deepEqual(everything(folder), before)
  const own = spawnSync('git', ['config', '--global', 'merge.default'], { cwd: dir, encoding: 'utf8' })
  assert.equal(own.stdout.trim(), 'planted', `plain Git reads the person’s settings ${own.stderr}`)
  mkdirSync(join(dir, 'bare'))
  given(join(dir, 'bare'), ['init', '-q'])
  assert.match(given(join(dir, 'bare'), ['check-attr', 'merge', 'a']), /planted$/, 'and the person’s attributes')
  for (const [renormalize, program] of [['true', 'process'], ['false', 'merge']]) {
    assert.throws(() => execFileSync('git', ['-c', `merge.renormalize=${renormalize}`, 'merge-tree', '--write-tree', 'one', 'two'], { cwd: folder, stdio: 'ignore' }))
    assert.ok(started().split('\n').includes(program), `plain Git starts the planted ${program}`)
  }
})

test('attributes such as merge=union or -merge do not change the answer', async t => {
  const { dir, folder, ask } = project(t)
  const answers = async attributes => {
    put(join(dir, 'home'), { '.config/git/attributes': attributes })
    put(folder, { '.gitattributes': attributes, '.git/info/attributes': attributes })
    const start = save(folder, { a: LINES, '.gitattributes': attributes })
    const [result, near, far] = [[1, 'one'], [1, 'two'], [9, 'nine']].map(([line, to]) => save(folder, { a: changed(line, to), '.gitattributes': attributes }, start))
    return ask(result, { near, far })
  }
  livingIn(t, join(dir, 'home'))
  for (const attributes of ['* merge=union\n', '* -merge\n', '* binary\n']) assert.deepEqual(await answers(attributes), [{ name: 'near', fits: false, files: ['a'] }, { name: 'far', fits: true }])
})

test('odd file names come out whole, and long ones keep their start and end', async t => {
  const { pair } = project(t)
  const latin = text => Buffer.from(text).toString('latin1')
  const names = ['a\nb', 'say "hi"\t\\', latin('Tuấn 🚀'), 'caf\xe9', `${'x'.repeat(400)}.js`, latin('🚀'.repeat(400)), ' ~ ']
  const files = to => Object.fromEntries(names.map(name => [name, changed(5, `${to} ${names.indexOf(name)}`)]))
  const { fits, files: named, more } = await pair(files('start'), files('one'), files('two'))
  assert.equal(fits, false)
  assert.equal(more, undefined)
  const [long, rockets] = [named.find(name => name.startsWith('xx')), named.find(name => name.startsWith('🚀'))]
  assert.deepEqual(new Set(named), new Set(['a\nb', 'say "hi"\t\\', 'Tuấn 🚀', 'caf\\xE9', ' ~ ', long, rockets]))
  for (const name of [long, rockets]) {
    assert.equal([...name].length, 300)
    assert.ok(name.includes('…') && name.isWellFormed())
  }
  assert.ok(long.endsWith('x.js'))
})

test('a long list is cut and says how many more there are, and only so many results are compared', async t => {
  const { folder, ask } = project(t)
  const files = to => Object.fromEntries(['a', 'b', 'c', 'd', 'e'].map(name => [name, changed(5, `${name} ${to}`)]))
  const start = save(folder, files('start'))
  const result = save(folder, files('one'), start)
  assert.deepEqual(await ask(result, { other: save(folder, files('two'), start), main: start, third: start }, { limits: { files: 2, against: 2 } }), [
    { name: 'other', fits: false, files: ['a', 'b'], more: 3 }, { name: 'main', fits: true }, { name: 'third', unknown: 'too_many' },
  ])
})

test('all names together stay within their bytes as they are sent, the rest is counted, and one name always stays', async t => {
  const { folder, ask } = project(t)
  const names = Array.from({ length: 45 }, (_, n) => `${String(n).padStart(2, '0')}\n${Buffer.from('ấ'.repeat(n % 2 ? 400 : 40)).toString('latin1')}`)
  const files = to => Object.fromEntries(names.map((name, n) => [name, changed(5, `${n} ${to}`)]))
  const start = save(folder, files('start'))
  const [result, other] = ['one', 'two'].map(to => save(folder, files(to), start))
  const answer = async limits => (await ask(result, { other }, { limits }))[0]
  const size = list => Buffer.byteLength(JSON.stringify(list))
  const all = await answer({ bytes: Infinity })
  assert.deepEqual([all.files.length, all.more], [45, undefined])
  const { files: named, more } = await answer()
  assert.deepEqual(named, all.files.slice(0, named.length))
  assert.equal(named.length + more, 45)
  assert.ok(size(named) <= 8192 && size(all.files.slice(0, named.length + 1)) > 8192, `${named.length} names, ${size(named)} bytes`)
  assert.deepEqual(await answer({ bytes: 1 }), { name: 'other', fits: false, files: all.files.slice(0, 1), more: 44 })
  assert.deepEqual((await answer({ files: 3 })).more, 42)
})

test('a key in a long path is hidden before the path is cut, wherever the cut goes through it', async t => {
  const { folder, ask } = project(t)
  const key = `ghp_${'Q7'.repeat(18)}`
  const names = [`${'x'.repeat(74)}.${key}.${'y'.repeat(400)}`, `${'x'.repeat(400)}.${key}.${'y'.repeat(180)}`]
  const files = to => ({ deep: Object.fromEntries(names.map((name, n) => [name, changed(5, `${n} ${to}`)])) })
  const start = save(folder, files('start'))
  const [{ files: named }] = await ask(save(folder, files('one'), start), { other: save(folder, files('two'), start) }, { hide: name => redact(name) })
  assert.equal(named.length, 2)
  for (const name of named) {
    assert.ok(name.includes('[redacted]') && name.includes('…') && [...name].length === 300, name)
    assert.doesNotMatch(name, /ghp|Q|7/)
  }
})

test('out of time is unknown, for one comparison and for all of them', async t => {
  const { ask, first, temp } = project(t)
  for (const limits of [{ each: 0 }, { all: 0 }]) assert.deepEqual(await ask(first, { main: first }, { limits }), [{ name: 'main', unknown: 'too_slow' }])
  assert.deepEqual(readdirSync(temp), [])
})

test('a computer’s clock that jumps ends no comparison', async t => {
  const { ask, first } = project(t)
  const day = 24 * 60 * 60 * 1000
  let jumps = 0
  t.mock.method(Date, 'now', () => day * ++jumps)
  assert.deepEqual(await ask(first, { main: first }), [{ name: 'main', fits: true }])
})

test('a Git that hangs is ended at the time limit', { skip: !UNIX && 'the stand-in for Git is a shell script' }, async t => {
  const { dir, temp, ask, first } = project(t)
  const path = process.env.PATH
  t.after(() => { process.env.PATH = path })
  put(dir, { 'slow/git': '#!/bin/sh\ncase "$*" in *--write-tree*) exec sleep 60;; esac\nPATH="${PATH#*:}"\nexec git "$@"\n' })
  chmodSync(join(dir, 'slow/git'), 0o755)
  process.env.PATH = [join(dir, 'slow'), path].join(delimiter)
  const from = Date.now()
  assert.deepEqual(await ask(first, { main: first }, { limits: { each: 200 } }), [{ name: 'main', unknown: 'too_slow' }])
  assert.ok(Date.now() - from < 30_000)
  assert.deepEqual(readdirSync(temp), [])
})

test('a comparison that is stopped ends with the reason and leaves nothing behind', async t => {
  const { ask, first, temp } = project(t)
  const stop = new AbortController()
  const reason = new Error('Stopped')
  const running = ask(first, Object.fromEntries(Array.from({ length: 40 }, (_, n) => [n, first])), { signal: stop.signal })
  const waiting = setInterval(() => { if (readdirSync(temp).length) stop.abort(reason) }, 1)
  t.after(() => clearInterval(waiting))
  await assert.rejects(running, error => error === reason)
  assert.deepEqual(readdirSync(temp), [])
  await assert.rejects(ask(first, { main: first }, { signal: stop.signal }), error => error === reason)
})

test('no comparison leaves a ref, a commit, an object, a changed file or a temporary folder behind', async t => {
  const { folder, temp, ask } = project(t)
  const start = save(folder, { a: LINES, b: LINES })
  const result = save(folder, { a: changed(1, 'one'), b: changed(5, 'one') }, start)
  const against = { fits: save(folder, { a: changed(9, 'nine'), b: LINES }, start), collides: save(folder, { a: LINES, b: changed(5, 'two') }, start), unrelated: save(folder, { z: 'z\n' }) }
  const before = everything(folder)
  for (let n = 0; n < 2; n++) assert.deepEqual((await ask(result, against)).map(({ fits }) => fits), [true, false, undefined])
  assert.deepEqual(everything(folder), before)
  assert.deepEqual(readdirSync(temp), [])
})

test('a linked work tree and a repository with longer commit ids answer the same way', async t => {
  const { dir, temp, folder, first } = project(t)
  const tree = join(dir, 'linked')
  run(folder, 'worktree', 'add', '-q', '--detach', tree, first)
  assert.deepEqual(await trialMerges(tree, { result: first, against: [{ name: 'main', commit: first }], temp }), [{ name: 'main', fits: true }])
  const long = join(dir, 'long')
  run(dir, 'init', '-q', '--object-format=sha256', long)
  run(long, 'config', 'user.name', 'Tuấn Đỗ')
  run(long, 'config', 'user.email', 'tuan@kestrel.example')
  const start = save(long, { a: LINES })
  assert.equal(start.length, 64)
  const [one, two] = ['one', 'two'].map(to => save(long, { a: changed(5, to) }, start))
  assert.deepEqual(await trialMerges(long, { result: one, against: [{ name: 'two', commit: two }], temp }), [{ name: 'two', fits: false, files: ['a'] }])
})

test('an older Git, or none, is unknown, each with its own word', { skip: !UNIX && 'the stand-in for Git is a shell script' }, async t => {
  const { dir, temp } = sandbox(t)
  const path = process.env.PATH
  t.after(() => { process.env.PATH = path })
  const ask = () => trialMerges(dir, { result: 'a'.repeat(40), against: [{ name: 'main', commit: 'b'.repeat(40) }], temp })
  process.env.PATH = join(dir, 'empty')
  assert.deepEqual(await ask(), [{ name: 'main', unknown: 'failed' }])
  put(dir, { 'old/git': '#!/bin/sh\necho "git version 2.34.1"\n' })
  chmodSync(join(dir, 'old/git'), 0o755)
  process.env.PATH = [join(dir, 'old'), path].join(delimiter)
  assert.deepEqual(await ask(), [{ name: 'main', unknown: 'git_old' }])
})

test('a Git without merge-tree --write-tree gets an actionable refusal', { skip: !UNIX }, async t => {
  const { dir, folder, first } = project(t)
  const path = process.env.PATH
  t.after(() => { process.env.PATH = path })
  put(dir, { 'old/git': '#!/bin/sh\ncase "$*" in *merge-tree*) echo "usage: git merge-tree" >&2; exit 129;; esac\nPATH="$ORIGINAL_PATH" exec git "$@"\n'.replace('$ORIGINAL_PATH', path) })
  chmodSync(join(dir, 'old/git'), 0o755)
  process.env.PATH = [join(dir, 'old'), path].join(delimiter)
  await assert.rejects(conflictTree(folder, first, first, new AbortController().signal), /Git 2\.38 or later/)
})

for (const [kind, left, right] of [
  ['deleted against modified', {}, { a: 'other' }],
  ['renamed twice', { b: LINES }, { c: LINES }],
]) test(`conflict resolution refuses ${kind}`, async t => {
  const { folder } = project(t)
  const start = save(folder, { a: LINES })
  await assert.rejects(conflictTree(folder, save(folder, left, start), save(folder, right, start), new AbortController().signal), /renames, deletions/)
})

test('a submodule conflict never picks either commit silently', async t => {
  const { folder } = project(t)
  const start = save(folder, { a: { submodule: '1'.repeat(40) } })
  const side = digit => save(folder, { a: { submodule: digit.repeat(40) } }, start)
  await assert.rejects(conflictTree(folder, side('2'), side('3'), new AbortController().signal), /submodules/)
})

for (const merge of ['-merge', 'merge=union', 'merge=my-driver', 'merge=binary']) for (const side of ['pull', 'target']) test(`effective ${merge} on the ${side} stops even a clean file before resolution`, async t => {
  const { folder } = project(t)
  const start = save(folder, { a: LINES, src: { file: LINES } })
  const branch = name => save(folder, { a: name, src: { file: changed(name === 'pull' ? 1 : 9, name), ...(name === side && { '.gitattributes': `file ${merge}\n` }) } }, start)
  await assert.rejects(conflictTree(folder, branch('pull'), branch('target'), new AbortController().signal), /src\/file/)
})

test('a rename cannot hide a destination merge attribute', async t => {
  const { folder } = project(t)
  const start = save(folder, { old: LINES, a: 'one' })
  const pull = save(folder, { new: changed(1, 'new'), '.gitattributes': 'new -merge\n', a: 'pull' }, start)
  const target = save(folder, { old: changed(9, 'other'), a: 'target' }, start)
  await assert.rejects(conflictTree(folder, pull, target, new AbortController().signal), /new.*Git/)
})

test('personal configuration, attributes and remembered resolutions never change the merge', async t => {
  const { folder, dir } = project(t)
  const { started, command } = marker(dir)
  const start = save(folder, { a: LINES, b: LINES })
  const pull = save(folder, { a: 'team', b: changed(1, 'first') }, start)
  const target = save(folder, { a: 'main', b: changed(9, 'last') }, start)
  const merge = () => conflictTree(folder, pull, target, new AbortController().signal)
  const expected = await merge()
  livingIn(t, dir)
  put(dir, { '.gitconfig': '[include]\n path = settings\n', settings: '[merge]\n default = union\n' })
  assert.deepEqual(await merge(), expected)
  rmSync(join(dir, '.gitconfig'))
  put(dir, { '.config/git/attributes': '* merge=union\n' })
  assert.deepEqual(await merge(), expected)
  rmSync(join(dir, '.config/git/attributes'))
  put(folder, { '.git/info/attributes': '* -merge\n' })
  assert.deepEqual(await merge(), expected)
  rmSync(join(folder, '.git/info/attributes'))
  put(folder, { '.git/local-attributes': '* merge=union\n' })
  run(folder, 'config', 'core.attributesFile', join(folder, '.git', 'local-attributes'))
  assert.deepEqual(await merge(), expected)
  run(folder, 'config', '--unset', 'core.attributesFile')
  run(folder, 'config', 'merge.custom.driver', command('merge'))
  run(folder, 'config', 'extensions.worktreeConfig', 'true')
  run(folder, 'config', '--worktree', 'merge.default', 'custom')
  assert.deepEqual(await merge(), expected)
  for (const [key, value] of Object.entries({
    'merge.renames': 'false', 'merge.renameLimit': '1', 'merge.directoryRenames': 'true',
    'merge.conflictStyle': 'diff3', 'merge.renormalize': 'true', 'diff.renames': 'false', 'diff.algorithm': 'minimal',
    'diff.renameLimit': '2', 'core.eol': 'crlf', 'core.bigFileThreshold': '1', 'rerere.enabled': 'true', 'branch.main.mergeOptions': '-Xours',
  })) run(folder, 'config', key, value)
  assert.deepEqual(await merge(), expected)
  assert.equal(started(), '')
})

test('one-sided binary files and identical edits need no merge driver', async t => {
  const { folder } = project(t)
  const start = save(folder, { a: LINES, same: 'old' })
  const shared = { '.gitattributes': '* text=auto\n*.png binary\nsame merge=custom\n', same: 'new' }
  const pull = save(folder, { ...shared, a: 'team', 'new.png': 'png\0data' }, start)
  const target = save(folder, { ...shared, a: 'main', 'other.png': 'other\0data' }, start)
  const { files, tree } = await conflictTree(folder, pull, target, new AbortController().signal)
  assert.deepEqual([...files.keys()], ['a'])
  assert.equal(run(folder, 'show', tree + ':new.png'), 'png\0data')
  assert.equal(run(folder, 'show', tree + ':other.png'), 'other\0data')
})

for (const [setting, value, attr] of [
  ...['text=auto', 'text eol=crlf', 'crlf', 'ident', 'filter=custom', 'working-tree-encoding=UTF-8', 'diff=custom', 'conflict-marker-size=4', 'conflict-marker-size=11'].map(attr => ['merge.default', 'text', '* ' + attr]),
  ['merge.default', 'text', 'a merge=text'],
  ['diff.context', '6', 'a merge'],
  ['merge.verbosity', '1', 'elsewhere conflict-marker-size=3'],
]) test(`the conflict list, markers and clean merge match Git with ${setting} and ${attr}`, async t => {
  const { folder } = project(t)
  run(folder, 'config', setting, value)
  const common = { '.gitattributes': attr + '\n' }
  const start = save(folder, { ...common, a: LINES, b: LINES })
  const pull = save(folder, { ...common, a: changed(3, 'team'), b: changed(1, 'first') }, start)
  const target = save(folder, { ...common, a: changed(3, 'main'), b: changed(9, 'last') }, start)
  const { tree, files } = await conflictTree(folder, pull, target, new AbortController().signal)
  run(folder, 'checkout', '--detach', '-f', pull)
  const native = spawnSync('git', ['merge', '--no-ff', '--no-commit', target], { cwd: folder, encoding: 'utf8' })
  assert.equal(native.status, 1, native.stderr)
  assert.deepEqual([...files.keys()], run(folder, 'diff', '--name-only', '--diff-filter=U').split('\n'))
  assert.equal(run(folder, 'show', tree + ':a').replace(pull, 'HEAD'), run(folder, 'show', 'AUTO_MERGE:a'))
  assert.equal(run(folder, 'ls-tree', tree, 'b', '.gitattributes'), run(folder, 'ls-tree', 'AUTO_MERGE', 'b', '.gitattributes'))
})

test('Git combines multiple merge bases before finding the conflicted text', async t => {
  const { folder } = project(t)
  const start = save(folder, { a: LINES })
  const left = save(folder, { a: changed(2, 'left') }, start)
  const right = save(folder, { a: changed(2, 'right') }, start)
  const pull = save(folder, { a: changed(2, 'team') }, left, right)
  const target = save(folder, { a: changed(2, 'main') }, right, left)
  const resolution = await conflictTree(folder, pull, target, new AbortController().signal)
  assert.deepEqual([...resolution.files.keys()], ['a'])
  const native = spawnSync('git', ['merge-tree', '--write-tree', pull, target], { cwd: folder, encoding: 'utf8' })
  assert.equal(native.status, 1)
  assert.equal(resolution.tree, native.stdout.split('\n')[0])
})

test('a rename cannot hide a source merge attribute', async t => {
  const { folder } = project(t)
  const start = save(folder, { old: LINES, a: 'one' })
  const pull = save(folder, { new: changed(1, 'new'), a: 'pull' }, start)
  const target = save(folder, { old: changed(9, 'other'), '.gitattributes': 'old merge=custom\n', a: 'target' }, start)
  await assert.rejects(conflictTree(folder, pull, target, new AbortController().signal), /old.*Git/)
})

test('a resolution that Git would reuse locally stays out of the isolated merge', async t => {
  const { folder } = project(t)
  const start = save(folder, { a: LINES })
  const pull = save(folder, { a: 'team\n' }, start)
  const target = save(folder, { a: 'main\n' }, start)
  const merge = () => conflictTree(folder, pull, target, new AbortController().signal)
  const expected = await merge()
  run(folder, 'config', 'rerere.enabled', 'true')
  run(folder, 'checkout', '-f', '--detach', pull)
  const conflict = () => assert.equal(spawnSync('git', ['merge', '--no-commit', target], { cwd: folder }).status, 1)
  conflict()
  put(folder, { a: 'remembered\n' })
  run(folder, 'rerere')
  run(folder, 'merge', '--abort')
  conflict()
  assert.equal(readFileSync(join(folder, 'a'), 'utf8').trim(), 'remembered')
  assert.deepEqual(await merge(), expected)
})

test('a merge that is not used leaves nothing in the repository, and one that is used is there whole', async t => {
  const { folder } = project(t)
  const lines = (...changes) => Array.from({ length: 9 }, (_, i) => `line ${i}${changes.includes(i) ? ' changed' : ''}`).join('\n') + '\n'
  const start = save(folder, { file: lines() })
  const held = () => run(folder, 'count-objects', '-v')
  const merge = (pull, target) => conflictTree(folder, pull, target, new AbortController().signal)
  const clean = [save(folder, { file: lines(0) }, start), save(folder, { file: lines(8) }, start)]
  const deleted = [save(folder, { file: lines(0), other: 'a\n' }, start), save(folder, { other: 'b\n' }, start)]
  const before = held()
  await assert.rejects(merge(...clean), { reason: 'no_conflicts' })
  await assert.rejects(merge(...deleted), { reason: 'patch_refused' })
  assert.equal(held(), before)
  const { tree } = await merge(save(folder, { file: lines(4) }, start), save(folder, { file: lines(4).replace('changed', 'other') }, start))
  assert.match(run(folder, 'show', `${tree}:file`), /<<<<<<< /)
  run(folder, 'fsck', '--connectivity-only')
})
