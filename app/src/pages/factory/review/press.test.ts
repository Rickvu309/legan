import assert from 'node:assert/strict'
import { test } from 'node:test'
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { ApiError } from '../../../lib/remote/index.ts'
import { usePress, type Press } from './press.ts'

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })

const answer = (code: string, status: number) => new ApiError({ code, message: 'Said by the server.', status })

async function idsAfter(first: unknown, between: (press: Press) => void = () => {}, choices: readonly unknown[] = ['accept', 'accept']): Promise<string[]> {
  const listen = { addEventListener() {}, removeEventListener() {} }
  const document = { ...listen, activeElement: null, body: null }
  Object.defineProperty(globalThis, 'document', { configurable: true, value: document })
  Object.defineProperty(globalThis, 'window', { configurable: true, value: { ...listen, document, HTMLIFrameElement: class {} } })
  const drawn: Press[] = []
  function Page() {
    drawn.push(usePress('Not reached.'))
    return null
  }
  const root = createRoot({ nodeType: 1, tagName: 'DIV', ownerDocument: null, addEventListener() {} } as unknown as Element)
  await act(async () => root.render(createElement(Page)))
  const now = () => drawn.at(-1)!
  const ids: string[] = []
  const send = async (id: string) => {
    ids.push(id)
    if (ids.length < choices.length) throw first
  }
  for (const [i, choice] of choices.entries()) {
    if (i) await act(async () => between(now()))
    await act(() => now().press(choice, send))
  }
  await act(async () => root.unmount())
  return ids
}

test('a press after an answer that leaves open whether it was saved is the same request again', async () => {
  for (const [name, error] of [['no answer', answer('network', 0)], ['a failure on our side', answer('internal', 500)], ['a gateway', answer('http_502', 502)], ['too slow', answer('http_408', 408)], ['an answer nobody can read', new SyntaxError('Unexpected token')]] as const) {
    const [first, second] = await idsAfter(error)
    assert.equal(second, first, name)
  }
})

test('a press after a refusal, or after the text changed, is a new request', async () => {
  const [refused, afterRefusal] = await idsAfter(answer('review_changed', 409))
  assert.notEqual(afterRefusal, refused)
  const [lost, afterChange] = await idsAfter(answer('internal', 500), press => press.clear())
  assert.notEqual(afterChange, lost)
})

test('a request belongs to one choice with its text, also when the first choice is made again', async () => {
  const lost = answer('internal', 500)
  const ids = await idsAfter(lost, undefined, ['keep', 'dismiss', 'keep'])
  assert.equal(new Set(ids).size, 3)
  const [old, same, edited] = await idsAfter(lost, undefined, [['approve', { mark: 'a' }], ['approve', { mark: 'a' }], ['approve', { mark: 'b' }]])
  assert.equal(same, old)
  assert.notEqual(edited, old)
})
