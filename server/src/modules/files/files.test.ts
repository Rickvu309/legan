import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, readdirSync, utimesSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { PassThrough, Readable } from 'node:stream'
import { buffer } from 'node:stream/consumers'
import { after, describe, test } from 'node:test'
import { deflateRawSync } from 'node:zlib'
import { detect } from './text.ts'
import { HttpError, newId, type AccountId, type FileId } from '../../platform/index.ts'
import { eraseAccount, testApp } from '../../platform/testing/index.ts'
import { identity } from '../identity/index.ts'
import { workspace } from '../workspace/index.ts'
import { files, type FilesHandle, type PutInput, type TextLine } from './index.ts'
import { toRef } from './store.ts'

const { platform } = await testApp([identity, workspace, files])
after(() => platform.close())
const startFiles = (): FilesHandle => {
  const identityHandle = identity.start(platform, () => {
    throw new Error('identity uses no module')
  })
  return files.start(platform, (module => {
    if (module !== identity) throw new Error(`files does not use ${module.name}`)
    return identityHandle
  }) as Parameters<typeof files.start>[1])
}
const handle = startFiles()

const MINUTE = 60 * 1000
const HOUR = 60 * MINUTE

const fixture = (name: string) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url))
const sha = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex')

async function putRead(store: FilesHandle, account: AccountId, input: PutInput) {
  const { id } = await store.put(account, input)
  await store.text(account, id)
  const meta = await store.meta(account, id)
  assert.ok(meta)
  return toRef(meta)
}

async function putAndRead(name: string, body: Uint8Array = fixture(name), source: 'upload' | 'run' = 'upload') {
  const account = newId('acct')
  const ref = await putRead(handle, account, { name, body, source })
  const text = await handle.text(account, ref.id)
  assert.ok(text)
  return { account, ref, text }
}

function withClock(broken: () => Error | null = () => null, afterLook: () => Promise<unknown> = async () => null, beforeWrite: (id: unknown, isText: boolean) => Promise<unknown> = async () => null) {
  let now = platform.clock.now().getTime()
  const jobs = new Map<number, () => unknown>()
  const opened: string[] = []
  const own = {
    ...platform,
    clock: { ...platform.clock, now: () => new Date(now) },
    db: { ...platform.db, async query(sql: string, params?: unknown[]) {
      if (sql.includes('set text_status')) await beforeWrite(params?.[1], sql.includes('text_lines'))
      const answer = await platform.db.query(sql, params)
      if (sql.includes('row_number()')) await afterLook()
      return answer
    } } as typeof platform.db,
    every: (ms: number, job: () => unknown) => void jobs.set(ms, job),
    files: { ...platform.files, open(key: string) {
      opened.push(key)
      const error = broken()
      return error ? new Readable({ read() { this.destroy(error) } }) : platform.files.open(key)
    } },
  }
  const identityHandle = identity.start(platform, () => {
    throw new Error('identity uses no module')
  })
  const store = files.start(own, (module => {
    if (module !== identity) throw new Error(`files does not use ${module.name}`)
    return identityHandle
  }) as Parameters<typeof files.start>[1])
  const pass = (minutes: number) => {
    now += minutes * MINUTE
  }
  return { store, opened, pass, look: async (minutes = 0) => {
    pass(minutes)
    await jobs.get(MINUTE)?.()
  } }
}

const LEASE = { name: 'notes.txt', body: new TextEncoder().encode('Rent goes up in May'), source: 'upload' as const }

async function withoutReaders<T>(work: () => Promise<T>): Promise<T> {
  const node = process.execPath
  process.execPath = '/nowhere/node'
  try {
    return await work()
  } finally {
    process.execPath = node
  }
}

const triesOf = (id: FileId) => platform.logs.filter(line => line['event'] === 'files.read_later' && line['fileId'] === id).map(line => line['tries'])

function zip(entries: Array<{ name: string; data: Buffer; declaredSize?: number }>): Buffer {
  const locals: Buffer[] = []
  const centrals: Buffer[] = []
  let offset = 0
  for (const entry of entries) {
    const name = Buffer.from(entry.name)
    const packed = deflateRawSync(entry.data)
    const size = entry.declaredSize ?? entry.data.length
    const local = Buffer.alloc(30)
    local.writeUInt32LE(0x04034b50, 0)
    local.writeUInt16LE(20, 4)
    local.writeUInt16LE(8, 8)
    local.writeUInt32LE(packed.length, 18)
    local.writeUInt32LE(size, 22)
    local.writeUInt16LE(name.length, 26)
    const central = Buffer.alloc(46)
    central.writeUInt32LE(0x02014b50, 0)
    central.writeUInt16LE(20, 4)
    central.writeUInt16LE(20, 6)
    central.writeUInt16LE(8, 10)
    central.writeUInt32LE(packed.length, 20)
    central.writeUInt32LE(size, 24)
    central.writeUInt16LE(name.length, 28)
    central.writeUInt32LE(offset, 42)
    locals.push(local, name, packed)
    centrals.push(central, name)
    offset += local.length + name.length + packed.length
  }
  const directory = Buffer.concat(centrals)
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50, 0)
  end.writeUInt16LE(entries.length, 8)
  end.writeUInt16LE(entries.length, 10)
  end.writeUInt32LE(directory.length, 12)
  end.writeUInt32LE(offset, 16)
  return Buffer.concat([...locals, directory, end])
}

const documentXml = (body: string) => Buffer.from(`<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${body}</w:body></w:document>`)

describe('text from each kind of file', () => {
  const cases: Array<{ file: string; kind: string; lines: TextLine[] }> = [
    { file: 'notes.txt', kind: 'txt', lines: [{ text: 'Biên bản họp' }, { text: 'Người tham dự: Trần Văn Đức' }, { text: 'Nội dung\tchính' }] },
    { file: 'plan.md', kind: 'md', lines: [{ text: '# Kế hoạch tuần' }, { text: '- Gửi báo giá cho khách' }, { text: '- Họp lúc 9 giờ' }] },
    {
      file: 'orders.csv',
      kind: 'csv',
      lines: [
        { text: 'Sản phẩm,Số lượng', row: 1 },
        { text: '"Bánh mì, pate",2', row: 2 },
        { text: 'Cà phê sữa đá,3', row: 4 },
      ],
    },
    {
      file: 'report.docx',
      kind: 'docx',
      lines: [
        { text: 'Báo cáo dự án Legan' },
        { text: 'Hợp đồng thuê văn phòng tại Đà Nẵng' },
        { text: 'Người ký: Nguyễn Thị Hằng' },
        { text: 'Hạng mục\tChi phí' },
        { text: 'Tiền thuê\t12.000.000 ₫' },
        { text: 'Ghi chú: <khẩn> & "quan trọng"' },
      ],
    },
    {
      file: 'deck.pptx',
      kind: 'pptx',
      lines: [
        { text: 'Mở đầu', slide: 1 },
        { text: 'Xin chào các bạn', slide: 1 },
        { text: 'Mục tiêu quý', slide: 2 },
        { text: 'Tăng doanh thu 20%', slide: 2 },
        { text: 'Kế hoạch', slide: 3 },
        { text: 'Mở chi nhánh ở Huế', slide: 3 },
      ],
    },
    {
      file: 'budget.xlsx',
      kind: 'xlsx',
      lines: [
        { text: 'Tháng\tSố tiền', sheet: 'Doanh thu', row: 1 },
        { text: 'Một\t1500', sheet: 'Doanh thu', row: 2 },
        { text: 'Hai\t2750.5', sheet: 'Doanh thu', row: 3 },
        { text: 'Điện nước\t300', sheet: 'Chi phí', row: 1 },
        { text: 'Lương\tTRUE', sheet: 'Chi phí', row: 3 },
      ],
    },
    {
      file: 'two-pages.pdf',
      kind: 'pdf',
      lines: [
        { text: 'Trang một: Quyết định của Ủy ban', page: 1 },
        { text: 'Nghị quyết số 12 về đất đai', page: 1 },
        { text: 'Trang hai: Kết luận', page: 2 },
      ],
    },
  ]
  for (const { file, kind, lines } of cases) {
    test(`${file} gives its lines in reading order, in NFC`, async () => {
      const bytes = fixture(file)
      const { ref, text } = await putAndRead(file)
      assert.deepEqual(ref, { id: ref.id, name: file, kind, size: bytes.length, sha256: sha(bytes), text: { status: 'ok', lineCount: lines.length, truncated: false } })
      assert.deepEqual(text, { status: 'ok', lines, truncated: false })
    })
  }

  test('the fixtures hold decomposed Vietnamese, so NFC in the lines is the extractor’s work', () => {
    for (const file of ['notes.txt', 'plan.md', 'orders.csv']) {
      const raw = fixture(file).toString('utf8')
      assert.notEqual(raw, raw.normalize('NFC'), file)
    }
  })
})

const NUMBER_FORMATS = ['General', 'dd/mm/yyyy', 'd "tháng" m, yyyy', 'dd/mm/yyyy hh:mm', 'h:mm AM/PM', '[h]:mm:ss', 'mm:ss', '#,##0.00 "đồng/ngày"', '[Red]0.0%', '[$-42A]mmmm yyyy;@', '0.00E+00']
const styleOf = (format: string) => NUMBER_FORMATS.indexOf(format) + 1

const xmlPart = (body: string) => Buffer.from(`<?xml version="1.0" encoding="UTF-8"?>${body}`)

function workbook(rows: string, { from1904 = false, sheets = [rows] } = {}): Buffer {
  return zip([
    { name: 'xl/workbook.xml', data: xmlPart(`<workbook><workbookPr${from1904 ? ' date1904="1"' : ''}/><sheets/></workbook>`) },
    {
      name: 'xl/styles.xml',
      data: xmlPart(
        `<styleSheet><numFmts>${NUMBER_FORMATS.map((code, i) => `<numFmt numFmtId="${164 + i}" formatCode="${code.replaceAll('"', '&quot;')}"/>`).join('')}</numFmts>`
          + `<cellStyleXfs><xf numFmtId="14"/><xf numFmtId="14"/></cellStyleXfs><cellXfs><xf numFmtId="0"/>${NUMBER_FORMATS.map((_, i) => `<xf numFmtId="${164 + i}" applyNumberFormat="1"><alignment/></xf>`).join('')}`
          + `<xf numFmtId="14"/><xf numFmtId="22"/><xf numFmtId="20"/><xf numFmtId="46"/><xf numFmtId="4"/></cellXfs></styleSheet>`,
      ),
    },
    ...sheets.map((sheet, i) => ({ name: `xl/worksheets/sheet${i + 1}.xml`, data: xmlPart(`<worksheet><sheetData>${sheet}</sheetData></worksheet>`) })),
  ])
}

const BUILT_IN = { date: 12, dateTime: 13, time: 14, elapsed: 15, money: 16 }
const words = (ref: string, text: string) => `<c r="${ref}" t="inlineStr"><is><t>${text}</t></is></c>`
const number = (value: number | string, style = 0, ref?: string) => `<c${ref ? ` r="${ref}"` : ''} s="${style}"><v>${value}</v></c>`
const linesOf = async (book: Buffer) => (await putAndRead('book.xlsx', book)).text.lines.map(line => line.text)

describe('a workbook keeps each value in its column and each date a date', () => {
  test('an empty Plan cell leaves Actual third, and the date reads as a date', async () => {
    const book = workbook(
      `<row r="1">${words('A1', 'Region')}${words('B1', 'Plan')}${words('C1', 'Actual')}${words('D1', 'Date')}</row>`
        + `<row r="2">${words('A2', 'Huế')}${number(120, 0, 'B2')}${number(118, 0, 'C2')}${number(46380, BUILT_IN.date, 'D2')}</row>`
        + `<row r="3">${words('A3', 'Đà Nẵng')}${number(95, 0, 'C3')}${number(46381, BUILT_IN.date, 'D3')}</row>`
        + `<row r="4">${words('A4', 'Cần Thơ')}<c r="B4" s="1"/>${number(80, 0, 'C4')}${number(46382, BUILT_IN.date, 'D4')}</row>`
        + `<row r="5"><c r="A5"/><c r="B5" t="s"><v></v></c>${number(293, 0, 'C5')}</row>`,
    )
    const { text } = await putAndRead('plan.xlsx', book)
    assert.deepEqual(text.lines, [
      { text: 'Region\tPlan\tActual\tDate', sheet: 'Sheet1', row: 1 },
      { text: 'Huế\t120\t118\t2026-12-24', sheet: 'Sheet1', row: 2 },
      { text: 'Đà Nẵng\t\t95\t2026-12-25', sheet: 'Sheet1', row: 3 },
      { text: 'Cần Thơ\t\t80\t2026-12-26', sheet: 'Sheet1', row: 4 },
      { text: '\t\t293', sheet: 'Sheet1', row: 5 },
    ])
  })

  test('a cell with no reference follows the cell before it, and a tab inside a cell makes no new column', async () => {
    const head = `<row>${number(1)}${number(2)}${number(3)}${number(4)}</row>`
    assert.deepEqual(await linesOf(workbook(`${head}<row>${number(5)}<c/>${number(6)}</row><row>${number(7, 0, 'B3')}${number(8)}</row><row>${words('A4', 'a\tb')}${number(9)}</row>`)), ['1\t2\t3\t4', '5\t\t6', '\t7\t8', 'a b\t9'])
  })

  test('dates and times follow the number format, and durations and plain numbers stay as they are', async () => {
    const cases: Array<[value: number | string, style: number, reads: string]> = [
      [46380, BUILT_IN.date, '2026-12-24'],
      [46380.375, BUILT_IN.dateTime, '2026-12-24 09:00'],
      [0.375, BUILT_IN.time, '09:00'],
      [1.25, BUILT_IN.elapsed, '1.25'],
      [46380, BUILT_IN.money, '46380'],
      [46380, 0, '46380'],
      [46380, styleOf('General'), '46380'],
      [46380, styleOf('dd/mm/yyyy'), '2026-12-24'],
      [46380, styleOf('d "tháng" m, yyyy'), '2026-12-24'],
      [46380.75, styleOf('dd/mm/yyyy hh:mm'), '2026-12-24 18:00'],
      [0.7500116, styleOf('h:mm AM/PM'), '18:00:01'],
      [1.25, styleOf('[h]:mm:ss'), '1.25'],
      [0.002, styleOf('mm:ss'), '0.002'],
      [46380, styleOf('#,##0.00 "đồng/ngày"'), '46380'],
      [0.5, styleOf('[Red]0.0%'), '0.5'],
      [46357, styleOf('[$-42A]mmmm yyyy;@'), '2026-12-01'],
      [46380, styleOf('0.00E+00'), '46380'],
      [59, BUILT_IN.date, '1900-02-28'],
      [60, BUILT_IN.date, '1900-02-29'],
      [61, BUILT_IN.date, '1900-03-01'],
      [0, BUILT_IN.date, '0'],
      [-5, BUILT_IN.date, '-5'],
      [99999999, BUILT_IN.date, '99999999'],
    ]
    assert.deepEqual(await linesOf(workbook(cases.map(([value, style]) => `<row>${number(value, style)}</row>`).join(''))), cases.map(([, , reads]) => reads))
    assert.deepEqual(await linesOf(workbook('<row><c t="d"><v>2026-12-24T00:00:00</v></c><c t="d"><v>2026-12-24T09:30:00</v></c></row>')), ['2026-12-24\t2026-12-24 09:30:00'])
  })

  test('a workbook that counts its days from 1904 gives the same dates', async () => {
    assert.deepEqual(await linesOf(workbook(`<row>${number(44918, BUILT_IN.date)}${number(44918, styleOf('dd/mm/yyyy'))}${number(0, BUILT_IN.date)}${number(44918)}</row>`, { from1904: true })), ['2026-12-24\t2026-12-24\t1904-01-01\t44918'])
  })

  test('columns the whole sheet leaves empty take no room, and a sheet that is mostly gaps is cut at the text limit', async () => {
    const far = Array.from({ length: 3000 }, (_, i) => `<row r="${i + 1}">${number(i, 0, `A${i + 1}`)}${number(i, 0, `XFD${i + 1}`)}</row>`).join('')
    const { text } = await putAndRead('far.xlsx', workbook(far))
    assert.deepEqual([text.truncated, text.lines.length, text.lines[2999]?.text], [false, 3000, '2999\t2999'])
    const wide = `<row r="1">${number(1).repeat(16_384)}</row>`
    const cut = (await putAndRead('wide.xlsx', workbook(wide + far.replaceAll(/<row r="(\d+)">/g, (_, n: string) => `<row r="${Number(n) + 1}">`)))).text
    assert.equal(cut.truncated, true)
    assert.ok(cut.lines.reduce((sum, line) => sum + line.text.length, 0) <= 2_000_000)
  })

  test('a sheet name with a character that cannot be stored is saved without it, and the lines are kept', async () => {
    const book = zip([
      { name: 'xl/workbook.xml', data: xmlPart('<workbook><sheets><sheet name="Chi\0 phí" r:id="r1"/></sheets></workbook>') },
      { name: 'xl/_rels/workbook.xml.rels', data: xmlPart('<Relationships><Relationship Id="r1" Target="worksheets/sheet1.xml"/></Relationships>') },
      { name: 'xl/worksheets/sheet1.xml', data: xmlPart(`<worksheet><sheetData><row r="1">${words('A1', 'Costs')}</row></sheetData></worksheet>`) },
    ])
    const { text } = await putAndRead('named.xlsx', book)
    assert.deepEqual([text.status, text.lines], ['ok', [{ text: 'Costs', sheet: 'Chi phí', row: 1 }]])
  })

  test('a workbook read before this release is read again, and so is the copy runs were given', async () => {
    const account = newId('acct')
    const book = await handle.put(account, { name: 'old.xlsx', body: workbook(`<row>${number(1)}${number(2)}</row><row>${number(46380, BUILT_IN.date, 'B2')}</row>`), source: 'upload' })
    const note = await handle.put(account, { name: 'note.docx', body: fixture('report.docx'), source: 'upload' })
    const copyOf = (fileId: string, body: string) => handle.put(account, { name: 'copy.txt', body: Buffer.from(body), source: 'export', idempotencyKey: `runs:text:${fileId}` })
    const [bookCopy, noteCopy] = [await copyOf(book.id, 'old'), await copyOf(note.id, 'note')]
    await platform.db.query(`update files_files set text_lines = '[{"text":"46380"}]' where id = $1`, [book.id])
    await platform.db.query(readFileSync(new URL('./migrations/002_read_workbooks_again.sql', import.meta.url), 'utf8'))
    assert.deepEqual((await handle.text(account, book.id))?.lines.map(line => line.text), ['1\t2', '\t2026-12-24'])
    assert.notEqual((await copyOf(book.id, 'new')).id, bookCopy.id)
    assert.equal((await copyOf(note.id, 'note')).id, noteCopy.id)
    assert.ok(await handle.open(account, bookCopy.id))
  })
})

const wordCell = (text: string) => `<w:tc><w:p><w:r><w:t>${text}</w:t></w:r></w:p></w:tc>`

test('an empty first cell keeps its place in a Word table too', async () => {
  const { text } = await putAndRead('table.docx', zip([{ name: 'word/document.xml', data: documentXml(`<w:tbl><w:tr>${wordCell('')}${wordCell('Quý 1')}</w:tr></w:tbl>`) }]))
  assert.deepEqual(text.lines, [{ text: '\tQuý 1' }])
})

describe('files with no text say why', () => {
  test('a scanned PDF with no text layer is none, not an empty ok', async () => {
    const { ref, text } = await putAndRead('scan.pdf')
    assert.equal(ref.kind, 'pdf')
    assert.deepEqual(text, { status: 'none', lines: [], truncated: false })
  })

  test('an image is none', async () => {
    const { ref, text } = await putAndRead('photo.png')
    assert.equal(ref.kind, 'img')
    assert.equal(text.status, 'none')
  })

  test('legacy .xls, .doc and .ppt are unsupported', async () => {
    assert.deepEqual((await putAndRead('legacy.xls')).ref.text, { status: 'unsupported', lineCount: 0, truncated: false })
    const ole = Buffer.concat([Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]), Buffer.alloc(504, 1)])
    for (const name of ['old.doc', 'old.ppt']) {
      const { ref } = await putAndRead(name, ole)
      assert.equal(ref.kind, name.slice(-3))
      assert.equal(ref.text.status, 'unsupported')
    }
  })

  test('a text file that is not UTF-8 is failed', async () => {
    assert.equal((await putAndRead('latin1.txt')).text.status, 'failed')
  })

  test('the kind comes from the content: a PDF named .docx is a PDF, and text named .docx is text', async () => {
    assert.equal((await putAndRead('renamed.docx', fixture('two-pages.pdf'))).ref.kind, 'pdf')
    assert.equal((await putAndRead('notes.docx', fixture('notes.txt'))).ref.kind, 'txt')
  })
})

const partly = () => zip([{ name: 'word/document.xml', data: Buffer.from('<w:document><w:body><w:p><w:t>first</w:t></w:p><w:p><w:t>words') }])

describe('a file with a part that could not be read', () => {
  test('is kept with its mark, and gives it with its text and its details', async () => {
    const { account, ref, text } = await putAndRead('partly.docx', partly())
    assert.deepEqual(ref.text, { status: 'ok', lineCount: 1, truncated: false, damaged: true })
    assert.deepEqual((await handle.meta(account, ref.id))?.text, ref.text)
    assert.deepEqual(text, { status: 'ok', lines: [{ text: 'first' }], truncated: false, damaged: true })
  })

  test('has no mark when it was stored before the mark was known', async () => {
    const { account, ref } = await putAndRead('partly.docx', partly())
    await platform.db.query('update files_files set text_damaged = default where account_id = $1 and id = $2', [account, ref.id])
    assert.deepEqual((await handle.meta(account, ref.id))?.text, { status: 'ok', lineCount: 1, truncated: false })
    assert.deepEqual(await handle.text(account, ref.id), { status: 'ok', lines: [{ text: 'first' }], truncated: false })
  })
})

describe('hostile files fail and stay stored', () => {
  test('a broken DOCX is failed, and the upload is kept byte for byte', async () => {
    const broken = fixture('report.docx').subarray(0, 5000)
    const { account, ref, text } = await putAndRead('broken.docx', broken)
    assert.equal(ref.kind, 'docx')
    assert.deepEqual(text, { status: 'failed', lines: [], truncated: false })
    const opened = await handle.open(account, ref.id)
    assert.ok(opened)
    assert.deepEqual(await buffer(opened.stream), broken)
  })

  test('a zip bomb that declares its size is refused by the entry cap', async () => {
    const bomb = zip([{ name: 'word/document.xml', data: Buffer.alloc(70 * 1024 * 1024, 0x61) }])
    assert.ok(bomb.length < 200_000)
    assert.equal((await putAndRead('bomb.docx', bomb)).text.status, 'failed')
  })

  test('a zip bomb that lies about its size is stopped at the declared size', async () => {
    const bomb = zip([{ name: 'word/document.xml', data: Buffer.alloc(70 * 1024 * 1024, 0x61), declaredSize: 1000 }])
    assert.equal((await putAndRead('liar.docx', bomb)).text.status, 'failed')
  })

  test('a zip with too many entries is failed', async () => {
    const many = zip(Array.from({ length: 5001 }, (_, i) => ({ name: `x/${i}.xml`, data: Buffer.from('a') })))
    assert.equal((await putAndRead('many.xlsx', many)).text.status, 'failed')
  })

  test('XML with a DTD is refused, so entities never expand', async () => {
    const xml = Buffer.from(
      '<?xml version="1.0"?><!DOCTYPE w [<!ENTITY a "aaaaaaaaaa"><!ENTITY b "&a;&a;&a;&a;&a;&a;&a;&a;&a;&a;">]><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>&b;</w:t></w:r></w:p></w:body></w:document>',
    )
    assert.equal((await putAndRead('dtd.docx', zip([{ name: 'word/document.xml', data: xml }]))).text.status, 'failed')
  })

  test('a hand-made DOCX with breaks, tabs and character references reads as written', async () => {
    const body = '<w:p><w:r><w:t>Một</w:t><w:tab/><w:t>hai</w:t><w:br/><w:t>&#x42;a &#98;ốn</w:t></w:r></w:p><w:p/><w:p><w:r><w:delText>xoá</w:delText></w:r></w:p>'
    const { text } = await putAndRead('hand.docx', zip([{ name: 'word/document.xml', data: documentXml(body) }]))
    assert.deepEqual(text.lines, [{ text: 'Một hai' }, { text: 'Ba bốn' }])
  })
})

const movie = (brand: string) => Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from(`ftyp${brand}`, 'latin1'), Buffer.alloc(16)])
const send = (name: string, body: Buffer) => handle.put(newId('acct'), { name, body, source: 'upload' })

describe('put', () => {
  test('an idempotency key returns the first file and stores nothing new', async () => {
    const account = newId('acct')
    const first = await handle.put(account, { name: 'a.txt', body: Buffer.from('một'), source: 'run', idempotencyKey: 'run_1/out.txt' })
    const again = await handle.put(account, { name: 'b.txt', body: Buffer.from('hai'), source: 'run', idempotencyKey: 'run_1/out.txt' })
    assert.equal(again.id, first.id)
    assert.equal(again.name, 'a.txt')
    const other = await handle.put(newId('acct'), { name: 'a.txt', body: Buffer.from('một'), source: 'run', idempotencyKey: 'run_1/out.txt' })
    assert.notEqual(other.id, first.id)
    const opened = await handle.open(account, first.id)
    assert.equal((await buffer(opened!.stream)).toString(), 'một')
  })

  test('a file is marked when it is saved: from a channel always, an upload never, anything else as its writer says', async () => {
    const account = newId('acct')
    const cases = [
      [{ source: 'channel' }, true],
      [{ source: 'channel', outside: false }, true],
      [{ source: 'upload' }, false],
      [{ source: 'run', outside: true }, true],
      [{ source: 'export', outside: false }, false],
      [{ source: 'run' }, null],
      [{ source: 'export' }, null],
    ] as const
    for (const [i, [from, mark]] of cases.entries()) {
      const input = { name: 'a.txt', body: Buffer.from('a'), idempotencyKey: `mark-${i}` }
      const { id } = await handle.put(account, { ...input, ...from })
      assert.equal((await handle.meta(account, id))?.outside, mark, JSON.stringify(from))
    }
  })

  test('a repeated key never gives back a weaker mark than the one asked for', async () => {
    const account = newId('acct')
    const cases = [
      [false, true, true], [false, null, true], [null, true, true],
      [true, false, true], [true, null, true], [false, false, false], [null, false, null], [null, null, null],
    ] as const
    for (const [first, second, mark] of cases) {
      const input = { name: 'a.txt', body: Buffer.from('a'), source: 'export' as const, idempotencyKey: `${first}-${second}` }
      const { id } = await handle.put(account, { ...input, outside: first })
      assert.equal((await handle.put(account, { ...input, outside: second })).id, id)
      assert.equal((await handle.meta(account, id))?.outside, mark, input.idempotencyKey)
    }
  })

  test('files from before the marks are filled in from where they came, and a run’s stay without one', async () => {
    const account = newId('acct')
    const sources = ['channel', 'upload', 'run', 'export'] as const
    const ids = await Promise.all(sources.map(async source => (await handle.put(account, { name: 'a.txt', body: Buffer.from('a'), source, outside: true })).id))
    await platform.db.query('alter table files_files drop column outside')
    await platform.db.query(readFileSync(new URL('./migrations/003_outside.sql', import.meta.url), 'utf8'))
    assert.deepEqual(await Promise.all(ids.map(async id => (await handle.meta(account, id))?.outside)), [true, false, null, null])
  })

  test('two puts racing on one key give one file', async () => {
    const account = newId('acct')
    const results = await Promise.all(
      Array.from({ length: 4 }, (_, i) => handle.put(account, { name: `r${i}.txt`, body: Buffer.from(`race ${i}`), source: 'channel', idempotencyKey: 'update-42' })),
    )
    assert.equal(new Set(results.map(r => r.id)).size, 1)
    const rows = await platform.db.query(`select count(*)::int as n from files_files where account_id = $1`, [account])
    assert.equal(rows.rows[0]?.['n'], 1)
  })

  test('a stream body is stored and hashed', async () => {
    const account = newId('acct')
    const chunks = [Buffer.from('Dòng một\n'), Buffer.from('Dòng hai\n')]
    const ref = await handle.put(account, { name: 'stream.txt', body: Readable.from(chunks), source: 'run' })
    assert.equal(ref.sha256, sha(Buffer.concat(chunks)))
    assert.deepEqual((await handle.text(account, ref.id))?.lines, [{ text: 'Dòng một' }, { text: 'Dòng hai' }])
  })

  test('the name is kept as clean data: no path, no control characters, NFC', async () => {
    const ref = await handle.put(newId('acct'), { name: '../../etc/\u0000Ho\u031b\u0323p\u202e \u0111o\u0302\u0300ng.txt', body: Buffer.from('x'), source: 'upload' })
    assert.equal(ref.name, 'Hợp đồng.txt')
    const bare = await handle.put(newId('acct'), { name: '..', body: Buffer.from('x'), source: 'run' })
    assert.equal(bare.name, 'file')
  })

  test('an empty upload is refused with file_empty, and an empty run file is kept', async () => {
    await assert.rejects(handle.put(newId('acct'), { name: 'empty.txt', body: Buffer.alloc(0), source: 'upload' }), (e: unknown) => e instanceof HttpError && e.code === 'file_empty' && e.status === 400)
    const kept = await putRead(handle, newId('acct'), { name: 'empty.txt', body: Buffer.alloc(0), source: 'run' })
    assert.deepEqual(kept.text, { status: 'none', lineCount: 0, truncated: false })
  })

  test('an unknown binary upload is refused with file_type_unsupported', async () => {
    const binary = Buffer.from([0x7f, 0x45, 0x4c, 0x46, 0, 0, 0, 1])
    await assert.rejects(handle.put(newId('acct'), { name: 'tool.exe', body: binary, source: 'upload' }), (e: unknown) => e instanceof HttpError && e.code === 'file_type_unsupported' && e.status === 415)
    const kept = await handle.put(newId('acct'), { name: 'out.bin', body: binary, source: 'run' })
    assert.deepEqual([kept.kind, kept.text.status], ['other', 'unsupported'])
  })

  test('a video is taken by its bytes, whatever its name says, and a heic picture in the same container is still refused', async () => {
    const webm = Buffer.concat([Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 0x9f, 0x42, 0x82, 0x84]), Buffer.from('webm', 'latin1'), Buffer.alloc(8)])
    const kept = await Promise.all([send('a.mp4', movie('isom')), send('b.mov', movie('qt  ')), send('c.bin', webm)])
    assert.deepEqual(kept.map(file => [file.kind, file.text.status]), [['video', 'none'], ['video', 'none'], ['video', 'none']])
    assert.deepEqual([movie('isom'), movie('qt  '), webm].map(head => detect(head, 'x').contentType), ['video/mp4', 'video/quicktime', 'video/webm'])
    await assert.rejects(send('photo.mp4', movie('heic')), (e: unknown) => e instanceof HttpError && e.code === 'file_type_unsupported')
  })

  test('a body over 50 MB is refused with file_too_large while streaming, and leaves nothing behind', async () => {
    const account = newId('acct')
    let sent = 0
    const huge = new Readable({
      read() {
        if (sent > 60 * 1024 * 1024) {
          this.push(null)
          return
        }
        sent += 1024 * 1024
        this.push(Buffer.alloc(1024 * 1024, 0x61))
      },
    })
    await assert.rejects(handle.put(account, { name: 'huge.txt', body: huge, source: 'upload' }), (e: unknown) => e instanceof HttpError && e.code === 'file_too_large' && e.status === 413)
    assert.ok(sent < 55 * 1024 * 1024)
    assert.deepEqual(readdirSync(platform.config.filesDir, { recursive: true }).filter(p => String(p).startsWith(account)), [account])
  })
})

describe('reading files', () => {
  test('another account gets null for meta, open and text', async () => {
    const { ref } = await putAndRead('notes.txt')
    const stranger = newId('acct')
    assert.equal(await handle.meta(stranger, ref.id), null)
    assert.equal(await handle.open(stranger, ref.id), null)
    assert.equal(await handle.text(stranger, ref.id), null)
    assert.equal(await handle.meta(stranger, 'file_nope' as FileId), null)
  })

  test('a file survives a restart of the module', async () => {
    const { account, ref } = await putAndRead('report.docx')
    const restarted = startFiles()
    const opened = await restarted.open(account, ref.id)
    assert.ok(opened)
    assert.equal(opened.meta.contentType, 'application/vnd.openxmlformats-officedocument.wordprocessingml.document')
    assert.equal(sha(await buffer(opened.stream)), ref.sha256)
    assert.equal((await restarted.text(account, ref.id))?.lines.length, 6)
  })

  test('text a crash left pending is extracted on the next read', async () => {
    const { account, ref } = await putAndRead('plan.md')
    await platform.db.query(`update files_files set text_status = 'pending', text_lines = '[]', text_claimed_at = $2 where id = $1`, [ref.id, new Date(platform.clock.now().getTime() - 3_600_000)])
    assert.deepEqual((await handle.text(account, ref.id))?.lines[0], { text: '# Kế hoạch tuần' })
    assert.equal((await handle.meta(account, ref.id))?.text.status, 'ok')
  })

  test('asking where a file came from leaves its pending text for a later read', async () => {
    const { account, ref } = await putAndRead('plan.md')
    await platform.db.query(`update files_files set text_status = 'pending', text_claimed_at = null where id = $1`, [ref.id])
    assert.deepEqual(await handle.origins(account, [ref.id]), [{ id: ref.id, name: ref.name, source: 'upload', outside: false }])
    const { rows } = await platform.db.query('select text_status, text_claimed_at from files_files where id = $1', [ref.id])
    assert.deepEqual(rows, [{ text_status: 'pending', text_claimed_at: null }])
  })

  test('a file whose reader could not be started waits, and is read at its next time', async () => {
    const { store, look } = withClock()
    const account = newId('acct')
    const ref = await withoutReaders(() => putRead(store, account, LEASE))
    assert.equal(ref.text.status, 'waiting')
    await look()
    assert.deepEqual(await store.text(account, ref.id), { status: 'waiting', lines: [], truncated: false })
    const opened = await store.open(account, ref.id)
    assert.ok(opened)
    assert.equal((await buffer(opened.stream)).toString(), 'Rent goes up in May')
    await look(1)
    assert.deepEqual(await store.text(account, ref.id), { status: 'ok', lines: [{ text: 'Rent goes up in May' }], truncated: false })
    assert.deepEqual(triesOf(ref.id), [1])
  })

  test('a file whose reader never starts is tried five times with growing pauses, then is unread and not failed', async () => {
    const { store, look } = withClock()
    const account = newId('acct')
    await withoutReaders(async () => {
      const ref = await putRead(store, account, LEASE)
      for (const [n, pause] of [1, 5, 30, 120].entries()) {
        await look(pause - 0.5)
        assert.deepEqual([(await store.meta(account, ref.id))?.text.status, triesOf(ref.id).length], ['waiting', n + 1])
        await look(0.5)
        assert.equal(triesOf(ref.id).length, n + 2)
      }
      assert.equal((await store.meta(account, ref.id))?.text.status, 'unread')
      await look(10_000)
      assert.deepEqual(triesOf(ref.id), [1, 2, 3, 4, 5])
    })
  })

  test('opening a waiting file many times starts no reader before its time, and one reader after it', async () => {
    const { store, opened, pass } = withClock()
    const account = newId('acct')
    const ref = await withoutReaders(() => putRead(store, account, LEASE))
    const press = () => Promise.all(Array.from({ length: 20 }, () => store.text(account, ref.id)))
    assert.deepEqual(new Set((await press()).map(text => text?.status)), new Set(['waiting']))
    assert.deepEqual([opened.length, triesOf(ref.id)], [1, [1]])
    const late = withClock()
    await withoutReaders(() => late.look(1))
    assert.deepEqual([late.opened.length, triesOf(ref.id)], [1, [1, 2]])
    pass(6)
    assert.deepEqual(new Set((await press()).map(text => text?.status)), new Set(['ok']))
    assert.equal(opened.length, 2)
  })

  test('a waiting file that is deleted is gone, and no look asks for it again', async () => {
    const { store, look, opened } = withClock()
    const account = newId('acct')
    const ref = await withoutReaders(() => putRead(store, account, LEASE))
    await store.remove(account, ref.id)
    const before = opened.length
    for (const minutes of [1, 5, 30, 120]) await look(minutes)
    assert.deepEqual([opened.length - before, triesOf(ref.id)], [0, [1]])
    assert.deepEqual([await store.meta(account, ref.id), await store.text(account, ref.id)], [null, null])
    assert.equal((await platform.db.query('select 1 from files_files where id = $1', [ref.id])).rowCount, 0)
  })

  test('a file that storage does not give out right now waits like one whose reader could not be started', async () => {
    let error: Error | null = Object.assign(new Error('S3 GET answered 503 SlowDown'), { code: 'SlowDown' })
    const { store, look } = withClock(() => error)
    const account = newId('acct')
    const ref = await withoutReaders(() => putRead(store, account, LEASE))
    await look(1)
    assert.deepEqual([(await store.meta(account, ref.id))?.text.status, triesOf(ref.id)], ['waiting', [1, 2]])
    error = null
    await look(5)
    assert.equal((await store.meta(account, ref.id))?.text.status, 'ok')
  })

  test('a file that storage no longer has is failed at once', async () => {
    const missing = Object.assign(new Error('S3 GET answered 404 NoSuchKey'), { code: 'NoSuchKey' })
    for (const later of [missing, null]) {
      let error: Error | null = null
      const { store, look } = withClock(() => error)
      const account = newId('acct')
      const ref = await withoutReaders(() => putRead(store, account, LEASE))
      error = later
      if (!later) await platform.files.remove(`${account}/${ref.id}`)
      await look(1)
      assert.deepEqual([(await store.meta(account, ref.id))?.text.status, triesOf(ref.id)], ['failed', [1]])
    }
  })

  test('a file whose text cannot be saved counts each try, and it never keeps the other files of a look waiting', async () => {
    const refused = new Map<unknown, 'text' | 'all'>()
    const { store, pass, look } = withClock(undefined, undefined, async (id, isText) => {
      if (refused.get(id) === 'all' || (isText && refused.has(id))) throw new Error('The database refuses this row')
    })
    const account = newId('acct')
    const ids = await withoutReaders(async () => {
      const made: FileId[] = []
      for (let i = 0; i < 3; i++) {
        made.push((await putRead(store, account, LEASE)).id)
        pass(0.01)
      }
      return made
    })
    const [stuck, unsaved, good] = ids
    assert.ok(stuck && unsaved && good)
    refused.set(stuck, 'all').set(unsaved, 'text')
    await look(1)
    assert.equal((await store.meta(account, good))?.text.status, 'ok')
    for (const [n, pause] of [5, 30, 120].entries()) {
      assert.deepEqual([(await store.meta(account, unsaved))?.text.status, triesOf(unsaved).length], ['waiting', n + 2])
      await look(pause)
    }
    assert.equal((await store.meta(account, unsaved))?.text.status, 'unread')
    await look(10_000)
    assert.deepEqual(triesOf(unsaved), [1, 2, 3, 4, 5])
  })

  test('a file that is deleted, or whose account is erased, while it is read again leaves nothing behind', async () => {
    const identityHandle = identity.start(platform, () => {
      throw new Error('identity uses no module')
    })
    const ways = [
      (account: AccountId, id: FileId) => handle.remove(account, id),
      (account: AccountId) => eraseAccount(platform, [identityHandle], account, { settleMs: 0, stopMs: 0 }),
    ]
    for (const remove of ways) {
      const account = newId('acct')
      let removed = 0
      const { store, look } = withClock(undefined, undefined, async (id, isText) => {
        if (!isText || id !== ref.id) return
        removed++
        await remove(account, ref.id)
      })
      const ref = await withoutReaders(() => putRead(store, account, LEASE))
      const stored = join(platform.config.filesDir, account, ref.id)
      assert.ok(existsSync(stored))
      await look(1)
      assert.equal(removed, 1)
      assert.equal(await store.text(account, ref.id), null)
      assert.equal((await platform.db.query('select 1 from files_files where account_id = $1', [account])).rowCount, 0)
      assert.equal(existsSync(stored), false)
      await look(10)
      assert.equal(removed, 1)
    }
  })

  test('two servers that look at the same time read each waiting file once', async () => {
    const [one, other] = [withClock(), withClock()]
    const account = newId('acct')
    const refs = await withoutReaders(() => Promise.all(Array.from({ length: 6 }, () => putRead(one.store, account, LEASE))))
    one.opened.length = 0
    await Promise.all([one.look(1), other.look(1)])
    assert.deepEqual([...one.opened, ...other.opened].toSorted(), refs.map(ref => `${account}/${ref.id}`).toSorted())
    for (const ref of refs) assert.equal((await one.store.meta(account, ref.id))?.text.status, 'ok')
  })

  test('a server that saw a file waiting before another tried it leaves it for its next time', async () => {
    const seen = Promise.withResolvers<void>()
    const tried = Promise.withResolvers<void>()
    const slow = withClock(undefined, () => (seen.resolve(), tried.promise))
    const quick = withClock()
    const account = newId('acct')
    await withoutReaders(async () => {
      const ref = await putRead(quick.store, account, LEASE)
      const looking = slow.look(1)
      await seen.promise
      await quick.look(1)
      tried.resolve()
      await looking
      assert.deepEqual([slow.opened, triesOf(ref.id)], [[], [1, 2]])
    })
  })

  test('one look takes a hundred files at most, and one workspace cannot keep the others waiting', async () => {
    const { look } = withClock()
    const [many, few] = [newId('acct'), newId('acct')]
    const due = platform.clock.now().getTime()
    const add = (account: string, count: number, at: number) => platform.db.query(
      `insert into files_files (id, account_id, name, kind, content_type, size, sha256, source, text_tries, text_next_at, created_at)
       select $1 || '-' || n, $1, 'old.doc', 'doc', 'application/msword', 1, 'x', 'upload', 1, $3, $3 from generate_series(1, $2::int) n`,
      [account, count, new Date(at)],
    )
    await add(many, 1_000, due - HOUR)
    await add(few, 2, due)
    const left = async (account: string) => (await platform.db.query(`select 1 from files_files where account_id = $1 and text_status = 'pending'`, [account])).rowCount
    await look()
    assert.deepEqual([await left(many), await left(few)], [902, 0])
    await look()
    assert.equal(await left(many), 802)
    await platform.db.query('delete from files_files where account_id = $1', [many])
  })

  test('files are there for their own account until they are removed, also when their text is pending, which stays so', async () => {
    const { account, ref } = await putAndRead('plan.md')
    const removed = await handle.put(account, { name: 'old.md', body: fixture('plan.md'), source: 'upload' })
    await handle.remove(account, removed.id)
    const { ref: foreign } = await putAndRead('plan.md')
    await platform.db.query(`update files_files set text_status = 'pending', text_claimed_at = null where id = $1`, [ref.id])
    const there = await platform.db.tx(tx => handle.present(tx, account, [foreign.id, removed.id, ref.id]))
    assert.deepEqual([...there], [ref.id])
    const { rows } = await platform.db.query('select text_status, text_claimed_at from files_files where id = $1', [ref.id])
    assert.deepEqual(rows, [{ text_status: 'pending', text_claimed_at: null }])
  })

  test('a file with text is read from the store once, and a picture not at all', async () => {
    let opens = 0
    const spyPlatform = {
      ...platform,
      files: {
        put: platform.files.put,
        remove: platform.files.remove,
        removeFolder: platform.files.removeFolder,
        open(key: string) {
          opens++
          return platform.files.open(key)
        },
      },
    }
    const identityHandle = identity.start(spyPlatform, () => {
      throw new Error('identity uses no module')
    })
    const spyFiles = files.start(spyPlatform, (module => {
      if (module !== identity) throw new Error(`files does not use ${module.name}`)
      return identityHandle
    }) as Parameters<typeof files.start>[1])
    const account = newId('acct')
    const bufRes = await putRead(spyFiles, account, { name: 'report.docx', body: fixture('report.docx'), source: 'upload' })
    assert.equal(bufRes.text.status, 'ok')
    const streamRes = await putRead(spyFiles, account, { name: 'notes.txt', body: Readable.from([fixture('notes.txt')]), source: 'upload' })
    assert.equal(streamRes.text.status, 'ok')
    const imgRes = await putRead(spyFiles, account, { name: 'photo.png', body: Readable.from([fixture('photo.png')]), source: 'upload' })
    assert.equal(imgRes.text.status, 'none')
    assert.equal((await spyFiles.meta(account, bufRes.id))?.text.lineCount, 6)
    assert.equal(opens, 2)
  })
})


function leftover(folder: string, name: string, idleMs: number) {
  const dir = join(platform.config.filesDir, folder)
  mkdirSync(dir, { recursive: true })
  const path = join(dir, name)
  writeFileSync(path, 'half a file')
  const at = new Date(platform.clock.now().getTime() - idleMs)
  utimesSync(path, at, at)
  return path
}

async function swept(paths: string[]) {
  for (const end = Date.now() + 5000; paths.some(p => existsSync(p)) && Date.now() < end;) await new Promise(ok => setTimeout(ok, 20))
  return paths.filter(p => existsSync(p))
}

test('a starting server removes unfinished files a killed server left, and says how much it found first', async () => {
  const account = newId('acct')
  const left = [leftover(account, `${newId('file')}.partial-41-1766300000000`, 2 * HOUR), leftover('channels/email', `${'a'.repeat(64)}.eml.partial-7-1766300000000`, 26 * HOUR)]
  const from = platform.logs.length
  startFiles()
  assert.deepEqual(await swept(left), [])
  const found = platform.logs.slice(from).find(l => l['event'] === 'files.partials_found')
  assert.deepEqual([found?.['files'], found?.['bytes']], [2, 22])
})

test('a sweep keeps saved files, and an unfinished file that was written to within the hour', async () => {
  const account = newId('acct')
  const saved = await handle.put(account, { name: 'plan.txt', body: new TextEncoder().encode('the plan'), source: 'upload' })
  const savedPath = join(platform.config.filesDir, account, saved.id)
  const longAgo = new Date(platform.clock.now().getTime() - 90 * 24 * HOUR)
  utimesSync(savedPath, longAgo, longAgo)
  const oldServerStillWrites = leftover(account, `${newId('file')}.partial-41-1000000000000`, HOUR / 2)
  const abandoned = leftover(account, `${newId('file')}.partial-41-1000000000000`, HOUR + 1000)
  startFiles()
  assert.deepEqual(await swept([abandoned]), [])
  assert.ok(existsSync(savedPath))
  assert.ok(existsSync(oldServerStillWrites))
})

test('a file being uploaded while another server starts is saved whole', async () => {
  const account = newId('acct')
  const body = new PassThrough()
  const saving = handle.put(account, { name: 'slow.txt', body, source: 'upload' })
  body.write('first half, ')
  const dir = join(platform.config.filesDir, account)
  for (const end = Date.now() + 5000; !(existsSync(dir) && readdirSync(dir).length) && Date.now() < end;) await new Promise(ok => setTimeout(ok, 20))
  const now = platform.clock.now()
  utimesSync(join(dir, readdirSync(dir)[0] ?? ''), now, now)
  const abandoned = leftover(account, `${newId('file')}.partial-41-1766300000000`, 2 * HOUR)
  startFiles()
  assert.deepEqual(await swept([abandoned]), [])
  body.end('second half')
  const saved = await saving
  const opened = await handle.open(account, saved.id)
  assert.ok(opened)
  assert.equal((await buffer(opened.stream)).toString(), 'first half, second half')
})
