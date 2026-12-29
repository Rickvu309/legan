import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { toast } from '../../../design-system/index.ts'
import { notKeptText, showUnsaved, type UncopiedText } from './unsavedNotice.ts'

type ToastOptions = NonNullable<Parameters<typeof toast>[1]>

const text = 'Open at eight.\nBring the keys.'

function notices({ copies = false, partial = false, waitFor = Promise.resolve() }: { copies?: boolean; partial?: boolean; waitFor?: Promise<void> } = {}) {
  const shown: { message: unknown; options: ToastOptions }[] = []
  const offered: UncopiedText[] = []
  const tried: string[] = []
  const ended = new AbortController()
  let discarded = 0
  const discard = () => { discarded++ }
  showUnsaved({ id: 'plan', status: 'error', error: new Error('This document is too large to save.'), copyText: text, partial, discard, signal: ended.signal }, 'Plan', {
    toast: (message, options = {}) => {
      const notice = { message, options }
      shown.push(notice)
      return () => { shown.splice(shown.indexOf(notice), 1) }
    },
    copyText: async words => {
      tried.push(words)
      await waitFor
      return copies
    },
    offerText: uncopied => { offered.push(uncopied) },
  })
  const press = async () => {
    const [notice] = shown.splice(-1)
    await notice!.options.onAction?.()
  }
  return { shown, offered, tried, ended, press, discarded: () => discarded }
}

const earlier = 'An earlier edit of “Plan” wasn’t saved. This document is too large to save.'

test('A failed Copy text offers the earlier edit for manual copying', async () => {
  const page = notices({ partial: true })
  await page.press()
  assert.deepEqual(page.tried, [text])
  assert.deepEqual(page.offered.map(({ title, text, partial }) => ({ title, text, partial })), [{ title: 'Plan', text, partial: true }])
  assert.equal(page.discarded(), 0)
})

test('closing the text that was offered brings the notice and its Copy text back', async () => {
  const page = notices()
  await page.press()
  assert.equal(page.shown.length, 0)
  page.offered[0]!.onClose()
  assert.deepEqual(page.shown.map(({ message, options }) => [message, options.action, options.duration]), [[earlier, 'Copy text', Infinity]])
  await page.press()
  assert.equal(page.offered.length, 2)
  assert.equal(page.discarded(), 0)
})

test('text that was copied is not offered again, and can be discarded', async () => {
  const page = notices({ copies: true })
  await page.press()
  assert.deepEqual(page.offered, [])
  assert.deepEqual(page.shown.map(({ message, options }) => [message, options.action]), [['Text copied', 'Discard changes']])
  await page.press()
  assert.equal(page.discarded(), 1)
})

test('a notice that ended while its text was offered does not come back', async () => {
  const page = notices()
  await page.press()
  page.ended.abort()
  assert.equal(page.offered[0]!.text, text)
  page.offered[0]!.onClose()
  assert.deepEqual(page.shown, [])
})

test('text whose notice ended during a failed copy is still offered', async () => {
  const { promise, resolve } = Promise.withResolvers<void>()
  const page = notices({ waitFor: promise })
  const pressed = page.press()
  page.ended.abort()
  resolve()
  await pressed
  assert.deepEqual(page.offered.map(one => one.text), [text])
  page.offered[0]!.onClose()
  assert.deepEqual(page.shown, [])
})

test('only a full browser is called full, and both notices ask to keep the page open', () => {
  assert.equal(notKeptText('full', 'Plan'), 'This browser’s storage is full. Keep this page open until “Plan” is saved.')
  assert.equal(notKeptText('unkept', 'Plan'), 'Legan can’t keep your edits in this browser. Keep this page open until “Plan” is saved.')
})
