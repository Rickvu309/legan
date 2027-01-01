import assert from 'node:assert/strict'
import { test } from 'node:test'
import { placesOf } from './places.ts'

const person = 'acct_person'
const own = { id: person, slug: 'mine', name: 'Mine', role: 'Owner', factory: true, own: true, oldSlugs: [] }

test('the workspace list carries who has the software factory in each workspace', () => {
  const given = { id: 'acct_kestrel', slug: 'kestrel', name: 'Kestrel', role: 'Member', factory: true }
  const without = { id: 'acct_other', slug: 'other', name: 'Other', role: 'Member', factory: false }
  assert.deepEqual(placesOf({ person, workspaces: [own, given, without] })?.workspaces.map(entry => entry.factory), [true, true, false])
})
