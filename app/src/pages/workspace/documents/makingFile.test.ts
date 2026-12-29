import assert from 'node:assert/strict'
import { test } from 'node:test'
import { oncePerFile } from './makingFile.ts'

test('only one download runs for each document and format until the file is ready', async () => {
  const { promise, resolve } = Promise.withResolvers<void>()
  const started: string[] = []
  const start = (id: string, format?: 'pdf') => oncePerFile(id, format, async () => {
    started.push(id + (format ?? 'word'))
    await promise
  })
  const pending = [start('a'), start('a'), start('a', 'pdf'), start('a', 'pdf'), start('b')]
  assert.deepEqual(started, ['aword', 'apdf', 'bword'])
  resolve()
  await Promise.all(pending)
  await start('a')
  assert.deepEqual(started, ['aword', 'apdf', 'bword', 'aword'])
})

test('a refusal and an unexpected error both leave the same download available', async () => {
  const started: string[] = []
  await oncePerFile('a', 'pdf', async () => { started.push('refused') })
  await assert.rejects(oncePerFile('a', 'pdf', async () => {
    started.push('error')
    throw new Error('No file')
  }), /No file/)
  await oncePerFile('a', 'pdf', async () => { started.push('ready') })
  assert.deepEqual(started, ['refused', 'error', 'ready'])
})
