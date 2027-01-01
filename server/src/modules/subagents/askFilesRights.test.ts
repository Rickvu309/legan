import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { FileId, RunId } from '../../platform/index.ts'
import { askRowOf, givenOf, giveResults } from '../runs/testing/turns.ts'
import type { Bench } from './testing/bench.ts'
import { createAskFiles } from './askFiles.ts'
import { askedWith, mark, sendWith, untilAsked, withFiles, withMade, type Given } from './testing/askFiles.ts'
import { asker, asksOf, leaves, refusal } from './testing/asks.ts'
import { agreeing } from './testing/consent.ts'
import { makes } from './testing/makes.ts'
import { copyOf } from './testing/reviews.ts'
import { calm, news } from './testing/work.ts'
import { studio } from './testing/studio.ts'

const PAGE = { title: 'Offer', blocks: [{ id: 'B-1', type: 'paragraph', text: 'Own' }] }
const WORDS = 'SECRETWORD 700'

async function closes(s: Bench): Promise<void> {
  await s.write('issues', 'SECRET', { title: 'Secret', importedPrivate: true, project: null })
  await s.write('documents', 'B', { ...PAGE, issue: 'SECRET' })
}

const CLOSED: Record<string, (s: Bench, file: Given) => Promise<unknown>> = {
  'whose document became private': s => closes(s),
  'whose document was deleted': s => s.write('documents', 'B', null),
  'that was deleted': (s, { fileId }) => s.files.remove(s.me, fileId),
}

async function scene(isOfPage = true) {
  const t = await withFiles({ 'offer.md': WORDS }, isOfPage ? { document: 'B' } : {})
  await t.s.write('documents', 'B', PAGE)
  return t
}

async function goneIn(s: Bench, run: string): Promise<void> {
  assert.doesNotMatch((await askRowOf(s.platform.db, run as RunId)).all, /SECRETWORD/)
}

for (const [how, close] of Object.entries(CLOSED)) {
  test(`1, before the text is read: a file ${how} refuses the message`, async () => {
    const { s, main, inputs } = await scene()
    await close(s, inputs[0]!)
    s.files.text = () => assert.fail('the text was read')
    const text = await refusal(sendWith(s, main, ['offer.md']))
    assert.match(text, /^“offer\.md” was deleted or is private now\. Nothing was sent/)
    assert.deepEqual(await askedWith(s, main), [])
  })

  test(`2, when the question is written: a file ${how} after its text was read goes to nobody`, async () => {
    const { s, main, inputs } = await scene()
    const { text } = s.files
    let reads = 0
    s.files.text = async (...asked) => {
      const found = await text(...asked)
      if (++reads === 2) await close(s, inputs[0]!)
      return found
    }
    assert.match(await refusal(sendWith(s, main, ['offer.md'])), /was deleted or is private now\. Nothing was sent/)
    assert.equal(reads, 2)
    assert.deepEqual(await askedWith(s, main), [])
  })

  test(`3, when a computer takes it: a file ${how} while the question waited ends it, and its text is gone`, async () => {
    const { s, main, inputs } = await scene()
    const reply = sendWith(s, main, ['offer.md']).told()
    const run = await untilAsked(s, main)
    await close(s, inputs[0]!)
    assert.deepEqual((await s.poll(s.desk)).filter(({ id }) => id === run), [])
    const { text } = await reply
    assert.match(text, /(?:didn’t get your question, because one of the files that you sent|gave no answer, because something in that chat, or a file that came with your question,) was deleted or is private now/)
    await goneIn(s, run)
  })
}

test('a deleted file ends a waiting question with its own reason, in the call and with the next turn', async () => {
  for (const isInCall of [true, false]) {
    const { s, main, inputs } = await scene(false)
    const sent = sendWith(s, main, ['offer.md'])
    const run = await untilAsked(s, main)
    if (!isInCall) await leaves(sent)
    await s.files.remove(s.me, inputs[0]!.fileId)
    await s.poll(s.desk)
    const why = /didn’t get (?:the|your) question, because one of the files that you sent was deleted or is private now/
    if (isInCall) assert.match((await sent.told()).text, why)
    else {
      await s.done(main)
      await calm(s)
      assert.match((await news(s, main)).join('\n'), /one of the files that you sent was deleted or is private now/)
    }
    await goneIn(s, run)
  }
})

test('a file that becomes text from someone else while the question waits: the question is prepared again, with the mark', async () => {
  const { s, main, made } = await withMade('offer.md', WORDS)
  const reply = sendWith(s, main, ['offer.md']).told()
  const first = await untilAsked(s, main)
  await mark(s, made)
  const copy = await copyOf(s)
  assert.notEqual(copy.id, first)
  assert.deepEqual([copy.mode, copy.web, copy.ask], ['outside', false, 'fork'])
  assert.match(copy.prompt, /The file “offer\.md”:\nPart of this work comes from someone else/)
  await s.done(copy, { text: 'Fine.' })
  assert.match((await reply).text, /holds text from someone else/)
  assert.deepEqual((await asksOf(s, main)).map(({ tries }) => tries), [2])
  await goneIn(s, first)
})

test('a mark that comes between the reading and the writing counts', async () => {
  const { s, main, made } = await withMade('offer.md', WORDS)
  const { text } = s.files
  let reads = 0
  s.files.text = async (...asked) => {
    const found = await text(...asked)
    if (++reads === 2) await mark(s, made)
    return found
  }
  const reply = sendWith(s, main, ['offer.md']).told()
  const copy = await copyOf(s)
  assert.deepEqual([copy.mode, reads], ['outside', 3])
  await s.done(copy, { text: 'Fine.' })
  await reply
  assert.deepEqual((await asksOf(s, main)).map(({ tries }) => tries), [1], 'the question was written once, and rightly')
})

test('an answer is closed later together with the document of a file that it was given', async () => {
  const { s, main } = await scene()
  const sent = sendWith(s, main, ['offer.md'])
  const copy = await copyOf(s)
  await leaves(sent)
  await s.done(copy, { text: WORDS })
  await closes(s)
  await s.done(main)
  assert.doesNotMatch((await news(s, main)).join('\n'), /SECRETWORD/)
})

test('in a shared workspace a file that this turn just made goes along, and a file of a chat of someone else has no name here', async () => {
  const s = await studio()
  await s.change('settings', 'computer', 'put', { agent: 'claude', models: {}, subagents: { on: true } })
  await s.chat('ses-prices00', [['How much?', 'It costs 700.']])
  const spec = await s.begin('ses-asks0000', 'Ask it')
  await makes(s as unknown as Bench, spec, 'plan.md', 'The plan', { token: s.token })
  const theirs = await s.beginTheirs('ses-theirs00', 'Mine')
  const fileId = await makes(s as unknown as Bench, theirs, 'salary.md', WORDS, { token: s.theirs })
  const ask = (file: string) => s.use(spec, 'message_chat', { messages: [{ chat: 'chat-prices00', message: 'Right?', kind: 'ask', files: [file] }] })
  for (const file of ['salary.md', fileId]) assert.match(await ask(file), /This chat has no file named/)
  const { rows } = await s.platform.db.query('select 1 from subagents_asks')
  assert.equal(rows.length, 0)
  const reply = ask('plan.md')
  for (let i = 0; i < 300; i++) {
    const copy = (await s.claim(s.token)).find(({ sessionId }) => sessionId.startsWith('ask-'))
    if (copy) {
      assert.match(copy.prompt, /The file “plan\.md”:/)
      await s.end(copy, 'All right.')
      return assert.match(await reply, /All right\./)
    }
    await new Promise(resolve => setTimeout(resolve, 10))
  }
  assert.fail('The question never came.')
})

test('the question keeps the document that an earlier turn made out of a file, so that closing it closes the answer', async () => {
  const { s, main: earlier } = await withFiles({})
  await s.write('documents', 'B', PAGE)
  const fileId = await makes(s, earlier, 'offer.md', WORDS)
  await s.done(earlier, { files: [fileId] })
  await giveResults(s.platform.db, earlier.id as RunId, [{ fileId, path: 'offer.md', document: 'B' }])
  const main = await asker(s, { sessionId: earlier.sessionId, requestId: 'later' })
  const reply = sendWith(s, main, ['offer.md']).told()
  const copy = await copyOf(s)
  await s.done(copy, { text: WORDS })
  await reply
  assert.ok((await givenOf(s.platform.db, copy.id as RunId)).includes('B'))
})

test('a yes covers no files: when the person wants to be asked again while such a question waits, it is not given', async () => {
  const t = await agreeing()
  const fileId = await makes(t.s, t.main, 'offer.md', WORDS)
  await t.write(t.main, 'ask')
  await t.press('yes')
  await t.s.done(await copyOf(t.s), { text: 'It costs 700.' })
  await t.s.settings({})
  const reply = sendWith(t.s, t.main, [fileId]).told()
  const run = await Promise.race([untilAsked(t.s, t.main, 2), reply.then(({ text }) => assert.fail(text))])
  await t.s.settings({}, { otherChats: 'ask' })
  await t.s.poll(t.s.desk)
  assert.match((await reply).text, /didn’t get your question/)
  await goneIn(t.s, run)
})

test('each look asks if this person may open the file', async () => {
  const s = await studio()
  const theirs = await s.beginTheirs('ses-theirs00', 'Mine')
  const file = { id: await makes(s as unknown as Bench, theirs, 'salary.md', WORDS, { token: s.theirs }) as FileId, name: 'salary.md' }
  const askFiles = createAskFiles({ platform: s.platform, files: s.files, records: s.records, runs: s.runs })
  const isOpenTo = async (person: typeof s.me, main: string) => (await askFiles.seen({ accountId: s.me, person, main }, [file])).open.length
  assert.deepEqual([await isOpenTo(s.member.accountId, 'ses-theirs00'), await isOpenTo(s.me, 'ses-theirs00'), await isOpenTo(s.me, 'ses-asks0000')], [1, 0, 0])
})

test('a refusal says the name that the agent wrote, and never the path of a file that is closed now', async () => {
  const { s, main, inputs } = await scene()
  const { fileId } = inputs[0]!
  const refusedNow = async (kind: 'ask' | 'review') => {
    const text = await refusal(sendWith(s, main, [fileId], kind))
    assert.ok(text.includes(`“${fileId}” was deleted or is private now. Nothing was sent.`), text)
    assert.doesNotMatch(text, /offer/)
  }
  const { text: read } = s.files
  let reads = 0
  s.files.text = async (...asked) => {
    const found = await read(...asked)
    if (++reads === 2) await closes(s)
    return found
  }
  await refusedNow('ask')
  for (const kind of ['ask', 'review'] as const) await refusedNow(kind)
  s.files.text = async () => null
  await s.write('documents', 'B', PAGE)
  await refusedNow('ask')
  assert.deepEqual(await askedWith(s, main), [])
})
