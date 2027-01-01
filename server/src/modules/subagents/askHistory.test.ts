import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { FileId, RunId } from '../../platform/index.ts'
import type { RunSpec } from '../machines/index.ts'
import { askRowOf } from '../runs/testing/turns.ts'
import { askedWith, mark, put, roundWith, sendWith, untilAsked, withFiles, withMade } from './testing/askFiles.ts'
import { asker, leaves, office, oldChat, refusal } from './testing/asks.ts'
import { PROGRAMS, type Bench } from './testing/bench.ts'
import { hands } from './testing/consent.ts'
import { makes } from './testing/makes.ts'
import { copyOf, points } from './testing/reviews.ts'
import { pageOf } from './testing/talks.ts'
import { calm, newsTurn, TO } from './testing/work.ts'

const SECRET = 'SECRETWORD 700'
const PAGE = { title: 'Offer', blocks: [{ id: 'B-1', type: 'paragraph', text: 'Own' }] }
const goesOn = (s: Bench) => oldChat(s, TO, [['A new version?', 'Yes.']])
const GONE = /A file from an earlier round was deleted or is private now/

const sixtyNewer = (s: Bench, run: string) => s.platform.db.query(`insert into subagents_asks (account_id, main_session, request_key, started_by, main_run, request_run, asked_session, talk, run_id, created_at)
  select account_id, main_session, 'key-' || i, started_by, main_run, 'request-' || i, 'ses-' || i, 'talk-' || i, 'run-' || i, created_at from subagents_asks, generate_series(1, 60) as i where run_id = $1`, [run])

for (const isFresh of [false, true]) test(`text from someone else stays marked in the next question, which goes to ${isFresh ? 'a fresh copy' : 'the same copy'}`, async () => {
  const { s, main, made } = await withMade('mail.md', SECRET)
  await mark(s, made)
  assert.doesNotMatch((await roundWith(s, main, ['mail.md'], SECRET, 'ask')).told, /SECRETWORD/)
  for (const message of ['Repeat your last answer', 'And once more']) {
    if (isFresh) await goesOn(s)
    const { copy, told } = await roundWith(s, main, [], SECRET, 'ask', message)
    assert.deepEqual([copy.ask, copy.mode, copy.web], [isFresh ? 'fork' : 'again', 'outside', false])
    assert.match(told, /holds text from someone else/)
    assert.doesNotMatch(told, /SECRETWORD/)
  }
})

test('a file that gets its mark after the answer marks the next question of that talk', async () => {
  const { s, main, made } = await withMade('mail.md', SECRET)
  assert.equal((await roundWith(s, main, ['mail.md'], 'Fine.', 'ask')).copy.mode, 'work')
  await mark(s, made)
  assert.equal((await roundWith(s, main, [], 'Fine.', 'ask', 'And now?')).copy.mode, 'outside')
})

test('a mark that comes while the next question waits has it prepared again', async () => {
  const { s, main, made } = await withMade('mail.md', SECRET)
  await roundWith(s, main, ['mail.md'], 'Fine.', 'ask')
  const reply = sendWith(s, main, [], 'ask', 'And now?').told()
  const first = await untilAsked(s, main, 2)
  await mark(s, made)
  const copy = await copyOf(s)
  assert.notEqual(copy.id, first)
  assert.equal(copy.mode, 'outside')
  await s.done(copy, { text: 'Fine.' })
  await reply
})

test('after a file is deleted the next round goes to a fresh copy without its text, its answer and its points, and both sides hear it', async () => {
  const { s, main, inputs } = await withFiles({ 'plan.md': SECRET })
  await roundWith(s, main, ['plan.md'], `${SECRET}\n\nOpen points:\n1. ${SECRET}`)
  await s.files.remove(s.me, inputs[0]!.fileId)
  const { copy, told } = await roundWith(s, main, [], 'Agreed', 'review', 'Look again')
  assert.equal(copy.ask, 'fork')
  assert.doesNotMatch(copy.prompt, /SECRETWORD|You left points open/)
  assert.match(copy.prompt, GONE)
  assert.match(told, GONE)
})

test('a plain question after a deleted file brings no answer that had it', async () => {
  const { s, main, inputs } = await withFiles({ 'plan.md': SECRET })
  await roundWith(s, main, ['plan.md'], SECRET, 'ask')
  await s.files.remove(s.me, inputs[0]!.fileId)
  const { copy } = await roundWith(s, main, [], 'Fine.', 'ask', 'And the tax?')
  assert.equal(copy.ask, 'fork')
  assert.doesNotMatch(copy.prompt, /SECRETWORD/)
})

test('points of a round without the deleted file stay', async () => {
  const { s, main, inputs } = await withFiles({ 'plan.md': 'The plan' })
  await roundWith(s, main, [], points(1))
  await roundWith(s, main, ['plan.md'], 'I read it.', 'ask', 'What is in it?')
  await s.files.remove(s.me, inputs[0]!.fileId)
  const { copy } = await roundWith(s, main, [], 'Agreed', 'review', 'Look again')
  assert.equal(copy.ask, 'fork')
  assert.match(copy.prompt, /You left points open before[^]*Point number 1/)
})

test('a file of an earlier question that is deleted while the next one waits never reaches the copy that knew it', async () => {
  const { s, main, inputs } = await withFiles({ 'plan.md': SECRET })
  await roundWith(s, main, ['plan.md'], SECRET, 'ask')
  const reply = sendWith(s, main, [], 'ask', 'And the tax?').told()
  const first = await untilAsked(s, main, 2)
  await s.files.remove(s.me, inputs[0]!.fileId)
  const copy = await copyOf(s)
  assert.notEqual(copy.id, first)
  assert.equal(copy.ask, 'fork')
  assert.doesNotMatch(copy.prompt, /SECRETWORD/)
  await s.done(copy, { text: 'Fine.' })
  await reply
})

test('a question that is prepared again still says that a file is gone', async () => {
  const { s, main, inputs } = await withFiles({ 'a.md': 'Text A', 'b.md': 'Text B' })
  await roundWith(s, main, ['a.md', 'b.md'], points(1))
  await s.files.remove(s.me, inputs[1]!.fileId)
  const reply = sendWith(s, main, [], 'review', 'Look again').told()
  const first = await copyOf(s)
  assert.match(first.prompt, GONE)
  await s.report(first, [{ type: 'failed', reason: 'not_a_copy', error: 'Gone.' }])
  const second = await copyOf(s)
  assert.match(second.prompt, GONE)
  await s.done(second, { text: 'Agreed' })
  assert.match((await reply).text, GONE)
})

test('a question with sixty newer ones is checked like every other, and one without a row goes nowhere', async () => {
  for (const isRemoved of [false, true]) {
    const { s, main, inputs } = await withFiles({ 'plan.md': SECRET })
    const sent = sendWith(s, main, ['plan.md'])
    const run = await untilAsked(s, main)
    await leaves(sent)
    if (isRemoved) await s.platform.db.query('delete from subagents_asks where run_id = $1', [run])
    else {
      await sixtyNewer(s, run)
      await s.files.remove(s.me, inputs[0]!.fileId)
    }
    assert.deepEqual((await s.poll(s.desk)).filter(({ id }) => id === run), [])
    assert.doesNotMatch((await askRowOf(s.platform.db, run as RunId)).all, /SECRETWORD/)
  }
})

test('a question with sixty newer ones and an open file still arrives', async () => {
  const { s, main } = await withFiles({ 'plan.md': SECRET })
  const reply = sendWith(s, main, ['plan.md']).told()
  const run = await untilAsked(s, main)
  await sixtyNewer(s, run)
  const copy = (await s.poll(s.desk)).find(({ id }) => id === run)
  assert.match(copy?.prompt ?? '', /SECRETWORD/)
  await s.done(copy!, { text: 'Fine.' })
  assert.match((await reply).text, /Fine\./)
})

test('a question without files that waits behind sixty newer ones is checked too', async () => {
  const { s, main } = await withFiles({})
  const sent = sendWith(s, main, [])
  const run = await untilAsked(s, main)
  await leaves(sent)
  await sixtyNewer(s, run)
  await s.settings({}, { otherChats: 'ask' })
  assert.deepEqual((await s.poll(s.desk)).filter(({ id }) => id === run), [])
})

test('files of earlier rounds need a yes as well: the next round waits, and the person sees them', async () => {
  const { s, main } = await withFiles({ 'plan.md': SECRET })
  const h = hands(s, main.sessionId)
  await roundWith(s, main, ['plan.md'], points(1))
  await s.settings({}, { otherChats: 'ask' })
  assert.match((await sendWith(s, main, [], 'review', 'Look again').told()).text, /has to agree first/)
  assert.deepEqual([await h.states(), (await askedWith(s, main)).length], [['ask open'], 1])
  assert.deepEqual((await h.open())[0]!.files?.map(file => 'name' in file && file.name), ['inputs/plan.md'])
})

test('a yes sends nothing when a file came into the review after the question', async () => {
  const { s, main } = await withFiles({ 'plan.md': SECRET })
  const h = hands(s, main.sessionId)
  await roundWith(s, main, [], points(1))
  await s.settings({}, { otherChats: 'ask' })
  assert.match((await sendWith(s, main, [], 'review', 'Look again').told()).text, /has to agree first/)
  await s.settings({})
  await s.platform.db.query('update subagents_asks set files = $1 where main_session = $2', [JSON.stringify([{ id: (await put(s, 'late.md', SECRET)).fileId, name: 'late.md' }]), main.sessionId])
  assert.equal((await h.press('yes')).state, 'gone')
  assert.equal((await askedWith(s, main)).length, 1)
})

test('a document that is deleted while a computer takes the question comes before or after, and never in between', async () => {
  const { s, main } = await withFiles({ 'offer.md': SECRET }, { document: 'B' })
  await s.write('documents', 'B', PAGE)
  const reply = sendWith(s, main, ['offer.md']).told()
  const run = await untilAsked(s, main)
  const { list } = s.records
  let isDeleted = false
  const deletions: Promise<unknown>[] = []
  s.records.list = (async (...asked: Parameters<typeof list>) => {
    const found = await list(...asked)
    if (!deletions.length && asked[1] === 'documents' && asked[2]?.fields?.join() === 'outside,source') {
      deletions.push((async () => {
        await s.write('documents', 'B', null)
        isDeleted = true
      })())
      await Promise.race([deletions[0], new Promise(resolve => setTimeout(resolve, 300))])
      assert.equal(isDeleted, false, 'the deletion waits until the question is given')
    }
    return found
  }) as typeof list
  const copy = (await s.poll(s.desk)).find(({ id }) => id === run)
  assert.ok(copy && deletions.length)
  await deletions[0]
  await s.done(copy, { text: 'Fine.' })
  await reply
})

test('a point of a round whose file is gone counts neither in the note, nor for the end of the review, nor on the page', async () => {
  for (const isGone of [true, false]) {
    const { s, main, inputs } = await withFiles({ 'plan.md': SECRET })
    await roundWith(s, main, ['plan.md'], points(1))
    if (isGone) await s.files.remove(s.me, inputs[0]!.fileId)
    const { told } = await roundWith(s, main, [], 'Open points:\n1. Something else', 'review', 'Look again')
    await calm(s)
    const { state } = await pageOf(s).talk(main.sessionId)
    if (!isGone) {
      assert.match(told, /left 1 open twice/)
      assert.equal(state, 'undecided')
      assert.match(await refusal(sendWith(s, main, [], 'review', 'And now?')), /over without agreement/)
      continue
    }
    assert.match(told, /Round 2 of 5\. Open: 1\. Change what is right/)
    assert.equal(state, 'open')
    assert.match((await roundWith(s, main, [], 'Agreed', 'review', 'And now?')).copy.prompt, /round 3 of 5[^]*1\. Something else/)
  }
})

test('a new version of a file keeps the points of the round before it', async () => {
  const { s, main } = await withFiles({ 'plan.md': 'The plan' })
  await roundWith(s, main, ['plan.md'], points(1))
  await makes(s, main, 'inputs/plan.md', 'A better plan')
  assert.match((await roundWith(s, main, ['plan.md'], points(1), 'review', 'Look again')).told, /left 1 open twice/)
})

test('a review that ended stays over when its file is deleted afterwards', async () => {
  const { s, main, inputs } = await withFiles({ 'plan.md': 'The plan' })
  for (const message of ['Look', 'Look again']) await roundWith(s, main, ['plan.md'], points(1), 'review', message)
  await s.files.remove(s.me, inputs[0]!.fileId)
  assert.match(await refusal(sendWith(s, main, [], 'review', 'And now?')), /over without agreement/)
})

test('a question with sixty newer ones is prepared again after a mark, like every other', async () => {
  const { s, main, made } = await withMade('mail.md', SECRET)
  const reply = sendWith(s, main, ['mail.md']).told()
  const run = await untilAsked(s, main)
  await sixtyNewer(s, run)
  await mark(s, made)
  const copy = await copyOf(s)
  assert.notEqual(copy.id, run)
  assert.equal(copy.mode, 'outside')
  await s.done(copy, { text: 'Fine.' })
  await reply
  assert.equal((await askedWith(s, main))[0]?.tries, 2)
})

test('a file that gets its mark after the copy took it: the answer follows the next turn of the main chat, which keeps the web with a file that it made, and not with a page', async () => {
  for (const isOfPage of [false, true]) {
    const s = await office()
    await oldChat(s, TO)
    await s.write('documents', 'B', PAGE)
    const page = isOfPage ? [await put(s, 'mail.md', SECRET, 'B')] : []
    const main = await asker(s, { inputs: page })
    const made = page[0] ?? { fileId: await makes(s, main, 'mail.md', SECRET) as FileId, path: 'mail.md' }
    const reply = sendWith(s, main, ['mail.md']).told()
    const copy = await copyOf(s)
    await (isOfPage ? s.write('documents', 'B', { ...PAGE, outside: true }) : mark(s, made))
    await s.done(copy, { text: SECRET })
    const { text } = await reply
    await s.done(main)
    assert.equal(main.web, true)
    if (isOfPage) {
      assert.match(text, /holds text from someone else, and this turn may use the web/)
      assert.doesNotMatch(text, /SECRETWORD/)
      const wake = await newsTurn(s, main)
      assert.match(wake.prompt, /SECRETWORD/)
      assert.equal(wake.web, false)
      continue
    }
    assert.match(text, /SECRETWORD/)
    const next = await s.runs.start(s.me, { sessionId: main.sessionId, requestId: 'next', message: 'Go on', startedBy: s.me })
    assert.deepEqual([next.mode, next.web], ['work', true])
  }
})

function atFirstPlan(s: Bench, act: () => Promise<unknown>): Promise<void> {
  const { plan } = s.runs.asks
  const isOver = Promise.withResolvers<void>()
  let plans = 0
  s.runs.asks.plan = async (...asked) => {
    if (++plans === 1) await act().then(() => isOver.resolve(), isOver.reject)
    return plan(...asked)
  }
  return isOver.promise
}

async function afterFirstPlan(s: Bench, main: RunSpec, act: () => Promise<unknown>): Promise<RunSpec> {
  const isOver = atFirstPlan(s, act)
  const reply = sendWith(s, main, [], 'ask', 'And now?').told()
  await isOver
  const copy = await copyOf(s)
  await s.done(copy, { text: 'Fine.' })
  await reply
  return copy
}

test('a question that is answered while another one is prepared counts for that one', async () => {
  const { s, main, made } = await withMade('mail.md', SECRET)
  await mark(s, made)
  const copy = await afterFirstPlan(s, main, () => roundWith(s, main, ['mail.md'], SECRET, 'ask', 'What does it say?'))
  assert.equal(copy.mode, 'outside')
})

test('a mark on an earlier file that comes while the next question is prepared counts before it is written', async () => {
  const { s, main, made } = await withMade('mail.md', SECRET)
  await roundWith(s, main, ['mail.md'], 'Fine.', 'ask')
  assert.equal((await afterFirstPlan(s, main, () => mark(s, made))).mode, 'outside')
  assert.equal((await askedWith(s, main))[1]?.tries, 1)
})

test('a yes in a talk with earlier files takes its locks in one order, and the person can put that file into an issue at the same moment', async () => {
  const { s, main, made } = await withMade('plan.md', SECRET)
  const h = hands(s, main.sessionId)
  await roundWith(s, main, ['plan.md'], 'I read it.', 'ask')
  await s.settings({}, { otherChats: 'ask' })
  await sendWith(s, main, [], 'ask', 'And now?').told()
  const { db } = s.platform
  const { tx } = db
  const order: string[][] = []
  const orderOf = new WeakMap<object, string[]>()
  db.tx = ((work, ...more) => tx.call(db, async held => {
    const its: string[] = []
    order.push(its)
    orderOf.set(held, its)
    const query = held.query.bind(held)
    held.query = ((sql: string, values?: unknown[], ...rest: unknown[]) => {
      if (sql.includes('pg_advisory_xact_lock')) its.push(sql.includes("'workspace:'") ? 'workspace' : sql.includes("'subagents:' ||") ? 'main chat' : String(values?.[1]).startsWith('ask-') ? 'talk' : 'other')
      return (query as (...all: unknown[]) => unknown)(sql, values, ...rest)
    }) as typeof held.query
    try {
      return await work(held)
    } finally {
      held.query = query
    }
  }, ...more)) as typeof tx
  const { origins } = s.files
  const edits: Promise<unknown>[] = []
  let looks = 0
  s.files.origins = async (...asked) => {
    const found = await origins(...asked)
    if (asked[2]?.tx) orderOf.get(asked[2].tx)?.push('file')
    if (asked[2]?.tx && ++looks === 2) {
      edits.push(s.write('issues', 'I1', { title: 'Offer', project: null, files: [{ fileId: made.fileId, name: 'plan.md' }] }))
      const isWritten = await Promise.race([edits[0]!.then(() => true), new Promise<boolean>(resolve => setTimeout(resolve, 300, false))])
      assert.equal(isWritten, false, 'the edit waits until the question is sent')
    }
    return found
  }
  assert.equal((await h.press('yes')).state, 'sent')
  assert.equal(edits.length, 1)
  await edits[0]
  const sent = order.find(its => its.includes('talk') && its.includes('file'))
  assert.deepEqual([...new Set(sent)].filter(one => one !== 'other'), ['main chat', 'talk', 'workspace', 'file'])
  assert.equal((await askedWith(s, main)).length, 2)
})

test('an earlier file that is deleted while the second try of the next question waits stays out of the third', async () => {
  const { s, main, inputs } = await withFiles({ 'plan.md': SECRET })
  await roundWith(s, main, ['plan.md'], SECRET, 'ask')
  const reply = sendWith(s, main, [], 'ask', 'And the tax?').told()
  const first = await copyOf(s)
  await s.report(first, [{ type: 'failed', reason: 'not_a_copy', error: 'Gone.' }])
  let run = first.id as string
  for (let i = 0; i < 300 && run === first.id; i++) {
    run = await untilAsked(s, main, 2)
    await new Promise(resolve => setTimeout(resolve, 10))
  }
  assert.notEqual(run, first.id)
  await s.files.remove(s.me, inputs[0]!.fileId)
  const copy = await copyOf(s)
  assert.notEqual(copy.id, run)
  assert.doesNotMatch(copy.prompt, /SECRETWORD/)
  await s.done(copy, { text: 'Fine.' })
  await reply
})

test('a question on the saved messages is prepared again when an earlier file goes', async () => {
  const { s, main, inputs } = await withFiles({ 'plan.md': SECRET })
  await roundWith(s, main, ['plan.md'], SECRET, 'ask')
  await s.poll(s.desk, { agents: PROGRAMS })
  const reply = sendWith(s, main, [], 'ask', 'And the tax?').told()
  const first = await untilAsked(s, main, 2)
  assert.equal((await s.runs.asks.read(s.platform.db, s.me, [first as RunId])).get(first as RunId)?.way, 'saved')
  await s.files.remove(s.me, inputs[0]!.fileId)
  const copy = await copyOf(s)
  assert.notEqual(copy.id, first)
  assert.doesNotMatch(copy.prompt, /SECRETWORD/)
  await s.done(copy, { text: 'Fine.' })
  assert.match((await reply).text, /Fine\./)
})

test('a review keeps its open points and its count over six plain questions', async () => {
  const { s, main } = await withFiles({ 'plan.md': 'The plan' })
  await roundWith(s, main, ['plan.md'], points(1))
  for (let i = 0; i < 6; i++) await roundWith(s, main, [], 'Fine.', 'ask', `Question ${i}`)
  const { copy } = await roundWith(s, main, [], 'Agreed', 'review', 'Look again')
  assert.match(copy.prompt, /round 2 of[^]*Point number 1/)
})
