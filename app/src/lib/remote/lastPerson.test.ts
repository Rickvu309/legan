import assert from 'node:assert/strict'
import test from 'node:test'
import type { DeviceStorage } from './device.ts'
import { forgetOtherPerson } from './lastPerson.ts'

function device(entries: Record<string, string>) {
  const map = new Map(Object.entries(entries))
  const storage: DeviceStorage = { get length() { return map.size }, key: i => [...map.keys()][i] ?? null, getItem: key => map.get(key) ?? null, setItem: (key, value) => void map.set(key, value), removeItem: key => void map.delete(key) }
  return { storage, names: () => [...map.keys()].sort() }
}

const VIEWS = { 'legan.factory.recent.p1': '[]', 'legan.factory.last': 'p1', 'legan.factory.open': '{}', 'legan.reviewed.doc': '2', 'legan.tree.t1': '[]', 'legan.sidebar.teams': '{}', 'legan.hubs.agreed': '["hub:1"]', 'legan.work.greeted': '1' }
const REST = { 'legan.drafts.acct_1': '{}', 'legan.drafts.sent': '[]', 'legan.workspace.last.acct_1': 'acct_9', 'legan.sidebar.main': '240', 'legan.sidebar.teamsWidth': '1' }

test('another person starts without what the last one opened, trusted or read', () => {
  const { storage, names } = device({ ...VIEWS, ...REST, 'legan.person': 'acct_1' })
  forgetOtherPerson(storage, 'acct_2')
  assert.deepEqual(names(), [...Object.keys(REST), 'legan.person'].sort())
  assert.equal(storage.getItem('legan.person'), 'acct_2')
})

test('the same person keeps it, and so does a device that has not named anyone', () => {
  for (const mark of [{ 'legan.person': 'acct_1' }, {}] as Record<string, string>[]) {
    const { storage, names } = device({ ...VIEWS, ...REST, ...mark })
    forgetOtherPerson(storage, 'acct_1')
    assert.deepEqual(names(), [...Object.keys(VIEWS), ...Object.keys(REST), 'legan.person'].sort())
  }
})

test('a device that refuses to store does not stop a start', () => {
  const { storage } = device(VIEWS)
  storage.setItem = () => { throw new Error('Full') }
  forgetOtherPerson(storage, 'acct_1')
  forgetOtherPerson(null, 'acct_1')
})
