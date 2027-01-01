import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { FileId, RunId } from '../../platform/index.ts'
import { askRowOf } from '../runs/testing/turns.ts'
import { askedWith, mark, roundWith, sendWith, untilAsked, withFiles, withMade } from './testing/askFiles.ts'
import { FORKS, leaves, refusal } from './testing/asks.ts'
import type { Bench } from './testing/bench.ts'
import { copyOf, points } from './testing/reviews.ts'
import { pageOf } from './testing/talks.ts'
import { calm, news, newsTurn, TO } from './testing/work.ts'

const SECRET = 'SECRETWORD 700'
const GONE = /A file from an earlier round was deleted or is private now/
const MINUTE = 60_000
const ON_ITS_WAY = [['asks', null], ['answers', 'answered'], ['asks', null]]

async function waitsAway() {
  const { s, main, inputs } = await withFiles({ 'plan.md': SECRET })
  const { id: first } = (await roundWith(s, main, ['plan.md'], 'I read it.', 'ask')).copy
  const { asks } = s.runs
  const { plan } = asks
  const computer = { isAway: true }
  asks.plan = async (...asked) => (computer.isAway ? { refused: { reason: 'not_ready', text: 'The computer is away.' } } : plan(...asked))
  return { s, main, first, computer, ends: async () => {
    computer.isAway = false
    const reply = sendWith(s, main, [], 'ask', 'And the tax?').told()
    await untilAsked(s, main, 2)
    computer.isAway = true
    await s.files.remove(s.me, inputs[0]!.fileId)
    await s.poll(s.desk)
    return (await reply).text
  } }
}

const later = async (s: Bench, minutes: number) => {
  for (let i = 0; i < minutes; i++) {
    s.platform.clock.advance(MINUTE)
    await s.poll(s.desk)
    await calm(s)
  }
}

const lastEnd = async (s: Bench, id: string) => {
  const end = (await pageOf(s).text(id)).messages.at(-1)?.end
  return [end?.state, end?.why]
}

test('a round whose file from an earlier round goes while it waits is prepared again without that file, and both sides hear it', async () => {
  const { s, main, inputs } = await withFiles({ 'plan.md': SECRET, 'new.md': 'New' })
  await roundWith(s, main, ['plan.md'], points(1))
  const reply = sendWith(s, main, ['new.md'], 'review', 'Look again').told()
  await untilAsked(s, main, 2)
  await s.files.remove(s.me, inputs[0]!.fileId)
  const copy = await copyOf(s)
  assert.equal(copy.ask, 'fork')
  assert.match(copy.prompt, /The file “inputs\/new\.md”/)
  assert.match(copy.prompt, GONE)
  assert.doesNotMatch(copy.prompt, /SECRETWORD|plan\.md/)
  await s.done(copy, { text: 'Agreed' })
  const { text } = await reply
  assert.match(text, GONE)
  assert.doesNotMatch(text, /Don’t send it again/)
  assert.deepEqual((await askedWith(s, main)).map(({ tries, names }) => [tries, names]), [[1, ['inputs/plan.md']], [2, ['inputs/new.md']]])
})

test('a file that the round named itself still ends it, also when an earlier round had it', async () => {
  const { s, main, inputs } = await withFiles({ 'plan.md': SECRET })
  await roundWith(s, main, ['plan.md'], points(1))
  const reply = sendWith(s, main, ['plan.md'], 'review', 'Look again').told()
  const waiting = await untilAsked(s, main, 2)
  await s.files.remove(s.me, inputs[0]!.fileId)
  await s.poll(s.desk)
  assert.match((await reply).text, /one of the files that you sent was deleted/)
  assert.equal((await askedWith(s, main))[1]!.run, waiting)
})

test('a file from an earlier round that goes after a mark had the round prepared again still counts as one from before', async () => {
  const { s, main, made } = await withMade('mail.md', SECRET)
  await roundWith(s, main, ['mail.md'], points(1))
  const reply = sendWith(s, main, [], 'review', 'Look again').told()
  const first = await untilAsked(s, main, 2)
  await mark(s, made)
  await s.poll(s.desk)
  for (let i = 0; i < 300 && (await askedWith(s, main))[1]!.run === first; i++) await new Promise(resolve => setTimeout(resolve, 10))
  assert.deepEqual((await askedWith(s, main))[1]!.tries, 2)
  await s.files.remove(s.me, made.fileId)
  const copy = await copyOf(s)
  assert.doesNotMatch(copy.prompt, /SECRETWORD/)
  await s.done(copy, { text: 'Agreed' })
  await reply
  assert.deepEqual((await askedWith(s, main)).map(({ tries, names }) => [tries, names]), [[1, ['mail.md']], [3, []]])
})

test('a question that is prepared again while no computer is ready waits for one, keeps its tries, and is open everywhere until then', async () => {
  const { s, main, computer, ends } = await waitsAway()
  assert.match(await ends(), /has the question, but no answer yet/)
  const { run } = (await askedWith(s, main))[1]!
  assert.equal((await askRowOf(s.platform.db, run as RunId)).state, 'failed')
  const page = pageOf(s)
  const talk = await page.talk(main.sessionId)
  assert.deepEqual([talk.state, talk.mayStop, talk.why], ['waits', true, null])
  assert.deepEqual((await page.text(talk.id)).messages.map(({ side, end }) => [side, end?.state ?? null]), ON_ITS_WAY)
  assert.match(await refusal(sendWith(s, main, [], 'ask', 'One more')), /has no answer yet/)
  await s.done(main, { text: 'I wait.' })
  await later(s, 5)
  assert.deepEqual((await askedWith(s, main)).map(({ tries }) => tries), [1, 1])
  for (const told of await news(s, main)) assert.doesNotMatch(told, /couldn’t answer/)
  await s.done(await newsTurn(s, main), { text: 'I wait.' })
  computer.isAway = false
  await later(s, 1)
  const copy = await s.works(await untilAsked(s, main, 2))
  assert.notEqual(copy.id, run)
  assert.doesNotMatch(copy.prompt, /SECRETWORD/)
  await s.done(copy, { text: 'It is 19 percent.' })
  assert.match((await news(s, main)).join('\n'), /It is 19 percent\./)
  assert.deepEqual((await askedWith(s, main)).map(({ tries }) => tries), [1, 2])
})

test('a question that finds no computer for half an hour ends, and the chat hears it once', async () => {
  const { s, main, computer, ends } = await waitsAway()
  await ends()
  const { run } = (await askedWith(s, main))[1]!
  await s.done(main, { text: 'I wait.' })
  await later(s, 2)
  await s.done(await newsTurn(s, main), { text: 'I wait.' })
  await later(s, 26)
  assert.equal((await pageOf(s).talk(main.sessionId)).state, 'waits')
  computer.isAway = false
  s.platform.clock.advance(5 * MINUTE)
  await s.poll(s.desk)
  await calm(s)
  const { state, why } = await pageOf(s).talk(main.sessionId)
  assert.deepEqual([state, why], ['failed', 'No computer could take the question for 30 minutes, so it was dropped.'])
  await later(s, 3)
  assert.deepEqual((await askedWith(s, main))[1]!.run, run)
  const ended = (await news(s, main)).filter(told => /couldn’t answer/.test(told))
  assert.equal(ended.length, 1)
  assert.match(ended[0]!, /No computer could take the question for 30 minutes/)
})

test('a question that waits for a computer to be prepared again can be stopped, and then it never goes', async () => {
  const { s, main, computer, ends } = await waitsAway()
  await ends()
  const { run } = (await askedWith(s, main))[1]!
  await s.done(main, { text: 'I wait.' })
  await later(s, 2)
  await s.done(await newsTurn(s, main), { text: 'I wait.' })
  const page = pageOf(s)
  const { id } = await page.talk(main.sessionId)
  assert.equal(await page.stop(main.sessionId, id), 1)
  computer.isAway = false
  await later(s, 3)
  assert.equal((await askedWith(s, main))[1]!.run, run)
  const { state, mayStop, why } = await page.talk(main.sessionId)
  assert.deepEqual([state, mayStop, why], ['stopped', false, null])
  assert.deepEqual(await lastEnd(s, id), ['stopped', null])
  const told = (await news(s, main)).at(-1)!
  assert.match(told, /was stopped by the person before it answered/)
  assert.doesNotMatch(told, /couldn’t answer|knew from before/)
})

test('a question that waits for a computer to be prepared again is stopped with its whole chat', async () => {
  const { s, main, computer, ends } = await waitsAway()
  await ends()
  const { run } = (await askedWith(s, main))[1]!
  await s.runs.stop(s.me, main.id)
  await s.poll(s.desk)
  await s.report(main, [{ type: 'stopped' }])
  await s.subagents.stopAll(s.me, s.me, main.sessionId)
  await calm(s)
  computer.isAway = false
  await later(s, 3)
  assert.equal((await askedWith(s, main))[1]!.run, run)
  const { id, state, why } = await pageOf(s).talk(main.sessionId)
  assert.deepEqual([state, why], ['stopped', null])
  assert.deepEqual(await lastEnd(s, id), ['stopped', null])
  const next = await s.main({ sessionId: main.sessionId, message: 'Go on' })
  assert.match(next.prompt, /was stopped before it answered/)
  assert.doesNotMatch(next.prompt, /couldn’t answer|knew from before/)
})

const REFUSALS = [
  { what: 'the file that it named is deleted too', now: (s: Bench, named: FileId) => s.files.remove(s.me, named), page: 'One of its files was deleted or is private now.', chat: /one of the files that you sent was deleted/ },
  { what: 'the person wants to be asked first', now: (s: Bench) => s.settings({}, { otherChats: 'ask' }), page: 'You have to agree first, and there was no yes to this.', chat: /the person has to agree first now/ },
  { what: 'the person lets agents use only the chats they name', now: (s: Bench) => s.settings({}, { otherChats: 'named' }), page: 'Your settings let agents use only the chats that you name with @.', chat: /lets you use only the chats that they name/ },
  { what: 'the chat is deleted', now: (s: Bench) => s.write('agentSessions', TO, null), page: 'That chat was deleted.', chat: /that chat was deleted/ },
]
for (const { what, now, page: shown, chat } of REFUSALS) test(`a question that waits to be prepared again while ${what} ends with that reason, for the person and for the chat`, async () => {
  const { s, main, inputs } = await withFiles({ 'plan.md': SECRET, 'new.md': 'New' })
  await roundWith(s, main, ['plan.md'], points(1))
  const { asks } = s.runs
  const { plan } = asks
  const reply = sendWith(s, main, ['new.md'], 'review', 'Look again').told()
  await untilAsked(s, main, 2)
  asks.plan = async () => ({ refused: { reason: 'not_ready', text: 'The computer is away.' } })
  await s.files.remove(s.me, inputs[0]!.fileId)
  await s.poll(s.desk)
  await reply
  await s.done(main, { text: 'I wait.' })
  await now(s, inputs[1]!.fileId)
  asks.plan = plan
  await later(s, 2)
  const { id, state, why } = await pageOf(s).talk(main.sessionId)
  assert.deepEqual([state, why], ['failed', shown])
  assert.deepEqual(await lastEnd(s, id), ['failed', shown])
  const told = (await news(s, main)).at(-1)!
  assert.match(told, chat)
  assert.doesNotMatch(told, /knew from before/)
})

async function moving() {
  const found = await withMade('plan.md', SECRET)
  const { s, main } = found
  const other = await s.pair('Other')
  await s.poll(other, { agents: FORKS })
  await leaves(sendWith(s, main, ['plan.md'], 'ask', 'Move?'))
  const first = await untilAsked(s, main)
  return { ...found, first, moves: async () => {
    for (let i = 0; i < 6 && (await askedWith(s, main))[0]!.run === first; i++) {
      s.platform.clock.advance(20_000)
      await s.poll(other)
      await calm(s)
    }
  } }
}

test('a question with a file that moves to another computer takes the talk and its own row before the file', async () => {
  const { s, main, first, moves } = await moving()
  const { db } = s.platform
  const { tx } = db
  const all: string[][] = []
  const orderOf = new WeakMap<object, string[]>()
  db.tx = ((work, ...more) => tx.call(db, async held => {
    const its: string[] = []
    all.push(its)
    orderOf.set(held, its)
    const query = held.query.bind(held)
    held.query = ((sql: string, values?: unknown[], ...rest: unknown[]) => {
      if (sql.includes('pg_advisory_xact_lock') && String(values?.[1]).startsWith('ask-')) its.push('talk')
      if (/for update/.test(sql) && values?.includes(first)) its.push('question')
      return (query as (...asked: unknown[]) => unknown)(sql, values, ...rest)
    }) as typeof held.query
    try {
      return await work(held)
    } finally {
      held.query = query
    }
  }, ...more)) as typeof tx
  const { origins } = s.files
  s.files.origins = async (...asked) => {
    if (asked[2]?.tx) orderOf.get(asked[2].tx)?.push('file')
    return origins(...asked)
  }
  await moves()
  assert.deepEqual((await askedWith(s, main)).map(({ tries }) => tries), [2])
  const moved = all.find(its => its.includes('question') && its.includes('file'))
  assert.deepEqual([...new Set(moved)], ['talk', 'question', 'file'])
})

test('a question that changes while it is moved to another computer is not taken back before the move is sure', async () => {
  const { s, main, first, moves } = await moving()
  const { asks } = s.runs
  const { start } = asks
  let hasChanged = false
  asks.start = async (...asked) => {
    if (hasChanged) return start(...asked)
    hasChanged = true
    return null
  }
  await moves()
  assert.ok(hasChanged)
  const [row] = await askedWith(s, main)
  assert.deepEqual([row!.tries, row!.names], [2, ['plan.md']])
  assert.notEqual(row!.run, first)
  assert.equal((await askRowOf(s.platform.db, row!.run as RunId)).state, 'queued')
})
