import assert from 'node:assert/strict'
import { test } from 'node:test'
import { commentPath, commentSeeker } from './commentPlace.ts'

function place(name: string) {
  const seen: string[] = []
  let left = () => {}
  const element = {
    dataset: {} as Record<string, string | undefined>,
    tabIndex: 0,
    getBoundingClientRect: () => ({ height: 100 }),
    scrollIntoView: (options: ScrollIntoViewOptions) => { seen.push(`${name} ${options.block} ${options.behavior}`) },
    focus: (options: FocusOptions) => { seen.push(`${name} focus, scrolls ${!options.preventScroll}`) },
    addEventListener: (_type: string, leave: () => void) => { left = leave },
  }
  return { element, seen, leave: () => left() }
}

const listOf = (places: Record<string, ReturnType<typeof place>>) => ({
  querySelectorAll: () => Object.entries(places).map(([comment, { element }]) => ({ dataset: { comment }, closest: () => element })),
}) as unknown as HTMLElement

const open = { focus: true, answered: true }

const focusOn = (field: string | null) => {
  const activeElement = { matches: (selector: string) => field !== null && selector.split(', ').some(one => one.startsWith(field)) }
  Object.defineProperty(globalThis, 'document', { configurable: true, value: { activeElement } })
}
focusOn(null)

test('the address of a comment names its issue and the comment, whatever its id holds', () => {
  assert.equal(commentPath('ADV-1'), '/issue/ADV-1')
  for (const id of ['a4', 'a b&c=d?e#f', '50%+1/ổ']) {
    const [path, query] = commentPath('ADV-1', id).split('?')
    assert.equal(path, '/issue/ADV-1')
    assert.deepEqual(Object.fromEntries(new URLSearchParams(query)), { comment: id })
    assert.ok(!query!.includes('#'))
  }
})

test('a comment and a reply are found by their id, take the focus without a slide and stay marked until the focus leaves', () => {
  for (const id of ['a4', 'a4r']) {
    const places = { a4: place('comment'), a4r: place('reply') }
    commentSeeker().look(listOf(places), id, open)
    const [found, other] = id === 'a4' ? [places.a4, places.a4r] : [places.a4r, places.a4]
    const name = id === 'a4' ? 'comment' : 'reply'
    assert.deepEqual(found.seen, [`${name} focus, scrolls false`, `${name} center instant`])
    assert.equal(found.element.tabIndex, -1)
    assert.ok('pointed' in found.element.dataset)
    assert.deepEqual(other.seen, [])
    found.leave()
    assert.ok(!('pointed' in found.element.dataset))
  }
})

test('a person who is typing keeps the focus, and the comment still comes into sight', () => {
  for (const field of ['input', 'textarea', '[contenteditable]']) {
    focusOn(field)
    const a4 = place('comment'), list = listOf({ a4 }), seeker = commentSeeker()
    assert.equal(seeker.look(list, 'a4', open), 'settled')
    focusOn(null)
    assert.equal(seeker.look(list, 'a4', open), 'settled')
    assert.deepEqual(a4.seen, ['comment center instant'], field)
    assert.ok(!('pointed' in a4.element.dataset), field)
  }
})

test('stepping to a comment scrolls to it and leaves the focus where it is, and opening it then moves the focus', () => {
  const a4 = place('comment'), list = listOf({ a4 }), seeker = commentSeeker()
  seeker.look(list, 'a4', { focus: false, answered: true })
  assert.deepEqual(a4.seen, ['comment center instant'])
  assert.ok(!('pointed' in a4.element.dataset))
  seeker.look(list, 'a4', open)
  assert.deepEqual(a4.seen.slice(1), ['comment focus, scrolls false', 'comment center instant'])
})

test('a comment that is gone, or belongs to another issue, leaves the issue at its top for good', () => {
  const a4 = place('comment'), late = place('late'), seeker = commentSeeker()
  assert.equal(seeker.look(listOf({ a4 }), 'late', open), 'settled')
  assert.equal(seeker.look(listOf({ a4, late }), 'late', open), 'settled')
  assert.deepEqual([...a4.seen, ...late.seen], [])
})

test('a comment is waited for until the server has answered, unless the person has begun something else', () => {
  const waiting = { focus: true, answered: false }
  const late = place('late'), seeker = commentSeeker()
  assert.equal(seeker.look(listOf({}), 'late', waiting), 'waiting')
  assert.equal(seeker.look(listOf({ late }), 'late', open), 'settled')
  assert.equal(late.seen.length, 2)

  const other = place('other'), given = commentSeeker()
  assert.equal(given.look(listOf({}), 'other', waiting), 'waiting')
  given.giveUp()
  assert.equal(given.look(listOf({ other }), 'other', open), 'settled')
  assert.deepEqual(other.seen, [])
})

test('a comment is shown once, also when it is changed or deleted while the page is open, and again when its address is opened again', () => {
  const a4 = place('comment'), list = listOf({ a4 }), seeker = commentSeeker()
  seeker.look(list, 'a4', open)
  seeker.look(list, 'a4', open)
  assert.equal(seeker.look(listOf({}), 'a4', open), 'settled')
  assert.equal(a4.seen.length, 2)
  seeker.look(list, undefined, open)
  seeker.look(list, 'a4', open)
  assert.equal(a4.seen.length, 4)
})
