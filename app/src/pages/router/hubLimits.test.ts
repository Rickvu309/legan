import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Hub, HubLimit } from '../../../../shared/index.ts'
import { draftOf, limitLines, limitWords, readDraft, sameLimit } from './hubLimits.ts'

type Guest = NonNullable<Hub['guests']>[number]

const NOW = new Date(2026, 11, 24, 10, 0)
const TOMORROW = new Date(2026, 11, 25).toISOString()
const tokens = (max: number, per: 'day' | 'week' = 'day'): HubLimit => ({ tokens: { max, per }, requests: null })
const guest = (more: Partial<Guest>): Guest => ({ id: 'g', name: 'An', computer: null, lastUsedAt: null, removed: false, by: 'code', limit: null, used: null, reached: false, ...more })
const lines = (more: Partial<Guest>, state: 'online' | 'off' | 'offline' = 'online') => limitLines(guest(more), { name: 'Desktop', state }, NOW)

test('a limit in words has only the parts that are set', () => {
  assert.deepEqual([limitWords({ tokens: { max: 2e6, per: 'day' }, requests: 3 }), limitWords(tokens(1, 'week')), limitWords({ tokens: null, requests: 1 })], ['2,000,000 tokens a day and 3 requests at once', '1 token a week', '1 request at once'])
})

test('a row says what is used and when the count starts again', () => {
  assert.deepEqual(lines({}), [])
  assert.deepEqual(lines({ limit: { tokens: null, requests: 2 } }), ['Limit: 2 requests at once.'])
  assert.deepEqual(lines({ limit: tokens(500), used: { tokens: 0, until: TOMORROW } }), ['Limit: 500 tokens a day.', 'Used 0 of 500 tokens today. The count starts again tomorrow, 12:00 AM.'])
  assert.match(lines({ limit: tokens(500, 'week'), used: { tokens: 512, until: TOMORROW }, reached: true })[1]!, /^Used 512 of 500 tokens this week\. Limit reached until tomorrow, 12:00 AM\.$/)
})

test('an old count and a missing count are never shown as use', () => {
  const old = lines({ limit: tokens(500), used: { tokens: 512, until: new Date(2026, 11, 24).toISOString() }, reached: true })[1]!
  assert.match(old, /^The count started again .+ The hub hasn’t said yet what they used since then\.$/)
  assert.equal(lines({ limit: tokens(500) })[1], 'The hub can’t count tokens now, so it takes no new requests from them. On Desktop, make sure that the disk has room, then run ~/.legan/bin/legan hub off and ~/.legan/bin/legan hub on.')
})

test('a new limit waits beside the one that still counts', () => {
  assert.deepEqual(lines({ limit: tokens(500), used: { tokens: 1, until: TOMORROW }, wanted: { limit: tokens(900) } }, 'off'), ['Limit: 500 tokens a day.', 'Used 1 of 500 tokens today. The count starts again tomorrow, 12:00 AM.', 'New limit: 900 tokens a day. The hub is off. It applies when the hub is on again.'])
  assert.deepEqual(lines({ limit: tokens(500), wanted: { limit: null } }, 'offline')[2], 'The limit ends. Waiting for Desktop to come back. Until then, nothing changes.')
})

test('a typed number may be grouped, and anything else is named beside its field', () => {
  const read = (text: string) => { const { errors, ...rest } = readDraft({ tokens: text, per: 'day', requests: '' }); return errors ? 'wrong' : (rest as { limit: HubLimit | null }).limit?.tokens?.max ?? null }
  assert.deepEqual(['', ' ', '2000000', '2,000,000', '2 000 000', '1000000000000000'].map(read), [null, null, 2e6, 2e6, 2e6, 1e15])
  for (const text of ['0', '-5', '1.5', '2,5', '2,000 000', '2m', '1e6', '1000000000000001', '1.000.000']) assert.equal(read(text), 'wrong', text)
  assert.deepEqual(readDraft({ tokens: 'x', per: 'day', requests: '0' }).errors, { tokens: 'Enter a whole number above 0, such as 2,000,000.', requests: 'Enter a whole number above 0, such as 2.' })
  assert.deepEqual(readDraft(draftOf({ tokens: { max: 1234567, per: 'week' }, requests: 4 })), { errors: null, limit: { tokens: { max: 1234567, per: 'week' }, requests: 4 } })
})

test('a limit that didn’t change is known as the same', () => {
  assert.deepEqual([sameLimit(null, null), sameLimit(tokens(5), tokens(5)), sameLimit(tokens(5), tokens(5, 'week')), sameLimit(null, tokens(5)), sameLimit({ tokens: null, requests: 1 }, { tokens: null, requests: 2 })], [true, true, false, false, false])
})
