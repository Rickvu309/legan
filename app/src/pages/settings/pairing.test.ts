import assert from 'node:assert/strict'
import test from 'node:test'
import { alreadyThere, firstComputers, joinEnds, noticeNew, watchPairing } from './pairing.ts'

test('Add computer offers a retry when the next command cannot be fetched', async t => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 1000 })
  const page = Object.assign(new EventTarget(), { visibilityState: 'visible' as DocumentVisibilityState })
  let command: string | undefined
  let failed = false
  let calls = 0
  const stop = watchPairing(page, async () => {
    if (calls++) throw new Error('Offline')
    return { commands: { unix: 'first' }, expiresAt: new Date(Date.now() + 600_000).toISOString() }
  }, pairing => { command = pairing?.commands['unix'] }, error => { failed = !!error })
  t.after(stop)
  await Promise.resolve()
  assert.equal(command, 'first')
  t.mock.timers.tick(600_000)
  await Promise.resolve()
  assert.equal(failed, true)
  assert.equal(command, undefined)
})

test('An early refresh keeps the command for ten minutes if the next request fails', async t => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 1000 })
  const page = Object.assign(new EventTarget(), { visibilityState: 'visible' as DocumentVisibilityState })
  let command: string | undefined
  let calls = 0
  t.after(watchPairing(page, async () => {
    if (calls++) throw new Error('Offline')
    return { commands: { unix: 'first' }, expiresAt: new Date(Date.now() + 420_000).toISOString() }
  }, pairing => { command = pairing?.commands['unix'] }, () => {}))
  await Promise.resolve()
  t.mock.timers.tick(420_000)
  await Promise.resolve()
  assert.equal(calls, 2)
  assert.equal(command, 'first')
  t.mock.timers.tick(180_000)
  assert.equal(command, undefined)
})

test('The previous command’s timer leaves a refreshed command in place', async t => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 1000 })
  const page = Object.assign(new EventTarget(), { visibilityState: 'visible' as DocumentVisibilityState })
  let command: string | undefined
  let calls = 0
  const stop = watchPairing(page, async () => ({
    commands: { unix: calls++ ? 'second' : 'first' }, expiresAt: new Date(Date.now() + 420_000).toISOString(),
  }), pairing => { command = pairing?.commands['unix'] }, () => {})
  await Promise.resolve()
  t.mock.timers.tick(420_000)
  await Promise.resolve()
  t.mock.timers.tick(180_000)
  assert.equal(command, 'second')
  stop()
  t.mock.timers.tick(600_000)
  assert.equal(command, 'second')
  assert.equal(calls, 2)
})

for (const event of ['visibilitychange', 'online']) {
  test(`A failed refresh asks once on ${event} and keeps the new command`, async t => {
    t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 1000 })
    const network = new EventTarget()
    const page = Object.assign(new EventTarget(), { visibilityState: 'visible' as DocumentVisibilityState, defaultView: network })
    let calls = 0
    let command: string | undefined
    let failed = false
    const stop = watchPairing(page, async () => {
      if (++calls === 2) throw new Error('Offline')
      return { commands: { unix: String(calls) }, expiresAt: new Date(Date.now() + 600_000).toISOString() }
    }, pairing => { command = pairing?.commands['unix'] }, error => { failed = !!error })
    t.after(stop)
    await Promise.resolve()
    t.mock.timers.tick(600_000)
    await Promise.resolve()
    assert.equal(command, undefined)
    assert.equal(failed, true)
    const returnToPage = () => {
      page.visibilityState = 'hidden'
      page.dispatchEvent(new Event('visibilitychange'))
      page.visibilityState = 'visible'
      page.dispatchEvent(new Event('visibilitychange'))
    }
    if (event === 'online') network.dispatchEvent(new Event('online'))
    else returnToPage()
    assert.equal(calls, 3)
    network.dispatchEvent(new Event('online'))
    await Promise.resolve()
    returnToPage()
    assert.equal(calls, 3)
    assert.equal(failed, false)
    assert.equal(command, '3')
  })
}

const SEEN = { lastSeenAt: '2026-12-20T09:00:00.000Z' }
const mac = { id: 'mac', os: 'macOS 15.2', lastSeenAt: null }
const desk = { id: 'desk', os: 'Windows 11', lastSeenAt: null }
const NOBODY = { ready: undefined, joining: undefined, windows: undefined, waiting: [] }

test('a computer that was there when the page opened counts as connected only after its first check-in', () => {
  const there = (...paired: { id: string; os: string; lastSeenAt: string | null }[]) => firstComputers(paired, alreadyThere(paired), 0)
  assert.deepEqual(there(mac), { ...NOBODY, waiting: [mac] })
  assert.deepEqual(there(desk), { ...NOBODY, waiting: [desk] })
  assert.deepEqual(there({ ...mac, ...SEEN }), { ...NOBODY, ready: { ...mac, ...SEEN } })
  assert.deepEqual(there(mac, { ...desk, ...SEEN }), { ...NOBODY, windows: { ...desk, ...SEEN }, waiting: [mac] })
})

test('a computer that has checked in is ready while an earlier one still waits', () => {
  const works = { id: 'works', os: 'Ubuntu 24.04', ...SEEN }
  assert.equal(firstComputers([mac, works], alreadyThere([mac, works]), 0).ready, works)
})

test('a computer that appears while the page is open is joining for one minute, and its first check-in wins at any time', () => {
  const opened = 1_000_000
  const arrivals = noticeNew(alreadyThere([]), [mac, desk], opened)
  const at = (seconds: number, paired: { id: string; os: string; lastSeenAt: string | null }[] = [mac]) => firstComputers(paired, arrivals, opened + seconds * 1000)
  for (const seconds of [0, 30, 59.999]) assert.deepEqual(at(seconds), { ...NOBODY, joining: mac }, `${seconds} s`)
  for (const seconds of [60, 3600]) assert.deepEqual(at(seconds), { ...NOBODY, waiting: [mac] }, `${seconds} s`)
  for (const seconds of [30, 90]) assert.deepEqual(at(seconds, [{ ...mac, ...SEEN }]), { ...NOBODY, ready: { ...mac, ...SEEN } }, `${seconds} s`)
  assert.deepEqual(at(0, [desk]), { ...NOBODY, windows: desk })
  assert.deepEqual(at(60, [desk]), { ...NOBODY, waiting: [desk] })
})

test('the minute starts once for each new computer, and a computer that was already there has none', () => {
  const start = noticeNew(alreadyThere([desk]), [desk, mac], 0)
  assert.equal(noticeNew(start, [desk, mac], 45_000), start)
  assert.deepEqual(joinEnds(start), ['1970-01-01T00:01:00.000Z'])
  const both = noticeNew(start, [desk, mac, { id: 'second' }], 45_000)
  assert.deepEqual(joinEnds(both), ['1970-01-01T00:01:00.000Z', '1970-01-01T00:01:45.000Z'])
  assert.deepEqual(firstComputers([desk, mac], both, 50_000), { ...NOBODY, joining: mac, waiting: [desk] })
})
