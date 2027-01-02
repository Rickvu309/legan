import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { AgentId, ComputerReason, RunChoice, SourceReason } from '../../../../shared/index.ts'
import { placeOf, whyOf } from './why.ts'

const DESK = { name: 'Desk' }
const choice = (more: Partial<RunChoice> = {}): RunChoice => ({ kind: 'document', source: 'claude/mark/one', label: 't•••@k•••.com', reason: 'your_setting', computer: 'your_default', ...more })
const why = (more: Partial<RunChoice>, agent: AgentId = 'claude') => whyOf({ agent, choice: choice(more) }, DESK).why

test('every reason for an account has its sentence', () => {
  const said: Record<SourceReason, string> = {
    picked: 'You chose Claude Code.',
    your_setting: 'You set this account for documents and decks.',
    default_agent: 'No account was set for documents and decks, so Legan chose Claude Code.',
    continues: 'It continued earlier work, so it kept Claude Code.',
    sent_by_hand: 'You sent it to this account.',
    built_here: 'No AI account was used.',
  }
  for (const [reason, text] of Object.entries(said)) assert.equal(why({ reason: reason as SourceReason, computer: null }), text)
})

test('every reason for a computer has its sentence', () => {
  const said: Record<ComputerReason, string> = {
    picked: 'You chose the computer.',
    your_default: 'The computer was your default.',
    holds_conversation: 'The computer had the conversation.',
    has_repository: 'The computer had the repository.',
    same_source: 'The computer had this account ready.',
    built_here: 'Desk built it.',
  }
  for (const [computer, text] of Object.entries(said)) assert.equal(why({ reason: 'sent_by_hand', computer: computer as ComputerReason }), `You sent it to this account. ${text}`)
  assert.equal(why({ reason: 'picked', computer: 'picked' }), 'You chose Claude Code and the computer.')
  assert.equal(why({ reason: 'continues', computer: 'picked' }), 'It continued earlier work, so it kept Claude Code. It stayed on the same computer.')
})

test('the default says only what is true of the kind of work', () => {
  assert.equal(why({ kind: 'message', reason: 'default_agent', computer: null }), 'No account was set for mail and Telegram, so Legan chose Claude Code.')
  assert.equal(why({ kind: 'chat', reason: 'default_agent', computer: null }, 'codex'), 'No account was set for issues, chats and tools, so Legan chose Codex.')
  for (const kind of ['factory_chat', 'thread'] as const) assert.equal(why({ kind, reason: 'default_agent', computer: null }), 'This work needs Claude Code.')
})

test('the account and the computer come first, and a program without a named account goes by its own name', () => {
  assert.equal(whyOf({ agent: 'claude', choice: choice() }, DESK).what, 'Claude Code, t•••@k•••.com on Desk.')
  assert.deepEqual(whyOf({ agent: 'codex', choice: choice({ label: null, reason: 'picked', computer: null }) }, DESK), { what: 'Codex on Desk.', why: 'You chose Codex.' })
})

test('a pick is said as the program, since a pick may leave the account to the rule', () => {
  assert.deepEqual(whyOf({ agent: 'codex', choice: choice({ label: 'd•••@s•••.com', reason: 'picked', computer: 'your_default' }) }, DESK), { what: 'Codex, d•••@s•••.com on Desk.', why: 'You chose Codex. The computer was your default.' })
})

test('work without AI names no account', () => {
  assert.deepEqual(whyOf({ agent: 'claude', choice: choice({ kind: 'delivery', label: null, reason: 'built_here', computer: 'built_here' }) }, DESK), { what: 'Pull request.', why: 'Desk built it. No AI account was used.' })
  assert.deepEqual(whyOf({ agent: 'claude', choice: choice({ kind: 'checks', label: null, reason: 'built_here', computer: 'built_here' }) }, DESK), { what: 'Checks on Desk.', why: 'No AI account was used.' })
})

test('a run from before the rule has no reason, and a removed computer has no name', () => {
  assert.deepEqual(whyOf({ agent: 'claude' }, DESK), { what: 'Claude Code on Desk.', why: '' })
  assert.deepEqual(whyOf({ agent: 'claude', work: { action: 'deliver', order: 'o', key: 'WO-1', attempt: 1 } }, DESK), { what: 'Pull request.', why: '' })
  assert.deepEqual(whyOf({ agent: 'claude', choice: choice() }, 'removed'), { what: 'Claude Code, t•••@k•••.com on a computer you removed.', why: 'You set this account for documents and decks.' })
})

test('a computer counts as removed only once the list is here', () => {
  const list = [{ id: 'desk', name: 'Desk' }]
  assert.deepEqual(placeOf('desk', { synced: true, list }), DESK)
  assert.equal(placeOf('gone', { synced: true, list }), 'removed')
  assert.equal(placeOf('gone', { synced: false, list: [] }), null)
  assert.equal(placeOf(null, { synced: true, list }), null)
})

test('two computers with one name are told apart by their system', () => {
  const list = [{ id: 'one', name: 'Desk', os: 'macOS 16.2' }, { id: 'two', name: 'Desk', os: 'Ubuntu 24.04' }]
  assert.deepEqual(list.map(({ id }) => placeOf(id, { synced: true, list })), [{ name: 'Desk, macOS 16.2' }, { name: 'Desk, Ubuntu 24.04' }])
})

test('the place of a job never says when its computer was last seen', () => {
  const list = ['one', 'two'].map((id, i) => ({ id, name: 'Desk', os: 'macOS 16.2', lastSeenAt: `2026-12-24T1${i}:00:00.000Z` }))
  assert.deepEqual(placeOf('one', { synced: true, list }), { name: 'Desk (1)' })
})

test('a job that went through a hub names the hub and the computer', () => {
  const through = (more: Partial<RunChoice> = {}) => whyOf({ agent: 'claude', choice: choice({ source: 'claude/hub/desktop', label: 'the hub on Desktop', ...more }) }, { name: 'Laptop' })
  assert.deepEqual(through(), { what: 'Claude Code, through the hub on Desktop, on Laptop.', why: 'You set this hub for documents and decks. The computer was your default.' })
  assert.equal(through({ reason: 'sent_by_hand', computer: 'same_source' }).why, 'You sent it to this hub. The computer uses this hub.')
  assert.equal(whyOf({ agent: 'claude', choice: choice({ source: 'claude/hub/desktop', label: 'the hub on Desktop' }) }, null).what, 'Claude Code, through the hub on Desktop.')
})

test('a job that took a hub nobody named says why, also when nothing else is known about it', () => {
  const why = (more: Partial<RunChoice>) => whyOf({ agent: 'claude', choice: choice({ source: 'claude/hub/desktop', label: 'the hub on Desktop', hubBecause: 'no_sign_in_there', ...more }) }, { name: 'Laptop' }).why
  assert.equal(why({ reason: 'picked', computer: 'picked' }), 'Laptop had no connected Claude Code account, so the hub was used. You chose the computer.')
  assert.equal(why({ reason: null, computer: null }), 'Laptop had no connected Claude Code account, so the hub was used.')
  assert.equal(why({ reason: 'default_agent', computer: 'your_default', hubBecause: 'no_sign_in' }), 'None of your computers had a connected Claude Code account, so the hub was used. The computer was your default.')
})

test('an agent without a name reads right at the start and in the middle of a sentence', () => {
  const quill = 'quill' as AgentId
  assert.match(whyOf({ agent: quill, choice: choice() }, DESK).what, /^Another agent, .+ on Desk\.$/)
  assert.equal(why({ reason: 'picked', computer: 'your_default' }, quill), 'You chose another agent. The computer was your default.')
  assert.equal(why({ reason: 'picked', computer: 'picked' }, quill), 'You chose another agent and the computer.')
  assert.equal(why({ reason: 'default_agent', computer: null }, quill), 'No account was set for documents and decks, so Legan chose another agent.')
  assert.equal(why({ reason: 'continues', computer: null }, quill), 'It continued earlier work, so it kept another agent.')
})

test('a reason this page does not know is left out, and the rest is still said', () => {
  assert.equal(why({ reason: 'newer_reason' as SourceReason }), 'The computer was your default.')
  assert.equal(why({ computer: 'newer_reason' as ComputerReason }), 'You set this account for documents and decks.')
  assert.equal(why({ reason: 'newer_reason' as SourceReason, computer: 'newer_reason' as ComputerReason }), '')
})

const at = (day: number, hour: number) => new Date(2026, 11, day, hour).toISOString()
const names = new Map([['claude/mark/one', 'Claude'], ['claude/hub/desk qwen', 'Qwen']])
const ruled = (order: NonNullable<RunChoice['order']>, more: Partial<RunChoice> = {}, now = new Date(2026, 11, 18, 13)) =>
  whyOf({ agent: 'claude', choice: choice({ label: 'DeepSeek', computer: null, reason: 'default_agent', order, ...more }) }, DESK, names, now).why

test('work that the order of accounts sent on says which account rests and until when, in place of who chose the program', () => {
  const skipped = [{ source: 'claude/mark/one', until: at(18, 16) }]
  assert.equal(ruled({ skipped }), 'Claude rests until 4:00 PM, and DeepSeek is next in your order.')
  assert.equal(ruled({ skipped }, {}, new Date(2026, 11, 18, 17)), 'Claude had reached its limit until 4:00 PM, and DeepSeek was next in your order.')
  assert.equal(ruled({ skipped: [...skipped, { source: 'claude/hub/desk', account: 'qwen', until: at(18, 18) }] }), 'Claude rests until 4:00 PM and Qwen until 6:00 PM, and DeepSeek is next in your order.')
  assert.equal(ruled({ skipped }, { reason: 'picked', computer: 'picked' }), 'Claude rests until 4:00 PM, and DeepSeek is next in your order. You chose the computer.')
})

test('work at the first account of the order keeps its usual reason', () => {
  assert.equal(ruled({ skipped: [] }), why({ reason: 'default_agent', computer: null }))
})
