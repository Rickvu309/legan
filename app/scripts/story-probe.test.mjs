import assert from 'node:assert/strict'
import test from 'node:test'
import { runInNewContext } from 'node:vm'
import { waitForFrames } from './story-probe.mjs'

const ORIGIN = 'http://127.0.0.1:6006'

function framed(id, { src = `${ORIGIN}/iframe.html?id=${id}&viewMode=story`, settled = '' } = {}) {
  const seen = {}
  const asked = []
  return {
    asked,
    tell: (event, value) => { seen[event] = [value] },
    frame: { src, contentWindow: { __STORYBOOK_ADDONS_CHANNEL__: { last: name => seen[name] }, eval: async source => { asked.push(source); return settled } } },
  }
}

const waiting = (frames, options) => waitForFrames(expression => runInNewContext(expression, {
  URL, Date, Promise, setTimeout, location: { origin: ORIGIN },
  document: { querySelectorAll: () => frames.map(f => f.frame) },
}), () => 'settle', options)

test('a story in a frame is waited for until it has rendered and settled', async () => {
  const inner = framed('pages--inbox')
  let done = false
  const wait = waiting([inner]).then(problem => { done = true; return problem })
  inner.tell('storyRendered', 'pages--another')
  await new Promise(ok => setTimeout(ok, 120))
  assert.equal(done, false)
  inner.tell('storyRendered', 'pages--inbox')
  assert.equal(await wait, '')
  assert.equal(inner.asked.length, 1)
  assert.match(inner.asked[0], /settle/)
})

test('a framed story that fails, never renders or never settles is named', async () => {
  const thrown = framed('pages--broken')
  thrown.tell('storyThrewException', new Error('no data'))
  assert.equal(await waiting([thrown]), 'The story inside the frame, pages--broken, failed: no data')
  assert.equal(await waiting([framed('pages--silent')], { timeout: 60 }), 'The story inside the frame, pages--silent, did not render within 0.06 s')
  const moving = framed('pages--moving', { settled: 'Still animating after 5000ms' })
  moving.tell('storyRendered', 'pages--moving')
  assert.equal(await waiting([moving]), 'The story inside the frame, pages--moving: Still animating after 5000ms')
})

test('a page with no framed story, or a frame of something else, is not held up', async () => {
  assert.equal(await waiting([]), '')
  assert.equal(await waiting([framed('x', { src: 'https://example.com/iframe.html?id=x' }), framed('x', { src: `${ORIGIN}/print.html` })]), '')
})
