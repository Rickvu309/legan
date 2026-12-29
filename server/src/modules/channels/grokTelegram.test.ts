import assert from 'node:assert/strict'
import { test } from 'node:test'
import { AGENTS } from '../../platform/agents/agentList.ts'
import { ALBUM_QUIET_MS } from './queue.ts'
import { an, onTelegram, settleAll } from './testing/chatting.ts'
import { fixture, postUpdate, privateMessage, runner, sendEmail, setup, signIn, type Setup } from './testing/support.ts'

const { name, oldest, planSignIn } = AGENTS.grok
const GROK = { id: 'grok', name, version: oldest, model: 'own-model' }
const GROK_ACCOUNT = { agent: 'grok', method: planSignIn.method, fingerprint: 'b'.repeat(64), mark: null, plan: null, label: null, address: null, expiresAt: null }
const FORWARDED = { text: 'Dear team, please send the lease back by Friday.', forward_origin: { type: 'hidden_user', sender_user_name: 'Mara', date: 1 } }

const typed = (s: Setup) => postUpdate(s, privateMessage(an, { text: 'Summarise it' }))
const forwarded = async (s: Setup) => {
  await postUpdate(s, privateMessage(an, FORWARDED))
  return typed(s)
}
const mailed = (s: Setup) => sendEmail(s, fixture('1-new-request.eml'))

for (const router of [true, false]) for (const [what, send, agent, mode] of [
  ['a message typed in Telegram goes to Grok Build', typed, 'grok', 'work'],
  ['a message forwarded in Telegram with a request goes to Claude Code', forwarded, 'claude', 'outside'],
  ['an email goes to Claude Code', mailed, 'claude', 'outside'],
] as const) test(`${what} when Grok Build is the default agent, ${router ? 'with' : 'without'} the choice of accounts`, async t => {
  const s = await setup(t, { router, grokBuild: 'open' })
  const { accountId } = await signIn(s, 'an@khachhang.vn')
  await onTelegram(s, accountId)
  const [saved] = await s.records.mutate(accountId, 'browser', [{ mutationId: 'm1', collection: 'settings', id: 'computer', op: 'put', data: { agent: 'grok', models: {} } }])
  assert.equal(saved?.status, 'applied')
  const computer = await runner(s, accountId, [GROK], [GROK_ACCOUNT])
  assert.deepEqual(await computer.claim(), [])

  assert.ok((await send(s)).ok)
  await settleAll(s)
  s.platform.clock.advance(ALBUM_QUIET_MS + 1)
  await settleAll(s)
  const [record, ...more] = await s.records.list(accountId, 'agentRuns')
  assert.ok(record && !more.length)
  const run = await s.runs.get(accountId, record.id as Parameters<typeof s.runs.get>[1])
  assert.deepEqual([run?.agent, run?.mode, run?.state], [agent, mode, 'queued'])
  assert.deepEqual((await computer.claim()).map(given => [given.id, given.agent]), agent === 'grok' ? [[record.id, 'grok']] : [])
})
