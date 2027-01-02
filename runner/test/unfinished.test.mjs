import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { legan } from '../home.mjs'
import { createLeftovers } from '../leftovers.mjs'
import { claimFolder, holdFolder } from '../place.mjs'
import { DAY_MS, tidyUnfinished } from '../unfinished.mjs'
import { FIX, SLOW_BUILD, UNIX, builder, plainly } from './builder.mjs'
import { commit, repository, run } from './git-fixture.mjs'
import { eventually } from './harness.mjs'

const LIMITED = { ...UNIX, timeout: 120_000 }
const REFS = 'refs/legan-unfinished'
const HALF = "fs.writeFileSync('half.js', 'half\\n')"
const STARTED = "fs.writeFileSync('../started', '')"
const WAITS = `${HALF}; ${STARTED}; wait()`
const files = { '.gitignore': 'deps/\n', 'src/sum.js': 'export const sum = (a, b) => a - b\n' }

async function bench(t, options = {}) {
  const b = await builder(t, { sweepLeftMs: 200, files, ...options })
  const refs = () => run(b.folder, 'for-each-ref', '--format=%(objectname)', REFS).split('\n').filter(Boolean)
  const told = task => b.backend.unfinished.asked.filter(one => one.run === task.id && (one.commit || one.why)).at(-1)
  const said = task => b.backend.until(() => b.backend.runs.get(task.id).unfinished, 60_000, 'the unfinished code to be told')
  const inside = head => run(b.folder, 'diff-tree', '-r', '--name-only', `${head}^`, head).split('\n').filter(Boolean)
  const begun = () => eventually(() => existsSync(b.home.work) && readdirSync(b.home.work).some(name => existsSync(join(b.home.work, name, 'started'))), 'the agent')
  const notes = () => existsSync(join(b.home.home, 'runner-left')) ? readdirSync(join(b.home.home, 'runner-left')) : []
  const stopped = async (work = WAITS, more = {}) => {
    const task = b.order(work, more)
    await begun()
    b.backend.askStop(task.id)
    await b.backend.settled(task.id, SLOW_BUILD)
    return task
  }
  return { ...b, refs, told, said, inside, begun, notes, stopped }
}

const ENDS = {
  'the agent fails': [`${HALF}; process.exit(1)`, 'failed'],
  'the agent asks': [`${HALF}; done('LEGAN_QUESTION: Which one?')`, 'question'],
  'the build is stopped': [WAITS, 'stopped'],
}
for (const [how, [work, type]] of Object.entries(ENDS)) test(`the code is kept when ${how}, as one commit that no branch shows`, LIMITED, async t => {
  const b = await bench(t)
  const task = type === 'stopped' ? await b.stopped(work) : b.order(work)
  assert.equal((await b.last(task, SLOW_BUILD)).type, type)
  const { commit: head, files: count } = await b.said(task)
  assert.deepEqual([b.refs(), b.inside(head), count, run(b.folder, 'rev-parse', `${head}^`)], [[head], ['half.js'], 1, b.first])
  assert.deepEqual([run(b.folder, 'for-each-ref', 'refs/heads/legan', 'refs/legan'), run(b.folder, 'status', '--porcelain')], ['', ''])
  await eventually(() => !b.notes().length, 'the note to go')
})

const INSTALLS = 'touch ../started; sleep 60'
const NOT_STARTED = {
  'is stopped, also twice': async (b, task) => {
    b.backend.askStop(task.id)
    b.backend.askStop(task.id)
    assert.equal((await b.last(task, SLOW_BUILD)).type, 'stopped')
  },
  'is on a runner that restarts': async b => {
    await b.runner.close()
    b.start()
  },
  'loses its lease': async (b, task) => b.backend.loseLease(task.id),
}
for (const [what, happens] of Object.entries(NOT_STARTED)) test(`a build that ${what} while the packages install says it has changed no file`, LIMITED, async t => {
  const b = await bench(t, { install: INSTALLS })
  const task = b.order(FIX)
  await b.begun()
  await happens(b, task)
  assert.equal((await b.said(task)).why, 'nothing')
  await eventually(() => !b.notes().length, 'the note to go')
  assert.deepEqual([b.backend.unfinished.asked.filter(one => one.why).length, b.refs()], [1, []])
})

test('only a build whose agent never started says so without looking, also when it is given out again', LIMITED, async t => {
  const b = await builder(t)
  const { folder } = repository(b.dir, 'given')
  const head = commit(folder, { 'half.js': 'x' }, 'built')
  run(folder, 'update-ref', 'refs/heads/legan/wo-1-attempt-1', head)
  const told = []
  const api = { unfinished: async (id, facts) => { told.push(facts); return { keep: true } } }
  const openPlace = () => assert.fail('nothing is left to save')
  const left = createLeftovers({ home: legan(join(b.dir, 'other-home')), api, openPlace, signal: new AbortController().signal })
  const sweep = async () => {
    await left.sweep({ active: () => false, contextOf: async () => ({ repo: { path: folder }, secrets: [] }) })
    return told.splice(0)
  }
  left.claimed({ id: 'run-1', leaseToken: 'first' }, true)
  left.claimed({ id: 'run-1', leaseToken: 'second' }, true)
  assert.deepEqual(await sweep(), [{ leaseToken: 'second' }, { leaseToken: 'second', why: 'nothing', there: true }])
  const dir = join(b.dir, 'run-2')
  mkdirSync(dir)
  left.claimed({ id: 'run-2', leaseToken: 'first' })
  left.begin({ id: 'run-2', leaseToken: 'first' }, dir, { branch: 'legan/wo-1-attempt-1' })
  left.saved('run-2', head)
  left.claimed({ id: 'run-2', leaseToken: 'second' })
  assert.deepEqual(await sweep(), [{ leaseToken: 'first' }, { leaseToken: 'first', commit: head, finished: true }])
})

test('a build that finishes keeps no unfinished code, and one that changed nothing says so', LIMITED, async t => {
  const b = await bench(t)
  assert.equal((await b.last(b.order(FIX), SLOW_BUILD)).type, 'done')
  assert.deepEqual([b.backend.unfinished.asked, b.refs(), b.notes()], [[], [], []])
  const task = b.order('process.exit(1)', { attempt: 2 })
  await b.last(task, SLOW_BUILD)
  assert.equal((await b.said(task)).why, 'nothing')
  assert.deepEqual(b.refs(), [])
})

test('ignored files and files that can hold a secret are left out, and only the second kind is counted', LIMITED, async t => {
  const b = await bench(t)
  const task = b.order(`fs.mkdirSync('deps'); fs.writeFileSync('deps/a.js', 'x'); fs.writeFileSync('.env', 'A=1'); ${HALF}; process.exit(1)`)
  const { commit: head, left } = await b.said(task)
  assert.deepEqual([b.inside(head), left], [['half.js'], 1])
})

test('a saved key and another repository each have their reason, and nothing is kept', LIMITED, async t => {
  const b = await bench(t)
  const ways = {
    patch_refused: "fs.mkdirSync('inner'); process.chdir('inner'); git('init', '-q'); fs.writeFileSync('a', 'x'); git('add', 'a'); git('-c', 'user.name=a', '-c', 'user.email=a@example.com', 'commit', '-qm', 'x'); process.exit(1)",
    change_holds_key: `fs.writeFileSync('a.js', ${JSON.stringify(b.config.token)}); process.exit(1)`,
  }
  let attempt = 0
  for (const [why, work] of Object.entries(ways)) {
    const task = b.order(work, { attempt: ++attempt })
    assert.equal((await b.said(task)).why, why)
    assert.deepEqual(b.refs(), [], why)
  }
})

test('the person sees the stop at once, also when Legan doesn’t answer about the code', LIMITED, async t => {
  const b = await bench(t)
  b.backend.unfinished.lose = () => true
  const task = b.order(WAITS)
  await b.begun()
  const began = performance.now()
  b.backend.askStop(task.id)
  assert.equal((await b.last(task)).type, 'stopped')
  assert.ok(performance.now() - began < 5000)
  assert.deepEqual(b.refs(), [])
  b.backend.unfinished.lose = () => false
  const { commit: head } = await b.said(task)
  assert.deepEqual(b.refs(), [head])
})

test('a lost answer is asked for again with the same commit', LIMITED, async t => {
  const b = await bench(t)
  let lost = 0
  b.backend.unfinished.lose = told => told.commit && ++lost < 3
  const task = await b.stopped()
  await b.said(task)
  await eventually(() => !b.notes().length, 'the note to go')
  const commits = b.backend.unfinished.asked.flatMap(one => one.commit ?? [])
  assert.ok(commits.length >= 3)
  assert.deepEqual([[...new Set(commits)], b.refs()], [[commits[0]], [commits[0]]])
})

test('nothing is saved when the person has no right any more', LIMITED, async t => {
  const b = await bench(t)
  b.backend.unfinished.refuse = 'factory_off'
  const task = await b.stopped()
  await eventually(() => b.backend.unfinished.asked.length && !b.notes().length, 'the refusal')
  assert.deepEqual([b.told(task), b.refs()], [undefined, []])
})

test('a runner that ended in the middle saves what is in the folder when it is back', LIMITED, async t => {
  const b = await bench(t)
  const task = b.order(WAITS)
  await b.begun()
  await b.runner.close()
  assert.deepEqual([b.refs(), b.notes().length], [[], 1])
  b.start()
  const { commit: head } = await b.said(task)
  assert.deepEqual([b.refs(), b.inside(head)], [[head], ['half.js']])
})

const DIES = {
  'while a file goes into the repository': 'rename',
  'after the save, before Legan knows it': 'told',
}
const DYING = `
import fs from 'node:fs/promises'
import { syncBuiltinESMExports } from 'node:module'
const [at, root] = process.argv.slice(1)
const die = () => { process.kill(process.pid, 'SIGKILL'); return new Promise(() => {}) }
if (at === 'rename') { fs.rename = die; syncBuiltinESMExports() }
const { createLeftovers } = await import(HERE + '/leftovers.mjs')
const { legan } = await import(HERE + '/home.mjs')
const { identity, openPlace } = await import(HERE + '/work.mjs')
const contain = (command, { folder, env }) => ({ file: '/bin/sh', args: ['-c', command], cwd: folder, env: { ...process.env, ...env } })
const home = legan(root)
const [repo] = home.readRepos()
const api = { unfinished: async (id, told) => told.commit && at === 'told' ? die() : { keep: true } }
const contextOf = async () => ({ repo, contain, secrets: [], identity: await identity(repo) })
await createLeftovers({ home, api, openPlace, signal: new AbortController().signal }).sweep({ active: () => false, contextOf })
`
for (const [when, at] of Object.entries(DIES)) test(`a save that is killed ${when} is finished later as the same commit, and leaves nothing half-written`, LIMITED, async t => {
  const b = await bench(t)
  const task = b.order(WAITS)
  await b.begun()
  await b.runner.close()
  const child = spawn(process.execPath, ['--input-type=module', '-e', DYING.replaceAll('HERE', JSON.stringify(new URL('..', import.meta.url).href.replace(/\/$/, ''))), at, b.home.home], { stdio: ['ignore', 'ignore', 'pipe'], timeout: 60_000 })
  let said = ''
  child.stderr.on('data', data => { said += data })
  const [code, signal] = await once(child, 'exit')
  child.stderr.destroy()
  assert.deepEqual([code, signal], [null, 'SIGKILL'], said)
  const [note] = b.notes().map(name => JSON.parse(readFileSync(join(b.home.home, 'runner-left', name), 'utf8')))
  const parts = () => readdirSync(join(b.folder, '.git/objects/pack')).filter(name => name.startsWith('tmp_'))
  assert.deepEqual([b.refs(), parts().length > 0], at === 'rename' ? [[], true] : [[note.commit], false])
  b.start()
  const { commit: head } = await b.said(task)
  assert.deepEqual([head, b.refs(), b.inside(head)], [note.commit, [head], ['half.js']])
  await tidyUnfinished(b.folder, Date.now() + 2 * DAY_MS)
  assert.deepEqual([parts(), b.refs()], [[], [head]])
  run(b.folder, 'fsck', '--connectivity-only')
})

test('a build waits a short time for a folder that is still being saved, then takes one of its own', LIMITED, async t => {
  const b = await builder(t)
  const claim = waitMs => claimFolder({ repository: b.key, order: 'wo1' }, { id: 'next', home: b.home, repo: { install: 'true' }, blocked: null, contained: plainly.contained, signal: new AbortController().signal, log() {}, waitMs })
  const first = await claim()
  await first.release(true)
  const letGo = holdFolder(first.dir)
  const began = performance.now()
  const other = await claim(200)
  assert.ok(performance.now() - began < 5000)
  assert.notEqual(other.dir, first.dir)
  const waiting = claim(60_000)
  letGo()
  assert.equal((await waiting).dir, first.dir)
})

test('the next build goes on from it here, and the reference goes when that build has finished', LIMITED, async t => {
  const b = await bench(t)
  const { commit: head } = await b.said(await b.stopped())
  const code = { attempt: 1, commit: head, branch: 'legan/wo-1-attempt-1', computer: 'Desk', unfinished: true, prompt: `if (!fs.existsSync('half.js')) throw 1; ${FIX}` }
  const task = b.order("throw new Error('the other instruction')", { attempt: 2, code })
  const done = await b.last(task, SLOW_BUILD)
  assert.deepEqual([done.type, done.evidence?.files.map(({ path }) => path), done.evidence?.base], ['done', ['half.js', 'src/sum.js'], b.first], JSON.stringify(done))
  assert.equal(done.evidence.since, undefined)
  await eventually(() => !b.refs().length, 'the reference to go')
  const gone = b.order(FIX, { attempt: 3, code: { ...code, commit: 'c'.repeat(40), prompt: "throw new Error('no code here')" } })
  assert.equal((await b.last(gone, SLOW_BUILD)).type, 'done')
  assert.equal(b.backend.events(gone.id).find(({ type }) => type === 'code').how, 'summary')
})

test('a build that had finished before the runner ended is told as its own commit, or as gone, and nothing is saved again', LIMITED, async t => {
  const b = await builder(t)
  const { folder } = repository(b.dir, 'done')
  const head = commit(folder, { 'half.js': 'x' }, 'built')
  run(folder, 'update-ref', 'refs/heads/legan/wo-1-attempt-1', head)
  const told = []
  const api = { unfinished: async (id, facts) => { told.push(facts); return { keep: true } } }
  const openPlace = () => assert.fail('a finished build needs no save')
  const left = createLeftovers({ home: legan(join(b.dir, 'other-home')), api, openPlace, signal: new AbortController().signal })
  const contextOf = async () => ({ repo: { path: folder }, secrets: [] })
  const report = async (id, built) => {
    const dir = join(b.dir, id)
    mkdirSync(dir)
    left.begin({ id, leaseToken: 'lease' }, dir, { branch: 'legan/wo-1-attempt-1' })
    left.saved(id, built)
    await left.sweep({ active: () => false, contextOf })
    return told.splice(0)
  }
  assert.deepEqual(await report('run-1', head), [{ leaseToken: 'lease' }, { leaseToken: 'lease', commit: head, finished: true }])
  assert.deepEqual(await report('run-2', 'c'.repeat(40)), [{ leaseToken: 'lease' }, { leaseToken: 'lease', why: 'commit_missing' }])
  assert.equal(run(folder, 'for-each-ref', REFS), '')
})

test('old references go by their age, with half-written files, and nothing else does', LIMITED, async t => {
  const b = await builder(t)
  const { folder } = repository(b.dir, 'old')
  const DAY = 24 * 60 * 60 * 1000
  const heads = [1, 2, 3, 4].map(n => {
    const head = commit(folder, { [`f${n}`]: 'x' }, `n${n}`)
    run(folder, 'update-ref', `${REFS}/wo-1-attempt-${n}-abcdef`, head)
    return head
  })
  const packs = join(folder, '.git/objects/pack')
  run(folder, 'repack', '-qa')
  const own = join(packs, 'my.pack.keep')
  writeFileSync(own, '')
  const names = () => run(folder, 'for-each-ref', '--format=%(refname)', REFS).split('\n').filter(Boolean)
  await tidyUnfinished(folder)
  assert.equal(names().length, 4)
  assert.equal(run(folder, 'rev-parse', 'HEAD'), heads.at(-1))
  await tidyUnfinished(folder, Date.now() + 9 * DAY)
  assert.deepEqual([names(), existsSync(own)], [[], true])
  rmSync(own)
  assert.ok(readFileSync(join(folder, '.git/HEAD'), 'utf8'))
})
