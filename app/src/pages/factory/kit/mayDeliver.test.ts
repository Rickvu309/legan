import assert from 'node:assert/strict'
import { test } from 'node:test'

globalThis.location ??= { pathname: '/', search: '', hash: '' } as Location
const { startStore, update } = await import('../../../lib/store.ts')
const { mayCheck, mayDeliver } = await import('./mayDeliver.ts')

startStore([])
const place = (isShared: boolean) => update(s => ({ workspace: { ...s.workspace, isShared } }))

test('alone every build may be delivered, beside others only one that says so', () => {
  place(false)
  assert.deepEqual([mayDeliver({ id: 'a' }), mayDeliver(null)], [true, true])
  place(true)
  for (const [build, own] of [[{ id: 'a' }, false], [{ id: 'a', mayDeliver: false }, false], [{ id: 'a', mayDeliver: 'yes' }, false], [{ id: 'a', mayDeliver: true }, true], [null, false]] as const) assert.equal(mayDeliver(build), own)
})

test('GitHub is checked only for who may deliver, and never where Legan no longer checks by itself', () => {
  const ended = { unseen: { reason: 'not_by_itself' } }
  const signedOut = { unseen: { reason: 'gh_signed_out' } }
  for (const isShared of [false, true]) {
    place(isShared)
    for (const delivery of [null, {}, { unseen: null }, signedOut]) assert.equal(mayCheck({ id: 'a', mayDeliver: true }, delivery), true)
    assert.equal(mayCheck({ id: 'a', mayDeliver: true }, ended), false)
  }
  assert.equal(mayCheck({ id: 'a' }, signedOut), false)
})
