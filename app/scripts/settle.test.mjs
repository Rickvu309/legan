import test, { beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { settleVisuals } from './settle.mjs'

let animations, observers
const wait = ms => new Promise(ok => setTimeout(ok, ms))
const element = (...classes) => ({ nodeType: 1, tagName: 'DIV', id: '', classList: classes })

beforeEach(() => {
  animations = []
  observers = new Set()
  globalThis.document = {
    fonts: { ready: Promise.resolve() },
    timeline: {},
    documentElement: element(),
    getAnimations: () => animations.filter(a => a.playState !== 'finished'),
  }
  globalThis.requestAnimationFrame = callback => setTimeout(callback, 16)
  globalThis.MutationObserver = class {
    constructor(callback) { this.callback = callback }
    observe() { observers.add(this) }
    disconnect() { observers.delete(this) }
  }
})

function animate({ ms = 100, endTime = ms, iterations = 1, timeline = document.timeline, name = 'fade', target = element('row') } = {}) {
  let done
  const a = {
    playState: 'running', timeline, animationName: name,
    effect: { target, getComputedTiming: () => ({ endTime: iterations === Infinity ? Infinity : endTime }) },
    finished: new Promise(ok => { done = ok }),
  }
  if (Number.isFinite(ms)) setTimeout(() => { a.playState = 'finished'; done(a) }, ms)
  animations.push(a)
  return a
}

function mutate(target) {
  for (const o of observers) o.callback([{ target }])
}

test('an entrance that starts after the first look is waited for', async () => {
  let late
  setTimeout(() => { late = animate({ ms: 120, name: 'wsess-sub-in', target: element('wsess-item-sub', 'fresh') }) }, 20)
  const problem = await settleVisuals()
  assert.ok(late, 'the late entrance started during the settle')
  assert.equal(late.playState, 'finished')
  assert.equal(problem, '')
})

test('a finite animation longer than 500ms is waited for', async () => {
  const slow = animate({ ms: 600 })
  assert.equal(await settleVisuals(), '')
  assert.equal(slow.playState, 'finished')
})

test('an entrance chained off another is waited for', async () => {
  let second
  animate({ ms: 60 }).finished.then(() => setTimeout(() => { second = animate({ ms: 80 }) }, 20))
  assert.equal(await settleVisuals(), '')
  assert.equal(second?.playState, 'finished')
})

test('loops and scroll-driven animations do not hold the settle', async () => {
  animate({ ms: Infinity, iterations: Infinity, name: 'spin' })
  animate({ ms: Infinity, endTime: { value: 100, unit: 'percent' }, timeline: {}, name: 'text-fade' })
  const start = Date.now()
  assert.equal(await settleVisuals(), '')
  assert.ok(Date.now() - start < 200)
})

test('a finite animation past the ceiling fails with its name and target', async () => {
  animate({ ms: Infinity, endTime: 60000, name: 'crawl', target: element('wsess-item-sub', 'fresh') })
  const start = Date.now()
  const problem = await settleVisuals(200)
  assert.ok(Date.now() - start < 400)
  assert.match(problem, /crawl on div\.wsess-item-sub\.fresh/)
  assert.match(problem, /200ms/)
})

test('a page that keeps changing fails at the ceiling and names where', async () => {
  const ticker = element('ticker')
  const timer = setInterval(() => mutate(ticker), 8)
  try {
    const problem = await settleVisuals(200)
    assert.match(problem, /div\.ticker/)
  } finally { clearInterval(timer) }
})

test('a change inside a text node names its element', async () => {
  const label = element('label')
  const timer = setInterval(() => mutate({ nodeType: 3, parentElement: label }), 8)
  try {
    assert.match(await settleVisuals(200), /div\.label/)
  } finally { clearInterval(timer) }
})
