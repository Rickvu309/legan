import assert from 'node:assert/strict'
import { test } from 'node:test'
import { arrangeMembers, factoryOf, FIRST_VIEW, type MemberRow } from './memberRows.ts'

const row = (name: string, role: string, given: boolean, more: Partial<MemberRow> = {}): MemberRow =>
  ({ id: name, name, email: `${name.toLowerCase()}@kestrel.example`, username: '', role, factory: factoryOf(role, given), teams: 1, joined: '2026-10-01', ...more })

const PEOPLE = [row('Đạt', 'Member', false, { teams: 3, joined: '2026-12-02' }), row('An', 'Member', true, { joined: '2026-11-02' }), row('Bình', 'Owner', false, { teams: 2 }), row('Châu', 'Admin', false)]
const names = (view: Partial<typeof FIRST_VIEW>, finds: (text: string) => boolean = () => false) => arrangeMembers(PEOPLE, { ...FIRST_VIEW, ...view }, finds).map(one => one.name)

test('people stand in Vietnamese order of their names, and the other way round', () => {
  assert.deepEqual(names({}), ['An', 'Bình', 'Châu', 'Đạt'])
  assert.deepEqual(names({ sort: { key: 'name', dir: 'desc' } }), ['Đạt', 'Châu', 'Bình', 'An'])
})

test('the Owner and Admins count as having Factory, and a Member only when it was given', () => {
  assert.deepEqual(names({ factory: ['on'] }), ['An', 'Bình', 'Châu'])
  assert.deepEqual(names({ factory: ['off'] }), ['Đạt'])
  assert.equal(factoryOf('Guest', true), null)
})

test('roles sort by what they may do, and people of one role by name', () => {
  assert.deepEqual(names({ sort: { key: 'role', dir: 'asc' } }), ['Bình', 'Châu', 'An', 'Đạt'])
  assert.deepEqual(names({ sort: { key: 'role', dir: 'desc' } }), ['An', 'Đạt', 'Châu', 'Bình'])
})

test('a search reads names and addresses, together with the chosen roles', () => {
  assert.deepEqual(names({ search: 'an@' }, text => text.includes('an@')), ['An'])
  assert.deepEqual(names({ search: 'an@', roles: ['Admin'] }, text => text.includes('an@')), [])
})

test('people sort by the day they joined and by the number of teams', () => {
  assert.deepEqual(names({ sort: { key: 'joined', dir: 'desc' } }), ['Đạt', 'An', 'Bình', 'Châu'])
  assert.equal(names({ sort: { key: 'teams', dir: 'desc' } })[0], 'Đạt')
})
