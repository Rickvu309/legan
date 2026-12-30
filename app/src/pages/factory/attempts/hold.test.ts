import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { act, createElement, useSyncExternalStore } from 'react'
import { createRoot } from 'react-dom/client'
import { buildAnswer, createAccess } from '../target/mayBuild.ts'
import { explain } from '../target/target.ts'
import { NOT_KNOWN, NOT_OPEN } from '../target/notOpen.ts'
import { buildGate, CHECKING, MOVED, createHold, useHold } from './hold.ts'

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })

const WAITS = { checking: true, late: CHECKING }
const DONE = { checking: false, late: CHECKING }

function pressed() {
  const said: string[] = []
  const hold = createHold(says => { if (says) said.push(says) })
  return { said, hold }
}

test('a press waits for the check and goes once', () => {
  const { said, hold } = pressed()
  assert.equal(hold.press('page'), true)
  assert.equal(hold.press('page'), false)
  assert.equal(hold.look('page', WAITS), false)
  assert.equal(hold.look('page', DONE), true)
  assert.equal(hold.look('page', DONE), false)
  assert.deepEqual(said, [])
})

test('a press on a page that became another one starts nothing and says so, even when the answer came with it', () => {
  for (const checking of [true, false]) {
    const { said, hold } = pressed()
    hold.press('page')
    assert.equal(hold.look('other', { checking, late: CHECKING }), false)
    assert.equal(hold.look('page', DONE), false)
    assert.deepEqual(said, [MOVED])
  }
})

test('a page that is left says so only when a press was waiting', () => {
  const { said, hold } = pressed()
  hold.leave()
  assert.deepEqual(said, [])
  hold.press('page')
  hold.leave()
  assert.equal(hold.look('page', DONE), false)
  assert.deepEqual(said, [MOVED])
})

test('a press waits ten seconds at most, and a press that went has no limit left', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const late = pressed()
  late.hold.press('page')
  t.mock.timers.tick(9_999)
  assert.deepEqual(late.said, [])
  t.mock.timers.tick(1)
  assert.deepEqual(late.said, [CHECKING])
  assert.equal(late.hold.look('page', DONE), false)
  assert.equal(late.hold.press('page'), true)
  const { said, hold } = pressed()
  hold.press('page')
  hold.look('page', DONE)
  t.mock.timers.tick(20_000)
  assert.deepEqual(said, [])
})

type Told = { mayBuild?: boolean }

test('Build and Build again give the reason on the button while the fix stays a separate choice', () => {
  const access = { mayBuild: true, failed: false }
  for (const reason of ['no_accounts', 'machine_offline', 'unchecked', 'no_repository', 'account_removed'] as const) {
    const blocked = explain(reason)
    const gate = buildGate(access, { checking: false, mayWait: false, ready: false, state: { blocked } })
    assert.equal(gate.reason, blocked.says, reason)
  }
})

const READY = { checking: false, mayWait: false, ready: true, state: { blocked: null } }
const LOOKING = { checking: true, mayWait: true, ready: false, state: { blocked: null } }

async function open(t: TestContext, first = READY) {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const listen = { addEventListener() {}, removeEventListener() {} }
  const document = { ...listen, activeElement: null, body: null }
  Object.defineProperty(globalThis, 'document', { configurable: true, value: document })
  Object.defineProperty(globalThis, 'window', { configurable: true, value: { ...listen, document, HTMLIFrameElement: class {} } })
  const asked: Array<{ yes: (answer: Told) => void; lost: (error: Error) => void }> = []
  const access = createAccess(() => new Promise<Told>((yes, lost) => { asked.push({ yes, lost }) }), new EventTarget())
  const said: string[] = []
  let built = 0
  let target = first
  let press = () => {}
  function Page() {
    const mayBuild = buildAnswer(useSyncExternalStore(access.subscribe, access.read))
    const gate = buildGate({ mayBuild, ...useSyncExternalStore(access.watch, access.state) }, target)
    const start = () => { if (gate.closed) said.push(gate.closed); else built++ }
    const { held, press: wait } = useHold('page', gate, start, text => { said.push(text) })
    press = () => {
      if (held) return
      if (gate.waits) wait()
      else start()
    }
    return null
  }
  const root = createRoot({ nodeType: 1, tagName: 'DIV', ownerDocument: null, addEventListener() {} } as unknown as Element)
  const draw = (next = target) => act(async () => {
    target = next
    root.render(createElement(Page))
  })
  t.after(() => {
    act(() => root.unmount())
    Reflect.deleteProperty(globalThis, 'document')
    Reflect.deleteProperty(globalThis, 'window')
  })
  await draw()
  return {
    draw, access, said,
    built: () => built,
    press: () => act(async () => press()),
    answer: (told: Told) => act(async () => asked.at(-1)!.yes(told)),
    lose: () => act(async () => asked.at(-1)!.lost(new Error('offline'))),
    run: (ms: number) => act(async () => t.mock.timers.tick(ms)),
  }
}

test('a press while the answer about access is on its way builds once when it is a yes', async t => {
  const page = await open(t)
  await page.press()
  assert.deepEqual([page.built(), page.said], [0, []])
  await page.answer({ mayBuild: true })
  await page.run(20_000)
  assert.deepEqual([page.built(), page.said], [1, []])
})

test('a press while the answer about access is on its way builds nothing when it is a no, and says so', async t => {
  const page = await open(t)
  await page.press()
  await page.answer({ mayBuild: false })
  await page.run(20_000)
  assert.deepEqual([page.built(), page.said], [0, [NOT_OPEN]])
})

test('a press while the answer about access is on its way builds nothing when the lookup fails, and after Try again only a new press builds', async t => {
  const page = await open(t)
  await page.press()
  await page.lose()
  assert.deepEqual([page.built(), page.said, page.access.state()], [0, [NOT_KNOWN], { failed: true, asking: false }])
  await act(async () => page.access.retry())
  await page.press()
  assert.deepEqual([page.built(), page.said], [0, [NOT_KNOWN, NOT_KNOWN]])
  await page.answer({ mayBuild: true })
  assert.equal(page.built(), 0)
  await page.press()
  assert.equal(page.built(), 1)
})

test('two presses while the answer about access is on its way build once', async t => {
  const page = await open(t)
  await page.press()
  await page.press()
  await page.answer({ mayBuild: true })
  assert.deepEqual([page.built(), page.said], [1, []])
})

test('an answer about access that comes after the ten seconds builds nothing without a new press', async t => {
  const page = await open(t)
  await page.press()
  await page.run(9_999)
  assert.deepEqual(page.said, [])
  await page.run(1)
  assert.deepEqual(page.said, [NOT_KNOWN])
  await page.answer({ mayBuild: true })
  assert.equal(page.built(), 0)
  await page.press()
  assert.deepEqual([page.built(), page.said], [1, [NOT_KNOWN]])
})

test('a press waits for the computers and the answer about access, and names what was still missing after ten seconds', async t => {
  const page = await open(t, LOOKING)
  await page.press()
  await page.answer({ mayBuild: true })
  assert.equal(page.built(), 0)
  await page.draw(READY)
  assert.equal(page.built(), 1)
  await page.draw(LOOKING)
  await page.press()
  await page.run(10_000)
  assert.deepEqual([page.built(), page.said], [1, [CHECKING]])
})

test('when only the answer about access is still missing after ten seconds, the press says that', async t => {
  const page = await open(t, LOOKING)
  await page.press()
  await page.draw(READY)
  await page.run(10_000)
  assert.deepEqual([page.built(), page.said], [0, [NOT_KNOWN]])
})
