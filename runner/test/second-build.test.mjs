import assert from 'node:assert/strict'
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
  const host = createProxyHost({ home, api: { code: { redeem: async () => ({ repository: b.key, commit: head, proof: PROOF }) }, grants: {} }, signedIn: async () => [], commands: {}, log: () => {}, port: 0, ...here })
  await host.start()
  t.after(() => host.close())
  let given = 0
  b.backend.grants.answer = ({ step }) => step === 'code' ? { grant: `lgg_${String(++given).repeat(43).slice(0, 43)}` } : { proof: PROOF, address: host.reported().address, computer: 'Laptop' }
  const code = { attempt: 1, commit: head, branch: BRANCH, computer: 'Laptop', other: true }
  const second = (withCode = WITH, without = WITHOUT, work = {}) => b.order(without, { attempt: 2, code: { ...code, prompt: withCode }, ...work })
  const events = (task, type) => b.backend.events(task.id).filter(event => event.type === type)
  return { ...b, laptop, head, host, turned, second, events, asked: step => b.backend.grants.asked.filter(one => one.step === step) }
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
  const contained = (command, { folder, env, ownHome }) => ({ file: '/bin/sh', args: ['-c', command], cwd: folder, env: { ...process.env, HOME: ownHome, ...env } })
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

test('a nested repository that a build removes is in its changes, also when the build tells Git to pass over it', UNIX, async t => {
  const b = await builder(t)
  run(b.folder, 'update-index', '--add', '--cacheinfo', `160000,${b.first},vendor/lib`)
  run(b.folder, 'commit', '-qm', 'Nested')
  run(b.folder, 'push', '-q', 'origin', 'main')
  const { evidence, ...end } = await b.last(b.order(`fs.rmSync('vendor', { recursive: true, force: true }); fs.writeFileSync('.gitmodules', '[submodule "lib"]\\n\\tpath = vendor/lib\\n\\turl = https://git.example.com/acme/lib.git\\n\\tignore = all\\n'); ${FIX}`))
  assert.ok(evidence, JSON.stringify(end))
  assert.deepEqual(evidence.files.map(({ path }) => path), ['.gitmodules', 'src/sum.js', 'vendor/lib'])
})
