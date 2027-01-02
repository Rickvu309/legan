import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { HttpError } from '../../platform/index.ts'
import type { RunSpec } from '../machines/index.ts'
import { STORED_DAYS } from './limits.ts'
import { deleteOldText } from './retention.ts'
import { an, settleAll, texts } from './testing/chatting.ts'
import { BOT_TOKEN, linkBot, postUpdate, privateMessage, runner, setup, signIn } from './testing/support.ts'

const THEIRS = 'Dear team, please send the lease back by Friday.'
const FORWARDED = { forward_origin: { type: 'hidden_user', sender_user_name: 'Mara', date: 1 } }
const FILE = { document: { file_id: 'F1', file_unique_id: 'U1', file_name: 'lease.txt', file_size: 12 } }
const QUESTION = 'Legan saved this as ISS-1 (Dear team, please send the lease back by Friday) and has not started work, because your message does not say what to do. What should Legan do with it?'
const all = [{ type: 'blockquote', offset: 0, length: THEIRS.length }]

const ASKS = /What should Legan do with it\?/

async function writing(t: TestContext, on = false) {
  const s = await setup(t, on ? { thread: 'on' } : {})
  const { accountId } = await signIn(s, 'an@khachhang.vn')
  await linkBot(s, accountId, an)
  const computer = await runner(s, accountId)
  await computer.claim()
  await settleAll(s)
  s.telegramCalls.length = 0
  let date = 1797400000
  const later = (seconds = 60) => {
    date += seconds
  }
  const post = async (fields: Record<string, unknown>) => {
    await postUpdate(s, privateMessage(an, { date, ...fields }))
  }
  const settle = async () => {
    await settleAll(s)
    s.platform.clock.advance(2100)
    await settleAll(s)
    const said = texts(s)
    s.telegramCalls.length = 0
    return said
  }
  const write = async (fields: Record<string, unknown>) => {
    await post(fields)
    return settle()
  }
  const items = async () => (await s.records.list(accountId, 'issues')).map(issue => issue.id)
  const answered = async (taken?: RunSpec) => {
    const run = taken ?? (await computer.claim())[0]
    assert.ok(run)
    await computer.finish(run, 'Done.')
    await settle()
    return run
  }
  const answeredNextLook = async (isSure = true) => {
    const [taken] = await computer.claim()
    if (isSure) assert.equal(taken, undefined, 'the item got the forward while the turn waited')
    const run = await answered(taken)
    assert.deepEqual([run.mode, run.web], ['outside', false])
    return run
  }
  const noted = async () => (await s.records.list<string>(accountId, 'activity')).filter(entry => entry.data?.['kind'] === 'comment').map(entry => entry.data?.['text'])
  const about = async (id: string) => (await s.records.list<string>(accountId, 'issues')).find(issue => issue.id === id)?.data
  const asksFor = async (question: string) => {
    await write({ text: 'Write a memo' })
    const [run] = await computer.claim()
    assert.ok(run)
    await computer.ask(run, question)
    await settle()
    await s.handle.recordSent(accountId, { channel: 'telegram', workItemId: 'ISS-1', botId: Number(BOT_TOKEN.split(':')[0]), chatId: an.id, telegramMessageId: 9001 })
    later()
    return run
  }
  return { s, accountId, computer, post, write, settle, later, items, answered, answeredNextLook, noted, about, asksFor }
}

const BARE: Record<string, Record<string, unknown>> = {
  'forwarded text': { text: THEIRS, ...FORWARDED },
  'a forwarded file with its own caption': { caption: THEIRS, ...FILE, ...FORWARDED },
  'text that is all a quote': { text: THEIRS, entities: all },
  'a file whose caption is all a quote': { caption: THEIRS, caption_entities: all, ...FILE },
}

for (const [what, fields] of Object.entries(BARE)) {
  test(`${what}, with no words from the person, becomes an item, starts no run, and Legan asks what to do`, async t => {
    const c = await writing(t)
    const said = await c.write(fields)
    assert.deepEqual(await c.items(), ['ISS-1'])
    assert.deepEqual(await c.computer.claim(), [])
    assert.equal(said.length, 1)
    assert.ok(said[0]?.startsWith(QUESTION), said[0])
  })

  test(`the answer to that question, typed without Reply, starts one run with ${what}`, async t => {
    const c = await writing(t)
    await c.write(fields)
    c.later()
    await c.write({ text: 'Summarise it' })
    assert.deepEqual(await c.items(), ['ISS-1'])
    const run = await c.answered()
    assert.match(run.prompt, /send the lease back by Friday/)
    assert.match(run.prompt, /Summarise it$/)
    assert.equal(run.inputs.length, 'document' in fields ? 1 : 0)
    c.later()
    await c.write({ text: 'Write a memo on VAT' })
    assert.deepEqual(await c.items(), ['ISS-1', 'ISS-2'], 'once answered, the next request is new')
  })
}

test('a quote with words of the person starts work', async t => {
  const c = await writing(t)
  await c.write({ text: `${THEIRS}\nSummarise it`, entities: all })
  assert.match((await c.answered()).prompt, /Summarise it/)
  c.later()
  await c.write({ text: 'Is this right?', quote: { text: THEIRS, position: 0 }, external_reply: {} })
  assert.match((await c.answered()).prompt, /Is this right\?/)
})

test('a file with no caption that is not a forward starts work, as before, also while a question is open', async t => {
  const c = await writing(t)
  await c.write({ text: THEIRS, ...FORWARDED })
  c.later()
  await c.write(FILE)
  assert.deepEqual(await c.items(), ['ISS-1', 'ISS-2'])
  assert.equal((await c.answered()).inputs.length, 1)
})

test('a forward and then the comment sent with it make one item and one run with both', async t => {
  const c = await writing(t)
  await c.write({ caption: THEIRS, ...FILE, ...FORWARDED })
  c.later(1)
  await c.write({ text: 'Summarise it' })
  assert.deepEqual(await c.items(), ['ISS-1'])
  const run = await c.answered()
  assert.match(run.prompt, /Summarise it$/)
  assert.equal(run.inputs.length, 1)
  assert.deepEqual(await c.computer.claim(), [])
})

test('a forward and its comment that both wait to be read are one run, and Legan does not ask', async t => {
  const c = await writing(t)
  await c.post({ text: THEIRS, ...FORWARDED })
  await c.post({ text: 'Summarise it' })
  const said = await c.settle()
  assert.deepEqual(await c.items(), ['ISS-1'])
  assert.ok(said.every(text => !text.includes('What should Legan do')), said.join('\n'))
  assert.match((await c.answered()).prompt, /Summarise it$/)
})

for (const ended of [false, true]) {
  test(`a comment whose run has ${ended ? 'ended' : 'started'} takes the forward sent with it into the same item, and Legan does not ask`, async t => {
    const c = await writing(t)
    await c.write({ text: 'Summarise this' })
    if (ended) await c.answered()
    const said = await c.write({ text: THEIRS, ...FORWARDED })
    assert.ok(said.every(text => !text.includes('What should Legan do')), said.join('\n'))
    if (!ended) assert.match((await c.answeredNextLook()).prompt, /Summarise this/)
    assert.deepEqual(await c.items(), ['ISS-1'])
    assert.match((await c.answered()).prompt, /send the lease back by Friday/)
  })
}

test('forwards sent in one go make one item and one question', async t => {
  const c = await writing(t)
  assert.equal((await c.write({ text: THEIRS, ...FORWARDED })).length, 1)
  assert.deepEqual(await c.write({ text: 'And the deposit too.', ...FORWARDED }), [])
  assert.deepEqual(await c.items(), ['ISS-1'])
  assert.deepEqual(await c.computer.claim(), [])
  c.later()
  await c.write({ text: 'Draft an answer' })
  assert.match((await c.answered()).prompt, /And the deposit too\.[\s\S]*Draft an answer$/)
})

test('a forward while work waits for an answer stays on the item, Legan asks, and the open question stays open', async t => {
  const c = await writing(t)
  await c.write({ text: 'Write a memo' })
  const [run] = await c.computer.claim()
  assert.ok(run)
  await c.computer.ask(run, 'Which year?')
  await c.settle()
  c.later()
  const said = await c.write({ text: THEIRS, ...FORWARDED })
  assert.match(said.join('\n'), /^Legan added this to ISS-1 .* What should Legan do with it\?/)
  assert.deepEqual(await c.noted(), [THEIRS])
  assert.equal((await c.s.runs.get(c.accountId, run.id))?.state, 'waiting_input')
  assert.deepEqual(await c.computer.claim(), [])
})

test('an album asks only when every part is a forward: a typed caption starts work', async t => {
  const c = await writing(t)
  const part = async (n: number, fields: Record<string, unknown>, album: string) => c.post({ message_id: n, media_group_id: album, document: { ...FILE.document, file_id: `F${n}`, file_unique_id: `U${n}` }, ...fields })
  await part(1, { caption: THEIRS, ...FORWARDED }, 'theirs')
  await part(2, FORWARDED, 'theirs')
  c.s.platform.clock.advance(2100)
  assert.match((await c.settle()).join('\n'), /What should Legan do with it\?/)
  assert.deepEqual(await c.computer.claim(), [])
  c.later()
  await part(3, FORWARDED, 'mixed')
  await part(4, { caption: 'Compare these' }, 'mixed')
  c.s.platform.clock.advance(2100)
  await c.settle()
  const run = await c.answered()
  assert.match(run.prompt, /Compare these/)
  assert.ok(run.inputs.length >= 2)
})

for (const first of ['comment', 'forward'] as const) for (const how of ['at the same moment', 'one after the other'] as const) {
  test(`a forward and its comment taken ${how}, ${first} first, share one item and its work`, async t => {
    const c = await writing(t)
    const next = c.s.handle.processNext
    const lastTwo = async () => (await c.s.platform.db.query<{ status: string; item: string | null; what: string }>("select status, work_item_id as item, case when payload->>'bare' = 'true' then 'forward' else 'comment' end as what from channels_inbound where account_id = $1 order by seq desc limit 2", [c.accountId])).rows
    for (let n = 1; n <= 6; n++) {
      const both = [{ text: 'Summarise it' }, { text: THEIRS, ...FORWARDED }]
      for (const fields of first === 'comment' ? both : both.toReversed()) await c.post({ message_id: n * 10, ...fields })
      const taken = how === 'at the same moment' ? await Promise.all([next(), next()]) : [await next(), await next()]
      const waiting = (await lastTwo()).filter(one => one.status === 'accepted').map(one => one.what)
      const commentWaits = first === 'forward' && (how === 'one after the other' || taken.includes(false))
      assert.deepEqual([taken.filter(Boolean).length, waiting], commentWaits ? [1, ['comment']] : [2, []])
      if (commentWaits) {
        c.s.platform.clock.advance(2100)
        assert.equal(await next(), true, 'the next look takes the comment after the two-second wait')
      }
      const said = (await c.settle()).join('\n')
      assert.doesNotMatch(said, /What should Legan do/)
      assert.equal((await c.items()).length, n)
      assert.deepEqual((await lastTwo()).map(({ status, item }) => [status, item]), [['processed', `ISS-${n}`], ['processed', `ISS-${n}`]])
      const prompts = [(await (first === 'forward' && how === 'one after the other' ? c.answered() : c.answeredNextLook(how === 'one after the other'))).prompt]
      for (const more of await c.computer.claim()) {
        prompts.push(more.prompt)
        await c.computer.finish(more, 'Done.')
      }
      await c.settle()
      assert.match(prompts.join('\n'), /Summarise it/)
      assert.match(prompts.join('\n'), /send the lease back by Friday/)
      c.later()
    }
  })
}

const MARA = { text: 'The letter from Mara', ...FORWARDED }
const VIA = { via_bot: { id: 5, is_bot: true, username: 'x' } }
const BINH = { text: 'The letter from Binh', ...FORWARDED }

for (const how of ['comment first, one by one', 'comment first, both waiting', 'forward first, both waiting', 'one server each']) {
  test(`a comment sent with a forward belongs to it and never to an older question: ${how}`, async t => {
    const c = await writing(t)
    await c.write(MARA)
    c.later(900)
    const both = [{ text: 'Summarise this' }, BINH]
    if (how === 'comment first, one by one') {
      await c.post(both[0] ?? {})
      await settleAll(c.s)
      c.s.platform.clock.advance(1000)
      await c.post(BINH)
    } else for (const fields of how.startsWith('forward') ? both.toReversed() : both) await c.post(fields)
    if (how === 'one server each') {
      c.s.platform.clock.advance(2100)
      assert.deepEqual(await Promise.all([c.s.handle.processNext(), c.s.handle.processNext()]), [true, true])
    }
    assert.doesNotMatch((await c.settle()).join('\n'), ASKS)
    assert.deepEqual(await c.items(), ['ISS-1', 'ISS-2'])
    const prompts = [(await (how === 'forward first, both waiting' ? c.answered() : c.answeredNextLook(how !== 'one server each'))).prompt]
    for (const more of await c.computer.claim()) prompts.push(more.prompt)
    assert.match(prompts.join('\n'), /Summarise this/)
    assert.match(prompts.join('\n'), /The letter from Binh/)
    assert.doesNotMatch(prompts.join('\n'), /Mara/)
  })
}

test('typed text waits two seconds only while a question about a forward is open, and nothing else waits', async t => {
  const c = await writing(t)
  const at = async (fields: Record<string, unknown>) => {
    c.later()
    await c.post(fields)
    return c.s.handle.processNext()
  }
  assert.equal(await at({ text: 'Write a memo' }), true, 'no question is open')
  await c.settle()
  await c.answered()
  await c.write({ text: '/new' })
  await c.write(MARA)
  assert.equal(await at(FILE), true, 'a file')
  assert.equal(await at(BINH), true, 'another forward')
  assert.equal(await at({ text: '/new Make a plan' }), true, 'new work')
  assert.equal(await at({ text: 'Summarise it' }), false, 'text that may be the answer')
  c.s.platform.clock.advance(2100)
  assert.equal(await c.s.handle.processNext(), true)
})

test('an open question about a forward takes typed text for a day, and later only a reply', async t => {
  const c = await writing(t)
  await c.write(MARA)
  await c.s.handle.recordSent(c.accountId, { channel: 'telegram', workItemId: 'ISS-1', botId: Number(BOT_TOKEN.split(':')[0]), chatId: an.id, telegramMessageId: 9001 })
  c.s.platform.clock.advance(24 * 60 * 60_000 + 1000)
  c.later(86_401)
  await c.post({ text: 'Write a memo on VAT' })
  assert.equal(await c.s.handle.processNext(), true, 'it does not wait either')
  await c.settle()
  assert.deepEqual(await c.items(), ['ISS-1', 'ISS-2'])
  await c.answered()
  c.later()
  await c.write({ text: 'Summarise it', reply_to_message: { message_id: 9001, from: { id: 1, is_bot: true } } })
  assert.deepEqual(await c.items(), ['ISS-1', 'ISS-2'])
  assert.match((await c.answered()).prompt, /The letter from Mara[\s\S]*Summarise it$/)
})

test('typed text is work of its own when the open question is about a forward whose text was cleaned up', async t => {
  const c = await writing(t)
  assert.match((await c.write(MARA)).join('\n'), ASKS)
  c.s.platform.clock.advance((STORED_DAYS + 1) * 24 * 60 * 60_000)
  await deleteOldText(c.s.platform)
  assert.equal((await c.s.platform.db.query("select 1 from channels_inbound where waits_for = 'ISS-1' and payload->>'bare' = 'true' and payload - 'bare' = '{}'")).rowCount, 1)
  c.later((STORED_DAYS + 1) * 86_400)
  await c.write({ text: 'Book the flights' })
  assert.deepEqual(await c.items(), ['ISS-1', 'ISS-2'])
  const run = await c.answered()
  assert.match(run.prompt, /Book the flights$/)
  assert.doesNotMatch(run.prompt, /Mara/)
})

for (const on of [false, true]) {
  test(`quoted text counts as text from someone else, with the conversation ${on ? 'on' : 'off'}`, async t => {
    const c = await writing(t, on)
    assert.match((await c.write({ text: THEIRS, entities: all })).join('\n'), ASKS)
    assert.equal((await c.about('ISS-1'))?.['outside'], true)
    assert.deepEqual(await c.computer.claim(), [])
    c.later()
    await c.write({ text: `/new ${THEIRS}\nSummarise it`, entities: [{ type: 'bot_command', offset: 0, length: 4 }, { type: 'blockquote', offset: 5, length: THEIRS.length }] })
    assert.equal((await c.about('ISS-2'))?.['outside'], true)
    const run = await c.answered()
    assert.deepEqual([run.mode, run.web], ['outside', false])
    assert.match(run.prompt, /Summarise it/)
  })
}

test('quoted text counts as text from someone else after the answer to its question too', async t => {
  const c = await writing(t)
  await c.write({ text: THEIRS, entities: all })
  c.later()
  await c.write({ text: 'Summarise it' })
  const run = await c.answered()
  assert.deepEqual([run.mode, run.web], ['outside', false])
})

test('plain text after /new still starts new work', async t => {
  const c = await writing(t)
  await c.write(MARA)
  c.later()
  await c.write({ text: '/new Write a memo', entities: [{ type: 'bot_command', offset: 0, length: 4 }] })
  assert.deepEqual(await c.items(), ['ISS-1', 'ISS-2'])
  const run = await c.answered()
  assert.deepEqual([run.mode, run.web], ['work', true])
})

test('a forward that is read after the question about its sibling was answered gets its own question', async t => {
  const c = await writing(t)
  await c.write(MARA)
  c.later(100)
  await c.write({ text: 'Summarise it' })
  await c.answered()
  c.later(-99)
  assert.match((await c.write(BINH)).join('\n'), ASKS)
  assert.deepEqual(await c.items(), ['ISS-1'])
  assert.deepEqual(await c.computer.claim(), [])
  c.later(200)
  await c.write({ text: 'Compare both' })
  assert.match((await c.answered()).prompt, /The letter from Binh[\s\S]*Compare both$/)
})

test('a forward that is read after the answer to its sibling came in, before the work began, rides along quietly or gets a question', async t => {
  const c = await writing(t)
  await c.post(MARA)
  await c.s.handle.processNext()
  c.later(100)
  await c.write({ text: 'Summarise it' })
  c.later(-99)
  const said = (await c.write(BINH)).join('\n')
  const first = await c.answered()
  const more = await c.computer.claim()
  assert.ok(ASKS.test(said) || [first, ...more].some(run => run.prompt.includes('The letter from Binh')), said)
})

test('a forwarded file whose first download failed is read later and still gets its question', async t => {
  const c = await writing(t)
  c.s.telegramAnswer.next = () => ({ status: 500, body: { ok: false } })
  await c.post({ caption: THEIRS, ...FILE, ...FORWARDED })
  await c.s.handle.processNext()
  assert.equal(c.s.telegramAnswer.next, null, 'the download failed')
  assert.deepEqual(await c.items(), [])
  assert.match((await c.write(MARA)).join('\n'), ASKS)
  c.later(100)
  await c.write({ text: 'Summarise it' })
  assert.equal((await c.answered()).inputs.length, 0)
  c.s.platform.clock.advance(61_000)
  assert.match((await c.settle()).join('\n'), ASKS)
  const { rows } = await c.s.platform.db.query<{ open: string }>("select count(*) as open from channels_inbound where status = 'accepted'")
  assert.equal(Number(rows[0]?.open), 0)
})

for (const quote of [false, true]) {
  test(`a file sent as a reply to Legan's question answers it, ${quote ? 'also when it quotes the question' : 'without a caption'}`, async t => {
    const c = await writing(t)
    const run = await c.asksFor('Which lease?')
    const said = await c.write({ ...FILE, reply_to_message: { message_id: 9001, from: { id: 1, is_bot: true } }, ...(quote && { quote: { text: 'Which lease?', position: 0 } }) })
    assert.doesNotMatch(said.join('\n'), ASKS)
    const next = await c.answered()
    assert.match(next.prompt, /You: Which lease\?\n\nSee the attached files\.$/)
    assert.equal((await c.s.runs.get(c.accountId, next.id))?.sessionId, (await c.s.runs.get(c.accountId, run.id))?.sessionId)
    assert.deepEqual(await c.items(), ['ISS-1'])
  })
}

test('text sent through another bot does not answer an open question', async t => {
  const c = await writing(t)
  await c.write(MARA)
  c.later()
  await c.write({ text: 'Written by a bot', via_bot: { id: 5, is_bot: true, username: 'x' } })
  assert.deepEqual(await c.items(), ['ISS-1', 'ISS-2'])
  assert.doesNotMatch((await c.answered()).prompt, /Mara/)
})

test('a forwarded message that was first sent through a bot is kept as forwarded text', async t => {
  const c = await writing(t)
  await c.write(MARA)
  c.later(900)
  await c.post({ text: 'Summarise this' })
  await c.post({ ...BINH, ...VIA })
  await c.settle()
  assert.deepEqual(await c.items(), ['ISS-1', 'ISS-2'])
  const prompts = [(await c.answeredNextLook()).prompt, ...(await c.computer.claim()).map(run => run.prompt)].join('\n')
  assert.match(prompts, /The letter from Binh/)
  assert.doesNotMatch(prompts, /Mara/)
})

for (const first of ['forward', 'text'] as const) {
  test(`text the person did not write is not the comment on a forward sent with it, the ${first} first`, async t => {
    const c = await writing(t)
    const both = [MARA, { text: 'Written by a bot', ...VIA }]
    for (const fields of first === 'forward' ? both : both.toReversed()) await c.post(fields)
    assert.match((await c.settle()).join('\n'), ASKS)
    const run = await c.answered()
    assert.deepEqual([run.mode, run.web], ['outside', false])
    assert.doesNotMatch(run.prompt, /Mara/)
  })
}

test('a forward sent with /new and text goes with that work or gets its question', async t => {
  const c = await writing(t)
  await c.post(MARA)
  await c.post({ text: '/new Summarise this', entities: [{ type: 'bot_command', offset: 0, length: 4 }] })
  assert.match((await c.settle()).join('\n'), ASKS)
})

test('after a comment that could not be read, sending it again starts the work with the forward', async t => {
  const c = await writing(t)
  await c.post(MARA)
  await c.post({ text: 'Summarise it' })
  await c.s.handle.processNext()
  await c.s.platform.db.query("update channels_inbound set attempts = 5 where status = 'accepted'")
  assert.match((await c.settle()).join('\n'), /send it again/i)
  assert.deepEqual(await c.computer.claim(), [])
  c.later()
  await c.write({ text: 'Summarise it' })
  assert.deepEqual(await c.items(), ['ISS-1'])
  assert.match((await c.answered()).prompt, /The letter from Mara[\s\S]*Summarise it$/)
})

test('a command sent with a forward is no comment: the forward gets its question', async t => {
  const c = await writing(t, true)
  await c.post(MARA)
  await c.post({ text: '/now' })
  assert.match((await c.settle()).join('\n'), ASKS)
})

test('a forward read a second time does not take its own item for a sibling', async t => {
  const c = await writing(t)
  await c.write(MARA)
  await c.s.platform.db.query("update channels_inbound set status = 'accepted', claim_token = null, claimed_until = null, attempts = 1, work_item_id = null, waits_for = null where payload->>'bare' = 'true'")
  await c.settle()
  assert.deepEqual(await c.items(), ['ISS-1'])
  const { rows } = await c.s.platform.db.query<{ created: string }>("select outcome->>'created' as created from channels_inbound where payload->>'bare' = 'true'")
  assert.deepEqual(rows, [{ created: 'true' }])
})

test('a comment whose forward was deleted meanwhile makes its own item', async t => {
  const c = await writing(t)
  await c.write(MARA)
  const [result] = await c.s.records.mutate(c.accountId, 'browser', [
    { mutationId: 'later', op: 'put', collection: 'issues', id: 'ISS-2', data: { title: 'Typed here', team: null, status: 'todo', priority: 'none', assignee: null, creator: null, labels: [] } },
    { mutationId: 'gone', op: 'delete', collection: 'issues', id: 'ISS-1' },
  ])
  assert.equal(result?.status, 'applied')
  await c.write({ text: 'Summarise it' })
  assert.deepEqual(await c.items(), ['ISS-2', 'ISS-3'])
  assert.match((await c.answered()).prompt, /Summarise it/)
})

test('a forward that is placed before the comment that came first goes into its run, and leaves nothing waiting', async t => {
  const c = await writing(t)
  await c.post({ text: 'Summarise it' })
  await c.post({ caption: THEIRS, ...FILE, ...FORWARDED })
  await c.s.platform.db.query("update channels_inbound set claimed_until = $1 where payload->>'bare' is null and status = 'accepted'", [new Date(c.s.platform.clock.now().getTime() + 1000)])
  assert.equal(await c.s.handle.processNext(), true)
  assert.doesNotMatch((await c.settle()).join('\n'), ASKS)
  assert.deepEqual(await c.items(), ['ISS-1'])
  const run = await c.answered()
  assert.match(run.prompt, /Summarise it$/)
  assert.equal(run.inputs.length, 1)
  const { rows } = await c.s.platform.db.query('select 1 from channels_inbound where waits_for is not null')
  assert.equal(rows.length, 0)
})

for (const way of ['follow-up', 'answer', 'conversation'] as const) for (const there of [true, false]) test(`a request with text from someone else runs under the rules for such text: ${way}, ${there ? 'item there' : 'no item'}`, async t => {
  const c = await writing(t, way === 'conversation')
  if (way === 'answer') await c.asksFor('Which year?')
  else {
    await c.write(way === 'conversation' ? MARA : { text: 'Write a memo' })
    if (way === 'follow-up') await c.answered()
    await c.s.handle.recordSent(c.accountId, { channel: 'telegram', workItemId: 'ISS-1', botId: Number(BOT_TOKEN.split(':')[0]), chatId: an.id, telegramMessageId: 9001 })
    c.later()
  }
  const act = way === 'answer' ? 'answer' : 'start'
  const go = c.s.runs[act]
  c.s.runs[act] = async (...args: never[]) => {
    if (!there) await c.s.records.mutate(c.accountId, 'browser', [{ mutationId: 'item', op: 'delete', collection: 'issues', id: 'ISS-1' }])
    return (go as (...given: never[]) => ReturnType<typeof go>)(...args)
  }
  await c.write({ text: `${THEIRS}\nUse 2025`, entities: [{ type: 'blockquote', offset: 0, length: THEIRS.length }], reply_to_message: { message_id: 9001, from: { id: 1, is_bot: true } } })
  const [run, ...more] = await c.computer.claim()
  assert.ok(run)
  assert.deepEqual(more, [])
  assert.deepEqual([run.mode, run.web], ['outside', false])
  assert.match(run.prompt, /<<<TEXT_FROM_OUTSIDE[^>]*>>>\n[^<]*Use 2025/)
})

const GONE = 'The document template you chose was deleted. Choose another one.'
const forward = { caption: THEIRS, ...FILE, ...FORWARDED }
const comment = { text: 'The year 2026', reply_to_message: { message_id: 9001 } }

const KEPT = `${GONE} Your message is kept in the issue.`

test('an answer about a forward that can’t be acted on gets one reply, and the forward stays open for the next one', async t => {
  const c = await writing(t)
  await c.asksFor('Which year?')
  assert.match((await c.write(forward)).join('\n'), ASKS)
  c.later()
  const gone = t.mock.method(c.s.runs, 'answer', async () => { throw new HttpError(422, 'template_gone', GONE) })
  await c.post(comment)
  const said = [...await c.settle(), ...await c.settle()]
  assert.equal(gone.mock.callCount(), 1)
  assert.equal(said.length, 1, said.join('\n'))
  assert.ok(said[0]?.startsWith(KEPT), said[0])
  assert.deepEqual(await c.computer.claim(), [])
  gone.mock.restore()
  c.later()
  await c.write({ ...comment, text: 'The year 2027' })
  const [run] = await c.computer.claim()
  assert.match(run?.prompt ?? '', /send the lease back by Friday[^]*The year 2027$/)
  assert.doesNotMatch(run?.prompt ?? '', /The year 2026/)
})

test('a comment that can’t be acted on while its forward is being read gets one reply, and the forward gets its question and starts nothing', async t => {
  const c = await writing(t)
  await c.asksFor('Which year?')
  let answers = 0
  await c.post(comment)
  await c.post(forward)
  t.mock.method(c.s.runs, 'answer', async () => {
    if (!answers++) await c.s.handle.processNext()
    throw new HttpError(422, 'template_gone', GONE)
  })
  const said = [...await c.settle(), ...await c.settle()]
  assert.equal(said.filter(text => text.startsWith(KEPT)).length, 1, said.join('\n'))
  assert.equal(said.filter(text => ASKS.test(text)).length, 1, said.join('\n'))
  assert.equal(said.length, 2, said.join('\n'))
  assert.deepEqual(await c.computer.claim(), [])
})

test('a forward sent with a refused comment is asked about once the message that waited before them has started', async t => {
  const c = await writing(t)
  await c.write({ text: 'Write a memo' })
  const [first] = await c.computer.claim()
  assert.ok(first)
  await c.s.handle.recordSent(c.accountId, { channel: 'telegram', workItemId: 'ISS-1', botId: Number(BOT_TOKEN.split(':')[0]), chatId: an.id, telegramMessageId: 9001 })
  c.later()
  await c.write({ text: 'Give them ten percent off', reply_to_message: { message_id: 9001 } })
  await c.computer.ask(first, 'Which year?')
  await c.settle()
  c.later()
  const gone = t.mock.method(c.s.runs, 'answer', async () => { throw new HttpError(422, 'template_gone', GONE) })
  await c.post(comment)
  await c.post(forward)
  const said = [...await c.settle(), ...await c.settle()]
  assert.equal(said.filter(text => text.startsWith(KEPT)).length, 1, said.join('\n'))
  gone.mock.restore()
  const session = (await c.s.runs.latestForIssue(c.accountId, 'ISS-1'))?.sessionId
  assert.ok(session)
  await c.s.runs.start(c.accountId, { startedBy: c.accountId, sessionId: session, issueId: 'ISS-1', message: 'Start again', agent: 'claude' })
  const [again] = await c.computer.claim()
  assert.ok(again)
  await c.computer.finish(again, 'Done.')
  said.push(...await c.settle())
  const [next] = await c.computer.claim()
  assert.match(next?.prompt ?? '', /ten percent off$/)
  assert.doesNotMatch(next?.prompt ?? '', /Friday|The year 2026/)
  said.push(...await c.settle())
  assert.equal(said.filter(text => ASKS.test(text)).length, 1, said.join('\n'))
})

test('a forward that is read after its comment could not be acted on gets its question', async t => {
  const c = await writing(t)
  await c.asksFor('Which year?')
  const gone = t.mock.method(c.s.runs, 'answer', async () => { throw new HttpError(422, 'template_gone', GONE) })
  assert.equal((await c.write(comment)).length, 1)
  gone.mock.restore()
  const said = await c.write(forward)
  assert.equal(said.length, 1, said.join('\n'))
  assert.match(said[0] ?? '', ASKS)
  assert.deepEqual(await c.items(), ['ISS-1'])
  assert.deepEqual(await c.computer.claim(), [])
})

for (const names of [['lease.txt'], ['lease.txt', 'plan.txt']]) for (const words of ['Use the year in here', null]) test(`${names.length === 1 ? 'a file' : 'two files'} ${words ? 'with text' : 'without text'} as the answer to Legan’s question reach${names.length === 1 ? 'es' : ''} the work that asked`, async t => {
  const c = await writing(t)
  const asked = await c.asksFor('Which year?')
  for (const [i, name] of names.entries()) await c.post({ ...(i === 0 && words && { caption: words }), ...(names.length > 1 && { media_group_id: 'answer' }), document: { file_id: `F${i}`, file_unique_id: `U${i}`, file_name: name, file_size: 12 } })
  c.s.platform.clock.advance(2100)
  await c.settle()
  const [run, ...more] = await c.computer.claim()
  assert.ok(run)
  assert.deepEqual(more, [])
  assert.deepEqual(run.inputs.map(input => input.path), names.map(name => `inputs/${name}`))
  assert.match(run.prompt, words ? /Use the year in here/ : /See the attached files\./)
  const [before, after] = await Promise.all([asked, run].map(one => c.s.runs.get(c.accountId, one.id)))
  assert.deepEqual([after?.sessionId, after?.agent, after?.issueId], [before?.sessionId, before?.agent, 'ISS-1'])
})
