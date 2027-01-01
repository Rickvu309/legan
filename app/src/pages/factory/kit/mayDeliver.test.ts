import assert from 'node:assert/strict'
import { test } from 'node:test'

globalThis.location ??= { pathname: '/', search: '', hash: '' } as Location
const { startStore, update } = await import('../../../lib/store.ts')
const { mayDeliver, refreshesItself } = await import('./mayDeliver.ts')

startStore([])
const place = (isShared: boolean) => update(s => ({ workspace: { ...s.workspace, isShared } }))

test('alone every build may be delivered, beside others only one that says so', () => {
  place(false)
  assert.deepEqual([mayDeliver({ id: 'a' }), mayDeliver(null)], [true, true])
  place(true)
  for (const [build, own] of [[{ id: 'a' }, false], [{ id: 'a', mayDeliver: false }, false], [{ id: 'a', mayDeliver: 'yes' }, false], [{ id: 'a', mayDeliver: true }, true], [null, false]] as const) assert.equal(mayDeliver(build), own)
})

test('the starter who is back may check GitHub, a colleague may not, and the page doesn’t ask by itself where Legan stopped', () => {
  const ended = { unseen: { reason: 'not_by_itself' } }
  const signedOut = { unseen: { reason: 'gh_signed_out' } }
  const own = { id: 'a', mayDeliver: true }
  const others = { id: 'a' }
  for (const isShared of [false, true]) {
    place(isShared)
    assert.equal(mayDeliver(own), true)
    for (const delivery of [null, {}, { unseen: null }, signedOut]) assert.equal(refreshesItself(own, delivery), true)
    assert.equal(refreshesItself(own, ended), false)
  }
  assert.deepEqual([mayDeliver(others), refreshesItself(others, signedOut), refreshesItself(others, ended)], [false, false, false])
})
