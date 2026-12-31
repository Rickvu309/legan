import assert from 'node:assert/strict'
import test from 'node:test'
import { brief, fitting } from './brief.ts'
import { SHORT } from './needs.ts'
import { ACCOUNT_STATES } from './tableFacts.ts'
import { tableLayout } from './tableLayout.ts'
import { REFUSED } from './words.ts'

const MOST = 14

test('on a phone every fixed line under a computer or an account is short enough to be read whole', () => {
  const lines = [...Object.values(REFUSED), ...Object.values(SHORT), ...Object.values(ACCOUNT_STATES).map(({ text }) => text), 'Joins when it’s back', 'Legan is paused', 'Legan updates first', 'Waits for the hub', 'Waits for the setup', 'Asks again by itself', 'Open Tailscale there', 'Can’t read Tailscale', 'Uses another hub', 'Couldn’t connect', 'Its key has expired', 'Only for your own tools', 'Not used this week', 'Limit has reset', 'Couldn’t check it']
  for (const line of lines) assert.ok(brief(line).length <= MOST, `${line}: ${brief(line)}`)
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

test('a Mac that waits for its person names Tailscale on a phone too, and has the room for it', () => {
  assert.equal(brief('Open Tailscale there'), 'Open Tailscale')
  for (const width of [312, 327, 342]) {
    const { label, line, computers } = tableLayout({ room: { width, height: 700 }, hub: 'tower', joined: 0, waiting: 3, tiles: 1, news: false, reasons: true })
    const apart = computers[1]!.x - computers[0]!.x
    assert.equal(fitting('Open Tailscale', line, true), 'Open Tailscale')
    assert.ok(apart - label >= 9 && apart - line >= 3, `${width}: ${apart} px apart, names ${label}, lines ${line}`)
  }
})
