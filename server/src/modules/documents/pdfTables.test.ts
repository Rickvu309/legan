import assert from 'node:assert/strict'
import { afterEach, test } from 'node:test'
import { testSignIn } from '../identity/index.ts'
import { SAMPLES, drawn } from './pdfSamples.testkit.ts'
import { setup } from './testing/documents.ts'

async function opened() {
  const s = await setup()
  return { files: s.files, accountId: (await testSignIn(s.app, s.platform)).accountId }
}
let app: ReturnType<typeof opened> | null = null
afterEach(() => { app = null })
const linesOf = async (bytes: Uint8Array | undefined) => {
  const { files, accountId } = await (app ??= opened())
  const { id } = await files.put(accountId, { name: 'table.pdf', body: bytes ?? new Uint8Array(), source: 'upload' })
  const read = await files.text(accountId, id)
  assert.equal(read?.status, 'ok')
  return read.lines
}
const read = async (name: string) => (await linesOf(await SAMPLES[name]?.())).map(line => line.text)
type Cells = [x: number, text: string][]
const placed = (...rows: Cells[]) => rows.flatMap((cells, row) => cells.map(([x, text]) => ({ x, y: 760 - row * 18, text })))
const textsOf = async (...pages: Cells[][]) => (await linesOf(drawn(pages.map(rows => placed(...rows))))).map(line => line.text)

test('a PDF of a cash book tells money in from money out', async () => {
  assert.deepEqual((await read('cash book')).slice(-5), ['Ngày\tNội dung\tThu\tChi', '05/01/2027\tNguyễn Thị Ánh\t12.400.000 đ', '06/01/2027\tTiền thuê kho\t\t3.500.000 đ', '07/01/2027\tBán bàn\t900.000 đ', '\tCộng\t13.300.000 đ\t3.500.000 đ'])
})

test('a PDF of an invoice keeps its columns, and the lines around the table stay as they are', async () => {
  assert.deepEqual((await read('invoice')).slice(-7), ['Bên mua: Công ty Lúa Nắng. Ngày 05/01/2027.', 'STT\tMón\tSố lượng\tĐơn giá\tThành tiền', '1\tBàn gỗ\t4\t1.250.000 đ\t5.000.000 đ', '2\tGhế\t16\t350.000 đ\t5.600.000 đ', '\tGiảm giá\t\t\t-600.000 đ', '\tTổng\t\t\t10.000.000 đ', 'Trả trong 15 ngày.'])
})

test('each line of a wrapped cell stays in its column', async () => {
  assert.deepEqual((await read('wrapped cells')).slice(-8), ['Việc\tNgười làm\tHạn\tGhi chú', 'Gửi báo giá mới cho khách hàng ở', 'Long An và gọi lại sau hai ngày để', 'hỏi ý kiến', '\tNguyễn Thị Ánh\t05/01/2027', 'Ký hợp đồng\t\t09/01/2027\tCần chữ ký của cả hai bên và một', '\t\t\tbản dịch tiếng Anh có đóng dấu', '\t\t\tcủa công ty'])
})

test('a table over two pages keeps its columns on both', async () => {
  const lines = (await read('over two pages')).filter(text => /^\d\d\/01/.test(text))
  assert.equal(lines.length, 60)
  for (const [n, text] of lines.entries()) assert.equal(text.split('\t').length, n % 2 ? 4 : 3, text)
  const [first, second] = [[[60, 'Date'], [160, 'What'], [300, 'In'], [400, 'Out']], [[60, '05/01'], [160, 'Rent'], [400, '3,500']]] satisfies [Cells, Cells]
  assert.deepEqual(await textsOf([first, second], [second, second]), ['Date\tWhat\tIn\tOut', '05/01\tRent\t\t3,500', '05/01\tRent\t\t3,500', '05/01\tRent\t\t3,500'])
})

test('ordinary text of a PDF has no tabs, set to both margins or in two columns', async () => {
  for (const name of ['text to both margins', 'two text columns', 'two text columns, line by line']) assert.deepEqual((await read(name)).filter(text => text.includes('\t')), [], name)
})

test('a table that is not clear stays as it was', async () => {
  const unclear: Record<string, Cells[]> = {
    'a column that the first line does not have': [[[60, '05/01'], [160, 'Desk'], [300, '900']], [[60, '06/01'], [160, 'Chair'], [300, '400']], [[60, '07/01'], [160, 'Rent'], [400, '3,500']], [[60, '08/01'], [160, 'Rent'], [400, '3,500']]],
    'headings that stand apart from their numbers': [[[60, 'Date'], [160, 'What'], [270, 'In'], [370, 'Out']], [[60, '05/01'], [160, 'Rent'], [400, '3,500']], [[60, '06/01'], [160, 'Rent'], [400, '3,500']]],
    'one line only': [[[60, 'Tel. 028'], [200, 'Tax code'], [400, 'Page 1']]],
    'two groups in one column': [[[60, 'Date'], [160, 'What was bought there'], [400, 'Out']], [[60, '05/01'], [160, 'Desk'], [228, 'Chair']]],
  }
  for (const [what, rows] of Object.entries(unclear)) assert.deepEqual(await textsOf(rows), rows.map(cells => cells.map(([, text]) => text).join(' ')), what)
})

test('a line that is not clear stays as it was inside a table that is', async () => {
  assert.deepEqual(await textsOf([
    [[60, 'Date'], [160, 'What was bought'], [300, 'In'], [400, 'Out']],
    [[60, '05/01'], [160, 'Rent'], [400, '3,500']],
    [[60, '06/01'], [190, 'Desk'], [400, '900']],
    [[60, '07/01'], [160, 'Chair'], [300, '400']],
  ]), ['Date\tWhat was bought\tIn\tOut', '05/01\tRent\t\t3,500', '06/01 Desk 900', '07/01\tChair\t400'])
})

const cells = (count: number, y: number) => Array.from({ length: count }, (_, n) => ({ x: n * 100 + (n % 3) * 7, y, text: 'ab' }))
const wide = (count: number, ...rows: number[]) => Buffer.from(Buffer.from(drawn([[{ x: 60, y: 800, text: 'The lease ends in December.' }], rows.flatMap(y => cells(count, y))])).toString('latin1').replace('0 0 595 842', '0 0 99999999 842'), 'latin1')
const cellsRead = async (count: number) => (await linesOf(wide(count, 700, 682))).map(({ text }) => text.split('\t').length)

test('a line of more than 100 cells is no table, and one of 100 is', async () => {
  assert.deepEqual(await cellsRead(100), [1, 100, 100])
  assert.deepEqual(await cellsRead(101), [1, 1, 1])
})

test('a page with one very long line costs a PDF none of its text', async () => {
  const [first, long, ...more] = await linesOf(wide(130_000, 700))
  assert.deepEqual([first?.text, more.length], ['The lease ends in December.', 0])
  assert.ok(long?.text.startsWith('ab ab'), long?.text.slice(0, 40))
})
