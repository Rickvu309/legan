import assert from 'node:assert/strict'
import { test } from 'node:test'
import { htmlToText, longHtmlToText } from './html.ts'
import { quotesLegan, saysSomething } from './words.ts'

test('links stay readable: the address follows the words, once, without a mail service’s wrapper', () => {
  assert.equal(htmlToText('See <a href="https://a.example/x?a=1&amp;b=2">the lease</a>, <a href="https://a.example/">a.example</a> and <a href="#top">top</a>.'), 'See the lease (https://a.example/x?a=1&b=2), a.example and top.')
  assert.equal(htmlToText('<a href="https://eur01.safelinks.protection.outlook.com/?url=https%3A%2F%2Fa.example%2Flease&amp;data=05">Lease</a>'), 'Lease (https://a.example/lease)')
  assert.equal(htmlToText('Mara &lt;<a href="mailto:mara@a.example">mara@a.example</a>&gt;'), 'Mara <mara@a.example>')
})

test('a table keeps one line for each row, also when its cells hold paragraphs', () => {
  assert.equal(htmlToText('<table>\n<tr><th>Item</th><th>Fee</th></tr>\n<tr><td><p>Deposit</p></td>\n<td><p>1,200</p></td></tr><tr><td>Notice</td><td></td><td>60 days</td></tr></table>After'), 'Item | Fee\nDeposit | 1,200\nNotice | | 60 days\n\nAfter')
})

test('paragraphs, lists, quotes and characters read as they did in the mail', () => {
  assert.equal(htmlToText('<p>One</p>\n<p>Two<br>lines</p><ol><li><p>First</p></li><li>Second<ul><li>Inside</li></ul></li></ol>'), 'One\n\nTwo\nlines\n\n1. First\n2. Second\n  - Inside')
  assert.equal(htmlToText('<div>On Monday Mara wrote:</div><blockquote><p>One</p><p>Two</p></blockquote><p>Mine</p>'), 'On Monday Mara wrote:\n\n> One\n>\n> Two\n\nMine')
  assert.equal(htmlToText('5 < 6 &amp;&nbsp;7 &#150; it&#146;s &eacute; &notaname; 😀'), '5 < 6 & 7 – it’s é &notaname; 😀')
})

test('hidden and white text is text; styles, scripts and comments are not', () => {
  assert.equal(htmlToText('<style>p{color:red}</style><!--[if mso]><p>office</p><![endif]--><script>x("<p>no</p>")</script><div style="display:none">hidden</div><div style="color:#fff">white</div>'), 'hidden\nwhite')
})

test('broken markup loses no text and takes no longer than its length', () => {
  assert.equal(htmlToText('<style>Please read'), 'Please read')
  assert.equal(htmlToText('Before <!-- never closed, after'), 'Before never closed, after')
  const started = performance.now()
  for (const piece of ['<!--', '<a href="', '<style>', '<', '<blockquote>x', '<td>', '<td>a', '<ul><li>', '<img alt="a">', '<b>x</b> ', '&#', ' \n', '<blockquote>\n', '<td>&nbsp;', '<blockquote><p>&nbsp;']) {
    htmlToText(piece.repeat(100_000))
    for (const inside of ['<pre>', `${'<blockquote>'.repeat(10)}<pre>`]) htmlToText(inside + piece.repeat(20_000))
  }
  assert.ok(performance.now() - started < 15_000)
})

const said = (text: string, subject = 'Fwd: Lease') => saysSomething({ text, subject, name: 'An Nguyen', files: [] })
const header = 'From: Mara <mara@a.example>\nSent: Monday\nSubject: Lease\n\nCan he?'

test('the start of a long page reads as it does in the whole page, and the server goes on meanwhile', async () => {
  const pieces = ['<p>Drop &amp; keep</p>', '\n\n', ' ', '&nbsp;', '<br>', '<br><br><br>', 'a b ', '<b>x</b> y', '<td>cell', '<tr>', '<ul><li>one', '</ul>', '<a href="https://a.example/x">site</a>', '<img alt="logo">', '<pre>\r\n a\r\n</pre>', '<blockquote>q', '</blockquote>', '\u200b', '<', '\u{1f600}']
  for (let first = 0; first < 200; first++) {
    const html = Array.from({ length: 300 }, (_, i) => pieces[(first * 7 + i * i * (first + 3) + i) % pieces.length]).join('')
    const whole = htmlToText(html)
    for (const enough of [0, 1, 40, 500]) assert.equal((await longHtmlToText(html, enough)).slice(0, enough), whole.slice(0, enough))
    assert.equal((await longHtmlToText(html, whole.length - 1)).length, whole.length)
  }
  const words = 'a &amp; b\r\n'.repeat(5000)
  for (const wrap of ['', '<pre>']) {
    const lines = words.replaceAll('&amp;', '&').replaceAll('\r', '').trim()
    assert.equal(htmlToText(wrap + words), wrap ? lines : lines.replaceAll('\n', ' '))
  }
  assert.ok((await longHtmlToText(`${'<blockquote>'.repeat(10)}<pre>${'\n'.repeat(5_000_000)}`, 200_000)).length < 1_000_000, 'quoted lines count, also when they are empty')
  assert.ok((await longHtmlToText('<td>&nbsp;'.repeat(500_000), 200_000)).length < 300_000, 'cells count, also when they are empty')
  let turns = 0
  const timer = setInterval(() => turns++, 1)
  await longHtmlToText('<b>'.repeat(1_000_000), 200_000)
  clearInterval(timer)
  assert.ok(turns > 1)
})

test('the person’s own words are found above, below and without a quote', () => {
  assert.equal(said(`Please answer this mail:\n\n${header}`), true)
  assert.equal(said(header), false)
  assert.equal(said('> Can he?\n\nPlease answer Mara.'), true)
  assert.equal(said('On 14 December Mara wrote:\n\n> Can he?\n'), false)
  assert.equal(said('Name: Mara\nPhone: 0000\nMake a contact card.'), true)
  assert.equal(said(`Thanks,\nAn Nguyen\n\n${header}`), false)
})

test('a quote is Legan’s own only when Legan is its sender', () => {
  assert.equal(quotesLegan('Shorter\n\nFrom: Legan <task@in.legan.app>\nSent: Monday\nSubject: Lease\n\nDone.', 'in.legan.app'), true)
  assert.equal(quotesLegan('Shorter\n\nFrom: Mara <mara@a.example>\nTo: Legan <task@in.legan.app>\nSubject: Lease\n\nCan he?', 'in.legan.app'), false)
  assert.equal(quotesLegan('On Monday 14, Legan\n<task@in.legan.app> wrote:\n> Done.', 'in.legan.app'), true)
})
