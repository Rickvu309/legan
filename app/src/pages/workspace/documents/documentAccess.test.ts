import assert from 'node:assert/strict'
import { beforeEach, test } from 'node:test'
import type { Doc, DocAccess } from '../../../../../shared/index.ts'
import { getState, update, type AppState } from '../../../lib/store.ts'
import { added, passDocument, shareDocument, withRole } from './documentAccess.ts'

type Roles = Record<string, DocAccess['role']>

const listOf = (roles: Roles): DocAccess[] => Object.entries(roles).map(([who, role]) => (who.includes('@') ? { email: who, role } : { person: who, role }))
const rolesOf = (doc: Doc | undefined): Roles => Object.fromEntries((doc?.access ?? []).map(one => [one.person ?? one.email, one.role]))
const [O, E, V] = ['Owner', 'Can edit', 'Can view'] as const
const doc = () => getState().documents.find(one => one.id === 'plan')
const now = (roles: Roles, owner = 'me') => update({ documents: [{ id: 'plan', title: 'Plan', owner, access: listOf(roles) }] })

beforeEach(() => {
  update({ session: { me: 'me' } } as Partial<AppState>)
  now({ me: O, a: E, b: E })
})

test('a document passed on has the new owner on its list, and everybody who had it keeps it', () => {
  assert.equal(passDocument('plan', 'b'), true)
  assert.deepEqual([doc()?.owner, rolesOf(doc())], ['b', { b: O, me: E, a: E }])
  assert.equal(passDocument('plan', 'b'), false)
})

test('a person added, given a role or taken off changes only that person, and opening a document changes nobody', () => {
  shareDocument('plan', list => added(list, { email: 'x@y.test', role: V }))
  shareDocument('plan', list => withRole(list, { person: 'a', role: E }, V))
  shareDocument('plan', list => withRole(list, { person: 'b', role: E }, null))
  shareDocument('plan', list => list, { visibility: 'Workspace' })
  assert.deepEqual([rolesOf(doc()), doc()?.visibility, doc()?.draft], [{ me: O, a: V, 'x@y.test': V }, 'Workspace', false])
})

test('a document that is gone is not passed on, shared or made again', () => {
  update({ documents: [] })
  assert.deepEqual([passDocument('plan', 'a'), shareDocument('plan', list => list), getState().documents], [false, false, []])
})
