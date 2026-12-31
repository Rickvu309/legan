import assert from 'node:assert/strict'
import test from 'node:test'
import { brief, fitting, headingIn, widthOf } from './brief.ts'
import { SHORT } from './needs.ts'
import { ACCOUNT_STATES } from './tableFacts.ts'
import { tableLayout } from './tableLayout.ts'
import { REFUSED } from './words.ts'

const MOST = 14

test('on a phone every fixed line under a computer or an account is short enough to be read whole', () => {
  const lines = [...Object.values(REFUSED), ...Object.values(SHORT), ...Object.values(ACCOUNT_STATES).map(({ text }) => text), 'Joins when it’s back', 'Legan is paused', 'Legan updates first', 'Waits for the hub', 'Waits for the setup', 'Asks again by itself', 'Open Tailscale there', 'Can’t read Tailscale', 'Uses another hub', 'Couldn’t connect', 'Its key has expired', 'Only for your own tools', 'Not used this week', 'Limit has reset', 'Couldn’t check it']
  const moving = ['Changes when you move', 'Changes over when it’s back', 'Changes over when the hub is on', 'Goes back when it’s back online', 'Goes back when the hub is on', 'Turns off its hub last', 'Stays a hub of its own', 'Its hub is still on', 'Its hub is offline', 'Its hub doesn’t answer now', 'Changes over…', 'Going back…', 'Your hub now', 'Your next hub', 'Its hub is off']
  for (const line of [...lines, ...moving]) assert.ok(brief(line).length <= MOST, `${line}: ${brief(line)}`)
})

test('a line with a number, a time or a name keeps that and drops the rest', () => {
  assert.equal(brief('62% left at 1:20 PM'), '62% left')
  assert.equal(brief('1.2M tokens this week'), '1.2M tokens')
  assert.equal(brief('Rests until 4:00 PM'), 'Until 4:00 PM')
  assert.equal(brief('Rests until tomorrow, 9:00 AM'), 'Until tomorrow')
  assert.equal(brief('Uses DeepSeek'), 'DeepSeek')
  assert.equal(brief('Connected'), 'Connected')
})

test('beside an open pane a line that has no room is said briefly, and one that fits stays whole', () => {
  assert.equal(fitting('Joins when it’s back', 104, true), 'Joins later')
  assert.equal(fitting('Connected', 104, true), 'Connected')
  assert.equal(fitting('383.5K tokens this week', 138, false), '383.5K tokens')
  assert.equal(fitting('62% left at 1:20 PM', 138, false), '62% left at 1:20 PM')
})

test('a line is as wide as its own letters, so the long form goes just where it would be cut off', () => {
  const measured = { 'Changes when you move': 145.2, 'Connected': 62.6, 'Turns off its hub last': 118.3, 'Key expired': 68.7, '62% left at 1:20 PM': 111.2, 'Changes over when the hub is on': 191.6, 'Open Tailscale': 85, 'Offline': 38.6, '383.5K requests this week': 153.2 }
  for (const [line, width] of Object.entries(measured)) assert.ok(Math.abs(widthOf(line) - width) <= 1, `${line}: ${widthOf(line)}, measured ${width}`)
  assert.deepEqual([149, 159, 160].map(room => fitting('Changes when you move', room, true)), ['Not moved yet', 'Not moved yet', 'Changes when you move'])
  assert.equal(fitting('Its hub is still on', 113, true), 'Its hub is still on')
  assert.equal(widthOf('1:20\u202fPM'), widthOf('1:20 PM'))
})

test('a Mac that waits for its person names Tailscale on a phone too, and has the room for it', () => {
  assert.equal(brief('Open Tailscale there'), 'Open Tailscale')
  for (const width of [312, 327, 342]) {
    const { label, line, computers } = tableLayout({ room: { width, height: 700 }, hub: 'tower', joined: 0, waiting: 3, tiles: 1, news: false, reasons: true })
    const apart = computers[1]!.x - computers[0]!.x
    assert.equal(fitting('Open Tailscale', line, true), 'Open Tailscale')
    assert.ok(apart - label >= 9 && apart - line >= 3, `${width}: ${apart} px apart, names ${label}, lines ${line}`)
  }
})

test('the heading of a hub that isn’t on never loses the word that says so', () => {
  const [wide, phone] = [(name: string, room = 460) => headingIn(room, false, { title: `The hub on ${name} is off`, short: 'The hub is off' }), (name: string, width: number) => headingIn(width - 32, true, { title: `The hub on ${name} is off`, short: 'The hub is off' })]
  assert.deepEqual([wide('Desktop'), wide('Desktop', 315)], ['The hub on Desktop is off', 'The hub is off'])
  assert.deepEqual([390, 375, 360].map(width => phone('Desktop', width)), ['The hub on Desktop is off', 'The hub is off', 'The hub is off'])
  assert.deepEqual([phone('Commodore', 390), phone('Bedroom', 360), phone('Common room', 412)], Array(3).fill('The hub is off'))
  for (const name of ['mmmmmmmmm', 'WAREHOUSE-WORKSTATION-01', '王秀英的电脑和工作室的电脑', 'Design team laptop for the winter catalogue']) assert.equal(wide(name), 'The hub is off', name)
  const offline = (width: number) => headingIn(width - 32, true, { title: 'Desktop is offline', short: 'The hub is offline' })
  assert.deepEqual([offline(320), offline(280)], ['Desktop is offline', 'The hub is offline'])
  assert.equal(headingIn(100, true, { title: 'Desktop', short: null }), 'Desktop')
})
