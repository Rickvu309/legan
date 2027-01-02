import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { AccountId, RunId } from '../../platform/index.ts'
import { standingOf, wordsBefore } from './rounds.ts'
import type { TalkRow } from './talkRows.ts'
import { isGoing, shownOf, type Asking, type RowEnd } from './talkState.ts'
import { whyFor } from './talkWords.ts'

const row = (run: string, more: Partial<TalkRow> = {}): TalkRow => ({ n: '1', kind: 'ask', main: 'main', key: run, run: run as RunId, asked: 'asked', talk: 'talk', mainRun: 'run_m' as RunId, requestRun: 'run_m', review: null, startedBy: 'me' as AccountId, tries: 1, stoppedBy: null, at: new Date(0), files: [], carried: [], endedRun: null, ...more })
const end = (state: RowEnd['state'], why: string | null = null): RowEnd => ({ state, why })
const rest: Asking = { goesOn: false, isSameRequest: true }
const points = (...numbers: number[]) => ({ isAgreed: false, points: numbers.map(number => ({ number, text: 'It' })) })

function shown(rows: readonly TalkRow[], ends: Record<string, RowEnd>, { verdicts = [], isStopped = false, asking = rest }: { verdicts?: readonly (ReturnType<typeof points> | null)[]; isStopped?: boolean; asking?: Asking } = {}) {
  const review = rows.filter(one => one.review)
  const standing = review.length ? standingOf(review.map(({ run }, i) => ({ run, verdict: verdicts[i] ?? null }))) : null
  const latest = [rows.findLast(({ kind }) => kind === 'ask'), rows.findLast(({ kind }) => kind === 'work')].filter(one => !!one).toSorted((a, b) => rows.indexOf(a) - rows.indexOf(b))
  const { kind, state, round, openPoints, needsYou, mayStop, why } = shownOf({ main: 'main', asked: 'asked', person: 'me' as AccountId, messages: rows.length, latest, review }, new Map(Object.entries(ends)), standing, isStopped, asking)
  return [kind, state, round, openPoints, needsYou, mayStop, why]
}

const one = row('a', { review: 'r' })
const two = row('b', { review: 'r' })

test('each state of a review', () => {
  const done = { a: end('done') }
  assert.deepEqual(shown([one], { a: end('waits') }), ['review', 'waits', 1, 0, false, true, null])
  assert.deepEqual(shown([one], done, { verdicts: [points(1, 2)], asking: { ...rest, goesOn: true } }), ['review', 'open', 1, 2, false, true, null])
  assert.deepEqual(shown([one], done, { verdicts: [points(1)], asking: { ...rest, goesOn: true } }), ['review', 'open', 1, 1, false, true, null])
  assert.deepEqual(shown([one, two], { a: end('done'), b: end('done') }, { verdicts: [points(1, 2), points()], asking: { ...rest, goesOn: true } }), ['review', 'open', 2, 2, false, true, null], 'an answer without points keeps the earlier ones open')
  assert.deepEqual(shown([one], done, { verdicts: [points(1)] }), ['review', 'left', 1, 1, false, false, null])
  assert.deepEqual(shown([one], done, { verdicts: [{ isAgreed: true, points: [] }] }), ['review', 'agreed', 1, 0, false, false, null])
  const both = { a: end('done'), b: end('done') }
  assert.deepEqual(shown([one, two], both, { verdicts: [points(1), points(1)] }), ['review', 'undecided', 2, 1, true, false, null])
  assert.deepEqual(shown([one, two], both, { verdicts: [points(1), points(1)], asking: { ...rest, isSameRequest: false } }), ['review', 'undecided', 2, 1, false, false, null], 'the person wrote again')
  assert.deepEqual(shown([one, two], { a: end('done'), b: end('waits') }, { verdicts: [points(1)] }), ['review', 'waits', 2, 0, false, true, null])
  assert.deepEqual(shown([one], done, { verdicts: [points(1)], isStopped: true }), ['review', 'stopped', 1, 0, false, false, null])
  assert.deepEqual(shown([one, { ...two, stoppedBy: 'person' }], { a: end('done'), b: end('stopped') }, { verdicts: [points(1)] }), ['review', 'stopped', 2, 0, false, false, null])
  assert.deepEqual(shown([one], { a: end('failed', 'Why.') }), ['review', 'failed', 1, 0, false, false, 'Why.'])
})

test('a no is the reason only when nothing else ended the review', () => {
  const said = { ...rest, shutBy: 'no' as const }
  const NO = 'You said no, so the review ended.'
  const why = (end_: RowEnd, isStopped = false) => shown([one], { a: end_ }, { verdicts: [points(1)], isStopped, asking: said }).slice(1).filter((_, i) => i === 0 || i === 5)
  assert.deepEqual(why(end('done')), ['stopped', NO])
  assert.deepEqual(why(end('done'), true), ['stopped', null])
  assert.deepEqual(why(end('stopped')), ['stopped', null])
})

test('questions and work: what still goes on is shown first', () => {
  const [asks, works] = [row('a'), row('w', { kind: 'work' })]
  assert.deepEqual(shown([asks], { a: end('waits') }), ['question', 'waits', 0, 0, false, true, null])
  assert.deepEqual(shown([asks], { a: end('done') }), ['question', 'answered', 0, 0, false, false, null])
  assert.deepEqual(shown([works], { w: end('waits_for_chat') }), ['work', 'waits_for_chat', 0, 0, false, true, null])
  assert.deepEqual(shown([works], { w: end('works') }), ['work', 'works', 0, 0, false, false, null])
  assert.deepEqual(shown([works, asks], { w: end('waits_for_chat'), a: end('done') }), ['work', 'waits_for_chat', 0, 0, false, true, null])
  assert.deepEqual(shown([works, asks], { w: end('done'), a: end('done') }), ['question', 'answered', 0, 0, false, false, null])
  const ends = { a: end('done'), w: end('done') }
  assert.deepEqual(shown([one, works], ends, { verdicts: [points(1)] }).slice(0, 2), ['review', 'left'], 'a review of the same request stays in sight')
  assert.deepEqual(shown([one, { ...works, requestRun: 'run_later' }], ends, { verdicts: [points(1)] }).slice(0, 2), ['work', 'done'])
  assert.deepEqual(shown([one, works], { a: end('done'), w: end('works') }, { verdicts: [points(1)] }).slice(0, 2), ['work', 'works'])
})

test('the text of an answer comes without the lines for Legan', () => {
  assert.equal(wordsBefore('All is right.\n\n**Agreed**\n'), 'All is right.')
  assert.equal(wordsBefore('Agreed'), '')
  assert.equal(wordsBefore('I read it.\n\nOpen points:\n1. The price'), 'I read it.')
  assert.equal(wordsBefore(' It is wrong. '), 'It is wrong.')
  assert.equal(wordsBefore('Text\nOpen points:\nall of it'), 'Text\nOpen points:\nall of it')
})

test('why it ended is a sentence for the person', () => {
  assert.equal(whyFor('agent_signed_out', 'raw'), 'Its AI is signed out on that computer. You have to sign in there again.')
  assert.equal(whyFor('plan_limit', null), 'Its AI account has reached its limit.')
  assert.equal(whyFor('chat_deleted', null), 'That chat was deleted.')
  assert.equal(whyFor('something_new', ' It broke. '), 'It broke.')
  assert.equal(whyFor('something_new', null), null)
  assert.equal(whyFor('toString', null), null)
})

test('work that waits for the person still goes on even when the main chat cannot stop it', () => {
  assert.ok(isGoing({ kind: 'work', state: 'waits', round: 0, mostRounds: 2, openPoints: 0, messages: 1, needsYou: false, mayStop: false, why: null }))
})
