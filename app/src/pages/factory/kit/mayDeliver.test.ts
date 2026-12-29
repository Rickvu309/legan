import assert from 'node:assert/strict'
import { test } from 'node:test'

globalThis.location ??= { pathname: '/', search: '', hash: '' } as Location
const { startStore, update } = await import('../../../lib/store.ts')
const { mayDeliver } = await import('./mayDeliver.ts')

startStore([])
const place = (isShared: boolean) => update(s => ({ workspace: { ...s.workspace, isShared } }))

test('alone every build may be delivered, beside others only one that says so', () => {
  place(false)
  assert.deepEqual([mayDeliver({ id: 'a' }), mayDeliver(null)], [true, true])
  place(true)
  for (const [build, own] of [[{ id: 'a' }, false], [{ id: 'a', mayDeliver: false }, false], [{ id: 'a', mayDeliver: 'yes' }, false], [{ id: 'a', mayDeliver: true }, true], [null, false]] as const) assert.equal(mayDeliver(build), own)
})
