import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { createElement, useLayoutEffect, useState, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { answered } from './answered.ts'

type Answer = (confirmed: boolean) => void

function host(t: TestContext) {
  const listen = { addEventListener() {}, removeEventListener() {} }
  const document = { ...listen, activeElement: null, body: null }
  Object.assign(globalThis, { document, window: { ...listen, document, HTMLIFrameElement: class {} } })
  const root = createRoot({ nodeType: 1, tagName: 'DIV', ownerDocument: null, addEventListener() {} } as unknown as Element)
  let show: (dialog: ReactNode) => void
  const ready = new Promise<void>(resolve => {
    function Host() {
      const [dialog, setDialog] = useState<ReactNode>(null)
      useLayoutEffect(() => {
        show = setDialog
        resolve()
      }, [])
      return dialog
    }
    root.render(createElement(Host))
  })
  t.after(async () => {
    root.unmount()
    await new Promise(resolve => setTimeout(resolve, 0))
    Reflect.deleteProperty(globalThis, 'document')
    Reflect.deleteProperty(globalThis, 'window')
  })
  return { ready, open: (render: (close: () => void) => ReactNode) => show(render(() => show(null))) }
}

for (const confirmed of [true, false]) {
  test(`the dialog is gone when its answer arrives, ${confirmed ? 'confirmed' : 'cancelled'}`, async t => {
    const { ready, open } = host(t)
    await ready
    const seen: string[] = []
    let answer: Answer | undefined
    const drawn = new Promise<void>(resolve => {
      function Asked({ onAnswer }: { onAnswer: Answer }) {
        useLayoutEffect(() => {
          answer = onAnswer
          seen.push('open')
          resolve()
          return () => { seen.push('closed') }
        }, [onAnswer])
        return null
      }
      void answered(open, onAnswer => createElement(Asked, { onAnswer })).then(said => seen.push(`answer ${said}`))
    })
    await drawn
    await Promise.resolve().then(() => answer!(confirmed))
    await new Promise(resolve => setTimeout(resolve, 20))
    assert.deepEqual(seen, ['open', 'closed', `answer ${confirmed}`])
  })
}
