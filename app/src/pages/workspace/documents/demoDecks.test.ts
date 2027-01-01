import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { test } from 'node:test'
import JSZip from 'jszip'
import type { Doc } from '../../../../../shared/index.ts'

const said: string[] = []
Object.assign(globalThis, { saidByDecks: said })
const STUBS: [string, string][] = [
  ['/design-system/index.ts', 'export const copyWithToast = null, confirmDialog = null, toast = text => { saidByDecks.push(text) }'],
  ['/lib/remote/index.ts', 'export const api = null, ApiError = null, flushDocument = null, remote = null, newRequestId = null, saveDocument = null, same = null'],
  ['/lib/docs/docs.ts', 'export const openDocs = null'],
  ['/documents/openEdits.ts', 'export const settleOpenEdits = null, leftOpen = null'],
  ['/documents/TemplateDoc.tsx', 'export const exportTemplated = null'],
  ['/documents/DocumentActions.tsx', 'export const docUrl = null'],
  ['/documents/DocumentSurface.tsx', 'export const canShowHistory = () => false'],
]
const hooks = registerHooks({
  load(url, context, next) {
    const stub = STUBS.find(([end]) => url.endsWith(end))
    return stub ? { format: 'module', shortCircuit: true, source: stub[1] } : next(url, context)
  },
})
const { downloadDocument, downloadItems } = await import('./documentMenu.ts')
const { startStore, update } = await import('../../../lib/store.ts')
hooks.deregister()
globalThis.location ??= { pathname: '/', search: '', hash: '' } as Location
startStore([])

test('a demo deck downloads as PowerPoint under its own title, with no request', async t => {
  const names: string[] = [], files: Blob[] = []
  const fetched = t.mock.method(globalThis, 'fetch', () => Promise.reject(new Error('no requests here')))
  t.mock.method(URL, 'createObjectURL', (blob: Blob) => { files.push(blob); return 'blob:test' })
  t.mock.timers.enable({ apis: ['setTimeout'] })
  Object.assign(globalThis, { document: { createElement: () => ({ download: '', click(this: { download: string }) { names.push(this.download) } }) } })
  t.after(() => { Reflect.deleteProperty(globalThis, 'document') })
  for (const id of ['mekong-dd-view', 'q1-launch-plan']) {
    const doc = { id, kind: 'deck', title: 'My ' + id, design: { format: 'airdesign-1', fold: { prebuilt: id } } } as Doc
    assert.deepEqual(downloadItems(doc, {})!.map(item => (item as { label: string }).label), ['Download as PowerPoint'])
    update({ documents: [doc] })
    await downloadDocument(id)
  }
  assert.deepEqual(names, ['My mekong-dd-view.pptx', 'My q1-launch-plan.pptx'])
  assert.deepEqual(said, [])
  assert.equal(fetched.mock.callCount(), 0)
  const slides = await Promise.all(files.map(async file => Object.keys((await JSZip.loadAsync(await file.arrayBuffer())).files).filter(name => /^ppt\/slides\/slide\d+\.xml$/.test(name)).length))
  assert.deepEqual(slides, [9, 4])
})
