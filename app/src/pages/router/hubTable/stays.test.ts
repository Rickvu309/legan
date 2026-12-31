import assert from 'node:assert/strict'
import test from 'node:test'
import type { OnTimes, StaysOn, StaysOnLine } from '../../../../../shared/index.ts'
import type { HubView } from '../hubFacts.ts'
import { nowOf } from '../staysOn.ts'
import { standingOf, staysOf, type StaysAsk } from './stays.ts'

const NOW = new Date(2026, 11, 16, 13, 10)
const at = (day: number, hour = 0, minute = 0) => new Date(2026, 11, day, hour, minute).toISOString()
const whole: OnTimes = { since: at(1), computer: [{ from: at(1), to: null, ended: null }], hub: [{ from: at(3), to: null, ended: null }] }
const view = (state: HubView['state']): HubView => ({ id: 'desktop', name: 'Desktop', state, tone: 'neutral', label: '', line: '', next: '' })
const standing = (state: HubView['state'], times: OnTimes | null, waiting = 0, seen: string | null = null) => {
  const { on, title, short, status, more, since, text } = standingOf(view(state), times, seen, waiting, NOW)
  return { on, title, short, status, more, since, text }
}

const YES: StaysOnLine = { state: 'yes', why: null, fix: null }
const FINE: StaysOn = { sleep: YES, restart: YES, power: YES, signIn: YES, signInEndsAt: null, battery: false, sleptAt: null, changes: true }
const IDLE: StaysOn = { ...FINE, sleep: { state: 'no', why: 'idle', fix: 'keep_awake' } }
const DESKTOP = { name: 'Desktop', os: 'Ubuntu 24.04' }
const gone: OnTimes = { ...whole, computer: [{ from: at(1), to: at(16, 2, 10), ended: 'not_heard' }] }
const stays = (facts: StaysOn | null, { state = 'online', ...ask }: Partial<StaysAsk> & { state?: HubView['state'] } = {}) =>
  staysOf({ holder: DESKTOP, times: whole, facts: facts && nowOf(facts, state), asked: { requests: [], pressed: null, refused: null }, state, need: null, now: NOW, ...ask })
const lines = (...ask: Parameters<typeof stays>) => stays(...ask).map(({ id, ok, name, says }) => [id, ok, name, says])

test('the four lines and the last week are one list', () => {
  assert.deepEqual(lines(FINE), [
    ['sleep', true, 'Never sleeps', 'Desktop is set to stay awake when nobody uses it.'], ['restart', true, 'Starts after a restart', 'Also when nobody is logged in'],
    ['power', true, 'On mains power', 'Desktop doesn’t run on a battery now.'], ['signIn', true, 'Tailscale sign-in', 'Doesn’t end'], ['week', null, 'On all week', 'The last seven days'],
  ])
  assert.deepEqual([lines(null), lines(null, { times: null })], [[['week', null, 'On all week', 'The last seven days']], []])
  assert.deepEqual(lines(null, { times: { since: at(16, 9), computer: [{ from: at(16, 9), to: null, ended: null }], hub: [] } }), [['week', null, 'Its first day with Legan', 'The last seven days']])
})

test('a computer that is away has no line that says OK, and one line for all it can’t tell', () => {
  assert.deepEqual(lines(FINE, { state: 'offline', times: null }), [['unknown', null, 'Sleep, after a restart, power, and Tailscale sign-in', 'Can’t tell. Desktop is offline.']])
  const [sleep, ...rest] = lines(IDLE, { state: 'offline', times: gone })
  assert.deepEqual(sleep, ['sleep', false, 'Sleeps when idle', 'Likely why it went off'])
  assert.ok(rest.every(([, ok]) => ok !== true))
  assert.notEqual(lines(IDLE, { state: 'offline', times: { ...gone, computer: [{ ...gone.computer[0]!, ended: 'restarted' }] } })[0]![3], 'Likely why it went off')
  assert.deepEqual(lines({ ...FINE, sleep: { state: 'no', why: 'on_battery', fix: null }, battery: true }, { state: 'offline', times: null }), [['unknown', null, 'Sleep, after a restart, power, and Tailscale sign-in', 'Can’t tell. Desktop is offline.']])
  assert.notEqual(lines(IDLE)[0]![3], 'Likely why it went off')
})

test('while the hub isn’t on, the line about the week says that it is about the computer', () => {
  const week = (state: HubView['state'], times = whole, name = 'Desktop') => stays(FINE, { state, times, holder: { ...DESKTOP, name } }).find(({ id }) => id === 'week')!.name
  const night: OnTimes = { ...whole, computer: [{ from: at(1), to: at(14, 1), ended: 'not_heard' }, { from: at(14, 6), to: null, ended: null }] }
  assert.deepEqual([week('online'), week('off'), week('offline'), week('off', night)], ['On all week', 'Desktop was on all week', 'Desktop was on all week', 'Desktop was off on the night to Monday'])
  assert.equal(week('off', { ...whole, since: at(16, 9), computer: [{ from: at(16, 9), to: null, ended: null }] }), 'Its first day with Legan')
  assert.equal(week('off', whole, 'Design team laptop for the winter catalogue'), 'Design team laptop for the… was on all week')
})

test('a sleep that happened is one line with its week, not two', () => {
  const slept = stays({ ...FINE, sleptAt: at(14, 1) }, { times: { ...whole, computer: [{ from: at(1), to: at(14, 1), ended: 'asleep' }, { from: at(14, 2), to: null, ended: null }] } })
  assert.deepEqual([slept.map(({ id }) => id), slept[0]!.name, slept[0]!.week?.boxes.length], [['sleep', 'restart', 'power', 'signIn'], 'Slept on Dec 14', 42])
})

test('the week and the line about sleep have one source: what is too short for one isn’t in the other', () => {
  const slept = (minutes: number) => stays({ ...FINE, sleptAt: at(14, 2) }, { times: { ...whole, computer: [{ from: at(1), to: at(14, 2), ended: 'asleep' }, { from: at(14, 2, minutes), to: null, ended: null }] } })
  assert.deepEqual(slept(9).filter(({ id }) => id === 'sleep' || id === 'week').map(({ ok, name }) => [ok, name]), [[true, 'Never sleeps'], [null, 'On all week']])
  assert.deepEqual(slept(10).filter(({ id }) => id === 'sleep' || id === 'week').map(({ ok, name }) => [ok, name]), [[false, 'Slept on Dec 14']])
  assert.deepEqual(stays({ ...FINE, sleptAt: at(14, 2) }, { times: null })[0]!.ok, false)
  for (const state of ['online', 'off', 'offline'] as const) for (const why of [null, 'without_hub', 'kept_by_hub'] as const)
    assert.equal(stays({ ...FINE, sleep: { ...YES, why }, sleptAt: null }, { state, times: { ...whole, computer: [{ from: at(1), to: at(14, 2), ended: 'asleep' }, { from: at(14, 3), to: null, ended: null }] } })[0]!.ok, false)
})

test('Tailscale is explained once: when the page asks for it above, its line has no way of its own', () => {
  const signIn = stays({ ...FINE, signIn: { state: 'no', why: 'signed_out', fix: null } }, { need: 'Signed out of Tailscale' }).find(({ id }) => id === 'signIn')!
  assert.deepEqual([signIn.ok, signIn.says, signIn.act], [false, 'Signed out of Tailscale. What to do stands at the top.', null])
  const ends = stays({ ...FINE, signIn: { state: 'no', why: 'sign_in_ends', fix: 'keep_signed_in' }, signInEndsAt: new Date(2027, 5, 10, 9).toISOString() }).find(({ id }) => id === 'signIn')!
  assert.deepEqual([ends.ok, ends.says, ends.act?.fix], [false, 'Ends on Jun 10, 2027', 'keep_signed_in'])
})

test('a long name is cut in the lines', () => {
  const name = 'ProductionAndPublishingWorkstationWithALongUnbrokenComputerNameAndNoSpaces'
  for (const { says, lines: more } of stays({ ...IDLE, changes: false, battery: true }, { holder: { ...DESKTOP, name } })) assert.ok(![says, ...more].join(' ').includes(name))
})

test('a hub that is on says for how long', () => {
  assert.deepEqual(standing('online', whole), { on: true, title: 'Desktop', short: null, status: 'On', more: '13 days without a break', since: null, text: null })
  assert.equal(standing('online', null).more, null)
})

test('a computer that is silent says since when, and what waits', () => {
  assert.deepEqual(standing('offline', gone, 2), {
    on: false, title: 'Desktop is offline', short: 'The hub is offline', status: 'Since 2:10 AM', more: '11 hours', since: 'Off since 2:10 AM',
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
  const { title, short, status, more, text } = standing('off', off, 1)
  assert.deepEqual([title, short, status, more], ['The hub on Desktop is off', 'The hub is off', 'Since 12:40 PM', '30 minutes'])
  assert.equal(text, 'Until it’s on again, your other computers can’t use its AI accounts. 1 job waits for it.')
  const why = (ended: 'stopped' | 'turned_off') => standing('off', { ...off, hub: [{ ...off.hub[0]!, ended }] }).text!.split('. ')[0]
  assert.deepEqual([why('stopped'), why('turned_off')], ['It stopped by itself', 'It was turned off'])
  assert.deepEqual([standing('off', null).status, standing('off', null).more], ['Off', null])
})
