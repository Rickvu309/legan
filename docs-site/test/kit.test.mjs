import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { imageSize } from '../src/mdx/image-size.mjs'
import { parseMeta } from '../src/mdx/rehype-code.mjs'

test('fence meta gives a filename and highlighted lines', () => {
  const meta = parseMeta('title="runner/config.ts" {2,4-5}')
  assert.equal(meta.filename, 'runner/config.ts')
  assert.deepEqual([...meta.highlight], [2, 4, 5])
  assert.equal(parseMeta('filename=app.ts').filename, 'app.ts')
  assert.equal(parseMeta('').filename, undefined)
  assert.equal(parseMeta('nowrap').nowrap, true)
  assert.equal(parseMeta('title="keep nowrap here"').nowrap, false)
})

test('image size reads WebP and PNG headers', () => {
  const shot = readFileSync(join(import.meta.dirname, 'fixtures/public/shots/kit--sample-window-light.webp'))
  assert.deepEqual(imageSize(shot), { width: 960, height: 600 })
  const png = Buffer.alloc(24)
  png.set([0x89, 0x50, 0x4e, 0x47], 0)
  png.writeUInt32BE(1440, 16)
  png.writeUInt32BE(900, 20)
  assert.deepEqual(imageSize(png), { width: 1440, height: 900 })
  assert.equal(imageSize(Buffer.from('not an image')), null)
})
