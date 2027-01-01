import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import type { HubAction, HubReason, HubRequest } from '../../../../shared/index.ts'
import { REASON_TEXT, aboutTurningOn, isGoing, newestPower, powerOf, refusedNow, turnOffLines, waitsText } from './hubRequests.ts'

const runner = (file: string) => readFileSync(new URL(`../../../../runner/${file}`, import.meta.url), 'utf8')
const request = (action: HubAction, state: HubRequest['state'], reason: HubReason | null = null): HubRequest => ({ id: 'r', machineId: 'desktop', action, state, reason, askedAt: '2026-12-30T10:00:00.000Z' })
const power = (requests: HubRequest[], on: boolean, pressed: HubAction | null = null) => powerOf({ requests }, on, 'Desktop', pressed)

test('every reason a runner can give has a sentence on the page, and the page has none that nobody gives', () => {
  const list = /export const HUB_REASONS = \[([^\]]+)\]/.exec(runner('hub-actions.mjs'))?.[1] ?? ''
  const terminal = Array.from(list.matchAll(/'(\w+)'/g), match => match[1]!)
  const asked = Array.from(runner('hub-requests.mjs').matchAll(/failed: '(\w+)'/g), match => match[1]!)
  const changes = Array.from(runner('stays-on.mjs').matchAll(/(?:refused|reason): (?:failed \? refused : )?'(\w+)'/g), match => match[1]!)
  assert.ok(changes.length > 2)
  assert.ok(terminal.length > 20 && asked.length > 3)
  assert.deepEqual(Object.keys(REASON_TEXT).toSorted(), [...new Set([...terminal, ...asked, ...changes, 'no_answer'])].toSorted())
})

test('each sentence says something of its own and never shows the word of the runner', () => {
  const all = Object.entries(REASON_TEXT).map(([reason, text]) => ({ reason, text: text('Desktop', 'hub_on') }))
  assert.equal(new Set(all.map(({ text }) => text)).size, all.length)
  for (const { reason, text } of all) {
    assert.match(text, /^[A-Z].*\.$/, reason)
    assert.doesNotMatch(text, /_|undefined/, reason)
  }
})

test('the buttons follow what the computer reports, not what was asked', () => {
  assert.deepEqual(power([], false), { going: null, failed: null, problem: null, offers: ['hub_on'] })
  assert.deepEqual(power([request('hub_on', 'done')], false).offers, ['hub_on'])
  assert.deepEqual(power([], true).offers, ['hub_restart', 'hub_off'])
  assert.equal(power([request('hub_on', 'working')], false).going, 'hub_on')
  assert.equal(power([request('hub_on', 'failed', 'stuck')], false, 'hub_on').problem, null)
  assert.equal(power([request('hub_on', 'done'), request('hub_off', 'working')], true).going, null)
})

test('a change that keeps the computer on is not a press on the hub', () => {
  assert.deepEqual(power([request('keep_awake', 'failed', 'not_changed'), request('hub_on', 'failed', 'stuck')], false).failed, 'hub_on')
  assert.equal(newestPower([request('keep_awake', 'failed', 'not_changed'), request('hub_on', 'failed', 'stuck')])?.reason, 'stuck')
  assert.deepEqual(power([request('start_after_restart', 'working')], true, 'keep_awake'), { going: null, failed: null, problem: null, offers: ['hub_restart', 'hub_off'] })
})

test('a Mac’s owner reads before turning on that the hub keeps it awake, once Legan there does that', () => {
  assert.deepEqual([aboutTurningOn('macOS 16.2', true).length, aboutTurningOn('macOS 16.2', false).length, aboutTurningOn('Ubuntu 24.04', true).length], [2, 1, 1])
  assert.match(aboutTurningOn('macOS 16.2', true)[1]!, /^While it’s on, Legan asks the Mac to stay awake on mains power\.$/)
})

test('a reason goes away once the hub is as the person asked, except for codes that still work', () => {
  assert.equal(power([request('hub_on', 'failed', 'port_taken')], false).failed, 'hub_on')
  assert.equal(power([request('hub_on', 'failed', 'port_taken')], true).problem, null)
  assert.equal(power([request('hub_off', 'failed', 'still_stopping')], false).problem, null)
  assert.match(power([request('hub_off', 'failed', 'codes_kept')], false).problem ?? '', /couldn’t cancel the codes/)
  assert.equal(power([request('hub_off', 'failed', 'codes_kept')], true).problem, null)
  const restart = power([request('hub_restart', 'failed', 'is_off')], false)
  assert.deepEqual([restart.failed, restart.offers], [null, ['hub_on']])
  assert.match(restart.problem ?? '', /Turn it on instead/)
})

test('a failed restart keeps its reason only while the computer doesn’t report otherwise', () => {
  for (const reason of ['waits_for_tailscale', 'tailscale_off', 'port_taken', 'service_refused', 'stuck', 'earlier_ending', 'not_listening', 'not_running', 'is_off', 'turned_off'] as const) {
    assert.deepEqual([reason, power([request('hub_restart', 'failed', reason)], true).problem], [reason, null])
    assert.notEqual(power([request('hub_restart', 'failed', reason)], false).problem, null)
  }
  for (const reason of ['no_answer', 'busy', 'no_tailscale', 'no_systemd'] as const) {
    const { problem, failed } = power([request('hub_restart', 'failed', reason)], true)
    assert.deepEqual([problem, failed], [REASON_TEXT[reason]('Desktop', 'hub_restart'), 'hub_restart'])
  }
})

test('a hub that was turned off on the computer in the meantime is offered as off, not as something to try again', () => {
  const { problem, failed, offers } = power([request('hub_on', 'failed', 'turned_off')], false)
  assert.deepEqual([problem, failed, offers], ['The hub was turned off on Desktop in the meantime, so it stays off.', null, ['hub_on']])
})

test('a hub that somebody turned on again says why it stays on, and offers no “Try again”', () => {
  const { problem, failed, offers } = power([request('hub_off', 'failed', 'turned_on_since')], true)
  assert.deepEqual([problem, failed, offers], [REASON_TEXT.turned_on_since('Desktop', 'hub_off'), null, ['hub_restart', 'hub_off']])
})

test('a turn-off that is kept for a computer that is away says so, and isn’t shown as going on', () => {
  const kept = (state: HubRequest['state']): HubRequest => ({ ...request('hub_off', state), kept: true })
  const seen = (one: HubRequest, away: boolean) => [isGoing(one, away), powerOf({ requests: [one] }, !away, 'Desktop', null, away).going, waitsText(one, away, 'Desktop')]
  const says = 'Desktop turns off its hub by itself when it’s back.'
  for (const state of ['asked', 'working'] as const) {
    assert.deepEqual([state, ...seen(kept(state), true)], [state, false, null, says])
    assert.deepEqual([state, ...seen(kept(state), false)], [state, true, 'hub_off', null])
    assert.deepEqual([state, ...seen(request('hub_off', state), true)], [state, true, 'hub_off', null])
  }
  assert.deepEqual(seen(kept('done'), true), [false, null, null])
  assert.equal(waitsText(undefined, true, 'Desktop'), null)
})

test('a hub that was turned on again after a move says why it stays on, and offers no “Try again”', () => {
  const { problem, failed, offers } = power([{ ...request('hub_off', 'done', 'turned_on_since'), kept: true }], true)
  assert.deepEqual([problem, failed, offers], [REASON_TEXT.turned_on_since('Desktop', 'hub_off'), null, ['hub_restart', 'hub_off']])
})

test('a reason of a later version still gets a sentence', () => {
  assert.equal(power([request('hub_on', 'failed', 'a_later_word' as HubReason)], false).problem, REASON_TEXT.failed('Desktop', 'hub_on'))
})

test('the question before turning off names who loses the accounts and only the jobs that run through this hub now', () => {
  const caller = (machine: string, state: 'joined' | 'asked') => ({ join: machine, machine, name: machine, state, refusal: null, lastUsedAt: null })
  const guest = (name: string, removed: boolean) => ({ id: name, by: 'code' as const, name, computer: null, lastUsedAt: null, used: null, reached: false, removed })
  const hub = { machine: 'desktop', callers: [caller('laptop', 'joined'), caller('mini', 'asked')], guests: [guest('An', false), guest('Binh', true)], allowed: [] }
  const run = (session: string, source: string, state: 'running' | 'done') => ({ session, state, choice: { kind: 'chat' as const, source, label: null, reason: null, computer: null }, work: undefined })
  const runs = [run('a', 'claude/hub/desktop', 'running'), run('b', 'claude/hub/studio', 'running'), run('c', 'claude/hub/desktop', 'done'), run('d', 'claude/mark/desktop', 'running')]
  const sessions = ['a', 'b', 'c', 'd'].map(id => ({ id, title: `Job ${id}` }))
  assert.deepEqual(turnOffLines(hub, [{ id: 'laptop', name: 'Laptop' }], runs as never, sessions), [
    'Laptop and An can’t use its accounts until you turn it on again.',
    'This job uses it now: “Job a”. Open answers get up to 30 seconds to finish.',
    'Teammate codes that nobody has used yet stop working.',
  ])
  assert.equal(turnOffLines({ machine: 'desktop', callers: [], guests: [], allowed: [] }, [], [], [])[0], 'No computer uses it now.')
})

test('turning the hub off names the devices that a command let in, and says what it can’t know', () => {
  const codes = 'Teammate codes that nobody has used yet stop working.'
  const devices = [{ id: 'a', name: 'Old iPad' }, { id: 'b', name: 'Build box' }]
  const lines = (more: Partial<Parameters<typeof turnOffLines>[0]>) => turnOffLines({ machine: 'desktop', callers: [], guests: [], allowed: [], ...more }, [{ id: 'desktop', name: 'Desktop' }], [], [])
  const condition = 'If you allowed a device of your own there with a command, it can’t use the hub until you turn it on again.'
  assert.deepEqual(lines({ allowed: devices }), ['Old iPad and Build box can’t use its accounts until you turn it on again.', codes])
  assert.deepEqual(lines({ allowed: undefined }), ['Legan knows of no computer that uses it now.', condition, codes])
  assert.deepEqual(lines({ guests: undefined, allowed: undefined }), ['Legan knows of no computer that uses it now.', 'Legan on Desktop is too old to say which teammates use its hub.', condition, codes])
})

test('a refusal because of another press goes when that press has ended, and any other stays', () => {
  const busy = { action: 'keep_awake' as const, text: 'Desktop is still busy with the last press.', waits: true }
  const other = { ...busy, text: 'Legan can’t be reached right now.', waits: false }
  assert.deepEqual([refusedNow(busy, [request('hub_restart', 'working')]), refusedNow(busy, [request('hub_restart', 'done')]), refusedNow(busy, [])], [busy, null, null])
  assert.deepEqual([refusedNow(other, []), refusedNow(null, [])], [other, null])
})
