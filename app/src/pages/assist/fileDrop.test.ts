import assert from 'node:assert/strict'
import { test } from 'node:test'
import { watchFileDrop } from './fileDrop.ts'

type Named = { name: string }
const file = (name: string): Named => ({ name })
const drag = (type: string, { files = [], types = ['Files'] }: { files?: Named[]; types?: string[] } = {}) => {
  const e = Object.assign(new Event(type, { cancelable: true }), { dataTransfer: { types, files, dropEffect: 'auto' } })
  return e
}
const pasted = (files: Named[]) => {
  const e = Object.assign(new Event('paste', { cancelable: true }), { clipboardData: { files } })
  return e
}

test('dragging files over the zone shows the drop state until the last leave', () => {
  const zone = new EventTarget()
  const shown: boolean[] = []
  watchFileDrop(zone, { onFiles: () => () => {}, onOver: over => shown.push(over) })
  const enter = drag('dragenter')
  zone.dispatchEvent(enter)
  zone.dispatchEvent(drag('dragenter'))
  zone.dispatchEvent(drag('dragleave'))
  assert.deepEqual(shown, [true])
  zone.dispatchEvent(drag('dragleave'))
  assert.deepEqual(shown, [true, false])
  assert.equal(enter.defaultPrevented, true)
})

test('dropping files adds them and the browser never opens them', () => {
  const zone = new EventTarget()
  const added: string[] = []
  const shown: boolean[] = []
  watchFileDrop(zone, { onFiles: () => files => added.push(...files.map(f => f.name)), onOver: over => shown.push(over) })
  zone.dispatchEvent(drag('dragenter'))
  const over = drag('dragover')
  zone.dispatchEvent(over)
  const drop = drag('drop', { files: [file('brief.pdf'), file('notes.md')] })
  zone.dispatchEvent(drop)
  assert.equal(over.defaultPrevented, true)
  assert.equal(over.dataTransfer.dropEffect, 'copy')
  assert.equal(drop.defaultPrevented, true)
  assert.deepEqual(added, ['brief.pdf', 'notes.md'])
  assert.deepEqual(shown, [true, false])
})

test('with no uploads, a drop is still blocked and adds nothing', () => {
  const zone = new EventTarget()
  watchFileDrop(zone, { onFiles: () => undefined })
  const over = drag('dragover')
  zone.dispatchEvent(over)
  const drop = drag('drop', { files: [file('brief.pdf')] })
  zone.dispatchEvent(drop)
  assert.equal(over.dataTransfer.dropEffect, 'none')
  assert.equal(drop.defaultPrevented, true)
})

test('dragging text is left to the browser', () => {
  const zone = new EventTarget()
  const shown: boolean[] = []
  watchFileDrop(zone, { onFiles: () => () => {}, onOver: over => shown.push(over) })
  const enter = drag('dragenter', { types: ['text/plain'] })
  zone.dispatchEvent(enter)
  assert.equal(enter.defaultPrevented, false)
  assert.deepEqual(shown, [])
})

test('pasting a file adds it, and pasting text stays a normal paste', () => {
  const zone = new EventTarget()
  const added: string[] = []
  const stop = watchFileDrop(zone, { onFiles: () => files => added.push(...files.map(f => f.name)) })
  const withFile = pasted([file('screenshot.png')])
  zone.dispatchEvent(withFile)
  const text = pasted([])
  zone.dispatchEvent(text)
  assert.equal(withFile.defaultPrevented, true)
  assert.equal(text.defaultPrevented, false)
  assert.deepEqual(added, ['screenshot.png'])
  stop()
  zone.dispatchEvent(pasted([file('late.png')]))
  assert.deepEqual(added, ['screenshot.png'])
})
