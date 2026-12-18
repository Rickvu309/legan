import test from 'node:test'
import assert from 'node:assert/strict'
import { CUT_MS, durationMs, easingKey, labelOf, sampleTimes, spanOf, unionBox } from './film.mjs'
import { composeStrip, crop, layout, STRIP } from './strip.mjs'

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

test('a narrow clip lays its frames in one row, each with its label drawn under it and never over it', () => {
  const frames = ['before', '0ms', '30ms', 'after'].map((label, i) => ({ label, image: solid(100, 40, [i * 60, 0, 0]) }))
  const strip = composeStrip(frames)
  const plan = layout({ count: 4, width: 100, height: 40 })
  assert.equal(plan.columns, 4)
  assert.equal(plan.rows, 1)
  assert.equal(strip.width, plan.width)
  const left = STRIP.gap + Math.floor((plan.pitch - 100) / 2)
  assert.deepEqual(at(strip, left + 50, STRIP.gap + 20), [0, 0, 0])
  const second = STRIP.gap + plan.pitch + STRIP.gap + Math.floor((plan.pitch - 100) / 2)
  assert.deepEqual(at(strip, second + 50, STRIP.gap + 20), [60, 0, 0])
  const below = []
  for (let y = STRIP.gap + 41; y < strip.height; y++) for (let x = 0; x < plan.pitch; x++) below.push(at(strip, STRIP.gap + x, y).join())
  assert.ok(below.includes('72,72,72'), 'the label is drawn in the margin under the frame')
})

test('a wide clip becomes a grid of four columns, shrunk to fit 2400px', () => {
  const plan = layout({ count: 10, width: 1440, height: 900 })
  assert.equal(plan.columns, 4)
  assert.equal(plan.rows, 3)
  assert.ok(plan.width <= STRIP.maxWidth, `${plan.width}`)
  assert.equal(plan.factor, 3)
  const mid = layout({ count: 10, width: 320, height: 100 })
  assert.deepEqual([mid.columns, mid.rows, mid.factor], [4, 3, 1])
})

test('crop keeps the pixels inside the box and stays inside the picture', () => {
  const image = solid(10, 10, [9, 9, 9])
  image.data.set([200, 0, 0, 255], (5 * 10 + 5) * 4)
  const part = crop(image, { x: 5, y: 5, width: 20, height: 20 })
  assert.deepEqual([part.width, part.height], [5, 5])
  assert.deepEqual(at(part, 0, 0), [200, 0, 0])
})
