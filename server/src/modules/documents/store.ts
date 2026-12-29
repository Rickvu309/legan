import { randomUUID } from 'node:crypto'
import type { ProposedIssue, VersionChecks } from '../../../../shared/index.ts'
import { HttpError, whole, type AccountId, type Platform, type Queryable, type Row, type Tx } from '../../platform/index.ts'
import type { DeckFile } from '../decks/index.ts'
import type { FilesHandle } from '../files/index.ts'
import type { Reader, Origin, WorkspaceHandle, WorkspaceRecord } from '../workspace/index.ts'
import { parseDeck, parseDocumentBody, type DocumentBody, type Problem, type Slide } from './model.ts'
import { behindThen, type Behind } from './origins.ts'
import { checkPictures, type Pictures } from './pictures.ts'
import { SAVED_GROUP_MS, contentHash, createVersions, type DocumentKind, type DocumentVersion, type VersionContent, type VersionReason, type VersionSummary, type Versions } from './versions.ts'

export const DOCUMENTS_COLLECTION = 'documents'
export const AGENT = 'legan'

export type DocState = {
  id: string
  rev: number
  kind: DocumentKind
  title: string
  issue: string | null
  outside: boolean
  data: Record<string, unknown>
  content: VersionContent
}

export type SaveInput = { requestId: string; baseRev: number; title?: string | undefined; body?: unknown; slides?: unknown; newVersion?: boolean | undefined }

export type SaveResult =
  | { status: 'saved'; rev: number; version: VersionSummary }
  | { status: 'conflict'; rev: number; version: VersionSummary }

export type RestoreResult = { status: 'restored'; rev: number; version: VersionSummary }

function sameDocument<T extends SaveResult | RestoreResult>(answer: T, id: string): T {
  if (answer.version.document !== id) throw notFound()
  return answer
}

export type Commit = { status: 'applied'; rev: number; version: VersionSummary } | { status: 'conflict'; rev: number }

const str = (value: unknown): string => (typeof value === 'string' ? value : '')

export type WroteOutside = (accountId: AccountId, runId: string | null) => Promise<boolean>

export function docState(record: WorkspaceRecord | null): DocState | null {
  if (!record || record.deleted || !record.data) return null
  const data = record.data
  const kind: DocumentKind = data['kind'] === 'deck' ? 'deck' : 'document'
  const content: VersionContent = kind === 'deck' && data['design']
    ? { design: data['design'] as DeckFile }
    : kind === 'deck'
    ? { slides: Array.isArray(data['slides']) ? (data['slides'] as Slide[]) : [] }
    : { body: Array.isArray(data['body']) ? (data['body'] as DocumentBody) : [] }
  return {
    id: record.id,
    rev: record.rev,
    kind,
    title: str(data['title']).trim() || (kind === 'deck' ? 'Untitled deck' : 'Untitled'),
    issue: str(data['issue']) || null,
    outside: data['outside'] === true,
    data,
    content,
  }
}

export function contentFor(kind: DocumentKind, input: { body?: unknown; slides?: unknown }): { ok: true; content: VersionContent } | { ok: false; problems: Problem[] } {
  if (kind === 'deck') {
    if (input.body !== undefined || input.slides === undefined) throw new HttpError(400, 'wrong_kind', 'This is a deck. Send its slides.')
    const parsed = parseDeck({ slides: input.slides })
    return parsed.ok ? { ok: true, content: { slides: parsed.value.slides } } : parsed
  }
  if (input.slides !== undefined || input.body === undefined) throw new HttpError(400, 'wrong_kind', 'This is a document. Send its body.')
  const parsed = parseDocumentBody(input.body)
  return parsed.ok ? { ok: true, content: { body: parsed.value } } : parsed
}

async function remembered<T>(q: Queryable, accountId: AccountId, key: string): Promise<T | null> {
  const { rows } = await q.query<{ response: T } & Row>('select response from documents_requests where account_id = $1 and key = $2', [accountId, key])
  return rows[0]?.response ?? null
}

const isSame = (a: VersionContent, b: VersionContent): boolean => contentHash(a) === contentHash(b)
const hasPictures = (content: VersionContent): boolean => 'body' in content && content.body.some(block => block.type === 'picture')

const contentOf = (version: DocumentVersion | null): VersionContent =>
  version?.design ? { design: version.design } : version?.kind === 'deck' ? { slides: version.slides ?? [] } : { body: version?.body ?? [] }

const changed = (): HttpError => new HttpError(409, 'document_changed', 'The document changed just now. Try the restore again.')

export const notFound = (): HttpError => new HttpError(404, 'not_found', 'Nothing is here.')

export type Store = {
  versions: Versions
  read(accountId: AccountId, documentId: string, options?: { tx?: Tx }): Promise<DocState | null>
  outside: Pictures['outside']
  locked<T>(accountId: AccountId, lockKey: string, fn: (tx: Tx) => Promise<T>): Promise<T>
  remembered<T>(q: Queryable, accountId: AccountId, key: string): Promise<T | null>
  remember(tx: Tx, accountId: AccountId, key: string, response: unknown): Promise<void>
  commit(tx: Tx, accountId: AccountId, doc: DocState, next: VersionContent, how: { seen: DocState | null; origin: Origin; by: string; reason: VersionReason; run?: string | null; restoredFrom?: number | null; title?: string | undefined; kept?: boolean; unchecked?: boolean; checks?: VersionChecks | null; proposals?: ProposedIssue[] | null; outside?: boolean; behind?: string[] }): Promise<Commit>
  checkWriter(reader: Reader, id: string): Promise<void>
  writing<T>(reader: Reader, id: string, work: (tx: Tx) => Promise<T>): Promise<T>
  save(reader: Reader, documentId: string, input: SaveInput): Promise<SaveResult>
  restore(reader: Reader, documentId: string, n: number, requestId: string): Promise<RestoreResult>
}

export function createStore(platform: Platform, records: WorkspaceHandle, wroteOutside: WroteOutside, behind: Behind, pictures: Pictures, files: FilesHandle): Store {
  const { db, clock } = platform
  const versions = createVersions(records, () => clock.now())

  const read = async (accountId: AccountId, documentId: string, options?: { tx?: Tx }) => {
    const doc = docState(await records.get(accountId, DOCUMENTS_COLLECTION, documentId, options))
    return doc && !options?.tx && !doc.outside && (await pictures.outside(accountId, doc.content)) ? { ...doc, outside: true } : doc
  }

  const locked = <T>(accountId: AccountId, lockKey: string, fn: (tx: Tx) => Promise<T>) =>
    db.tx(async tx => {
      await tx.query(`select pg_advisory_xact_lock(hashtextextended('documents:' || $1 || ':' || $2, 0))`, [accountId, lockKey])
      return fn(tx)
    })

  const remember = async (tx: Tx, accountId: AccountId, key: string, response: unknown) => {
    await tx.query('insert into documents_requests (account_id, key, response, created_at) values ($1, $2, $3, $4)', [accountId, key, JSON.stringify(response), clock.now()])
  }

  const keepCurrent = async (tx: Tx, accountId: AccountId, doc: DocState, seen: DocState | null): Promise<{ n: number; kept: boolean; summary: VersionSummary } | null> => {
    const current = await versions.latest(tx, accountId, doc.id, { applied: true })
    if (current && (current.rev === doc.rev || (await versions.matches(tx, accountId, doc.id, current.n, { title: doc.title, content: doc.content })))) {
      const { openedAt: _openedAt, ...summary } = current
      return { n: current.n, kept: current.kept, summary }
    }
    const isAsked = !doc.outside && hasPictures(doc.content)
    if (isAsked && !(seen && isSame(seen.content, doc.content))) return null
    const outside = doc.outside || (isAsked && seen?.outside === true)
    const by = str(doc.data['updatedBy']) || null
    const summary = await versions.add(tx, accountId, doc.id, { kind: doc.kind, reason: 'saved', by, rev: doc.rev, title: doc.title, content: doc.content, outside })
    return { n: summary.n, kept: false, summary }
  }

  const commit: Store['commit'] = async (tx, accountId, doc, next, how) => {
    const current = await keepCurrent(tx, accountId, doc, how.seen)
    if (!current) return { status: 'conflict', rev: doc.rev }
    if (how.reason === 'saved' && (doc.outside || !how.outside) && (await versions.matches(tx, accountId, doc.id, current.n, { title: how.title ?? doc.title, content: next }))) {
      const version = how.kept && !current.kept ? await versions.keep(tx, accountId, doc.id, current.n) : current.summary
      return { status: 'applied', rev: doc.rev, version }
    }
    const latest = await versions.latest(tx, accountId, doc.id)
    const at = clock.now()
    const [result] = await records.mutate(accountId, how.origin, [{
      mutationId: `documents:${randomUUID()}`,
      collection: DOCUMENTS_COLLECTION,
      id: doc.id,
      op: 'patch',
      baseRev: doc.rev,
      data: { ...next, ...(how.outside && { outside: true }), ...(how.behind?.length && { copiedFor: how.behind }), ...(how.title === undefined ? {} : { title: how.title }), updatedAt: at.toISOString(), updatedBy: how.by },
    }], { tx })
    if (!result || result.status === 'duplicate') throw new Error('A document save was not applied once.')
    if (result.status === 'conflict') return { status: 'conflict', rev: result.record?.rev ?? doc.rev }
    if (result.status === 'refused') {
      if (result.reason === 'too_large') throw new HttpError(413, 'too_large', 'This document is too large to save. Split it into two documents.')
      if (result.reason === 'deleted' || result.reason === 'not_found') throw notFound()
      throw new HttpError(400, result.reason, result.message)
    }
    const rev = result.record.rev
    const title = how.title ?? doc.title
    const kept = how.kept ?? false
    const version = { kind: doc.kind, reason: how.reason, by: how.by, run: how.run ?? null, restoredFrom: how.restoredFrom ?? null, rev, title, content: next, kept, unchecked: how.unchecked ?? false, checks: how.checks ?? null, proposals: how.proposals ?? null, outside: doc.outside || how.outside === true }
    const grouped = latest !== null && !kept && !latest.kept && how.reason === 'saved' && latest.reason === 'saved' && latest.by === how.by && latest.n === current.n
      && at.getTime() - latest.openedAt.getTime() < SAVED_GROUP_MS
    const written = grouped ? await versions.replace(tx, accountId, doc.id, latest.n, version) : await versions.add(tx, accountId, doc.id, version)
    return { status: 'applied', rev, version: written }
  }

  const requireWriter = async (tx: Tx, reader: Reader, id: string, phase: 'check' | 'write') => {
    const role = await records.documentWriter(tx, reader, id, phase)
    if (!role) throw notFound()
    if (role === 'Can view') throw new HttpError(403, 'forbidden', 'You can only view this document.')
  }

  const checkWriter: Store['checkWriter'] = (reader, id) => db.tx(async tx => {
    await tx.query('set transaction isolation level repeatable read, read only')
    await requireWriter(tx, reader, id, 'check')
  })

  const writing: Store['writing'] = (reader, id, work) => locked(reader.workspace, id, async tx => {
    await requireWriter(tx, reader, id, 'write')
    return work(tx)
  })

  const save: Store['save'] = async (reader, documentId, input) => {
    const { workspace: accountId, person: by } = reader
    const key = `save:${records.replayKey(reader, input.requestId)}`
    const first = await remembered<SaveResult>(db, accountId, key)
    if (first) return sameDocument(first, documentId)
    const before = await read(accountId, documentId)
    if (!before) throw notFound()
    const titleOnly = 'design' in before.content && input.body === undefined && input.slides === undefined
    const checked = titleOnly ? { ok: true as const, content: before.content } : contentFor(before.kind, input)
    if (!checked.ok) throw new HttpError(400, 'invalid_content', checked.problems.map(p => p.message).join('; '))
    if (hasPictures(checked.content)) await db.tx(tx => checkPictures(tx, files, reader, checked.content, before.content))
    const { content, outside } = await pictures.settle(accountId, checked.content, before.content)
    return writing(reader, documentId, async tx => {
      const again = await remembered<SaveResult>(tx, accountId, key)
      if (again) return sameDocument(again, documentId)
      const doc = await read(accountId, documentId, { tx })
      if (!doc || doc.kind !== before.kind) throw notFound()
      await checkPictures(tx, files, reader, content, doc.content)
      const title = records.fittedTitle(whole(input.title ?? '').trim(), doc.title).trim() || undefined
      const stale = async (rev: number): Promise<SaveResult> => {
        const version = await versions.add(tx, accountId, documentId, { kind: doc.kind, reason: 'conflict', by, rev: input.baseRev, title: title ?? doc.title, content, outside: doc.outside || outside })
        return { status: 'conflict', rev, version }
      }
      let result: SaveResult
      if (input.baseRev !== doc.rev) result = await stale(doc.rev)
      else {
        const done = await commit(tx, accountId, doc, content, { seen: before, origin: 'browser', by, reason: 'saved', title, kept: input.newVersion === true, outside })
        result = done.status === 'applied' ? { status: 'saved', rev: done.rev, version: done.version } : await stale(done.rev)
      }
      await remember(tx, accountId, key, result)
      return result
    })
  }

  const restore: Store['restore'] = async (reader, documentId, n, requestId) => {
    const { workspace: accountId, person: by } = reader
    const key = `restore:${records.replayKey(reader, requestId)}`
    const first = await remembered<RestoreResult>(db, accountId, key)
    if (first) return sameDocument(first, documentId)
    const origin = await versions.origin(db, accountId, documentId, n)
    const written = origin ? (origin.outside ?? (await wroteOutside(accountId, origin.run))) : false
    const made = await behind(accountId, origin?.run ?? null)
    const wanted = contentOf(await versions.one(db, accountId, documentId, n))
    const before = await read(accountId, documentId)
    const { content, outside: shown } = await pictures.settle(accountId, wanted, wanted)
    return writing(reader, documentId, async tx => {
      const again = await remembered<RestoreResult>(tx, accountId, key)
      if (again) return sameDocument(again, documentId)
      const doc = await read(accountId, documentId, { tx })
      const chosen = doc && (await versions.one(tx, accountId, documentId, n))
      if (!doc || !chosen || chosen.kind !== doc.kind) throw notFound()
      if (!isSame(contentOf(chosen), wanted)) throw changed()
      const done = await commit(tx, accountId, doc, content, { seen: before, origin: 'browser', by, reason: 'restore', restoredFrom: n, unchecked: chosen.unchecked, outside: written || shown, behind: [...made, ...(await behindThen(records, accountId, documentId, chosen.rev, tx))] })
      if (done.status === 'conflict') throw changed()
      const result: RestoreResult = { status: 'restored', rev: done.rev, version: done.version }
      await remember(tx, accountId, key, result)
      return result
    })
  }

  return { versions, checkWriter, writing, read, outside: pictures.outside, locked, remembered, remember, commit, save, restore }
}
