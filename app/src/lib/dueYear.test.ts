import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import process from 'node:process'
import { afterEach, mock, test } from 'node:test'

registerHooks({
  load(url, context, nextLoad) {
    if (url.endsWith('/lib/mode.ts')) return { format: 'module', shortCircuit: true, source: "export const remoteMode = () => true; export const shownHost = () => 'app.example.com'" }
    return nextLoad(url, context)
  },
})
const { dueFields } = await import('./issueFields.ts')

const zone = process.env['TZ']

function clock(time: string, place = 'UTC') {
  process.env['TZ'] = place
  mock.timers.reset()
  mock.timers.enable({ apis: ['Date'], now: new Date(time) })
}

afterEach(() => {
  mock.timers.reset()
  if (zone === undefined) delete process.env['TZ']
  else process.env['TZ'] = zone
})

test('a due date of another year shows its year from the day the year changes, whenever it was set', () => {
  clock('2026-12-31T12:00:00Z')
  const issues = ['2026-12-30', '2027-01-05'].map(day => dueFields(day))
  const shown = () => issues.map(issue => dueFields(issue).due)
  assert.deepEqual(shown(), ['Dec 30', 'Jan 5, 2027'])
  for (const time of ['2027-01-01T00:00:00Z', '2027-01-02T12:00:00Z']) {
    clock(time)
    assert.deepEqual(shown(), ['Dec 30, 2026', 'Jan 5'], time)
  }
  assert.deepEqual(issues.map(issue => dueFields(issue).dueFull), ['Dec 30, 2026', 'Jan 5'])
  assert.deepEqual(issues.map(issue => issue.due), ['Dec 30', 'Jan 5, 2027'])
})

test('the current year of a due date is the year where the reader is', () => {
  const issue = { due: 'Dec 30', dueFull: 'Dec 30', dueDate: '2026-12-30' }
  clock('2026-12-31T18:00:00Z', 'Asia/Ho_Chi_Minh')
  assert.equal(dueFields(issue).due, 'Dec 30, 2026')
  clock('2026-12-31T18:00:00Z', 'America/New_York')
  assert.equal(dueFields(issue).due, 'Dec 30')
})

test('an issue without a full due date shows the text it stored', () => {
  clock('2027-01-02T12:00:00Z')
  assert.deepEqual(dueFields({ due: 'Dec 30' }), { due: 'Dec 30', dueFull: 'Dec 30', dueSort: null, dueDate: null })
  const old = { due: 'Jan 15', dueFull: 'Jan 15, 5:00 PM ICT', dueSort: 15, dueDate: null }
  assert.deepEqual(dueFields(old), old)
  assert.deepEqual(dueFields({ due: null }), dueFields(null))
})
