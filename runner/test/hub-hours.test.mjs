import './made-up-homes.mjs'
import assert from 'node:assert/strict'
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { Refused } from '../api.mjs'
import { legan } from '../home.mjs'
import { quarterOf, readHours } from '../hub-hours.mjs'
import { hubStore } from '../hub-store.mjs'
import { createUsage, firstOf } from '../hub-usage.mjs'
import { sendHubUsage } from '../hub-usage-send.mjs'

const USED = { caller: 'c1', account: 'a1', model: 'm', kind: null, fresh: 1, cached: 2, written: 3, output: 4, counted: true, result: 'done' }
const at = (daysAgo, hour, minute = 0) => {
  const date = new Date()
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() - daysAgo, hour, minute)
}
const today = () => firstOf(1, new Date())
const yesterday = () => firstOf(2, new Date())

function setup(t) {
  const dir = mkdtempSync(join(tmpdir(), 'legan-hub-hours-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const home = legan(dir)
  home.writeConfig({ server: 'http://127.0.0.1:1', machineId: 'mach_1', name: 'Desktop', token: 'lgn_test' })
  const calls = []
  const ctx = {
    home, calls, refuses: () => false, records: join(home.home, 'hub', 'usage', 'records'), sent: join(hubStore(home).folder, 'usage-sent.json'),
    async count(...starts) {
      const usage = createUsage({ home, log: line => assert.fail(line), saveMs: 1 })
      await usage.start()
      for (const start of starts) usage.add({ start, ...USED })
      await usage.close()
    },
    async once(hoursOf) {
      const ending = new AbortController()
      const usage = async body => {
        calls.push(structuredClone(body))
        if (ctx.refuses(body)) throw new Refused(400, 'refused', 'Not this.')
      }
      await sendHubUsage({ home, api: { me: async () => ({ hub: true }), hub: { usage } }, log() {}, signal: ending.signal, everyMs: 60_000, ...(hoursOf && { hoursOf }) })
      ending.abort()
      return calls.splice(0)
    },
  }
  return ctx
}

const hour = (start, requests = 1) => ({ at: quarterOf(start), tokens: 10 * requests, requests })

test('a hub that starts again in another time zone sends the same work under the same quarters of an hour', async t => {
  const { TZ } = process.env
  t.after(() => { if (TZ === undefined) delete process.env.TZ; else process.env.TZ = TZ })
  const ctx = setup(t)
  assert.deepEqual(['10:00:00.000', '10:14:59.999', '10:47:31.250'].map(time => quarterOf(`2026-12-29T${time}Z`)), ['10:00', '10:00', '10:45'].map(time => `2026-12-29T${time}:00.000Z`))
  process.env.TZ = 'UTC'
  await ctx.count(new Date())
  const sent = new Map()
  for (const zone of ['UTC', 'Asia/Kolkata', 'Asia/Kathmandu', 'Asia/Ho_Chi_Minh']) {
    process.env.TZ = zone
    rmSync(ctx.sent, { force: true })
    for (const { hours = [] } of await ctx.once()) for (const one of hours) sent.set(one.at, one)
  }
  assert.deepEqual([...sent.values()].map(({ tokens, requests }) => [tokens, requests]), [[10, 1]])
})

test('the hours of today and yesterday go out beside the totals, with the same sum, and only once', async t => {
  const ctx = setup(t)
  await ctx.count(at(2, 9), at(1, 9), at(1, 9, 14), at(0, 0), at(0, 0, 10))
  const [call, ...more] = await ctx.once()
  assert.equal(more.length, 0)
  assert.deepEqual(call.hours, [hour(at(1, 9), 2), hour(at(0, 0), 2)])
  assert.equal(call.days.length, 3)
  const recent = call.days.filter(({ day }) => day >= yesterday()).flatMap(({ totals }) => totals)
  assert.equal(recent.reduce((sum, { fresh, cached, written, output }) => sum + fresh + cached + written + output, 0), call.hours.reduce((sum, { tokens }) => sum + tokens, 0))
  assert.deepEqual(await ctx.once(), [])
  await ctx.count(at(0, 0, 12))
  assert.deepEqual((await ctx.once()).map(({ days, hours }) => [days.map(({ day }) => day), hours]), [[[today()], [hour(at(1, 9), 2), hour(at(0, 0), 3)]]])
})

test('days that went out before hours were counted send their hours with the newest day', async t => {
  const ctx = setup(t)
  await ctx.count(at(1, 9), at(0, 0))
  await ctx.once()
  const { hours, ...before } = JSON.parse(readFileSync(ctx.sent, 'utf8'))
  assert.ok(hours)
  writeFileSync(ctx.sent, JSON.stringify(before))
  assert.deepEqual((await ctx.once()).map(call => [call.days.map(({ day }) => day), call.hours]), [[[today()], [hour(at(1, 9)), hour(at(0, 0))]]])
  assert.deepEqual(await ctx.once(), [])
})

test('hours whose day was refused go out with another day', async t => {
  const ctx = setup(t)
  await ctx.count(at(1, 9), at(0, 0))
  ctx.refuses = ({ days }) => days.some(({ day }) => day === today())
  const calls = await ctx.once()
  assert.deepEqual(calls.map(({ days, hours }) => [days.map(({ day }) => day), !!hours]), [[[today(), yesterday()], true], [[today()], true], [[yesterday()], false]])
  assert.equal(JSON.parse(readFileSync(ctx.sent, 'utf8')).hours, undefined)
  ctx.refuses = () => false
  assert.deepEqual((await ctx.once()).map(({ days, hours }) => [days.map(({ day }) => day), hours.length]), [[[today()], 2]])
})

test('a request written twice counts once, and a broken line or a missing day counts nothing', async t => {
  const ctx = setup(t)
  assert.deepEqual(await readHours(ctx.home, [yesterday(), today()]), [])
  mkdirSync(ctx.records, { recursive: true })
  const row = { id: 'one', at: at(0, 0, 5).toISOString(), day: today(), ...USED }
  const begun = { begun: 'two', at: row.at, day: row.day, caller: 'c1', account: 'a1', model: 'm', kind: null }
  appendFileSync(join(ctx.records, `${today()}.jsonl`), [row, row, begun, { ...row, id: 'three', at: 'soon' }].map(one => JSON.stringify(one)).join('\n') + '\n{"id":"fo')
  assert.deepEqual(await readHours(ctx.home, [yesterday(), today()]), [hour(at(0, 0))])
})

test('a hub that moved west sends only the newest quarters that the server takes, with its day counts', async t => {
  const ctx = setup(t)
  await ctx.count(at(0, 0))
  const quarters = Array.from({ length: 220 }, (_, i) => ({ at: new Date(Date.parse('2026-12-27T17:00:00.000Z') + i * 15 * 60_000).toISOString(), tokens: 1, requests: 1 }))
  const [call, ...more] = await ctx.once(async () => quarters)
  assert.equal(more.length, 0)
  assert.deepEqual(call.hours, quarters.slice(20))
  assert.deepEqual(call.days.map(({ day }) => day), [today()])
})
