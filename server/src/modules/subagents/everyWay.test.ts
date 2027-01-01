import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { RunSpec } from '../machines/index.ts'
import { heldWeb, marksOf } from '../runs/testing/turns.ts'
import { answer, asker, office, oldChat, send } from './testing/asks.ts'
import type { Bench } from './testing/bench.ts'
import { calm, give, newsTurn, PRICES, TO, turnsOf, working } from './testing/work.ts'

const THIRD = 'ses-third000'

async function chats() {
  const s = await office()
  await s.write('issues', 'LETTER', { title: 'Letter', description: 'x', project: null, outside: true })
  await s.records.allowWeb(s.me, 'LETTER', { requestId: 'yes', allowed: true })
  await oldChat(s, TO)
  return { s, main: await asker(s) }
}
const saw = async (s: Bench, { id }: { id: string }) => (await marksOf(s.platform.db, id)).saw
const ends = async (s: Bench, main: RunSpec, more: object = {}) => {
  await give(s, main)
  await s.done(await working(s), { text: 'The offer is ready.', ...more })
}

const WAYS: Record<string, { counts: boolean; act(s: Bench, main: RunSpec): Promise<string> }> = {
  'read another chat': { counts: true, act: async (s, main) => { await send(s, main, 'read_chat', { chat: PRICES }).told(); await s.done(main); return main.sessionId } },
  'asked another chat': { counts: true, act: async (s, main) => { await answer(s, main, PRICES, 'How much?', '700'); await s.done(main); return main.sessionId } },
  'got work from another chat': { counts: true, act: async (s, main) => { await ends(s, main); return TO } },
  'got the result of its work from another chat': { counts: true, act: async (s, main) => { await ends(s, main); await s.done(main); await s.done(await newsTurn(s, main)); return main.sessionId } },
  'got work from a chat that got a result': {
    counts: true,
    async act(s, main) {
      await oldChat(s, THIRD)
      await ends(s, main)
      await s.done(main)
      const wake = await newsTurn(s, main)
      await give(s, wake, 'Go on with it', 'chat-third000')
      await s.done(await working(s, 'Go on with it', THIRD))
      return THIRD
    },
  },
  'only gave work, and has no result yet': { counts: false, act: async (s, main) => { await give(s, main); await s.done(main); return main.sessionId } },
  'is a sub-agent of a chat that read nothing': {
    counts: false,
    async act(s, main) {
      const { session } = await s.started(main.id)
      await s.done(await s.works((await turnsOf(s, session)).at(-1)!.id))
      return session
    },
  },
}

for (const [what, { counts, act }] of Object.entries(WAYS)) test(`a chat that ${what} ${counts ? 'counts' : 'does not count'} as one that read another chat`, async () => {
  const { s, main } = await chats()
  const sessionId = await act(s, main)
  const { id } = await s.runs.start(s.me, { sessionId, requestId: 'next', message: 'And the letter?', startedBy: s.me, issueId: 'LETTER', pick: { agent: 'claude', chosen: true } })
  const spec = await s.works(id)
  const kept = await heldWeb(s.platform.db, spec.id as typeof id)
  assert.deepEqual([spec.mode, spec.web, kept?.note?.includes('text from your other chats') ?? false], ['outside', !counts, counts])
})

test('work for a chat counts from its first turn on, and that chat and the one that gave it keep the web for work of their own', async () => {
  const { s, main } = await chats()
  await give(s, main)
  const its = await working(s)
  assert.deepEqual([its.mode, its.web, await saw(s, its), await saw(s, main)], ['work', true, true, false])
  await s.done(its)
  await s.done(main)
  const wake = await newsTurn(s, main)
  assert.deepEqual([wake.mode, wake.web, await saw(s, wake)], ['work', true, true])
})

test('a chat that got work does not say that it read a chat', async () => {
  const { s, main } = await chats()
  await ends(s, main)
  await calm(s)
  const runs = (await s.records.get(s.me, 'agentSessions', TO))!.data!['runs'] as object[]
  assert.deepEqual([runs.length, runs.some(run => 'chats' in run)], [2, false])
})
