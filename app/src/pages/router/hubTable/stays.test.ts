import assert from 'node:assert/strict'
import test from 'node:test'
import type { OnTimes } from '../../../../../shared/index.ts'
import type { HubView } from '../hubFacts.ts'
import { standingOf, staysOf } from './stays.ts'

const NOW = new Date(2026, 11, 16, 13, 10)
const at = (day: number, hour = 0, minute = 0) => new Date(2026, 11, day, hour, minute).toISOString()
const whole: OnTimes = { since: at(1), computer: [{ from: at(1), to: null, ended: null }], hub: [{ from: at(3), to: null, ended: null }] }
const view = (state: HubView['state']): HubView => ({ id: 'desktop', name: 'Desktop', state, tone: 'neutral', label: '', line: '', next: '' })
const standing = (state: HubView['state'], times: OnTimes | null, waiting = 0, seen: string | null = null) => {
  const { on, title, status, more, since, text } = standingOf(view(state), times, seen, waiting, NOW)
  return { on, title, status, more, since, text }
}

test('what is known about staying on is a line, and what nobody knows is none', () => {
  const rows = (...args: [OnTimes | null, Parameters<typeof staysOf>[2]]) => staysOf('Desktop', ...args, NOW).map(({ id, ok, name, says }) => [id, ok, name, says])
  assert.deepEqual(rows(null, null), [])
  assert.deepEqual(rows(whole, undefined), [['week', true, 'On all week', 'The last seven days']])
  assert.deepEqual(rows(null, { endsAt: null }), [['sign_in', true, 'Tailscale sign-in', 'Doesn’t end']])
  assert.deepEqual(rows(null, { endsAt: new Date(2027, 5, 10, 9).toISOString() }), [['sign_in', false, 'Tailscale sign-in', 'Ends on Jun 10, 2027']])
  assert.deepEqual(rows(null, { endsAt: at(17, 9) })[0]!.slice(1), [false, 'Tailscale sign-in', 'Ends tomorrow'])
  assert.deepEqual(rows(null, { endsAt: at(16, 9) })[0]!.at(-1), 'Ended today')
  assert.deepEqual(rows({ since: at(16, 9), computer: [{ from: at(16, 9), to: null, ended: null }], hub: [] }, null), [['week', null, 'Its first day with Legan', 'The last seven days']])
})

test('a hub that is on says for how long', () => {
  assert.deepEqual(standing('online', whole), { on: true, title: 'Desktop', status: 'On', more: '13 days without a break', since: null, text: null })
  assert.equal(standing('online', null).more, null)
})

test('a computer that is silent says since when, and what waits', () => {
  const gone = { ...whole, computer: [{ from: at(1), to: at(16, 2, 10), ended: 'not_heard' as const }] }
  assert.deepEqual(standing('offline', gone, 2), {
    on: false, title: 'Desktop is offline', status: 'Since 2:10 AM', more: '11 hours', since: 'Off since 2:10 AM',
    text: 'Legan hasn’t heard from Desktop since then. It may be asleep, off or without internet, so check it there. Your other computers can’t count on its AI accounts until it’s back. 2 jobs wait for it.',
  })
  const why = (ended: 'asleep' | 'not_running' | 'no_internet' | 'restarted') => standing('offline', { ...gone, computer: [{ ...gone.computer[0]!, ended }] }).text!.split('. ')[0]
  assert.deepEqual([why('asleep'), why('not_running'), why('no_internet'), why('restarted')], ['Desktop went to sleep', 'Legan stopped running on Desktop', 'Desktop lost its internet connection', 'Desktop was restarted, and Legan hasn’t heard from it since'])
  assert.match(standing('offline', null).text!, /^Legan hasn’t heard from Desktop yet\. /)
  assert.deepEqual([standing('offline', null, 0, at(14, 9)).status, standing('offline', null, 0, at(14, 9)).more], ['Since Dec 14, 9:00 AM', '2 days'])
  assert.deepEqual([standing('offline', null).status, standing('offline', null).more], ['Not seen yet', null])
  assert.deepEqual([standingOf(view('offline'), gone, null, 0, NOW).gone, standingOf(view('offline'), null, null, 0, NOW).gone, standingOf(view('online'), whole, null, 0, NOW).gone], ['2:10 AM', null, null])
})

test('a hub that was turned off is another thing than a computer that is away', () => {
  const off = { ...whole, hub: [{ from: at(3), to: at(16, 12, 40), ended: 'not_running' as const }] }
  const { title, status, more, text } = standing('off', off, 1)
  assert.deepEqual([title, status, more], ['The hub on Desktop is off', 'Since 12:40 PM', '30 minutes'])
  assert.equal(text, 'Until it’s on again, your other computers can’t use its AI accounts. 1 job waits for it.')
  const why = (ended: 'stopped' | 'turned_off') => standing('off', { ...off, hub: [{ ...off.hub[0]!, ended }] }).text!.split('. ')[0]
  assert.deepEqual([why('stopped'), why('turned_off')], ['It stopped by itself', 'It was turned off'])
  assert.deepEqual([standing('off', null).status, standing('off', null).more], ['Off', null])
})
