import assert from 'node:assert/strict'
import { test } from 'node:test'
import { changedList, listChange } from './lists.ts'
import type { Entry } from './lists.ts'

function dice(seed: number) {
  let n = seed
  const next = () => { n = (Math.imul(n, 1_664_525) + 1_013_904_223) >>> 0; return n / 2 ** 32 }
  return { chance: (part: number) => next() < part, of: <T,>(list: readonly T[]): T => list[Math.floor(next() * list.length)]! }
}

const repliesOf = (item: Entry) => (item['replies'] ?? []) as Entry[]
const everyId = (list: Entry[]): string[] => list.flatMap(item => [item.id, ...repliesOf(item).map(x => x.id)])

function acted(list: Entry[], { chance, of }: ReturnType<typeof dice>, who: string, made: string[], deleted: Set<string>): Entry[] {
  let next = list
  for (let i = 0; i < 4; i++) {
    const id = `${who}${made.length}`
    const one = next.length ? of(next) : null
    const change = (fn: (item: Entry) => Entry) => { next = next.map(item => (item === one ? fn(item) : item)) }
    const what = of(['add', 'add', 'delete', 'edit', 'reply', 'react', 'sent', 'clear'])
    if (what === 'add' || !one) { made.push(id); next = [...next, { id, text: id, ...(chance(0.7) && { replies: [] }), ...(chance(0.7) && { reactions: {} }), ...(chance(0.3) && { unsent: true, attach: [{ name: id }] }) }] }
    else if (what === 'delete' && chance(0.5)) { for (const gone of everyId([one])) deleted.add(gone); next = next.filter(item => item !== one) }
    else if (what === 'edit') change(item => ({ ...item, text: `${who} edit ${i}` }))
    else if (what === 'sent') change(item => ({ ...item, unsent: null }))
    else if (what === 'clear') change(({ attach: _attach, ...item }) => item)
    else if (what === 'reply') { made.push(id); change(item => ({ ...item, replies: [...repliesOf(item), { id, text: id }] })) }
    else if (what === 'react') change(item => { const all = (item['reactions'] ?? {}) as Record<string, string[]>; const up = all['up'] ?? []; return { ...item, reactions: { ...all, up: up.includes(who) ? up.filter(x => x !== who) : [...up, who] } } })
  }
  return next
}

test('what a page did holds the same when it is joined twice, and two pages in either order keep every entry', () => {
  for (let seed = 1; seed <= 3000; seed++) {
    const luck = dice(seed * 7919)
    const start = acted([], luck, 's', [], new Set())
    const [a, b] = (['a', 'b'] as const).map(who => {
      const made: string[] = []
      const deleted = new Set<string>()
      const list = acted(start, luck, who, made, deleted)
      return { made, deleted, list, did: listChange(start, list) }
    }) as [{ made: string[]; deleted: Set<string>; list: Entry[]; did: ReturnType<typeof listChange> }, { made: string[]; deleted: Set<string>; list: Entry[]; did: ReturnType<typeof listChange> }]
    assert.deepEqual(changedList(start, a.did), a.list, `seed ${seed}: on its own`)
    for (const [first, second] of [[a, b], [b, a]] as const) {
      const one = changedList(start, first.did)
      assert.deepEqual(changedList(one, first.did), one, `seed ${seed}: twice`)
      const both = changedList(one, second.did)
      assert.deepEqual(changedList(both, second.did), both, `seed ${seed}: the second twice`)
      const ids = everyId(both)
      assert.equal(new Set(ids).size, ids.length, `seed ${seed}: doubled`)
      for (const id of [...a.made.filter(x => !a.deleted.has(x)), ...b.made.filter(x => !b.deleted.has(x))]) {
        const lostWithIts = everyId(start).length && (first.did.changed.some(c => second.did.gone.includes(c.id) && everyId([c.to]).includes(id)))
        if (!lostWithIts) assert.ok(ids.includes(id), `seed ${seed}: ${id} missing`)
      }
    }
  }
})

test('a reply taken away, and a person taken off one reaction, leave what others added meanwhile', () => {
  const was = { id: 'c', replies: [{ id: 'r1' }, { id: 'r2' }], reactions: { up: ['me', 'you'], heart: ['me'] } }
  const did = listChange([was], [{ ...was, replies: [{ id: 'r2' }], reactions: { up: ['you'], heart: ['me'] } }])
  const now = { ...was, replies: [...was.replies, { id: 'theirs' }], reactions: { up: ['me', 'you', 'them'], heart: ['me', 'them'] } }
  assert.deepEqual(changedList([now], did), [{ id: 'c', replies: [{ id: 'r2' }, { id: 'theirs' }], reactions: { up: ['you', 'them'], heart: ['me', 'them'] } }])
})

test('comments joined to those of others are the newest first, and a list this version does not know is written as the page has it', () => {
  const was = { id: 'p', comments: [{ id: 'old' }] }
  const joined = (now: unknown, to: unknown) => changedList([{ ...was, comments: now }], listChange([was], [{ ...was, comments: to }]))[0]!['comments']
  assert.deepEqual(joined([{ id: 'theirs' }, { id: 'old' }], [{ id: 'two' }, { id: 'one' }, { id: 'old' }]), [{ id: 'two' }, { id: 'one' }, { id: 'theirs' }, { id: 'old' }])
  assert.deepEqual(joined(undefined, [{ id: 'one' }, { id: 'old' }]), [{ id: 'one' }])
  assert.deepEqual(joined(['strange'], [{ id: 'one' }, { id: 'old' }]), [{ id: 'one' }, { id: 'old' }])
})
