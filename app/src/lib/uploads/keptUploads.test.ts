import assert from 'node:assert/strict'
import { beforeEach, test } from 'node:test'
import type { IssueFile } from '../../../../shared/index.ts'
import { getState, update } from '../store.ts'
import { changeFiles, filesKey, moveFiles, nameGone, putBackFiles, savedFiles } from './keptList.ts'
import { forgetProgress, scriptFiles } from './testing/keptUploads.ts'

const file = (name: string): IssueFile => ({ fileId: `file-${name}`, name, size: 4, text: 'ok', lineCount: 1, truncated: false })
const saved = (draft: Parameters<typeof filesKey>[0]) => getState().composerDrafts[filesKey(draft)] ?? ''
const listed = (draft: Parameters<typeof filesKey>[0]) => (JSON.parse(saved(draft) || '[]') as { name: string; state: string; error?: string }[]).map(({ name, state, error }) => [name, state, ...(error ? [error] : [])])
const uploading = (name: string) => changeFiles(filesKey('issue:eng'), list => [...list, { key: name, name, state: 'uploading', progress: 0 }])
const finish = (name: string) => changeFiles(filesKey('issue:eng'), list => list.map(f => (f.key === name ? { ...f, ...file(name), state: 'ready' } : f)), name)

beforeEach(() => {
  update({ composerDrafts: {} })
  forgetProgress()
  scriptFiles(null)
})

test('files move with a new issue to its next team, beside the files that team held', () => {
  putBackFiles('issue:eng', [file('stock.csv')])
  putBackFiles('issue:ops', [file('old.csv')])
  moveFiles(filesKey('issue:eng'), filesKey('issue:ops'))
  assert.equal(saved('issue:eng'), '')
  assert.deepEqual(listed('issue:ops'), [['old.csv', 'ready'], ['stock.csv', 'ready']])
})

test('an upload that ends after the move lands in the team it moved to', () => {
  uploading('slow.csv')
  moveFiles(filesKey('issue:eng'), filesKey('issue:ops'))
  moveFiles(filesKey('issue:ops'), filesKey('issue:hr'))
  finish('slow.csv')
  assert.deepEqual([saved('issue:eng'), saved('issue:ops')], ['', ''])
  assert.deepEqual(savedFiles(saved('issue:hr')).map(f => f.fileId), ['file-slow.csv'])
})

test('an upload that ends after its list was cleared brings nothing back', () => {
  uploading('slow.csv')
  changeFiles(filesKey('issue:eng'), () => [])
  finish('slow.csv')
  assert.equal(saved('issue:eng'), '')
})

test('files kept until they are sent leave the list, and a file the person had there or added since stays', () => {
  putBackFiles('issue:eng', [file('stock.csv')])
  const sent = putBackFiles('issue:eng', [file('stock.csv'), file('prices.txt')])
  putBackFiles('issue:eng', [file('notes.md')])
  assert.deepEqual(listed('issue:eng').map(([name]) => name), ['notes.md', 'prices.txt', 'stock.csv'])
  sent()
  assert.deepEqual(listed('issue:eng').map(([name]) => name), ['notes.md', 'stock.csv'])
})

test('a file deleted since is named and no longer sent, and the others stay', async () => {
  putBackFiles('comment:ENG-1', [file('stock.csv'), file('prices.txt')])
  scriptFiles(async id => id === 'file-prices.txt')
  forgetProgress()
  await nameGone(filesKey('comment:ENG-1'), saved('comment:ENG-1'))
  assert.deepEqual(listed('comment:ENG-1'), [['stock.csv', 'ready'], ['prices.txt', 'failed', 'No longer in Legan. Attach it again.']])
  assert.deepEqual(savedFiles(saved('comment:ENG-1')).map(f => f.name), ['stock.csv'])
})

test('a comment, a reply and another issue each keep their own list', () => {
  putBackFiles('comment:ENG-1', [file('a.csv')])
  putBackFiles('reply:c-1', [file('b.csv')])
  assert.deepEqual([listed('comment:ENG-1'), listed('reply:c-1'), listed('comment:ENG-2')], [[['a.csv', 'ready']], [['b.csv', 'ready']], []])
})

const CUT_OFF = 'Didn’t finish uploading. Attach it again.'

test('a follow-up takes along the name of a file whose upload was cut off by a reload', () => {
  putBackFiles('work', [file('stock.csv')])
  changeFiles(filesKey('work'), list => [...list, { key: 'slow', name: 'slow.csv', state: 'uploading', progress: 40 }])
  putBackFiles('work', [file('prices.txt')])
  forgetProgress()
  moveFiles(filesKey('work'), filesKey('session:ses-1'), { unfinished: true })
  let there: [string, string, string | undefined][] = []
  changeFiles(filesKey('session:ses-1'), list => {
    there = list.map(({ name, state, error }) => [name, state, error])
    return list
  })
  assert.deepEqual(there, [['prices.txt', 'ready', undefined], ['stock.csv', 'ready', undefined], ['slow.csv', 'failed', CUT_OFF]])
  assert.equal(saved('work'), '')
  assert.deepEqual(savedFiles(saved('session:ses-1')).map(f => f.name), ['prices.txt', 'stock.csv'])
})
