import assert from 'node:assert/strict'
import { test } from 'node:test'
import { AGENTS } from '../../platform/agents/agentList.ts'
import { ALBUM_QUIET_MS } from './queue.ts'
import { an, onTelegram, settleAll } from './testing/chatting.ts'
import { fixture, postUpdate, privateMessage, runner, sendEmail, setup, signIn, type Setup } from './testing/support.ts'

const { name, planSignIn, outsideFrom } = AGENTS.codex
const CODEX = { id: 'codex', name, version: outsideFrom?.agent ?? '', model: 'own-model' }
const ACCOUNT = { agent: 'codex', method: planSignIn.method, fingerprint: 'c'.repeat(64), mark: null, plan: null, label: null, address: null, expiresAt: null }
const FORWARDED = { text: 'Dear team, please send the lease back by Friday.', forward_origin: { type: 'hidden_user', sender_user_name: 'Mara', date: 1 } }
const FILE = { caption: 'Summarise it', document: { file_id: 'F1', file_unique_id: 'U1', file_name: 'a.txt', file_size: 12 } }

const forwarded = async (s: Setup) => {
  await postUpdate(s, privateMessage(an, FORWARDED))
  return postUpdate(s, privateMessage(an, { text: 'Summarise it' }))
}

for (const router of [true, false]) for (const [what, send] of [
  ['a message forwarded in Telegram with a request', forwarded],
  ['a request in Telegram with an attached file', (s: Setup) => postUpdate(s, privateMessage(an, FILE))],
  ['an email', (s: Setup) => sendEmail(s, fixture('1-new-request.eml'))],
] as const) for (const open of [true, false]) test(`${what} goes to ${open ? 'Codex, the default agent' : 'Claude Code while Codex is closed for it'}, ${router ? 'with' : 'without'} the choice of accounts`, async t => {
  const s = await setup(t, { router, ...(open && { codexOutside: 'open' as const }) })
  const { accountId } = await signIn(s, 'an@khachhang.vn')
  await onTelegram(s, accountId)
  await s.records.mutate(accountId, 'browser', [{ mutationId: 'm1', collection: 'settings', id: 'computer', op: 'put', data: { agent: 'codex', models: {} } }])
  const computer = await runner(s, accountId, [CODEX], [ACCOUNT])
  assert.deepEqual(await computer.claim(), [])

  assert.ok((await send(s)).ok)
  await settleAll(s)
  s.platform.clock.advance(ALBUM_QUIET_MS + 1)
  await settleAll(s)
  const [record, ...more] = await s.records.list(accountId, 'agentRuns')
  assert.ok(record && !more.length)
  const run = await s.runs.get(accountId, record.id as Parameters<typeof s.runs.get>[1])
  assert.deepEqual([run?.agent, run?.mode, run?.state], [open ? 'codex' : 'claude', 'outside', 'queued'])
  assert.deepEqual((await computer.claim()).map(given => [given.id, given.agent, given.mode, given.web]), open ? [[record.id, 'codex', 'outside', false]] : [])
})

test('a person whose Codex is not ready reads in the answer to a mail that Claude Code or Codex can do it', async t => {
  const s = await setup(t, { router: false, codexOutside: 'open' })
  const { accountId } = await signIn(s, 'an@khachhang.vn')
  await s.records.mutate(accountId, 'browser', [{ mutationId: 'm1', collection: 'settings', id: 'computer', op: 'put', data: { agent: 'codex', models: {} } }])
  await (await runner(s, accountId, [])).claim()
  assert.ok((await sendEmail(s, fixture('1-new-request.eml'))).ok)
  await settleAll(s)
  const said = s.platform.mail.sent.map(mail => mail.text).join('\n')
  assert.ok(said.includes('Codex is not ready on any online computer. Only Claude Code or Codex may do this work for now, because it includes a file or text from someone else. Set up Codex on a computer, and the work starts by itself.'), said)
})
