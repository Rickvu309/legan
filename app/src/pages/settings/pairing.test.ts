import assert from 'node:assert/strict'
import test from 'node:test'
import { watchPairing } from './pairing.ts'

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
