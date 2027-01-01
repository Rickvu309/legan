import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { test, type TestContext } from 'node:test'
import { fileURLToPath } from 'node:url'
import JSZip from 'jszip'
import { transformWithOxc } from 'vite'
import type { Doc } from '../../../../../shared/index.ts'

type Dialog = { props: { missing: { id: string }[]; onExport: () => Promise<void> } }
const seen: { toasts: string[]; dialog: Dialog | null } = { toasts: [], dialog: null }
Object.assign(globalThis, { seenByDownload: seen })

const STUBS: [string, string][] = [
  ['/design-system/index.ts', 'export const Button = null, Textarea = null, copyWithToast = null, confirmDialog = null, toast = text => { seenByDownload.toasts.push(text) }, openDialog = render => { seenByDownload.dialog = render(() => {}) }'],
  ['/lib/remote/index.ts', 'export const api = null, ApiError = null, flushDocument = null, remote = null, newRequestId = null, saveDocument = null, same = null'],
  ['/lib/docs/docs.ts', 'export const openDocs = null'],
  ['/documents/openEdits.ts', 'export const settleOpenEdits = null, leftOpen = null'],
  ['/shell/AgentButton.tsx', 'export const AgentButton = null'],
  ['/kit/WsDialog.tsx', 'export const WsDialog = null'],
  ['/documents/DocumentActions.tsx', 'export const docUrl = null'],
  ['/documents/DocumentSurface.tsx', 'export const canShowHistory = null'],
]
const dialogFile = fileURLToPath(new URL('./TemplateDoc.tsx', import.meta.url))
const dialogCode = (await transformWithOxc(readFileSync(dialogFile, 'utf8'), dialogFile)).code
const hooks = registerHooks({
  load(url, context, next) {
    const stub = STUBS.find(([end]) => url.endsWith(end))
    if (stub) return { format: 'module', shortCircuit: true, source: stub[1] }
    if (url.endsWith('/documents/TemplateDoc.tsx')) return { format: 'module', shortCircuit: true, source: dialogCode }
    return next(url, context)
  },
})
const { downloadDocument } = await import('./documentMenu.ts')
const { addCongVan } = await import('./storySetups.ts')
const { docTemplates } = await import('./documentTemplates.ts')
const { getState, startStore, update } = await import('../../../lib/store.ts')
hooks.deregister()
globalThis.location ??= { pathname: '/', search: '', hash: '' } as Location
startStore([])
update({ documentTemplates: docTemplates })

function savedFiles(t: TestContext) {
  const files: Blob[] = [], names: string[] = []
  t.mock.method(URL, 'createObjectURL', (blob: Blob) => { files.push(blob); return 'blob:test' })
  t.mock.timers.enable({ apis: ['setTimeout'] })
  Object.assign(globalThis, { document: { createElement: () => ({ download: '', click(this: { download: string }) { names.push(this.download) } }) } })
  const documents = getState().documents
  Object.assign(seen, { toasts: [], dialog: null })
  t.after(() => { Reflect.deleteProperty(globalThis, 'document'); update({ documents }) })
  return { names, words: async () => (await JSZip.loadAsync(await files[0]!.arrayBuffer())).file('word/document.xml')!.async('string') }
}

const ID = 'cong-van-gia-han'

test('the demo downloads a letter with its letterhead', async t => {
  const { names, words } = savedFiles(t)
  t.mock.getter(globalThis, 'navigator', () => ({ onLine: false }))
  addCongVan()
  await downloadDocument(ID)
  assert.deepEqual(names, [getState().documents.find(d => d.id === ID)!.title + '.docx'])
  assert.match(await words(), /<w:tbl>.*CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM.*<\/w:tbl>.*Kính gửi:/)
  assert.deepEqual(seen.toasts, [])
})

test('the demo downloads a document without a template under its own title', async t => {
  const { names, words } = savedFiles(t)
  const doc: Doc = { id: 'note', title: 'Báo cáo quý I', body: [{ id: 'p', type: 'p', text: 'Doanh thu tăng.' }] } as Partial<Doc> as Doc
  update({ documents: [doc] })
  await downloadDocument('note')
  assert.deepEqual(names, ['Báo cáo quý I.docx'])
  assert.match(await words(), /w:val="Title".*Báo cáo quý I.*Doanh thu tăng\./)
})

test('Export anyway saves the letter with its gaps', async t => {
  const { names } = savedFiles(t)
  addCongVan({ missing: true })
  await downloadDocument(ID)
  assert.deepEqual(names, [])
  await seen.dialog!.props.onExport()
  assert.equal(names.length, 1)
  assert.deepEqual(seen.toasts, [])
})

test('Export anyway says so when the document is gone', async t => {
  const { names } = savedFiles(t)
  addCongVan({ missing: true })
  await downloadDocument(ID)
  update(s => ({ documents: s.documents.filter(d => d.id !== ID) }))
  await seen.dialog!.props.onExport()
  assert.deepEqual(names, [])
  assert.deepEqual(seen.toasts, ['Could not download this document. Try again.'])
})
