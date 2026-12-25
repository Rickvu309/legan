import assert from 'node:assert/strict'
import test from 'node:test'
import type { Hub, HubCaller, HubRefusal, HubRefusalReason } from '../../../../shared/index.ts'
import { accountLine, callerRows, crumbLabel, hubView, kindsUsing, refusalText, removalText, useLabel } from './hubFacts.ts'

const NOW = new Date('2026-12-24T13:20:00.000Z')
const before = (minutes: number) => new Date(NOW.getTime() - minutes * 60_000).toISOString()
const computer = (id: string, name: string, status: 'online' | 'offline' = 'online') => ({ id, name, status, lastSeenAt: before(status === 'online' ? 0 : 62) })
const DESKTOP = computer('desktop', 'Desktop')
const LAPTOP = computer('laptop', 'Laptop')
const STUDIO = computer('studio', 'Studio')
const caller = (more: Partial<HubCaller> = {}): HubCaller => ({ join: 'join-1', machine: 'laptop', name: 'Laptop', state: 'joined', refusal: null, lastUsedAt: null, ...more })
const hub = (callers: HubCaller[] = [], more: Partial<Hub> = {}): Hub => ({
  id: 'desktop', machine: 'desktop', on: true, address: '100.64.0.9:47820', version: null, callers,
  accounts: [{ id: 'key', label: 'Studio key', kind: 'key', form: 'anthropic', on: true }], ...more,
})
const laptop = (one: HubCaller | null, { on = true, computers = [DESKTOP, LAPTOP], others = [] as Hub[] } = {}) => {
  const own = hub(one ? [one] : [], { on })
  const row = callerRows(own, [own, ...others], computers, NOW).find(({ machine }) => machine === 'laptop')!
  return [row.mark?.label ?? null, row.line, row.actions.join(' ')]
}

test('a row says what the computer has with this hub, and what one press does', () => {
  assert.deepEqual(laptop(null), [null, 'Doesn’t use this hub.', 'use'])
  assert.deepEqual(laptop(caller()), ['Uses this hub', 'Not used yet.', 'stop'])
  assert.deepEqual(laptop(caller({ lastUsedAt: before(20) })), ['Uses this hub', 'Used in the last half hour.', 'stop'])
  assert.deepEqual(laptop(caller({ lastUsedAt: before(125) })), ['Uses this hub', 'Last used 2 hours ago.', 'stop'])
  for (const state of ['asked', 'offered'] as const) assert.deepEqual(laptop(caller({ state })), ['Joining…', 'Checking both computers with Tailscale.', 'cancel'])
  assert.deepEqual(laptop(caller({ state: 'refused', refusal: { by: 'caller', reason: 'tailscale_off' } })), ['Refused', 'Tailscale is off on Laptop. Turn it on and try again.', 'again'])
})

test('a join that waits names the computer it waits for', () => {
  const away = (...names: string[]) => [DESKTOP, LAPTOP].map(one => names.includes(one.name) ? computer(one.id, one.name, 'offline') : one)
  assert.equal(laptop(caller({ state: 'asked' }), { computers: away('Laptop') })[1], 'Waiting for Laptop to come back.')
  assert.equal(laptop(caller({ state: 'offered' }), { computers: away('Laptop', 'Desktop') })[1], 'Waiting for Desktop to come back.')
  assert.equal(laptop(caller({ state: 'offered' }), { on: false })[1], 'Waiting until the hub on Desktop is on.')
})

test('a joined computer the hub turned away reads as refused', () => {
  assert.deepEqual(laptop(caller({ refusal: { by: 'hub', reason: 'other_device' } })), ['Refused', 'Tailscale now shows another device in place of Laptop. Check Laptop in Tailscale, then try again.', 'again stop'])
})

test('a computer on another hub is told which one this hub replaces, and a refused join there counts for nothing', () => {
  const at = (one: HubCaller) => hub([one], { id: 'studio', machine: 'studio' })
  const computers = [DESKTOP, LAPTOP, STUDIO]
  assert.deepEqual(laptop(null, { computers, others: [at(caller())] }), [null, 'Uses the hub on Studio. This hub would replace it.', 'use'])
  assert.equal(laptop(null, { computers, others: [at(caller({ state: 'refused', refusal: { by: 'hub', reason: 'tagged' } }))] })[1], 'Doesn’t use this hub.')
})

test('a Windows computer is never offered the hub, never counted as using it, and can still end a join', () => {
  const PC = { ...computer('laptop', 'Laptop'), os: 'Windows 11' }
  const says = (one: HubCaller | null) => laptop(one, { computers: [DESKTOP, PC] })
  const line = 'Runs Windows. Legan can’t send its work through a hub yet.'
  assert.deepEqual([says(null), says(caller()), says(caller({ state: 'offered' })), says(caller({ state: 'refused', refusal: { by: 'hub', reason: 'tagged' } }))], [[null, line, ''], [null, line, 'stop'], [null, line, 'cancel'], [null, line, '']])
  assert.equal(says(caller({ refusal: { by: 'hub', reason: 'other_device' } }))[2], 'stop')
  assert.equal(hubView(hub([caller()]), [DESKTOP, PC], NOW).line, '1 account. No computer uses it yet.')
})

test('the hub’s own computer has a row only when it uses its own hub', () => {
  const names = (own: Hub) => callerRows(own, [own], [DESKTOP, LAPTOP], NOW).map(({ name }) => name)
  assert.deepEqual(names(hub()), ['Laptop'])
  assert.deepEqual(names(hub([caller({ machine: 'desktop', name: 'Desktop' })])), ['Desktop', 'Laptop'])
})

test('every reason names a computer and a way out, and a reason of a newer server still reads', () => {
  const reasons: HubRefusalReason[] = ['other_user', 'tagged', 'subnet_router', 'not_found', 'tailscale_off', 'other_device', 'removed_on_hub', 'too_old', 'windows_hub']
  const texts = reasons.flatMap(reason => (['caller', 'hub'] as const).map(by => refusalText({ by, reason }, 'Laptop', 'Desktop')))
  for (const text of texts) assert.match(text, /(?:Laptop|Desktop).*\. \w.*\.$/)
  assert.equal(new Set(reasons.map(reason => refusalText({ by: 'hub', reason }, 'Laptop', 'Desktop'))).size, reasons.length)
  assert.equal(refusalText({ by: 'hub', reason: 'tailscale_off' }, 'Laptop', 'Desktop'), 'Tailscale is off on Desktop. Turn it on and try again.')
  assert.equal(refusalText({ by: 'hub', reason: 'not_found' }, 'Laptop', 'Desktop'), 'Tailscale on Desktop doesn’t know Laptop. Sign in to both with the same Tailscale account, then try again.')
  assert.equal(refusalText({ by: 'caller', reason: 'a_new_one' } as unknown as HubRefusal, 'Laptop', 'Desktop'), 'Laptop refused. Check Tailscale on both computers, then try again.')
})

test('the hub is off, offline or online, and counts only computers that can use it', () => {
  const says = (own: Hub, computers = [DESKTOP, LAPTOP]) => { const { label, line } = hubView(own, computers, NOW); return [label, line] }
  assert.deepEqual(says(hub([caller(), caller({ join: 'b', refusal: { by: 'hub', reason: 'tagged' } }), caller({ join: 'c', state: 'asked' })])), ['Online', '1 account. 1 computer uses it.'])
  assert.deepEqual(says(hub([], { accounts: [] })), ['Online', 'No account yet. No computer uses it yet.'])
  assert.deepEqual(says(hub([caller()], { on: false })), ['Off', 'No computer can use its accounts until it’s on again.'])
  assert.deepEqual(says(hub(), [computer('desktop', 'Desktop', 'offline')]), ['Offline', 'Last seen 1 hour ago.'])
  assert.equal(says(hub(), [])[0], 'Offline')
})

test('an account names its kind and the program its form serves', () => {
  assert.equal(accountLine({ kind: 'key', form: 'anthropic' }), 'API key for Claude Code')
  assert.equal(accountLine({ kind: 'local', form: 'responses' }), 'Local model for Codex in your own terminal')
})

test('a long hub name leaves the button and the top bar', () => {
  assert.equal(useLabel('Desktop'), 'Use the hub on Desktop')
  assert.equal(useLabel('ProductionAndPublishingWorkstation'), 'Use this hub')
  assert.deepEqual(['Desktop', 'ProductionAndPublishingWorkstation', undefined].map(crumbLabel), ['Hub on Desktop', 'Hub', 'Hub'])
})

test('removing a computer says what ends for its hub', () => {
  assert.equal(removalText('studio', [hub([caller()])]), null)
  assert.equal(removalText('laptop', [hub([caller()])]), 'Its key for the hub ends as soon as the hub next hears from Legan. The hub finishes any answer already in progress.')
  assert.equal(removalText('desktop', [hub([caller()])]), 'Computers that use its hub can’t use it any more.')
})

test('the hub page names every kind of work that is set to it, also the conversation with Legan', () => {
  const to = { agent: 'claude', source: 'claude/hub/desktop', model: null } as const
  assert.equal(kindsUsing('desktop', { chat: to, message: to, thread: to, build: to }), 'Issues, chats and tools; Mail and Telegram; The conversation with Legan; Builds')
  assert.equal(kindsUsing('desktop', { thread: { ...to, source: 'claude/hub/studio' } }), '')
})
