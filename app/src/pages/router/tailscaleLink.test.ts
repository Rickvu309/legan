import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { hubCalls } from './hubCalls.ts'
import { openTailscale, useLink } from './tailscaleLink.ts'

const FIRST = 'https://login.tailscale.com/a/madeup0000001'
const SECOND = 'https://login.tailscale.com/a/madeup0000002'
const LIVES = 600_000

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })

async function open(t: TestContext, { link = FIRST, livesMs = LIVES } = {}) {
  let wall = Date.parse('2026-12-30T10:00:00.000Z')
  const timers = new Map<number, { left: number; ring: () => void }>()
  let made = 0
  const listen = { addEventListener() {}, removeEventListener() {} }
  const document = { ...listen, visibilityState: 'hidden', activeElement: null, body: null }
  t.mock.method(Date, 'now', () => wall)
  t.mock.method(globalThis, 'setTimeout', (ring: () => void, left: number) => { timers.set(++made, { left, ring }); return made })
  t.mock.method(globalThis, 'clearTimeout', (id: number) => { timers.delete(id) })
  Object.defineProperty(globalThis, 'document', { configurable: true, value: document })
  Object.defineProperty(globalThis, 'window', { configurable: true, value: { ...listen, document, HTMLIFrameElement: class {} } })
  const now = { link, livesMs, asks: 0, reads: 0 }
  const opened: string[] = []
  t.mock.method(hubCalls, 'link', async () => { now.asks++; return { link: now.link, livesMs: now.livesMs } })
  t.mock.method(openTailscale, 'page', (address: string) => { opened.push(address) })
  const read = async () => { now.reads++ }
  let shown: ReturnType<typeof useLink> | undefined
  function Page({ asked }: { asked: string | null }) {
    shown = useLink('mach_1', asked, read)
    return null
  }
  const root = createRoot({ nodeType: 1, tagName: 'DIV', ownerDocument: null, addEventListener() {} } as unknown as Element)
  t.after(async () => {
    await act(async () => root.unmount())
    Reflect.deleteProperty(globalThis, 'document')
    Reflect.deleteProperty(globalThis, 'window')
  })
  const ask = (asked: string | null) => act(async () => root.render(createElement(Page, { asked })))
  const press = () => act(async () => shown?.open())
  const run = (ms: number) => act(async () => {
    wall += ms
    for (const [id, timer] of [...timers]) {
      timer.left -= ms
      if (timer.left > 0) continue
      timers.delete(id)
      timer.ring()
    }
  })
  await ask('2026-12-30T10:00:00.000Z')
  return { now, opened, ask, press, run, sleep: (ms: number) => { wall += ms }, ready: () => shown?.ready, failed: () => shown?.failed }
}

test('a page that didn’t look while the sign-in became another one opens only the new link', async t => {
  const page = await open(t)
  await page.press()
  page.now.link = SECOND
  await page.ask('2026-12-30T10:20:00.000Z')
  await page.press()
  assert.deepEqual([page.opened, page.now.asks], [[FIRST, SECOND], 2])
})

test('a hidden tab forgets the link at its end and looks again', async t => {
  const page = await open(t)
  await page.run(LIVES - 1000)
  assert.deepEqual([page.ready(), page.now.reads], [true, 0])
  await page.run(1100)
  assert.deepEqual([page.ready(), page.now.reads], [false, 1])
  await page.press()
  assert.deepEqual(page.opened, [])
})

test('a computer that slept opens no link after the end, also before a timer rings', async t => {
  const page = await open(t)
  page.sleep(LIVES)
  assert.equal(page.ready(), true)
  await page.press()
  assert.deepEqual([page.opened, page.ready(), page.now.reads], [[], false, 1])
})

test('the end counts from the time the link has left, and a link for another page is never kept', async t => {
  const page = await open(t, { livesMs: 5000 })
  await page.run(5100)
  assert.equal(page.ready(), false)
  page.now.link = 'https://login.tailscale.com.example.com/a/madeup0000001'
  await page.ask('2026-12-30T10:20:00.000Z')
  await page.press()
  assert.match(page.failed() ?? '', /isn’t for Tailscale’s own sign-in page/)
  assert.deepEqual(page.opened, [])
})

test('no link is asked for or kept while none is shown', async t => {
  const page = await open(t)
  await page.ask(null)
  await page.press()
  assert.deepEqual([page.ready(), page.opened, page.now.asks], [false, [], 1])
})
