import assert from 'node:assert/strict'
import { test } from 'node:test'
import JSZip from 'jszip'
import { exportFile } from './convert.ts'
import { forPdf, forWord } from './exportPictures.ts'
import { para, pdfPictures, readPdf, template } from './fixtures.testkit.ts'
import { CONVERT_LIMITS, DECODED_PIXELS, PDF_PICTURE_BYTES, PICTURE_LIMITS } from './limits.ts'
import type { DocumentBody } from './model.ts'
import type { DrawnPicture } from './pictures.ts'
import { gifOf, grainy, jpegHead, png, pngOf, screenshot, type PngLook } from './pictures.testkit.ts'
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
const endedAs = (body: DocumentBody) => (body as DrawnPicture[]).map(({ image, left }) => (image ? 'drawn' : left))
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

test('a picture that is damaged says so in the Word file and in the PDF, and everything else is still there', async () => {
  const whole = pngOf([[1, 2, 3, 128, 1, 2, 3, 4]])
  const cut = whole.subarray(0, whole.length - 14)
  const short = pngOf([[1, 2, 3, 4]])
  short.writeUInt32BE(900, 20)
  const wrongDepth = pngOf([[1, 2, 3, 4]])
  wrongDepth[24] = 3
  const bomb = pngOf([[1, 2, 3, 4]], { more: 40_000_000 })
  const plain = pngOf([[1, 2, 3]], { kind: 2 })
  plain.writeUInt32BE(900, 20)
  for (const bytes of [cut, short, wrongDepth, bomb, plain, gifOf([[1, 2]], [1, 1, 1]).subarray(0, 790)]) {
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

test('a see-through picture larger than a PDF can carry is left out, and the smaller one beside it is drawn', async () => {
  const small = screenshot(400, 300, 5)
  const large = screenshot(400, 300, 6)
  const side = Math.ceil(Math.sqrt(DECODED_PIXELS.each)) + 1
  large.writeUInt32BE(side, 16)
  large.writeUInt32BE(side, 20)
  const pdf = await exported([drawnOf(large, { alt: 'Lớn' }), drawnOf(small)])
  assert.match((await readPdf(pdf)).text, /Picture left out\. .* It shows: Lớn/)
  assert.deepEqual((await pdfPictures(pdf)).map(({ width, height }) => [width, height]), [[400, 300]])
})

test('a JPEG with spare bytes between its parts is in the PDF, and the text around it too', async () => {
  const whole = jpegHead(40, 30, 100)
  for (const spare of [[0xff], [0xff, 0xff, 0xff], [0xff, 0x01]]) {
    const pdf = await exported([para('a', 'Trước'), drawnOf(Buffer.concat([whole.subarray(0, 2), Buffer.from(spare), whole.subarray(2)])), para('b', 'Sau')])
    assert.match((await readPdf(pdf)).text, /Trước[\s\S]*Sau/)
    assert.match(Buffer.from(pdf).toString('latin1'), /\/Width 40\s+\/Height 30/)
  }
})

test('many large pictures that are slow to read stop before the time of the converter is over', () => {
  const side = Math.floor(Math.sqrt(DECODED_PIXELS.each))
  const large = (bytes: Buffer) => {
    if (bytes[0] === 0x47) {
      bytes.writeUInt16LE(side, 6)
      bytes.writeUInt16LE(side, 8)
      return bytes.subarray(0, 790)
    }
    bytes.writeUInt32BE(side, 16)
    bytes.writeUInt32BE(side, 20)
    return bytes
  }
  const deep = () => drawnOf(large(pngOf([[1, 2, 3, 4]], { bits: 16 })))
  const plain = () => drawnOf(large(pngOf([[1, 2, 3]], { kind: 2, bits: 16 })))
  assert.deepEqual(endedAs(forPdf([deep(), deep(), deep()])), ['damaged', 'damaged', 'limit'])
  assert.deepEqual(endedAs(forPdf(Array.from({ length: 14 }, plain))).slice(-3), ['damaged', 'drawn', 'drawn'])
  assert.deepEqual(endedAs(forWord(Array.from({ length: 14 }, plain))).slice(-3), ['damaged', 'drawn', 'drawn'])
  assert.deepEqual(endedAs(forWord(Array.from({ length: 7 }, () => drawnOf(large(gifOf([[1, 2]], [1, 1, 1])))))), [...Array.from({ length: 5 }, () => 'damaged'), 'drawn', 'drawn'])
})

test('see-through pictures that grow in the PDF are left out before the file is too large to send', () => {
  const pictures = [1, 2, 3, 4].map(seed => drawnOf(grainy(2600, seed)))
  const drawn = forPdf([...pictures, drawnOf(png(40, 30))]) as DrawnPicture[]
  const [first, ...others] = drawn.map(({ image, left }) => (image ? 'drawn' : left))
  assert.deepEqual([first, others.includes('limit'), others.at(-1)], ['drawn', true, 'drawn'])
  const bytes = drawn.reduce((sum, { image }) => sum + (image?.bytes.length ?? 0), 0)
  assert.ok(bytes > PICTURE_LIMITS.bytes && bytes <= PDF_PICTURE_BYTES && PDF_PICTURE_BYTES < CONVERT_LIMITS.replyBytes - 2_000_000, String(bytes))
})
