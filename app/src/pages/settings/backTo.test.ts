import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readPlaces } from '../../lib/places/places.ts'
import { backTo, cameFromFactory } from './backTo.ts'
import { SETTINGS_GROUPS, shownGroups } from './entries.ts'

const closed = { officeClosed: true }

test('while Office is open, Back to app goes where it went, and to Factory for a person who came from there', () => {
  assert.equal(backTo({}, null, false), '/issues')
  assert.equal(backTo({}, '/projects?tab=all', false), '/projects?tab=all')
  assert.equal(backTo({}, '/factory/one/tests', false), '/factory/one/tests')
  assert.equal(backTo({}, null, true), '/factory')
})

test('while Office is closed, Back to app goes to Factory, to the page the person left there', () => {
  for (const last of [null, '/issues', '/members', '/router']) assert.equal(backTo(closed, last, false), '/factory', String(last))
  assert.equal(backTo(closed, '/factory/one/tests', false), '/factory/one/tests')
  assert.equal(backTo(closed, '/work-order/WO-1', false), '/work-order/WO-1')
})

test('with one address for everything nobody came from another one', () => {
  assert.equal(cameFromFactory('https://legan.app/'), false)
  assert.equal(cameFromFactory(''), false)
})

test('at the address of Office a person came from Factory when the page before was there', t => {
  const had = { document: globalThis.document, location: globalThis.location }
  t.after(() => { Object.assign(globalThis, had); readPlaces() })
  Object.assign(globalThis, {
    document: { querySelector: (query: string) => query.includes('legan-places') ? { content: 'task=https://office.legan.app factory=https://factory.legan.app' } : null },
    location: { origin: 'https://office.legan.app' },
  })
  readPlaces()
  assert.equal(cameFromFactory('https://factory.legan.app/'), true)
  for (const other of ['', 'https://legan.app/', 'https://office.legan.app/', 'https://factory.legan.app.example/']) assert.equal(cameFromFactory(other), false, other)
})

test('while Office is closed Settings has no Office group, and keeps the pages that also count in Factory', () => {
  const workspace = { name: 'Acme', initials: 'A', color: '', role: 'Owner' } as unknown as NonNullable<Parameters<typeof shownGroups>[1]>['workspace']
  const names = (officeClosed: boolean) => shownGroups(SETTINGS_GROUPS, { workspace, officeClosed }).map(one => [one.group, one.items.map(item => item.id)] as const)
  const shut = new Map(names(true))
  assert.equal(shut.has('Office'), false)
  assert.deepEqual(shut.get('Factory'), ['documents', 'agents', 'factory'])
  const open = new Map(names(false))
  for (const group of ['My account', 'Workspace']) assert.deepEqual(shut.get(group), open.get(group), group)
  assert.ok(open.get('Office')?.includes('labels'))
})
