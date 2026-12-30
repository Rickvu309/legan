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
  test(`“${text}” typed letter by letter gives no date until the year has two or four digits`, () => {
    for (const typed of letters(text).slice(0, -1)) {
      if (typed.trim() === '05/01/20' || typed === '5/1/20') {
        assert.deepEqual(both(typed), ['2020-1-5', ['2020-1-5', '2020-5-1']], typed)
        continue
      }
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

test('a number of hours, days, weeks or months that leads past the year 9999 gives no date', () => {
  for (const unit of ['hours', 'days', 'weeks', 'months']) {
    for (const text of [`999999999999 ${unit}`, `in ${'9'.repeat(400)} ${unit} from now`]) assert.deepEqual(both(text), [null, []], text)
  }
  for (const text of ['99999999 days', '999999 weeks', '99999 months']) assert.deepEqual(both(text), [null, []], text)
  assert.deepEqual(both('10 days'), ['2027-1-8', ['2027-1-8']])
  assert.deepEqual(both('48 hours'), ['2026-12-31', ['2026-12-31']])
  assert.deepEqual(both('2 weeks'), ['2027-1-12', ['2027-1-12']])
  assert.deepEqual(both('2 months'), ['2027-2-28', ['2027-2-28']])
})

test('a year typed as four digits is that year or gives no date', () => {
  for (const text of ['05/01/0027', '0027-01-05', 'Jan 5, 0027', '5 jan 0000']) assert.deepEqual(both(text), [null, []], text)
  for (const text of ['31/12/9999', '9999-12-31', 'Dec 31, 9999']) assert.deepEqual(both(text), ['9999-12-31', ['9999-12-31']], text)
})

for (const date of ['3/4', '25/12', '12/25', '4/4']) {
  test(`both year lengths give the same readings for ${date}`, () => {
    assert.deepEqual(both(date + '/26'), both(date + '/2026'))
  })
}

test('a two-digit year falls between fifty years ago and forty-nine years ahead', () => {
  for (const [today, short, full] of [[2026, '75', 2075], [2026, '76', 1976], [2027, '76', 2076], [2051, '00', 2100]] as const) {
    const reference = new Date(today, 0, 1)
    const text = '3/4/' + short
    assert.equal(day(parseDate(text, reference)), full + '-4-3')
    assert.deepEqual(parseDates(text, reference).map(day), [full + '-4-3', full + '-3-4'])
  }
})

test('only a complete calendar date gives a choice while typing a slash date', () => {
  for (const text of ['3/4', '3/4/2', '3/4/202', '31/2/26', '29/2/26']) assert.deepEqual(both(text), [null, []], text)
  assert.deepEqual(both('29/2/00'), ['2000-2-29', ['2000-2-29']])
})
