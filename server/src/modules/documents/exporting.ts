import type { AccountId, Clock, Queryable } from '../../platform/index.ts'
import type { DecksHandle } from '../decks/index.ts'
import type { WorkspaceHandle } from '../workspace/index.ts'
import { exportFile } from './convert.ts'
import { fileNameFor, type ExportedFile } from './files.ts'
import type { Block, DocumentBody } from './model.ts'
import { DOCUMENTS_COLLECTION, type Store } from './store.ts'
import { exportTemplate } from './templates.ts'

const ISSUES = 'issues'
const DECK_TYPES = { pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', pdf: 'application/pdf' } as const
const PROJECTS = 'projects'

async function projectName(accountId: AccountId, records: WorkspaceHandle, id: unknown): Promise<string | null> {
  if (typeof id !== 'string' || !id) return null
  const record = await records.get(accountId, PROJECTS, id)
  const name = record && !record.deleted ? record.data?.['name'] : null
  return typeof name === 'string' ? name.trim() || null : null
}

async function withTitles(accountId: AccountId, records: WorkspaceHandle, body: DocumentBody): Promise<DocumentBody> {
  const refs = new Map<string, { collection: string; ref: string }>()
  for (const block of body) {
    if (block.type === 'issue') refs.set(`${ISSUES}\n${block.ref}`, { collection: ISSUES, ref: block.ref })
    else if (block.type === 'doc') refs.set(`${DOCUMENTS_COLLECTION}\n${block.ref}`, { collection: DOCUMENTS_COLLECTION, ref: block.ref })
  }
  const titles = new Map<string, string>()
  await Promise.all(
    [...refs.entries()].map(async ([key, { collection, ref }]) => {
      const record = await records.get(accountId, collection, ref)
      const title = record && !record.deleted && typeof record.data?.['title'] === 'string' ? record.data['title'].trim() : ''
      titles.set(key, title)
    }),
  )
  return body.map((block): Block => {
    if (block.type === 'issue') {
      const title = titles.get(`${ISSUES}\n${block.ref}`) ?? ''
      return { type: 'p', id: block.id, text: title ? `${block.ref} ${title}` : block.ref }
    }
    if (block.type === 'doc') {
      const title = titles.get(`${DOCUMENTS_COLLECTION}\n${block.ref}`) ?? ''
      return { type: 'p', id: block.id, text: title || block.ref }
    }
    return block
  })
}

export type ExportFor = (accountId: AccountId, documentId: string, options?: { nameProject?: boolean; version?: number | null; format?: 'pdf' | undefined }) => Promise<ExportedFile | null>

export function createExporter(store: Store, records: WorkspaceHandle, decks: DecksHandle, clock: Clock, db: Queryable): ExportFor {
  return async (accountId, documentId, { nameProject = false, version = null, format } = {}) => {
    const doc = await store.read(accountId, documentId)
    if (!doc) return null
    const kept = version === null ? null : await store.versions.one(db, accountId, documentId, version)
    const title = kept?.title ?? doc.title
    const design = kept ? kept.design : 'design' in doc.content ? doc.content.design : undefined
    if (design) {
      const kind = format ?? 'pptx'
      return { fileName: fileNameFor(title, 'Untitled deck', kind), contentType: DECK_TYPES[kind], bytes: await decks.file(kind, design) }
    }
    if (format || 'design' in doc.content) return null
    const content = kept?.body ? { body: kept.body } : kept?.slides ? { slides: kept.slides } : doc.content
    const at = clock.now().toISOString()
    if ('slides' in content) return exportFile({ op: 'pptx', title, slides: content.slides, at })
    return exportFile({ op: 'docx', title, project: nameProject ? await projectName(accountId, records, doc.data['project']) : null, body: await withTitles(accountId, records, content.body), template: await exportTemplate(records, accountId, doc), at })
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
