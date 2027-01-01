import assert from 'node:assert/strict'
import { test } from 'node:test'
import { hasFactory, placesOf } from './places.ts'

const person = 'acct_person'
const own = { id: person, slug: 'mine', name: 'Mine', role: 'Owner', own: true, oldSlugs: [] }

test('the owner always has the software factory and anyone else has it when the workspace list says so', () => {
  const given = { id: 'acct_kestrel', slug: 'kestrel', name: 'Kestrel', role: 'Member', factory: true }
  const without = { id: 'acct_other', slug: 'other', name: 'Other', role: 'Member' }
  assert.deepEqual(placesOf({ person, workspaces: [own, given, without] })?.workspaces.map(hasFactory), [true, true, false])
})
