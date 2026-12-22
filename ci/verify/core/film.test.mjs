import test from 'node:test'
import assert from 'node:assert/strict'
import { CUT_MS, durationMs, easingKey, labelOf, sampleTimes, spanOf, unionBox } from './film.mjs'
import { crop } from './strip.mjs'

test('an easing matches whether the page or the step writes it as a keyword or with other spacing', () => {
  assert.equal(easingKey('ease-out'), easingKey('cubic-bezier(0, 0, 0.58, 1)'))
  assert.equal(easingKey('cubic-bezier(.23, 1, .32, 1)'), easingKey('cubic-bezier(0.23,1,0.32,1)'))
  assert.notEqual(easingKey('ease-out'), easingKey('ease-in-out'))
  assert.equal(easingKey(' Linear '), 'linear')
})

test('a duration reads milliseconds or seconds and nothing else', () => {
  assert.equal(durationMs('150ms'), 150)
  assert.equal(durationMs('.16s'), 160)
  assert.equal(durationMs('fast'), null)
  assert.equal(durationMs(''), null)
})

test('eight sample times run from 0 to the longest motion, cut at one second, and a loop counts one turn', () => {
  assert.deepEqual(sampleTimes(210), [0, 30, 60, 90, 120, 150, 180, 210])
  assert.deepEqual(sampleTimes(0), [0])
  const records = [
    { delay: 50, duration: 200, iterations: 1 },
    { delay: 0, duration: 400, iterations: 'loop' },
  ]
  assert.deepEqual(spanOf(records), { end: 400, cut: false, longest: 400 })
  assert.deepEqual(spanOf([{ delay: 0, duration: 600, iterations: 3 }]), { end: CUT_MS, cut: true, longest: 1800 })
  assert.deepEqual(spanOf([]), { end: 0, cut: false, longest: 0 })
})

test('an animation reads as its properties, timing and target', () => {
  assert.equal(labelOf({ properties: ['opacity', 'transform'], duration: 160, delay: 0, easing: 'ease-out', iterations: 1, target: 'div.popover' }), 'opacity, transform 160ms ease-out on div.popover')
  assert.equal(labelOf({ properties: ['opacity'], duration: 1600, delay: 20, easing: 'linear', iterations: 'loop', target: 'span' }), 'opacity 1600ms after 20ms linear looping on span')
})

test('the crop is the padded union of every box, kept inside the viewport, and the viewport when nothing is named', () => {
  const viewport = { width: 800, height: 600 }
  assert.deepEqual(unionBox([{ x: 100, y: 100, width: 50, height: 20 }, { x: 120, y: 90, width: 50, height: 20 }, null], viewport), { x: 76, y: 66, width: 118, height: 78 })
  assert.deepEqual(unionBox([{ x: 10, y: 590, width: 50, height: 40 }], viewport), { x: 0, y: 566, width: 84, height: 34 })
  assert.deepEqual(unionBox([], viewport), { x: 0, y: 0, width: 800, height: 600 })
})

const solid = (width, height, [r, g, b]) => {
  const data = Buffer.alloc(width * height * 4)
  for (let i = 0; i < width * height; i++) data.set([r, g, b, 255], i * 4)
  return { width, height, data }
}

const at = (image, x, y) => [...image.data.subarray((y * image.width + x) * 4, (y * image.width + x) * 4 + 3)]

test('crop keeps the pixels inside the box and stays inside the picture', () => {
  const image = solid(10, 10, [9, 9, 9])
  image.data.set([200, 0, 0, 255], (5 * 10 + 5) * 4)
  const part = crop(image, { x: 5, y: 5, width: 20, height: 20 })
  assert.deepEqual([part.width, part.height], [5, 5])
  assert.deepEqual(at(part, 0, 0), [200, 0, 0])
})
