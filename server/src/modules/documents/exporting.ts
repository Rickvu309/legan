import { HttpError, type AccountId, type Clock, type Log, type Queryable } from '../../platform/index.ts'
import { DeckEngineError, type DeckFile, type DecksHandle } from '../decks/index.ts'
import type { Reader, WorkspaceHandle, WorkspaceRecord } from '../workspace/index.ts'
import { ConvertError, exportFile, inTurn, type ConvertTurn } from './convert.ts'
import { documentLanguage } from './documentLanguage.ts'
import { BUSY, DECK_OVER_LIMIT, FAILED, LOST, NO_LETTERS, OVER_LIMIT, PDF_TYPE, TIMEOUT, fileNameFor, type ConvertReason, type ExportedFile } from './files.ts'
import type { Block, DocumentBody } from './model.ts'
import { LEFT, PicturesNotRead, type Pictures } from './pictures.ts'
import { DOCUMENTS_COLLECTION, type DocState, type Store } from './store.ts'
import { exportTemplate } from './templates.ts'
import type { DocumentVersion } from './versions.ts'

const ISSUES = 'issues'
const DECK_TYPES = { pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', pdf: PDF_TYPE } as const
const PROJECTS = 'projects'
const PRIVATE_ISSUE = 'A private issue in Legan'
const PRIVATE_DOCUMENT = 'A private document in Legan'

async function projectName(reader: Reader, records: WorkspaceHandle, id: unknown): Promise<string | null> {
  if (typeof id !== 'string' || !id) return null
  const record = await records.get(reader, PROJECTS, id)
  const name = record && !record.deleted ? record.data?.['name'] : null
  return typeof name === 'string' ? name.trim() || null : null
}

async function linkedRecords(reader: Reader, records: WorkspaceHandle, collection: string, ids: readonly string[]): Promise<WorkspaceRecord[]> {
  const first = ids[0]
  if (first === undefined) return []
  if (ids.length > 1) return records.list(reader, collection, { ids, fields: ['title', 'source', 'outside'] })
  const record = await records.get(reader, collection, first)
  return record ? [record] : []
}

async function withTitles(reader: Reader, records: WorkspaceHandle, body: DocumentBody, sharedOnly: boolean): Promise<{ body: DocumentBody; outside: boolean }> {
  const issueRefs = new Set<string>()
  const docRefs = new Set<string>()
  for (const block of body) {
    if (block.type === 'issue') issueRefs.add(block.ref)
    else if (block.type === 'doc') docRefs.add(block.ref)
  }
  if (!issueRefs.size && !docRefs.size) return { body, outside: false }
  const issueIds = [...issueRefs]
  const docIds = [...docRefs]
  const [issues, docs] = await Promise.all([
    linkedRecords(reader, records, ISSUES, issueIds),
    linkedRecords(reader, records, DOCUMENTS_COLLECTION, docIds),
  ])
  const closedIssues = sharedOnly ? await records.closedIssues(reader.workspace, issueIds, { onlyKnown: true }) : null
  const closedDocs = sharedOnly ? await records.closedDocuments(reader.workspace, docIds) : null
  let outside = false
  const titlesOf = (linked: WorkspaceRecord[], closed: { has(id: string): boolean } | null) => {
    const titles = new Map<string, string>()
    for (const { id, data, deleted } of linked) {
      if (deleted || closed?.has(id) || typeof data?.['title'] !== 'string') continue
      const title = data['title'].trim()
      if (!title) continue
      titles.set(id, title)
      if (records.isOutside(data)) outside = true
    }
    return titles
  }
  const issueTitles = titlesOf(issues, closedIssues)
  const docTitles = titlesOf(docs, closedDocs)
  const titled = body.map((block): Block => {
    if (block.type !== 'issue' && block.type !== 'doc') return block
    const issue = block.type === 'issue'
    if ((issue ? closedIssues : closedDocs)?.has(block.ref)) return { type: 'p', id: block.id, text: issue ? PRIVATE_ISSUE : PRIVATE_DOCUMENT }
    const title = (issue ? issueTitles : docTitles).get(block.ref)
    return { type: 'p', id: block.id, text: issue && title ? `${block.ref} ${title}` : title || block.ref }
  })
  return { body: titled, outside }
}

export type ExportFor = (reader: Reader, documentId: string, options?: { nameProject?: boolean; sharedOnly?: boolean; version?: number | null; format?: 'pdf' | undefined; turn?: ConvertTurn }) => Promise<(ExportedFile & { outside: boolean }) | null>

const NOT_MADE = [503, 'file_not_made', 'The file could not be made. Try again.'] as const
const REFUSED: Readonly<Record<Exclude<ConvertReason, typeof NO_LETTERS | typeof DECK_OVER_LIMIT>, readonly [number, string, string]>> = {
  [OVER_LIMIT]: [422, 'document_too_large', 'This document is too large to download. Split it into two documents.'],
  [TIMEOUT]: [422, 'document_too_slow', 'It took too long to make this file. Try again. If it happens again, split the document in two.'],
  [BUSY]: [503, 'files_busy', 'Many files are being made right now. Try again in a minute.'],
  [LOST]: NOT_MADE,
  [FAILED]: NOT_MADE,
}

const DECK_TOO_LARGE = {
  pptx: 'This deck is too large to download as PowerPoint. Download it as PDF, or split it into two decks.',
  pdf: 'This deck is too large to download as PDF. Split it into two decks.',
} as const

const refusalOf = ({ reason, detail }: ConvertError, format: keyof typeof DECK_TOO_LARGE): HttpError => {
  if (reason === NO_LETTERS) return new HttpError(422, 'pdf_letters', `No PDF for ${detail}`)
  if (reason === DECK_OVER_LIMIT) return new HttpError(422, 'deck_too_large', DECK_TOO_LARGE[format])
  return new HttpError(...REFUSED[reason])
}

function savedAt(value: unknown, now: Date): string {
  const at = new Date(typeof value === 'string' ? value : NaN)
  return (Number.isNaN(at.getTime()) ? now : at).toISOString()
}

const NO_PLACE = new Set(['no_slot', 'stopped'])
const TOO_LARGE = new Set(['memory', 'over_message', 'over_text'])

function deckNotMade(error: unknown): ConvertError {
  const why = error instanceof DeckEngineError ? error.reason : 'other'
  return new ConvertError(NO_PLACE.has(why) ? BUSY : TOO_LARGE.has(why) ? DECK_OVER_LIMIT : LOST, `deck engine: ${why}`)
}

function picturesNotRead(error: unknown): unknown {
  if (!(error instanceof PicturesNotRead)) return error
  return error.cause === LEFT ? new ConvertError(BUSY, LEFT) : new ConvertError(LOST, `file store: ${String(error.cause).slice(0, 300)}`)
}

type Written = { kind: DocState['kind']; data: DocState['data']; title: string; body: DocumentBody }

export async function printed(reader: Reader, records: WorkspaceHandle, pictures: Pictures, doc: Written, { nameProject = false, sharedOnly = false, signal }: { nameProject?: boolean; sharedOnly?: boolean; signal?: AbortSignal | undefined } = {}) {
  const accountId = reader.workspace
  const titled = await withTitles(reader, records, doc.body, sharedOnly)
  const template = await exportTemplate(records, accountId, doc)
  const language = documentLanguage({ title: doc.title, body: doc.body, layout: template?.layout, fields: template?.fields })
  const body = await pictures.draw(accountId, titled.body, signal).catch((error: unknown) => { throw picturesNotRead(error) })
  return { document: { title: doc.title, language, project: nameProject ? await projectName(reader, records, doc.data['project']) : null, body, template }, outside: titled.outside }
}

export const readDesign = async (decks: DecksHandle, accountId: AccountId, version: DocumentVersion): Promise<DeckFile | null> =>
  version.design ?? (version.slides ? decks.fromSlides(accountId, `version:${accountId}:${version.document}:${version.n}:${version.at}`, { name: version.title, slides: version.slides }) : null)

export const designOf: typeof readDesign = (...of) => readDesign(...of).catch(() => null)

export function createExporter(store: Store, pictures: Pictures, records: WorkspaceHandle, decks: DecksHandle, clock: Clock, db: Queryable, log: Pick<Log, 'warn'>): ExportFor {
  return async (reader, documentId, { nameProject = false, sharedOnly = false, version = null, format, turn } = {}) => {
    const accountId = reader.workspace
    const open = async () => {
      const doc = await store.read(accountId, documentId)
      if (!doc || (sharedOnly && !await records.get(reader, DOCUMENTS_COLLECTION, documentId))) return null
      const kept = version === null ? null : await store.versions.one(db, accountId, documentId, version)
      const content = kept?.body ? { body: kept.body } : kept?.slides ? { slides: kept.slides } : 'design' in doc.content ? null : doc.content
      const outside = doc.outside || (version !== null && ((await store.versions.origin(db, accountId, documentId, version))?.outside !== false || (content !== null && (await store.outside(accountId, content)))))
      return { doc, kept, content, outside, title: kept?.title ?? doc.title, design: kept ? kept.design : 'design' in doc.content ? doc.content.design : undefined }
    }
    type Opened = NonNullable<Awaited<ReturnType<typeof open>>>

    const deck = async ({ title, outside }: Opened, design: NonNullable<Opened['design']>) => {
      const kind = format ?? 'pptx'
      const bytes = await decks.file(accountId, kind, design).catch((error: unknown) => { throw deckNotMade(error) })
      return { fileName: fileNameFor(title, 'Untitled deck', kind), contentType: DECK_TYPES[kind], bytes, outside }
    }

    const older = async (now: Opened) => {
      if (!('design' in now.doc.content) || !now.kept?.slides) return null
      try {
        const design = await readDesign(decks, accountId, now.kept).catch((error: unknown) => { throw deckNotMade(error) })
        return design && (await deck(now, design))
      } catch (error) {
        if (format) throw error
        log.warn('documents.older_deck_file', { accountId, documentId, reason: error instanceof ConvertError ? error.reason : 'other' })
        return null
      }
    }

    const converted = async ({ doc, kept, content, outside, title }: Opened, keepPlace: Parameters<typeof exportFile>[1]) => {
      if (!content) return null
      const at = clock.now().toISOString()
      if ('slides' in content) return format ? null : { ...(await exportFile({ op: 'pptx', title, slides: content.slides, at }, keepPlace)), outside }
      const { document, outside: linked } = await printed(reader, records, pictures, { kind: doc.kind, data: doc.data, title, body: content.body }, { nameProject, sharedOnly, signal: turn?.signal })
      const file = await exportFile(format ? { op: 'pdf', ...document, at: savedAt(kept?.at ?? doc.data['updatedAt'], clock.now()) } : { op: 'docx', ...document, at }, keepPlace)
      return { ...file, outside: outside || linked }
    }

    const needsTurn = async () => {
      const now = await open()
      if (!now) return null
      if (now.design) return deck(now, now.design)
      const file = await older(now)
      if (file) return file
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
      throw refusalOf(error, format ?? 'pptx')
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
