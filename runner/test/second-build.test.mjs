import assert from 'node:assert/strict'
import { chmodSync, existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { legan } from '../home.mjs'
import { createProxyHost } from '../proxy.mjs'
import { proxySwitch } from '../proxy-switch.mjs'
import { NO_TAILSCALE } from './harness.mjs'
import { tailnetOf } from '../tailscale.mjs'
import { FIX, SLOW_BUILD, UNIX, builder } from './builder.mjs'
import { commit, run } from './git-fixture.mjs'

const BRANCH = 'legan/wo-1-attempt-1-abcdef'
const PROOF = 'p'.repeat(43)
const here = { address: async () => '127.0.0.1', allowed: () => true }
const WITH = "fs.writeFileSync('second.js', fs.readFileSync('first.js')); done('Went on.')"
const WITHOUT = "fs.writeFileSync('again.js', String(fs.existsSync('first.js'))); done('From the report.')"

const contained = (command, { folder, env, ownHome }) => ({ file: '/bin/sh', args: ['-c', command], cwd: folder, env: { ...process.env, HOME: ownHome, ...env } })

async function twoComputers(t, { change = { 'first.js': 'first\n' }, ...options } = {}) {
  const b = await builder(t, { network: { ...tailnetOf('https://legan.example', NO_TAILSCALE), ...here, held: () => true }, ...options })
  const laptop = join(b.dir, 'laptop')
  run(b.dir, 'clone', '-q', '--no-local', b.bare, laptop)
  for (const [key, value] of [['user.name', 'Lan'], ['user.email', 'lan@kestrel.example'], ['commit.gpgsign', 'false']]) run(laptop, 'config', key, value)
  run(laptop, 'checkout', '-q', '-b', BRANCH)
  const head = commit(laptop, change, 'Attempt 1')
  const home = { ...legan(join(b.dir, 'laptop-home')), readRepos: () => [{ key: b.key, path: laptop }], secrets: () => [] }
  const turned = proxySwitch(home)
  turned.turn(true)
  const sends = { commit: head }
  const host = createProxyHost({ home, api: { code: { redeem: async () => ({ repository: b.key, commit: sends.commit, proof: PROOF }) }, grants: {} }, signedIn: async () => [], commands: {}, log: () => {}, port: 0, ...here })
  await host.start()
  t.after(() => host.close())
  let given = 0
  b.backend.grants.answer = ({ step }) => step === 'code' ? { grant: `lgg_${String(++given).repeat(43).slice(0, 43)}` } : { proof: PROOF, address: host.reported().address, computer: 'Laptop' }
  const code = { attempt: 1, commit: head, branch: BRANCH, computer: 'Laptop', other: true }
  const second = (withCode = WITH, without = WITHOUT, work = {}) => b.order(without, { attempt: 2, code: { ...code, prompt: withCode }, ...work })
  const events = (task, type) => b.backend.events(task.id).filter(event => event.type === type)
  return { ...b, laptop, head, code, sends, host, turned, second, events, asked: step => b.backend.grants.asked.filter(one => one.step === step) }
}

test('a second build on another computer goes on from the files of the first one', UNIX, async t => {
  const b = await twoComputers(t, { checks: ['test -f first.js && test -f second.js'] })
  const task = b.second()
  const done = await b.last(task, SLOW_BUILD)
  assert.equal(done.type, 'done', JSON.stringify(done))
  assert.deepEqual([done.evidence.base, done.evidence.files.map(({ path }) => path), done.evidence.checks[0].status], [b.first, ['first.js', 'second.js'], 'passed'])
  assert.deepEqual(b.events(task, 'code').map(({ how, from }) => [how, from]), [['commit', 'computer']])
  assert.ok(b.events(task, 'stepDone').some(({ label, ok }) => label === 'Getting the code of attempt 1' && ok))
  assert.equal(done.evidence.since.files, 1)
  assert.doesNotMatch(b.fileOf(done.evidence.since.patch), /first\.js/)
  assert.equal(run(b.folder, 'rev-parse', BRANCH), b.head)
  assert.equal(run(b.folder, 'status', '--porcelain'), '')

  const third = b.second(WITH.replace('second.js', 'third.js'), WITHOUT, { attempt: 3 })
  assert.equal((await b.last(third)).type, 'done')
  assert.deepEqual([b.events(third, 'code')[0].from, b.asked('code').length], ['here', 1])
})

test('a branch that names the commit while its files are gone doesn’t fail the build: the code is got again, under the same name', UNIX, async t => {
  const b = await twoComputers(t)
  run(b.folder, 'fetch', '-q', b.laptop, `${b.head}:refs/heads/${BRANCH}`)
  const packs = join(b.folder, '.git/objects/pack')
  const tree = run(b.folder, 'rev-parse', `${b.head}^{tree}`)
  rmSync(join(b.folder, '.git/objects', tree.slice(0, 2), tree.slice(2)), { force: true })
  assert.deepEqual(existsSync(packs) ? readdirSync(packs).filter(name => name.endsWith('.pack')) : [], [], 'the made-up repository keeps its objects one by one')
  const task = b.second()
  const done = await b.last(task, SLOW_BUILD)
  assert.deepEqual([done.type, done.evidence?.files.map(({ path }) => path), b.events(task, 'code').map(({ how, from }) => [how, from])], ['done', ['first.js', 'second.js'], [['commit', 'computer']]], JSON.stringify(done))
  assert.deepEqual(run(b.folder, 'for-each-ref', '--format=%(refname)', 'refs/heads/legan').split('\n').filter(name => name.includes('attempt-1')), [`refs/heads/${BRANCH}`])
})

test('when the first computer has its proxy off or no longer has the commit, the build starts from the report and is done', UNIX, async t => {
  const b = await twoComputers(t)
  run(b.laptop, 'checkout', '-q', 'main')
  run(b.laptop, 'branch', '-qD', BRANCH)
  const gone = b.second()
  const done = await b.last(gone, SLOW_BUILD)
  assert.deepEqual([done.type, done.evidence?.files.map(({ path }) => path)], ['done', ['again.js']], JSON.stringify(done))
  assert.deepEqual(b.events(gone, 'code').map(({ how, why }) => [how, why]), [['summary', 'commit_missing']])
  b.backend.grants.refuse.code = ['proxy_off', 'The proxy is off on Laptop.']
  const off = b.second(WITH, WITHOUT, { attempt: 3 })
  assert.equal((await b.last(off)).type, 'done')
  assert.equal(b.events(off, 'code')[0].why, 'proxy_off')
})

test('a stop while the code is on its way ends the build, and nothing of it is kept', UNIX, async t => {
  const b = await twoComputers(t)
  const answer = b.backend.grants.answer
  const { promise, resolve } = Promise.withResolvers()
  t.after(resolve)
  b.backend.grants.answer = async asked => { if (asked.step === 'code-open') await promise; return answer(asked) }
  const task = b.second()
  await b.backend.until(() => b.asked('code-open').length, 30_000, 'the code to be asked for')
  b.backend.askStop(task.id)
  assert.equal((await b.last(task)).type, 'stopped')
  assert.deepEqual([b.events(task, 'code'), run(b.folder, 'for-each-ref', 'refs/heads/legan', 'refs/legan')], [[], ''])
})

test('packages come from the default branch when the earlier code comes from another computer, and the page names the package file it changed', UNIX, async t => {
  const b = await twoComputers(t, {
    sandbox: { problem: async () => null, contained },
    files: { '.gitignore': 'deps/\n', 'package.json': '{"uses":["kept"]}\n' },
    install: 'mkdir -p deps && cp package.json deps/installed',
    checks: ['grep -q kept deps/installed && ! grep -q added deps/installed && grep -q added package.json'],
    change: { 'first.js': 'first\n', 'package.json': '{"uses":["kept","added"]}\n' },
  })
  const task = b.second("if (/added/.test(fs.readFileSync('deps/installed', 'utf8'))) throw 1; if (!fs.readFileSync('package.json', 'utf8').includes('added')) throw 2; fs.writeFileSync('second.js', 'x'); done('Went on.')")
  const done = await b.last(task, SLOW_BUILD)
  assert.equal(done.type, 'done', JSON.stringify(done))
  assert.deepEqual([done.evidence.checks[0].status, done.evidence.packages, done.evidence.files.map(({ path }) => path)], ['passed', { changed: ['package.json'] }, ['first.js', 'package.json', 'second.js']])
  assert.ok(b.events(task, 'step').some(({ label }) => label === 'Installing the packages'))
})

const PACKAGES = { sandbox: { problem: async () => null, contained }, files: { '.gitignore': 'deps/\n', 'package.json': '{"uses":["old"]}\n' }, install: 'mkdir -p deps && cp package.json deps/installed', checks: ['cmp package.json deps/installed'] }
const FITS = name => `if (fs.readFileSync('deps/installed', 'utf8') !== fs.readFileSync('package.json', 'utf8')) throw 1; fs.writeFileSync('${name}', 'x'); done('ok')`
const installs = (b, task) => b.events(task, 'step').filter(({ label }) => label === 'Installing the packages').length

test('packages kept here from an older start are not used for code that starts from a newer one', UNIX, async t => {
  const b = await twoComputers(t, PACKAGES)
  assert.equal((await b.last(b.order(FITS('one.js'), { attempt: 1 }), SLOW_BUILD)).evidence.checks[0].status, 'passed')
  run(b.laptop, 'checkout', '-q', 'main')
  commit(b.laptop, { 'package.json': '{"uses":["old","new"]}\n' }, 'New package')
  run(b.laptop, 'push', '-q', 'origin', 'main')
  const branch = 'legan/wo-1-attempt-2-abcdef'
  run(b.laptop, 'checkout', '-q', '-b', branch)
  b.sends.commit = commit(b.laptop, { 'second.js': 'x\n' }, 'Attempt 2')
  const third = b.order(WITHOUT, { attempt: 3, code: { attempt: 2, commit: b.sends.commit, branch, computer: 'Laptop', other: true, prompt: FITS('third.js') } })
  const done = await b.last(third, SLOW_BUILD)
  assert.deepEqual([done.evidence?.checks[0].status, installs(b, third)], ['passed', 1], JSON.stringify(done))
})

test('packages kept here from a newer start are not used for older code, and the next attempt on that code installs nothing', UNIX, async t => {
  const b = await twoComputers(t, PACKAGES)
  run(b.laptop, 'checkout', '-q', 'main')
  commit(b.laptop, { 'package.json': '{"uses":["old","new"]}\n' }, 'New package')
  run(b.laptop, 'push', '-q', 'origin', 'main')
  assert.equal((await b.last(b.order(FITS('one.js'), { attempt: 1 }), SLOW_BUILD)).evidence.checks[0].status, 'passed')
  for (const [attempt, times] of [[2, 1], [3, 0]]) {
    const task = b.second(FITS(`n${attempt}.js`), WITHOUT, { attempt })
    const done = await b.last(task, SLOW_BUILD)
    assert.deepEqual([done.evidence?.checks[0].status, installs(b, task)], ['passed', times], JSON.stringify(done))
  }
})

test('a commit that is gone from the computer that made it is got again, or the build starts from the report', UNIX, async t => {
  const b = await twoComputers(t)
  const own = { from: b.head, code: { attempt: 1, commit: b.head, branch: BRANCH, computer: 'Desk', prompt: WITHOUT } }
  b.backend.grants.refuse.code = ['commit_missing', 'Gone.']
  const gone = b.order(WITH, { attempt: 2, ...own })
  const done = await b.last(gone, SLOW_BUILD)
  assert.deepEqual([done.type, done.evidence?.files.map(({ path }) => path), b.events(gone, 'code').map(({ how, why }) => [how, why])], ['done', ['again.js'], [['summary', 'commit_missing']]], JSON.stringify(done))
  delete b.backend.grants.refuse.code
  assert.deepEqual((await b.last(b.order(WITH, { attempt: 3, ...own }))).evidence?.files.map(({ path }) => path), ['first.js', 'second.js'])
})

test('when this computer can’t keep the code, the reason is about this computer', UNIX, async t => {
  const lock = b => join(b.folder, `.git/refs/heads/${BRANCH}.lock`)
  const packs = b => join(b.folder, '.git/objects/pack')
  const ways = {
    'a lock is left': [b => { mkdirSync(join(b.folder, '.git/refs/heads/legan'), { recursive: true }); writeFileSync(lock(b), '') }, b => rmSync(lock(b))],
    ...(process.getuid?.() !== 0 && { 'the folder is closed': [b => { mkdirSync(packs(b), { recursive: true }); chmodSync(packs(b), 0o555) }, b => chmodSync(packs(b), 0o755)] }),
  }
  for (const [name, [arrange, putBack]] of Object.entries(ways)) await t.test(name, async t => {
    const b = await twoComputers(t)
    arrange(b)
    const task = b.second()
    const done = await b.last(task, SLOW_BUILD)
    putBack(b)
    assert.deepEqual([b.events(task, 'code').map(({ how, why }) => [how, why]), done.type, done.evidence?.files.map(({ path }) => path)], [[['summary', 'code_not_kept']], 'done', ['again.js']], JSON.stringify(done))
  })
})

test('unfinished code of another computer comes the same way, gets no branch, and goes when the build has finished', UNIX, async t => {
  const b = await twoComputers(t)
  run(b.laptop, 'checkout', '-q', 'main')
  run(b.laptop, 'branch', '-qD', BRANCH)
  run(b.laptop, 'update-ref', 'refs/legan-unfinished/wo-1-attempt-1-abcdef', b.head)
  const names = () => run(b.folder, 'for-each-ref', '--format=%(refname)', 'refs/heads/legan', 'refs/legan', 'refs/legan-unfinished')
  const half = b.second("done('LEGAN_QUESTION: Which one?')", WITHOUT, { code: { ...b.code, unfinished: true, prompt: "done('LEGAN_QUESTION: Which one?')" } })
  assert.equal((await b.last(half, SLOW_BUILD)).type, 'question')
  assert.equal(names(), 'refs/legan-unfinished/wo-1-attempt-1-abcdef')
  const task = b.second(WITH, WITHOUT, { attempt: 3, code: { ...b.code, unfinished: true, prompt: WITH } })
  const done = await b.last(task, SLOW_BUILD)
  assert.deepEqual([done.type, done.evidence?.files.map(({ path }) => path), b.events(task, 'code')[0].from], ['done', ['first.js', 'second.js'], 'here'], JSON.stringify(done))
  assert.doesNotMatch(names(), /unfinished/)
})

test('a stop ends the build at once while Legan doesn’t answer the question for the code', UNIX, async t => {
  const b = await twoComputers(t)
  const { promise, resolve } = Promise.withResolvers()
  t.after(resolve)
  b.backend.grants.answer = async () => { await promise; return {} }
  const task = b.second()
  await b.backend.until(() => b.asked('code').length, 30_000, 'the code to be asked for')
  const began = performance.now()
  b.backend.askStop(task.id)
  assert.equal((await b.last(task)).type, 'stopped')
  assert.ok(performance.now() - began < 10_000)
})

test('a nested repository that a build removes is in its changes, also when the build tells Git to pass over it', UNIX, async t => {
  const b = await builder(t)
  run(b.folder, 'update-index', '--add', '--cacheinfo', `160000,${b.first},vendor/lib`)
  run(b.folder, 'commit', '-qm', 'Nested')
  run(b.folder, 'push', '-q', 'origin', 'main')
  const { evidence, ...end } = await b.last(b.order(`fs.rmSync('vendor', { recursive: true, force: true }); fs.writeFileSync('.gitmodules', '[submodule "lib"]\\n\\tpath = vendor/lib\\n\\turl = https://git.example.com/acme/lib.git\\n\\tignore = all\\n'); ${FIX}`))
  assert.ok(evidence, JSON.stringify(end))
  assert.deepEqual(evidence.files.map(({ path }) => path), ['.gitmodules', 'src/sum.js', 'vendor/lib'])
})
