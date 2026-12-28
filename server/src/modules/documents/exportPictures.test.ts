import assert from 'node:assert/strict'
import { test } from 'node:test'
import JSZip from 'jszip'
import { exportFile } from './convert.ts'
import { exportDocx } from './docx.ts'
import { forWord } from './exportPictures.ts'
import { para, pdfPictures, readPdf, template } from './fixtures.testkit.ts'
import { CONVERT_LIMITS, DECODE_LIMITS, PICTURE_LIMITS, type DecodeLimits } from './limits.ts'
import type { DocumentBody } from './model.ts'
import type { DrawnPicture } from './pictures.ts'
import { gifOf, jpegHead, png, pngOf, screenshot, type PngLook } from './pictures.testkit.ts'
import { exportPdf } from './pdf.ts'
import { measure } from './pictureSize.ts'

const AT = '2026-12-16T09:00:00Z'
type Image = NonNullable<DrawnPicture['image']>

let made = 0
const drawnOf = (bytes: Uint8Array, more: Partial<DrawnPicture> = {}): DrawnPicture => {
  const size = measure(bytes)
  assert.ok(size && typeof size !== 'string', String(size))
  const image: Image = { type: size.type, bytes: new Uint8Array(bytes) }
  return { type: 'picture', id: 'pic', file: `file-${++made}`, alt: '', width: size.width, height: size.height, image, ...more }
}
const exported = async (body: DocumentBody, look: Parameters<typeof template> | null = null) => (await exportFile({ op: 'pdf', title: '', body, template: look && template(...look), at: AT })).bytes
const only = async (bytes: Uint8Array) => {
  const pictures = await pdfPictures(await exported([drawnOf(bytes)]))
  assert.equal(pictures.length, 1)
  const [picture] = pictures
  assert.ok(picture)
  return picture
}

const colors = (x: number, y: number) => [(x * 19) & 255, (y * 23) & 255, (x * y * 7) & 255] as const
const white = (color: number, a: number) => Math.round((color * a) / 255 + 255 - a)

test('a see-through PNG lies on white in the PDF, however its bytes are written', async () => {
  const across = 13
  const down = 11
  const alphas = [0, 64, 128, 255]
  const alpha = (x: number, y: number) => alphas[(x + y) % 4] ?? 0
  const rows = (cell: (x: number, y: number) => readonly number[]) => Array.from({ length: down }, (_down, y) => Array.from({ length: across }, (_, x) => cell(x, y)).flat())
  const check = async (said: string, bytes: Uint8Array, wanted: (x: number, y: number) => readonly number[]) => {
    const picture = await only(bytes)
    assert.deepEqual([picture.width, picture.height], [across, down], said)
    for (let y = 0; y < down; y++) {
      for (let x = 0; x < across; x++) {
        const [is, was] = [picture.at(x, y).slice(0, 3), wanted(x, y)]
        assert.ok(is.length === 3 && is.every((value, i) => Math.abs(value - (was[i] ?? 0)) <= 1), `${said} at ${x},${y}: ${is.join()} is not ${was.join()}`)
      }
    }
  }
  const flat = (x: number, y: number) => colors(x, y).map(color => white(color, alpha(x, y)))
  const looks: PngLook[] = [...[0, 1, 2, 3, 4].map(filter => ({ filter })), { woven: true, filter: 4 }]
  for (const look of looks) await check(`color ${JSON.stringify(look)}`, pngOf(rows((x, y) => [...colors(x, y), alpha(x, y)]), look), flat)
  await check('color of 16 bits', pngOf(rows((x, y) => [...colors(x, y), alpha(x, y)].map(value => value * 257)), { bits: 16, filter: 4 }), flat)
  await check('gray', pngOf(rows((x, y) => [(x * 19) & 255, alpha(x, y)]), { kind: 4, filter: 3 }), (x, y) => [0, 0, 0].map(() => white((x * 19) & 255, alpha(x, y))))
  const palette = [255, 0, 0, 0, 255, 0, 0, 0, 255, 9, 9, 9]
  for (const bits of [2, 4, 8]) {
    for (const woven of [false, true]) {
      await check(`palette of ${bits} bits ${woven}`, pngOf(rows((x, y) => [(x + y) % 4]), { kind: 3, bits, palette, clear: [255, 128, 0], woven }), (x, y) => [[255, 0, 0], [127, 255, 127], [255, 255, 255], [9, 9, 9]][(x + y) % 4] ?? [])
    }
  }
  await check('one clear color', pngOf(rows((x, y) => ((x + y) % 2 ? [1, 2, 3] : [1, 2, 4])), { kind: 2, clear: [0, 1, 0, 2, 0, 3] }), (x, y) => ((x + y) % 2 ? [255, 255, 255] : [1, 2, 4]))
  await check('woven with no clear part', pngOf(rows(colors), { kind: 2, woven: true }), colors)
})

const cell = (x: number, y: number) => (x * x + y * 31 + ((x * y) >> 3)) & 255

test('a GIF shows its first picture in the PDF, also when it is large, woven or see-through', async () => {
  const palette = Array.from({ length: 256 }, (_, i) => [i, 255 - i, (i * 7) & 255]).flat()
  const color = (at: number) => palette.slice(at * 3, at * 3 + 3)
  const rows = Array.from({ length: 140 }, (_down, y) => Array.from({ length: 180 }, (_, x) => cell(x, y)))
  for (const woven of [false, true]) {
    const picture = await only(gifOf(rows, palette, { woven }))
    for (let y = 0; y < 140; y++) for (let x = 0; x < 180; x++) assert.deepEqual(picture.at(x, y).slice(0, 3), color(cell(x, y)), `${woven} ${x},${y}`)
  }
  const placed = await only(gifOf([[5, 7, 5], [7, 5, 7]], palette, { clear: 7, left: 2, top: 1, width: 6, height: 4 }))
  assert.deepEqual([[0, 0], [2, 1], [3, 1], [3, 2]].map(([x = 0, y = 0]) => placed.at(x, y).slice(0, 3)), [[255, 255, 255], color(5), [255, 255, 255], color(5)])
})

test('a picture stands at its size, inside the page, with its words under it and the next text below', async () => {
  for (const look of [null, ['cong-van', 'Times New Roman', {}], ['plain', 'Arial', {}]] as const) {
    const bytes = await exported([para('a', 'Trước'), drawnOf(png(3000, 1000), { alt: 'Bản vẽ kho mới' }), para('b', 'Giữa'), drawnOf(png(200, 9000)), drawnOf(png(96, 48)), para('c', 'Sau')], look && [...look])
    const [{ items }, pictures] = await Promise.all([readPdf(bytes), pdfPictures(bytes)])
    const [wide, tall, small] = pictures
    assert.ok(wide && tall && small && pictures.length === 3)
    const lineOf = (said: string) => items[wide.page - 1]?.find(item => item.str.includes(said))?.transform[5] ?? NaN
    assert.ok(Math.abs(wide.wide / wide.tall - 3) < 0.02 && wide.left > 40 && wide.left + wide.wide < 595.3 - 40, `${wide.left} ${wide.wide}`)
    assert.ok(lineOf('Trước') > wide.bottom + wide.tall)
    assert.ok(lineOf('Bản') < wide.bottom && lineOf('Giữa') < lineOf('Bản'))
    assert.ok(tall.bottom > 40 && tall.bottom + tall.tall < 842 - 20 && tall.tall > 400)
    assert.ok(Math.abs(small.wide - 72) < 0.5 && Math.abs(small.tall - 36) < 0.5)
  }
})

test('a picture can be seen on a page whose margins leave no height for the text', async () => {
  const low = ['plain', 'Arial', {}, { height: 50, margins: { top: 25, bottom: 25, left: 25, right: 25 } }] as const
  const [picture, ...others] = await pdfPictures(await exported([para('a', 'Trước'), drawnOf(png(1200, 600), { alt: 'Bản vẽ kho mới' })], [...low]))
  assert.ok(picture && !others.length)
  assert.ok(picture.tall > 50 && Math.abs(picture.wide / picture.tall - 2) < 0.05, `${picture.wide} × ${picture.tall}`)
  assert.ok(picture.bottom > 0 && picture.bottom + picture.tall < (50 / 25.4) * 72, `${picture.bottom}`)
})

test('a picture used twice shows in both places of a PDF, and two that differ never change places, whatever their files are called', async () => {
  const [first, second] = [screenshot(40, 30, 5), screenshot(40, 30, 90)]
  const pdf = await exported([drawnOf(first, { file: 'Hình ảnh số 1 – “đầu”' }), drawnOf(second, { file: 'Hình ảnh số 2 – “sau” 🏠' }), drawnOf(first, { file: 'Hình ảnh số 1 – “đầu”' }), drawnOf(first, { file: 'tải lên lần nữa' })])
  assert.deepEqual((await pdfPictures(pdf)).map(picture => picture.at(0, 0).slice(0, 3)), [[0, 5, 0], [0, 90, 0], [0, 5, 0], [0, 5, 0]])
})

test('a picture that is damaged says so in the Word file and in the PDF, and everything else is still there', async () => {
  const whole = pngOf([[1, 2, 3, 128, 1, 2, 3, 4]])
  const cut = whole.subarray(0, whole.length - 14)
  const short = pngOf([[1, 2, 3, 4]])
  short.writeUInt32BE(900, 20)
  const wrongDepth = pngOf([[1, 2, 3, 4]])
  wrongDepth[24] = 3
  const tooLong = pngOf([[1, 2, 3, 4]], { more: 40_000_000 })
  const plain = pngOf([[1, 2, 3]], { kind: 2 })
  plain.writeUInt32BE(900, 20)
  for (const bytes of [cut, short, wrongDepth, tooLong, plain, gifOf([[1, 2]], [1, 1, 1]).subarray(0, 790)]) {
    const body = [para('a', 'Trước'), drawnOf(bytes, { alt: 'Bản vẽ' }), drawnOf(png(40, 30)), drawnOf(gifOf([[1, 2]], [1, 1, 1])), para('b', 'Sau')]
    const word = await JSZip.loadAsync((await exportFile({ op: 'docx', title: '', body, template: null, at: AT })).bytes)
    const xml = await word.file('word/document.xml')?.async('string') ?? ''
    assert.match(xml.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' '), /Trước Picture can’t be shown\. Its file is damaged\. It shows: Bản vẽ Sau/)
    assert.equal(xml.match(/<w:drawing>/g)?.length, 2)
    const pdf = await exported(body)
    assert.match((await readPdf(pdf)).text, /Trước Picture can’t be shown\. Its file is damaged\. It shows: Bản vẽ Sau/)
    assert.equal((await pdfPictures(pdf)).length, 2)
  }
})

const LINE = 'Picture left out: this file can’t carry all pictures of the document. Open the document in Legan to see it.'
const DAMAGED = 'Picture can’t be shown. Its file is damaged.'
const count = (text: string, line: string) => text.split(line).length - 1
const sizeOf = ({ image }: DrawnPicture) => image?.bytes.length ?? 0
const seeThrough = (width: number, height: number, bits = 8) => pngOf(Array.from({ length: height }, (_down, y) => Array.from({ length: width * 4 }, (_, x) => Math.imul(x * 977 + y * 131_071 + 1, 2_654_435_761) >>> 24)), { bits })

const within = async (limits: Partial<DecodeLimits>, body: DocumentBody, spent?: () => number) => {
  const { bytes } = await exportPdf({ title: '', body }, { at: new Date(AT), limits: { ...DECODE_LIMITS, ...limits }, ...(spent && { spent }) })
  const held = [...Buffer.from(bytes).toString('latin1').matchAll(/\/Subtype \/Image[^>]*?\/Width (\d+)\s*\/Height (\d+)/g)].map(([, width, height]) => [Number(width), Number(height)])
  return { text: (await readPdf(bytes)).text, held }
}
const inWord = async (body: DocumentBody, limits: Partial<DecodeLimits> = {}) => {
  const { bytes } = await exportDocx({ title: '', body: forWord(body, { ...DECODE_LIMITS, ...limits }) }, { at: new Date(AT) })
  const xml = await (await JSZip.loadAsync(bytes)).file('word/document.xml')?.async('string') ?? ''
  return { text: xml.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' '), drawn: count(xml, '<w:drawing>') }
}

test('a see-through picture larger than a PDF can carry is left out, and the smaller one beside it is drawn', async () => {
  const { text, held } = await within({ each: 300 }, [drawnOf(seeThrough(20, 16), { alt: 'Lớn' }), drawnOf(seeThrough(20, 15))])
  assert.ok(text.includes(`${LINE} It shows: Lớn`), text)
  assert.deepEqual(held, [[20, 15]])
})

test('a PDF with many large pictures holds them up to the total, leaves out the next one and says so', async () => {
  const full = [[20, 20], [20, 20], [10, 20]].map(([width, height], left) => drawnOf(gifOf([[0]], [0, 0, 0], { left, width: width ?? 0, height: height ?? 0 })))
  const { text, held } = await within({ each: 400, all: 1000 }, [para('a', 'Trước'), ...full, para('b', 'Giữa'), drawnOf(gifOf([[0]], [0, 0, 0]), { alt: 'Hình cuối' }), drawnOf(jpegHead(30, 20, 0)), para('c', 'Sau')])
  assert.match(text, /Trước.*Giữa.*Picture left out: .* It shows: Hình cuối.*Sau/s)
  assert.equal(count(text, LINE), 1)
  assert.deepEqual(held, [[20, 20], [20, 20], [10, 20], [30, 20]])
})

test('once the drawn pictures of a PDF are large enough, every later see-through one and GIF has its line, and other pictures still go in', async () => {
  const body = [drawnOf(seeThrough(12, 10)), drawnOf(seeThrough(60, 50), { alt: 'Hai' }), drawnOf(seeThrough(2, 2), { alt: 'Ba' }), drawnOf(gifOf([[1, 2]], [1, 1, 1]), { alt: 'Bốn' }), drawnOf(png(40, 30)), drawnOf(jpegHead(30, 20, 0))]
  const asTheyAre = body.slice(4).reduce((sum, block) => sum + ((block as DrawnPicture).image?.bytes.length ?? 0), 0)
  const { text, held } = await within({ bytes: asTheyAre + 1500 }, body)
  for (const said of ['Hai', 'Ba', 'Bốn']) assert.ok(text.includes(`${LINE} It shows: ${said}`), said)
  assert.equal(count(text, LINE), 3)
  assert.deepEqual(held, [[12, 10], [40, 30], [30, 20]])
  assert.equal((await within({}, body)).held.length, body.length)
})

test('pictures that go in as they are count first in a PDF, and in both files the ones past the total have their line', async () => {
  const [first, second] = [drawnOf(png(40, 30, 3000), { alt: 'Một' }), drawnOf(jpegHead(30, 20, 3000), { alt: 'Hai' })]
  const body = [drawnOf(seeThrough(30, 20), { alt: 'Trong suốt' }), first, second, { ...first, id: 'again' }, para('z', 'Sau')]
  const pdf = await within({ bytes: sizeOf(first) + sizeOf(second) + 100 }, body)
  assert.deepEqual(pdf.held, [[40, 30], [30, 20]])
  assert.ok(pdf.text.includes(`${LINE} It shows: Trong suốt`) && pdf.text.includes('Sau'), pdf.text)
  const less = await within({ bytes: sizeOf(first) + 100 }, body)
  assert.deepEqual(less.held, [[40, 30]])
  assert.equal(count(less.text, LINE), 2)
  const word = await inWord(body.slice(1), { bytes: sizeOf(first) + 100 })
  assert.equal(word.drawn, 2)
  assert.ok(word.text.includes(`${LINE} It shows: Hai`) && word.text.includes('Sau'), word.text)
})

test('what a document may hold as it is always fits in one file, and so do 25 pictures of a full screen', async () => {
  assert.ok(DECODE_LIMITS.bytes < CONVERT_LIMITS.replyBytes && PICTURE_LIMITS.bytes <= DECODE_LIMITS.bytes)
  const { each, all, bytes } = DECODE_LIMITS
  const { text, held } = await within({ each: each / 100, all: all / 100, bytes: bytes / 100 }, Array.from({ length: 25 }, (_, at) => drawnOf(screenshot(288, 180, at * 10))), () => 0)
  assert.equal(held.length, 25)
  assert.equal(count(text, LINE), 0)
})

test('a see-through picture of 16 bits counts as twice its size', async () => {
  const [plain, deep] = [seeThrough(20, 10), seeThrough(20, 10, 16)]
  assert.deepEqual((await within({ each: 200 }, [drawnOf(plain), drawnOf(deep)])).held, [[20, 10]])
  assert.equal((await within({ each: 400, all: 400 }, [drawnOf(deep), drawnOf(plain)])).held.length, 1)
  assert.equal((await within({ each: 400, all: 600 }, [drawnOf(deep), drawnOf(plain)])).held.length, 2)
})

test('the see-through pictures of a PDF end at their time, and the file is finished with a line for each one left out', async () => {
  let time = 0
  const body = [drawnOf(seeThrough(9, 9)), drawnOf(seeThrough(8, 8)), drawnOf(seeThrough(7, 7), { alt: 'Ba' }), drawnOf(gifOf([[1, 2]], [1, 1, 1]), { alt: 'Bốn' }), drawnOf(png(40, 30)), drawnOf(jpegHead(30, 20, 0)), para('z', 'Sau')]
  const { text, held } = await within({ ms: 900 }, body, () => (time += 300))
  assert.deepEqual(held, [[9, 9], [8, 8], [40, 30], [30, 20]])
  assert.ok(text.includes(`${LINE} It shows: Ba`) && text.includes(`${LINE} It shows: Bốn`) && text.includes('Sau'), text)
  assert.equal(count(text, LINE), 2)
})

test('a large see-through picture of a PDF ends earlier than a small one', async () => {
  let time = 0
  const body = [drawnOf(seeThrough(20, 20), { alt: 'Một' }), drawnOf(seeThrough(20, 20), { alt: 'Hai' }), drawnOf(seeThrough(10, 10))]
  const { text, held } = await within({ ms: 900, pixelsPerMs: 1 }, body, () => (time += 300))
  assert.deepEqual(held, [[20, 20]])
  assert.equal(count(text, LINE), 2)
  time = 0
  const longer = await within({ ms: 1_050, pixelsPerMs: 1 }, body, () => (time += 300))
  assert.deepEqual(longer.held, [[20, 20], [20, 20], [10, 10]])
})

test('a damaged PNG that comes after the limit never stops the export of a PDF or a Word file', async () => {
  const [short, cut] = [png(40, 30), png(41, 30)]
  short.writeUInt32BE(900, 20)
  const body = [drawnOf(short), drawnOf(cut.subarray(0, cut.length - 14), { alt: 'Cụt' }), drawnOf(png(42, 30)), para('z', 'Sau')]
  const { text, held } = await within({ all: 0 }, body)
  assert.deepEqual(held, [[40, 900], [42, 30]])
  assert.ok(text.includes(`${DAMAGED} It shows: Cụt`) && text.includes('Sau'), text)
  const word = await inWord(body, { all: 0 })
  assert.equal(word.drawn, 3)
  assert.match(word.text, /Sau/)
})

test('a JPEG with spare bytes between its parts is in the PDF, and the text around it too', async () => {
  const whole = jpegHead(40, 30, 100)
  for (const spare of [[0xff], [0xff, 0xff, 0xff], [0xff, 0x01]]) {
    const pdf = await exported([para('a', 'Trước'), drawnOf(Buffer.concat([whole.subarray(0, 2), Buffer.from(spare), whole.subarray(2)])), para('b', 'Sau')])
    assert.match((await readPdf(pdf)).text, /Trước[\s\S]*Sau/)
    assert.match(Buffer.from(pdf).toString('latin1'), /\/Width 40\s+\/Height 30/)
  }
})

test('a JPEG that a PDF cannot show has its line there, and the file still holds everything else', async () => {
  const [twoColors, good] = [jpegHead(31, 20, 0), jpegHead(32, 20, 10)]
  twoColors[11] = 2
  const body = [drawnOf(twoColors, { alt: 'Hai' }), drawnOf(good), para('z', 'Sau')]
  const { text, held } = await within({}, body)
  assert.deepEqual(held, [[32, 20]])
  assert.ok(text.includes(`${DAMAGED} It shows: Hai`) && text.includes('Sau'), text)
  assert.equal((await inWord(body)).drawn, 2)
})

test('a GIF whose picture is larger than the GIF itself counts as damaged in the Word file and in the PDF', async () => {
  const body = [drawnOf(gifOf([[1, 2, 1], [2, 1, 2]], [1, 1, 1], { width: 2, height: 2 }), { alt: 'Quá khổ' }), drawnOf(gifOf([[1, 2]], [1, 1, 1]))]
  const [pdf, word] = [await within({}, body), await inWord(body)]
  assert.deepEqual([pdf.held.length, word.drawn], [1, 1])
  for (const { text } of [pdf, word]) assert.ok(text.includes(`${DAMAGED} It shows: Quá khổ`), text)
})

test('every place of a picture in the Word file holds the bytes of its own picture', async () => {
  const [first, second, photo] = [screenshot(40, 30, 5), screenshot(40, 30, 90), jpegHead(30, 20, 10)]
  const [one, two, three] = [drawnOf(first), drawnOf(second), drawnOf(photo)]
  const order = [one, two, one, three, two, one]
  const { bytes } = await exportFile({ op: 'docx', title: 'Bản vẽ', body: order.map((block, at) => ({ ...block, id: `pic-${at}` })), template: null, at: AT })
  const zip = await JSZip.loadAsync(bytes)
  const [xml, links] = await Promise.all(['word/document.xml', 'word/_rels/document.xml.rels'].map(async path => await zip.file(path)?.async('string') ?? ''))
  const shown = await Promise.all([...(xml ?? '').matchAll(/r:embed="([^"]+)"/g)].map(async ([, id]) => {
    const link = (links ?? '').match(/<Relationship [^>]*>/g)?.find(each => each.includes(`Id="${id}"`))
    return zip.file(`word/${/Target="([^"]+)"/.exec(link ?? '')?.[1]}`)?.async('nodebuffer')
  }))
  assert.equal(shown.length, order.length)
  for (const [at, { image }] of order.entries()) assert.ok(image && shown[at]?.equals(image.bytes), String(at))
  assert.equal(Object.keys(zip.files).filter(path => /^word\/media\/./.test(path)).length, 3)
})
