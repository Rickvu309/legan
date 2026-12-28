import assert from 'node:assert/strict'
import { Buffer } from 'node:buffer'
import { test, type TestContext } from 'node:test'
import { crc32, deflateSync } from 'node:zlib'
import { PictureRefused, readyPicture } from './pictureFile.ts'

const bytes = (...parts: (string | number[] | Uint8Array)[]) => Buffer.concat(parts.map(part => typeof part === 'string' ? Buffer.from(part) : Uint8Array.from(part)))
const short = (value: number) => [value >>> 8, value & 255]
const long = (value: number) => [...short(value >>> 16), ...short(value & 65535)]
const fields = 'GPSAreaInformation=Paper Meadow;Model=Sample Lens;DateTimeOriginal=2001:02:03 04:05:06'
const profile = Buffer.alloc(132)
profile.writeUInt32BE(profile.length)
profile.write('mntrGRAYXYZ ', 12)
profile.write('acsp', 36)

const segment = (marker: number, data: Uint8Array) => bytes([255, marker, ...short(data.length + 2)], data)
const jpeg = bytes([255, 216], segment(224, bytes('JFIF\0', [1, 2, 1, 0, 96, 0, 96, 0, 0])))
const color = segment(226, bytes('ICC_PROFILE\0', [1, 1], profile))
const codes = [1, ...Array<number>(15).fill(0), 0]
const scan = bytes(
  segment(219, bytes([0], Buffer.alloc(64, 1))),
  segment(192, bytes([8, ...short(1), ...short(2), 1, 1, 17, 0])),
  segment(196, bytes([0, ...codes, 16, ...codes])),
  segment(218, bytes([1, 1, 0, 0, 63, 0])),
  [63],
)
const eoi = [255, 217]
const exif = bytes(
  'MM', short(42), long(8), short(3),
  short(0x0110), short(2), long(12), long(50),
  short(0x0132), short(2), long(20), long(62),
  short(0x8825), short(4), long(1), long(82),
  long(0), 'Sample Lens\0', '2001:02:03 04:05:06\0',
  short(1), short(0x001c), short(7), long(21), long(100), long(0), 'ASCII\0\0\0Paper Meadow\0',
)
const jpg = {
  type: 'image/jpeg',
  source: bytes(jpeg, segment(225, bytes('Exif\0\0', exif)), color, segment(226, bytes('MPF\0', fields)), segment(225, bytes('XMP\0', fields)), segment(237, bytes('Photoshop 3.0\0', fields)), scan, segment(254, bytes(fields)), eoi, fields),
  clean: bytes(jpeg, color, scan, eoi),
}

function chunk(name: string, content = bytes()) {
  const data = bytes(name, content)
  return bytes(long(content.length), data, long(crc32(data)))
}

const header = bytes([137, 80, 78, 71, 13, 10, 26, 10], chunk('IHDR', bytes(long(2), long(1), [8, 0, 0, 0, 0])))
const appearance = bytes(chunk('iCCP', bytes('Gray', [0, 0], deflateSync(profile))), chunk('pHYs', bytes(long(3780), long(3780), [1])))
const pixels = chunk('IDAT', deflateSync(bytes([0, 0, 255])))
const end = chunk('IEND')
const png = {
  type: 'image/png',
  source: bytes(header, chunk('eXIf', exif), appearance, chunk('tEXt', bytes('Camera\0', fields)), chunk('zTXt', bytes('Details', [0, 0], deflateSync(fields))),
    pixels, chunk('iTXt', bytes('XML:com.adobe.xmp', [0, 0, 0, 0, 0], fields)), chunk('tIME', bytes(short(2001), [2, 3, 4, 5, 6])), chunk('vpAg', bytes(fields)), end, fields),
  clean: bytes(header, appearance, pixels, end),
}

const palette = [0, 0, 0, 255, 255, 255]
const screen = bytes('GIF89a', [2, 0, 1, 0, 128, 0, 0], palette, [33, 255, 11], 'NETSCAPE2.0', [3, 1, 0, 0, 0])
const frame = bytes([33, 249, 4, 5, 10, 0, 0, 0, 44, 0, 0, 0, 0, 2, 0, 1, 0, 128], palette, [2, 2, 68, 10, 0])
const gif = {
  type: 'image/gif',
  source: bytes(screen, [33, 254, fields.length], fields, [3, 33, 59, 44, 0], frame, [33, 255, 11], 'XMP DataXMP', [fields.length], fields, [0], frame, [59], fields),
  clean: bytes(screen, frame, frame, [59]),
}

function standIn(t: TestContext, name: 'document' | 'createImageBitmap', value: unknown) {
  const before = Object.getOwnPropertyDescriptor(globalThis, name)
  Object.defineProperty(globalThis, name, { configurable: true, value })
  t.after(() => {
    if (before) Object.defineProperty(globalThis, name, before)
    else Reflect.deleteProperty(globalThis, name)
  })
}

function decoded(t: TestContext) {
  const close = t.mock.fn()
  standIn(t, 'createImageBitmap', async () => ({ width: 2, height: 1, close }))
  return close
}

function canvas(t: TestContext, output: BlobPart) {
  const drawImage = t.mock.fn()
  standIn(t, 'document', {
    createElement(name: string) {
      assert.equal(name, 'canvas')
      return {
        getContext: () => ({ drawImage }),
        toBlob: (done: BlobCallback, type: string) => done(new Blob([output], { type })),
      }
    },
  })
  return drawImage
}

for (const { type, source, clean } of [jpg, png, gif]) {
  test(`${type} keeps the picture and its size without the camera details`, async t => {
    const close = decoded(t)
    const { file, width, height } = await readyPicture(new File([source], 'picture', { type }))
    assert.equal(close.mock.callCount(), 1)
    assert.deepEqual([width, height], [2, 1])
    assert.equal(file.type, type)
    assert.equal(file.name, 'picture')
    const saved = Buffer.from(await file.arrayBuffer())
    assert.equal(saved.includes(fields), false)
    for (const detail of ['Paper Meadow', 'Sample Lens', '2001:02:03 04:05:06']) assert.equal(saved.includes(detail), false)
    assert.deepEqual(saved, clean)
  })
}

const orientation = bytes('MM', short(42), long(8), short(1), short(0x0112), short(3), long(1), short(6), short(0), long(0))
for (const [title, type, source] of [
  ['a PNG that is saved turned', png.type, bytes(header, chunk('eXIf', orientation), pixels, end)],
  ['a JPEG without an end marker', jpg.type, jpg.clean.subarray(0, -2)],
  ['a JPEG with stray bytes between segments', jpg.type, bytes(jpeg, [1, 2], color, scan, eoi)],
  ['a PNG cut inside its last chunk', png.type, png.clean.subarray(0, -1)],
  ['a GIF cut inside its second frame', gif.type, gif.clean.subarray(0, -3)],
] as const) {
  test(`${title} is drawn again when the browser can show it`, async t => {
    const close = decoded(t)
    const drawn = bytes('drawn pixels')
    const draw = canvas(t, drawn)
    const { file, width, height } = await readyPicture(new File([source], 'picture', { type }))
    assert.equal(draw.mock.callCount(), 1)
    assert.equal(close.mock.callCount(), 1)
    assert.deepEqual([width, height], [2, 1])
    assert.equal(file.type, type === jpg.type ? jpg.type : png.type)
    assert.deepEqual(Buffer.from(await file.arrayBuffer()), drawn)
  })
}

const nextFrame = bytes(frame.subarray(0, -3), [12, 10, 0])
const frames = bytes(screen, frame, nextFrame)
const plainText = bytes([33, 1, 12, 0, 0, 0, 0, 2, 0, 1, 0, 1, 1, 1, 0, fields.length], fields, [0])
for (const [title, source] of [
  ['keeps both frames when the trailer is missing', frames],
  ['keeps both frames when a zero precedes the trailer', bytes(frames, [0, 59])],
  ['keeps loop control without the following sub-block', bytes(screen.subarray(0, -1), [5, 2, 1, 2, 3, 4, 0], frame, nextFrame, [59])],
  ['drops the plain text extension', bytes(screen, plainText, frame, nextFrame, [59])],
] as const) {
  test(`a GIF ${title}`, async t => {
    decoded(t)
    const { file } = await readyPicture(new File([source], 'picture.gif', { type: gif.type }))
    assert.equal(file.type, gif.type)
    assert.deepEqual(Buffer.from(await file.arrayBuffer()), bytes(frames, [59]))
  })
}

function portrait() {
  const padding = segment(254, Buffer.alloc(60_000))
  return new File([jpeg, ...Array<typeof padding>(167).fill(padding), segment(225, bytes('Exif\0\0', orientation)), scan, bytes(eoi)], 'portrait.jpg', { type: jpg.type })
}

test('a portrait over 10 MB is added when its drawn file fits', async t => {
  decoded(t)
  const draw = canvas(t, jpg.clean)
  const source = portrait()
  assert.ok(source.size > 10_000_000)
  const { file } = await readyPicture(source)
  assert.equal(draw.mock.callCount(), 1)
  assert.equal(file.type, jpg.type)
  assert.deepEqual(Buffer.from(await file.arrayBuffer()), jpg.clean)
})

test('a portrait is refused when its drawn file exceeds 10 MB', async t => {
  decoded(t)
  const draw = canvas(t, Buffer.alloc(10_000_001))
  await assert.rejects(readyPicture(portrait()), new PictureRefused('This picture is larger than 10 MB. Add a smaller one.'))
  assert.equal(draw.mock.callCount(), 1)
})
