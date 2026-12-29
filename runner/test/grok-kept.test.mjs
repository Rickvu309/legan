import './made-up-homes.mjs'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import test from 'node:test'
import { bootOf, startOf } from '../family.mjs'
import { grokUse } from '../grok-account.mjs'
import { UNUSED_DAYS, clearLeft, clearOwnRuns, openGrokHome, removeUnused } from '../grok-home.mjs'
import { fakeAgent } from './fake-agents.mjs'
import { withEnv } from './harness.mjs'

const UNIX = { skip: process.platform === 'win32' }
const GROK = `console.log(JSON.stringify({ grokVersion: '1.0.121', hooks: [{ event: 'pre_tool_use', target: '/bin/sh', source: { path: process.env.GROK_HOME + '/hooks' } }] }))`
const HOUR = 60 * 60 * 1000
const DAY = 24 * HOUR

function computer(t) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'legan-grok-kept-')))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const at = path => join(dir, path)
  for (const path of ['legan/tasks/one', 'me', 'bin', 'apart/sessions']) mkdirSync(at(path), { recursive: true })
  withEnv(t, { HOME: at('me'), LEGAN_HOME: at('legan'), GROK_HOME: undefined, GROK_AUTH_PATH: undefined })
  for (const name of ['GROK_HOME', 'GROK_AUTH_PATH']) delete process.env[name]
  const command = fakeAgent(at('bin'), 'grok', GROK)
  const open = conversation => openGrokHome({ command, cwd: at('legan/tasks/one'), conversation })
  const kept = id => at(`legan/grok/conversations/${id}`)
  const used = id => at(`legan/grok/used/${id}`)
  const talk = async (id = randomUUID()) => {
    const { env, close } = await open(id)
    mkdirSync(join(env.GROK_HOME, 'sessions'), { recursive: true })
    writeFileSync(join(env.GROK_HOME, 'sessions/history'), id)
    close()
    return id
  }
  const start = Date.now()
  const look = (days, busy = () => []) => removeUnused({ busy, now: start + days * DAY })
  const stays = ids => ids.map(id => existsSync(join(kept(id), 'sessions/history')))
  return { at, open, kept, used, talk, look, stays }
}

test('a conversation goes after 30 days without use, seen twice a day apart, and nothing of it is left', UNIX, async t => {
  const { at, talk, look, stays } = computer(t)
  assert.equal(UNUSED_DAYS, 30)
  const id = await talk()
  for (const day of [0, 1, 29.9, 30.1, 30.2, 31]) { await look(day); assert.deepEqual(stays([id]), [true], String(day)) }
  await look(31.2)
  for (const folder of ['conversations', 'used', 'runs']) assert.deepEqual(readdirSync(at(`legan/grok/${folder}`)), [], folder)
})

test('a conversation that was used again counts from then on', UNIX, async t => {
  const { talk, look, stays, used } = computer(t)
  const id = await talk()
  const earlier = JSON.parse(readFileSync(used(id), 'utf8')).used
  writeFileSync(used(id), JSON.stringify({ used: earlier - 40 * DAY }))
  await look(0)
  await talk(id)
  await look(1.1)
  await look(29)
  assert.deepEqual(stays([id]), [true])
  assert.equal(statSync(used(id)).mode & 0o777, 0o600)
})

test('the last use is written when a run starts and again when it ends', UNIX, async t => {
  const { open, talk, used } = computer(t)
  const id = await talk()
  const long = () => writeFileSync(used(id), JSON.stringify({ used: 1, old: 2 }))
  const isNow = () => { const { used: at, old } = JSON.parse(readFileSync(used(id), 'utf8')); return Date.now() - at < HOUR && old === undefined }
  long()
  const { close } = await open(id)
  assert.equal(isNow(), true)
  long()
  close()
  assert.equal(isNow(), true)
  long()
  close()
  assert.equal(isNow(), false)
})

test('a clock that jumps ahead removes nothing on the first look, nor after it is right again', UNIX, async t => {
  const { talk, look, stays } = computer(t)
  const id = await talk()
  await look(4000)
  assert.deepEqual(stays([id]), [true])
  await look(1)
  await look(29)
  assert.deepEqual(stays([id]), [true])
  await look(4001.5)
  assert.deepEqual(stays([id]), [true])
})

test('a conversation without a readable time of its last use stays, whatever the dates of its files say', UNIX, async t => {
  const { talk, look, stays, kept, used } = computer(t)
  const ids = await Promise.all(Array.from({ length: 8 }, () => talk()))
  const broken = [null, '', '{', 'null', '{}', '{"used":"1"}', '{"used":null}', JSON.stringify({ used: Date.now() + 9000 * DAY })]
  for (const [i, text] of broken.entries()) {
    if (text === null) rmSync(used(ids[i]))
    else writeFileSync(used(ids[i]), text)
  }
  for (const id of ids) for (const path of [join(kept(id), 'sessions/history'), join(kept(id), 'sessions'), kept(id)]) utimesSync(path, 0, 0)
  for (const day of [40, 42, 44]) await look(day)
  assert.deepEqual(stays(ids), broken.map(() => true))
})

test('a conversation that runs never goes, nor one that waits or is about to be continued', UNIX, async t => {
  const { open, talk, look, stays } = computer(t)
  const [runs, waits, other] = [await talk(), await talk(), await talk()]
  const running = await open(runs)
  const asked = []
  const busy = () => { asked.push(1); return [waits, null, undefined] }
  for (const day of [40, 42]) await look(day, busy)
  assert.deepEqual(stays([runs, waits, other]), [true, true, false])
  assert.ok(asked.length > 0)
  running.close()
  await look(80)
  assert.deepEqual(stays([runs, waits]), [true, true])
  await look(82)
  assert.deepEqual(stays([runs, waits]), [false, false])
})

test('work that comes while old conversations go is asked for right before each one', UNIX, async t => {
  const { talk, look, stays } = computer(t)
  const ids = [await talk(), await talk(), await talk()]
  await look(40)
  let saved = null
  await look(42, () => { const left = ids.filter(id => stays([id])[0]); if (left.length === 1) saved = left[0]; return saved ? [saved] : [] })
  assert.ok(saved)
  assert.deepEqual(ids.filter(id => stays([id])[0]), [saved])
})

test('only folders with a name of the runner go, and what lies behind a link stays', UNIX, async t => {
  const { at, talk, look, kept, used } = computer(t)
  const [inside, linked, file] = [await talk(), randomUUID(), randomUUID()]
  writeFileSync(at('apart/sessions/theirs'), 'theirs')
  symlinkSync(at('apart'), kept(linked))
  symlinkSync(at('apart'), join(kept(inside), 'sessions/way'))
  writeFileSync(kept(file), 'a file')
  const odd = ['notes', `${randomUUID()}.old`, randomUUID().toUpperCase(), 'talk-1']
  for (const name of odd) mkdirSync(join(kept(name), 'sessions'), { recursive: true })
  for (const name of [linked, file, ...odd]) writeFileSync(used(name), JSON.stringify({ used: Date.now() }))
  for (const day of [40, 42, 44]) await look(day)
  assert.deepEqual(readdirSync(at('legan/grok/conversations')).sort(), [linked, file, ...odd].sort())
  assert.equal(readFileSync(at('apart/sessions/theirs'), 'utf8'), 'theirs')
})

test('nothing goes when a folder on the way is a link or is not there', UNIX, async t => {
  const { at, talk, look } = computer(t)
  await look(40)
  assert.equal(existsSync(at('legan/grok')), false)
  const id = await talk()
  for (const folder of ['conversations', 'used', 'runs']) {
    renameSync(at(`legan/grok/${folder}`), at(`apart/${folder}`))
    symlinkSync(at(`apart/${folder}`), at(`legan/grok/${folder}`))
    for (const day of [40, 42, 44]) await look(day)
    rmSync(at(`legan/grok/${folder}`))
    renameSync(at(`apart/${folder}`), at(`legan/grok/${folder}`))
    assert.equal(readFileSync(at(`legan/grok/conversations/${id}/sessions/history`), 'utf8'), id, folder)
  }
})

test('what is left of a run goes also when its number belongs to another process now, but stays where that isn’t known, whatever the clock says', UNIX, async t => {
  const { at, open } = computer(t)
  const other = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'])
  t.after(() => other.kill('SIGKILL'))
  const old = new Date(Date.now() - 400 * DAY)
  const left = name => {
    const path = at(`legan/grok/runs/${name}`)
    mkdirSync(join(path, 'sessions'), { recursive: true })
    utimesSync(path, old, old)
    return path
  }
  const mine = await open()
  const name = basename(mine.env.GROK_HOME)
  const [, maker] = name.split('-')
  assert.match(maker, /^[0-9a-f]{8}$/)
  const itsOwn = createHash('sha256').update(`${bootOf()} ${startOf(other.pid)}`).digest('hex').slice(0, 8)
  const by = (pid, mark) => left(`${pid}-${mark}${randomUUID().slice(8)}`)
  const goes = [by(process.pid, maker), by(process.pid, '12345678'), by(other.pid, maker)]
  const stays = [by(other.pid, itsOwn), by(other.pid, '00000000'), left('odd')]
  await clearLeft()
  assert.deepEqual([goes, stays, [mine.env.GROK_HOME]].map(paths => paths.map(path => existsSync(path))), [[false, false, false], [true, true, true], [true]])
  clearOwnRuns()
  assert.deepEqual([existsSync(mine.env.GROK_HOME), ...stays.map(path => existsSync(path))], [false, true, true, true])
})

test('what an ended runner left beside its conversations goes, but nothing while a living program may use it', UNIX, async t => {
  const { at, open, kept, talk, stays } = computer(t)
  const ids = [await talk(), await talk(), randomUUID()]
  const [, , empty] = ids
  for (const id of ids) {
    mkdirSync(join(kept(id), 'logs'), { recursive: true })
    writeFileSync(join(kept(id), 'logs/unified.jsonl'), 'made-up-user')
  }
  const chat = at(`legan/grok/runs/999999999-${randomUUID()}`)
  mkdirSync(join(chat, 'logs'), { recursive: true })
  const { folder } = grokUse()
  mkdirSync(folder, { recursive: true })
  const note = join(folder, randomUUID())
  writeFileSync(note, JSON.stringify({ kind: 'run', pid: process.pid, started: startOf(process.pid), boot: bootOf() }))
  await clearLeft({ waitMs: 0 })
  assert.deepEqual([...ids.map(id => existsSync(join(kept(id), 'logs'))), existsSync(chat)], [true, true, true, true])
  rmSync(note)
  const { close } = await open(ids[1])
  await clearLeft()
  assert.deepEqual(readdirSync(kept(ids[0])), ['sessions'])
  assert.ok(existsSync(join(kept(ids[1]), 'limits.json')))
  assert.deepEqual([existsSync(kept(empty)), existsSync(chat), readdirSync(folder)], [false, false, []])
  close()
  assert.deepEqual([readdirSync(kept(ids[1])), stays(ids.slice(0, 2))], [['sessions'], [true, true]])
})
