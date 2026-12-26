import assert from 'node:assert/strict'
import { existsSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { FIX, SLOW_BUILD, UNIX, builder } from './builder.mjs'
import { commit, run } from './git-fixture.mjs'
import { eventually } from './harness.mjs'

const KEY = `ghp_${'a'.repeat(36)}`
const NEW_TEST = `fs.writeFileSync('test/new.sh', 'grep -q "a + b" src/sum.js\\n')`
const files = { 'src/sum.js': 'export const sum = (a, b) => a - b\n', 'test/old.sh': 'grep -q sum src/sum.js\n', [`config/${KEY}.txt`]: 'start\n' }
const during = (...args) => `git(${args.map(arg => JSON.stringify(arg)).join(', ')})`

async function moving(t, changes, options = {}) {
  const b = await builder(t, { files, ...options })
  const other = join(b.dir, 'other')
  run(b.dir, 'clone', '-q', b.bare, other)
  run(other, 'config', 'user.name', 'An')
  run(other, 'config', 'user.email', 'an@kestrel.example')
  const moved = commit(other, changes, 'Meanwhile')
  const left = task => {
    const folder = join(b.home.work, task.id)
    return existsSync(folder) ? readdirSync(folder, { recursive: true }).filter(name => /legan-fits-/.test(name)) : []
  }
  return { ...b, moved, left, push: during('-C', other, 'push', '-q', b.bare, 'HEAD:main') }
}

test('a build says which files conflict with what reached the default branch while it ran', UNIX, async t => {
  const b = await moving(t, { 'src/sum.js': 'export const sum = (a, b) => b - a\n', [`config/${KEY}.txt`]: 'theirs\n' })
  const task = b.order(`${b.push}; fs.writeFileSync('config/${KEY}.txt', 'ours\\n'); ${FIX}`)
  const { type, evidence } = await b.last(task, SLOW_BUILD)
  assert.equal(type, 'done')
  assert.deepEqual(evidence.fits, { branch: 'main', commit: b.moved, answer: 'no', files: ['config/[redacted].txt', 'src/sum.js'] })
  assert.ok(!JSON.stringify(b.backend.events(task.id)).includes(KEY))
  assert.deepEqual(b.left(task), [])
})

test('what reached the default branch moves neither the build nor what its tests are compared with', UNIX, async t => {
  const b = await moving(t, { 'src/other.js': 'x\n' }, { checks: ['for f in test/*.sh; do sh $f || exit 1; done; test ! -e src/other.js'] })
  const { evidence } = await b.last(b.order(`${b.push}; ${NEW_TEST}; ${FIX}`), SLOW_BUILD)
  assert.deepEqual(evidence.fits, { branch: 'main', commit: b.moved, answer: 'yes' })
  assert.deepEqual([evidence.base, evidence.checks[0].status, evidence.without.result], [b.first, 'passed', 'fail'])
  assert.deepEqual([run(b.folder, 'rev-parse', evidence.branch), run(b.folder, 'rev-parse', `${evidence.head}^`)], [evidence.head, b.first])
  assert.deepEqual([run(b.folder, 'rev-parse', 'main'), run(b.folder, 'status', '--porcelain')], [b.first, ''])
  assert.deepEqual(evidence.files.map(({ path }) => path), ['src/sum.js', 'test/new.sh'])
})

test('a default branch that can’t be read any more leaves the build finished and the answer unknown', UNIX, async t => {
  const b = await builder(t, { files, checks: ['true'] })
  const { type, evidence } = await b.last(b.order(`fs.renameSync(${JSON.stringify(b.bare)}, ${JSON.stringify(`${b.bare}.away`)}); ${FIX}`), SLOW_BUILD)
  assert.deepEqual([type, evidence.checks[0].status, evidence.fits], ['done', 'passed', { branch: 'main', answer: 'unknown', why: 'not_fetched' }])
})

test('a remote that never answers holds a finished build no longer than its limit, and a stop ends the wait at once', UNIX, async t => {
  const hang = b => during('-C', b.folder, 'config', 'remote.origin.uploadpack', `touch ${join(b.dir, 'waits')}; exec sleep 300; :`)
  const short = await builder(t, { files, compareFetchMs: 300 })
  const { type, evidence } = await short.last(short.order(`${hang(short)}; ${FIX}`), SLOW_BUILD)
  assert.deepEqual([type, evidence.fits], ['done', { branch: 'main', answer: 'unknown', why: 'not_fetched' }])

  const long = await builder(t, { files })
  const task = long.order(`${hang(long)}; ${FIX}`)
  await eventually(() => existsSync(join(long.dir, 'waits')), 'the fetch', SLOW_BUILD)
  const since = Date.now()
  long.backend.askStop(task.id)
  assert.equal((await long.last(task)).type, 'stopped')
  assert.ok(Date.now() - since < 15_000)
})

test('while a finished build waits for the newest commits, the next build of the repository starts and ends', UNIX, async t => {
  const b = await builder(t, { files, compareFetchMs: 300_000 })
  const waits = join(b.dir, 'waits')
  const first = b.order(`${during('-C', b.folder, 'config', 'remote.origin.uploadpack', `mkdir ${waits} 2>/dev/null && exec sleep 300; git-upload-pack`)}; ${FIX}`)
  await eventually(() => existsSync(waits), 'the comparison', SLOW_BUILD)
  const next = await b.last(b.order(FIX, { order: 'wo2', key: 'WO-2' }, { folder: 'wo-2' }), SLOW_BUILD)
  assert.deepEqual([next.type, next.evidence.fits], ['done', { branch: 'main', commit: b.first, answer: 'yes' }])
  assert.ok(!b.backend.events(first.id).some(({ type }) => type === 'done'))
  b.backend.askStop(first.id)
  assert.equal((await b.last(first)).type, 'stopped')
})
