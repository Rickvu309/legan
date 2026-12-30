import assert from 'node:assert/strict'
import { test } from 'node:test'
import { cursorAt, linkUnderFinger, openDocumentLink } from './documentLink.ts'

const linkTo = (href: string) => ({ getAttribute: () => href })
const under = (href: string | null) => ({ closest: () => (href === null ? null : linkTo(href)) }) as unknown as Element

test('a finger or a pen on a link offers to open it, a mouse does not', () => {
  assert.ok(linkUnderFinger(under('https://example.com/bang-gia'), 'touch'))
  assert.ok(linkUnderFinger(under('https://example.com/bang-gia'), 'pen'))
  assert.equal(linkUnderFinger(under('https://example.com/bang-gia'), 'mouse'), null)
  assert.equal(linkUnderFinger(under('https://example.com/bang-gia'), ''), null)
  assert.equal(linkUnderFinger(under(null), 'touch'), null)
})

test('a dangerous address offers nothing and opens nothing', t => {
  const opened = t.mock.fn()
  Object.defineProperty(globalThis, 'window', { configurable: true, value: { open: opened } })
  for (const href of ['javascript:void 0', ' java\nscript:void 0', 'data:text/html,x', '']) {
    assert.equal(linkUnderFinger(under(href), 'touch'), null, href)
    openDocumentLink(href, opened)
  }
  assert.equal(opened.mock.callCount(), 0)
})

test('an address outside opens in a new tab without a way back, a page of Legan opens here', t => {
  const opened = t.mock.fn()
  const page = t.mock.fn()
  Object.defineProperty(globalThis, 'window', { configurable: true, value: { open: opened } })
  openDocumentLink('https://example.com/bang-gia', page)
  assert.deepEqual(opened.mock.calls[0]!.arguments, ['https://example.com/bang-gia', '_blank', 'noopener,noreferrer'])
  openDocumentLink('#/document/d-1', page)
  assert.deepEqual(page.mock.calls[0]!.arguments, ['/document/d-1'])
  assert.equal(opened.mock.callCount(), 1)
})

test('the cursor counts as in the link up to its edges, not a letter further', t => {
  const LINE = 'Xem bảng giá trước'
  const START = 4
  const END = 12
  t.after(() => { Reflect.deleteProperty(globalThis, 'document') })
  Object.defineProperty(globalThis, 'document', { configurable: true, value: { createRange: () => {
    const at = { start: START, end: END }
    return {
      selectNode() {},
      comparePoint: (_: unknown, offset: number) => (offset < START ? -1 : offset > END ? 1 : 0),
      setStart: (_: unknown, offset: number) => { at.start = offset },
      setEnd: (_: unknown, offset: number) => { at.end = offset },
      toString: () => LINE.slice(at.start, at.end),
    }
  } } })
  const link = { isConnected: true, textContent: LINE.slice(START, END) } as unknown as Element
  const cursor = (offset: number, isCollapsed = true) => ({ rangeCount: 1, isCollapsed, getRangeAt: () => ({ startContainer: {}, startOffset: offset }) }) as unknown as Selection
  assert.deepEqual([3, 4, 8, 12, 13].map(offset => cursorAt(link, cursor(offset))), [false, true, true, true, false])
  assert.equal(cursorAt(link, cursor(8, false)), false)
  assert.equal(cursorAt(link, null), false)
  assert.equal(cursorAt({ ...link, isConnected: false } as Element, cursor(8)), false)
})
