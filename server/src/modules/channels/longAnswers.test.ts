import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import type { Block } from '../../../../shared/index.ts'
import type { Outgoing } from './channel.ts'
import { howItWent } from './store.ts'
import { pagesOf } from './telegram/drawing.ts'
import { TELEGRAM_UPLOAD_LIMIT } from './telegram/telegram-api.ts'
import { TELEGRAM_TEXT_LIMIT } from './text.ts'
import { history, onTelegram } from './testing/chatting.ts'
import { setup, signIn, type TelegramCall } from './testing/support.ts'

const KEY = 'answer:one'
type Refuses = (call: TelegramCall, nth: number) => number | null

const NONE: Refuses = () => null
const FILLED = 'and so on, '.repeat(9)

const wordsIn = (text: string): string[] => text.match(/word\d+/g) ?? []

function answerOf(paragraphs: number): { text: string; formatted: Pick<Outgoing, 'drawn'> } {
  const lines = Array.from({ length: paragraphs }, (_, i) => `word${i} ${FILLED}end`)
  return {
    text: lines.map(line => `**${line.slice(0, line.indexOf(' '))}**${line.slice(line.indexOf(' '))}`).join('\n\n'),
    formatted: { drawn: { quoted: [], blocks: lines.map((text, i): Block => ({ type: 'p', id: `b${i}`, text })) } },
  }
}

const fileIn = (call: TelegramCall): string => /filename="([^"]+)"/.exec(call.raw.toString('utf8'))?.[1] ?? ''

async function sending(t: TestContext) {
  const s = await setup(t, { thread: 'on' })
  const { accountId, headers } = await signIn(s, 'an@khachhang.vn')
  await onTelegram(s, accountId)
  const { rows } = await s.platform.db.query<{ id: string }>('select chat_id as id from channels_telegram_bots where account_id = $1', [accountId])
  const thread = { accountId, workItemId: null, channel: 'telegram', address: { chatId: Number(rows[0]?.id), personMessageId: null } }
  const arrived: TelegramCall[] = []
  let refuses = NONE
  let nth = 0
  Object.defineProperty(s.telegramAnswer, 'next', {
    set() {},
    get: () => (call: TelegramCall) => {
      const status = refuses(call, ++nth)
      if (status === null) arrived.push(call)
      return status && { status, body: { ok: false, error_code: status, description: 'No', ...(status === 429 && { parameters: { retry_after: 1 } }) } }
    },
  })
  const tries = async (outgoing: Outgoing, refusing = NONE) => {
    refuses = refusing
    nth = 0
    s.platform.clock.advance(60_000)
    return s.sender.send(KEY, thread, outgoing, 'legan')
  }
  const stops = async (outgoing: Outgoing, at: number) => assert.rejects(tries(outgoing, (_, n) => (n === at ? 429 : null)), /429/)
  const words = () => arrived.flatMap(call => (call.method === 'sendDocument' ? [] : wordsIn(JSON.stringify(call.body))))
  const files = () => arrived.filter(call => call.method === 'sendDocument').map(fileIn)
  const put = async (name: string) => ({ name, fileId: (await s.files.put(accountId, { name, body: new TextEncoder().encode(name), source: 'upload' })).id })
  const kept = async () => (await s.platform.db.query<{ key: string; payload: object }>('select key, payload from channels_sends where account_id = $1 and starts_with(key, $2) order by key', [accountId, KEY])).rows
  const holds = async () => {
    const payloads = (await kept()).map(row => row.payload)
    return { rest: payloads.some(payload => 'whole' in payload), words: [...new Set(wordsIn(JSON.stringify(payloads)))].toSorted() }
  }
  const onlyArrived = async () => assert.deepEqual(await holds(), { rest: false, words: words().toSorted() })
  const went = () => howItWent(s.platform.db, accountId, KEY)
  return { s, accountId, headers, arrived, tries, stops, words, files, put, kept, holds, onlyArrived, went }
}

const all = (paragraphs: number): string[] => Array.from({ length: paragraphs }, (_, i) => `word${i}`)

const LONG = 700

for (const [first, second] of [['formatted', 'plain'], ['plain', 'formatted'], ['formatted', 'formatted'], ['plain', 'plain']] as const) {
  test(`a long ${first} answer that stopped halfway arrives complete and once when the next try is ${second}`, async t => {
    const c = await sending(t)
    const { text, formatted } = answerOf(LONG)
    const as = (form: 'formatted' | 'plain'): Outgoing => ({ text, files: [], ...(form === 'formatted' && formatted) })
    await c.stops(as(first), 3)
    assert.equal(c.arrived.length, 2)
    assert.equal((await c.went()).how, 'part')
    assert.equal((await c.holds()).rest, true)
    assert.equal(await c.tries(as(second)), 'sent')
    assert.deepEqual(c.words(), all(LONG))
    await c.onlyArrived()
    assert.deepEqual(await c.went(), { how: 'whole', isUnsure: false })
    const sent = c.arrived.length
    assert.equal(await c.tries(as(first)), 'sent')
    assert.equal(c.arrived.length, sent)
  })
}

for (const [size, paragraphs] of [['one page', 100], ['several pages', LONG]] as const) {
  test(`an answer of ${size} whose first page Telegram refused goes on in the words that stand in for it, also without its formatting`, async t => {
    const c = await sending(t)
    const { text, formatted } = answerOf(paragraphs)
    await assert.rejects(c.tries({ text, files: [], ...formatted }, (call, n) => (call.method === 'sendRichMessage' ? 400 : n === 4 ? 429 : null)), /429/)
    assert.deepEqual(c.arrived.map(call => call.method), ['sendMessage', 'sendMessage'])
    assert.equal(await c.tries({ text, files: [] }), 'sent')
    assert.deepEqual(c.words(), all(paragraphs))
    await c.onlyArrived()
    assert.equal((await c.went()).how, 'whole')
  })
}

for (const [now, paragraphs] of [['shorter', 40], ['longer', 1200]] as const) {
  test(`an answer that is ${now} on the next try ends as its first form does`, async t => {
    const c = await sending(t)
    await c.stops({ text: answerOf(LONG).text, files: [] }, 3)
    assert.equal(await c.tries({ text: answerOf(paragraphs).text, files: [] }), 'sent')
    assert.deepEqual(c.words(), all(LONG))
    assert.equal((await c.went()).how, 'whole')
  })
}

test('a file that is too large for one of the tries changes no words, and the files of the first try follow once', async t => {
  const c = await sending(t)
  const { text, formatted } = answerOf(LONG)
  const outgoing = { text, files: [await c.put('memo.docx'), await c.put('prices.xlsx')], ...formatted }
  await c.stops(outgoing, 2)
  const { meta } = c.s.files
  const grown = t.mock.method(c.s.files, 'meta', async (...asked: Parameters<typeof meta>) => {
    const found = await meta(...asked)
    return found && { ...found, size: TELEGRAM_UPLOAD_LIMIT + 1 }
  })
  assert.equal(await c.tries(outgoing), 'sent')
  grown.mock.restore()
  assert.deepEqual([c.words(), c.files()], [all(LONG), ['memo.docx', 'prices.xlsx']])
})

test('a file that was deleted between the tries is left out, and the text and the other file still arrive', async t => {
  const c = await sending(t)
  const { text } = answerOf(LONG)
  const outgoing = { text, files: [await c.put('memo.docx'), await c.put('prices.xlsx')] }
  await c.stops(outgoing, 3)
  await c.s.files.remove(c.accountId, outgoing.files[0]!.fileId)
  assert.equal(await c.tries(outgoing), 'sent')
  assert.deepEqual([c.words(), c.files()], [all(LONG), ['prices.xlsx']])
  assert.equal((await c.went()).how, 'whole')
})

test('when nobody knows whether a message arrived, the rest follows once and the answer stays unsure', async t => {
  const c = await sending(t)
  const { text, formatted } = answerOf(LONG)
  const onFirstPage = wordsIn(pagesOf(formatted.drawn!, text)?.[0]?.text ?? '')
  await assert.rejects(c.tries({ text, files: [], ...formatted }, (_, n) => (n === 1 ? 500 : n === 2 ? 429 : null)), /429/)
  assert.equal(await c.tries({ text, files: [] }), 'unknown')
  assert.deepEqual(c.words(), all(LONG).slice(onFirstPage.length))
  assert.deepEqual(await c.went(), { how: 'whole', isUnsure: true })
})

test('an answer whose work was closed between the tries sends nothing more of its words', async t => {
  const c = await sending(t)
  const { text, formatted } = answerOf(LONG)
  const files = [await c.put('memo.docx')]
  await c.stops({ text, files, ...formatted }, 2)
  const before = c.words()
  assert.deepEqual((await history(c.s, c.headers)).at(-1)?.content['files'], files)
  assert.equal(await c.tries({ text, files, isClosed: async () => true }), 'cut')
  assert.deepEqual(c.words(), before)
  await c.onlyArrived()
  assert.equal((await c.went()).how, 'part')
  assert.equal(await c.tries({ text: 'This work is private now.', files: [], closed: true }), 'sent')
  assert.deepEqual([c.words(), c.files()], [before, []])
  await c.onlyArrived()
  assert.deepEqual((await history(c.s, c.headers)).at(-1)?.content['files'], [])
})

for (const says of ['its own words', 'the fixed words'] as const) test(`an answer that stopped halfway keeps only what arrived when its bot has another chat and the next try has ${says}`, async t => {
  const c = await sending(t)
  const { text, formatted } = answerOf(LONG)
  await c.stops({ text, files: [], ...formatted }, 2)
  await c.s.platform.db.query('update channels_telegram_bots set chat_id = chat_id + 1 where account_id = $1', [c.accountId])
  assert.equal(await c.tries(says === 'its own words' ? { text, files: [] } : { text: 'This work is private now.', files: [], closed: true }), 'skipped')
  await c.onlyArrived()
})

test('after a deletion no words of a long answer are left in its rows, and nothing more is sent', async t => {
  const c = await sending(t)
  const { text, formatted } = answerOf(LONG)
  await c.stops({ text, files: [], ...formatted }, 2)
  const isKept = async () => (await c.kept()).some(row => wordsIn(JSON.stringify(row.payload)).length > 0)
  assert.equal(await isKept(), true)
  assert.equal((await c.s.app.request('/api/bot/entries', { method: 'DELETE', headers: c.headers })).status, 204)
  const before = c.words()
  assert.equal(await c.tries({ text, files: [] }), 'deleted')
  assert.deepEqual(c.words(), before)
  assert.equal(await isKept(), false)
})

test('an answer that fits in one message keeps its words once', async t => {
  const c = await sending(t)
  const text = `word1 ${'a'.repeat(TELEGRAM_TEXT_LIMIT - 10)}`
  assert.equal(await c.tries({ text, files: [] }), 'sent')
  assert.deepEqual((await c.kept()).map(row => row.payload), [{ kind: 'text', text }])
})
