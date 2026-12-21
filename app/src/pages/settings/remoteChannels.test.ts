import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readFileSync } from 'node:fs'
import { ApiError } from '../../lib/remote/index.ts'
import { UNREACHABLE, channelCards, confirmParts, emailView, failureOf, feedingKinds, heldRows, linkedLabel, senderRows, telegramSteps, telegramView, withBot, withoutSender, withSender } from './remoteChannels.ts'

const bot = { username: 'an_legan_bot', connectedAt: '2026-12-17T08:00:00.000Z', linked: null, startUrl: 'https://t.me/an_legan_bot?start=abc' }
const state = {
  email: { available: true, address: 'task@in.legan.app', senders: [{ address: 'an@example.com', status: 'allowed' }] },
  telegram: { available: true, bot: null },
}

test('a channel without its settings is a state, not an error', () => {
  assert.deepEqual(emailView({ email: { available: false }, telegram: { available: false } }), { available: false })
  assert.deepEqual(telegramView({ email: { available: false }, telegram: { available: false } }), { available: false, step: null })
  const cards = channelCards({ email: { available: false }, telegram: { available: false } })
  assert.equal(cards.email.connected, false)
  assert.equal(cards.telegram.description, 'Not available on this Legan server yet.')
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
  assert.equal(failureOf(new ApiError({ code: 'unauthenticated', status: 401 }))?.kind, 'signed_out')
  assert.equal(failureOf(null), null)
})

test('a connected channel feeds the first open team, as the server files it, and no other team', () => {
  const teams = [{ id: 'old', archived: true }, { id: 'left', joined: false }, { id: 'ops' }, { id: 'mkt' }]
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

test('the linked Telegram page states the same rule as the bot, in the same words', async () => {
  const { TELEGRAM_RULE } = await import('./remoteChannels.ts')
  const server = readFileSync(new URL('../../../../server/src/modules/channels/index.ts', import.meta.url), 'utf8')
  const linked = /linked: '([^']+)'/.exec(server)![1]!
  assert.ok(TELEGRAM_RULE, 'the page has a rule line')
  for (const words of ['task', 'reply to a Legan message', '/new', 'waits for your answer']) {
    assert.ok(linked.toLowerCase().includes(words.toLowerCase()), `the bot says "${words}"`)
    assert.ok(TELEGRAM_RULE.toLowerCase().includes(words.toLowerCase()), `the page says "${words}"`)
  }
  assert.doesNotMatch(TELEGRAM_RULE, /\b(item|issue|thread|conversation)s?\b/i)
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
