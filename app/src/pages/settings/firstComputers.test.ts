import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import type { Computer } from '../../../../shared/index.ts'
import { getState, update } from '../../lib/store.ts'
import { useFirstComputers } from './firstComputers.ts'

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })

const computer = (id: string, more: Partial<Computer> = {}): Computer => ({
  id, name: id, os: 'macOS 16.2', status: 'offline', lastSeenAt: null, runnerVersion: null, updateAvailable: false, agents: [], ...more,
})
const seen = { status: 'online', lastSeenAt: '2027-01-05T09:00:00.000Z' } as const

function firstSteps(t: TestContext, computers: Computer[] = [], machine?: string) {
  const listen = { addEventListener() {}, removeEventListener() {} }
  const document = { ...listen, visibilityState: 'visible', activeElement: null, body: null }
  Object.defineProperty(globalThis, 'document', { configurable: true, value: document })
  Object.defineProperty(globalThis, 'window', { configurable: true, value: { ...listen, document, HTMLIFrameElement: class {} } })
  const list = (next: Computer[]) => update({ computers: next })
  list(computers)
  update(s => ({ computer: { ...s.computer, machine: machine! } }))
  function Page() {
    useFirstComputers()
    return null
  }
  const root = createRoot({ nodeType: 1, tagName: 'DIV', ownerDocument: null, addEventListener() {} } as unknown as Element)
  t.after(() => {
    act(() => root.unmount())
    Reflect.deleteProperty(globalThis, 'document')
    Reflect.deleteProperty(globalThis, 'window')
  })
  act(() => root.render(createElement(Page)))
  return (...next: Computer[]) => {
    act(() => list(next))
    return getState().computer.machine
  }
}

test('the first computer added from Home becomes the default', t => {
  assert.equal(firstSteps(t)(computer('studio')), 'studio')
})

test('a second computer added before the first has checked in leaves the default as it is', t => {
  const joins = firstSteps(t)
  joins(computer('studio'))
  assert.equal(joins(computer('studio'), computer('office')), 'studio')
  assert.equal(joins(computer('studio'), computer('office', seen)), 'studio')
})

test('a computer added after the default one was removed becomes the default', t => {
  const joins = firstSteps(t)
  joins(computer('studio'))
  assert.equal(joins(computer('office')), 'office')
})

test('a Mac or Linux computer added beside a Windows one that was the default becomes the default', t => {
  const desk = computer('desk', { os: 'Windows 11', ...seen })
  assert.equal(firstSteps(t, [desk], 'desk')(desk, computer('studio')), 'studio')
})
