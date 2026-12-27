import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { DocAccess } from '../../../../shared/index.ts'
import { accessAfter, overtaken, visibilityAfter } from './access.ts'

type Roles = Record<string, DocAccess['role']>

const listOf = (roles: Roles): DocAccess[] => Object.entries(roles).map(([who, role]) => (who.includes('@') ? { email: who, role } : { person: who, role }))
const rolesOf = (list: unknown): Roles => Object.fromEntries((list as DocAccess[]).map(one => [one.person ?? one.email, one.role]))
const after = (now: Roles, from: Roles, to: Roles): Roles => rolesOf(accessAfter(listOf(now), listOf(from), listOf(to)))

const [O, E, V] = ['Owner', 'Can edit', 'Can view'] as const

for (const [what, now, from, to, want] of [
  ['a person whose access was taken away stays away when another page changes their role', { o: O }, { o: O, a: V }, { o: O, a: E }, { o: O }],
  ['a person one page takes away is away, also when another page changed their role', { o: O, a: V }, { o: O, a: E }, { o: O }, { o: O }],
  ['a person taken away can be given access again by who has seen it', { o: O }, { o: O }, { o: O, a: E }, { o: O, a: E }],
  ['a role made smaller can be raised again by who has seen it', { o: O, a: V }, { o: O, a: V }, { o: O, a: E }, { o: O, a: E }],
  ['a person two pages add has the smaller of both roles', { o: O, a: E }, { o: O }, { o: O, a: V }, { o: O, a: V }],
  ['a person two pages add has the smaller of both roles, also when it was saved first', { o: O, a: V }, { o: O }, { o: O, a: E }, { o: O, a: V }],
  ['a role made smaller stays when the same person is only listed by the other page', { o: O, a: V }, { o: O, a: E }, { o: O, a: E, b: E }, { o: O, a: V, b: E }],
  ['the owner stays the owner', { o: O, a: E }, { o: E, a: E }, { a: E }, { o: O, a: E }],
  ['a new owner is the only one, beside a person added meanwhile', { o: O, a: E, b: V }, { o: O, a: E }, { a: O, o: E }, { a: O, o: E, b: V }],
  ['a new owner stays it when another page takes them away', { a: O, o: E }, { o: O, a: E }, { o: O }, { a: O, o: E }],
  ['a new owner stays it when another page makes their role smaller', { a: O, o: E }, { o: O, a: E }, { o: O, a: V }, { a: O, o: E }],
  ['a new owner is added when nobody had listed them', { o: O }, { o: O }, { a: O, o: E }, { a: O, o: E }],
  ['an address is one address, however it is written', { o: O, 'A@x.test': E }, { o: O, 'a@x.test': E }, { o: O }, { o: O }],
  ['a person and an address are two entries', { o: O, a: E, 'a@x.test': V }, { o: O, 'a@x.test': V }, { o: O }, { o: O, a: E }],
] satisfies [string, Roles, Roles, Roles, Roles][]) test(`who has a document: ${what}`, () => {
  assert.deepEqual(after(now, from, to), want)
  assert.deepEqual(after(want, from, to), want)
})

test('who has a document: the first list of a document is saved as it is', () => {
  assert.deepEqual(accessAfter(undefined, listOf({ o: O }), listOf({ o: O, a: E })), listOf({ o: O, a: E }))
})

test('who has a document: whatever two pages do to the same list, in either order nobody has more than either page left them', () => {
  const roles = [undefined, E, V]
  const people = (a: DocAccess['role'] | undefined, b: DocAccess['role'] | undefined): Roles => ({ o: O, ...(a && { a }), ...(b && { b }) })
  const every = roles.flatMap(a => roles.map(b => people(a, b)))
  const size = (role: DocAccess['role'] | undefined) => (role === undefined ? 0 : role === V ? 1 : 2)
  for (const from of every) for (const one of every) for (const two of every) {
    const [first, second] = [after(after(from, from, one), from, two), after(after(from, from, two), from, one)]
    for (const who of ['a', 'b']) {
      const [was, x, y] = [from, one, two].map(list => size(list[who]))
      const want = x === was ? y : y === was ? x : Math.min(x!, y!)
      assert.deepEqual([size(first[who]), size(second[who])], [want, want], JSON.stringify([from, one, two, who]))
    }
    assert.deepEqual([first['o'], second['o']], [O, O])
  }
})

test('who has a document: a new owner holds only while the owner and the new owner’s role are what the page knew', () => {
  const doc = (owner: string, roles: Roles) => ({ owner, access: listOf(roles) })
  const [from, to] = [doc('o', { o: O, a: E }), doc('a', { a: O, o: E })]
  const now = {
    'the same': from,
    'a person added': doc('o', { o: O, a: E, b: E }),
    'the same new owner': doc('a', { a: O, o: E }),
    'another new owner': doc('b', { b: O, o: E, a: E }),
    'the new owner taken away': doc('o', { o: O }),
    'the new owner’s role made smaller': doc('o', { o: O, a: V }),
  }
  assert.deepEqual(Object.entries(now).filter(([, doc]) => overtaken(doc, from, to)).map(([what]) => what), ['another new owner', 'the new owner taken away', 'the new owner’s role made smaller'])
  assert.equal(overtaken(now['another new owner'], from, { ...from, access: listOf({ o: O }) }), false)
})

test('who has a document: of two places chosen from the same start the one fewer people see holds, and one after the other the last', () => {
  const kinds = ['Only you', 'Restricted', 'Marketing', 'Workspace']
  for (const from of [...kinds, undefined]) for (const one of kinds) for (const two of kinds) {
    if (one === from || two === from) continue
    assert.equal(visibilityAfter(one, from, two), kinds[Math.min(kinds.indexOf(one), kinds.indexOf(two))])
    assert.equal(visibilityAfter(one, one, two), two)
  }
})
