import './made-up-homes.mjs'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { appendFileSync, chmodSync, existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import { once } from 'node:events'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { legan } from '../home.mjs'
import { createHub } from '../hub-listen.mjs'
import { createLogLimit, hubLog } from '../hub-log.mjs'

const UNIX = { skip: process.platform === 'win32' && 'A Windows computer can’t be a hub.' }
const DAY_MS = 24 * 60 * 60_000
const NOW = Date.now()
const MODULE = new URL('../hub-log.mjs', import.meta.url).href

const lineOf = (days, text, now = NOW) => `${new Date(now - days * DAY_MS).toISOString()} ${text}\n`

function place(t) {
  const dir = mkdtempSync(join(tmpdir(), 'legan-hub-log-'))
  const home = legan(dir)
  home.ensure()
  t.after(() => {
    chmodSync(dir, 0o700)
    rmSync(dir, { recursive: true, force: true })
  })
  const [file, aside] = [join(dir, 'hub.log'), join(dir, 'hub.log.1')]
  const said = []
  let now = NOW
  const limit = (more = {}) => createLogLimit({ home, log: line => said.push(line), now: () => now, ...more })
  return { dir, home, file, aside, said, limit, read: (from = file) => readFileSync(from, 'utf8'), pass: ms => { now += ms }, names: () => readdirSync(dir).filter(name => name.startsWith('hub.log')).sort() }
}

test('a line of 29 days stays and one of 31 goes, in the log and in the copy that was moved aside, and only there', UNIX, t => {
  const p = place(t)
  const lines = [lineOf(31, 'gone'), lineOf(29, 'stays'), lineOf(0, 'new')]
  for (const file of [p.file, p.aside, p.home.log]) writeFileSync(file, lines.join(''), { mode: 0o600 })
  p.limit()()
  assert.deepEqual([p.read(), p.read(p.aside), p.read(p.home.log)], [lines.slice(1).join(''), lines.slice(1).join(''), lines.join('')])
  assert.deepEqual([p.said, p.names()], [[], ['hub.log', 'hub.log.1']])
  for (const file of [p.file, p.aside]) assert.equal(statSync(file).mode & 0o777, 0o600)
})

test('the limit runs at the start and once a day, so no line gets older than 30 days while the hub runs', UNIX, t => {
  const p = place(t)
  const limit = p.limit()
  writeFileSync(p.file, lineOf(0, 'first'))
  limit()
  for (let hour = 1; hour <= 30 * 24; hour++) {
    p.pass(60 * 60_000)
    limit()
    if (hour <= 29 * 24) assert.equal(p.read(), lineOf(0, 'first'))
  }
  assert.equal(p.read(), '')
  const [old, late] = [lineOf(-0.5, 'old'), lineOf(-2, 'late')]
  writeFileSync(p.file, old + late)
  p.pass(DAY_MS - 1)
  limit()
  assert.equal(p.read(), old + late)
  p.pass(1)
  limit()
  assert.equal(p.read(), late)
})

test('a line whose time can’t be read stays and is counted, and an unfinished last line is not cut', UNIX, t => {
  const p = place(t)
  const odd = ['no time at all\n', '2020-13-45T99:00:00.000Z not a time\n', '\n', '2020-01-01 only a day\n']
  writeFileSync(p.file, lineOf(40, 'gone — ü🎉') + odd.join('') + lineOf(1, 'stays — ü🎉') + lineOf(50, 'unfinished').slice(0, 30))
  p.limit()()
  assert.equal(p.read(), odd.join('') + lineOf(1, 'stays — ü🎉') + lineOf(50, 'unfinished').slice(0, 30))
  assert.deepEqual(p.said, ['hub: 4 lines of the log had no time that can be read, so they stay longer than 30 days.'])
})

test('a moved copy with only old lines goes, and a hub without a log gets none', UNIX, t => {
  const p = place(t)
  p.limit()()
  assert.deepEqual([p.names(), p.said], [[], []])
  writeFileSync(p.aside, lineOf(31, 'gone'))
  p.limit()()
  assert.deepEqual([p.names(), p.said], [[], []])
})

test('a line that arrives while the limit runs is kept whole', UNIX, t => {
  const p = place(t)
  const write = hubLog(p.home)
  writeFileSync(p.file, lineOf(31, 'gone') + lineOf(1, 'stays'))
  p.limit({ before: file => { if (file === p.file) write('meanwhile') } })()
  const lines = p.read().split('\n')
  assert.deepEqual([lines[0] + '\n', lines[1].slice(25), lines.length], [lineOf(1, 'stays'), 'meanwhile', 3])
  assert.deepEqual(p.said, [])
})

test('a log that is moved aside while the limit runs loses no line, and its old line goes in the same run', UNIX, t => {
  const p = place(t)
  const write = hubLog(p.home, { limit: 10 })
  writeFileSync(p.file, lineOf(31, 'gone') + lineOf(1, 'stays'))
  let moved = false
  p.limit({ before: file => {
    if (moved || file !== p.file) return
    moved = true
    write('meanwhile')
  } })()
  assert.ok(moved)
  assert.equal(p.read(p.aside), lineOf(1, 'stays'))
  assert.match(p.read(), /^\S+ meanwhile\n$/)
  assert.deepEqual(p.said, [])
})

test('several processes write, one moves the log aside, and the limit runs all the time: each line is there once and whole', UNIX, async t => {
  const p = place(t)
  const each = 600
  const program = `const { hubLog } = await import(${JSON.stringify(MODULE)}); const write = hubLog({ home: process.argv[1] }, { limit: 60_000 }); for (let n = 0; n < ${each}; n++) { write(process.argv[2] + ' ' + n + ' ' + 'x'.repeat(20)); if (n % 20 === 0) await new Promise(ok => setTimeout(ok, 1)) }`
  writeFileSync(p.file, '', { mode: 0o600 })
  const children = ['a', 'b', 'c'].map(name => spawn(process.execPath, ['--input-type=module', '-e', program, p.dir, name], { stdio: ['ignore', 'inherit', 'inherit'] }))
  const ended = Promise.all(children.map(child => once(child, 'exit')))
  let runs = 0
  const old = () => appendFileSync(p.file, lineOf(31, 'gone', Date.now()), { mode: 0o600 })
  const limit = () => p.limit({ now: Date.now })()
  for (; children.some(child => child.exitCode === null && child.signalCode === null); runs++) {
    old()
    limit()
    await new Promise(ok => setTimeout(ok, 1))
  }
  assert.deepEqual((await ended).map(([code]) => code), [0, 0, 0])
  limit()
  const lines = [p.aside, p.file].filter(file => existsSync(file)).flatMap(file => p.read(file).split('\n').filter(Boolean))
  const wanted = ['a', 'b', 'c'].flatMap(name => Array.from({ length: each }, (_, n) => `${name} ${n} ${'x'.repeat(20)}`))
  assert.deepEqual(lines.map(line => line.slice(25)).sort(), wanted.sort())
  assert.ok(existsSync(p.aside), 'the log was moved aside')
  assert.ok(runs > 5, `${runs} runs`)
  assert.deepEqual(p.names(), ['hub.log', 'hub.log.1'])
})

test('when the shorter copy can’t be written to its end, the old log stays and the next line is written', { skip: process.platform !== 'linux' && 'The limit on a file’s size is set with Linux’s shell.' }, async t => {
  const p = place(t)
  const whole = lineOf(31, 'gone', Date.now()) + lineOf(1, 'x'.repeat(200), Date.now()).repeat(200)
  writeFileSync(p.file, whole, { mode: 0o600 })
  const program = `const { createLogLimit } = await import(${JSON.stringify(MODULE)}); createLogLimit({ home: { home: process.argv[1] }, log: line => console.log(line) })(); console.log('still here')`
  const child = spawn('bash', ['-c', 'trap "" XFSZ; ulimit -f 8; exec "$@"', 'bash', process.execPath, '--input-type=module', '-e', program, p.dir], { stdio: ['ignore', 'pipe', 'inherit'] })
  let out = ''
  child.stdout.on('data', part => { out += part })
  assert.deepEqual(await once(child, 'close'), [0, null])
  assert.equal(out, 'hub: couldn’t remove the oldest lines of the log: EFBIG. Legan tries again in an hour.\nstill here\n')
  assert.ok(p.read() === whole)
  assert.deepEqual(p.names(), ['hub.log'])
  hubLog(p.home)('next')
  assert.match(p.read().slice(whole.length), /^\S+ next\n$/)
})

test('in a folder that can’t be written the old log stays and still gets its lines', { skip: UNIX.skip || (process.getuid?.() === 0 && 'root may write everywhere') }, t => {
  const p = place(t)
  const whole = lineOf(31, 'gone') + lineOf(1, 'stays')
  writeFileSync(p.file, whole, { mode: 0o600 })
  chmodSync(p.dir, 0o500)
  p.limit()()
  assert.deepEqual([p.read(), p.said], [whole, ['hub: couldn’t remove the oldest lines of the log: EACCES. Legan tries again in an hour.']])
  hubLog(p.home)('next')
  assert.match(p.read().slice(whole.length), /^\S+ next\n$/)
})

test('after a failure the limit tries again in an hour, and after that once a day', UNIX, t => {
  const p = place(t)
  const old = lineOf(31, 'gone')
  const failure = 'hub: couldn’t remove the oldest lines of the log: ENOSPC. Legan tries again in an hour.'
  let full = true
  let tries = 0
  const limit = p.limit({ before: () => {
    tries++
    if (full) throw Object.assign(new Error('full'), { code: 'ENOSPC' })
  } })
  writeFileSync(p.file, old)
  limit()
  p.pass(60 * 60_000 - 1)
  limit()
  assert.deepEqual([tries, p.said, p.read()], [1, [failure], old])
  p.pass(1)
  limit()
  assert.deepEqual([tries, p.said], [2, [failure, failure]])
  full = false
  p.pass(60 * 60_000)
  limit()
  assert.deepEqual([tries, p.read(), p.said.length], [3, '', 2])
  writeFileSync(p.file, old)
  p.pass(DAY_MS - 1)
  limit()
  assert.equal(p.read(), old)
  p.pass(1)
  limit()
  assert.equal(p.read(), '')
})

test('what a process that was killed left behind stops nothing and goes', UNIX, t => {
  const p = place(t)
  writeFileSync(p.file, lineOf(31, 'gone') + lineOf(1, 'stays'), { mode: 0o600 })
  writeFileSync(`${p.file}.next`, lineOf(31, 'half'))
  writeFileSync(`${p.file}.lock`, '')
  utimesSync(`${p.file}.lock`, new Date(Date.now() - 60_000), new Date(Date.now() - 60_000))
  p.limit()()
  assert.deepEqual([p.read(), p.names(), p.said], [lineOf(1, 'stays'), ['hub.log'], []])
})

test('the hub limits its log when it starts', UNIX, async t => {
  const p = place(t)
  const now = Date.now()
  writeFileSync(p.file, lineOf(31, 'gone', now) + lineOf(1, 'stays', now), { mode: 0o600 })
  const hub = createHub({ home: p.home, network: { held: () => false, address: async () => null, allowed: () => false }, log() {} })
  await hub.start()
  t.after(() => hub.close({ waitMs: 0 }))
  assert.equal(p.read(), lineOf(1, 'stays', now))
})
