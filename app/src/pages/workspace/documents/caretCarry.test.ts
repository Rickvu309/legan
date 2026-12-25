import assert from 'node:assert/strict'
import test from 'node:test'
import { carried, pressedOrBefore } from './caretCarry.ts'
import type { Field } from './caretCarry.ts'

const fields = (...texts: string[]): Field[] => texts.map((text, i) => ({ id: 'b' + (i + 1), text }))

function press(before: Field[], after: Field[], marked: string, field = 'b1'): string | null {
  const offset = marked.indexOf('|')
  assert.equal(marked.slice(0, offset) + marked.slice(offset + 1), before.find(f => f.id === field)!.text)
  const spot = carried(before, after, { field, offset })
  if (!spot) return null
  const { text } = after.find(f => f.id === spot.field)!
  return `${spot.field}: ${text.slice(0, spot.offset)}|${text.slice(spot.offset)}`
}

test('words added before the press move it by their length', () => {
  const before = fields('Alpha beta gamma delta.')
  const after = fields('Unsaved words first. Alpha beta gamma delta.')
  assert.equal(press(before, after, 'Alpha beta |gamma delta.'), 'b1: Unsaved words first. Alpha beta |gamma delta.')
  assert.equal(press(before, after, '|Alpha beta gamma delta.'), 'b1: Unsaved words first. |Alpha beta gamma delta.')
})

test('words added after the press leave it where it is, and a press at the end of the text goes to the new end', () => {
  const before = fields('See the price list today.')
  const after = fields('See the price list today. unsaved')
  assert.equal(press(before, after, 'See the price |list today.'), 'b1: See the price |list today. unsaved')
  assert.equal(press(before, after, 'See the price list today.|'), 'b1: See the price list today. unsaved|')
})

test('a line split in two carries the press into the half it belongs to', () => {
  const before = fields('Alpha beta gamma delta.', 'Next.')
  const after: Field[] = [{ id: 'b1', text: 'Alpha beta ' }, { id: 'new', text: 'gamma delta.' }, { id: 'b2', text: 'Next.' }]
  assert.equal(press(before, after, 'Alpha beta gamma |delta.'), 'new: gamma |delta.')
  assert.equal(press(before, after, 'Alpha |beta gamma delta.'), 'b1: Alpha |beta ')
  assert.equal(press(before, after, 'Ne|xt.', 'b2'), 'b2: Ne|xt.')
})

test('lines added above carry the press along, and a removed line leaves the others alone', () => {
  assert.equal(press(fields('Tea', 'Milk and cups'), [{ id: 'b1', text: 'Tea' }, { id: 'x', text: 'Sugar for the shed' }, { id: 'b2', text: 'Milk and cups' }], 'Milk |and cups', 'b2'), 'b2: Milk |and cups')
  assert.equal(press(fields('Tea', 'Sugar', 'Milk and cups'), [{ id: 'b1', text: 'Tea' }, { id: 'b3', text: 'Milk and cups' }], 'Milk |and cups', 'b3'), 'b3: Milk |and cups')
})

test('a press inside words that were replaced goes to the end of the new ones', () => {
  assert.equal(press(fields('Order forty cups today'), fields('Order sixteen plates today'), 'Order for|ty cups today'), 'b1: Order sixteen plates| today')
})

test('a press between two separate changes keeps its place by the words around it', () => {
  const before = fields('The kiosk by the river opens at seven on Mondays.')
  const after = fields('Our kiosk by the river opens at seven on Fridays.')
  assert.equal(press(before, after, 'The kiosk by the river |opens at seven on Mondays.'), 'b1: Our kiosk by the river |opens at seven on Fridays.')
})

test('words removed before the cursor and words added after it, in one update, leave it behind the same word', () => {
  const carry = (marked: string, text: string) => press(fields(marked.replace('|', '')), fields(text), marked)
  assert.equal(carry('We should probably order cups| today.', 'We should order cups and plates today.'), 'b1: We should order cups| and plates today.')
  assert.equal(carry('Please order cups |today', 'order cups and plates today'), 'b1: order cups |and plates today')
  assert.equal(carry('Really good tea|', 'good tea leaves'), 'b1: good tea| leaves')
  assert.equal(carry('Please feed the cats| today', 'feed the cats and rats today'), 'b1: feed the cats| and rats today')
  assert.equal(carry('Vui lòng đặt cốc| hôm nay', 'đặt cốc và đĩa hôm nay'), 'b1: đặt cốc| và đĩa hôm nay')
  assert.equal(press(fields('Old plan', 'Order cups| now'.replace('|', '')), fields('Plan', 'Order cups and plates now'), 'Order cups| now', 'b2'), 'b2: Order cups| and plates now')
})

test('a selection keeps its words and never takes in words that were added around it', () => {
  const kept = (marked: string, text: string) => {
    const [head = '', picked = '', tail = ''] = marked.split('|')
    const [before, after] = [fields(head + picked + tail), fields(text)]
    const start = carried(before, after, { field: 'b1', offset: head.length }, true)
    const end = carried(before, after, { field: 'b1', offset: head.length + picked.length })
    return start && end && text.slice(start.offset, end.offset)
  }
  assert.equal(kept('Please order |cups| today', 'order two cups today'), 'cups')
  assert.equal(kept('Please order |cups| today', 'order cups and plates today'), 'cups')
  assert.equal(kept('Please |order cups| today', 'Kindly order cups and plates today'), 'order cups')
})

test('a removed line gives no place in the lines left, unless its text went with it', () => {
  const before = fields('Tea', 'Sugar', 'Milk')
  const [tea, , milk] = before as [Field, Field, Field]
  for (const marked of ['|Sugar', 'Su|gar', 'Sugar|']) {
    assert.equal(press(before, [tea, milk], marked, 'b2'), null, marked)
    assert.equal(press(before, [tea, { id: 'b3', text: 'Milk and cups' }], marked, 'b2'), null, marked)
    assert.equal(press(before, [{ id: 'b1', text: 'Green tea' }, milk], marked, 'b2'), null, marked)
  }
  assert.equal(press(before, [{ id: 'b1', text: 'TeaSugar' }, milk], 'Su|gar', 'b2'), 'b1: TeaSu|gar')
  assert.equal(press(before, [tea, { id: 'new', text: 'Brown sugar' }, milk], 'Sugar|', 'b2'), 'new: Brown sugar|')
})

test('no place is given when it is not certain', () => {
  assert.equal(press(fields('tea tea'), fields('tea tea tea'), 'tea |tea'), null)
  assert.equal(press(fields('one two three four'), fields('two one four three'), 'one two| three four'), null)
  assert.equal(carried(fields('Tea'), fields('Tea'), { field: 'gone', offset: 1 }), null)
})

test('without a certain place, the pressed line is used, or the nearest one left above it', () => {
  const before = fields('Tea', 'Sugar', 'Milk')
  assert.equal(pressedOrBefore(before, fields('Tea', 'Sugar and rice', 'Milk'), 'b2'), 'b2')
  assert.equal(pressedOrBefore(before, [{ id: 'b1', text: 'Tea' }, { id: 'b3', text: 'Milk' }], 'b2'), 'b1')
  assert.equal(pressedOrBefore(before, [{ id: 'new', text: 'Rope' }], 'b2'), 'new')
  assert.equal(pressedOrBefore(before, [], 'b2'), null)
})

test('a press between words never lands inside a word, whatever changed', () => {
  const boundary = (text: string, at: number) => !(/\w/.test(text[at - 1] ?? '') && /\w/.test(text[at] ?? ''))
  const pool = ['be', 'better', 'tea', 'teas', 'cups', 'plates', 'a', 'and', 'under', 'unsaved', '14']
  let seed = 7
  const next = (n: number) => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n }
  const line = () => Array.from({ length: next(6) + 1 }, () => pool[next(pool.length)]!)
  let placed = 0
  for (let round = 0; round < 4000; round++) {
    const words = line()
    const changed = [...words]
    changed.splice(next(words.length + 1), next(3), ...line().slice(0, next(4)))
    const [base, after] = [words.join(' '), changed.join(' ')]
    for (let at = 0; at <= base.length; at++) {
      if (!boundary(base, at)) continue
      const spot = carried(fields(base), fields(after), { field: 'b1', offset: at })
      if (!spot) continue
      placed++
      assert.ok(boundary(after, spot.offset), `${base} -> ${after}, press ${at}: ${spot.offset}`)
    }
  }
  assert.ok(placed > 10_000)
})
