import './made-up-homes.mjs'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { watchAccounts } from '../accounts.mjs'
import { bootOf, markOf, marked, startOf } from '../family.mjs'
import { grokUse } from '../grok-account.mjs'
import { grokNamed } from '../grok-mark.mjs'
import { legan } from '../home.mjs'
import { clearAllBut, dropUse, takeUse } from '../in-use.mjs'
import { fakeGrok, named } from './fake-grok.mjs'
import { alive, eventually, sleep, withEnv } from './harness.mjs'

const UNIX = { skip: process.platform === 'win32' && 'Legan doesn’t offer Grok Build on Windows' }
const at = name => JSON.stringify(new URL(`../${name}`, import.meta.url).href)

function place(t, planned = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'legan-grok-in-use-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const holds = join(dir, 'holds')
  writeFileSync(holds, '')
  const release = () => rmSync(holds, { force: true })
  t.after(release)
  const grok = fakeGrok(dir, { ...planned, held: holds })
  const signIn = join(dir, 'sign-in', 'auth.json')
  mkdirSync(join(dir, 'sign-in'))
  writeFileSync(signIn, '{}')
  withEnv(t, { GROK_AUTH_PATH: signIn })
  const calls = () => existsSync(grok.calls) ? readFileSync(grok.calls, 'utf8').trim().split('\n').map(line => JSON.parse(line)) : []
  const models = () => calls().filter(({ args }) => args[0] === 'models')
  const asks = () => calls().filter(({ args }) => args[0] === 'agent')
  const { folder } = grokUse()
  const notes = () => existsSync(folder) ? readdirSync(folder) : []
  const known = (more = {}) => grokNamed({ command: grok.command, scratch: join(dir, 'other'), seal: String, waitMs: 300, limitMs: 3000, againMs: 100, ...more })
  const runner = (code, env = {}) => {
    const child = spawn(process.execPath, ['--input-type=module', '-e', `import { grokChecking, grokSettled, grokState } from ${at('grok-account.mjs')}
import { grokNamed } from ${at('grok-mark.mjs')}
const g = ${JSON.stringify({ command: grok.command, scratch: join(dir, 'scratch') })}
${code}`], { stdio: ['pipe', 'pipe', 'inherit'], env: { ...process.env, ...env } })
    let said = ''
    child.stdout.on('data', part => { said += part })
    child.stdin.on('error', () => {})
    t.after(() => child.kill('SIGKILL'))
    return Object.assign(child, { said: () => said.trim(), over: once(child, 'close') })
  }
  t.after(() => { for (const { pid } of calls()) if (alive(pid)) process.kill(pid, 'SIGKILL') })
  return { ...grok, dir, signIn, release, calls, models, asks, folder, notes, known, runner }
}

async function orphan(g, more = '') {
  const runner = g.runner(`await grokState({ ...g${more} })`)
  await eventually(() => g.models().length === 1, 'the first step')
  runner.kill('SIGKILL')
  await runner.over
  return g.models()[0].pid
}

const parentOf = pid => Number(readFileSync(`/proc/${pid}/stat`, 'utf8').split(') ')[1].split(' ')[1])

test('the first step finishes by itself when its runner is killed, also when it still has much to say', UNIX, async t => {
  const g = place(t, { chatty: true })
  const pid = await orphan(g)
  await sleep(600)
  assert.ok(alive(pid))
  assert.equal(g.notes().length, 1)
  g.release()
  await eventually(() => g.models().some(({ ended }) => ended) && !alive(pid), 'its own end')
  await eventually(() => !g.notes().length, 'its note to go')
  assert.deepEqual(readdirSync(join(g.dir, 'scratch', 'check')).sort(), ['empty', 'home'], 'what the program wrote down is gone')
})

test('what a check that was cut off left lying is gone after the next start of the runner, never under a living check', UNIX, async t => {
  const g = place(t)
  g.release()
  const home = legan(join(g.dir, 'legan'))
  const own = join(home.grok, 'check')
  const files = () => readdirSync(own).sort()
  const leave = () => { for (const path of ['home', 'empty', 'logs']) mkdirSync(join(own, path), { recursive: true }); for (const path of ['agent_id', 'logs/unified.jsonl', 'something-new.json']) writeFileSync(join(own, path), 'made-up-user') }
  leave()
  const starts = () => watchAccounts({ commands: {}, home })
  const [use, note] = [grokUse('ask', 0), randomUUID()]
  assert.equal(await takeUse(use, note), null)
  starts()
  await sleep(700)
  assert.equal(files().length, 5)
  dropUse(use, note)
  starts()
  await eventually(() => files().length === 3, 'the rest to go')
  assert.deepEqual(files(), ['agent_id', 'empty', 'home'])
  await eventually(() => !g.notes().length, 'its note to go')
})

test('clearing a folder follows no link', UNIX, t => {
  const g = place(t)
  const [folder, elsewhere, link] = ['cleared', 'elsewhere', 'link'].map(name => join(g.dir, name))
  for (const one of [folder, elsewhere]) mkdirSync(one)
  for (const one of ['one', 'stays']) writeFileSync(join(elsewhere, one), '')
  symlinkSync(elsewhere, join(folder, 'inside'))
  symlinkSync(elsewhere, link)
  clearAllBut({ folder, keeps: [] })
  clearAllBut({ folder: link, keeps: ['stays'] })
  clearAllBut({ folder: join(g.dir, 'nowhere'), keeps: [] })
  assert.deepEqual([readdirSync(folder), readdirSync(elsewhere).sort(), existsSync(link)], [[], ['one', 'stays'], true])
})

test('a first step that hangs is ended at its limit, with no runner alive', UNIX, async t => {
  const g = place(t)
  const pid = await orphan(g, ', lastMs: 2500')
  assert.ok(alive(pid))
  await eventually(() => !alive(pid), 'the limit')
  assert.ok(!g.models().some(({ ended }) => ended))
  await eventually(() => !g.notes().length, 'its note to go')
})

test('beside a living first step there is no second one, no question and no work', UNIX, async t => {
  const g = place(t)
  await orphan(g)
  assert.deepEqual(await g.known(), { state: 'busy' })
  assert.deepEqual([g.models().length, g.asks().length], [1, 0])
  g.release()
  assert.equal((await g.known({ waitMs: 10_000 })).state, 'in')
  assert.deepEqual(g.models().map(({ ended }) => !!ended), [false, true, false, true])
})

test('a first step whose keeper was killed still counts', { skip: process.platform !== 'linux' && 'It finds the keeper in the way of Linux' }, async t => {
  const g = place(t)
  const pid = await orphan(g)
  process.kill(parentOf(pid), 'SIGKILL')
  await sleep(200)
  assert.ok(alive(pid))
  assert.deepEqual(await g.known(), { state: 'busy' })
  g.release()
  await eventually(() => !alive(pid), 'its end')
  assert.equal((await g.known()).state, 'in')
  assert.deepEqual(g.notes(), [])
})

test('of several starts at the same moment one goes first, and each gets its turn', UNIX, async t => {
  const g = place(t)
  g.release()
  const runners = Array.from({ length: 4 }, (_, i) => g.runner(`console.log((await grokState({ ...g, scratch: g.scratch + ${i}, answerMs: 40000, waitMs: 30000 })).state)`))
  await Promise.all(runners.map(({ over }) => over))
  assert.deepEqual(runners.map(({ said }) => said()), Array(4).fill('signed_in'))
  assert.deepEqual(g.models().map(({ ended }) => !!ended), [false, true, false, true, false, true, false, true])
  assert.deepEqual(g.notes(), [])
})

test('a question whose runner was killed is gone before the next check starts', UNIX, async t => {
  const g = place(t, { account: { ...named(), logs: [] } })
  g.release()
  const runner = g.runner('await grokNamed({ ...g, seal: String })')
  await eventually(() => g.asks().some(({ authenticate }) => authenticate), 'the question')
  const { pid } = g.asks()[0]
  runner.kill('SIGKILL')
  g.plant({ account: named() })
  let beside = null
  const watch = setInterval(() => { if (beside === null && g.models().length > 2) beside = alive(pid) }, 5)
  t.after(() => clearInterval(watch))
  assert.equal((await g.known({ waitMs: 10_000 })).state, 'in')
  assert.equal(beside, false)
})

test('a sign-in that the first step renews isn’t taken for another one', UNIX, async t => {
  const g = place(t)
  g.plant({ renews: g.signIn })
  assert.equal((await g.known()).state, 'in')
  assert.equal(g.asks().filter(({ authenticate, ended }) => !authenticate && !ended).length, 1)
  assert.match(readFileSync(g.signIn, 'utf8'), /renewed/)
})

test('a question that is given up before the program has greeted lets it finish, and one that hangs is ended', UNIX, async t => {
  const g = place(t)
  const greets = join(g.dir, 'greets')
  writeFileSync(greets, '')
  g.plant({ greets })
  const stop = new AbortController()
  const asked = g.known({ working: true, signal: stop.signal })
  await eventually(() => g.asks().length === 1, 'the program to start')
  const { pid } = g.asks()[0]
  stop.abort()
  assert.equal((await asked).state, 'unclear')
  await sleep(500)
  assert.ok(alive(pid), 'it may still renew the sign-in')
  rmSync(greets)
  await eventually(() => g.asks().some(({ greeted }) => greeted) && !alive(pid), 'its own end')
  writeFileSync(greets, '')
  assert.equal((await g.known({ working: true, limitMs: 500, lastMs: 800 })).state, 'unclear')
  const next = g.asks().at(-1).pid
  await eventually(() => !alive(next), 'the limit')
})

test('a question that was answered slowly keeps its input open until a renewal is over, whoever gives it up', UNIX, async t => {
  const g = place(t)
  g.release()
  const file = join(g.dir, 'renewed')
  const slowly = { answerMs: 500, renewMs: 900, file }
  const times = { working: true, slowMs: 300, restMs: 1500 }
  const renewed = async () => {
    await eventually(() => g.asks().some(({ ended }) => ended) && !g.notes().length, 'its own end')
    assert.equal(existsSync(file) && readFileSync(file, 'utf8'), 'whole')
    rmSync(file)
    rmSync(join(g.dir, 'grok.calls'))
  }
  g.plant({ slowly })
  assert.equal((await g.known(times)).state, 'in')
  await renewed()
  assert.equal((await g.known({ ...times, limitMs: 800, closesMs: 200 })).state, 'unclear')
  await renewed()
  const stop = new AbortController()
  const asked = g.known({ ...times, signal: stop.signal })
  await eventually(() => g.asks().length, 'the program to start')
  stop.abort()
  assert.equal((await asked).state, 'unclear')
  await renewed()
  g.plant({})
  const began = performance.now()
  assert.equal((await g.known({ ...times, slowMs: 5000, restMs: 60_000 })).state, 'in')
  assert.ok(performance.now() - began < 20_000, 'a quick answer waits for nothing')
})

test('a program that doesn’t end after its question is ended at the limit, and the next question waits for it', UNIX, async t => {
  const g = place(t, { closesLate: 60_000 })
  g.release()
  const asks = more => g.known({ working: true, closesMs: 200, ...more })
  assert.equal((await asks({ lastMs: 2500 })).state, 'unclear')
  const [{ pid }] = g.asks()
  assert.ok(alive(pid), 'it may still renew the sign-in')
  g.plant({})
  assert.deepEqual([(await asks({ limitMs: 500 })).state, g.asks().filter(({ authenticate, ended }) => !authenticate && !ended).length], ['busy', 1])
  await eventually(() => !alive(pid) && !g.notes().length, 'the limit')
  assert.equal((await asks({ closesMs: 20_000 })).state, 'in')
})

test('beside a run the list is asked first, one check at a time, and it ends by itself also when its runner is killed', UNIX, async t => {
  const g = place(t)
  mkdirSync(g.folder, { recursive: true })
  writeFileSync(join(g.folder, randomUUID()), JSON.stringify({ kind: 'run', pid: process.pid, started: startOf(process.pid), boot: bootOf() }))
  const runner = g.runner('await grokNamed({ ...g, seal: String, waitMs: 300 })')
  await eventually(() => g.models().length === 1, 'the list')
  assert.equal((await g.known({ working: true })).state, 'busy')
  runner.kill('SIGKILL')
  await runner.over
  await sleep(500)
  const [{ pid, early }] = g.models()
  assert.deepEqual([alive(pid), early, g.models().length, g.asks().length], [true, undefined, 1, 0])
  g.release()
  await eventually(() => g.models().some(({ ended }) => ended) && !alive(pid), 'its own end')
  await eventually(() => g.notes().length === 1, 'only the note of the run to stay')
  assert.equal((await g.known({ working: true })).state, 'in')
  assert.deepEqual(g.asks().filter(({ early }) => early !== '0'), [], 'the question renews no sign-in early')
})

test('a check that waits for its turn when the runner stops never starts, and the stop doesn’t wait for it', UNIX, async t => {
  const g = place(t)
  g.release()
  mkdirSync(g.folder, { recursive: true })
  const note = join(g.folder, randomUUID())
  writeFileSync(note, JSON.stringify({ kind: 'check', pid: process.pid, started: startOf(process.pid), boot: bootOf() }))
  const runner = g.runner(`const first = grokState({ ...g, waitMs: 6000 })
await new Promise(ok => setTimeout(ok, 700))
const began = performance.now()
await grokSettled()
console.log(String(performance.now() - began < 2500))
await new Promise(ok => setTimeout(ok, 1500))
process.exit()`)
  await eventually(() => runner.said(), 'the stop')
  rmSync(note)
  await runner.over
  assert.deepEqual([runner.said(), g.calls()], ['true', []])
})

test('while work uses the sign-in the list is asked once a check, and the question names the account or says signed out', UNIX, async t => {
  const g = place(t)
  g.release()
  mkdirSync(g.folder, { recursive: true })
  writeFileSync(join(g.folder, randomUUID()), JSON.stringify({ kind: 'run', pid: process.pid, started: startOf(process.pid), boot: bootOf() }))
  assert.equal((await g.known()).state, 'in')
  const begun = () => g.asks().filter(({ authenticate }) => authenticate).length
  const before = begun()
  g.plant({ greeting: ['grok.com'] })
  assert.equal((await g.known()).state, 'out')
  assert.deepEqual([g.models().filter(({ ended }) => !ended).length, begun()], [2, before], 'nothing begins a sign-in')
})

test('a note that nobody holds blocks nothing, and one that can’t be read blocks for a while', UNIX, async t => {
  const g = place(t)
  g.release()
  mkdirSync(g.folder, { recursive: true })
  const own = { kind: 'check', pid: process.pid, started: startOf(process.pid), boot: bootOf() }
  const dead = spawn(process.execPath, ['-e', ''])
  await once(dead, 'close')
  for (const note of [{ ...own, pid: dead.pid }, { ...own, started: `${own.started}1` }, { ...own, boot: 'an earlier start' }]) {
    writeFileSync(join(g.folder, randomUUID()), JSON.stringify(note))
    assert.equal((await g.known()).state, 'in')
    assert.deepEqual(g.notes(), [])
  }
  const damaged = join(g.folder, randomUUID())
  writeFileSync(damaged, '{"kind":"che')
  assert.deepEqual(await g.known(), { state: 'busy' })
  utimesSync(damaged, new Date(), new Date(Date.now() - 61_000))
  assert.equal((await g.known()).state, 'in')
  assert.deepEqual(g.notes(), [])
})

test('an unknown start of the computer or of a process frees no note while its process lives, and nothing is taken without knowing both', UNIX, async t => {
  const g = place(t)
  const use = { ...grokUse('check', 0), folder: join(g.dir, 'notes') }
  const holder = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'])
  t.after(() => holder.kill('SIGKILL'))
  mkdirSync(use.folder)
  const living = join(use.folder, randomUUID())
  const note = { kind: 'check', pid: holder.pid, started: startOf(holder.pid), boot: bootOf() }
  const own = randomUUID()
  const first = value => { let unasked = true; return () => unasked ? (unasked = false, value) : null }
  for (const [name, written, knows] of [
    ['a boot that isn’t known now', note, { boot: first(bootOf()) }],
    ['a boot that isn’t known now, so that a start says less', note, { boot: first(bootOf()), startNow: () => ' 123' }],
    ['a start that isn’t known now', note, { startNow: () => undefined }],
    ['a boot that wasn’t known then', { ...note, boot: null }, {}],
    ['a start that wasn’t known then', { ...note, started: null }, {}],
    ['a boot that wasn’t known then, and another start', { ...note, boot: null, started: `${note.started}1` }, {}],
  ]) {
    writeFileSync(living, JSON.stringify(written))
    utimesSync(living, new Date(), new Date(Date.now() - 3_600_000))
    assert.equal(await takeUse(use, own, undefined, knows), 'check', name)
    assert.deepEqual(readdirSync(use.folder), [living.split('/').at(-1)], name)
  }
  rmSync(living)
  const dead = spawn(process.execPath, ['-e', ''])
  await once(dead, 'close')
  const behind = randomUUID()
  const carries = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { env: { ...process.env, ...markOf(behind) } })
  t.after(() => carries.kill('SIGKILL'))
  await once(carries, 'spawn')
  await eventually(() => marked(behind), 'the process to carry the mark')
  const ended = { ...note, pid: dead.pid }
  for (const [name, written, found, knows] of [['its boot', { ...ended, boot: null }, null], ['its start', { ...ended, started: null }, null], ['nothing', ended, 'check'], ['the boot now', ended, 'check', { boot: first(bootOf()) }]]) {
    writeFileSync(join(use.folder, behind), JSON.stringify(written))
    assert.equal(await takeUse(use, own, undefined, knows), found, `its process is gone, and ${name} is unknown`)
    dropUse(use, own)
    assert.equal(existsSync(join(use.folder, behind)), !!found)
  }
  dropUse(use, behind)
  for (const knows of [{ boot: () => null }, { start: () => null }]) {
    assert.equal(await takeUse(use, own, undefined, knows), 'unknown')
    assert.deepEqual(readdirSync(use.folder), [])
  }
  let asked = 0
  assert.equal(await takeUse(use, own, undefined, { start: pid => ++asked > 1 ? startOf(pid) : null }), null, 'it asks again')
  dropUse(use, own)
})

test('Legans with other folders that share a sign-in share its notes, which name neither the file nor the person', UNIX, async t => {
  const g = place(t)
  const linked = join(g.dir, 'linked')
  symlinkSync(join(g.dir, 'sign-in'), linked)
  const runner = g.runner('await grokState(g)', { GROK_AUTH_PATH: join(linked, 'auth.json'), LEGAN_HOME: join(g.dir, 'another-legan') })
  await eventually(() => g.models().length === 1, 'the first step')
  assert.deepEqual(await g.known(), { state: 'busy' })
  const [note] = g.notes()
  assert.match(note, /^[0-9a-f-]{36}$/)
  assert.match(g.folder.slice(join(homedir(), '.legan', 'grok', 'in-use').length), /^\/[0-9a-f]{32}$/)
  const path = join(g.folder, note)
  assert.deepEqual([statSync(path).mode & 0o777, statSync(g.folder).mode & 0o777], [0o600, 0o700])
  assert.match(readFileSync(path, 'utf8'), /^\{"kind":"check","pid":\d+,"started":"[^"/]+","boot":"[^"/]+"\}$/)
  g.release()
  await runner.over
  assert.deepEqual(g.notes(), [])
})

test('an orderly stop waits for a living first step, starts nothing new, and waits for nothing else', UNIX, async t => {
  const g = place(t)
  const stops = limit => g.runner(`const first = grokState(g)
await new Promise(ok => process.stdin.once('data', ok))
const began = performance.now()
const settled = grokSettled(${limit})
const checking = grokChecking()
const later = await grokNamed({ ...g, scratch: g.scratch + 'x', seal: String })
await settled
console.log(JSON.stringify({ checking, later: later.state, ms: Math.round(performance.now() - began), still: grokChecking() }))
process.exit()`)
  const waits = stops(20_000)
  await eventually(() => g.models().length === 1, 'the first step')
  waits.stdin.write('stop')
  await sleep(1000)
  assert.equal(waits.said(), '')
  g.release()
  await waits.over
  const { ms, ...said } = JSON.parse(waits.said())
  assert.deepEqual([said, ms >= 900], [{ checking: true, later: 'unclear', still: false }, true])
  assert.equal(g.models().filter(({ ended }) => !ended).length, 1)
  const quick = g.runner(`const began = performance.now()
await grokSettled()
console.log(String(performance.now() - began < 200))`)
  await quick.over
  assert.equal(quick.said(), 'true')
  writeFileSync(join(g.dir, 'holds'), '')
  const hangs = stops(1000)
  await eventually(() => g.models().filter(({ ended }) => !ended).length === 2, 'the next first step')
  hangs.stdin.write('stop')
  await hangs.over
  const { ms: waited, still } = JSON.parse(hangs.said())
  assert.ok(still && waited >= 950 && waited < 5000)
})
