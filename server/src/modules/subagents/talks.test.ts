import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { SubagentsEarlierTalks } from '../../../../shared/index.ts'
import type { RunId } from '../../platform/index.ts'
import { testSignIn } from '../identity/index.ts'
import { givenToAnother, markOutside, repeatAsk } from '../runs/testing/turns.ts'
import { answer, asker, oldChat, question, refusal, wakesOf } from './testing/asks.ts'
import { copyOf, points, review, round, TEXT } from './testing/reviews.ts'
import { createStore } from './store.ts'
import { createTalks } from './talks.ts'
import { pageOf } from './testing/talks.ts'
import { calm, give, isRefused, news, newsTurn, PRICES, TASK, TO, working, workplace } from './testing/work.ts'

async function scene() {
  const t = await workplace()
  return { ...t, here: t.main.sessionId, page: pageOf(t.s) }
}

const sides = async ({ here, page }: Awaited<ReturnType<typeof scene>>) => {
  const [mine, theirs] = [await page.talk(here), await page.talk(TO)]
  assert.deepEqual([mine.asks, mine.chat, theirs.asks, theirs.chat, mine.id], ['this', TO, 'other', here, theirs.id])
  assert.deepEqual({ ...theirs, asks: mine.asks, chat: mine.chat, agent: mine.agent }, mine)
  return mine
}

test('a review is one talk in both chats, from the first round to the end', async () => {
  const t = await scene()
  const sent = review(t.s, t.main)
  const copy = await copyOf(t.s)
  const waits = await sides(t)
  assert.deepEqual([waits.kind, waits.state, waits.round, waits.mostRounds, waits.mayStop], ['review', 'waits', 1, 5, true])
  await t.s.done(copy, { text: points(1, 2) })
  await sent.told()
  const open = await sides(t)
  assert.deepEqual([open.state, open.openPoints, open.round, open.messages], ['open', 2, 1, 1])
  await round(t.s, t.main, 'It costs 800 now.', 'All is right.\n\nAgreed')
  assert.deepEqual([(await sides(t)).state, (await sides(t)).round], ['agreed', 2])
  const { messages, open: opinions, before, talk } = await t.page.text(open.id)
  assert.deepEqual(messages.map(({ side, round: nth, text, end }) => [side, nth, text, end?.state ?? null]), [
    ['asks', 1, TEXT, null], ['answers', 1, 'I read it.', 'open'], ['asks', 2, 'It costs 800 now.', null], ['answers', 2, 'All is right.', 'agreed'],
  ])
  assert.deepEqual(messages[1]!.end!.points, [{ number: 1, text: 'Point number 1' }, { number: 2, text: 'Point number 2' }])
  assert.deepEqual([opinions, before, talk.asks], [null, null, 'this'])
  assert.equal(new Set(messages.map(({ id }) => id)).size, 4)
})

test('without agreement the person sees both opinions, and it needs them until they write again', async () => {
  const t = await scene()
  await round(t.s, t.main, TEXT, points(1, 2))
  await round(t.s, t.main, 'I keep 1, because it is in the annex.', points(1))
  await t.s.done(t.main)
  await calm(t.s)
  const over = await sides(t)
  assert.deepEqual([over.state, over.needsYou, over.openPoints, over.mayStop], ['undecided', true, 1, false])
  const { open } = await t.page.text(over.id)
  assert.deepEqual([open?.points, open?.answer.text, open?.reply.text], [[{ number: 1, text: 'Point number 1' }], 'I read it.', 'I keep 1, because it is in the annex.'])
  assert.deepEqual([(await t.page.signs(t.here))[0]?.needsYou, (await t.page.signs(TO))[0]?.needsYou], [true, undefined])
  const next = await asker(t.s, { sessionId: t.here, message: 'Leave it out' })
  assert.equal((await sides(t)).needsYou, false)
  await t.s.done(next)
  await calm(t.s)
  assert.equal((await t.page.signs(t.here))[0]?.needsYou, undefined)
})

test('a review that the asking chat leaves alone ends with its open points', async () => {
  const t = await scene()
  await round(t.s, t.main, TEXT, points(1))
  await t.s.done(t.main)
  await calm(t.s)
  assert.deepEqual([(await sides(t)).state, (await sides(t)).mayStop], ['left', false])
  assert.equal((await t.page.text((await sides(t)).id)).open?.points.length, 1)
})

test('questions and work are in the same talk, and work waits until that chat is free', async () => {
  const t = await scene()
  await answer(t.s, t.main, PRICES, 'What does it cost?', 'It costs 700.')
  assert.deepEqual([(await sides(t)).kind, (await sides(t)).state], ['question', 'answered'])
  const own = await t.s.main({ sessionId: TO, message: 'Its own work' })
  await t.s.report(own, [])
  await give(t.s, t.main)
  const waits = await sides(t)
  assert.deepEqual([waits.kind, waits.state, waits.mayStop, waits.messages], ['work', 'waits_for_chat', true, 2])
  await t.s.done(own)
  const its = await working(t.s)
  assert.deepEqual([(await sides(t)).state, (await sides(t)).mayStop], ['works', false])
  await t.s.done(its, { text: 'The offer is written.' })
  await calm(t.s)
  assert.equal((await sides(t)).state, 'done')
  assert.deepEqual((await t.page.text(waits.id)).messages.map(({ kind, side, text, round: nth, end }) => [kind, side, text, nth, end?.state ?? null]), [
    ['question', 'asks', 'What does it cost?', null, null], ['question', 'answers', 'It costs 700.', null, 'answered'],
    ['work', 'asks', TASK, null, null], ['work', 'answers', 'The offer is written.', null, 'done'],
  ])
})

for (const from of ['here', TO] as const) test(`Stop on the talk in ${from === TO ? 'the asked' : 'the asking'} chat ends the round, and the asking chat hears it once`, async () => {
  const t = await scene()
  await round(t.s, t.main, TEXT, points(1))
  const sent = review(t.s, t.main, 'Round two')
  const copy = await copyOf(t.s)
  const { id } = await sides(t)
  const chat = from === TO ? TO : t.here
  assert.equal(await t.page.stop(chat, id), 1)
  assert.deepEqual([(await sides(t)).state, (await sides(t)).mayStop], ['stopped', false], 'at once, before the computer says so')
  await t.s.report(copy, [{ type: 'stopped' }])
  assert.match((await sent.told()).text, /stopped/)
  assert.equal(await t.page.stop(chat, id), 0, 'a second press')
  assert.deepEqual([(await sides(t)).state, (await sides(t)).mayStop], ['stopped', false])
  assert.match(await refusal(review(t.s, t.main, 'Round three')), /The person stopped your talk/)
  await t.s.done(t.main)
  await calm(t.s)
  assert.equal((await wakesOf(t.s, t.main)).length, 0)
})

test('Stop on the talk takes back work that waits, and leaves work that runs to that chat', async () => {
  const t = await scene()
  const own = await t.s.main({ sessionId: TO, message: 'Its own work' })
  await t.s.report(own, [])
  await give(t.s, t.main)
  const { id } = await sides(t)
  await t.s.done(t.main)
  await calm(t.s)
  assert.equal(await t.page.stop(TO, id), 1)
  assert.equal((await sides(t)).why, 'You stopped the talk.')
  assert.deepEqual([(await sides(t)).state, (await t.s.runs.get(t.s.me, own.id as RunId))?.state], ['stopped', 'running'])
  const [said, ...others] = await news(t.s, t.main)
  assert.match(said!, /because the person stopped this talk/)
  assert.deepEqual(others, [])
  const wake = await newsTurn(t.s, t.main)
  assert.match(await isRefused(t.s, wake), /The person stopped your talk/)
  assert.match(await refusal(question(t.s, wake, PRICES)), /The person stopped your talk/)
  await t.s.done(wake)
  const next = await asker(t.s, { sessionId: t.here, message: 'Go on' })
  await give(t.s, next, 'Another task')
})

test('the sign on both chats changes with the talk, never without a change, and holds no text', async () => {
  const t = await scene()
  const sent = review(t.s, t.main)
  const copy = await copyOf(t.s)
  await calm(t.s)
  const [first] = await t.page.signs(t.here)
  assert.deepEqual(await t.page.signs(TO), [first])
  assert.deepEqual(Object.keys(first!).toSorted(), ['id', 'rev'])
  await calm(t.s)
  const { platform, records, runs } = t.s
  await createTalks({ platform, records, runs, store: createStore(platform), stillGoes: async () => false, follow: async () => null }).refresh(t.s.me, t.here)
  assert.deepEqual(await t.page.signs(t.here), [first])
  await t.s.done(copy, { text: points(1) })
  await sent.told()
  await calm(t.s)
  const [second] = await t.page.signs(TO)
  assert.ok(second!.rev > first!.rev)
  assert.deepEqual(await t.page.signs(t.here), [second])
})

test('only the person of both chats reads or stops a talk', async () => {
  const t = await scene()
  await round(t.s, t.main, TEXT, points(1))
  await calm(t.s)
  await oldChat(t.s, 'ses-other000')
  const { id } = await sides(t)
  const { headers } = await testSignIn(t.s.app, t.s.platform)
  assert.deepEqual([await t.page.talks(t.here, headers), await t.page.get(`talks/${id}`, headers), await t.page.stop(t.here, id, { headers })], [[], 404, 404])
  assert.deepEqual([await t.page.stop('ses-other000', id), await t.page.get('talks/ask-unknown'), await t.page.get(`talks/${id}?before=x`)], [404, 404, 400])
  const by = (person: string) => t.s.platform.db.query('update subagents_asks set started_by = $1', [person])
  await by('acct_other')
  assert.deepEqual([await t.page.get(`talks/${id}`), await t.page.talks(t.here), await t.page.stop(t.here, id)], [404, [], 404], 'another person of the workspace wrote it')
  await by(t.s.me)
  await givenToAnother(t.s.platform.db, TO, 'acct_other')
  assert.equal(await t.page.get(`talks/${id}`), 404, 'the asked chat is another person’s now')
})

test('a talk outlives the asked chat, and goes with the asking one', async () => {
  const t = await scene()
  await round(t.s, t.main, TEXT, points(1))
  await calm(t.s)
  const { id } = await sides(t)
  const [before] = await t.page.signs(t.here)
  await t.s.write('agentSessions', TO, null)
  await calm(t.s)
  assert.deepEqual([(await t.page.talk(t.here)).chat, (await t.page.signs(t.here))[0]!.rev > before!.rev], [null, true])
  assert.ok((await t.page.text(id)).messages.every(({ side, chat }) => chat === (side === 'asks' ? t.here : null)))
  const u = await scene()
  await round(u.s, u.main, TEXT, points(1))
  await calm(u.s)
  const talk = (await sides(u)).id
  await u.s.write('agentSessions', u.here, null)
  await calm(u.s)
  assert.deepEqual([await u.page.talks(TO), await u.page.signs(TO), await u.page.get(`talks/${talk}`)], [[], [], 404])
  assert.equal((await u.s.platform.db.query('select 1 from subagents_talks')).rowCount, 0)
})

test('a text that is closed now is not shown, and text from someone else has its mark', async () => {
  const t = await scene()
  const { copy } = await round(t.s, t.main, TEXT, points(1))
  await calm(t.s)
  const { id } = await sides(t)
  await markOutside(t.s.platform.db, copy.id as RunId, true)
  assert.deepEqual((await t.page.text(id)).messages.map(({ outside }) => outside), [false, true])
  const { closedRuns } = t.s.runs
  t.s.runs.closedRuns = async (...asked) => new Set([...await closedRuns(...asked), ...asked[1].filter(run => run === copy.id)])
  const [, answers] = (await t.page.text(id)).messages
  t.s.runs.closedRuns = closedRuns
  assert.deepEqual([answers!.text, answers!.missing, answers!.end], [null, 'closed', { state: 'open', points: [], why: null }])
})

test('what is closed to this one person leaves the server nowhere: no text, no point and no reason', async () => {
  const t = await scene()
  await round(t.s, t.main, TEXT, points(1))
  await round(t.s, t.main, 'I keep 1.', points(1))
  await oldChat(t.s, 'ses-other000')
  const sent = question(t.s, t.main, 'chat-other000')
  const other = await copyOf(t.s)
  await t.s.report(other, [{ type: 'failed', error: 'Point number 9 broke it.' }])
  await sent.told()
  await calm(t.s)
  const seen = async () => {
    const talks = await t.page.talks(t.here)
    return JSON.stringify([talks, await t.page.talks(TO), ...await Promise.all(talks.map(({ id }) => t.page.text(id)))])
  }
  assert.deepEqual([/Point number 1/.test(await seen()), /Point number 9/.test(await seen())], [true, true])
  const { chats } = t.s.runs
  const { closedFor } = chats
  chats.closedFor = async (_reader, runs) => new Set(runs)
  const closed = await seen()
  chats.closedFor = closedFor
  assert.doesNotMatch(closed, /Point number|I read it/)
  const kept = await t.s.platform.db.query<{ shown: string }>('select shown from subagents_talks')
  assert.doesNotMatch(JSON.stringify(kept.rows), /Point number/, 'the counter keeps no text')
})

async function more({ s }: Awaited<ReturnType<typeof scene>>, count: number, messageOf: (i: number) => string): Promise<void> {
  const runs = await repeatAsk(s.platform.db, count, messageOf)
  await s.platform.db.query(`insert into subagents_asks (account_id, main_session, request_key, started_by, main_run, request_run, asked_session, talk, run_id, created_at)
    select account_id, main_session, 'again-' || i, started_by, main_run, 'run_old', asked_session, talk, run, created_at from subagents_asks, unnest($1::text[]) with ordinality again(run, i) order by i`, [runs])
}

test('a long talk comes in pages without a gap', async () => {
  const t = await scene()
  await answer(t.s, t.main, PRICES, 'What does it cost?', 'It costs 700.')
  await calm(t.s)
  await more(t, 64, i => `Question ${i}`)
  const { id, messages: count } = await sides(t)
  assert.equal(count, 65)
  const seen: string[] = []
  let before: string | null = null
  const pages: number[] = []
  do {
    const page = await t.page.text(id, before)
    pages.push(page.messages.length)
    seen.unshift(...page.messages.filter(({ side }) => side === 'asks').map(({ text }) => text!))
    before = page.before
  } while (before)
  assert.deepEqual(pages, [60, 60, 10])
  assert.deepEqual(seen, ['What does it cost?', ...Array.from({ length: 64 }, (_, i) => `Question ${i + 1}`)])
})

test('a page holds fewer messages when their texts are very long', async () => {
  const t = await scene()
  await answer(t.s, t.main, PRICES, 'What does it cost?', 'It costs 700.')
  await more(t, 9, () => 'x'.repeat(90_000))
  const { id } = await t.page.talk(t.here)
  const first = await t.page.text(id)
  const second = await t.page.text(id, first.before)
  assert.deepEqual([first.messages.length, second.messages.length, (await t.page.text(id, second.before)).messages.length], [8, 8, 4])
})

const earlierOf = async ({ here, page }: Awaited<ReturnType<typeof scene>>) => (await page.get<{ earlierTalks?: number }>(`chats/${here}`) as { earlierTalks?: number }).earlierTalks

test('of many talks those that run are always there, the sign has them too, and the earlier ones come in pages', async () => {
  const t = await scene()
  await give(t.s, t.main)
  const its = await working(t.s)
  await t.s.report(its, [])
  await calm(t.s)
  const [running] = await t.page.signs(t.here)
  await oldChat(t.s, 'ses-other000')
  await answer(t.s, t.main, 'chat-other000', 'What does it cost?', 'It costs 700.')
  const runs = await repeatAsk(t.s.platform.db, 25, i => `Question ${i}`)
  await t.s.platform.db.query(`insert into subagents_asks (account_id, main_session, request_key, started_by, main_run, request_run, asked_session, talk, run_id, created_at)
    select account_id, main_session, 'old-' || i, started_by, main_run, 'run_old', 'ses-old' || i, 'ask-old' || i, run, created_at from subagents_asks, unnest($1::text[]) with ordinality again(run, i) where kind = 'ask' order by i`, [runs])
  const same = async () => {
    await calm(t.s)
    const [signs, rows] = [await t.page.signs(t.here), await t.page.talks(t.here)]
    assert.deepEqual(rows.map(({ id }) => id), signs.map(({ id }) => id))
    assert.equal(rows.length, 20)
    return rows
  }
  t.s.platform.clock.advance(1000)
  await give(t.s, t.main, 'More work')
  assert.deepEqual([(await same())[0]!.id, (await same())[0]!.state], [running!.id, 'waits_for_chat'], 'one task runs and one waits')
  assert.equal(await earlierOf(t), 7)
  await t.s.done(t.main)
  t.s.platform.clock.advance(1000)
  const next = await asker(t.s, { sessionId: t.here, message: 'Something else' })
  await calm(t.s)
  assert.deepEqual([(await t.page.talks(t.here)).map(({ id }) => id), await earlierOf(t)], [[running!.id], 26])
  const earlier: string[] = []
  for (let before: string | null = ''; before !== null;) {
    const page: SubagentsEarlierTalks | number = await t.page.get<SubagentsEarlierTalks>(`chats/${t.here}/talks${before && `?before=${before}`}`)
    assert.ok(typeof page !== 'number')
    earlier.push(...page.talks.map(({ id }) => id))
    before = page.before
  }
  assert.deepEqual([earlier.length, new Set([...earlier, running!.id]).size], [26, 27])
  assert.deepEqual([await t.page.get(`chats/${t.here}/talks?before=x`), await t.page.get(`chats/${t.here}/talks`, (await testSignIn(t.s.app, t.s.platform)).headers)], [400, 404])
  await t.s.done(next)
  await t.s.done(its)
  await calm(t.s)
})

test('an older talk that needs the person stays first, in the list and in the sign', async () => {
  const t = await scene()
  await round(t.s, t.main, TEXT, points(1))
  await round(t.s, t.main, 'I keep 1.', points(1))
  await t.s.done(t.main)
  const runs = await repeatAsk(t.s.platform.db, 25, () => 'More')
  await t.s.platform.db.query(`insert into subagents_asks (account_id, main_session, request_key, started_by, main_run, request_run, asked_session, talk, run_id, created_at)
    select account_id, main_session, 'old-' || i, started_by, main_run, 'run_old', 'ses-old' || i, 'ask-old' || i, run, created_at from (select * from subagents_asks order by n limit 1) one, unnest($1::text[]) with ordinality again(run, i) where i <= 25`, [runs])
  t.s.platform.clock.advance(1000)
  const { platform, records } = t.s
  const talks = createTalks({ platform, records, runs: t.s.runs, store: createStore(platform), stillGoes: async () => false, follow: async () => null })
  await talks.refresh(t.s.me, t.here)
  await platform.db.query("update subagents_talks set changed_at = 'epoch' where needs_you")
  await platform.db.query("update subagents_talks set shown = '' where asked_session = 'ses-old1'")
  await talks.refresh(t.s.me, t.here)
  const signs = await t.page.signs(t.here)
  assert.deepEqual([signs.length, signs.findIndex(({ needsYou }) => needsYou)], [20, 0])
  assert.equal((await t.page.talks(t.here))[0]!.id, signs[0]!.id)
})
