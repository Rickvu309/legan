import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { DocAccess } from '../../../../shared/index.ts'
import { accessOf, passedTo } from './access.ts'

type Roles = Record<string, DocAccess['role']>

const listOf = (roles: Roles): DocAccess[] => Object.entries(roles).map(([person, role]) => ({ person, role }))
const [O, E, V] = ['Owner', 'Can edit', 'Can view'] as const

test('a document that the whole workspace has and nobody shared yet lists its owner and the person who looks', () => {
  const open = { owner: 'o', visibility: 'Workspace' }
  assert.deepEqual([accessOf(open, 'me'), accessOf({ owner: 'me' }, 'me')], [listOf({ o: O, me: E }), listOf({ me: O })])
})

test('a list that is there stays as it is, also an empty one and one without the person who looks', () => {
  const lists: Roles[] = [{}, { o: O }, { o: O, a: V }]
  for (const roles of lists) assert.deepEqual(accessOf({ owner: 'o', access: listOf(roles) }, 'me'), listOf(roles))
})

for (const [what, roles, want] of [
  ['a person on the list is the owner, and the owner before can edit', { me: O, a: V, b: V }, { a: O, me: E, b: V }],
  ['a person not on the list is added as the owner', { me: O, b: V }, { a: O, me: E, b: V }],
  ['a document nobody has shared yet lists both', undefined, { a: O, me: E }],
] satisfies [string, Roles | undefined, Roles][]) test(`a document passed on: ${what}`, () => {
  assert.deepEqual(passedTo({ owner: 'me', ...(roles && { access: listOf(roles) }) }, 'a', 'me'), { owner: 'a', access: listOf(want) })
})

for (const [what, place] of [
  ['is a draft', { visibility: 'Workspace', draft: true }],
  ['a team has', { visibility: 'Marketing' }],
  ['is restricted', { visibility: 'Restricted' }],
  ['only its owner has', { visibility: 'Only you' }],
  ['names no visibility', {}],
  ['has a visibility nobody knows', { visibility: 'Partners' }],
] satisfies [string, { visibility?: string; draft?: boolean }][]) test(`a document nobody has shared yet that ${what}, passed on, lists only the two owners`, () => {
  assert.deepEqual(passedTo({ owner: 'o', ...place }, 'a', 'me'), { owner: 'a', access: listOf({ a: O, o: E }) })
})

test('the owner who passes on a restricted document can edit it', () => {
  assert.deepEqual(passedTo({ owner: 'me', visibility: 'Restricted' }, 'a', 'me'), { owner: 'a', access: listOf({ a: O, me: E }) })
})
