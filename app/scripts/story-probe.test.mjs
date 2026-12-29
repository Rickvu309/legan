import assert from 'node:assert/strict'
import test from 'node:test'
import { runInNewContext } from 'node:vm'
import { waitForFrames, waitForPreview } from './story-probe.mjs'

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

function pageClock() {
  let offset = 0
  return { Date: { now: () => Date.now() + offset }, moveTo: at => { offset = new Date(at).getTime() - Date.now() }, moveBy: ms => { offset = ms } }
}
const outcome = (wait, ms = 1000) => Promise.race([wait, new Promise(ok => setTimeout(ok, ms, 'still waiting'))])

const waiting = (frames, options, clock = Date) => waitForFrames(expression => runInNewContext(expression, {
  URL, Date: clock, performance, Promise, setTimeout, location: { origin: ORIGIN },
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

test('a frame is still waited for when the clock of the page is set far ahead', async () => {
  const ahead = pageClock()
  const inner = framed('pages--inbox')
  const wait = waiting([inner], { timeout: 1000 }, ahead.Date)
  ahead.moveTo('2100-01-15T10:30:00+07:00')
  await new Promise(ok => setTimeout(ok, 80))
  inner.tell('storyRendered', 'pages--inbox')
  assert.equal(await wait, '')
})

test('a frame that never renders ends at the limit when the clock of the page is set back', async () => {
  const behind = pageClock()
  const silent = waiting([framed('pages--silent')], { timeout: 60 }, behind.Date)
  behind.moveBy(-3000)
  assert.equal(await outcome(silent), 'The story inside the frame, pages--silent, did not render within 0.06 s')
})

test('a page with no framed story, or a frame of something else, is not held up', async () => {
  assert.equal(await waiting([]), '')
  assert.equal(await waiting([framed('x', { src: 'https://example.com/iframe.html?id=x' }), framed('x', { src: `${ORIGIN}/print.html` })]), '')
})

const OUTER = 'pages--outer'

function opened(clock = Date) {
  const seen = {}
  const listeners = {}
  const channel = { sender: 'page', last: name => seen[name], on: (name, heard) => { (listeners[name] ??= []).push(heard) } }
  const root = { firstElementChild: {} }
  const tell = (name, value, from = 'page') => {
    for (const heard of listeners[name] ?? []) heard.apply({ type: name, from }, [value])
    seen[name] = [value]
  }
  return { tell, listens: () => Object.keys(listeners).length > 0, context: {
    window: { __STORYBOOK_ADDONS_CHANNEL__: channel }, location: { search: '?id=' + OUTER }, URLSearchParams, Date: clock, performance, Promise, setTimeout,
    requestAnimationFrame: run => setTimeout(run, 0), document: { getElementById: () => root, querySelector: () => null },
  } }
}
const preview = (page, timeout = 300) => waitForPreview(async expression => ({ ...await runInNewContext(expression, page.context) }), { id: OUTER, type: 'story' }, { timeout })
const looked = () => new Promise(ok => setTimeout(ok, 40))

test('a story counts as drawn when a frame reports right after it, between two looks', async () => {
  const page = opened()
  const result = preview(page)
  await looked()
  page.tell('storyRendered', OUTER)
  page.tell('storyRendered', 'pages--inner', 'frame')
  assert.deepEqual(await result, {})
})

test('a story that drew before the first look counts', async () => {
  const page = opened()
  page.tell('storyRendered', OUTER)
  assert.deepEqual(await preview(page), {})
})

test('a story that drew the last time it was open has to draw again', async () => {
  const before = opened()
  const first = preview(before)
  await looked()
  before.tell('storyRendered', OUTER)
  assert.deepEqual(await first, {})
  assert.deepEqual(await preview(opened(), 60), { timeout: true })
})

test('a story that never draws times out, also when a frame draws a story of the same name', async () => {
  for (const name of [null, 'pages--inner', OUTER]) {
    const page = opened()
    const result = preview(page, 120)
    await looked()
    if (name) page.tell('storyRendered', name, 'frame')
    assert.deepEqual(await result, { timeout: true }, String(name))
  }
})

test('a story that sets the clock of its page far ahead is still waited for', async () => {
  const clock = pageClock()
  const page = opened(clock.Date)
  const result = preview(page)
  await looked()
  clock.moveTo('2100-01-15T10:30:00+07:00')
  await looked()
  page.tell('storyRendered', OUTER)
  assert.deepEqual(await result, {})
})

test('a story that sets the clock of its page back still ends at the limit', async () => {
  const clock = pageClock()
  const result = preview(opened(clock.Date), 120)
  await looked()
  clock.moveBy(-3000)
  assert.deepEqual(await outcome(result), { timeout: true })
})

test('a story that ends in an error says so, before and after it drew', async () => {
  for (const drew of [false, true]) {
    const page = opened()
    const result = preview(page)
    await looked()
    if (drew) page.tell('storyRendered', OUTER)
    page.tell('storyThrewException', new Error('no data'))
    assert.deepEqual(await result, { error: 'no data' }, String(drew))
  }
  const played = opened()
  const result = preview(played)
  await looked()
  played.tell('playFunctionThrewException', new Error('expected 1 to be 2'))
  assert.deepEqual(await result, { play: 'expected 1 to be 2' })
})
