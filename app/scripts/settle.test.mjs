import test, { beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { MISSING_ICON, iconsDrawn, readAgainForIcons, settleVisuals, steadyRead, takeChanges, watchChanges } from './settle.mjs'

let animations, observers
const wait = ms => new Promise(ok => setTimeout(ok, ms))
const element = (...classes) => ({ nodeType: 1, tagName: 'DIV', id: '', classList: classes })

beforeEach(t => {
  const clock = t.mock.timers
  clock.enable({ apis: ['Date', 'setTimeout', 'setInterval'] })
  t.mock.method(performance, 'now', Date.now)
  const advance = () => {
    clock.tick(1)
    if (performance.now() < 5000) next = setImmediate(advance)
  }
  let next = setImmediate(advance)
  t.after(() => clearImmediate(next))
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
    takeRecords() { return [] }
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

test('a story that moves the date ahead a day gives an animation the same time to settle', async t => {
  animate()
  const normal = await settleVisuals(200)
  animate()
  setTimeout(() => t.mock.method(Date, 'now', () => performance.now() + 86_400_000), 10)
  assert.equal(await settleVisuals(200), normal)
})

test('a story with a fixed date still reaches the animation limit', async t => {
  t.mock.method(Date, 'now', () => 0)
  animate({ ms: 300 })
  assert.match(await settleVisuals(200), /^Still animating after 200ms: fade on div.row/)
  assert.equal(performance.now(), 200)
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
  assert.equal(Date.now() - start, 200)
  assert.match(problem, /crawl on div\.wsess-item-sub\.fresh/)
  assert.match(problem, /200ms/)
})

test('a change inside a text node names its element', async () => {
  const label = element('label')
  const timer = setInterval(() => mutate({ nodeType: 3, parentElement: label }), 8)
  try {
    assert.match(await settleVisuals(200), /div\.label/)
  } finally { clearInterval(timer) }
})

test('a browser that stops drawing is named as that, not as a page that changes or animates', async () => {
  let frames = 3
  globalThis.requestAnimationFrame = callback => { if (frames-- > 0) setTimeout(callback, 5) }
  mutate(element('row'))
  animate({ ms: Infinity, endTime: 150, name: 'fade' })
  const problem = await settleVisuals(200)
  assert.match(problem, /drew no frame for 0\.[12] s/)
  assert.match(problem, /points at the runner/)
  assert.doesNotMatch(problem, /Still/)
})

test('a page frozen past the ceiling is a browser that drew nothing, for as long as it was frozen', async t => {
  setTimeout(() => t.mock.timers.setTime(Date.now() + 400), 10)
  assert.match(await settleVisuals(200), /drew no frame for 0\.4 s/)
})

test('a slow frame now and then does not hide a page that keeps changing', async () => {
  const ticker = element('ticker')
  globalThis.requestAnimationFrame = callback => setTimeout(callback, 40)
  const timer = setInterval(() => mutate(ticker), 8)
  try {
    assert.match(await settleVisuals(200), /^Still changing after 200ms in div\.ticker/)
  } finally { clearInterval(timer) }
})

function events() {
  const listeners = { animationstart: new Set(), transitionstart: new Set() }
  document.addEventListener = (type, fn) => listeners[type].add(fn)
  document.removeEventListener = (type, fn) => listeners[type].delete(fn)
  globalThis.window = {}
  return {
    listeners,
    start: (target, animation, event) => { target.getAnimations = () => [animation]; for (const fn of listeners[event.type]) fn({ target, ...event }) },
  }
}
const running = (name, { endTime = 150, timeline = document.timeline, transition } = {}) => ({
  timeline, effect: { getComputedTiming: () => ({ endTime }) }, ...(transition ? { transitionProperty: name } : { animationName: name }),
})

test('a fade that starts during a slow read is read again, and only the last read counts', async () => {
  const page = events()
  const target = element('wsess-item-sub', 'fresh')
  let reads = 0
  const steady = await steadyRead({
    watch: () => watchChanges(),
    take: () => takeChanges(),
    settle: () => settleVisuals(),
    read: async () => {
      reads++
      if (reads === 1) {
        await wait(10)
        page.start(target, running('fade'), { type: 'animationstart', animationName: 'fade' })
        return ['color-contrast mid-fade']
      }
      return []
    },
  })
  assert.equal(reads, 2)
  assert.deepEqual(steady, { result: [], rereads: 1, changed: 'fade started in div.wsess-item-sub.fresh' })
  assert.equal(page.listeners.animationstart.size, 0, 'the watcher detaches after the read')
})

test('a page that changes during three reads fails, naming what changed', async () => {
  let reads = 0
  const steady = await steadyRead({
    watch: () => {},
    take: () => 'fade started in div.live',
    settle: () => '',
    read: async () => { reads++; return [] },
  })
  assert.equal(reads, 3)
  assert.equal(steady.rereads, 2)
  assert.match(steady.problem, /kept changing through 3 reads/)
  assert.match(steady.problem, /fade started in div\.live/)
})

test('the watcher names finite starts, and ignores loops and scroll-driven animations', () => {
  const page = events()
  const row = element('row')
  watchChanges()
  page.start(element('spinner'), running('spin', { endTime: Infinity }), { type: 'animationstart', animationName: 'spin' })
  page.start(element('text-fade'), running('text-fade', { timeline: {} }), { type: 'animationstart', animationName: 'text-fade' })
  assert.equal(takeChanges(), '')
  watchChanges()
  page.start(row, running('background-color', { transition: true }), { type: 'transitionstart', propertyName: 'background-color' })
  page.start(element('toast'), running('fade'), { type: 'animationstart', animationName: 'fade' })
  assert.equal(takeChanges(), 'background-color transition started in div.row, fade started in div.toast')
  assert.equal(takeChanges(), '', 'nothing is watched after a take')
  assert.equal(page.listeners.animationstart.size + page.listeners.transitionstart.size, 0)
})

test('a DOM change with no animation during the read does not cause a reread', async () => {
  events()
  let reads = 0
  const steady = await steadyRead({
    watch: () => watchChanges(),
    take: () => takeChanges(),
    settle: () => settleVisuals(),
    read: async () => {
      reads++
      mutate(element('ses-work'))
      return []
    },
  })
  assert.equal(reads, 1)
  assert.deepEqual(steady, { result: [], rereads: 0, changed: '' })
})

const icon = (innerHTML, seen = true) => ({ innerHTML, checkVisibility: () => seen })

test('an icon whose drawing arrives late is waited for', async () => {
  const late = icon('')
  document.querySelectorAll = () => [icon('<svg/>'), late]
  setTimeout(() => { late.innerHTML = '<svg/>' }, 700)
  const start = Date.now()
  await iconsDrawn()
  assert.equal(late.innerHTML, '<svg/>')
  assert.ok(Date.now() - start < 800)
})

test('an icon that never arrives is waited for up to the limit, and stays for the check to name', async () => {
  document.querySelectorAll = () => [icon('')]
  const start = Date.now()
  await iconsDrawn(300)
  assert.ok(Date.now() - start >= 300 && Date.now() - start < 400)
})

test('a story with a fixed date waits only to the frame at the icon limit', async t => {
  t.mock.method(Date, 'now', () => 0)
  const late = icon('')
  document.querySelectorAll = () => [late]
  setTimeout(() => { late.innerHTML = '<svg/>' }, 400)
  await iconsDrawn(300)
  assert.equal(performance.now(), 304)
})

test('an empty icon that nobody sees is not waited for', async () => {
  document.querySelectorAll = () => [icon('', false)]
  const start = Date.now()
  await iconsDrawn()
  assert.equal(Date.now(), start)
})

test('a page that comes after the wait is read once more when an icon was empty, and an icon that stays empty is still named', async () => {
  const empty = { integrity: [`${MISSING_ICON} in button`] }
  const drawn = { integrity: [] }
  const other = { integrity: ['text is cut off'] }
  const reading = async (...results) => {
    const left = [...results]
    return { result: await readAgainForIcons(async () => left.shift()), reads: results.length - left.length }
  }
  assert.deepEqual(await reading(empty, drawn), { result: drawn, reads: 2 })
  assert.deepEqual(await reading(empty, empty, drawn), { result: empty, reads: 2 })
  assert.deepEqual(await reading(other, drawn), { result: other, reads: 1 })
})
