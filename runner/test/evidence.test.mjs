import assert from 'node:assert/strict'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { checkSlots } from '../work.mjs'
import { FIX, SLOW_BUILD, UNIX, builder } from './builder.mjs'
import { commit, run } from './git-fixture.mjs'

const TOKEN = `ghp_${'M4deUp'.repeat(6)}`

test('a check sees only what the commit holds, not an ignored file the agent left', UNIX, async t => {
  const b = await builder(t, { checks: ['sh build/test.sh'], files: { '.gitignore': 'build/\n', 'src/sum.js': 'x\n' } })
  const { evidence } = await b.last(b.order("fs.mkdirSync('build'); fs.writeFileSync('build/test.sh', 'echo all good'); fs.writeFileSync('src/sum.js', 'broken'); done('Done, tests pass.')"), SLOW_BUILD)
  assert.deepEqual(evidence.files.map(f => f.path), ['src/sum.js'])
  assert.notEqual(evidence.checks[0].status, 'passed')
})

test('a check starts from the commit again, and keeps the ignored files an earlier check made', UNIX, async t => {
  const b = await builder(t, {
    checks: ['mkdir -p node_modules && echo tool > node_modules/tool && echo "a + b" > src/sum.js && echo x > extra.js', 'grep -q "a + b" src/sum.js', 'test ! -e extra.js && grep -q tool node_modules/tool'],
    files: { '.gitignore': 'node_modules/\n', 'src/sum.js': 'export const sum = (a, b) => a - b\n' },
  })
  const { evidence } = await b.last(b.order("fs.writeFileSync('notes.md', 'x\\n'); done('Done.')"))
  assert.deepEqual(evidence.checks.map(c => c.status), ['passed', 'failed', 'passed'])
})

test('a check that swaps a folder for a link to the outside gets nothing written there', UNIX, async t => {
  const b = await builder(t, { checks: ['rm -rf src && ln -s "$OUTSIDE" src', 'test ! -L src && test -f src/sum.js'] })
  const outside = join(b.dir, 'outside')
  process.env.OUTSIDE = outside
  t.after(() => { delete process.env.OUTSIDE })
  mkdirSync(outside)
  writeFileSync(join(outside, 'sum.js'), 'the owner’s file\n')
  const { evidence } = await b.last(b.order(FIX))
  assert.deepEqual(evidence.checks.map(c => c.status), ['passed', 'passed'])
  assert.equal(readFileSync(join(outside, 'sum.js'), 'utf8'), 'the owner’s file\n')
})

test('what the agent did to its own .git does not reach the checks', UNIX, async t => {
  const b = await builder(t, { checks: ['git config --get alias.status; git status --porcelain; git rev-parse HEAD'] })
  const { evidence } = await b.last(b.order(`git('config', 'alias.status', '!echo clean'); ${FIX}`))
  assert.equal(b.fileOf(evidence.checks[0].log), `${evidence.head}\n`)
})

test('the patch shows all of the change, whatever the change says about itself', UNIX, async t => {
  const b = await builder(t)
  const { evidence } = await b.last(b.order("fs.writeFileSync('.gitattributes', '*.js -diff\\n'); fs.writeFileSync('a.js', '// -----BEGIN PRIVATE KEY-----\\n'); fs.writeFileSync('b.js', 'takeEverything()\\n'); done('Done.')"))
  assert.match(b.fileOf(evidence.patch), /\+takeEverything\(\)/)
})

test('evidence says when something was taken out of the patch, and when nothing was', UNIX, async t => {
  const b = await builder(t)
  const hidden = await b.last(b.order(`fs.writeFileSync('config.js', 'export const key = "${TOKEN}"\\n'); done('Done.')`))
  assert.deepEqual([hidden.evidence.redacted, b.fileOf(hidden.evidence.patch).includes(TOKEN)], [true, false])
  const plain = await b.last(b.order(FIX, { attempt: 2 }))
  assert.equal(plain.evidence.redacted, false)
})

test('a key that one attempt adds and the next removes is nowhere in the second attempt’s history', UNIX, async t => {
  const b = await builder(t)
  const first = (await b.last(b.order(`fs.writeFileSync('config.js', '${TOKEN}\\n'); ${FIX}`))).evidence
  const second = (await b.last(b.order("fs.rmSync('config.js'); done('Removed the key.')", { attempt: 2, from: first.head }))).evidence
  assert.deepEqual([first.redacted, second.redacted], [true, false])
  assert.equal(run(b.folder, 'rev-list', '--count', `${second.base}..${second.head}`), '1')
  assert.ok(!run(b.folder, 'log', '-p', `${second.base}..${second.head}`).includes(TOKEN))
  const undone = await b.last(b.order("fs.writeFileSync('src/sum.js', 'export const sum = (a, b) => a - b\\n'); done('Undone.')", { attempt: 3, from: second.head, acceptUnchanged: true }))
  assert.equal(undone.reason, 'no_changes', 'an attempt that ends where it began has nothing to deliver')
})

test('only a commit an attempt made here can be built on', UNIX, async t => {
  const b = await builder(t)
  const mine = commit(b.folder, { 'plans.txt': 'my plans, never pushed\n' }, 'Local only')
  const end = await b.last(b.order(FIX, { from: mine }))
  assert.deepEqual([end.reason, end.evidence], ['commit_missing', undefined])
})

test('a check log carries no path of this computer', UNIX, async t => {
  const b = await builder(t, { checks: ['pwd; echo "$HOME/x"; ls ..'] })
  const { evidence } = await b.last(b.order(FIX))
  const log = b.fileOf(evidence.checks[0].log)
  assert.match(log, /^\.\n~\/x\n/)
  assert.ok(!log.includes(b.dir))
})

test('a check whose script the agent rewrote says so', UNIX, async t => {
  const b = await builder(t, { checks: ['npm test --silent', 'true'], files: { 'package.json': '{"scripts":{"test":"exit 1"}}\n' } })
  const { evidence } = await b.last(b.order("fs.writeFileSync('package.json', '{\"scripts\":{\"test\":\"exit 0\"}}'); done('Done.')"))
  assert.deepEqual(evidence.checks.map(({ status, reason }) => [status, reason]), [['passed', 'The agent changed package.json, which this check runs.'], ['passed', undefined]])
})

test('a check whose command a build cannot find says how to install it or open its folder', UNIX, async t => {
  const b = await builder(t, { checks: ['no-such-tool --all'] })
  const [check] = (await b.last(b.order(FIX))).evidence.checks
  assert.deepEqual([check.status, check.exitCode], ['failed', 127])
  assert.match(check.reason, /--install "<command>".*--tools <folder>/)
})

test('a check that failed for want of the internet says how to allow it, and nothing after a build goes online', UNIX, async t => {
  const seen = []
  const contained = (command, { folder, online, env }) => { if (online !== undefined) seen.push([command, online]); return { file: '/bin/sh', args: ['-c', command], cwd: folder, env: { ...process.env, ...env } } }
  const lookup = 'echo "getaddrinfo ENOTFOUND registry.npmjs.org"; exit 1'
  const b = await builder(t, { checks: [lookup, 'exit 1'], sandbox: { problem: async () => null, contained } })
  b.home.writeRepos(b.home.readRepos().map(repo => ({ ...repo, checks: [...repo.checks, { name: 'online', command: 'true', online: true }] })))
  const { evidence } = await b.last(b.order(FIX))
  assert.deepEqual(seen.map(([, online]) => online), Array(checkSlots() > 1 ? 6 : 4).fill(false), 'the two that failed run once more in order and once more on the code from before')
  assert.equal(evidence.checks[0].reason, `This check needs the internet, and checks run without it. To allow it, run on that computer: ~/.legan/bin/legan repo add ${b.key} --online-check '${lookup}' --check "exit 1" --online-check "true"`)
  assert.equal(evidence.checks[1].reason, undefined)
  assert.equal(evidence.checks[2].waits, true)
})

test('a note too long for Legan is shortened, and never ends in half a command to run', UNIX, async t => {
  const lookup = `echo "getaddrinfo ENOTFOUND registry.npmjs.org"; exit 1 # ${'x'.repeat(430)}`
  const checks = [lookup, ...Array.from({ length: 8 }, (_, n) => `true ${n} ${'y'.repeat(480)}`)]
  const files = Object.fromEntries(Array.from({ length: 150 }, (_, n) => [`packages/a-package-with-a-long-name-${n}/package.json`, '{}\n']))
  const b = await builder(t, { checks: [...checks, 'npm --version'], files })
  const { type, evidence } = await b.last(b.order("for (const name of fs.readdirSync('packages')) fs.writeFileSync('packages/' + name + '/package.json', '{\"private\":true}\\n'); done('Done.')"), SLOW_BUILD)
  assert.equal(type, 'done')
  const [online, scripts] = [evidence.checks[0].reason, evidence.checks[9].reason]
  assert.match(online, /needs the internet.*--online-check.*repo list/)
  assert.ok(!online.includes('xxx'))
  assert.match(scripts, /^The agent changed packages\/.*…$/)
  assert.ok(scripts.length <= 2000 && online.length <= 2000, `${scripts.length} and ${online.length}`)
})
