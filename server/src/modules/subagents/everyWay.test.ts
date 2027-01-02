import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { RunId } from '../../platform/index.ts'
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

for (const how of ['done at once', 'tried again', 'tried again without its first try', 'tried again without its first try, and the next message waits'] as const) test(`work from a chat with a project goes by what is known of the project now: ${how}`, async () => {
  const s = await office()
  const gone = new Set<string>()
  s.runs.deletedMessages(async (_tx, _account, runs) => new Set(runs.filter(run => gone.has(run))))
  await s.write('projects', 'WORK', { name: 'Work' })
  await oldChat(s, TO)
  const main = await asker(s, { projectId: 'WORK' })
  await give(s, main)
  const its = await working(s)
  if (how === 'done at once') await s.done(its)
  else {
    await s.report(its, [{ type: 'failed', error: 'It ended.' }])
    if (how !== 'tried again') gone.add(main.id)
    const again = await s.works((await s.runs.rerun(s.me, its.id as RunId, { requestId: 'again', startedBy: s.me })).id)
    assert.deepEqual([again.mode, again.web], ['work', true])
    await s.done(again, { text: 'The offer is ready.' })
  }
  const mark = () => s.platform.db.tx(tx => s.records.markInPlace(tx, s.me, 'projects', ['WORK']))
  const waits = how.endsWith('waits')
  if (!waits) await mark()
  const { id } = await s.runs.start(s.me, { sessionId: TO, requestId: 'next', message: 'And now?', startedBy: s.me, pick: { agent: 'claude', chosen: true } })
  if (waits) await mark()
  for (let i = 0; i < 4 && (await s.run(id)).state === 'queued'; i++) {
    await s.works(id).catch(() => null)
    s.platform.clock.advance(5000)
    await calm(s)
  }
  const spec = await s.works(id)
  const isHeld = spec.mode === 'outside' && !spec.web
  assert.ok(isHeld || !/Write the offer|The offer is ready/.test(spec.prompt))
  assert.equal(isHeld, !waits)
})

test('work that is tried again goes on when the chat that gave it is gone', async () => {
  const { s, main } = await chats()
  await give(s, main)
  const its = await working(s)
  await s.report(its, [{ type: 'failed', error: 'It ended.' }])
  await s.done(main)
  await s.write('agentSessions', main.sessionId, null)
  await calm(s)
  const again = await s.works((await s.runs.rerun(s.me, its.id as RunId, { requestId: 'again', startedBy: s.me })).id)
  assert.match(again.prompt, /Write the offer/)
})

const isMarked = (text: string) => /<<<TEXT_FROM_OUTSIDE[^>]*>>>[^<]*Write the offer/.test(text)
for (const when of ['before it was given', 'before it is tried again'] as const) test(`work from a chat with a document marked ${when} is marked as such when it is tried again`, async () => {
  const s = await office()
  await s.write('documents', 'PLAN', { title: 'Plan', body: 'x' })
  const mark = () => s.platform.db.tx(tx => s.records.markInPlace(tx, s.me, 'documents', ['PLAN']))
  if (when === 'before it was given') await mark()
  await oldChat(s, TO)
  const main = await asker(s, { sources: ['PLAN'] })
  await give(s, main)
  const its = await working(s)
  await s.report(its, [{ type: 'failed', error: 'It ended.' }])
  if (when === 'before it is tried again') await mark()
  const again = await s.works((await s.runs.rerun(s.me, its.id as RunId, { requestId: 'again', startedBy: s.me })).id)
  assert.deepEqual([again.mode, again.web, isMarked(again.prompt)], ['outside', false, true])
})
