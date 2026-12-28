import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { Refused, Unreachable } from '../api.mjs'
import { legan } from '../home.mjs'
import { hubStore } from '../hub-store.mjs'
import { createUsage } from '../hub-usage.mjs'
import { sendHubUsage } from '../hub-usage-send.mjs'
import { eventually, sleep } from './harness.mjs'

const daysAgo = days => new Date(Date.now() - days * 86_400_000).toISOString().slice(0, 10)
const total = (more = {}) => ({ caller: 'c1', account: 'a1', model: 'm', kind: null, fresh: 1, cached: 2, written: 3, output: 4, requests: 1, notCounted: 0, ...more })

function setup(t) {
  const dir = mkdtempSync(join(tmpdir(), 'legan-hub-usage-'))
  const home = legan(dir)
  home.writeConfig({ server: 'http://127.0.0.1:1', machineId: 'mach_1', name: 'Desktop', token: 'lgn_test' })
  const store = hubStore(home)
  const ctx = {
    home, store, totals: { ledger: 'ledger-one', days: { [daysAgo(0)]: [total()] } }, open: true, answers: [], calls: [], asked: 0, reads: [], lines: [],
    file: join(store.folder, 'usage-sent.json'),
    start(everyMs = 10, more = {}) {
      const ending = new AbortController()
      t.after(() => ending.abort())
      const first = sendHubUsage({ home, api, log: line => ctx.lines.push(line), signal: ending.signal, everyMs, ...more, ...(!ctx.real && { read: async (_, { from }) => {
        ctx.reads.push(from)
        return ctx.totals && { ...ctx.totals, days: Object.fromEntries(Object.entries(ctx.totals.days).filter(([day]) => day >= from)) }
      } }) })
      return { first, stop: () => ending.abort() }
    },
    async once() {
      const { first, stop } = ctx.start(60_000)
      await first
      stop()
      return ctx.calls.splice(0)
    },
  }
  const api = {
    me: async () => { ctx.asked++; return { hub: ctx.open } },
    hub: {
      async usage(body) {
        const answer = ctx.answers.shift()
        if (answer === 'before') throw new Unreachable('gone')
        ctx.calls.push(structuredClone(body))
        if (answer) throw answer
        if (ctx.refuses?.(body)) throw new Refused(ctx.status ?? 400, 'refused', 'Not this.')
      },
    },
  }
  store.saveAccounts([{ id: 'a1', kind: 'key', label: 'Work key', form: 'anthropic', address: 'https://provider.example', key: 'sk-planted-provider-key-0123456789', models: null, on: true }])
  store.saveCallers([{ id: 'c1', name: 'Mi\u001Bni', hash: 'a'.repeat(64), device: { id: 'n1', user: '7' } }, { id: 'c2', name: 'sk-planted-in-a-name-0123456789', hash: 'b'.repeat(64), device: { id: 'n2', user: '7' } }])
  store.saveJoined([{ id: 'join_1', name: 'Laptop', hash: 'c'.repeat(64), device: { id: 'n3', user: '7' } }, { id: 'join_2', name: 'Idle', hash: 'd'.repeat(64), device: { id: 'n4', user: '7' } }])
  t.after(async () => { await sleep(20); rmSync(dir, { recursive: true, force: true }) })
  return ctx
}
const daysOf = calls => calls.map(({ days }) => days.map(({ day }) => day))

test('the totals go out with their names, without an address, a hash or a key, and only once', async t => {
  const ctx = setup(t)
  const totals = [total(), total({ caller: 'c2' }), total({ caller: 'join_1' })]
  ctx.totals.days = { [daysAgo(0)]: totals }
  assert.deepEqual(await ctx.once(), [{ ledger: 'ledger-one', names: { c1: 'Mi ni', join_1: 'Laptop', a1: 'Work key' }, days: [{ day: daysAgo(0), totals }] }])
  assert.deepEqual(await ctx.once(), [])
  assert.doesNotMatch(readFileSync(ctx.file, 'utf8'), /Mini|Laptop|Work|sk-/)
})

test('only the days that changed since the last yes go out, also after a new start', async t => {
  const ctx = setup(t)
  ctx.totals.days = { [daysAgo(200)]: [total()], [daysAgo(1)]: [total()], [daysAgo(0)]: [total()] }
  assert.deepEqual(daysOf(await ctx.once()), [[daysAgo(0), daysAgo(1), daysAgo(200)]])
  ctx.totals.days[daysAgo(0)] = [total({ requests: 2 })]
  assert.deepEqual(daysOf(await ctx.once()), [[daysAgo(0)]])

  ctx.start()
  await eventually(() => ctx.reads.length > 8, 'more rounds')
  assert.equal(ctx.calls.length, 0)
  assert.equal(ctx.asked, 3)
  assert.equal(ctx.reads.at(-1), daysAgo(8))
  ctx.totals.days[daysAgo(1)] = [total({ requests: 3 })]
  await eventually(() => ctx.calls.length, 'the changed day')
  await sleep(50)
  assert.deepEqual(daysOf(ctx.calls), [[daysAgo(1)]])
})

test('a new count, and a computer that was paired again, send everything again', async t => {
  const ctx = setup(t)
  ctx.totals.days[daysAgo(100)] = [total()]
  const all = [[daysAgo(0), daysAgo(100)]]
  ctx.start()
  await eventually(() => ctx.calls.length === 1 && ctx.reads.at(-1) === daysAgo(8), 'the first call')
  ctx.totals = { ...ctx.totals, ledger: 'ledger-two' }
  await eventually(() => ctx.calls.length === 2, 'the call for the new count')
  assert.equal(ctx.calls[1].ledger, 'ledger-two')
  assert.deepEqual(daysOf([ctx.calls[1]]), all)
  ctx.home.writeConfig({ ...ctx.home.readConfig(), machineId: 'mach_2' })
  await eventually(() => ctx.calls.length === 3, 'the call of the computer’s new id')
  assert.deepEqual(daysOf([ctx.calls[2]]), all)
})

test('a lost call and a lost answer are sent again, with one line in the log', async t => {
  const ctx = setup(t)
  ctx.answers = ['before', 'before', new Unreachable('no answer')]
  ctx.start()
  await eventually(() => ctx.calls.length === 2, 'the call that got a yes')
  await sleep(50)
  assert.equal(ctx.calls.length, 2)
  assert.deepEqual(ctx.calls[0], ctx.calls[1])
  assert.deepEqual(ctx.lines, ['hub: the count waits: gone'])
})

test('nothing goes out while hubs are closed, on a server without them, or from a computer that is no hub', async t => {
  const ctx = setup(t)
  ctx.open = undefined
  const { stop } = ctx.start()
  await eventually(() => ctx.asked >= 3, 'three questions')
  assert.equal(ctx.calls.length, 0)
  assert.deepEqual(ctx.reads.filter(from => from <= daysAgo(0)), [])
  ctx.open = true
  ctx.answers = [new Refused(403, 'hub_closed', 'closed')]
  await eventually(() => ctx.calls.length === 2, 'the call after the hub was opened')
  stop()

  ctx.calls = []
  ctx.totals = null
  const { asked } = ctx
  assert.deepEqual(await ctx.once(), [])
  assert.equal(ctx.asked, asked)
})

test('a year goes out in calls that the server takes, and a day it never takes stops no other day', async t => {
  const ctx = setup(t)
  const many = Array.from({ length: 900 }, (_, i) => total({ model: `m${i}` }))
  ctx.totals.days = Object.fromEntries(Array.from({ length: 365 }, (_, i) => [daysAgo(i), i < 5 ? many : [total()]]))
  const calls = await ctx.once()
  assert.deepEqual(daysOf(calls).flat(), Array.from({ length: 365 }, (_, i) => daysAgo(i)))
  for (const { days } of calls) assert.ok(days.length <= 31 && days.reduce((sum, { totals }) => sum + totals.length, 0) <= 2000)

  ctx.totals.days = { [daysAgo(0)]: [total({ requests: 9 })], [daysAgo(1)]: [total({ requests: 9 })], [daysAgo(2)]: [total({ requests: 9 })] }
  ctx.refuses = ({ days }) => days.some(({ day }) => day === daysAgo(1))
  assert.deepEqual(daysOf(await ctx.once()), [[daysAgo(0), daysAgo(1), daysAgo(2)], [daysAgo(0)], [daysAgo(1)], [daysAgo(2)]])
  assert.deepEqual(ctx.lines, [`hub: Legan didn’t take the count of ${daysAgo(1)}: Not this.`])
})

test('a count that is too large for one call goes out day by day, and only the day that is too large alone waits', async t => {
  const ctx = setup(t)
  ctx.status = 413
  ctx.totals.days = Object.fromEntries([0, 1, 2].map(ago => [daysAgo(ago), [total()]]))
  ctx.refuses = ({ days }) => days.length > 1 || days[0].day === daysAgo(1)
  assert.deepEqual(daysOf(await ctx.once()), [[daysAgo(0), daysAgo(1), daysAgo(2)], [daysAgo(0)], [daysAgo(1)], [daysAgo(2)]])
  assert.deepEqual(ctx.lines, [`hub: Legan didn’t take the count of ${daysAgo(1)}: Not this.`])
  assert.deepEqual(Object.keys(JSON.parse(readFileSync(ctx.file, 'utf8')).days).sort(), [daysAgo(2), daysAgo(0)])
})

test('a day that was refused is tried again after a while and after a new start, with one line in the log', async t => {
  const ctx = setup(t)
  const [refused, taken] = [daysAgo(20), daysAgo(0)]
  ctx.totals.days = { [refused]: [total()], [taken]: [total()] }
  ctx.refuses = ({ days }) => days.some(({ day }) => day === refused)
  const { stop } = ctx.start(10, { againMs: 60_000 })
  await eventually(() => ctx.reads.length > 6, 'more rounds')
  assert.deepEqual(daysOf(ctx.calls), [[taken, refused], [taken], [refused]])
  assert.equal(ctx.reads.at(-1), daysAgo(8))
  stop()

  ctx.calls = []
  ctx.lines = []
  ctx.start(10, { againMs: 100 })
  await eventually(() => ctx.calls.length === 3, 'two more tries')
  assert.deepEqual(daysOf(ctx.calls), [[refused], [refused], [refused]])
  assert.deepEqual(ctx.lines, [`hub: Legan didn’t take the count of ${refused}: Not this.`])
  ctx.refuses = null
  await eventually(() => ctx.calls.length === 4, 'the try that got a yes')
  await sleep(250)
  assert.equal(ctx.calls.length, 4)
  assert.equal(ctx.reads.at(-1), daysAgo(8))
  ctx.calls = []
  assert.deepEqual(await ctx.once(), [])
})

test('names are cleaned before they are kept', async t => {
  const ctx = setup(t)
  const long = 'x'.repeat(24)
  const odd = [`mini_sk-${long}`, `minisk-${long}`, `ghp_${long}`, `AIza${long.repeat(2)}`, `https://me:${long}@mini.example`, `https://me:${'x'.repeat(110)}@mini.example`, 'Mini \uD800']
  ctx.store.saveCallers([...odd, 'Mini \u{1F5A5}'].map((name, i) => ({ id: `c${i}`, name, hash: 'a'.repeat(64), device: { id: `n${i}`, user: '7' } })))
  const day = [...odd, ''].map((_, i) => total({ caller: `c${i}` }))
  ctx.totals.days = { [daysAgo(0)]: day }
  const [{ names, days }] = await ctx.once()
  assert.deepEqual(Object.keys(names).toSorted(), ['a1', `c${odd.length}`])
  assert.equal(days[0].totals.length, day.length)
})

test('a server that doesn’t know this call yet gets the count later', async t => {
  const ctx = setup(t)
  ctx.answers = [new Refused(404, 'not_found', 'Nothing is here.')]
  ctx.start()
  await eventually(() => ctx.calls.length === 2, 'the second try')
  assert.deepEqual(ctx.calls[0], ctx.calls[1])
})

test('a hub that is removed while a call is open gets no new folder', async t => {
  const ctx = setup(t)
  ctx.refuses = () => { rmSync(ctx.store.folder, { recursive: true }); return false }
  assert.equal((await ctx.once()).length, 1)
  assert.equal(existsSync(ctx.store.folder), false)
})

test('what the hub’s own store counted goes out, and so does a day that a new start of the hub made again', async t => {
  const ctx = setup(t)
  ctx.real = true
  const noon = days => { const at = new Date(); at.setDate(at.getDate() - days); at.setHours(12, 0, 0, 0); return at }
  const count = async starts => {
    const usage = createUsage({ home: ctx.home, log: line => ctx.lines.push(line), saveMs: 1 })
    await usage.start()
    for (const start of starts) usage.add({ start, caller: 'c1', account: 'a1', model: 'm', kind: null, fresh: 5, cached: 6, written: 7, output: 8, counted: true, result: 'done' })
    await usage.close()
  }
  await count([noon(5), noon(0), noon(0)])
  ctx.start()
  await eventually(() => ctx.calls.length === 1, 'the first call')
  assert.deepEqual(ctx.calls[0].days.map(({ totals }) => totals), [[total({ fresh: 10, cached: 12, written: 14, output: 16, requests: 2 })], [total({ fresh: 5, cached: 6, written: 7, output: 8 })]])
  await sleep(50)
  await count([noon(5)])
  assert.deepEqual(ctx.lines, [])
  await eventually(() => ctx.calls.length === 2, 'the older day')
  assert.deepEqual(ctx.calls[1].days, [{ day: ctx.calls[0].days[1].day, totals: [total({ fresh: 10, cached: 12, written: 14, output: 16, requests: 2 })] }])
  assert.equal(ctx.calls[1].ledger, ctx.calls[0].ledger)
  assert.deepEqual(ctx.lines, [])
})

test('a name that holds a stored value does not go out', async t => {
  const ctx = setup(t)
  const stored = 'QZ'.repeat(12)
  ctx.home.writeConfig({ ...ctx.home.readConfig(), token: stored })
  const callers = Array.from({ length: stored.length + 1 }, (_, at) => ({ id: `s${at}`, name: `${'x'.repeat(99 - at)} ${stored} and more`, hash: 'e'.repeat(64), device: { id: 'n5', user: '7' } }))
  ctx.store.saveCallers([...callers, { id: 'c1', name: 'Mini', hash: 'a'.repeat(64), device: { id: 'n1', user: '7' } }])
  ctx.totals.days = { [daysAgo(0)]: [total(), ...callers.map(({ id }) => total({ caller: id }))] }
  assert.deepEqual((await ctx.once()).map(({ names }) => names), [{ c1: 'Mini', a1: 'Work key' }])
})

test('a long name goes out and ends with a whole character', async t => {
  const ctx = setup(t)
  const signs = [['👋', 1], ['👍🏽', 3], ['Ễ'.normalize('NFD'), 2]]
  const callers = signs.map(([sign, room], at) => ({ id: `s${at}`, name: `${'x'.repeat(100 - room)}${sign} and more`, hash: 'e'.repeat(64), device: { id: 'n5', user: '7' } }))
  ctx.store.saveCallers(callers)
  ctx.totals.days = { [daysAgo(0)]: callers.map(({ id }) => total({ caller: id })) }
  const [{ names }] = await ctx.once()
  assert.deepEqual(callers.map(({ id }) => names[id]), signs.map(([, room]) => 'x'.repeat(100 - room)))
})
