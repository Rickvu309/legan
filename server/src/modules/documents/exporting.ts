import type { AccountId, Clock } from '../../platform/index.ts'
import type { WorkspaceHandle } from '../workspace/index.ts'
import { exportFile } from './convert.ts'
import type { ExportedFile } from './files.ts'
import type { Block, DocumentBody } from './model.ts'
import { DOCUMENTS_COLLECTION, type Store } from './store.ts'

const ISSUES = 'issues'

async function withTitles(accountId: AccountId, records: WorkspaceHandle, body: DocumentBody): Promise<DocumentBody> {
  const titles = new Map<string, string>()
  const titleOf = async (collection: string, ref: string) => {
    const key = `${collection}\n${ref}`
    if (!titles.has(key)) {
      const record = await records.get(accountId, collection, ref)
      const title = record && !record.deleted && typeof record.data?.['title'] === 'string' ? record.data['title'].trim() : ''
      titles.set(key, title)
    }
    return titles.get(key) ?? ''
  }
  const out: Block[] = []
  for (const block of body) {
    if (block.type === 'issue') {
      const title = await titleOf(ISSUES, block.ref)
      out.push({ type: 'p', id: block.id, text: title ? `${block.ref} ${title}` : block.ref })
    } else if (block.type === 'doc') {
      const title = await titleOf(DOCUMENTS_COLLECTION, block.ref)
      out.push({ type: 'p', id: block.id, text: title || block.ref })
    } else out.push(block)
  }
  return out
}

export function createExporter(store: Store, records: WorkspaceHandle, clock: Clock): (accountId: AccountId, documentId: string) => Promise<ExportedFile | null> {
  return async (accountId, documentId) => {
    const doc = await store.read(accountId, documentId)
    if (!doc) return null
    const at = clock.now().toISOString()
    if ('slides' in doc.content) return exportFile({ op: 'pptx', title: doc.title, slides: doc.content.slides, at })
    return exportFile({ op: 'docx', title: doc.title, body: await withTitles(accountId, records, doc.content.body), at })
  }
}

export function contentDisposition(fileName: string): string {
  const ascii = fileName
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .replace(/[^\x20-\x7e]/g, '_')
    .replace(/["\\]/g, '_')
  const encoded = encodeURIComponent(fileName).replace(/['()*]/g, c => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encoded}`
}
