import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Block } from '../../../../shared/index.ts'
import { isReplaced } from './diff.ts'

const block = (id: string, text: string): Block => ({ id, type: 'p', text })
const EMPTY = block('e', ' ')
const OLD = [block('a', 'Send each client one email.'), block('b', 'Stop when they pay.')]
const NEW = [block('c', 'Call the customer.'), block('d', 'Write down the answer.')]

test('a text is replaced only when nothing of the earlier one is left', () => {
  const cases: [string, Block[], Block[], boolean][] = [
    ['all of it', OLD, NEW, true],
    ['each paragraph written again in its place', OLD, [block('a', 'Call the customer.'), block('b', 'Write down the answer.')], true],
    ['the first text', [EMPTY], NEW, true],
    ['one paragraph stays', OLD, [...NEW, OLD[0]!], false],
    ['one paragraph stays under another id', OLD, [...NEW, { ...OLD[0]!, id: 'z' }], false],
    ['one word of the only paragraph', [OLD[0]!], [block('a', 'Send each client two email.')], false],
    ['only a type', [OLD[0]!], [{ id: 'a', type: 'quote', text: 'Send each client one email.' }], false],
    ['only added', OLD, [...OLD, ...NEW], false],
    ['only removed', OLD, [], false],
    ['only an empty line stays', [...OLD, EMPTY], [...NEW, EMPTY], true],
  ]
  for (const [name, before, after, expected] of cases) assert.equal(isReplaced(before, after), expected, name)
})

const LONG = 'Send each client one email three days before the invoice is due, and stop when the money arrives. Finance writes each email by hand today. That takes two hours each week.'
const PARTS = LONG.split(/(?<=\.) /)
const VIETNAMESE = 'Gửi cho mỗi khách hàng một email'
const paragraphs = (key: string, texts: readonly string[]): Block[] => texts.map((text, i) => block(`${key}${i}`, text))
const items = (texts: readonly string[], key = 'li'): Block[] => texts.map((text, i) => ({ id: `${key}${i}`, type: 'li', text }))
const picture = (id: string, file: string, alt: string): Block => ({ id, type: 'picture', file, alt, width: 1, height: 1 })

test('words that stay in another paragraph, type, order or form keep the earlier text', () => {
  const cases: [string, Block[], Block[]][] = [
    ['three paragraphs made a list', paragraphs('a', PARTS), items(PARTS)],
    ['a paragraph cut into a list', [block('a', LONG)], items(PARTS)],
    ['a paragraph cut into three', [block('a', LONG)], paragraphs('b', PARTS)],
    ['three paragraphs joined', paragraphs('a', PARTS), [block('b', LONG)]],
    ['a paragraph made a quote', [block('a', LONG)], [{ id: 'b', type: 'quote', text: LONG }]],
    ['two short headings of another level', [{ id: 'a', type: 'h', level: 1, text: 'Goal' }], [{ id: 'b', type: 'h', level: 2, text: 'Goal' }]],
    ['one Chinese character', [block('a', '请在发票到期前三天给每位客户发送一封电子邮件')], [block('b', '请在发票到期前两天给每位客户发送一封电子邮件')]],
    ['one Japanese character', [block('a', '請求書の期限の三日前に各顧客へメールを一通送る')], [block('b', '請求書の期限の二日前に各顧客へメールを一通送る')]],
    ['one Thai word', [block('a', 'ส่งอีเมลหนึ่งฉบับถึงลูกค้าแต่ละรายสามวันก่อนครบกำหนด')], [block('b', 'ส่งอีเมลสองฉบับถึงลูกค้าแต่ละรายสามวันก่อนครบกำหนด')]],
    ['NFC to NFD', [block('a', VIETNAMESE)], [block('b', VIETNAMESE.normalize('NFD'))]],
    ['a short text made longer', [block('a', 'Send an email.')], [block('b', 'Send an email to every client three days before the invoice is due, once.')]],
    ['one word made longer in its place', items(['Fast', 'Cheap']), items(['Fast for all people', 'Cheap to run each day'])],
    ['another order with one word added to each', paragraphs('a', PARTS), paragraphs('b', [PARTS[2]!, PARTS[0]!, PARTS[1]!].map(text => `${text} Really.`))],
    ['one word of a short text', [block('a', 'Stop when they pay.')], [block('b', 'Stop when you pay.')]],
    ['only signs', [block('a', '→ € !')], [block('b', '→ € ! !')]],
    ['one cell of a table', [{ id: 'a', type: 'table', rows: [['a', '1'], ['b', '2']] }], [{ id: 'b', type: 'table', rows: [['a', '1'], ['b', '3']] }]],
    ['a picture with a new description', [picture('a', 'file-1', 'Old plan')], [picture('b', 'file-1', 'New drawing')]],
  ]
  for (const [name, before, after] of cases) assert.equal(isReplaced(before, after), false, name)
})

test('a new text that shares some words by chance replaces the earlier one', () => {
  const cases: [string, Block[], Block[]][] = [
    ['another text on the same subject', [block('a', LONG)], paragraphs('b', ['The invoice is sent by the client portal.', 'Each client can turn this off in the settings of the portal.'])],
    ['a short text of common words', [block('a', LONG)], [block('b', 'The two of each is by the money.')]],
    ['one word of a heading', [{ id: 'a', type: 'h', level: 1, text: 'Goal' }], [block('b', 'The goal of this page is to help.')]],
    ['one pair of words', [block('a', 'The invoice.')], [block('b', 'Pay the invoice in the portal.')]],
    ['another picture with the same description', [picture('a', 'file-1', 'Plan')], [picture('b', 'file-2', 'Plan')]],
    ['a picture in place of the text', [block('a', 'Plan of the house')], [picture('b', 'file-1', 'Plan of the house')]],
  ]
  for (const [name, before, after] of cases) assert.equal(isReplaced(before, after), true, name)
})

test('half of the words is the limit', () => {
  const old = 'one two three four five six seven eight'
  assert.equal(isReplaced([block('a', old)], [block('b', 'one two three four fünf sechs sieben acht')]), false)
  assert.equal(isReplaced([block('a', old)], [block('b', 'one two three vier fünf sechs sieben acht')]), true)
  assert.equal(isReplaced([block('a', old)], [block('b', 'one two three four fünf sechs sieben acht neun zehn elf')]), true)
})

const mixedWords = (seed: number) => Array.from({ length: 14 }, (_, i) => `${i % 2 ? 'the' : 'of'} w${(seed * 7919 + i * 104_729) % 5000}`).join(' ')
const mixedTexts = (from: number) => Array.from({ length: 2000 }, (_, i) => mixedWords(from + i))

test('two thousand paragraphs are compared without a wait', () => {
  const start = performance.now()
  assert.equal(isReplaced(paragraphs('a', mixedTexts(0)), paragraphs('b', mixedTexts(2500).map(text => text.replaceAll('w', 'z')))), true)
  const took = performance.now() - start
  assert.ok(took < 5000, `${Math.round(took)} ms`)
})
