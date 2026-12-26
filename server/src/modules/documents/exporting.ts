import { HttpError, type AccountId, type Clock, type Log, type Queryable } from '../../platform/index.ts'
import { DeckEngineError, type DecksHandle } from '../decks/index.ts'
import type { WorkspaceHandle } from '../workspace/index.ts'
import { ConvertError, exportFile, inTurn, type ConvertTurn } from './convert.ts'
import { documentLanguage } from './documentLanguage.ts'
import { BUSY, FAILED, LOST, NO_LETTERS, OVER_LIMIT, PDF_TYPE, TIMEOUT, fileNameFor, type ConvertReason, type ExportedFile } from './files.ts'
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
  const refs = new Map<string, { collection: typeof ISSUES | typeof DOCUMENTS_COLLECTION; ref: string }>()
  for (const block of body) {
    if (block.type === 'issue') refs.set(`${ISSUES}\n${block.ref}`, { collection: ISSUES, ref: block.ref })
    else if (block.type === 'doc') refs.set(`${DOCUMENTS_COLLECTION}\n${block.ref}`, { collection: DOCUMENTS_COLLECTION, ref: block.ref })
  }
  const titles = new Map<string, string>()
  let outside = false
  const linked = await Promise.all(
    [...refs.entries()].map(async ([key, { collection, ref }]) => ({ key, collection, ref, record: await records.get(accountId, collection, ref) })),
  )
  const refsTo = (wanted: string) => linked.filter(({ collection }) => collection === wanted).map(({ ref }) => ref)
  const closed = { [ISSUES]: sharedOnly ? await records.closedIssues(accountId, refsTo(ISSUES), { onlyKnown: true }) : null, [DOCUMENTS_COLLECTION]: sharedOnly ? await records.closedDocuments(accountId, refsTo(DOCUMENTS_COLLECTION)) : null }
  const hidden = new Set(linked.filter(({ collection, ref }) => closed[collection]?.has(ref)).map(({ key }) => key))
  for (const { key, record } of linked) {
    if (hidden.has(key)) continue
    const title = record && !record.deleted && typeof record.data?.['title'] === 'string' ? record.data['title'].trim() : ''
    titles.set(key, title)
    if (title && record?.data && records.isOutside(record.data)) outside = true
  }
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

export type ExportFor = (accountId: AccountId, documentId: string, options?: { nameProject?: boolean; sharedOnly?: boolean; version?: number | null; format?: 'pdf' | undefined; turn?: ConvertTurn }) => Promise<(ExportedFile & { outside: boolean }) | null>

const NOT_MADE = [503, 'file_not_made', 'The file could not be made. Try again.'] as const
const REFUSED: Readonly<Record<Exclude<ConvertReason, typeof NO_LETTERS>, readonly [number, string, string]>> = {
  [OVER_LIMIT]: [422, 'document_too_large', 'This document is too large to download. Split it into two documents.'],
  [TIMEOUT]: [422, 'document_too_slow', 'This document takes too long to make. Split it into two documents.'],
  [BUSY]: [503, 'files_busy', 'Many files are being made right now. Try again in a minute.'],
  [LOST]: NOT_MADE,
  [FAILED]: NOT_MADE,
}

const refusalOf = ({ reason, detail }: ConvertError): HttpError =>
  (reason === NO_LETTERS ? new HttpError(422, 'pdf_letters', `No PDF for ${detail}`) : new HttpError(...REFUSED[reason]))

function savedAt(value: unknown, now: Date): string {
  const at = new Date(typeof value === 'string' ? value : NaN)
  return (Number.isNaN(at.getTime()) ? now : at).toISOString()
}

const NO_PLACE = new Set(['no_slot', 'stopped'])

function deckNotMade(error: unknown): ConvertError {
  const why = error instanceof DeckEngineError ? error.reason : String(error).slice(0, 300)
  return new ConvertError(NO_PLACE.has(why) ? BUSY : LOST, `deck engine: ${why}`)
}

export function createExporter(store: Store, records: WorkspaceHandle, decks: DecksHandle, clock: Clock, db: Queryable, log: Pick<Log, 'warn'>): ExportFor {
  return async (accountId, documentId, { nameProject = false, sharedOnly = false, version = null, format, turn } = {}) => {
    const open = async () => {
      const doc = await store.read(accountId, documentId)
      if (!doc) return null
      const kept = version === null ? null : await store.versions.one(db, accountId, documentId, version)
      const outside = doc.outside || (version !== null && (await store.versions.origin(db, accountId, documentId, version))?.outside !== false)
      const content = 'design' in doc.content ? null : kept?.body ? { body: kept.body } : kept?.slides ? { slides: kept.slides } : doc.content
      return { doc, kept, content, outside, title: kept?.title ?? doc.title, design: kept ? kept.design : 'design' in doc.content ? doc.content.design : undefined }
    }
    type Opened = NonNullable<Awaited<ReturnType<typeof open>>>

    const deck = async ({ title, outside }: Opened, design: NonNullable<Opened['design']>) => {
      const kind = format ?? 'pptx'
      const bytes = await decks.file(accountId, kind, design).catch((error: unknown) => { throw deckNotMade(error) })
      return { fileName: fileNameFor(title, 'Untitled deck', kind), contentType: DECK_TYPES[kind], bytes, outside }
    }

    const converted = async ({ doc, kept, content, outside, title }: Opened, keepPlace: Parameters<typeof exportFile>[1]) => {
      if (!content) return null
      const at = clock.now().toISOString()
      if ('slides' in content) return format ? null : { ...(await exportFile({ op: 'pptx', title, slides: content.slides, at }, keepPlace)), outside }
      const titled = await withTitles(accountId, records, content.body, sharedOnly)
      const template = await exportTemplate(records, accountId, doc)
      const language = documentLanguage({ title, body: content.body, layout: template?.layout, fields: template?.fields })
      const document = { title, language, project: nameProject ? await projectName(accountId, records, doc.data['project']) : null, body: titled.body, template }
      const file = await exportFile(format ? { op: 'pdf', ...document, at: savedAt(kept?.at ?? doc.data['updatedAt'], clock.now()) } : { op: 'docx', ...document, at }, keepPlace)
      return { ...file, outside: outside || titled.outside }
    }

    const needsTurn = async () => {
      const now = await open()
      if (!now) return null
      if (now.design) return deck(now, now.design)
      return !now.content || (format && 'slides' in now.content) ? null : 'turn'
    }

    try {
      const first = await needsTurn()
      if (first !== 'turn') return first
      return await inTurn(async keepPlace => {
        const now = await open()
        return now && !now.design ? converted(now, keepPlace) : null
      }, turn ?? { line: 'downloads', account: accountId })
    } catch (error) {
      if (!(error instanceof ConvertError)) throw error
      log.warn('documents.file_not_made', { accountId, documentId, reason: error.reason, ...(error.reason === LOST && { detail: error.detail }) })
      throw refusalOf(error)
    }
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
