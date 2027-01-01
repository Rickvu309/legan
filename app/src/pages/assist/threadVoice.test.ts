import assert from 'node:assert/strict'
import { test } from 'node:test'
import { END_HEARD_MS, reasonsIn, threadVoice } from './threadVoice.ts'

const WHY = 'Legan’s changes were not applied, because deck.json has a problem:\n- slide 2: too long\nAsk Legan to fix it.'
const HEARD = 'Legan’s changes were not applied, because deck.json has a problem: slide 2: too long Ask Legan to fix it.'
const SAVING = 'Saving the result…'
const reasons = (...bodies: string[]) => reasonsIn(bodies.map((body, i) => ({ id: `r1-document-${i}`, about: 'result', body })))
const still = { run: 'r1', live: false, line: '', end: 'Legan finished.', reasons: reasons(), answered: true }
const listen = (start: Partial<typeof still> = {}, told?: Set<string>) => {
  const said: string[] = []
  return { said, voice: threadVoice({ ...still, ...start }, text => said.push(text), told) }
}

test('a reason that arrives while the chat is open is said once', () => {
  const { said, voice } = listen()
  voice.next(still)
  voice.next({ ...still, reasons: reasons(WHY) })
  voice.next({ ...still, reasons: reasons(WHY) })
  assert.deepEqual(said, [HEARD])
})

test('a reason that was there when the chat opened is not said, and one that comes after it is', () => {
  const { said, voice } = listen({ reasons: reasons(WHY) })
  voice.next({ ...still, reasons: reasons(WHY) })
  assert.deepEqual(said, [])
  voice.next({ ...still, reasons: reasons(WHY, 'Another.') })
  assert.deepEqual(said, ['Another.'])
})

test('a chat opened from the copy in the browser says no reason until the server has answered, and then the new ones, also after the connection was lost', () => {
  for (const together of [false, true]) {
    const { said, voice } = listen({ answered: false })
    if (!together) voice.next({ ...still, answered: false, reasons: reasons(WHY) })
    voice.next({ ...still, reasons: reasons(WHY) })
    assert.deepEqual(said, [])
    voice.next({ ...still, answered: false, reasons: reasons(WHY) })
    voice.next({ ...still, answered: false, reasons: reasons(WHY, 'Another.') })
    assert.deepEqual(said, ['Another.'])
  }
})

test('two views of one chat say a reason once', () => {
  const told = new Set<string>()
  const [one, other] = [listen({}, told), listen({}, told)]
  for (const { voice } of [one, other]) voice.next({ ...still, reasons: reasons(WHY) })
  assert.deepEqual([one.said, other.said], [[HEARD], []])
})

test('the end of a run is heard in full, then the reason, and the end of saving does not cut it off', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const { said, voice } = listen({ live: true })
  voice.next({ ...still, live: true })
  voice.next({ ...still, line: SAVING })
  voice.next({ ...still, line: SAVING, reasons: reasons(WHY) })
  voice.next({ ...still, reasons: reasons(WHY) })
  assert.deepEqual(said, [`Legan finished. ${SAVING}`])
  t.mock.timers.tick(END_HEARD_MS)
  assert.deepEqual(said, [`Legan finished. ${SAVING}`, HEARD])
  voice.next({ ...still, line: 'Land rights memo saved', reasons: reasons(WHY) })
  assert.deepEqual(said.at(-1), 'Land rights memo saved')
})

test('a saved result and a reason that arrive together are both said', () => {
  const { said, voice } = listen({ line: SAVING })
  voice.next({ ...still, line: 'Land rights memo saved', reasons: reasons(WHY) })
  assert.deepEqual(said, [`Land rights memo saved ${HEARD}`])
})

test('a reason that comes while the next message is at work is said, and the next step takes its place', () => {
  const { said, voice } = listen()
  voice.next({ ...still, run: 'r2', live: true, reasons: reasons(WHY) })
  voice.next({ ...still, run: 'r2', live: true, line: 'Wrote report.md', reasons: reasons(WHY) })
  assert.deepEqual(said, [HEARD, 'Wrote report.md'])
})

test('without a reason, the region follows the line, and a new run clears the end of the last one', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const { said, voice } = listen({ live: true })
  voice.next(still)
  voice.next({ ...still, run: 'r2', live: true })
  voice.next({ ...still, run: 'r2', live: true, line: 'Wrote report.md' })
  t.mock.timers.tick(END_HEARD_MS)
  assert.deepEqual(said, ['Legan finished.', '', 'Wrote report.md'])
})

test('a view that is closed says nothing more', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const { said, voice } = listen({ live: true })
  voice.next({ ...still, line: SAVING })
  voice.next({ ...still, reasons: reasons(WHY) })
  voice.stop()
  t.mock.timers.tick(END_HEARD_MS)
  assert.deepEqual(said, [`Legan finished. ${SAVING}`])
})

test('a reason that is no longer true leaves the region, and one that ended before it was said is not said', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const { said, voice } = listen()
  voice.next({ ...still, reasons: reasons(WHY) })
  voice.next({ ...still, reasons: reasons(WHY), line: '' })
  assert.deepEqual(said, [HEARD])
  voice.next(still)
  voice.next(still)
  assert.deepEqual(said, [HEARD, ''])
  voice.next({ ...still, run: 'r2', live: true })
  voice.next({ ...still, run: 'r2' })
  voice.next({ ...still, run: 'r2', reasons: reasons('', WHY) })
  voice.next({ ...still, run: 'r2' })
  t.mock.timers.tick(END_HEARD_MS)
  assert.equal(said.at(-1), 'Legan finished.')
})
