import { randomUUID } from 'node:crypto'
import type { Doc, ProposedIssue, VersionChecks } from '../../../../shared/index.ts'
import { HttpError, whole, type AccountId, type Platform, type Queryable, type Row, type Tx } from '../../platform/index.ts'
import type { DeckFile } from '../decks/index.ts'
import type { Origin, WorkspaceHandle, WorkspaceRecord } from '../workspace/index.ts'
import { parseDeck, parseDocumentBody, type DocumentBody, type Problem, type Slide } from './model.ts'
import { behindThen, type Behind } from './origins.ts'
import type { Pictures } from './pictures.ts'
import { SAVED_GROUP_MS, contentHash, createVersions, strongerMark, type DocumentKind, type DocumentVersion, type VersionContent, type VersionReason, type VersionSummary, type Versions } from './versions.ts'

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

export type Commit = { status: 'applied'; rev: number; version: VersionSummary } | { status: 'conflict'; rev: number }

const str = (value: unknown): string => (typeof value === 'string' ? value : '')

export type DesignOf = (accountId: AccountId, version: DocumentVersion) => Promise<DeckFile | null>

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
  commit(tx: Tx, accountId: AccountId, doc: DocState, next: VersionContent, how: { seen: DocState | null; origin: Origin; by: string; reason: VersionReason; run?: string | null; restoredFrom?: number | null; title?: string | undefined; kept?: boolean; unchecked?: boolean; checks?: VersionChecks | null; proposals?: ProposedIssue[] | null; outside?: boolean; usedWeb?: boolean | null; behind?: string[] }): Promise<Commit>
  save(accountId: AccountId, documentId: string, by: string, input: SaveInput): Promise<SaveResult>
  restore(accountId: AccountId, documentId: string, n: number, by: string, requestId: string, keepTitle?: boolean, rev?: number): Promise<RestoreResult>
  allowWeb(accountId: AccountId, documentId: string, answer: { requestId: string; allowed: boolean; seen: number }): Promise<void>
}

export function createStore(platform: Platform, records: WorkspaceHandle, wroteOutside: WroteOutside, behind: Behind, pictures: Pictures, designOf: DesignOf): Store {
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

  const keepCurrent = async (tx: Tx, accountId: AccountId, doc: DocState, seen: DocState | null): Promise<{ n: number; kept: boolean; usedWeb: boolean | null; summary: VersionSummary } | null> => {
    const current = await versions.latest(tx, accountId, doc.id, { applied: true })
    if (current && (current.rev === doc.rev || (await versions.matches(tx, accountId, doc.id, current.n, { title: doc.title, content: doc.content })))) {
      const { openedAt: _openedAt, usedWeb, ...summary } = current
      return { n: current.n, kept: current.kept, usedWeb, summary }
    }
    const isAsked = !doc.outside && hasPictures(doc.content)
    if (isAsked && !(seen && isSame(seen.content, doc.content))) return null
    const outside = doc.outside || (isAsked && seen?.outside === true)
    const by = str(doc.data['updatedBy']) || null
    const usedWeb = current?.usedWeb ?? null
    const summary = await versions.add(tx, accountId, doc.id, { kind: doc.kind, reason: 'saved', by, rev: doc.rev, title: doc.title, content: doc.content, outside, usedWeb })
    return { n: summary.n, kept: false, usedWeb, summary }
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
    const web = doc.data['web'] as Doc['web']
    const endsWeb = !!web && (web.by !== how.by || (how.outside === true && (how.reason !== 'saved' || !doc.outside)))
    const [ended] = endsWeb ? await records.mutate(accountId, 'server:documents', [{ mutationId: `documents:${randomUUID()}`, collection: DOCUMENTS_COLLECTION, id: doc.id, op: 'patch', baseRev: doc.rev, data: { web: null } }], { tx }) : []
    const [result] = await records.mutate(accountId, how.origin, [{
      mutationId: `documents:${randomUUID()}`,
      collection: DOCUMENTS_COLLECTION,
      id: doc.id,
      op: 'patch',
      baseRev: ended?.status === 'applied' ? ended.record.rev : doc.rev,
      data: { ...next, ...(how.reason === 'restore' && 'slides' in next && 'design' in doc.content && { design: undefined }), ...(how.outside && { outside: true }), ...(how.behind?.length && { copiedFor: how.behind }), ...(how.title === undefined ? {} : { title: how.title }), updatedAt: at.toISOString(), updatedBy: how.by },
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
    const sent = how.usedWeb ?? null
    const usedWeb = how.reason === 'restore' ? sent : how.reason === 'agent' ? strongerMark(current.usedWeb, sent) : current.usedWeb
    const version = { kind: doc.kind, reason: how.reason, by: how.by, run: how.run ?? null, restoredFrom: how.restoredFrom ?? null, rev, title, content: next, kept, unchecked: how.unchecked ?? false, checks: how.checks ?? null, proposals: how.proposals ?? null, outside: doc.outside || how.outside === true, usedWeb }
    const grouped = latest !== null && !kept && !latest.kept && how.reason === 'saved' && latest.reason === 'saved' && latest.by === how.by && latest.n === current.n
      && at.getTime() - latest.openedAt.getTime() < SAVED_GROUP_MS
    const written = grouped ? await versions.replace(tx, accountId, doc.id, latest.n, version) : await versions.add(tx, accountId, doc.id, version)
    return { status: 'applied', rev, version: written }
  }

  const save: Store['save'] = async (accountId, documentId, by, input) => {
    const key = `save:${input.requestId}`
    const first = await remembered<SaveResult>(db, accountId, key)
    if (first) return first
    const before = await read(accountId, documentId)
    if (!before) throw notFound()
    const titleOnly = 'design' in before.content && input.body === undefined && input.slides === undefined
    const checked = titleOnly ? { ok: true as const, content: before.content } : contentFor(before.kind, input)
    if (!checked.ok) throw new HttpError(400, 'invalid_content', checked.problems.map(p => p.message).join('; '))
    const { content, outside } = await pictures.settle(accountId, checked.content, before.content)
    return locked(accountId, documentId, async tx => {
      const again = await remembered<SaveResult>(tx, accountId, key)
      if (again) return again
      const doc = await read(accountId, documentId, { tx })
      if (!doc || doc.kind !== before.kind) throw notFound()
      const title = records.fittedTitle(whole(input.title ?? '').trim(), doc.title).trim() || undefined
      const stale = async (rev: number): Promise<SaveResult> => {
        const from = await versions.latest(tx, accountId, documentId, { applied: true, upTo: input.baseRev })
        const version = await versions.add(tx, accountId, documentId, { kind: doc.kind, reason: 'conflict', by, rev: input.baseRev, title: title ?? doc.title, content, outside: doc.outside || outside, usedWeb: from?.usedWeb ?? null })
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

  const restore: Store['restore'] = async (accountId, documentId, n, by, requestId, keepTitle, rev) => {
    const key = `restore:${requestId}`
    const first = await remembered<RestoreResult>(db, accountId, key)
    if (first) return first
    const origin = await versions.origin(db, accountId, documentId, n)
    const written = origin ? (origin.outside ?? (await wroteOutside(accountId, origin.run))) : false
    const made = await behind(accountId, origin?.run ?? null)
    const old = await versions.one(db, accountId, documentId, n)
    const wanted = contentOf(old)
    const before = await read(accountId, documentId)
    const converting = old?.slides && before && 'design' in before.content ? before : null
    const design = old && converting && (await designOf(accountId, old))
    const { content, outside: shown } = await pictures.settle(accountId, design ? { design } : wanted, wanted)
    return locked(accountId, documentId, async tx => {
      const again = await remembered<RestoreResult>(tx, accountId, key)
      if (again) return again
      const doc = await read(accountId, documentId, { tx })
      const chosen = doc && (await versions.one(tx, accountId, documentId, n))
      if (!doc || !chosen || chosen.kind !== doc.kind) throw notFound()
      if ((rev !== undefined && chosen.rev !== rev) || !isSame(contentOf(chosen), wanted)) throw changed()
      if (converting && (doc.title !== converting.title || !isSame(doc.content, converting.content))) throw changed()
      const title = keepTitle ? undefined : records.fittedTitle(whole(chosen.title ?? '').trim(), doc.title).trim() || undefined
      const done = await commit(tx, accountId, doc, content, { seen: before, origin: 'browser', by, reason: 'restore', title, restoredFrom: n, unchecked: chosen.unchecked, outside: written || shown, usedWeb: origin?.usedWeb ?? null, behind: [...made, ...(await behindThen(records, accountId, documentId, chosen.rev, tx))] })
      if (done.status === 'conflict') throw changed()
      const result: RestoreResult = { status: 'restored', rev: done.rev, version: done.version }
      await remember(tx, accountId, key, result)
      return result
    })
  }

  const allowWeb: Store['allowWeb'] = (accountId, documentId, { requestId, allowed, seen }) =>
    locked(accountId, documentId, async tx => {
      const doc = await read(accountId, documentId, { tx })
      if (!doc) throw notFound()
      if (allowed && !doc.outside) throw new HttpError(409, 'not_outside', 'Legan can already use the web for this document.')
      if (allowed && doc.issue) throw new HttpError(409, 'issue_decides', 'Allow the web on the issue of this document.')
      if (allowed && (await versions.list(tx, accountId, documentId)).some(version => version.n > seen && version.applied && version.reason !== 'saved')) {
        throw new HttpError(409, 'document_changed', 'This document has newer text. Read it, then allow the web again.')
      }
      const web = allowed ? { by: accountId, at: clock.now().toISOString() } : null
      const [result] = await records.mutate(accountId, 'server:documents', [{ mutationId: `documents:web:${requestId}`, collection: DOCUMENTS_COLLECTION, id: documentId, op: 'patch', data: { web } }], { tx })
      if (result?.status === 'refused') throw new HttpError(409, result.reason, result.message)
    })

  return { versions, read, outside: pictures.outside, locked, remembered, remember, commit, save, restore, allowWeb }
}
