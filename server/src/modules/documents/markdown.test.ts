import assert from 'node:assert/strict'
import { test } from 'node:test'
import { assertLinearWork } from '../../platform/testing/index.ts'
import { ConvertError, exportFile, readReport, writeReport } from './convert.ts'
import { blocksToMarkdown, markdownToBlocks } from './markdown.ts'
import { parseDocumentBody, type Block, type DocumentBody } from './model.ts'

function blocks(markdown: string): DocumentBody {
  const result = markdownToBlocks(markdown)
  if (!result.ok) assert.fail(result.problems.map(p => p.message).join('\n'))
  return result.value
}

const strip = (body: DocumentBody) => body.map(({ id: _id, by: _by, ...rest }) => rest)

const EDITOR: DocumentBody = [
  { id: 'b1', type: 'h', level: 1, text: 'Báo cáo thẩm định' },
  { id: 'b2', type: 'h', text: 'I. Tóm tắt' },
  { id: 'b3', type: 'h', level: 3, text: 'Chi tiết' },
  { id: 'b4', type: 'p', text: 'Doanh thu đạt 1.250 tỷ đồng, tăng 18%.' },
  { id: 'b5', type: 'p', text: 'Đậm, nghiêng, gạch, gạch chân, mã và liên kết.', html: '<b>Đậm</b>, <i>nghiêng</i>, <s>gạch</s>, <u>gạch chân</u>, <code>mã</code> và <a href="https://legan.app/a?b=1&amp;c=2">liên kết</a>.' },
  { id: 'b6', type: 'p', text: 'Dòng một\nDòng hai' },
  { id: 'b7', type: 'p', text: '' },
  { id: 'b8', type: 'li', text: 'Ý thứ nhất' },
  { id: 'b9', type: 'li', text: 'Ý thứ hai', html: '<b>Ý</b> thứ hai' },
  { id: 'b10', type: 'check', done: true, text: 'Đã rà soát' },
  { id: 'b11', type: 'check', done: false, text: '' },
  { id: 'b12', type: 'ol', text: 'Bước một' },
  { id: 'b13', type: 'ol', text: 'Bước hai' },
  { id: 'b14', type: 'quote', text: 'Bảo mật, đặc quyền luật sư và khách hàng.' },
  { id: 'b15', type: 'callout', text: 'Cần đối chiếu bản gốc.' },
  { id: 'b16', type: 'code', text: 'const a = `x`\n  return **a**' },
  { id: 'b17', type: 'table', text: '', rows: [['Rủi ro', 'Mức độ'], ['Mất quyền | gia hạn', 'Cao'], ['', 'Dòng 1\nDòng 2']] },
  { id: 'b18', type: 'issue', ref: 'MKT-1' },
  { id: 'b19', type: 'doc', ref: 'q1 brief/2026' },
  { id: 'b20', type: 'ol', text: 'Danh sách mới' },
]

const EDITOR_MD = `# Báo cáo thẩm định

## I. Tóm tắt

### Chi tiết

Doanh thu đạt 1.250 tỷ đồng, tăng 18%.

**Đậm**, *nghiêng*, ~~gạch~~, <u>gạch chân</u>, \`mã\` và [liên kết](https://legan.app/a?b=1&c=2).

Dòng một<br>Dòng hai

<br>

- Ý thứ nhất
- **Ý** thứ hai
- [x] Đã rà soát
- [ ]

1. Bước một
2. Bước hai

> Bảo mật, đặc quyền luật sư và khách hàng.

> [!NOTE]
> Cần đối chiếu bản gốc.

\`\`\`
const a = \`x\`
  return **a**
\`\`\`

| Rủi ro | Mức độ |
| --- | --- |
| Mất quyền \\| gia hạn | Cao |
|  | Dòng 1<br>Dòng 2 |

[MKT-1](legan:issue/MKT-1)

[q1 brief/2026](legan:doc/q1%20brief%2F2026)

1. Danh sách mới
`

test('blocks become the Markdown an agent reads, exactly', () => {
  assert.equal(blocksToMarkdown(EDITOR), EDITOR_MD)
})

test('that Markdown becomes the same blocks again, ids aside', () => {
  const canonicalTable = EDITOR.map(b => (b.type === 'table' ? { id: b.id, type: b.type, rows: b.rows } : b))
  assert.deepEqual(strip(blocks(EDITOR_MD)), strip(canonicalTable))
})

test('passing the previous body keeps the ids and authors of blocks that did not change', () => {
  const previous: DocumentBody = [
    { id: 'keep', type: 'p', text: 'Giữ nguyên', by: 'legan' },
    { id: 'gone', type: 'p', text: 'Bị xoá' },
    { id: 'md1', type: 'li', text: 'Mục' },
  ]
  const result = markdownToBlocks('Giữ nguyên\n\nMới\n\n- Mục\n', { previous, by: 'legan' })
  assert.ok(result.ok)
  assert.deepEqual(result.value, [
    { id: 'keep', type: 'p', text: 'Giữ nguyên', by: 'legan' },
    { id: 'md2', type: 'p', text: 'Mới', by: 'legan' },
    { id: 'md1', type: 'li', text: 'Mục' },
  ])
})

test('an empty document is an empty file, and an empty file is an empty document', () => {
  assert.equal(blocksToMarkdown([]), '')
  assert.deepEqual(blocks(''), [])
  assert.deepEqual(blocks('\n\n   \n'), [])
})

test('Vietnamese in decomposed form comes out precomposed, both ways', () => {
  const precomposed = 'Tiếng Việt có dấu: ắ ặ ề ộ ữ'
  const decomposed = precomposed.normalize('NFD')
  assert.notEqual(precomposed, decomposed)
  assert.deepEqual(strip(blocks(decomposed)), [{ type: 'p', text: precomposed }])
  assert.deepEqual(strip(blocks(precomposed)), [{ type: 'p', text: precomposed }])
  assert.equal(blocksToMarkdown([{ id: 'a', type: 'p', text: decomposed }]), precomposed + '\n')
})

test('characters that mean something in Markdown stay plain text', () => {
  const tricky = [
    '# not a heading', '- not a list', '+ not a list', '1. not a list', '2024) năm', '> not a quote', '=== not a rule',
    '*a* _b_ ~c~ `d` [e](f) <b>g</b> \\h | i', 'C# ends with #', '&amp; &copy; & AT&T', '  two leading spaces', 'trailing spaces  ',
    '[ ] not a task', '[!NOTE] not a callout', '<br>', '---', '    four spaces', '\tTab',
  ]
  for (const text of tricky) {
    for (const type of ['p', 'h', 'li', 'ol', 'quote', 'callout', 'check'] as const) {
      const block = (type === 'check' ? { id: 'x', type, done: false, text } : { id: 'x', type, text }) as Block
      const md = blocksToMarkdown([block])
      assert.deepEqual(strip(blocks(md)), strip([block]), `${type} ${JSON.stringify(text)} via ${JSON.stringify(md)}`)
    }
    const table: Block = { id: 't', type: 'table', rows: [[text, 'x'], ['y', text]] }
    assert.deepEqual(strip(blocks(blocksToMarkdown([table]))), strip([table]), `table ${JSON.stringify(text)}`)
  }
})

test('marks that Markdown cannot spell fall back to inline tags and still come back', () => {
  const cases: Block[] = [
    { id: 'a', type: 'p', text: 'bold space x', html: '<b>bold </b>space x' },
    { id: 'b', type: 'p', text: '"quoted"word', html: '<b>"quoted"</b>word' },
    { id: 'c', type: 'p', text: 'intra word bold', html: 'in<b>tra</b> word <i>bo</i>ld' },
    { id: 'd', type: 'p', text: 'line\nbreak', html: '<code>line\nbreak</code>' },
    { id: 'e', type: 'p', text: 'all marks', html: '<a href="https://x.vn/(a)"><code><b><i><u><s>all</s></u></i></b></code></a> marks' },
    { id: 'f', type: 'p', text: ' `tick` ', html: '<code> `tick` </code>' },
    { id: 'g', type: 'p', text: 'a*b*c', html: 'a<i>*b*</i>c' },
  ]
  for (const b of cases) assert.deepEqual(strip(blocks(blocksToMarkdown([b]))), strip([b]), JSON.stringify(b))
})

test('random marked text survives the round trip', () => {
  let seed = 7
  const rand = (n: number) => { seed = (seed * 1103515245 + 12345) % 2 ** 31; return seed % n }
  const pieces = ['a', 'ắ', ' ', '*', '_', '~', '`', '[', ']', '(', ')', '<', '>', '&', '#', '|', '\\', '!', '.', '1', '-', '\n', '"', 'x y']
  const marks = ['b', 'i', 'u', 's', 'code'] as const
  for (let n = 0; n < 400; n++) {
    let html = ''
    let text = ''
    for (let k = 1 + rand(5); k > 0; k--) {
      let piece = ''
      for (let c = 1 + rand(4); c > 0; c--) piece += pieces[rand(pieces.length)]
      text += piece
      const escaped = piece.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      const on = marks.filter(() => rand(3) === 0)
      html += on.map(m => `<${m}>`).join('') + escaped + on.toReversed().map(m => `</${m}>`).join('')
    }
    const block: Block = { id: 'r', type: (['p', 'li', 'quote', 'h'] as const)[rand(4)] ?? 'p', text, html }
    const result = parseDocumentBody([block])
    assert.ok(result.ok)
    const back = blocks(blocksToMarkdown([block]))
    assert.equal(back.length, 1, JSON.stringify(block))
    const want = blocks(blocksToMarkdown(back))
    assert.deepEqual(strip(back), strip(want), JSON.stringify(block))
    assert.equal(back[0] && 'text' in back[0] ? back[0].text : null, text, JSON.stringify(block))
    const table: Block = { id: 't', type: 'table', rows: [['Đầu', 'mục'], [text, 'x']], cellHtml: [[null, null], [html, null]] }
    const [again] = blocks(blocksToMarkdown([table]))
    assert.equal(again?.type === 'table' ? again.rows[1]?.[0] : null, text, JSON.stringify(table))
  }
})

const FORMATTED: Block = {
  id: 't', type: 'table',
  rows: [['Doanh nghiệp', 'Nguồn'], ['Viettel Post', 'Báo cáo và ước tính'], ['Delhivery', 'Không có']],
  cellHtml: [[null, null], ['<b>Viettel Post</b>', '<a href="https://nguon.vn/a?x=1">Báo cáo</a> và <i>ước tính</i>'], [null, null]],
}
const FORMATTED_MD = '| Doanh nghiệp | Nguồn |\n| --- | --- |\n| **Viettel Post** | [Báo cáo](https://nguon.vn/a?x=1) và *ước tính* |\n| Delhivery | Không có |\n'

test('a stored table with links and marks in its cells reaches the agent whole, and comes back whole from an edit elsewhere in the document', () => {
  assert.equal(blocksToMarkdown([FORMATTED]), FORMATTED_MD)
  const back = markdownToBlocks(`Mở đầu.\n\n${FORMATTED_MD}\n| Mới |\n| --- |\n| [x](javascript:alert) **y** |\n`, { previous: [FORMATTED] })
  assert.ok(back.ok)
  assert.deepEqual(back.value[1], FORMATTED)
  assert.deepEqual(strip(back.value)[2], { type: 'table', rows: [['Mới'], ['x y']], cellHtml: [[null], ['x <b>y</b>']] })
})

test('links and marks an agent writes in a table cell are stored with the table', () => {
  assert.deepEqual(strip(blocks(FORMATTED_MD)), strip([FORMATTED]))
  assert.equal(blocksToMarkdown(blocks(FORMATTED_MD)), FORMATTED_MD)
})

const sourceLink = (n: number) => `<a href="https://nguon.vn/${n}">Xem nguồn</a>`

test('a table whose marks no longer fit it is read as plain text, and the document is still accepted', () => {
  const rows = [['Nguồn'], ['Xem nguồn'], ['Xem nguồn']]
  const plain = blocksToMarkdown([{ id: 't', type: 'table', rows }])
  for (const cellHtml of [[[null], [sourceLink(1)], [sourceLink(2)], [sourceLink(3)]], [[null], [sourceLink(1), sourceLink(2)], [sourceLink(3)]]]) {
    const stored = parseDocumentBody([{ id: 't', type: 'table', rows, cellHtml }])
    assert.ok(stored.ok)
    assert.equal(blocksToMarkdown(stored.value), plain)
  }
  assert.equal(blocksToMarkdown([{ id: 't', type: 'table', rows, cellHtml: [[null], [sourceLink(1)]] }]), '| Nguồn |\n| --- |\n| [Xem nguồn](https://nguon.vn/1) |\n| Xem nguồn |\n')
})

const linkTable = (n: number) => `| Nguồn |\n| --- |\n| [Xem](https://nguon.vn/${n}) |\n`

test('a table an agent did not touch keeps its id, and one whose link changed does not pass as unchanged', () => {
  const previous: DocumentBody = [{ id: 'mine', by: 'me', type: 'table', rows: [['Nguồn'], ['Xem']], cellHtml: [[null], ['<a href="https://nguon.vn/1">Xem</a>']] }]
  const same = markdownToBlocks(linkTable(1), { previous, by: 'legan' })
  const changed = markdownToBlocks(linkTable(2), { previous, by: 'legan' })
  assert.deepEqual([same.ok && same.value[0]?.id, same.ok && same.value[0]?.by], ['mine', 'me'])
  assert.deepEqual([changed.ok && changed.value[0]?.id, changed.ok && changed.value[0]?.by], ['md1', 'legan'])
})

test('Markdown the editor cannot hold is flattened, as documented', () => {
  const md = [
    '#### Level four', '',
    'Setext', '======', '',
    'Soft', 'wrapped line', '',
    '- outer', '  - inner', '    1. deeper', '- second', '',
    '3. starts at three', '',
    '- item with', '', '  two paragraphs', '',
    '> quote', '>', '> second paragraph', '> - list in quote', '',
    '***', '',
    '![alt text](https://x.vn/a.png) and <sup>tag</sup>', '',
    '[ref link][r]', '',
    '[r]: https://legan.app', '',
    '<div>raw <b>html</b> block</div>', '',
    '[bad](javascript:alert(1)) [mail](mailto:a@b.vn)', '',
    '    indented code', '',
    '```js', 'fenced', '```', '',
    '| a | b |', '|:--|--:|', '| 1 |', '| 1 | 2 | 3 |',
  ].join('\n')
  assert.deepEqual(strip(blocks(md)), [
    { type: 'h', level: 3, text: 'Level four' },
    { type: 'h', level: 1, text: 'Setext' },
    { type: 'p', text: 'Soft wrapped line' },
    { type: 'li', text: 'outer' },
    { type: 'li', text: 'inner' },
    { type: 'ol', text: 'deeper' },
    { type: 'li', text: 'second' },
    { type: 'ol', start: 3, text: 'starts at three' },
    { type: 'li', text: 'item with\ntwo paragraphs' },
    { type: 'quote', text: 'quote' },
    { type: 'quote', text: 'second paragraph' },
    { type: 'li', text: 'list in quote' },
    { type: 'p', text: 'alt text and tag' },
    { type: 'p', text: 'ref link', html: '<a href="https://legan.app">ref link</a>' },
    { type: 'p', text: 'raw html block' },
    { type: 'p', text: 'bad mail', html: 'bad <a href="mailto:a@b.vn">mail</a>' },
    { type: 'code', text: 'indented code' },
    { type: 'code', text: 'fenced' },
    { type: 'table', rows: [['a', 'b'], ['1', ''], ['1', '2']] },
  ])
})

test('a very long table survives both ways', () => {
  const rows = [['STT', 'Tên', 'Giá trị'], ...Array.from({ length: 4000 }, (_, i) => [String(i + 1), `Hàng số ${i + 1}`, `${(i * 1.5).toFixed(1)}%`])]
  const body: DocumentBody = [{ id: 't', type: 'table', rows }]
  const md = blocksToMarkdown(body)
  assert.equal(md.split('\n').length, 4003)
  assert.deepEqual(blocks(md), [{ id: 'md1', type: 'table', rows }])
})

function refuse(md: string, message: string) {
  const result = markdownToBlocks(md)
  assert.equal(result.ok, false)
  if (!result.ok) assert.deepEqual(result.problems.map(p => p.message), [message])
}

function refusing(make: (size: number) => string, message: string) {
  return (size: number) => {
    const md = make(size)
    refuse(md, message)
    return () => markdownToBlocks(md)
  }
}

test('hostile Markdown is refused with a reason', () => {
  refuse('a'.repeat(500_001), 'report.md: is larger than 0.5 MB')
  refuse('x\n' + '>'.repeat(10_000) + ' deep', 'report.md: line 2 nests quotes or lists more than 16 levels deep')
  refuse(Array.from({ length: 30 }, (_, i) => '  '.repeat(i) + '- x').join('\n'), 'report.md: line 26 is indented more than 48 spaces')
  refuse('- '.repeat(40) + 'x', 'report.md: line 1 nests quotes or lists more than 16 levels deep')
  refuse('['.repeat(100_000) + 'a', 'report.md: line 1 opens more than 32 square brackets without closing them')
  refuse('[a]'.repeat(100_000), 'report.md: line 1 takes a paragraph past 500 square brackets')
  refuse('_*'.repeat(20_000), 'report.md: line 1 takes a paragraph past 500 unescaped * _ ~ characters')
  refuse('a\n' + '**a_'.repeat(1_000), 'report.md: line 2 takes a paragraph past 500 unescaped * _ ~ characters')
  refuse(Array.from({ length: 20_001 }, (_, i) => `p${i}`).join('\n\n'), 'document is too long: at most 20,000 items')
})

test('hostile Markdown is refused before the parser, in work that grows in step with its size', () => {
  assertLinearWork('oversized', refusing(n => 'a'.repeat(n), 'report.md: is larger than 0.5 MB'), 500_001)
  assertLinearWork('deep quotes', refusing(n => 'x\n' + '>'.repeat(n) + ' deep', 'report.md: line 2 nests quotes or lists more than 16 levels deep'), 20)
  assertLinearWork('deep indent', refusing(n => Array.from({ length: n }, (_, i) => '  '.repeat(i % 30) + '- x').join('\n'), 'report.md: line 26 is indented more than 48 spaces'), 30)
  assertLinearWork('deep lists', refusing(n => '- '.repeat(n) + 'x', 'report.md: line 1 nests quotes or lists more than 16 levels deep'), 40)
  assertLinearWork('open brackets', refusing(n => '['.repeat(n) + 'a', 'report.md: line 1 opens more than 32 square brackets without closing them'), 40)
  assertLinearWork('many brackets', refusing(n => '[a]'.repeat(n), 'report.md: line 1 takes a paragraph past 500 square brackets'), 600)
  assertLinearWork('many delimiters', refusing(n => '_*'.repeat(n), 'report.md: line 1 takes a paragraph past 500 unescaped * _ ~ characters'), 300)
  assertLinearWork('delimiters after a line', refusing(n => 'a\n' + '**a_'.repeat(n), 'report.md: line 2 takes a paragraph past 500 unescaped * _ ~ characters'), 200)
})

test('large but ordinary Markdown parses and serialises in work that grows in step with its size', () => {
  const para = 'Đoạn văn **đậm** với *nghiêng*, `mã`, [liên kết](https://legan.app) và [ngoặc] lẻ * sao _ gạch.'
  const document = (n: number) => Array.from({ length: n }, (_, i) => (i % 10 === 0 ? `## Mục ${i}` : para)).join('\n\n')
  const parsed = new Map<number, DocumentBody>()
  assertLinearWork('parse', n => { const text = document(n); return () => parsed.set(n, blocks(text)) }, 250)
  const written = new Map<number, string>()
  assertLinearWork('serialise', n => { const body = parsed.get(n) ?? blocks(document(n)); return () => written.set(n, blocksToMarkdown(body)) }, 250)
  const body = parsed.get(2000) ?? assert.fail('the parse growth check reads 2000 paragraphs')
  assert.deepEqual(strip(blocks(written.get(2000) ?? assert.fail('the serialise growth check writes 2000 paragraphs'))), strip(body))
  const code = '```\n' + '[_*~'.repeat(20_000) + '\n```'
  assert.deepEqual(strip(blocks(code)), [{ type: 'code', text: '[_*~'.repeat(20_000) }])
  const table = '| a | b |\n|---|---|\n' + Array.from({ length: 3000 }, () => '| [x] _y_ | *z* |').join('\n')
  assert.equal(blocks(table).length, 1)
  assert.ok(markdownToBlocks('![a]('.repeat(30) + 'x').ok)
  const nasty: [string, (n: number) => string, number][] = [
    ['stars and words', n => '*a '.repeat(n), 600],
    ['underscores and stars', n => '_*'.repeat(n), 1_000],
    ['strong and underscore', n => '**a_'.repeat(n), 600],
    ['tildes', n => '~a'.repeat(n), 1_900],
    ['backticks', n => '`' + 'a``'.repeat(n), 7_500],
    ['angle brackets', n => '<'.repeat(n), 25_000],
    ['bracket pairs', n => '[a]'.repeat(n), 1_900],
    ['image openers', n => '![a]('.repeat(n) + 'x', 30],
  ]
  for (const [label, make, size] of nasty) assertLinearWork(label, n => { const text = make(n); return () => markdownToBlocks(text) }, size)
})

test('wrong input types are refused, not thrown', () => {
  const result = markdownToBlocks(42 as unknown as string)
  assert.deepEqual(result, { ok: false, problems: [{ path: [], where: 'report.md', message: 'report.md: must be text' }] })
})

test('control characters are dropped and line endings normalised', () => {
  assert.deepEqual(strip(blocks('a\u0000b\u0007c\r\n\r\nd\re')), [{ type: 'p', text: 'abc' }, { type: 'p', text: 'd e' }])
  assert.equal(blocksToMarkdown([{ id: 'a', type: 'p', text: 'x\u0001y\rz' }]), 'xy<br>z\n')
})

test('a stored body is validated with named, located problems', () => {
  const result = parseDocumentBody([
    { id: 'a', type: 'p', text: 'ok' },
    { id: 'a', type: 'p', text: 'dup' },
    { id: 'c', type: 'video', text: '' },
    { id: 'd', type: 'table', rows: [['a', 'b'], ['c']] },
    { id: 'e', type: 'check', text: 'x' },
    { id: 'f', type: 'h', level: 4, text: 'x', color: 'red' },
    'nope',
  ])
  assert.equal(result.ok, false)
  if (!result.ok) {
    assert.deepEqual(result.problems.map(p => p.message), [
      'block 3: type has an unknown type',
      'block 5: done must be a boolean',
      'block 6: level must be one of 1, 2, 3',
      'block 6: has unknown field "color"',
      'block 7: must be an object',
    ])
  }
  const second = parseDocumentBody([{ id: 'a', type: 'p', text: 'ok' }, { id: 'a', type: 'p', text: 'dup' }, { id: 'd', type: 'table', rows: [['a', 'b'], ['c']] }])
  assert.equal(second.ok, false)
  if (!second.ok) assert.deepEqual(second.problems.map(p => p.message), ['block 2: id "a" is already used by block 1', 'block 3: row 2 has 1 cells, but the first row has 2'])
})

const TURN = { line: 'downloads', account: 'a' } as const

test('a report is written and read again, and becomes a Word file and a deck', async () => {
  const text = await writeReport([{ type: 'p', id: 'p1', text: 'First line' }], TURN)
  assert.match(text, /First line/)
  const read = await readReport(text, [], 'agent', TURN)
  assert.ok(read.ok)
  assert.deepEqual(read.value.map(block => 'text' in block && block.text), ['First line'])
  const at = new Date(0).toISOString()
  const docx = await exportFile({ op: 'docx', title: 'Report', body: read.value, template: null, at })
  assert.equal(docx.fileName, 'Report.docx')
  const pptx = await exportFile({ op: 'pptx', title: 'Deck', slides: [], at })
  assert.equal(pptx.fileName, 'Deck.pptx')
})

test('a job the worker cannot convert is reported as failed, and the next job still runs', async () => {
  await assert.rejects(writeReport(null as unknown as DocumentBody, TURN), (error: unknown) => {
    assert.ok(error instanceof ConvertError)
    assert.equal(error.reason, 'failed')
    assert.notEqual(error.detail, 'unexpected_reply')
    return true
  })
  assert.match(await writeReport([{ type: 'p', id: 'p1', text: 'Next' }], TURN), /Next/)
})

test('a <br> at the end of a line starts the next line with its first word, not a space', () => {
  const read = markdownToBlocks('**To:** Ms. Ngọc<br>\n**From:** Your adviser<br>\nDate: 22 December')
  assert.ok(read.ok)
  const [block] = read.value
  assert.ok(block && 'text' in block)
  assert.equal(block.text, 'To: Ms. Ngọc\nFrom: Your adviser\nDate: 22 December')
})

const SHOWN: DocumentBody = [
  { id: 'one', type: 'p', text: 'Before' },
  { id: 'pic', type: 'picture', by: 'me', file: 'file_01', alt: 'The [new] kitchen, *seen* from the door!', width: 320, height: 200 },
  { id: 'two', type: 'p', text: 'After' },
]

const problemsIn = (markdown: string, previous: DocumentBody = SHOWN): string => {
  const read = markdownToBlocks(markdown, { previous })
  return read.ok ? '' : read.problems.map(item => item.message).join('\n')
}

test('a picture goes to Markdown and back with its id, size and words, also when it moves or its words change', () => {
  const markdown = blocksToMarkdown(SHOWN)
  assert.match(markdown, /^!\[.*\]\(picture:file_01\)$/m)
  assert.deepEqual(markdownToBlocks(markdown, { previous: SHOWN }), { ok: true, value: SHOWN })
  const [before = '', picture = '', after = ''] = markdown.trim().split('\n\n')
  assert.deepEqual(markdownToBlocks([picture, before, after].join('\n\n'), { previous: SHOWN }), { ok: true, value: [SHOWN[1], SHOWN[0], SHOWN[2]] })
  const renamed = markdownToBlocks([before, '![The old kitchen](picture:file_01)', after].join('\n\n'), { previous: SHOWN })
  assert.ok(renamed.ok)
  assert.deepEqual(renamed.value[1], { id: 'md1', type: 'picture', file: 'file_01', alt: 'The old kitchen', width: 320, height: 200 })
  const tight = markdownToBlocks([before, picture, after].join('\n'), { previous: SHOWN })
  assert.deepEqual(tight.ok && tight.value.map(block => block.type), ['p', 'picture', 'p'])
  const plain: DocumentBody = [{ id: 'pic', type: 'picture', file: 'file_02', alt: '', width: 1, height: 1 }]
  assert.deepEqual(markdownToBlocks(blocksToMarkdown(plain), { previous: plain }), { ok: true, value: plain })
})

test('Markdown can’t add a picture, show one twice, or hide one in a list or a sentence', () => {
  const markdown = blocksToMarkdown(SHOWN)
  assert.match(problemsIn(`${markdown}\n\n![Another](picture:file_99)`), /^picture:file_99: is not in the text you were given.*only a person can add one$/)
  assert.match(problemsIn(`${markdown}\n\n![Again](picture:file_01)`), /^picture:file_01: /)
  assert.match(problemsIn(markdown, []), /^picture:file_01: /)
  for (const hidden of ['- ![x](picture:file_01)', '**![x](picture:file_01)**', '| a |\n| --- |\n| ![x](picture:file_01) |']) assert.match(problemsIn(hidden), /Give it a line of its own/)
  assert.deepEqual(blocks('See ![a chart](https://example.com/a.png).').map(block => 'text' in block && block.text), ['See a chart.'])
})
