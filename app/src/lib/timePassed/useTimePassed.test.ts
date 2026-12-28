import assert from 'node:assert/strict'
import process from 'node:process'
import { test, type TestContext } from 'node:test'
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { useTimePassed } from './useTimePassed.ts'

type Times = Parameters<typeof useTimePassed>[0]

const HOUR = 36e5

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })

function dayEdges(): Times {
  return [0, 24].map(hour => new Date(new Date(Date.now()).setHours(hour, 0, 0, 0)).toISOString())
}

function open(t: TestContext, start: Date, times: () => Times) {
  let wall = start.getTime()
  let made = 0
  const timers = new Map<number, { left: number; ring: () => void }>()
  const heard = { visibilitychange: new Set<() => void>(), pageshow: new Set<() => void>() }
  const listen = {
    addEventListener: (type: keyof typeof heard, fn: () => void) => { heard[type].add(fn) },
    removeEventListener: (type: keyof typeof heard, fn: () => void) => { heard[type].delete(fn) },
  }
  const document = { ...listen, visibilityState: 'visible', activeElement: null, body: null }
  const window = { ...listen, document, HTMLIFrameElement: class {} }
  t.mock.method(Date, 'now', () => wall)
  t.mock.method(globalThis, 'setTimeout', (ring: () => void, left: number) => {
    timers.set(++made, { left, ring })
    return made
  })
  t.mock.method(globalThis, 'clearTimeout', (id: number) => { timers.delete(id) })
  Object.defineProperty(globalThis, 'document', { configurable: true, value: document })
  Object.defineProperty(globalThis, 'window', { configurable: true, value: window })
  const drawn: Date[] = []
  function Page() {
    drawn.push(useTimePassed(times()))
    return null
  }
  const root = createRoot({ nodeType: 1, tagName: 'DIV', ownerDocument: null, addEventListener() {} } as unknown as Element)
  const close = () => act(() => root.unmount())
  t.after(() => {
    close()
    Reflect.deleteProperty(globalThis, 'document')
    Reflect.deleteProperty(globalThis, 'window')
  })
  const fire = (type: keyof typeof heard) => act(() => { for (const fn of heard[type]) fn() })
  const turn = (state: 'hidden' | 'visible') => {
    document.visibilityState = state
    fire('visibilitychange')
  }
  act(() => root.render(createElement(Page)))
  return {
    drawn, close,
    hide: () => turn('hidden'),
    show: () => turn('visible'),
    comeBack: () => fire('pageshow'),
    sleep: (ms: number) => { wall += ms },
    run: (ms: number) => act(() => {
      wall += ms
      for (const timer of timers.values()) timer.left -= ms
      const due = [...timers].filter(([, { left }]) => left <= 0)
      for (const [id, { ring }] of due) {
        timers.delete(id)
        ring()
      }
    }),
    listeners: () => [heard.visibilitychange.size, heard.pageshow.size],
    waiting: () => timers.size,
  }
}

test('a tab hidden before midnight and shown after it has the new day before the timer fires', t => {
  const page = open(t, new Date(2026, 11, 28, 23), dayEdges)
  page.hide()
  assert.equal(page.drawn.length, 1)
  page.sleep(9 * HOUR)
  page.show()
  assert.deepEqual(page.drawn, [new Date(2026, 11, 28, 23), new Date(2026, 11, 29, 8)])
})

test('a page the browser brings back after midnight has the new day before the timer fires', t => {
  const page = open(t, new Date(2026, 11, 28, 23), dayEdges)
  page.sleep(9 * HOUR)
  page.comeBack()
  assert.deepEqual(page.drawn, [new Date(2026, 11, 28, 23), new Date(2026, 11, 29, 8)])
})

test('a tab shown again draws nothing when none of the times it waits for has passed', t => {
  const until = new Date(2026, 11, 28, 20)
  const page = open(t, new Date(2026, 11, 28, 9), () => [null, undefined, new Date(2026, 11, 28, 8).toISOString(), until.toISOString()])
  for (let i = 0; i < 3; i++) {
    page.hide()
    page.sleep(HOUR)
    page.show()
    page.comeBack()
  }
  assert.equal(page.drawn.length, 1)
  page.sleep(9 * HOUR)
  page.show()
  assert.equal(page.drawn.length, 2)
  page.sleep(48 * HOUR)
  page.show()
  assert.equal(page.drawn.length, 2)
})

test('a computer that slept before midnight and is looked at before midnight still changes the day at midnight', t => {
  const page = open(t, new Date(2026, 11, 28, 18), dayEdges)
  page.hide()
  page.sleep(4 * HOUR)
  page.show()
  assert.equal(page.drawn.length, 1)
  page.run(2 * HOUR + 50)
  assert.deepEqual(page.drawn, [new Date(2026, 11, 28, 18), new Date(2026, 11, 29, 0, 0, 0, 50)])
})

test('a clock set back draws again only when it goes back over one of the times', t => {
  const page = open(t, new Date(2026, 11, 29, 3), dayEdges)
  page.sleep(-HOUR)
  page.show()
  assert.equal(page.drawn.length, 1)
  page.sleep(-4 * HOUR)
  page.show()
  assert.deepEqual(page.drawn, [new Date(2026, 11, 29, 3), new Date(2026, 11, 28, 22)])
})

test('a tab shown in another time zone has the day of that zone', t => {
  const zone = process.env['TZ']
  t.after(() => {
    if (zone === undefined) delete process.env['TZ']
    else process.env['TZ'] = zone
  })
  process.env['TZ'] = 'UTC'
  const page = open(t, new Date('2026-12-28T18:00:00.000Z'), dayEdges)
  page.hide()
  process.env['TZ'] = 'Asia/Ho_Chi_Minh'
  page.sleep(HOUR)
  page.show()
  assert.equal(page.drawn.length, 2)
  assert.equal(page.drawn[1]!.getDate(), 29)
  page.show()
  assert.equal(page.drawn.length, 2)
})

test('each use listens once, also on later days, and stops when it goes away', t => {
  const page = open(t, new Date(2026, 11, 28, 23), dayEdges)
  assert.deepEqual(page.listeners(), [1, 1])
  for (const day of [29, 30]) {
    page.sleep(24 * HOUR)
    page.show()
    assert.equal(page.drawn.at(-1)!.getDate(), day)
    assert.deepEqual([page.listeners(), page.waiting()], [[1, 1], 1])
  }
  page.close()
  assert.deepEqual([page.listeners(), page.waiting()], [[0, 0], 0])
})
