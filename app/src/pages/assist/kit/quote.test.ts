import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { askedText, promptTitle, splitQuote, withQuote } from './quote.ts'
import { titledBy } from './titledBy.ts'

const SALES = { label: 'Sales by month', text: 'Revenue grew 12% in March.\n\nReturns fell.' }

test('a message with no quote goes out as typed', () => {
  assert.equal(withQuote(null, 'Make this shorter'), 'Make this shorter')
})

test('a quote goes first as a Markdown blockquote under its bold label, then a blank line and the message', () => {
  assert.equal(withQuote(SALES, 'Make this shorter'),
    '> **Sales by month**\n> Revenue grew 12% in March.\n>\n> Returns fell.\n\nMake this shorter')
})

test('a quote with no text, such as an empty slide, sends only its label', () => {
  assert.equal(withQuote({ label: 'Slide 4', text: '' }, 'Fill this in'), '> **Slide 4**\n\nFill this in')
})

test('a label with bold markers or line breaks cannot break the header', () => {
  const sent = withQuote({ label: 'Risks **and**\nnext steps', text: 'x' }, 'Go')
  assert.equal(sent.split('\n')[0], '> **Risks *and* next steps**')
  assert.deepEqual(splitQuote(sent)!.quote.label, 'Risks *and* next steps')
})

test('what withQuote writes splits back into the same quote and message', () => {
  assert.deepEqual(splitQuote(withQuote(SALES, 'Make this shorter\nand warmer')), { quote: SALES, message: 'Make this shorter\nand warmer' })
  assert.deepEqual(splitQuote(withQuote({ label: 'Slide 4', text: '' }, 'Fill it')), { quote: { label: 'Slide 4', text: '' }, message: 'Fill it' })
})

test('a quote a person types stays plain text', () => {
  for (const typed of [
    '> just a quote\n\nand a reply',
    '> **Bold** and more\n> x\n\nreply',
    '>**Label**\n> x\n\nreply',
    '> **Label**\n> x\nno blank line',
    '> **Label**\n> x\n\n   ',
    'Hello\n> **Label**\n> x\n\nreply',
    'plain message',
  ]) assert.equal(splitQuote(typed), null, typed)
})

test('a quoted first prompt titles the work with the first line of its message, never the quote header', () => {
  const sent = withQuote(SALES, 'Make this shorter\nand warmer')
  assert.equal(promptTitle(sent), 'Make this shorter')
  assert.equal(askedText(sent), 'Make this shorter\nand warmer')
})

test('a prompt with no quote is titled by its first line, cut at 60 characters', () => {
  assert.equal(promptTitle('Draft the Q1 brief\nwith three goals'), 'Draft the Q1 brief')
  assert.equal(promptTitle('> just a quote I typed\n\nand more'), '> just a quote I typed')
  const long = promptTitle('word '.repeat(30))
  assert.equal(long.length, 60)
  assert.ok(long.endsWith('…'))
  assert.equal(askedText('plain'), 'plain')
})

test('a reply to a question sends the question once, as the label', () => {
  const question = 'Which month should the report focus on?'
  assert.equal(withQuote({ label: promptTitle(question), text: question }, 'The large one.'), '> **Which month should the report focus on?**\n\nThe large one.')
})

test('a quote titled by its own text is drawn once, whole', () => {
  const long = 'Should the toggle sit under Appearance, next to the language picker, or on its own page?'
  assert.equal(titledBy({ label: promptTitle(long), text: long }), true)
  assert.equal(titledBy({ label: 'Which month should the report focus on?', text: 'Which month should the report focus on?' }), true)
  assert.equal(titledBy(SALES), false)
  assert.equal(titledBy({ label: 'Slide 4', text: '' }), false)
})

test('a title is cut between characters, never inside an emoji', () => {
  assert.equal(promptTitle('Please turn these notes into a memo for the board meeting 🙏🙏 thanks a lot'), 'Please turn these notes into a memo for the board meeting…')
})

test('every line of a quote gets its mark, whichever way the lines end', () => {
  const block = '> **Sales**\n> Revenue grew.\n>\n> **Costs** fell.\n\nShorter'
  for (const end of ['\n', '\r\n', '\r']) assert.equal(withQuote({ label: 'Sales', text: ['Revenue grew.', '', '**Costs** fell.'].join(end) }, 'Shorter'), block)
})

test('every line of a quote is marked, whatever ends it', () => {
  const ends = JSON.parse(readFileSync(new URL('../../../../../server/src/modules/runs/lineEnds.json', import.meta.url), 'utf8')) as string[]
  for (const end of ends) assert.equal(withQuote({ label: 'Mail', text: `one${end}two` }, 'Go'), '> **Mail**\n> one\n> two\n\nGo', JSON.stringify(end))
})
