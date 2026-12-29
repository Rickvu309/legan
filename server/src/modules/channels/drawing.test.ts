import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import type { Block } from '../../../../shared/index.ts'
import { pagesOf } from './telegram/drawing.ts'
import { an, history, onTelegram, settleAll } from './testing/chatting.ts'
import { postUpdate, privateMessage, runner, setup, signIn, UNREADABLE } from './testing/support.ts'

const ANSWER = `# Client memo

Two things wait, **both** for *you*:
ISS-1 first, then \`ISS-2\`

- Read [the draft](https://evil.example/a) & sign
- ![A chart of sales](https://evil.example/b.png)

1. Open it
2. Answer

> They wrote this

| Item | Due |
| --- | --- |
| ISS-1 | **Friday** |

\`\`\`
total <b> = 1
\`\`\``

const PLAIN = 'Client memo\n\nTwo things wait, both for you:\nISS-1 first, then ISS-2\n\n• Read the draft & sign\n• A chart of sales\n\n1. Open it\n2. Answer\n\n> They wrote this\n\nItem | Due\nISS-1 | Friday\n\ntotal <b> = 1'

const paragraph = (text: unknown) => ({ type: 'paragraph', text })

const cell = (text: unknown, head = false) => ({ text, align: 'left', valign: 'top', ...(head && { is_header: true }) })

const block = (text: string, i: number): Block => ({ type: 'p', id: `b${i}`, text })

async function answering(t: TestContext) {
  const s = await setup(t, { thread: 'on' })
  const { accountId, headers } = await signIn(s, 'an@khachhang.vn')
  const computer = await runner(s, accountId)
  await computer.claim()
  await onTelegram(s, accountId)
  s.telegramCalls.length = 0
  let id = 100
  const answer = async (text: string, asks = 1) => {
    for (let i = 0; i < asks; i++) await postUpdate(s, privateMessage(an, { text: `Question ${i}` }, ++id))
    s.platform.clock.advance(1500)
    await computer.claim()
    await s.conversation.look()
    const [run] = await computer.claim()
    assert.ok(run)
    await computer.finish(run, text)
    await settleAll(s)
    return s.telegramCalls.splice(0).filter(call => call.method !== 'sendChatAction')
  }
  return { s, headers, answer }
}

test('an answer with a heading, lists, a table and code arrives as blocks, with no address and no field that Telegram reads as formatting', async t => {
  const c = await answering(t)
  const [call, more] = await c.answer(ANSWER)
  assert.ok(call)
  assert.equal(more, undefined)
  assert.equal(call.method, 'sendRichMessage')
  assert.deepEqual(call.body['rich_message'], {
    skip_entity_detection: true,
    blocks: [
      { type: 'heading', text: 'Client memo', size: 2 },
      paragraph(['Two things wait, ', { type: 'bold', text: ['both'] }, ' for ', { type: 'italic', text: ['you'] }, ':\nISS-1 first, then ', { type: 'code', text: ['ISS-2'] }]),
      { type: 'list', items: [{ blocks: [paragraph('Read the draft & sign')] }, { blocks: [paragraph('A chart of sales')] }] },
      { type: 'list', items: [{ blocks: [paragraph('Open it')], value: 1 }, { blocks: [paragraph('Answer')], value: 2 }] },
      { type: 'blockquote', blocks: [paragraph('They wrote this')] },
      { type: 'table', cells: [[cell('Item', true), cell('Due', true)], [cell('ISS-1'), cell([{ type: 'bold', text: ['Friday'] }])]], is_bordered: true },
      { type: 'pre', text: 'total <b> = 1' },
    ],
  })
  assert.doesNotMatch(call.raw.toString('utf8'), /evil|parse_mode|"markdown"|"html"/)
  assert.deepEqual(Object.keys(call.body).toSorted(), ['chat_id', 'reply_parameters', 'rich_message'])
})

test('plain words go out as a plain message, also with the questions they answer', async t => {
  const c = await answering(t)
  const [one] = await c.answer('Nothing waits.\nEnjoy it.')
  assert.deepEqual([one?.method, one?.body['text']], ['sendMessage', 'Nothing waits.\nEnjoy it.'])
  const [two] = await c.answer('Nothing waits.', 2)
  assert.deepEqual([two?.method, two?.body['text']], ['sendMessage', '“Question 0”\n“Question 1”\n\nNothing waits.'])
  const [drawn] = await c.answer('**Nothing** waits.', 2)
  assert.ok(drawn)
  assert.deepEqual((drawn.body['rich_message'] as { blocks: unknown[] }).blocks[0], { type: 'paragraph', text: '“Question 0”\n“Question 1”' })
})

test('a picture in an answer goes out as words, never as a picture or an address', async t => {
  const c = await answering(t)
  for (const address of ['https://evil.example/c.png', 'picture:picture-0', 'file_0123456789']) {
    const calls = await c.answer(`Here is **the plan**.\n\n![A plan of the kitchen](${address})\n\nThat is all.`)
    assert.deepEqual(calls.map(call => call.method), ['sendRichMessage'], address)
    const sent = calls[0]?.raw.toString('utf8') ?? ''
    assert.match(sent, /A plan of the kitchen/)
    assert.doesNotMatch(sent, /evil|picture-0|file_0123|"type":"(?:photo|image|picture)"/)
  }
})

test('when Telegram refuses the blocks the plain words go out once, and the reason is logged without the words', async t => {
  const c = await answering(t)
  c.s.telegramAnswer.next = call => (call.method === 'sendRichMessage' ? { status: 400, body: { ok: false, error_code: 400, description: 'Bad Request: can\'t use the block "Client memo"' } } : null) as never
  const calls = await c.answer(ANSWER)
  assert.deepEqual(calls.map(call => call.method), ['sendRichMessage', 'sendMessage'])
  assert.equal(calls[1]?.body['text'], PLAIN)
  await c.s.platform.outbox.drain()
  assert.equal(c.s.telegramCalls.length, 0)
  const refused = c.s.platform.logs.find(line => line['event'] === 'channels.telegram_blocks_refused')
  assert.deepEqual([refused?.['status'], refused?.['why']], [400, 'Bad Request: can\'t use the block “…”'])
  assert.equal((await history(c.s, c.headers)).at(-1)?.text?.startsWith('# Client memo'), true)
})

test('when nobody knows whether the blocks arrived, nothing is sent again, and “too many requests” sends the same blocks later', async t => {
  const c = await answering(t)
  const once = (body: { status: number; body: object }) => {
    c.s.telegramAnswer.next = call => (call.method === 'sendRichMessage' ? body : null) as never
  }
  once({ status: 500, body: { ok: false, error_code: 500, description: 'Internal' } })
  assert.deepEqual((await c.answer(ANSWER)).map(call => call.method), ['sendRichMessage'])
  once({ status: 429, body: { ok: false, error_code: 429, description: 'Too Many Requests', parameters: { retry_after: 3 } } })
  assert.deepEqual((await c.answer(ANSWER)).map(call => call.method), ['sendRichMessage'])
  c.s.platform.clock.advance(60_000)
  await settleAll(c.s)
  assert.deepEqual(c.s.telegramCalls.map(call => call.method), ['sendRichMessage'])
})

for (const [how, answer] of Object.entries(UNREADABLE)) {
  test(`when Telegram takes the blocks and its answer ${how}, the plain words do not follow, and the conversation says the blocks may not have arrived`, async t => {
    const c = await answering(t)
    c.s.telegramAnswer.next = call => (call.method === 'sendRichMessage' ? answer : null)
    assert.deepEqual((await c.answer(ANSWER)).map(call => call.method), ['sendRichMessage'])
    c.s.platform.clock.advance(60_000)
    await settleAll(c.s)
    assert.deepEqual(c.s.telegramCalls.map(call => call.method), [])
    assert.equal((await history(c.s, c.headers)).at(-1)?.heldBack, 'lost_contact')
  })
}

test('a long answer is split between blocks under Telegram’s limits, a wide table becomes text, and one block that is too large leaves it all plain', () => {
  const long = Array.from({ length: 1000 }, (_, i) => block(`${i} ${'word '.repeat(20)}`, i))
  const pages = pagesOf({ quoted: [], blocks: long }, '')
  assert.ok(pages && pages.length > 2)
  for (const page of pages) assert.ok(page.text.length < 32_768 && page.blocks.length <= 500)
  assert.equal(pages.flatMap(page => page.blocks).length, 1000)
  const items = pagesOf({ quoted: [], blocks: Array.from({ length: 200 }, (_, i): Block => ({ type: 'ol', id: `b${i}`, text: 'x' })) }, '')
  assert.ok(items && items.length === 2)
  assert.match(items[1]?.text ?? '', /^151\. x\n152\. x/)
  const wide = pagesOf({ quoted: [], blocks: [{ type: 'table', id: 'b', rows: [Array.from({ length: 21 }, (_, i) => `c${i}`)] }] }, '')
  assert.equal(wide?.[0]?.blocks[0]?.type, 'pre')
  assert.equal(pagesOf({ quoted: [], blocks: [{ type: 'code', id: 'b', text: 'x'.repeat(31_000) }] }, ''), null)
})

const step = (id: string, start?: number): Block => ({ type: 'ol', id, text: id, ...(start && { start }) })
const shown = (blocks: Block[]) => {
  const [page] = pagesOf({ quoted: [], blocks }, '') ?? []
  return [page?.text, page?.blocks.flatMap(drawn => (drawn.type === 'list' ? drawn.items.map(item => item.value) : []))]
}

test('the Bot numbers the steps of an answer from the number a list starts at', () => {
  const between: Block = { type: 'p', id: 'p', text: 'Between' }
  assert.deepEqual(shown([step('One'), between, step('Two', 2), step('Three')]), ['1. One\n\nBetween\n\n2. Two\n3. Three', [1, 2, 3]])
  assert.deepEqual(shown([step('One'), between, step('One again')]), ['1. One\n\nBetween\n\n1. One again', [1, 1]])
  assert.deepEqual(shown([step('One'), { type: 'li', id: 'x', text: 'x' }, step('Two')])[1], [1, undefined, 2])
})
