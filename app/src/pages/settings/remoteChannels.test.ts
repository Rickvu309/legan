import assert from 'node:assert/strict'
import { test } from 'node:test'
import { ApiError } from '../../lib/remote/index.ts'
import { UNREACHABLE, channelCache, channelCards, confirmParts, emailView, failureOf, feedingKinds, heldRows, linkedLabel, senderRows, telegramRule, telegramSteps, telegramView, withBot, withoutSender, withSender } from './remoteChannels.ts'

const bot = { username: 'an_legan_bot', connectedAt: '2026-12-17T08:00:00.000Z', linked: null, startUrl: 'https://t.me/an_legan_bot?start=abc' }
const state = {
  email: { available: true as const, address: 'task@in.legan.app', senders: [{ address: 'an@example.com', status: 'allowed' }] },
  telegram: { available: true as const, bot: null },
}

test('a channel without its settings is a state, not an error', () => {
  assert.deepEqual(emailView({ email: { available: false }, telegram: { available: false } }), { available: false })
  assert.deepEqual(telegramView({ email: { available: false }, telegram: { available: false } }), { available: false, step: null })
  const cards = channelCards({ email: { available: false }, telegram: { available: false } })
  assert.equal(cards.email.connected, false)
  assert.equal(cards.telegram.description, 'Not available yet.')
})

test('telegram moves from token to start to linked, and the start link only exists before linking', () => {
  assert.equal(telegramView(state).step, 'token')
  const waiting = telegramView(withBot(state, bot))
  assert.equal(waiting.step, 'start')
  assert.equal(waiting.startUrl, bot.startUrl)
  const linked = telegramView(withBot(state, { ...bot, startUrl: null, linked: { username: 'an', linkedAt: '2026-12-17T08:05:00.000Z' } }))
  assert.equal(linked.step, 'linked')
  assert.equal(linkedLabel(linked.linked), 'Linked to @an')
  assert.equal(linkedLabel({ username: null, linkedAt: 'x' }), 'Linked to your Telegram account')
  assert.equal(channelCards(withBot(state, { ...bot, linked: { username: 'an' } })).telegram.connected, true)
  assert.equal(withBot({ ...state, telegram: { available: false } }, bot)?.telegram?.available, false)
})

test('the rule for messages follows the conversation: on, off, or not known yet', () => {
  assert.match(telegramRule(true), /^Ask a question or send a request\./)
  assert.doesNotMatch(telegramRule(true), /newest/)
  for (const other of [false, undefined]) assert.match(telegramRule(other), /Any other message adds to your newest task/)
})

test('a pending sender shows the address to send from, known from the add or the answer, until it expires', () => {
  const now = Date.parse('2026-12-17T09:00:00.000Z')
  const senders = [
    { address: 'an@example.com', status: 'allowed' },
    { address: 'bo@example.com', status: 'pending', verifyExpiresAt: '2026-12-18T08:00:00.000Z' },
    { address: 'cu@example.com', status: 'pending', verifyAddress: 'task+v-abc@in.legan.app', verifyExpiresAt: '2026-12-18T08:00:00.000Z' },
    { address: 'di@example.com', status: 'pending', verifyExpiresAt: '2026-12-17T08:00:00.000Z' },
  ]
  const learned = { 'bo@example.com': { verifyAddress: 'task+v-xyz@in.legan.app', verifyExpiresAt: '2026-12-18T08:00:00.000Z' } }
  assert.deepEqual(senderRows(senders, learned, now).map(r => [r.address, r.status, r.verifyAddress ?? null]), [
    ['an@example.com', 'allowed', null],
    ['bo@example.com', 'pending', 'task+v-xyz@in.legan.app'],
    ['cu@example.com', 'pending', 'task+v-abc@in.legan.app'],
    ['di@example.com', 'expired', null],
  ])
  assert.equal(senderRows([senders[1]!], {}, now)[0]!.verifyAddress, null)
})

const sendersOf = (s: ReturnType<typeof withSender>) => {
  assert.ok(s?.email?.available)
  return s.email.senders
}

test('adding keeps the order and replaces a sender added again, removing drops it', () => {
  const added = withSender(state, { address: 'bo@example.com', status: 'pending', verifyAddress: 'task+v-1@in.legan.app' })
  assert.deepEqual(sendersOf(added).map(s => s.address), ['an@example.com', 'bo@example.com'])
  const again = withSender(added, { address: 'bo@example.com', status: 'pending', verifyAddress: 'task+v-2@in.legan.app' })
  assert.deepEqual(sendersOf(again).map(s => s.verifyAddress ?? null), [null, 'task+v-2@in.legan.app'])
  assert.deepEqual(sendersOf(withoutSender(again, 'an@example.com')).map(s => s.address), ['bo@example.com'])
  assert.deepEqual(withSender({ email: { available: false } }, { address: 'x@y.z' }), { email: { available: false } })
})

test('a network failure reads as unreachable, a refusal shows its message as sent, and a 401 is left to the client', () => {
  assert.deepEqual(failureOf(new ApiError({ code: 'network', status: 0 })), { kind: 'unreachable', message: UNREACHABLE })
  const taken = failureOf(new ApiError({ code: 'bot_taken', status: 409, message: 'This bot is connected to another Legan account.' }))
  assert.deepEqual(taken, { kind: 'refused', code: 'bot_taken', message: 'This bot is connected to another Legan account.' })
  const wordless = new ApiError({ code: 'http_500', message: 'That didn’t work.', status: 500 })
  assert.deepEqual(failureOf(wordless), { kind: 'refused', code: 'http_500', message: 'Legan couldn’t do that. Try again.' })
  assert.equal(failureOf(new ApiError({ code: 'unauthenticated', status: 401 }))?.kind, 'signed_out')
  assert.equal(failureOf(null), null)
})

test('a connected channel feeds the oldest open team, as the server files it, and no other team', () => {
  const teams = [
    { id: 'old', archived: true, created: '2026-01-01T00:00:00.000Z' },
    { id: 'left', joined: false, created: '2026-02-01T00:00:00.000Z' },
    { id: 'ops', created: '2026-03-01T00:00:00.000Z' },
    { id: 'mkt', created: '2026-04-01T00:00:00.000Z' },
  ]
  const linked = { ...state, telegram: { available: true, bot: { ...bot, linked: { username: 'an' } } } }
  assert.deepEqual(feedingKinds(linked, teams, 'ops'), ['email', 'telegram'])
  assert.deepEqual(feedingKinds(state, teams, 'ops'), ['email'])
  assert.deepEqual(feedingKinds(linked, teams, 'mkt'), [])
  assert.deepEqual(feedingKinds({ email: { available: false }, telegram: { available: false } }, teams, 'ops'), [])
})

test('telegram setup steps read as done once the bot is connected, and step 1 opens BotFather', () => {
  const fresh = telegramSteps(null)
  assert.deepEqual(fresh.map(step => step.done), [false, false, false])
  assert.equal(fresh[0].href, 'https://t.me/BotFather')
  assert.equal(fresh[1].description, 'Paste the token here and press Connect.')
  const connected = telegramSteps(bot)
  assert.deepEqual(connected.map(step => step.done), [true, true, false])
  assert.equal(connected[1].description, 'Connected as @an_legan_bot.')
  assert.doesNotMatch(connected[1].description, /Paste/)
})

test('held mail says who, what and why in plain words, and only an unknown sender can be allowed', () => {
  const rows = heldRows([
    { id: 'h1', from: { address: 'pat@example.com', name: 'Pat Doe' }, subject: 'Quote', at: '2026-12-18T09:00:00.000Z', reason: 'unknown_sender' },
    { id: 'h2', from: { address: 'billing@example.net', name: null }, subject: null, at: '2026-12-18T08:00:00.000Z', reason: 'dmarc' },
    { id: 'h3', from: null, subject: 'Scan', at: '2026-12-18T07:00:00.000Z', reason: 'too_large' },
    { id: 'h4', from: { address: 'odd@example.org', name: '' }, subject: '', at: '2026-12-18T06:00:00.000Z', reason: 'malformed' },
  ])
  assert.deepEqual(rows.map(r => r.subject), ['Quote', 'No subject', 'Scan', 'No subject'])
  assert.deepEqual(rows.map(r => r.subjectMissing), [false, true, false, true])
  assert.deepEqual(rows.map(r => r.sender), ['Pat Doe', 'billing@example.net', 'Unknown sender', 'odd@example.org'])
  assert.deepEqual(rows.map(r => r.canAllow), [true, false, false, false])
  for (const row of rows) assert.doesNotMatch(row.reason, /_|dmarc/i)
  assert.equal(rows[0]!.reason, 'Sender is not on your allowed list')
  const pending = heldRows([{ id: 'h1', from: { address: 'Pat@Example.com', name: null }, subject: 'x', at: 'now', reason: 'unknown_sender' }], [{ address: 'pat@example.com', status: 'pending' }])[0]!
  assert.equal(pending.canAllow, false)
  assert.equal(pending.senderStatus, 'Waiting for confirmation')
  assert.equal(heldRows([{ id: 'h1', from: { address: 'pat@example.com', name: null }, subject: 'x', at: 'now', reason: 'unknown_sender' }], [{ address: 'pat@example.com', status: 'allowed' }])[0]!.senderStatus, 'Allowed')
  assert.equal(heldRows([{ id: 'h5', from: { address: 'a@b.co', name: null }, subject: 'x', at: 'now', reason: 'something_new' }])[0]!.reason, 'Not accepted')
})

test('the confirmation sentence names the address to send from, with the deadline when there is one', () => {
  assert.deepEqual(confirmParts('task+v-abc@in.legan.app', 'Dec 18, 9:40 AM'), { head: 'Waiting for the email from this address. Send one email from it to ', address: 'task+v-abc@in.legan.app', tail: ' before Dec 18, 9:40 AM.' })
  assert.equal(confirmParts('task+v-abc@in.legan.app', null).tail, '.')
})

const denied = new ApiError({ status: 403, code: 'forbidden', message: 'Only the workspace Owner can manage email and Telegram connections.' })
const connections = { ...state, telegram: { available: true as const, bot } }
const learned = { sender: { verifyAddress: 'confirm@example.com' } }

test('a refusal clears senders, learned addresses and Telegram Start even if an older answer arrives later', async () => {
  const cache = channelCache(() => ['one'])
  cache.set({ state: connections, learned })
  const late = Promise.withResolvers<typeof connections>()
  const first = cache.load(() => late.promise)
  await cache.load(async () => { throw denied })
  late.resolve(connections)
  await first
  await cache.load(async () => connections)
  assert.equal(cache.snapshot().state, null)
  assert.deepEqual(cache.snapshot().learned, {})
  assert.deepEqual(cache.snapshot().failure, { kind: 'forbidden', message: denied.message })
})

test('a different person or workspace starts empty and ignores previous replies', async () => {
  let scope = ['one', 'first']
  const cache = channelCache(() => scope)
  for (const next of [['two', 'first'], ['two', 'second']]) {
    cache.set({ state: connections, learned })
    const late = Promise.withResolvers<typeof connections>()
    const first = cache.load(() => late.promise)
    scope = next
    assert.equal(cache.snapshot().state, null)
    assert.deepEqual(cache.snapshot().learned, {})
    await cache.load(async () => state)
    late.resolve(connections)
    await first
    assert.deepEqual(cache.snapshot().state, state)
  }
})

test('a forbidden action clears connections and a late sender cannot put them back', async () => {
  const cache = channelCache(() => ['one'])
  cache.set({ state: connections, learned })
  const late = Promise.withResolvers<string>()
  const sender = cache.request(() => late.promise, () => cache.set({ learned }))
  await assert.rejects(cache.request(async () => { throw denied }))
  late.resolve('sender')
  await assert.rejects(sender)
  assert.equal(cache.snapshot().state, null)
  assert.deepEqual(cache.snapshot().learned, {})
  assert.equal(cache.snapshot().failure?.kind, 'forbidden')
})

test('a network interruption keeps known channels and a different 403 clears them with a retry', async () => {
  const cache = channelCache(() => ['one'])
  cache.set({ state: connections, learned })
  await cache.load(async () => { throw new ApiError({ status: 0, code: 'network' }) })
  assert.equal(cache.snapshot().state, connections)
  await cache.load(async () => { throw new ApiError({ status: 403, code: 'other' }) })
  assert.equal(cache.snapshot().state, null)
  assert.equal(cache.snapshot().failure?.kind, 'refused')
})
