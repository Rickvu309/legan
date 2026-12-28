import test from 'node:test'
import assert from 'node:assert/strict'
import type { Block } from '../../../../../shared/index.ts'
import { createLiveHeadings, headingsOf } from './liveHeadings.ts'

const BODY: Block[] = [
  { id: 'h1', type: 'h', text: 'Costs', level: 1 },
  { id: 'p1', type: 'p', text: 'Rent is due.' },
  { id: 'h2', type: 'h', text: 'Next steps' },
  { id: 'h3', type: 'h', text: '  ' },
]
const withText = (id: string, text: string) => BODY.map(b => (b.id === id ? { ...b, text } as Block : { ...b }))
const texts = (blocks: readonly { text: string }[]) => blocks.map(b => b.text)

const listened = (body: Block[] | undefined = BODY) => {
  const headings = createLiveHeadings(body)
  const calls: string[][] = []
  const stop = headings.subscribe(() => { calls.push(texts(headings.read())) })
  return { headings, calls, stop }
}

test('headings are the heading blocks that have words, in order', () => {
  assert.deepEqual(headingsOf(BODY).map(b => b.id), ['h1', 'h2'])
  assert.deepEqual(headingsOf(undefined), [])
})

test('fifty keys in a paragraph call no listener and keep the same list', () => {
  const { headings, calls } = listened()
  const first = headings.read()
  for (let i = 1; i <= 50; i++) headings.show(withText('p1', 'x'.repeat(i)))
  assert.equal(calls.length, 0)
  assert.equal(headings.read(), first)
})

test('each key in a heading calls the listener once, with the words as they are now', () => {
  const { headings, calls } = listened()
  for (const text of ['Next steps i', 'Next steps in', 'Next steps in']) headings.show(withText('h2', text))
  assert.deepEqual(calls, [['Costs', 'Next steps i'], ['Costs', 'Next steps in']])
})

test('a heading that is added, moved, removed or changes its level calls the listener', () => {
  const { headings, calls } = listened()
  headings.show(withText('h3', 'Risks'))
  headings.show([BODY[2]!, BODY[0]!])
  headings.show([BODY[2]!])
  headings.show([{ ...BODY[2]!, level: 3 } as Block])
  headings.show([])
  assert.deepEqual(calls, [['Costs', 'Next steps', 'Risks'], ['Next steps', 'Costs'], ['Next steps'], ['Next steps'], []])
})

test('a listener that stopped is not called', () => {
  const { headings, calls, stop } = listened()
  stop()
  headings.show([])
  assert.equal(calls.length, 0)
  assert.deepEqual(headings.read(), [])
})
