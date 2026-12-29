import assert from 'node:assert/strict'
import test from 'node:test'
import { firstComputers, watchPairing } from './pairing.ts'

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

test('a paired computer counts as connected only after its first check-in', () => {
  const mac = { id: 'mac', os: 'macOS 15.2', lastSeenAt: null }
  const desk = { id: 'desk', os: 'Windows 11', lastSeenAt: null }
  const seen = { lastSeenAt: '2026-12-20T09:00:00.000Z' }
  assert.deepEqual(firstComputers([mac]), { ready: undefined, windows: undefined, waiting: [mac] })
  assert.deepEqual(firstComputers([desk]), { ready: undefined, windows: undefined, waiting: [desk] })
  assert.deepEqual(firstComputers([{ ...mac, ...seen }]), { ready: { ...mac, ...seen }, windows: undefined, waiting: [] })
  assert.deepEqual(firstComputers([mac, { ...desk, ...seen }]), { ready: undefined, windows: { ...desk, ...seen }, waiting: [mac] })
})

test('a computer that has checked in is ready while an earlier one still waits', () => {
  const stopped = { id: 'stopped', os: 'macOS 15.2', lastSeenAt: null }
  const works = { id: 'works', os: 'Ubuntu 24.04', lastSeenAt: '2026-12-20T09:00:00.000Z' }
  assert.equal(firstComputers([stopped, works]).ready, works)
})
