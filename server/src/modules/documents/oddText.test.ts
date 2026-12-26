import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { AccountId } from '../../platform/index.ts'
import type { WorkspaceHandle, WorkspaceRecord } from '../workspace/index.ts'
import { readChecks } from './checks.ts'
import { pageFormat } from './docxLayout.ts'
import { fileNameFor } from './files.ts'
import { htmlToRuns, textOf } from './inline.ts'
import { markdownToBlocks, pastLimit } from './markdown.ts'
import { LIMITS } from './model.ts'
import { readProposals } from './proposals.ts'
import { docState } from './store.ts'
import { chosenTemplate, exportTemplate, templateChoices } from './templates.ts'

const says = (text: string) => { const read = markdownToBlocks(text); return read.ok ? null : read.problems[0]?.message }

test('a title gives a file name without spaces and dots at its ends', () => {
  for (const [title, name] of [
    ['Báo cáo quý 3', 'Báo cáo quý 3'], ['  ..Plan: a/b.. ', 'Plan- a-b'], ['Line one\nline two', 'Line one line two'], ['v1. . 2 .\u00a0.', 'v1. . 2'], ['... . ', 'Untitled'], ['', 'Untitled'],
    [`${'a'.repeat(119)}. more`, `${'a'.repeat(119)}.`], ['e\u0301'.repeat(200), 'é'.repeat(120)], ['😀'.repeat(200), '😀'.repeat(120)],
  ] as const) assert.equal(fileNameFor(title, 'Untitled', 'docx'), `${name}.docx`)
})

test('damaged marks in a text leave its words and the marks after them', () => {
  for (const [html, runs] of [
    ['<b>x</b> 1 <a', [{ text: 'x', b: 1 }, { text: ' 1 <a' }]],
    ['1 <a "x <b>y</b>', [{ text: '1 <a "x ' }, { text: 'y', b: 1 }]],
    ['a <!-- b <i>c</i>', [{ text: 'a <!-- b ' }, { text: 'c', i: 1 }]],
    ['a <!-- <b> --><i>c</i><!--->', [{ text: 'a ' }, { text: 'c', i: 1 }, { text: '<!--->' }]],
    ['<b>x<i>y</b>z</i> &lt;', [{ text: 'x', b: 1 }, { text: 'y', b: 1, i: 1 }, { text: 'z <' }]],
    ['<a title=\'"\' href="https://legan.app/?a<b>c">k</a></u>', [{ text: 'k', href: 'https://legan.app/?a<b>c' }]],
  ] as const) assert.deepEqual(htmlToRuns(html), runs, html)
})

test('an item keeps every paragraph on a line of its own', () => {
  assert.deepEqual(markdownToBlocks('- one\n\n  <b>two</b>\n\n  three', { newBlockId: () => 'x' }), { ok: true, value: [{ id: 'x', type: 'li', text: 'one\ntwo\nthree', html: 'one\n<b>two</b>\nthree' }] })
})

test('a report says which paragraph leaves too many comments open, and closed ones pass', () => {
  const many = LIMITS.markdownOpenHtmlPerParagraph + 1
  const refused = markdownToBlocks(`# Title\n\n${'<!-- '.repeat(many)}`)
  assert.match(refused.ok ? '' : refused.problems[0]?.message ?? '', /^report.md: line 3 opens more than 100 HTML comments/)
  assert.deepEqual(markdownToBlocks(`# Title\n\n${'<!-- note --!> '.repeat(many)}`), refused)
  assert.equal(markdownToBlocks(`a ${'<!-- note --><?x?>'.repeat(many)} b\n\n${'<!-- '.repeat(5)}`).ok, true)
})

test('the limits of a paragraph hold where Markdown reads a paragraph, and code and tables pass', () => {
  const [stars, half, rows] = ['*a '.repeat(501), '*a '.repeat(251), '| **a** | b |\n'.repeat(200)]
  for (const code of [`~~~\n${stars}\n~~~`, `- a\n\n  ~~~\n  ${stars}\n\n  ${stars}\n  ~~~`, `> \`\`\`\n> ${stars}`, `${half}\n~~~\nx\n~~~\n${half}`, `a\n\n    ${stars}\n\n    ${stars}`, `| a | b |\n|---|---|\n${rows}`]) assert.equal(says(code), null)
  for (const [text, line] of [[`- ~~~\n\n${stars}`, 3], [`> ~~~\n${stars}`, 2], [`a\n\n    ~~~\n${stars}`, 4], [`a\n${rows}`, 127], [`~~~\n${stars}\n~~~\n${stars}`, 4]] as const) assert.equal(says(text), `report.md: line ${line} takes a paragraph past 500 unescaped * _ ~ characters`)
})

test('a table ends the paragraph before it, and lines that only look like a table do not', () => {
  const half = '*a '.repeat(300)
  for (const table of ['| a | b |\n|---|---|\n| c | d |', 'a | b\n---|---\nc | d']) assert.equal(says(`${half}\n${table}\n# ${half}`), null)
  for (const lines of ['| a | b |\n| c | d |', '| a | b |\n|---|', '\\| a \\| b \\|\n---|---', '`a | b`\n---|---|---']) assert.equal(says(`${half}\n${lines}\n${half}`), `report.md: line ${lines.split('\n').length + 2} takes a paragraph past 500 unescaped * _ ~ characters`, lines)
})

const inPieces = (text: string) => {
  const lines = text.split('\n')
  const [pieces, whole] = [pastLimit(lines), pastLimit(lines, Math.ceil(lines.length / 8))]
  assert.deepEqual(pieces, whole)
  return whole && whole.line + 1
}

test('a table that starts on the last line of a piece reads as in the whole text', () => {
  const [code, half, rest] = [`~~~\n${'*a '.repeat(501)}\n~~~`, '*a '.repeat(300), 'Words\n\n'.repeat(60)]
  const start = [code, '', code, ...Array.from({ length: 15 }, () => ''), `# ${half}`].join('\n')
  assert.equal(start.split('\n').length, 23)
  assert.equal(inPieces(`${start}\n${half} | b\n---|---\nc | d\n\n${rest}`), null)
  assert.equal(inPieces(`${start}\n${half} | b\nc | d\n\n${rest}`), 24)
})

test('a limit that is passed behind a long code block is found on the same line as in the whole text', () => {
  const [stars, rest] = ['*a '.repeat(501), 'Words\n\n'.repeat(400)]
  const code = `~~~\n${`${stars}\n`.repeat(100)}~~~\n`
  assert.equal(inPieces(`${code}${rest}`), null)
  assert.equal(inPieces(`${code}${stars}\n\n${rest}`), 103)
  assert.equal(inPieces(`${code}\n${code}${'*b\n'.repeat(501)}\n${rest}`), 706)
})

test('each item of a list has the limits of a paragraph for itself', () => {
  const [items, long] = ['- A **word** in bold\n'.repeat(300), '*a '.repeat(501)]
  for (const list of [items, items.replaceAll('- ', '* '), items.replaceAll('- ', '+ '), `Part\n${items}`, '- **a**\n  - **b**\n'.repeat(150), '- | *a* |\n'.repeat(300)]) assert.equal(says(list), null)
  for (const [text, line] of [[`${items}- ${long}\n${items}`, 301], [`- a\n${'  *b\n'.repeat(501)}`, 502], [`${items}${'c **d** e\n'.repeat(126)}`, 425], [`a\n${'    - *b\n'.repeat(501)}`, 502]] as const) assert.equal(says(text), `report.md: line ${line} takes a paragraph past 500 unescaped * _ ~ characters`)
})

const longOf = (part: string) => part.repeat(Math.ceil(100_000 / part.length))

function inShortTime<T>(name: string, work: () => T): T {
  const started = performance.now()
  const result = work()
  const took = performance.now() - started
  assert.ok(took < 5_000, `${JSON.stringify(name)} took ${Math.round(took)} ms`)
  return result
}

test('a long title gives a file name in a short time, cut at a whole character', () => {
  for (const part of ['.', ' ', '. ', '/', '\u0001', 'e\u0301']) {
    const name = inShortTime(part, () => fileNameFor(`Report${longOf(part)}end`, 'Untitled', 'docx'))
    assert.match(name, /^Report.*\.docx$/)
    assert.ok(Array.from(name).length <= 125)
  }
  assert.equal(inShortTime('no letters', () => fileNameFor(longOf('. '), 'Untitled', 'docx')), 'Untitled.docx')
  assert.equal(inShortTime('late letters', () => fileNameFor(`${longOf('. ')}Report`, 'Untitled', 'docx')), 'Report.docx')
  for (const [title, name] of [['e\u0301', 'é'], ['😀', '😀']] as const) assert.equal(fileNameFor(title.repeat(200), 'Untitled', 'docx'), `${name.repeat(120)}.docx`)
})

test('a long text with damaged marks is read in a short time, and its words stay', () => {
  for (const part of ['<a ', '</a ', '<a "', "<a '", '<a "\'', '<a b="', '<!--', '<', '<b>', '</b>', '<i>a']) {
    assert.deepEqual(inShortTime(part, () => htmlToRuns(`<b>first</b> ${longOf(part)}`))[0], { text: 'first', b: 1 })
  }
  inShortTime('one long tag', () => htmlToRuns(`<${longOf('a')} ">`))
  assert.equal(textOf(inShortTime('marks closed by others', () => htmlToRuns(`${'<b>'.repeat(30_000)}${'</i>'.repeat(30_000)}end`))), 'end')
})

test('a long report with damaged marks is read or refused in a short time', () => {
  for (const part of ['<!--', '<?', '<!a ', '<!a <? <!--', ' ']) {
    for (const start of ['text ', '<div>']) inShortTime(`${start}${part}`, () => markdownToBlocks(`${start}${longOf(part)}end`))
  }
  for (const part of ['<a ', '<a "']) inShortTime(`<div>${part}`, () => markdownToBlocks(`<div>${longOf(part)}end`))
  inShortTime('one long tag', () => markdownToBlocks(`text <${longOf('a')} b="x>y">`))
})

test('a report that is past a limit near its start is refused in a short time, whatever follows', () => {
  for (const part of ['*a*\n', `${'*word* '.repeat(12)}\n`, '*a* ', '1. *a*\n', '> *a*\n', '*a*\n---\n', '# *a*\n', '| *a* |\n']) {
    const refused = inShortTime(part, () => says(`a\n${part.repeat(Math.floor((LIMITS.markdownBytes - 2) / part.length))}`))
    assert.match(refused ?? '', /^report\.md: line \d+ takes a paragraph past 500 /, part)
  }
})

const SIGNS = ['👋', '👨‍👩‍👧', '🇻🇳', 'ế'.normalize('NFD')]
const bytesOf = (value: unknown) => new TextEncoder().encode(JSON.stringify(value))

test('a file name, a font and what a run says about its checks and issues end with a whole sign', () => {
  for (const sign of SIGNS) for (let room = 1; room < sign.length; room++) {
    const kept = (most: number) => 'x'.repeat(most - room)
    const long = (most: number) => `${kept(most)}${sign} and more`
    if (sign === sign.normalize('NFC')) assert.equal(pageFormat({ font: long(64) }).font, kept(64))
    const checks = readChecks(bytesOf({ checks: [{ says: long(499), where: long(99), source: long(299), quote: long(599) }] }))
    assert.deepEqual(checks, { ran: true, entries: [{ says: `${kept(499)}…`, where: `${kept(99)}…`, source: `${kept(299)}…`, quote: `${kept(599)}…` }] })
    const [issue] = readProposals(bytesOf({ issues: [{ title: long(119), description: long(999) }] })) ?? []
    assert.deepEqual([issue?.title, issue?.description], [`${kept(119)}…`, `${kept(999)}…`])
  }
  for (const [sign, before] of [['👨‍👩‍👧', 118], ['🇻🇳', 119], ['👍🏽', 119]] as const) assert.equal(fileNameFor(`${'x'.repeat(before)}${sign} and more`, 'Untitled', 'docx'), `${'x'.repeat(before)}.docx`)
})

test('the fields and the names of a template end with a whole sign', async () => {
  const account = 'acct_1' as AccountId
  for (const sign of SIGNS) for (let room = 1; room < sign.length; room++) {
    const kept = (most: number) => 'x'.repeat(most - room)
    const long = (most: number) => `${kept(most)}${sign} and more`
    const rows: Record<string, Record<string, unknown>> = {
      documents: { title: 'Plan', kind: 'document', body: [], template: 't1', fields: { client: long(2_000) } },
      documentTemplates: { name: long(200), summary: long(300), fields: [{ id: 'client', label: long(100) }] },
    }
    const recordOf = (collection: string, id: string) => ({ collection, id, rev: 1, deleted: false, data: rows[collection] }) as unknown as WorkspaceRecord
    const handle = {
      get: async (_account: AccountId, collection: string, id: string) => recordOf(collection, id),
      list: async (_account: AccountId, collection: string) => [recordOf(collection, 't1')],
    } as unknown as WorkspaceHandle
    assert.equal((await exportTemplate(handle, account, docState(recordOf('documents', 'd1'))!))?.fields['client'], kept(2_000))
    assert.equal((await chosenTemplate(handle, account, bytesOf({ template: 't1', fields: { client: long(2_000) } }), null, {}))?.fields['client'], kept(2_000))
    const listed = await templateChoices(handle, account)
    for (const said of [`“${kept(200)}”`, `, ${kept(300)} Fields:`, `(${kept(100)})`]) assert.ok(listed?.includes(said), said)
  }
})
