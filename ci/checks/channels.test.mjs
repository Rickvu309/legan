import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { channelIds, check, findChannelNames, REGISTRY } from './channels.mjs'

const root = resolve(import.meta.dirname, '../..')
const ids = ['email', 'telegram']
const at = (path, text) => findChannelNames({ ids, files: [{ path, text }] })

test('this tree passes', () => {
  assert.deepEqual(check({ root }), [])
})

test('reads the channel ids from the CHANNELS object', () => {
  assert.deepEqual(channelIds("export const CHANNELS = {\n  email,\n  telegram,\n  'slack-x': slack,\n} as const satisfies Registry\n"), ['email', 'telegram', 'slack-x'])
})

test('fails the sentence main chose by if/else in process.ts:186, and names the registry', () => {
  const line = "          entry: { issue: id, kind: 'event', who: null, text: `created the issue from ${m.channel === 'email' ? 'an email' : 'a Telegram message'}`, at },"
  assert.deepEqual(at('server/src/modules/channels/process.ts', `\n${line}`), [`server/src/modules/channels/process.ts:2  compares a channel or source kind to the channel id 'email'. Use ${REGISTRY}.`])
})

test('fails a retyped union, a source kind compared either way round, and SQL filtered by a channel id', () => {
  assert.equal(at('server/src/modules/workspace/work.ts', "export type MessageSource = { kind: 'email' | 'telegram'; from: string }").length, 1)
  assert.equal(at('server/src/modules/x/a.ts', "if (c.source?.kind !== 'telegram') return").length, 1)
  assert.equal(at('server/src/modules/x/a.ts', "if ('telegram' === claim.channel) return").length, 1)
  assert.equal(at('server/src/modules/channels/reply.ts', "`select 1 from channels_threads where channel = 'telegram'`").length, 1)
})

test('a channel names itself in its own folder, but not another channel', () => {
  assert.deepEqual(at('server/src/modules/channels/telegram/receive.ts', "\"select 1 from channels_outbound where channel = 'telegram'\""), [])
  assert.equal(at('server/src/modules/channels/telegram/receive.ts', "if (claim.channel === 'email') return").length, 1)
})

test('tests, testing helpers, the registry and unrelated strings are left alone', () => {
  assert.deepEqual(at('server/src/modules/channels/email.test.ts', "assert.equal(claim.channel === 'email', true)"), [])
  assert.deepEqual(at('server/src/modules/channels/testing/support.ts', "claim?.channel === 'email'"), [])
  assert.deepEqual(at('server/src/modules/x/a.ts', "if (claim.kind !== 'new') return\nconst s: 'a' | 'b' = 'a'\nheaders: { email: 'x' }"), [])
})
