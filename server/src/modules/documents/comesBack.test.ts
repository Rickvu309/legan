import assert from 'node:assert/strict'
import { test } from 'node:test'
import { para } from './fixtures.testkit.ts'
import { inOrder } from './inOrder.ts'
import { blockRuns, runsToHtml } from './inline.ts'
import { blocksToMarkdown, markdownToBlocks } from './markdown.ts'
import { readBack } from './markdownText.ts'
import type { Block, DocumentBody } from './model.ts'
import { holdPictures, saidPictures } from './pictureWords.ts'
import { withUnseen } from './unseen.ts'

const isShut = (block: Block) => (block.type === 'issue' || block.type === 'doc') && block.ref.startsWith('SHUT')
const shut = (id: string): Block => ({ id, type: 'issue', ref: `SHUT-${id}` })
const red = (id: string, text: string): Block => ({ id, type: 'p', text, html: `<span style="color:red">${text}</span>` })
const given = (body: DocumentBody) => saidPictures(blocksToMarkdown(holdPictures(body).held))

async function saved(body: DocumentBody, change: (text: string) => string) {
  const shown = body.filter(block => !isShut(block))
  const read = await readBack(change(given(shown)), shown, (text, previous) => markdownToBlocks(text, { previous, reportCharts: true }))
  assert.ok(read.ok, JSON.stringify(read))
  return { ...read, body: withUnseen(read.body, { body, shown }) }
}

const byLegan = (body: DocumentBody, change: (text: string) => string): DocumentBody => {
  const read = markdownToBlocks(change(blocksToMarkdown(body)), { previous: body, by: 'legan', reportCharts: true })
  assert.ok(read.ok, JSON.stringify(read))
  return read.value
}

const ways = [['an outside agent', async (body: DocumentBody, change: (text: string) => string) => (await saved(body, change)).body], ['Legan', async (body: DocumentBody, change: (text: string) => string) => byLegan(body, change)]] as const

for (const [who, save] of ways) {
  test(`one changed line leaves every other block as it is stored, whatever Markdown makes of it (${who})`, async () => {
    const body: DocumentBody = [
      para('one', 'Một'),
      { id: 'lines', type: 'p', text: 'Mục:\n   thụt vào\n  \n\tnhé', html: '<b>Mục:\n   thụt </b>vào\n  \n\tnhé' },
      { id: 'cells', type: 'table', rows: [['a|b', 'c'], ['Xem', 'd']], cellHtml: [[null, null], ['<a href="https://a.vn/?q=x|y\\|z"><code><b>Xem</b></code></a>', null]] },
      { id: 'link', type: 'doc', ref: 'plan' },
      para('two', 'Hai'),
    ]
    for (const [word, at] of [['Một', 0], ['Hai', 4]] as const) {
      const next = await save(body, text => text.replace(word, 'Khác'))
      assert.deepEqual(next.map(block => (block.id === 'md1' ? 'new' : block)), body.with(at, 'new' as never))
    }
  })

  test(`of two equal texts the one that was not changed stays, with its colour (${who})`, async () => {
    const two = [red('red', 'Tổng'), para('plain', 'Tổng')]
    assert.deepEqual((await save(two, text => text.replace('Tổng', 'Khác'))).map(({ id }) => id), ['md1', 'plain'])
    assert.deepEqual((await save(two, () => 'Tổng\n\nKhác')).map(({ id }) => id), ['red', 'md1'])
    for (const three of [[para('plain', 'Tổng'), red('red', 'Tổng'), para('b', 'Cuối')], [...two, para('b', 'Cuối')]]) {
      assert.deepEqual(await save(three, text => text.replace('Tổng\n\n', '')), three.filter(({ id }) => id !== 'plain'))
      assert.deepEqual((await save(three, () => 'Tổng\n\nCuối mới')).map(({ id }) => id), ['red', 'md1'])
    }
    const more = [red('r1', 'Tổng'), para('p1', 'Tổng'), para('p2', 'Tổng'), red('r2', 'Tổng'), para('y', 'Giữa'), red('r3', 'Tổng')]
    assert.deepEqual((await save(more, () => 'Tổng\n\nTổng\n\nGiữa')).map(({ id }) => id), ['r1', 'r2', 'y'])
    assert.deepEqual((await save(more, () => 'Tổng\n\nGiữa\n\nTổng')).map(({ id }) => id), ['r1', 'y', 'r3'])
    assert.deepEqual((await save([para('x', 'Đầu'), para('p1', 'Tổng'), para('p2', 'Tổng')], () => 'Tổng')).map(({ id }) => id), ['p2'])
    const apart = [para('p', 'Tổng'), para('y', 'Giữa'), red('r', 'Tổng'), para('b', 'Cuối')]
    assert.deepEqual((await save(apart, () => 'Giữa\n\nTổng\n\nCuối')).map(({ id }) => id), ['y', 'r', 'b'])
    assert.deepEqual((await save(apart, () => 'Tổng\n\nGiữa\n\nCuối')).map(({ id }) => id), ['p', 'y', 'b'])
    const around = [para('a', 'Đầu'), ...two, para('b', 'Cuối')]
    assert.deepEqual((await save(around, () => 'Đầu mới\n\nTổng mới\n\nTổng\n\nCuối mới')).map(({ id }) => id), ['md1', 'md2', 'plain', 'md3'])
  })
}

test('Legan and the Factory may still rewrite text with a colour that Markdown can’t hold', () => {
  assert.deepEqual(byLegan([red('red', 'Tổng'), para('two', 'Hai')], text => text.replace('Tổng', 'Tổng cộng')), [{ ...para('md1', 'Tổng cộng'), by: 'legan' }, para('two', 'Hai')])
})

test('a block that is changed keeps the spaces after a line break and the address of a link in a table', async () => {
  const body: DocumentBody = [
    { id: 'lines', type: 'p', text: 'Mục:\n   thụt vào\n x', html: '<b>Mục:\n</b>   <i>thụt</i> vào\n x' },
    { id: 'cells', type: 'table', rows: [['Xem', 'd']], cellHtml: [['<a href="https://a.vn/?q=x|y\\|z"><code><b>Xem</b></code></a>', null]] },
  ]
  const { body: next, lost } = await saved(body, text => text.replace('vào', 'ra').replace('Xem', 'Đọc'))
  assert.deepEqual(next, [
    { id: 'md1', type: 'p', text: 'Mục:\n   thụt ra\n x', html: '<b>Mục:\n</b>   <i>thụt</i> ra\n x' },
    { id: 'md2', type: 'table', rows: [['Đọc', 'd']], cellHtml: [['<a href="https://a.vn/?q=x|y\\|z"><code><b>Đọc</b></code></a>', null]] },
  ])
  assert.deepEqual(lost, [])
  const { body: [own] } = await saved([], () => '| a |\n| --- |\n| <a href="https://a.vn/?q=x\\|y">Xem</a> |')
  assert.deepEqual(own?.type === 'table' && own.cellHtml, [[null], ['<a href="https://a.vn/?q=x|y">Xem</a>']])
})

test('text that an agent puts into a code block is code, also when it stood there before', async () => {
  const { body } = await saved([para('a', 'Một'), para('b', 'Hai'), para('c', 'Ba')], text => text.replace('Hai', '```\nHai\n```'))
  assert.deepEqual(body, [para('a', 'Một'), { id: 'md1', type: 'code', text: 'Hai' }, para('c', 'Ba')])
})

test('a block that moves keeps its identity, and so does one that is only written in another way', async () => {
  const table: Block = { id: 'cells', type: 'table', rows: [['a', 'b'], ['1', '2']] }
  const body = [red('red', 'Đỏ'), para('two', 'Hai'), table]
  const { body: next } = await saved(body, () => '| a   | b |\n|---|---|\n| 1 | 2   |\n\nHai\n\nĐỏ')
  assert.deepEqual(next, [table, body[1], body[0]])
  assert.deepEqual((await saved(body, text => text.replace('Đỏ', 'Xanh'))).lost, ['Đỏ'])
  const uneven: Block = { id: 'uneven', type: 'table', rows: [['a'], ['b', 'c']] }
  assert.deepEqual((await saved([uneven], text => text.replace('b', 'x'))).lost, ['| a |\n| --- |\n| b | c |'])
})

test('a block that the agent is not shown stays between its neighbours when either or both of them change', async () => {
  const body = [para('a', 'Một'), shut('s1'), shut('s2'), para('b', 'Hai'), shut('s3'), para('c', 'Ba')]
  const idsAfter = async (change: (text: string) => string) => (await saved(body, change)).body.map(({ id }) => id).join(' ')
  assert.equal(await idsAfter(text => text.replace('Một', 'x')), 'md1 s1 s2 b s3 c')
  assert.equal(await idsAfter(text => text.replace('Hai', 'x')), 'a s1 s2 md1 s3 c')
  assert.equal(await idsAfter(() => 'x\n\ny\n\nz'), 'md1 s1 s2 md2 s3 md3')
  assert.equal(await idsAfter(text => text.replace('Hai\n\n', '')), 'a s1 s2 s3 c')
  assert.equal(await idsAfter(() => ''), 's1 s2 s3')
})

test('in a document of 5,000 blocks that changes at both ends, or everywhere, every block that is not shown stays where it was', async () => {
  const body = Array.from({ length: 5_000 }, (_, at) => (at % 100 === 50 ? shut(`s${at}`) : para(`b${at}`, `Dòng ${at}`)))
  const { body: ends } = await saved(body, text => `Đầu ${text.trim()} cuối`)
  assert.deepEqual(ends.slice(1, -1), body.slice(1, -1))
  assert.deepEqual([ends[0], ends.at(-1)], [para('md1', 'Đầu Dòng 0'), para('md2', 'Dòng 4999 cuối')])
  const { body: all } = await saved(body, text => text.replaceAll('Dòng', 'Hàng'))
  assert.deepEqual(all.flatMap((block, at) => (isShut(block) ? [[at, block.id]] : [])), Array.from({ length: 50 }, (_, n) => [n * 100 + 50, `s${n * 100 + 50}`]))
})

test('a step after a block that is not shown keeps its number, also when its words change, and a new number is taken', async () => {
  const step: Block = { id: 'b', type: 'ol', start: 35, text: 'Ba lăm' }
  const body: DocumentBody = [{ id: 'a', type: 'ol', text: 'Một' }, shut('s'), step]
  assert.deepEqual((await saved(body, text => text)).body, body)
  assert.deepEqual((await saved(body, text => text.replace('Một', 'Hai'))).body[2], step)
  assert.deepEqual((await saved(body, text => text.replace('Ba lăm', 'Ba sáu'))).body[2], { ...step, id: 'md1', text: 'Ba sáu' })
  assert.deepEqual((await saved(body, () => '2. Ba lăm')).body, [body[1], step])
  assert.deepEqual((await saved([step], text => text.replace('35.', '7.'))).body, [{ ...step, start: 7 }])
})

test('a picture is known by its words when their letters are stored in two parts, and by its place among words like them', async () => {
  const picture: Block = { id: 'p', type: 'picture', file: 'f', alt: 'Ảnh\u0007 kho hàng'.normalize('NFD'), width: 3, height: 4 }
  const code: Block = { id: 'c', type: 'p', text: 'mở [Picture] ra', html: '<code>mở [Picture] ra</code>' }
  const body = [para('a', 'Một'), picture, code, { ...picture, id: 'q', alt: '' }]
  assert.deepEqual((await saved(body, text => text)).body, body)
  assert.deepEqual((await saved(body, text => text.replace('Một', 'Hai'))).body.slice(1), body.slice(1))
  await assert.rejects(saved(body, text => text.replace('\n[Picture]\n', '\n- [Picture]\n')), /stands inside a list/)
  const block: DocumentBody = [para('a', 'Một'), { ...picture, alt: 'Kho' }, { id: 'k', type: 'code', text: '[Picture: Kho]' }]
  await assert.rejects(saved(block, text => text.replace('Một\n\n', 'Một ')), /stands inside a list/)
})

const table = (row: string) => `| H | K |\n| --- | --- |\n${row}`

test('what a document can’t hold in the text of an agent is told, and what was there before is not', async () => {
  const { dropped } = await saved([], () => 'Xem ![kho](https://a.vn/a.png)\n\n---\n\n[^1]: Nguồn\n\n<div>x</div>\n\n[y](javascript:z)\n\n```js\n1\n```')
  assert.deepEqual([...dropped].toSorted(), ['html', 'image', 'language', 'link', 'note', 'rule'])
  for (const row of ['| một | hai | BA |', '| `a|b` | c |', '| <a href="https://a.vn/?q=x|y">Xem</a> | c |']) assert.deepEqual((await saved([], () => table(row))).dropped.includes('cells'), true, row)
  const link: Block = { id: 't', type: 'table', rows: [['H', 'K'], ['Xem', 'c']], cellHtml: [[null, null], ['<a href="https://a.vn/?q=x|y"><u>Xem</u></a>', null]] }
  assert.deepEqual((await saved([link], text => text.replace('c |', 'd |'))).dropped, [])
  for (const [text, kind] of [['a <span style="x">b</span>', 'html'], ['a <!-- b --> c', 'html'], ['<a href="javascript:z">y</a>', 'link'], ['> ---', 'rule'], ['[a]: https://a.vn', 'note'], ['b[^1]\n\n[^1]: Nguồn', 'note'], ['\n| a |\n| --- |\n| b | c |', 'cells']] as const) {
    assert.deepEqual((await saved([para('a', 'Một')], before => `${before}\n${text}`)).dropped, [kind], text)
  }
  for (const fine of ['[a][r]\n\n[r]: https://a.vn', 'a<br>b <u>c</u>', '```\n1\n```', table('| một | hai | |'), table('| `a\\|b` |')]) assert.deepEqual((await saved([], () => fine)).dropped, [], fine)
})

const pairs = (was: string, now: string) => {
  const { same, instead } = inOrder([...was], [...now])
  return [[...same].toSorted(([a], [b]) => a - b), [...instead].toSorted(([a], [b]) => a - b)]
}

test('two lists are compared in order: most equal ones first, then one for one', () => {
  assert.deepEqual(pairs('abc', 'abc'), [[[0, 0], [1, 1], [2, 2]], []])
  assert.deepEqual(pairs('abcd', 'xbyd'), [[[1, 1], [3, 3]], [[0, 0], [2, 2]]])
  assert.deepEqual(pairs('qaar', 'xzay'), [[[2, 2]], [[0, 0], [1, 1], [3, 3]]])
  assert.deepEqual(pairs('abc', 'c'), [[[0, 2]], []])
  assert.deepEqual(pairs('', 'ab'), [[], []])
  const long = Array.from({ length: 4_500 }, (_, at) => `${at}`)
  const { same, instead } = inOrder(['a', ...long, 'b', 'b', 'c'], ['x', ...long.toReversed().slice(0, 1), ...long.slice(0, -1), 'b', 'y', 'z'])
  assert.deepEqual([same.size, same.get(2), same.get(4_501), instead.get(1), instead.get(4_502), instead.get(4_503)], [4_500, 1, 4_501, 0, 4_502, 4_503])
  assert.equal(inOrder(Array.from({ length: 9_000 }, () => 'a'), ['b', ...Array.from({ length: 8_999 }, () => 'a')]).same.get(1), 1)
})

test('a document of thousands of lines that changes at both ends keeps every line between them', () => {
  const body = Array.from({ length: 4_200 }, (_, at) => para(`b${at}`, `Dòng ${at}`))
  const next = byLegan(body, text => `Đầu ${text.trim()} cuối`)
  assert.deepEqual(next.slice(1, -1), body.slice(1, -1))
  assert.deepEqual([next[0], next.at(-1)], [{ ...para('md1', 'Đầu Dòng 0'), by: 'legan' }, { ...para('md2', 'Dòng 4199 cuối'), by: 'legan' }])
})

function random(seed: number) {
  let state = seed
  return () => {
    state = (state + 0x6d2b79f5) | 0
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state)
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 2 ** 32
  }
}

const ODD = ['# ', '1. ', '12) ', '- ', '> ', '\\', '|', '`', '```', '~~~', '**', '_', '<b>', '</b>', '<br>', '&amp;', '&#32;', '[Picture: Kho]', '[Picture]', '![x](y)', '[a](b)', '[a]: http://b', '[ ] ', '[!NOTE]', '😀', '\u00a0', '\t', '  ', '\n', '\n\n', '---', '===', '<!-- ', '"', 'שלום', 'Tiếng Việt'.normalize('NFD'), '\u200b', '\ufeff', '| a | b |', '  \n', '\\\n']
const PLAIN = ['một ', 'hai ', 'kho ', 'giá ', 'a ', 'Doanh thu ', '1.250 ']
const HREFS = ['https://a.b/c_(d)?x=1&amp=2', 'https://a.b/x|y', '/issue/A-1', 'https://a.b/<c>']

function bodyFrom(seed: number): DocumentBody {
  const next = random(seed)
  const pick = <T>(all: readonly T[]) => all[Math.floor(next() * all.length)] as T
  const odds = pick([0, 0.15, 0.5])
  let tokens = 0
  const words = () => {
    const parts = Array.from({ length: Math.floor(next() * 6) }, () => pick(next() < odds ? ODD : PLAIN))
    parts.splice(Math.floor(next() * (parts.length + 1)), 0, `zq${++tokens}q`)
    return parts.join('')
  }
  const formatted = () => {
    if (next() < 0.45) return { text: words() }
    const runs = Array.from({ length: 1 + Math.floor(next() * 3) }, () => ({
      text: words(), ...(next() < 0.35 && { b: 1 as const }), ...(next() < 0.3 && { i: 1 as const }), ...(next() < 0.2 && { u: 1 as const }), ...(next() < 0.2 && { code: 1 as const }), ...(next() < 0.2 && { href: pick(HREFS) }),
    }))
    const html = runsToHtml(runs)
    return { text: runs.map(({ text }) => text).join(''), ...(html.includes('<') && { html }) }
  }
  return Array.from({ length: 1 + Math.floor(next() * 12) }, (_, at): Block => {
    const id = at % 5 === 4 ? `md${at}` : `b${at}`
    const type = pick(['p', 'p', 'h', 'li', 'li', 'ol', 'ol', 'check', 'quote', 'callout', 'code', 'table', 'picture', 'shut', 'shut', 'doc', 'twin'] as const)
    if (type === 'shut') return shut(id)
    if (type === 'doc') return { id, type, ref: pick(['open', 'open (x) [y]']) }
    if (type === 'twin') return next() < 0.5 ? red(id, 'Tổng') : para(id, 'Tổng')
    if (type === 'code') return { id, type, text: words().normalize('NFC') }
    if (type === 'picture') return { id, type, file: pick(['f', 'g']), alt: pick(['', 'Kho', 'Kho [mới]', 'Ảnh'.normalize('NFD')]), width: 40, height: 30 }
    if (type === 'check') return { id, type, done: next() < 0.5, ...formatted() }
    if (type === 'ol') return { id, type, ...(next() < 0.2 && { start: 2 + Math.floor(next() * 90) }), ...formatted() }
    if (type !== 'table') return { id, type, ...formatted() }
    const cells = Array.from({ length: 1 + Math.floor(next() * 3) }, () => [formatted(), formatted()])
    return { id, type, rows: cells.map(row => row.map(({ text }) => text)), cellHtml: cells.map(row => row.map(({ html }) => html ?? null)) }
  })
}

const runs = (text: string, html?: string | null) => blockRuns({ text: text.normalize('NFC'), html: html?.normalize('NFC') })

const meaning = (block: Block) => {
  if (block.type === 'table') return block.rows.map((row, r) => row.map((cell, c) => runs(cell, block.cellHtml?.[r]?.[c])))
  return 'text' in block ? [block.type, 'done' in block && block.done, runs(block.text, 'html' in block ? block.html : undefined)] : block
}

test('200 generated documents: saving what was read changes nothing, and one new word changes only the block it stands in', async () => {
  let edits = 0
  for (let seed = 1; seed <= 200; seed++) {
    const body = bodyFrom(seed)
    assert.deepEqual((await saved(body, text => text)).body, body, `seed ${seed}`)
    const tokens = [...given(body.filter(block => !isShut(block))).matchAll(/zq\d+q/g)].map(([token]) => token)
    const token = tokens[seed % tokens.length]
    if (!token) continue
    const { body: next, lost } = await saved(body, text => text.replace(token, `${token}Ư`))
    const at = body.findIndex(block => JSON.stringify(block).includes(token))
    const [was, now] = [body[at], next[at]]
    assert.ok(was && now)
    assert.deepEqual(next.toSpliced(at, 1), body.toSpliced(at, 1), `seed ${seed}`)
    assert.deepEqual(meaning(now), meaning(JSON.parse(JSON.stringify(was).replace(new RegExp(token, 'g'), `${token}Ư`)) as Block), `seed ${seed}`)
    assert.deepEqual(lost, [], `seed ${seed}`)
    edits += 1
  }
  assert.ok(edits > 150, String(edits))
})
