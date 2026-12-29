import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { test } from 'node:test'
import { transformWithOxc } from 'vite'

const PICKER = new URL('../DatePicker.tsx', import.meta.url)
const { code } = await transformWithOxc(readFileSync(PICKER, 'utf8'), PICKER.pathname, { jsx: { runtime: 'automatic', development: false } })
const PARTS = ['Input', 'Icon', 'Button', 'IconButton', 'Popover']

registerHooks({
  load(url, context, nextLoad) {
    const part = PARTS.find(name => url.endsWith(`/${name}.tsx`))
    const source = url === PICKER.href ? code : url.endsWith('.css') ? '' : part && `export const ${part} = () => null`
    return source === undefined ? nextLoad(url, context) : { format: 'module', shortCircuit: true, source }
  },
})
const { parseDate, parseDates } = await import('../DatePicker.tsx')

const TODAY = new Date(2026, 11, 29)
const day = (date: Date | null) => date && [date.getFullYear(), date.getMonth() + 1, date.getDate()].join('-')
const both = (text: string) => [day(parseDate(text, TODAY)), parseDates(text, TODAY).map(day)]
const letters = (text: string) => Array.from(text, (_, at) => text.slice(0, at + 1))

for (const text of ['05/01/2027', '  05/01/2027', '5/1/2027', '05-01-2027', '05.01.2027', '2027-01-05', '13/13/2027']) {
  test(`“${text}” typed letter by letter gives no date before it is whole`, () => {
    for (const typed of letters(text).slice(0, -1)) {
      assert.deepEqual(both(typed), [null, []], `“${typed}”`)
    }
  })
}

test('a whole date gives the day first and then the month first', () => {
  for (const text of ['05/01/2027', '  05/01/2027  ', '5/1/2027']) assert.deepEqual(both(text), ['2027-1-5', ['2027-1-5', '2027-5-1']], text)
  assert.deepEqual(both('13/01/2027'), ['2027-1-13', ['2027-1-13']])
  assert.deepEqual(both('01/13/2027'), ['2027-1-13', ['2027-1-13']])
  assert.deepEqual(both('05/05/2027'), ['2027-5-5', ['2027-5-5']])
  assert.deepEqual(both('2027-01-05'), ['2027-1-5', ['2027-1-5']])
})

test('numbers that are no day of the calendar, other separators and letters after a slash give no date', () => {
  for (const text of ['13/13/2027', '31/02/2027', '00/00/2027', '05-01-2027', '05.01.2027', '05/01/20271', '/', '//', '05//', '05/a', '05/jan/2027', '05/01/2027 x', 'tomorrow/', 'a/b']) {
    assert.deepEqual(both(text), [null, []], text)
  }
})
