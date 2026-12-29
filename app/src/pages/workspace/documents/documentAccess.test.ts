import assert from 'node:assert/strict'
import { beforeEach, test } from 'node:test'
import type { Doc, DocAccess } from '../../../../../shared/index.ts'
import { getState, update, type AppState } from '../../../lib/store.ts'
import { added, passDocument, shareDocument, withRole } from './documentAccess.ts'
import { documentLocationChange, toPrivate, withoutProject, type LocationChange } from './documentState.ts'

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

test('passing on a document starts from its list as it is at the click', () => {
  now({ me: O, b: V, c: E })
  assert.equal(passDocument('plan', 'b'), true)
  assert.deepEqual([doc()?.owner, rolesOf(doc())], ['b', { b: O, me: E, c: E }])
  assert.equal(passDocument('plan', 'b'), false)
})

test('giving a role, taking a person off and opening a document start from its list as it is at the click', () => {
  const [, a] = doc()!.access!
  now({ me: O, b: V, c: E })
  shareDocument('plan', list => withRole(list, a!, V))
  shareDocument('plan', list => list, { visibility: 'Workspace' })
  assert.deepEqual([rolesOf(doc()), doc()?.visibility], [{ me: O, b: V, c: E }, 'Workspace'])
  shareDocument('plan', list => withRole(list, { person: 'c', role: E }, null))
  shareDocument('plan', list => added(list, { person: 'd', role: E }))
  assert.deepEqual(rolesOf(doc()), { me: O, b: V, d: E })
})

test('a person who is on the list keeps their role when added again, and the owner stays the owner', () => {
  now({ b: O, me: E, 'x@y.test': V }, 'b')
  shareDocument('plan', list => added(list, { person: 'me', role: V }))
  shareDocument('plan', list => added(list, { email: 'X@y.test', role: E }))
  shareDocument('plan', list => withRole(withRole(list, { person: 'b', role: E }, V), { person: 'b', role: E }, null))
  assert.deepEqual(rolesOf(doc()), { b: O, me: E, 'x@y.test': V })
})

test('a document that is gone is not passed on, shared or made again', () => {
  update({ documents: [] })
  assert.deepEqual([passDocument('plan', 'a'), shareDocument('plan', list => list), getState().documents], [false, false, []])
})

test('a document made private is a draft only while nobody else has it at the click', () => {
  const place = (access?: DocAccess[]) => documentLocationChange({ ...(access && { access }) }, toPrivate, []).draft
  assert.deepEqual([place(), place(listOf({ me: O, a: E }))], [true, false])
})

test('a document that leaves its project without a new place is Restricted, and its team and team pin go', () => {
  const doc = { project: 'p', team: 't', visibility: 'Marketing', draft: false, pinnedToTeam: 't' }
  const leave = (changes: Partial<Doc>) => ({ ...doc, ...changes, ...documentLocationChange({ ...doc, ...changes }, withoutProject, []) })
  assert.deepEqual(leave({}), { project: undefined, team: undefined, visibility: 'Restricted', draft: false, pinnedToTeam: null })
  assert.deepEqual([leave({ visibility: 'Only you' }).visibility, leave({ draft: true }).draft], ['Only you', true])
  assert.deepEqual(leave({ project: undefined }), { ...doc, project: undefined })
  assert.equal(documentLocationChange({ ...doc, visibility: 'Only you' }, toPrivate, []).visibility, 'Only you')
})

test('a move out of a project to a named place says when it was made', () => {
  const doc = { project: 'p', team: 't', visibility: 'Marketing', draft: false }
  const movedAt = (from: Partial<Doc>, changes: LocationChange) => documentLocationChange({ ...doc, ...from }, changes, []).movedAt
  const later = Date.now() + 60_000
  assert.ok(movedAt({}, { project: undefined, team: 't', visibility: 'Marketing' })! > 0)
  assert.ok(movedAt({}, { project: undefined, team: undefined, visibility: 'Workspace' })! > 0)
  assert.equal(movedAt({ movedAt: later }, { project: undefined, team: 't' }), later + 1)
  assert.deepEqual([movedAt({}, withoutProject), movedAt({}, toPrivate), movedAt({}, { project: 'q' }), movedAt({ project: undefined }, { team: 'u' })], [undefined, undefined, undefined, undefined])
})
