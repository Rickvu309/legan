import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { DocAccessRole } from '../../../../shared/index.ts'
import { newId } from '../../platform/index.ts'
import { roleOf } from './access.ts'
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

function decide(current: Data, base: Data | null, sent: Data | null, actor: Parameters<typeof documentSharing>[3], intervening: NonNullable<Parameters<typeof documentSharing>[1]>['intervening'] = []) {
  return documentSharing(current, base && { data: base, intervening }, sent, actor)
}

function write(current: Data, base: Data | null, sent: Data, actor: Parameters<typeof documentSharing>[3] = owner) {
  const result = decide(current, base, sent, actor)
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
      if (first !== other) assert.notEqual(decide(saved, original, other, { ...editor, person: 'o' }).status, 'write')
    }
    assert.notEqual(decide(saved, original, doc({ o: O }), { ...editor, person: 'o' }).status, 'write')
  }
})

test('a transfer respects a concurrent removal or lower role and keeps newly listed people', () => {
  const next = doc({ a: O, o: E, b: V }, 'a')
  for (const current of [doc({ o: O, b: V }), doc({ o: O, a: V, b: V })]) {
    assert.equal(decide(current, original, next, owner).status, 'conflict')
  }
  assert.deepEqual(write(doc({ o: O, a: E, b: V, c: E }), original, next), doc({ a: O, o: E, b: V, c: E }, 'a'))
  assert.deepEqual(write({ owner: 'o' }, { owner: 'o' }, doc({ a: O, o: E }, 'a')), doc({ a: O, o: E }, 'a'))
})

test('view, edit and owner decisions use current rights', () => {
  for (const role of [null, V]) assert.equal(decide(original, original, { title: 'New' }, { ...editor, role }).status, 'refused')
  assert.equal(decide(original, original, null, editor).status, 'refused')
  assert.equal(decide(original, original, null, owner).status, 'delete')
  const addition = doc({ o: O, a: E, b: V, c: E })
  assert.deepEqual(write(original, original, addition, editor), addition)
  for (const sent of [doc({ o: O, a: E }), doc({ o: O, a: E, b: E }), doc({ a: O, o: E, b: V }, 'a'), { draft: true }, { visibility: 'Workspace' }, { team: 't' }, { project: 'p' }]) {
    assert.equal(decide(original, original, sent, editor).status, 'refused')
  }
  const unlisted = doc({ o: O })
  assert.equal(decide(unlisted, unlisted, doc({ o: O, a: E }), editor).status, 'refused')
  for (const actor of [owner, editor]) {
    const guest = { ...actor, guest: true }
    assert.deepEqual(write(original, original, { body: [] }, guest), original)
    assert.equal(decide(original, original, addition, guest).status, 'refused')
    assert.equal(decide(original, original, { visibility: 'Workspace' }, guest).status, 'refused')
  }
})

test('an editor addition respects concurrent changes without lowering another grant', () => {
  const now = doc({ o: O, a: E, b: V, c: E })
  assert.notEqual(decide(now, original, doc({ o: O, a: E, b: V, c: V }), editor).status, 'write')
})

test('unrelated edits preserve locked sharing and changes require a verified base', () => {
  const current = { ...original, team: 't', project: 'p', visibility: 'Restricted', draft: true }
  for (const sent of [{ title: 'New' }, { ...current, title: 'New' }]) assert.deepEqual(write(current, null, sent), current)
  assert.deepEqual(write(current, original, original), current)
  for (const sent of [doc({ o: O, c: E }), { visibility: 'Workspace' }, { draft: false }]) {
    assert.equal(decide(current, null, { ...sent, from: current }, owner).status, 'conflict')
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
  assert.equal(decide({ ...original, team: 'one' }, original, { team: 'two' }, owner).status, 'conflict')
})

test('sharing requires valid roles, distinct identities and a consistent owner', () => {
  for (const access of [null, {}, [null], [{ role: V }], [{ person: ' ', role: V }], [{ person: 'a', email: 'a@x.test', role: V }], [{ person: 'a', role: 'Manager' }], list({ 'a@x.test': O }), list({ 'a@x.test': E, 'A@x.test': V }), list({ a: O, o: O }), list({ o: V }), [...original.access, ...original.access]]) {
    assert.equal(decide(original, original, { access }, owner).status, 'refused')
  }
  for (const sent of [{ owner: 'a' }, { draft: 'true' }, { team: [] }, { project: '' }, doc({ o: O, unknown: E })]) {
    assert.equal(decide(original, original, sent, owner).status, 'refused')
  }
})

test('an implicit owner can pass a document to a current member', () => {
  const next = doc({ a: O, o: E }, 'a')
  assert.deepEqual(write({}, {}, next), next)
  assert.equal(decide({}, {}, next, { ...owner, members: new Set(['o']) }).status, 'refused')
  assert.equal(decide({}, {}, next, { ...owner, guest: true }).status, 'refused')
  assert.equal(decide({}, {}, { owner: 'a' }, owner).status, 'refused')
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

test('a repeated transfer matching the current document keeps its sharing unchanged', () => {
  const saved = doc({ a: O, o: E, b: V }, 'a')
  const former = { ...editor, person: 'o' }
  assert.deepEqual(write(saved, original, saved, former), saved)
  assert.deepEqual(write(saved, original, saved, { ...former, guest: true }), saved)
  assert.equal(decide(saved, original, saved, { ...former, role: V }).status, 'refused')
  assert.notEqual(decide(saved, original, doc({ a: O, o: E, b: E }, 'a'), former).status, 'write')
})

test('owner and editor additions of the same person respect both arrival orders', () => {
  const view = doc({ o: O, a: E, b: V, c: V })
  const edit = doc({ o: O, a: E, b: V, c: E })
  for (const [ownerChoice, editorChoice] of [[view, edit], [edit, view]] as const) {
    const editorFirst = write(original, original, editorChoice, editor)
    assert.deepEqual(write(editorFirst, original, ownerChoice), view)
    const ownerFirst = write(original, original, ownerChoice)
    const second = decide(ownerFirst, original, editorChoice, editor)
    assert.deepEqual(second, { status: 'conflict', reason: 'recipient_changed', person: 'c', role: ownerChoice.access.at(-1)?.role })
  }
})

test('pending email gives an editor no independent grant or ownership', () => {
  const person = newId('acct')
  const reader = { person, workspace: newId('acct') }
  const actor = { ...editor, person, members: new Set([...members, person]) }
  const base = doc({ o: O, [person]: E })
  const email = 'editor@x.test'
  const sent = doc({ o: O, [person]: E, [email]: E })
  const saved = write(base, base, sent, actor)
  const places = { role: 'Member', teams: new Map(), projects: new Map() } as const
  assert.equal(roleOf(saved, reader, places), E)
  const afterRemoval = write(saved, saved, doc({ o: O, [email]: E }))
  assert.equal(roleOf(afterRemoval, reader, places), null)
  assert.equal(decide(base, base, doc({ [email]: O, o: E, [person]: E }, email), actor).status, 'refused')
})

test('two editors keep the first addition and receive a single decision for a mixed request', () => {
  const base = doc({ o: O, a: E, b: E })
  const second = { ...editor, person: 'b' }
  for (const role of [V, E]) {
    const first = doc({ o: O, a: E, b: E, c: role })
    const current = write(base, base, first, editor)
    const other = role === V ? E : V
    const conflict = { status: 'conflict', reason: 'recipient_changed', person: 'c', role }
    assert.deepEqual(write(current, base, first, second), current)
    assert.deepEqual(write(current, current, first, second), current)
    assert.deepEqual(decide(current, base, doc({ o: O, a: E, b: E, c: other }), second), conflict)
    const mixed = doc({ o: O, a: E, b: E, 'new@x.test': E, c: other })
    assert.deepEqual(decide(current, base, mixed, second), conflict)
    assert.deepEqual(decide(current, current, mixed, second), { status: 'refused' })
    assert.deepEqual(current, first)
  }
})

test('a writer needs current edit rights before any recipient decision', () => {
  const old = doc({ o: O, a: E })
  const sent = doc({ o: O, a: E, c: E })
  for (const role of [null, V]) {
    const current = doc({ o: O, ...(role && { a: role }), c: V })
    for (const base of [old, current, null]) {
      assert.deepEqual(decide(current, base, sent, { ...editor, role }), { status: 'refused' })
    }
  }
})

test('a new grant needs evidence of continued absence or a fresh decision after removal', () => {
  const addition = doc({ o: O, a: E, b: V, c: E })
  for (const actor of [editor, owner]) {
    for (const intervening of [null, [addition], [addition, original], [{ owner: 'o', access: null }]]) {
      assert.deepEqual(decide(original, original, addition, actor, intervening), { status: 'conflict', reason: 'recipient_changed' })
    }
    assert.deepEqual(decide(original, original, addition, actor, [original]), { status: 'write', fields: addition })
    assert.deepEqual(write(original, original, addition, actor), addition)
  }
})

test('a pending address conflict carries the current role without the address', () => {
  const base = doc({ o: O, a: E })
  const now = doc({ o: O, a: E, 'A@x.test': V })
  const sent = doc({ o: O, a: E, 'a@x.test': E })
  assert.deepEqual(decide(now, base, sent, editor), { status: 'conflict', reason: 'recipient_changed', role: V })
})
