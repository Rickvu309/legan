import assert from 'node:assert/strict'
import { setTimeout as pause } from 'node:timers/promises'
import { test, type TestContext } from 'node:test'
import type { startStore as StartStore } from '../../../lib/store.ts'

globalThis.location ??= { origin: 'http://legan.test', host: 'legan.test', pathname: '/kestrel', search: '', hash: '' } as Location
globalThis.history ??= { state: null, replaceState() {} } as unknown as History
const { remote, startRemote } = await import('../../../lib/remote/index.ts')
const { standInSync } = await import('../../../lib/remote/testing/sync.ts')
const { getState, startStore, subscribe, update } = await import('../../../lib/store.ts')
const settingsArea = { data: () => ({ settings: { preferences: {}, features: {} } }) } as unknown as Parameters<typeof StartStore>[0][number]
const { setFactory, turnOnOnce, turnsItselfOn, undecided } = await import('./factorySwitch.ts')

type Stored = { enabled?: boolean } | null

async function ownerOpensFactory(t: TestContext, factory: Stored) {
  startStore([settingsArea])
  const value = { preferences: { home: 'Inbox' }, features: factory ? { factory } : {} }
  const stand = standInSync({ records: [{ collection: 'storeValues', id: 'settings', data: { value } }] })
  const early: unknown[] = []
  const stop = subscribe(() => {
    if (getState().remote?.status !== 'live' && turnsItselfOn(getState())) early.push(getState().remote?.status)
    turnOnOnce()
  })
  const started = await startRemote({ EventSource: stand.EventSource as unknown as typeof EventSource, storage: stand.storage, indexedDB: null, locks: null, handover: null, channel: () => null, leave: () => {}, replaceAddress: () => {} })
  t.after(() => {
    stop()
    remote()?.stop()
    stand.restore()
  })
  assert.equal(started.state, 'signed-in')
  for (let i = 0; i < 200 && (getState().remote?.status !== 'live' || remote()!.pendingCount()); i++) await pause(5)
  assert.equal(getState().remote?.status, 'live')
  assert.equal(getState().workspace.role, 'Owner')
  const saved = () => (stand.record('storeValues', 'settings')!.data as { value: { features?: { factory?: Stored }; preferences: { home: string } } }).value
  return { early, saved }
}

test('an Owner who turned Factory off finds it off, also while the stored settings are on their way', async t => {
  const { early, saved } = await ownerOpensFactory(t, { enabled: false })
  assert.deepEqual([early, getState().settings.features?.factory?.enabled, saved().features?.factory?.enabled], [[], false, false])
  assert.equal(undecided(getState()), false)
})

test('Factory turns itself on once for an Owner who never chose, and a later no is kept', async t => {
  const { early, saved } = await ownerOpensFactory(t, null)
  assert.deepEqual([early, getState().settings.features?.factory?.enabled, saved().features?.factory?.enabled, saved().preferences.home], [[], true, true, 'Inbox'])
  setFactory(false)
  await pause(50)
  assert.equal(getState().settings.features?.factory?.enabled, false)
  update(s => ({ settings: { ...s.settings, features: {} } }))
  assert.equal(turnsItselfOn(getState()), false)
  assert.equal(undecided(getState()), false)
})

test('nobody but the Owner turns Factory on by opening it', () => {
  const settings = { ...getState().settings, features: {} }
  for (const role of ['Admin', 'Member'] as const) assert.equal(undecided({ workspace: { ...getState().workspace, role }, settings, remote: { status: 'live' } }), false)
})
