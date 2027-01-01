import assert from 'node:assert/strict'
import { test } from 'node:test'
import { ADDS_TURN, signInOf } from '../runs/testing/turns.ts'
import type { RunId } from '../../platform/index.ts'
import { askedWith, sendWith } from './testing/askFiles.ts'
import { agreeing, hands } from './testing/consent.ts'
import { makes } from './testing/makes.ts'
import { beside, deadlocksIn, firstThen, meetAtWrite, settle } from './testing/sideBySide.ts'
import { saidNo, wishesOf } from './wishes.ts'

const MOMENTS = { 'it holds the workspace': /hashtextextended\('workspace:'/, 'it wrote the question': ADDS_TURN, 'it wrote the yes': /update subagents_wishes set state/ }
const ACTS = ['Stop all', 'its computer is removed', 'its AI account ends'] as const

for (const [when, moment] of Object.entries(MOMENTS)) for (const what of ACTS) test(`a yes with files and “${what}” don’t block each other after ${when}, and nothing stays open`, async t => {
  const { s, main, press } = await agreeing()
  await makes(s, main, 'plan.md', 'Text of the plan')
  await sendWith(s, main, ['plan.md'], 'ask').told()
  const other = await beside(s)
  t.after(() => other.platform.close())
  const account = await signInOf(s.platform.db, main.id as RunId)
  const acts: Record<(typeof ACTS)[number], () => Promise<unknown>> = {
    'Stop all': () => other.subagents.stopAll(s.me, s.me, main.sessionId),
    'its computer is removed': async () => assert.ok((await other.app.request(`/api/machines/${s.desk.machineId}`, { method: 'DELETE', headers: s.person.headers })).status < 300),
    'its AI account ends': async () => {
      assert.ok(account)
      await other.platform.db.tx(tx => other.platform.outbox.add(tx, 'machines.account.ended', 'ended', { account, accountId: s.me, machine: s.desk.machineId, state: 'signed_out', at: s.platform.clock.now().toISOString() }))
      await other.platform.outbox.drain()
    },
  }
  const locks = deadlocksIn(s, other)
  const [answer] = await meetAtWrite(s, moment, () => press('yes'), acts[what])
  await settle(s, other)
  const [row] = await askedWith(s, main)
  const question = (await s.runs.asks.read(s.platform.db, s.me, [row!.run as RunId])).get(row!.run as RunId)
  assert.deepEqual([locks, answer], [[], { state: 'sent' }])
  if (what === 'Stop all') assert.equal(question?.state, 'stopped')
})

const STOPPED = { state: 'gone', refused: { reason: 'stopped', text: 'You stopped this.' } }

for (const files of [['plan.md'], []]) for (const when of ['while Stop all holds the chat', 'between its two steps', 'after it'] as const) test(`a yes ${files.length ? 'with files ' : ''}that comes ${when} sends nothing and hears why, and the Stop is no “Don’t send”`, async t => {
  const { s, main, press, rows } = await agreeing()
  await makes(s, main, 'plan.md', 'Text of the plan')
  await sendWith(s, main, files, 'ask').told()
  const [wish] = await wishesOf(s.platform.db, s.me, main.sessionId)
  const other = await beside(s)
  t.after(() => other.platform.close())
  const shows = (await hands(s, main.sessionId).open())[0]!.shows ?? null
  const yes = () => press('yes', other, wish!.id, shows)
  const stop = () => s.subagents.stopAll(s.me, s.me, main.sessionId)
  const locks = deadlocksIn(s, other)
  const answer = when === 'after it' ? await stop().then(yes) : when === 'between its two steps' ? (await firstThen(s, async () => true, stop, yes))[1] : (await meetAtWrite(s, /'subagents:' \|\|/, stop, yes))[1]
  await settle(s, other)
  assert.deepEqual([locks, answer, await askedWith(s, main)], [[], STOPPED, []])
  assert.deepEqual((await rows()).map(({ state, reason }) => [state, reason]), [['gone', 'stopped']])
  assert.equal(await saidNo(s.platform.db, s.runs.chats, { accountId: s.me, main: main.sessionId, run: main.id as RunId, asked: wish!.asked }), false)
})
