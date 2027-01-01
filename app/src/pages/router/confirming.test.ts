import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { act, createElement, useEffect } from 'react'
import { createRoot } from 'react-dom/client'
import type { TailscaleOnComputer } from '../../../../shared/index.ts'
import { useConfirming } from './confirming.ts'
import { signInView } from './tailscaleSignIn.ts'

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })

const OLD: TailscaleOnComputer = { not: null, tailscale: 'signed_out', network: null, recent: false, signIn: null }

async function open(t: TestContext) {
  const listen = { addEventListener() {}, removeEventListener() {} }
  const document = { ...listen, visibilityState: 'visible', activeElement: null, body: null }
  Object.defineProperty(globalThis, 'document', { configurable: true, value: document })
  Object.defineProperty(globalThis, 'window', { configurable: true, value: { ...listen, document, HTMLIFrameElement: class {} } })
  let mails = 0
  let dialog: ReturnType<typeof useConfirming> | undefined
  function Sends() {
    useEffect(() => { mails++ }, [])
    return null
  }
  function Row({ state, status }: { state: TailscaleOnComputer; status: 'online' | 'offline' }) {
    dialog = useConfirming(!!signInView(state, { name: 'Laptop', computer: { status } })?.act?.confirm)
    return dialog.open ? createElement(Sends) : null
  }
  const root = createRoot({ nodeType: 1, tagName: 'DIV', ownerDocument: null, addEventListener() {} } as unknown as Element)
  t.after(async () => {
    await act(async () => root.unmount())
    Reflect.deleteProperty(globalThis, 'document')
    Reflect.deleteProperty(globalThis, 'window')
  })
  const show = async (more: Partial<TailscaleOnComputer> = {}, status: 'online' | 'offline' = 'online') => {
    await act(async () => root.render(createElement(Row, { state: { ...OLD, ...more }, status })))
    return [dialog?.open, mails]
  }
  const press = async (what: 'ask' | 'close') => {
    await act(async () => dialog?.[what]())
    return [dialog?.open, mails]
  }
  await show()
  return { show, press }
}

test('a dialog that went away because another tab confirmed comes back only with a press', async t => {
  const page = await open(t)
  assert.deepEqual(await page.press('ask'), [true, 1])
  assert.deepEqual(await page.show({ recent: true }), [false, 1])
  assert.deepEqual(await page.show(), [false, 1])
  assert.deepEqual(await page.press('ask'), [true, 2])
})

test('a dialog that went away while the computer was offline comes back only with a press', async t => {
  const page = await open(t)
  assert.deepEqual(await page.press('ask'), [true, 1])
  assert.deepEqual(await page.show({ not: 'offline' }, 'offline'), [false, 1])
  assert.deepEqual(await page.show(), [false, 1])
})

test('a dialog stays while nothing changes, and stays closed once it was closed', async t => {
  const page = await open(t)
  await page.press('ask')
  assert.deepEqual(await page.show(), [true, 1])
  assert.deepEqual(await page.press('close'), [false, 1])
  assert.deepEqual(await page.show(), [false, 1])
})
