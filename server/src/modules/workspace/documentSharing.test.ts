import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { DocAccessRole } from '../../../../shared/index.ts'
import { documentSharing } from './documentSharing.ts'

type Data = Record<string, unknown>
type Roles = Record<string, DocAccessRole>
const [O, E, V] = ['Owner', 'Can edit', 'Can view'] as const
const members = new Set(['o', 'a', 'b', 'c'])
const owner = { person: 'o', workspaceOwner: 'o', members, role: O, guest: false }
const editor = { ...owner, person: 'a', role: E }
const list = (roles: Roles) => Object.entries(roles).map(([id, role]) => id.includes('@') ? { email: id, role } : { person: id, role })
const doc = (roles: Roles, holder = 'o') => ({ owner: holder, access: list(roles) })
const original = doc({ o: O, a: E, b: V })

function write(current: Data, base: Data | null, sent: Data, actor: Parameters<typeof documentSharing>[3] = owner) {
  const result = documentSharing(current, base, sent, actor)
  assert.equal(result.status, 'write')
  return result.fields
}

test('two pages keep independent additions, removals and the smaller concurrent role in either order', () => {
  const options: (DocAccessRole | undefined)[] = [undefined, V, E]
  const choices = options.flatMap(a => options.map(b => doc({ o: O, ...(a && { a }), ...(b && { b }) })))
  const rank = (record: Data, id: string) => options.indexOf((record['access'] as ReturnType<typeof list>).find(entry => 'person' in entry && entry.person === id)?.role)
  for (const base of choices) for (const one of choices) for (const two of choices) {
    const result = write(write(base, base, one), base, two)
    for (const id of ['a', 'b']) {
      const before = rank(base, id)
      const x = rank(one, id)
      const y = rank(two, id)
      assert.equal(rank(result, id), x === before ? y : y === before ? x : Math.min(x, y))
    }
  }
})

test('a first list preserves concurrent additions and distinguishes person ids from pending addresses', () => {
  const base = { owner: 'o' }
  const first = write(base, base, doc({ o: O, a: E }))
  const both = write(first, base, doc({ o: O, 'A@x.test': V }))
  assert.deepEqual(both, doc({ o: O, a: E, 'A@x.test': V }))
  assert.deepEqual(write(both, doc({ o: O, 'a@x.test': V }), doc({ o: O })), first)
  assert.deepEqual(write({}, {}, { access: list({ o: O, b: V }) }), { access: list({ o: O, b: V }) })
})

test('the first transfer holds and the new owner appears once', () => {
  const transfers = [doc({ a: O, o: E, b: V }, 'a'), doc({ b: O, o: E, a: E }, 'b')]
  for (const first of transfers) {
    const saved = write(original, original, first)
    assert.deepEqual(saved, first)
    for (const other of transfers) {
      if (first !== other) assert.notEqual(documentSharing(saved, original, other, { ...editor, person: 'o' }).status, 'write')
    }
    assert.notEqual(documentSharing(saved, original, doc({ o: O }), { ...editor, person: 'o' }).status, 'write')
  }
})

test('a transfer respects a concurrent removal or lower role and keeps newly listed people', () => {
  const next = doc({ a: O, o: E, b: V }, 'a')
  for (const current of [doc({ o: O, b: V }), doc({ o: O, a: V, b: V })]) {
    assert.equal(documentSharing(current, original, next, owner).status, 'conflict')
  }
  assert.deepEqual(write(doc({ o: O, a: E, b: V, c: E }), original, next), doc({ a: O, o: E, b: V, c: E }, 'a'))
  assert.deepEqual(write({ owner: 'o' }, { owner: 'o' }, doc({ a: O, o: E }, 'a')), doc({ a: O, o: E }, 'a'))
})

test('view, edit and owner decisions use current rights', () => {
  for (const role of [null, V]) assert.equal(documentSharing(original, original, { title: 'New' }, { ...editor, role }).status, 'refused')
  assert.equal(documentSharing(original, original, null, editor).status, 'refused')
  assert.equal(documentSharing(original, original, null, owner).status, 'delete')
  const addition = doc({ o: O, a: E, b: V, c: E })
  assert.deepEqual(write(original, original, addition, editor), addition)
  for (const sent of [doc({ o: O, a: E }), doc({ o: O, a: E, b: E }), doc({ a: O, o: E, b: V }, 'a'), { draft: true }, { visibility: 'Workspace' }, { team: 't' }, { project: 'p' }]) {
    assert.equal(documentSharing(original, original, sent, editor).status, 'refused')
  }
  const unlisted = doc({ o: O })
  assert.equal(documentSharing(unlisted, unlisted, doc({ o: O, a: E }), editor).status, 'refused')
  for (const actor of [owner, editor]) {
    const guest = { ...actor, guest: true }
    assert.deepEqual(write(original, original, { body: [] }, guest), original)
    assert.equal(documentSharing(original, original, addition, guest).status, 'refused')
    assert.equal(documentSharing(original, original, { visibility: 'Workspace' }, guest).status, 'refused')
  }
})

test('an editor addition respects concurrent changes without lowering another grant', () => {
  const now = doc({ o: O, a: E, b: V, c: E })
  assert.notEqual(documentSharing(now, original, doc({ o: O, a: E, b: V, c: V }), editor).status, 'write')
})

test('unrelated edits preserve locked sharing and changes require a verified base', () => {
  const current = { ...original, team: 't', project: 'p', visibility: 'Restricted', draft: true }
  for (const sent of [{ title: 'New' }, { ...current, title: 'New' }]) assert.deepEqual(write(current, null, sent), current)
  assert.deepEqual(write(current, original, original), current)
  for (const sent of [doc({ o: O, c: E }), { visibility: 'Workspace' }, { draft: false }]) {
    assert.equal(documentSharing(current, null, { ...sent, from: current }, owner).status, 'conflict')
  }
})

test('concurrent visibility changes keep the narrower place and a later choice can widen it', () => {
  const kinds = ['Only you', 'Restricted', 'Studio', 'Workspace']
  for (const visibility of [...kinds, undefined]) for (const one of kinds) for (const two of kinds) {
    if (one === visibility || two === visibility) continue
    const base = visibility ? { ...original, visibility } : original
    const current = { ...original, visibility: one }
    assert.equal(write(current, base, { visibility: two }).visibility, kinds[Math.min(kinds.indexOf(one), kinds.indexOf(two))])
    assert.equal(write(current, current, { visibility: two }).visibility, two)
  }
  assert.equal(documentSharing({ ...original, team: 'one' }, original, { team: 'two' }, owner).status, 'conflict')
})

test('sharing requires valid roles, distinct identities and a consistent owner', () => {
  for (const access of [null, {}, [null], [{ role: V }], [{ person: ' ', role: V }], [{ person: 'a', email: 'a@x.test', role: V }], [{ person: 'a', role: 'Manager' }], list({ 'a@x.test': O }), list({ 'a@x.test': E, 'A@x.test': V }), list({ a: O, o: O }), list({ o: V }), [...original.access, ...original.access]]) {
    assert.equal(documentSharing(original, original, { access }, owner).status, 'refused')
  }
  for (const sent of [{ owner: 'a' }, { draft: 'true' }, { team: [] }, { project: '' }, doc({ o: O, unknown: E })]) {
    assert.equal(documentSharing(original, original, sent, owner).status, 'refused')
  }
})

test('an implicit owner can pass a document to a current member', () => {
  const next = doc({ a: O, o: E }, 'a')
  assert.deepEqual(write({}, {}, next), next)
  assert.equal(documentSharing({}, {}, next, { ...owner, members: new Set(['o']) }).status, 'refused')
  assert.equal(documentSharing({}, {}, next, { ...owner, guest: true }).status, 'refused')
  assert.equal(documentSharing({}, {}, { owner: 'a' }, owner).status, 'refused')
})

test('a pending address stays separate from a member until confirmed', () => {
  const base = doc({ o: O, 'a@x.test': V })
  const now = doc({ o: O, a: V })
  assert.deepEqual(write(now, base, doc({ o: O, 'A@x.test': E })), now)
})

test('the current owner can move a document and retain omitted settings', () => {
  const current = { ...original, team: 't', draft: true, visibility: 'Restricted' }
  const move = { team: null, project: 'p', draft: false }
  assert.deepEqual(write(current, current, move), { ...current, ...move })
})
