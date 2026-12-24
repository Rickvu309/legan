import { HttpError, type AccountId, type Clock, type Queryable } from '../../platform/index.ts'
import type { DecksHandle } from '../decks/index.ts'
import type { WorkspaceHandle } from '../workspace/index.ts'
import { ConvertError, exportFile } from './convert.ts'
import { fileNameFor, NO_LETTERS, PDF_TYPE, type ExportedFile } from './files.ts'
import type { Block, DocumentBody } from './model.ts'
import { DOCUMENTS_COLLECTION, type Store } from './store.ts'
import { exportTemplate } from './templates.ts'

const ISSUES = 'issues'
const DECK_TYPES = { pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', pdf: PDF_TYPE } as const
const PROJECTS = 'projects'
const PRIVATE_ISSUE = 'A private issue in Legan'
const PRIVATE_DOCUMENT = 'A private document in Legan'

async function projectName(accountId: AccountId, records: WorkspaceHandle, id: unknown): Promise<string | null> {
  if (typeof id !== 'string' || !id) return null
  const record = await records.get(accountId, PROJECTS, id)
  const name = record && !record.deleted ? record.data?.['name'] : null
  return typeof name === 'string' ? name.trim() || null : null
}

async function withTitles(accountId: AccountId, records: WorkspaceHandle, body: DocumentBody, sharedOnly: boolean): Promise<{ body: DocumentBody; outside: boolean }> {
  const refs = new Map<string, { collection: string; ref: string }>()
  for (const block of body) {
    if (block.type === 'issue') refs.set(`${ISSUES}\n${block.ref}`, { collection: ISSUES, ref: block.ref })
    else if (block.type === 'doc') refs.set(`${DOCUMENTS_COLLECTION}\n${block.ref}`, { collection: DOCUMENTS_COLLECTION, ref: block.ref })
  }
  const titles = new Map<string, string>()
  const hidden = new Set<string>()
  let outside = false
  await Promise.all(
    [...refs.entries()].map(async ([key, { collection, ref }]) => {
      const record = await records.get(accountId, collection, ref)
      const about = !sharedOnly ? null : collection === ISSUES ? record : typeof record?.data?.['issue'] === 'string' ? await records.get(accountId, ISSUES, record.data['issue']) : null
      if (about?.data && !records.leganMayRead(about.data)) {
        hidden.add(key)
        return
      }
      const title = record && !record.deleted && typeof record.data?.['title'] === 'string' ? record.data['title'].trim() : ''
      titles.set(key, title)
      if (title && record?.data && records.isOutside(record.data)) outside = true
    }),
  )
  const titled = body.map((block): Block => {
    if (block.type === 'issue') {
      if (hidden.has(`${ISSUES}\n${block.ref}`)) return { type: 'p', id: block.id, text: PRIVATE_ISSUE }
      const title = titles.get(`${ISSUES}\n${block.ref}`) ?? ''
      return { type: 'p', id: block.id, text: title ? `${block.ref} ${title}` : block.ref }
    }
    if (block.type === 'doc') {
      if (hidden.has(`${DOCUMENTS_COLLECTION}\n${block.ref}`)) return { type: 'p', id: block.id, text: PRIVATE_DOCUMENT }
      const title = titles.get(`${DOCUMENTS_COLLECTION}\n${block.ref}`) ?? ''
      return { type: 'p', id: block.id, text: title || block.ref }
    }
    return block
  })
  return { body: titled, outside }
}

export type ExportFor = (accountId: AccountId, documentId: string, options?: { nameProject?: boolean; sharedOnly?: boolean; version?: number | null; format?: 'pdf' | undefined }) => Promise<(ExportedFile & { outside: boolean }) | null>

function lettersMissing(error: unknown): never {
  if (!(error instanceof ConvertError) || !error.reason.startsWith(NO_LETTERS)) throw error
  throw new HttpError(422, 'pdf_letters', `No PDF for ${error.reason.slice(NO_LETTERS.length)} letters yet. Use Word.`)
}

function savedAt(value: unknown, now: Date): string {
  const at = new Date(typeof value === 'string' ? value : NaN)
  return (Number.isNaN(at.getTime()) ? now : at).toISOString()
}

export function createExporter(store: Store, records: WorkspaceHandle, decks: DecksHandle, clock: Clock, db: Queryable): ExportFor {
  return async (accountId, documentId, { nameProject = false, sharedOnly = false, version = null, format } = {}) => {
    const doc = await store.read(accountId, documentId)
    if (!doc) return null
    const kept = version === null ? null : await store.versions.one(db, accountId, documentId, version)
    const outside = doc.outside || (version !== null && (await store.versions.origin(db, accountId, documentId, version))?.outside !== false)
    const title = kept?.title ?? doc.title
    const design = kept ? kept.design : 'design' in doc.content ? doc.content.design : undefined
    if (design) {
      const kind = format ?? 'pptx'
      return { fileName: fileNameFor(title, 'Untitled deck', kind), contentType: DECK_TYPES[kind], bytes: await decks.file(kind, design), outside }
    }
    if ('design' in doc.content) return null
    const content = kept?.body ? { body: kept.body } : kept?.slides ? { slides: kept.slides } : doc.content
    const at = clock.now().toISOString()
    if ('slides' in content) return format ? null : { ...(await exportFile({ op: 'pptx', title, slides: content.slides, at })), outside }
    const titled = await withTitles(accountId, records, content.body, sharedOnly)
    const document = { title, project: nameProject ? await projectName(accountId, records, doc.data['project']) : null, body: titled.body, template: await exportTemplate(records, accountId, doc) }
    const file = format
      ? await exportFile({ op: 'pdf', ...document, at: savedAt(kept?.at ?? doc.data['updatedAt'], clock.now()) }).catch(lettersMissing)
      : await exportFile({ op: 'docx', ...document, at })
    return { ...file, outside: outside || titled.outside }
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
