import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { useUnheard } from './unheard.ts'

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })

type Joined = Parameters<typeof useUnheard>[0]

const added = { id: 'studio', lastSeenAt: null }
const answered = { id: 'studio', lastSeenAt: '2027-01-05T09:00:00.000Z' }

function shows(t: TestContext) {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: Date.parse('2027-01-05T09:00:00.000Z') })
  const listen = { addEventListener() {}, removeEventListener() {} }
  const document = { ...listen, visibilityState: 'visible', activeElement: null, body: null }
  Object.defineProperty(globalThis, 'document', { configurable: true, value: document })
  Object.defineProperty(globalThis, 'window', { configurable: true, value: { ...listen, document, HTMLIFrameElement: class {} } })
  let unheard = false
  function List({ joined }: { joined: Joined }) {
    unheard = useUnheard(joined)
    return null
  }
  const root = createRoot({ nodeType: 1, tagName: 'DIV', ownerDocument: null, addEventListener() {} } as unknown as Element)
  t.after(() => {
    act(() => root.unmount())
    Reflect.deleteProperty(globalThis, 'document')
    Reflect.deleteProperty(globalThis, 'window')
  })
  return (joined: Joined, seconds = 0) => {
    act(() => root.render(createElement(List, { joined })))
    act(() => t.mock.timers.tick(seconds * 1000))
    return unheard
  }
}

test('a computer that was just connected counts as unheard after a minute without a word from it', t => {
  const after = shows(t)
  assert.equal(after(added, 59), false)
  assert.equal(after(added, 2), true)
})

test('a computer that answers after the minute is heard at once', t => {
  const after = shows(t)
  assert.equal(after(added, 90), true)
  assert.equal(after(answered), false)
})

test('the minute starts when the computer is connected, not when the window opens', t => {
  const after = shows(t)
  assert.equal(after(null, 300), false)
  assert.equal(after(added, 59), false)
  assert.equal(after(added, 2), true)
})

test('a computer that has answered never counts as unheard', t => {
  assert.equal(shows(t)(answered, 300), false)
})
