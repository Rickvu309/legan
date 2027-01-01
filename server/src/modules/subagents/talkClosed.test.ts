import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import type { SubagentsEarlierTalks } from '../../../../shared/index.ts'
import { outboxMessages } from '../../platform/testing/index.ts'
import { membersFor } from '../identity/testing/members.ts'
import { testSignIn } from '../identity/index.ts'
import { givenToAnother, repeatAsk } from '../runs/testing/turns.ts'
import { answer, asker, askRun, office, oldChat, question } from './testing/asks.ts'
import type { Bench } from './testing/bench.ts'
import { copyOf, points, round, TEXT } from './testing/reviews.ts'
import { createStore } from './store.ts'
import { CLOSED_TOPIC, createTalks } from './talks.ts'
import { pageOf } from './testing/talks.ts'
import { calm, give, PRICES, TO, working, workplace } from './testing/work.ts'

const issue = (more: object = {}) => ({ title: 'An issue', description: 'Own', project: null, ...more })
const HIDDEN = { importedPrivate: true }

async function scene() {
  const t = await workplace()
  return { ...t, here: t.main.sessionId, page: pageOf(t.s) }
}

async function aboutIssue() {
  const s = await office()
  await s.write('issues', 'ISS', issue())
  await oldChat(s, TO, undefined, { issueId: 'ISS' })
  const main = await asker(s)
  return { s, main, here: main.sessionId, page: pageOf(s) }
}

type Scene = Awaited<ReturnType<typeof scene>>

const revs = async ({ page, here }: Scene) => [(await page.signs(here))[0]!.rev, (await page.signs(TO))[0]!.rev] as const
const waitingLooks = async (s: Bench) => (await outboxMessages(s.platform)).filter(({ topic, delivered }) => topic === CLOSED_TOPIC && !delivered).length
const refresh = async ({ s, here }: Scene) => createTalks({ platform: s.platform, records: s.records, runs: s.runs, store: createStore(s.platform), stillGoes: async () => false, follow: async () => null }).refresh(s.me, here)

async function closing(s: Bench, run: string, look: () => Promise<void>): Promise<void> {
  const { closedRuns } = s.runs
  s.runs.closedRuns = async (...asked) => new Set([...await closedRuns(...asked), ...asked[1].filter(one => one === run)])
  await look()
  s.runs.closedRuns = closedRuns
}

test('when the text of an answer is closed, the sign on both chats moves', async () => {
  const t = await scene()
  const { copy } = await answer(t.s, t.main, PRICES, 'What does it cost?', 'SECRET-700')
  await calm(t.s)
  const { id } = await t.page.talk(t.here)
  const before = await revs(t)
  await closing(t.s, copy.id, async () => {
    const said = (await t.page.text(id)).messages.find(({ side }) => side === 'answers')
    assert.deepEqual([said?.text, said?.missing], [null, 'closed'])
    await refresh(t)
  })
  const after = await revs(t)
  assert.ok(after[0] > before[0] && after[1] > before[1])
})

test('when the reason of a failed answer is closed, the sign moves and the reason is gone', async () => {
  const t = await scene()
  const sent = question(t.s, t.main, PRICES, 'What does it cost?')
  const copy = await askRun(t.s)
  await t.s.report(copy, [{ type: 'failed', error: 'SECRET-WHY broke it.' }])
  await sent.told()
  await calm(t.s)
  assert.match((await t.page.talk(t.here)).why ?? '', /SECRET-WHY/)
  const before = await revs(t)
  await closing(t.s, copy.id, async () => {
    assert.equal((await t.page.talk(t.here)).why, null)
    await refresh(t)
  })
  assert.ok((await revs(t))[0] > before[0])
})

test('a point that the person may no longer read leaves the count as well as the words', async () => {
  const t = await scene()
  await round(t.s, t.main, TEXT, points(1, 2))
  await calm(t.s)
  const { id, openPoints } = await t.page.talk(t.here)
  const { chats } = t.s.runs
  const { closedFor } = chats
  chats.closedFor = async (_reader, runs) => new Set(runs)
  const talk = await t.page.talk(t.here)
  const text = await t.page.text(id)
  chats.closedFor = closedFor
  assert.deepEqual([openPoints, talk.openPoints, text.messages.flatMap(({ end }) => end?.points ?? [])], [2, 0, []])
})

test('an issue that becomes private moves the sign of a finished talk by itself, and again when it opens', async () => {
  const t = await aboutIssue()
  await answer(t.s, t.main, PRICES, 'What does it cost?', 'SECRET-700')
  await t.s.done(t.main)
  await calm(t.s)
  const { id } = await t.page.talk(t.here)
  const saidNow = async () => (await t.page.text(id)).messages.find(({ side }) => side === 'answers')!.text
  const steps: (readonly [number, number])[] = [await revs(t)]
  await t.s.write('issues', 'ISS', issue({ title: 'A new title' }))
  assert.equal(await waitingLooks(t.s), 0, 'only a change of who may read starts it')
  await t.s.write('issues', 'ELSE', issue())
  await t.s.write('issues', 'ELSE', issue(HIDDEN))
  assert.equal(await waitingLooks(t.s), 1)
  await calm(t.s)
  assert.deepEqual(await revs(t), steps[0], 'another issue changes nothing here')
  for (const [data, text] of [[issue(HIDDEN), null], [issue(), 'SECRET-700']] as const) {
    await t.s.write('issues', 'ISS', data)
    await calm(t.s)
    steps.push(await revs(t))
    assert.equal(await saidNow(), text)
  }
  assert.ok(steps[1]![0] > steps[0]![0] && steps[1]![1] > steps[0]![1])
  assert.ok(steps[2]![0] > steps[1]![0] && steps[2]![1] > steps[1]![1])
  const kept = await t.s.platform.db.query('select * from subagents_talks')
  assert.doesNotMatch(JSON.stringify(kept.rows), /SECRET/)
})

test('many closings at once are looked at once, after what already waits, and all of them count', async () => {
  const t = await aboutIssue()
  await answer(t.s, t.main, PRICES, 'What does it cost?', 'It costs 700.')
  await calm(t.s)
  const [before] = await revs(t)
  const { closedRuns } = t.s.runs
  let looks = 0
  let revAtWake = 0
  t.s.runs.closedRuns = (...asked) => { looks++; return closedRuns(...asked) }
  t.s.platform.outbox.on('test.waits', async () => { revAtWake = (await revs(t))[0] })
  for (const id of ['A', 'B', 'C']) await t.s.write('issues', id, issue())
  for (const id of ['A', 'ISS', 'B', 'C']) await t.s.write('issues', id, issue(HIDDEN))
  assert.equal(await waitingLooks(t.s), 4)
  await t.s.platform.db.tx(tx => t.s.platform.outbox.add(tx, 'test.waits', 'one', { accountId: t.s.me }))
  await calm(t.s)
  t.s.runs.closedRuns = closedRuns
  assert.equal(revAtWake, before, 'what waited goes before the signs')
  assert.ok((await revs(t))[0] > before)
  assert.ok(looks <= 3, `${looks} reads for 4 closings`)
})

test('work that ran in the other chat counts too', async () => {
  const t = await aboutIssue()
  await give(t.s, t.main)
  const its = await working(t.s)
  await t.s.done(its, { text: 'SECRET-700' })
  await calm(t.s)
  const before = await revs(t)
  await t.s.write('issues', 'ISS', issue(HIDDEN))
  await calm(t.s)
  const after = await revs(t)
  assert.ok(after[0] > before[0] && after[1] > before[1])
  assert.doesNotMatch(JSON.stringify([await t.page.text((await t.page.talk(t.here)).id)]), /SECRET/)
})

test('work that still waits, from a chat whose issue becomes private, is closed in the other chat too', async () => {
  const s = await office()
  await s.write('issues', 'ISS', issue())
  await oldChat(s, TO)
  const main = await asker(s, { issueId: 'ISS' })
  const t = { s, main, here: main.sessionId, page: pageOf(s) }
  await s.report(await s.main({ sessionId: TO, message: 'Its own work' }), [])
  await give(s, main, 'Write SECRET-700')
  await calm(s)
  const before = await revs(t)
  await s.write('issues', 'ISS', issue(HIDDEN))
  await calm(s)
  const after = await revs(t)
  assert.ok(after[0] > before[0] && after[1] > before[1])
  assert.doesNotMatch(JSON.stringify(await t.page.text((await t.page.talk(TO)).id)), /SECRET/)
})

test('a closing far back in a talk, and in a talk that is no longer among the newest, moves its sign and not its place', async () => {
  const t = await aboutIssue()
  await answer(t.s, t.main, PRICES, 'What does it cost?', 'It costs 700.')
  await oldChat(t.s, 'ses-other000')
  t.s.platform.clock.advance(1000)
  await answer(t.s, t.main, 'chat-other000', 'And there?', 'It costs 800.')
  await calm(t.s)
  const old = (await t.page.signs(TO))[0]!
  const runs = await repeatAsk(t.s.platform.db, 25, i => `Question ${i}`)
  await t.s.platform.db.query(`insert into subagents_asks (account_id, main_session, request_key, started_by, main_run, request_run, asked_session, talk, run_id, created_at)
    select account_id, main_session, 'old-' || i, started_by, main_run, 'run_old', 'ses-old' || i, 'ask-old' || i, run, created_at from subagents_asks, unnest($1::text[]) with ordinality again(run, i) where asked_session = 'ses-other000' order by i`, [runs])
  t.s.platform.clock.advance(1000)
  await refresh(t)
  assert.ok(!(await t.page.signs(t.here)).some(({ id }) => id === old.id))
  const listed = (await t.page.talks(t.here)).map(({ id }) => id)
  await t.s.write('issues', 'ISS', issue(HIDDEN))
  t.s.platform.clock.advance(1000)
  await calm(t.s)
  const [mine, theirs] = [(await t.page.signs(t.here)).find(({ id }) => id === old.id), (await t.page.signs(TO))[0]]
  assert.ok(mine!.rev > old.rev)
  assert.deepEqual(theirs, mine)
  assert.deepEqual((await t.page.talks(t.here)).map(({ id }) => id), listed)
})

for (const given of ['asking', 'asked'] as const) test(`after the ${given} chat is another person’s, its old owner neither sees, reads nor stops the talk in either chat`, async () => {
  const t = await scene()
  await round(t.s, t.main, TEXT, points(1))
  const sent = question(t.s, t.main, PRICES, 'What does it cost?')
  const copy = await copyOf(t.s)
  await t.s.report(copy, [{ type: 'failed', error: 'SECRET-WHY broke it.' }])
  await sent.told()
  await calm(t.s)
  const { id } = await t.page.talk(t.here)
  await givenToAnother(t.s.platform.db, given === 'asking' ? t.here : TO, 'acct_other')
  for (const chat of [t.here, TO]) {
    assert.deepEqual([await t.page.talks(chat), await t.page.stop(chat, id)], [[], 404])
    const earlier = await t.page.get<SubagentsEarlierTalks>(`chats/${chat}/talks`)
    assert.ok(earlier === 404 || (typeof earlier !== 'number' && !earlier.talks.length))
  }
  assert.equal(await t.page.get(`talks/${id}`), 404)
  await refresh(t)
  assert.deepEqual([await t.page.signs(t.here), await t.page.signs(TO)], [[], []])
})

test('two people in one workspace: the other one gets no talk and no word of it, and a document that closes takes the talk away', async () => {
  const s = await office()
  const made = await s.app.request('/api/auth/workspace', { method: 'POST', headers: s.person.headers, body: JSON.stringify({ name: 'Studio' }) })
  assert.equal(made.status, 201)
  const other = await testSignIn(s.app, s.platform)
  const members = membersFor(s.platform.db, s.me)
  await members.allowSeveral()
  await members.join(other.accountId, 'Member')
  const paper = (visibility: string) => s.write('documents', 'paper', { title: 'Paper', body: [], owner: other.accountId, visibility, draft: false, access: [] })
  await paper('Workspace')
  await s.write('teams', 'all', { name: 'All', access: 'open', members: [] })
  await s.write('issues', 'ISS', issue({ team: 'all' }))
  await oldChat(s, TO, undefined, { sources: ['paper'] })
  const main = await asker(s, { issueId: 'ISS' })
  const t = { s, main, here: main.sessionId, page: pageOf(s) }
  await round(s, main, TEXT, points(1))
  await round(s, main, 'I keep 1.', points(1))
  await s.done(main)
  await calm(s)
  const [sign] = await t.page.signs(t.here)
  assert.equal(sign?.needsYou, true)
  const headers = { ...other.headers, 'x-legan-workspace': s.me }
  for (const chat of [t.here, TO]) assert.deepEqual([await t.page.talks(chat, headers), await t.page.get(`chats/${chat}/talks`, headers), await t.page.stop(chat, sign!.id, { headers })], [[], 404, 404])
  assert.equal(await t.page.get(`talks/${sign!.id}`, headers), 404)
  const recordsFor = async (asked: Record<string, string>) => {
    const res = await s.app.request('/api/sync/snapshot', { headers: { ...asked, 'x-legan-workspace': s.me } })
    assert.equal(res.status, 200)
    return (await res.json() as { records: { collection: string; id: string }[] }).records.filter(({ collection, id }) => collection === 'agentSessions' && (id === t.here || id === TO)).length
  }
  assert.deepEqual([await recordsFor(s.person.headers), await recordsFor(other.headers)], [2, 0], 'the chat records with the signs are only for their person')
  await paper('Restricted')
  await calm(s)
  assert.deepEqual([await t.page.signs(t.here), await t.page.signs(TO), await t.page.talks(t.here), await t.page.get(`talks/${sign!.id}`)], [[], [], [], 404])
  await paper('Workspace')
  await calm(s)
  assert.equal((await t.page.signs(t.here))[0]?.id, sign!.id)
  assert.equal((await t.page.talks(t.here)).length, 1)
  const left = await s.app.request(`/api/members/${other.accountId}`, { method: 'DELETE', headers: { ...s.person.headers, 'x-legan-workspace': s.me } })
  assert.equal(left.status, 200)
  assert.equal(await waitingLooks(s), 1, 'a change of the people looks again too')
})

test('earlier talks come once each, also when a talk is added between two pages', async () => {
  const t = await scene()
  await answer(t.s, t.main, PRICES, 'What does it cost?', 'It costs 700.')
  const runs = await repeatAsk(t.s.platform.db, 51, i => `Question ${i}`)
  const add = async (from: number, count: number) => {
    await t.s.platform.db.query(`insert into subagents_asks (account_id, main_session, request_key, started_by, main_run, request_run, asked_session, talk, run_id, created_at)
      select account_id, main_session, 'old-' || i + $2, started_by, main_run, 'run_old', 'ses-old' || i + $2, 'ask-old' || i + $2, run, created_at from subagents_asks, unnest($1::text[]) with ordinality again(run, i) where asked_session = $3 order by i`, [runs.slice(from, from + count), from, TO])
  }
  await add(0, 50)
  await t.s.done(t.main)
  t.s.platform.clock.advance(1000)
  const next = await asker(t.s, { sessionId: t.here, message: 'Something else' })
  await calm(t.s)
  const page = async (before: string | null) => {
    const found = await t.page.get<SubagentsEarlierTalks>(`chats/${t.here}/talks${before === null ? '' : `?before=${before}`}`)
    assert.ok(typeof found !== 'number')
    return found
  }
  const listed = new Set((await t.page.talks(t.here)).map(({ id }) => id))
  const first = await page(null)
  await add(50, 1)
  await refresh(t)
  const seen = [...first.talks]
  for (let { before } = first; before !== null;) {
    const more = await page(before)
    seen.push(...more.talks)
    before = more.before
  }
  assert.equal(seen.length, new Set(seen.map(({ id }) => id)).size)
  assert.equal(new Set([...listed, ...seen.map(({ id }) => id)]).size, 51)
  await t.s.done(next)
})

test('beside an older server the table of talks changes nothing for it, and what it wrote is a talk later', async () => {
  const t = await scene()
  const { db } = t.s.platform
  await answer(t.s, t.main, PRICES, 'What does it cost?', 'It costs 700.')
  await calm(t.s)
  await db.query('drop table subagents_talks')
  await db.query('drop index subagents_asks_talk')
  await db.query(await readFile(new URL('./migrations/013_talks.sql', import.meta.url), 'utf8'))
  await oldChat(t.s, 'ses-other000')
  await db.query(`insert into subagents_asks (account_id, main_session, request_key, started_by, main_run, request_run, asked_session, talk, run_id, created_at)
    select account_id, main_session, 'older', started_by, main_run, request_run, 'ses-other000', 'ask-older', $1, created_at from subagents_asks limit 1`, await repeatAsk(db, 1, () => 'Written by the older server'))
  assert.equal((await t.page.talks(t.here)).length, 2, 'a talk without a sign is in the list')
  await refresh(t)
  assert.deepEqual([(await t.page.signs(t.here)).length, (await t.page.signs('ses-other000')).length], [2, 1])
})
