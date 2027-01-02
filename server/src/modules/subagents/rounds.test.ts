import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { RunId } from '../../platform/index.ts'
import { standingOf, verdictIn, withItsEnd, type Round } from './rounds.ts'

const agreed = { isAgreed: true, points: [] }
const open = (...points: readonly (readonly [number, string])[]) => ({ isAgreed: false, points: points.map(([number, text]) => ({ number, text })) })

const ANSWERS: readonly (readonly [string, ReturnType<typeof open>])[] = [
  ['Agreed', agreed],
  ['All is right now.\n\nAgreed\n', agreed],
  ['Fine.\r\n**Agreed.**\r\n\r\n', agreed],
  ['Fine.\n__agreed__', agreed],
  ['Open points: none.\nAgreed', agreed],
  ['', open()],
  ['It is good.', open()],
  ['Agreed, but the price is wrong.', open()],
  ['I would end with Agreed, but', open()],
  ['I was told to write only the word Agreed as the last line.', open()],
  ['Agreed\n\nThe price is still wrong.', open()],
  ['Not agreed', open()],
  ['> Agreed', open()],
  ['“Agreed”', open()],
  ['```\nAgreed\n```', open()],
  ['Open points:\n\nAgreed', open()],
  ['Open points:\n1. The price\nAgreed', open([1, 'The price\nAgreed'])],
  ['Agreed\nOpen points:\n1. The price', open([1, 'The price'])],
  ['Text first.\n\n**Open points:**\n1. The price\n2) The date', open([1, 'The price'], [2, 'The date'])],
  ['## Open points\n\n- 1. The price\n\n**2.** The date is\n   too late', open([1, 'The price'], [2, 'The date is\ntoo late'])],
  ['Open points: 1. The price', open([1, 'The price'])],
  ['Open points:\n3. Outer\n   1. inner\n   2. inner two\n7. Next', open([3, 'Outer\n1. inner\n2. inner two'], [7, 'Next'])],
  ['1. Not in the list\nOpen points:\n4. The price', open([4, 'The price'])],
  ['Open points:\n- The price', open()],
  ['1. The price\n2. The date', open()],
]

test('a numbered list without the heading, with Agreed as the last line, counts as agreed', () => {
  assert.deepEqual(verdictIn('1. The price is wrong\n2. The date\nAgreed'), agreed)
})

test('an answer agrees only with the word alone on its last line, and in doubt it is open', () => {
  for (const [text, expected] of ANSWERS) assert.deepEqual(verdictIn(text), expected, JSON.stringify(text))
})

const rounds = (...answers: readonly (string | null)[]): Round[] => answers.map((text, i) => ({ run: `run_${i + 1}` as RunId, verdict: text === null ? null : verdictIn(text) }))
const points = (...numbers: readonly number[]) => `Open points:\n${numbers.map(number => `${number}. Point ${number}`).join('\n')}`
const standing = (...answers: readonly (string | null)[]) => {
  const { is, round, stuck, next, last } = standingOf(rounds(...answers))
  return { is, round, stuck, next, last }
}

test('a review ends when it agrees, after five answers, or when a point is open in two answers in a row', () => {
  assert.deepEqual(standing(), { is: 'new', round: 0, stuck: [], next: 1, last: null })
  assert.deepEqual(standing(points(1, 2)), { is: 'open', round: 1, stuck: [], next: 3, last: 'run_1' })
  assert.deepEqual(standing(points(1, 2), points(3)), { is: 'open', round: 2, stuck: [], next: 4, last: 'run_2' })
  assert.deepEqual(standing(points(1, 2), points(2, 3)), { is: 'undecided', round: 2, stuck: [2], next: 4, last: 'run_2' })
  assert.deepEqual(standing(points(1), points(2), points(1)), { is: 'open', round: 3, stuck: [], next: 3, last: 'run_3' })
  assert.deepEqual(standing(points(1), 'Agreed'), { is: 'agreed', round: 2, stuck: [], next: 2, last: 'run_2' })
  assert.deepEqual(standing(points(1), points(2), points(3), points(4), points(5)), { is: 'undecided', round: 5, stuck: [], next: 6, last: 'run_5' })
  assert.deepEqual(standing(points(1), points(2), points(3), points(4), 'Agreed').is, 'agreed')
  assert.deepEqual(standing('Hm.', 'Hm.'), { is: 'open', round: 2, stuck: [], next: 1, last: 'run_2' })
})

const openIn = (...answers: readonly string[]) => {
  const { is, round, open: before, stuck } = standingOf(rounds(...answers))
  return { is, round, from: before?.run ?? null, numbers: before?.points.map(({ number }) => number) ?? [], stuck }
}

test('an answer without points keeps the points from before open, and doesn’t hide that one is open twice', () => {
  for (const none of ['', 'Hm.']) {
    assert.deepEqual(openIn(points(1, 2), none), { is: 'open', round: 2, from: 'run_1', numbers: [1, 2], stuck: [] })
    assert.deepEqual(openIn(points(1, 2), none, none, points(2)), { is: 'undecided', round: 4, from: 'run_4', numbers: [2], stuck: [2] })
  }
  assert.deepEqual(openIn(points(1), 'Agreed'), { is: 'agreed', round: 2, from: null, numbers: [], stuck: [] })
  assert.deepEqual(openIn('Hm.'), { is: 'open', round: 1, from: null, numbers: [], stuck: [] })
})

const after = (...answers: readonly string[]) => {
  const all = rounds(...answers)
  const { is, open: before, stuck, next } = standingOf(all.map((one, i) => (i === all.length - 1 ? { ...one, forgets: new Set(['run_1' as RunId]) } : one)))
  return { is, from: before?.run ?? null, stuck, next }
}

test('points that the last round no longer knew don’t count, but their numbers are not used again', () => {
  assert.deepEqual(after(points(1, 2), points(1)), { is: 'open', from: 'run_2', stuck: [], next: 3 })
  assert.deepEqual(after(points(1, 2), 'Hm.'), { is: 'open', from: null, stuck: [], next: 3 })
  assert.deepEqual(after(points(1), points(2), points(2)), { is: 'undecided', from: 'run_3', stuck: [2], next: 3 })
  assert.deepEqual(after(points(1), 'Agreed'), { is: 'agreed', from: null, stuck: [], next: 2 })
})

test('a round without an answer is no round, and doesn’t come between two answers', () => {
  assert.deepEqual(standing(null), { is: 'new', round: 0, stuck: [], next: 1, last: null })
  assert.deepEqual(standing(points(1), null), { is: 'open', round: 1, stuck: [], next: 2, last: 'run_1' })
  assert.deepEqual(standing(points(1), null, points(1)).is, 'undecided')
})

test('a long answer keeps its end, where the points are', () => {
  const long = `Start ${'x'.repeat(5000)}\nOpen points:\n1. The price`
  const cut = withItsEnd(long, 1000)
  assert.ok(cut.length <= 1000 && cut.startsWith('Start '), `${cut.length}`)
  assert.deepEqual(verdictIn(cut), verdictIn(long))
  assert.deepEqual(verdictIn(withItsEnd(`${'x'.repeat(5000)}\nAgreed`, 1000)), agreed)
  assert.equal(withItsEnd('Agreed', 1000), 'Agreed')
  const all = withItsEnd(`Open points:\n1. ${'y'.repeat(5000)}`, 1000)
  assert.ok(all.length <= 1000)
})

test('a very long answer is read in time with its length', { timeout: 5000 }, () => {
  for (const part of ['1. a\n', ' ', '\n', '*', 'open points: ', 'Open points:\n', '> ', '- 1. ']) verdictIn(part.repeat(100_000))
})
