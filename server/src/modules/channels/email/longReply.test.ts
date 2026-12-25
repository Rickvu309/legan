import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { stripQuoted } from '../text.ts'
import { LARGE_MAIL, withoutQuote } from './large.ts'

const PARAGRAPH = 'A lease has many pages, and each page is read. The rent rises once a year, and the deposit stays the same.'
const paragraphs = (chars: number, gap = '\n\n') => Array.from({ length: Math.ceil(chars / PARAGRAPH.length) }, (_, i) => `${i + 1}. ${PARAGRAPH}`).join(gap)
const quoted = (text: string) => text.split('\n').map(line => `> ${line}`).join('\n')
const HEADERS = [
  'On Tue, Dec 15, 2026 at 1:40 PM Legan <task@in.legan.app> wrote:',
  'Vào Th 3, 15 thg 12, 2026 vào lúc 13:40 Legan <task@in.legan.app> đã viết:',
  'Am Di., 15. Dez. 2026 um 13:40 Uhr schrieb Legan <task@in.legan.app>:',
  'Le mar. 15 déc. 2026 à 13:40, Legan <task@in.legan.app> a écrit :',
  'El mar, 15 dic 2026 a las 13:40, Legan (<task@in.legan.app>) escribió:',
  '在 2026年12月15日 13:40，Legan <task@in.legan.app> 写道：',
]
const never = (error: unknown) => assert.fail(String(error))

function limits(t: TestContext, changed: Partial<typeof LARGE_MAIL>) {
  const before = { ...LARGE_MAIL }
  Object.assign(LARGE_MAIL, changed)
  t.after(() => Object.assign(LARGE_MAIL, before))
}

test('a long reply is split from its quote as a short one is', async t => {
  limits(t, { replyWaitMs: 60_000, replyMs: 60_000 })
  await Promise.all(HEADERS.map(async (header, i) => {
    for (const [own, quote] of [i % 2 ? ['Make it shorter.', paragraphs(20_000)] : [paragraphs(20_000), 'Here is the review.'], ...(i ? [] : [[paragraphs(100_000), paragraphs(90_000)]])] as [string, string][]) {
      const text = `${own}\n\n${header}\n${quoted(quote)}\n`
      assert.ok(text.length > LARGE_MAIL.replyChars)
      assert.equal(await withoutQuote(text, never), own, header)
      assert.equal(stripQuoted(text), own, header)
    }
  }))
  const signed = `${paragraphs(10_000)}\n\n-- \nAn Nguyen\n${'Harbor Studio\n'.repeat(20)}`
  for (const text of [signed, paragraphs(200_000), paragraphs(200_000, ' '), quoted(paragraphs(10_000))]) assert.equal(await withoutQuote(text, never), stripQuoted(text))
})

test('a long reply that takes too long, or finds no free place, is kept whole, and the next one is split', async t => {
  const text = `Make it shorter.\n\n${HEADERS[0]}\n${quoted(paragraphs(20_000))}`
  const why: string[] = []
  const said = () => withoutQuote(text, error => why.push(String(error)))
  limits(t, { concurrent: 1, replyMs: 1 })
  assert.equal(await said(), text)
  LARGE_MAIL.replyMs = 60_000
  assert.equal(await said(), 'Make it shorter.')
  LARGE_MAIL.replyWaitMs = 1
  assert.deepEqual(await Promise.all([said(), said()]), ['Make it shorter.', text])
  assert.equal(why.length, 2, why.join('\n'))
  LARGE_MAIL.replyWaitMs = 60_000
  assert.deepEqual(await Promise.all([said(), said(), said()]), Array.from({ length: 3 }, () => 'Make it shorter.'))
})

test('the server goes on while a long reply is split', async t => {
  limits(t, { replyMs: 60_000 })
  const text = `Make it shorter.\n\n${HEADERS[0]}\n${quoted(paragraphs(190_000))}`
  let ticks = 0
  const timer = setInterval(() => ticks++, 5)
  assert.equal(await withoutQuote(text, never), 'Make it shorter.')
  clearInterval(timer)
  assert.ok(ticks > 5, `${ticks} ticks`)
})
