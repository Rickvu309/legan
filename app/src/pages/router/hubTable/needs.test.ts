import assert from 'node:assert/strict'
import test from 'node:test'
import type { HubReason, SignInStep, TailscaleFound, TailscaleOnComputer } from '../../../../../shared/index.ts'
import { powerOf } from '../hubRequests.ts'
import { countMoves, failureText, leadOf, needOf, topOf, type Need, type TopAsk } from './needs.ts'

const found = (tailscale: TailscaleFound | null, more: Partial<TailscaleOnComputer> = {}): TailscaleOnComputer => ({ not: null, tailscale, network: null, recent: true, signIn: null, ...more })
const step = (at: SignInStep) => ({ signIn: { step: at, reason: null, askedAt: '2026-12-30T10:00:00.000Z', endsAt: null } })
const need = (state: TailscaleOnComputer | null | undefined, status: 'online' | 'offline' = 'online') => needOf(state, { name: 'Laptop', hub: 'Desktop', computer: { status } })

test('a computer that can’t reach the hub says what is missing in few words, and what to do in the words of its details', () => {
  const short = (state: TailscaleOnComputer) => { const { tone, label } = need(state)!.short; return [tone, label] }
  assert.deepEqual((['missing', 'stopped', 'signed_out', 'ended', 'needs_approval'] as const).map(one => short(found(one))), [
    ['pending', 'Tailscale isn’t installed'], ['pending', 'Tailscale is off'], ['pending', 'Signed out of Tailscale'], ['pending', 'Tailscale sign-in ended'], ['pending', 'Waits for an admin'],
  ])
  assert.deepEqual([need(found('missing'))!.act, need(found('stopped'))!.act], ['Install Tailscale', undefined])
  assert.deepEqual(short(found('ended', step('link'))), ['pending', 'Waits for you'])
  assert.deepEqual(short(found('running', { network: 'other' })), ['error', 'Other network'])
  assert.deepEqual([need(found('ended'))!.label, need(found('ended'))!.line], ['Sign Laptop in to Tailscale again', 'Its Tailscale sign-in has ended, so your other computers can’t reach it.'])
})

test('nothing is said about a computer whose Tailscale works, isn’t known or can’t be known', () => {
  for (const state of [null, undefined, found(null), found('running'), found('running', { network: 'unknown' }), found('unreadable'), found('ended', { not: 'windows' }), found('ended', { not: 'not_open' })]) assert.equal(need(state), null)
  assert.equal(need(found('ended'), 'offline'), null)
})

const FAILED = (reason: HubReason, on = false) => powerOf({ requests: [{ id: 'r', machineId: 'desktop', action: 'hub_on', state: 'failed', reason, askedAt: '2026-12-30T10:00:00.000Z' }] }, on, 'Desktop')
const top = (state: TailscaleOnComputer, reason: HubReason | null, more: Partial<TopAsk> = {}) => {
  const power = reason ? FAILED(reason) : { problem: null, failed: null }
  return topOf({ state: 'off', turning: null, need: needOf(state, { name: 'Desktop', computer: { status: 'online' } }), problem: failureText(power.problem, reason, state, 'Desktop'), failed: power.failed, text: 'The hub is off.', ...more })
}

test('the way to the sign-in comes before a hub that didn’t turn on', () => {
  for (const reason of ['no_tailscale', 'waits_for_tailscale', 'port_taken', null] as const) {
    const said = top(found('ended'), reason)
    assert.deepEqual([said?.does, said?.text], ['see', 'Sign Desktop in to Tailscale again. Its Tailscale sign-in has ended, so your other computers can’t reach it.'], String(reason))
  }
})

test('after the sign-in the old failure doesn’t ask for Tailscale again, and one press goes on', () => {
  for (const reason of ['no_tailscale', 'waits_for_tailscale'] as const) assert.deepEqual(top(found('running'), reason), { text: 'The hub didn’t turn on, because Tailscale wasn’t ready on Desktop. It’s ready now.', alert: true, does: 'again', main: true })
  assert.match(top(found('running'), 'port_taken')!.text, /another program on Desktop uses its port/)
  assert.match(top(found(null), 'no_tailscale')!.text, /Start it there, then try again/)
})

test('the top is quiet while the hub works, turns on or is away', () => {
  const ended: Need = need(found('ended'))!
  assert.equal(top(found('running'), null, { state: 'online', text: null }), null)
  assert.deepEqual(top(found('running'), null), { text: 'The hub is off.', alert: false, does: 'turn_on', main: true })
  assert.deepEqual(topOf({ state: 'off', turning: 'hub_on', need: ended, problem: 'Old.', failed: 'hub_on', text: 'The hub is off.' }), { text: 'The hub is off.', alert: false, does: 'turn_on', main: true })
  assert.deepEqual(topOf({ state: 'offline', turning: null, need: ended, problem: 'Old.', failed: 'hub_on', text: 'Desktop is offline.' }), { text: 'Desktop is offline.', alert: false, does: null, main: false })
  assert.equal(topOf({ state: 'off', turning: null, need: null, problem: 'Legan is paused on Desktop.', failed: 'hub_on', text: null, goesOn: true })?.does, null)
  assert.deepEqual(topOf({ state: 'off', turning: null, need: null, problem: 'Legan is paused on Desktop.', failed: null, text: null, goesOn: true }), { text: 'Legan is paused on Desktop.', alert: true, does: null, main: false })
})

test('only the first sign-in is said to make the private network', () => {
  const first = (state: TailscaleOnComputer) => leadOf(state, 'Desktop').text.startsWith('Tailscale gives you a private network')
  assert.deepEqual((['missing', 'signed_out', 'ended', 'stopped', 'needs_approval'] as const).map(one => first(found(one))), [true, true, false, false, false])
  assert.deepEqual((['signed_out', 'ended', 'stopped'] as const).map(one => leadOf(found(one), 'Desktop').title), ['Sign in to Tailscale', 'Sign in to Tailscale again', 'Connect Desktop to Tailscale'])
})

test('an answer that comes late leads nowhere once the person has moved, also when they came back', () => {
  const moves = countMoves()
  const still = moves.mark()
  assert.equal(still(), true)
  moves.moved()
  assert.equal(still(), false)
  assert.equal(moves.mark()(), true)
})

test('a turn off that didn’t work leaves two ways, and the setup says that it stands still', () => {
  const ask: TopAsk = { state: 'online', turning: null, need: null, problem: 'Desktop didn’t answer.', failed: 'hub_off', text: null, stopped: true }
  assert.deepEqual(topOf(ask), { text: 'Desktop didn’t answer. You turned this hub off, so the setup has stopped.', alert: true, does: 'again', goOn: true, main: true })
  assert.equal(topOf({ ...ask, problem: null, failed: null })?.does, null)
  assert.equal(topOf({ ...ask, turning: 'hub_off' }), null)
})
