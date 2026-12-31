import { createHash, randomUUID } from 'node:crypto'
import type { AgentSignature, ProposedIssue, VersionChecks } from '../../../../shared/index.ts'
import { whole, type AccountId, type Queryable, type Row, type Tx } from '../../platform/index.ts'
import type { DeckFile } from '../decks/index.ts'
import type { WorkspaceHandle } from '../workspace/index.ts'
import type { DocumentBody, Slide } from './model.ts'

export const VERSIONS_COLLECTION = 'documentVersions'
export const PROPOSAL_SOURCE = { origin: 'server:documents', mutation: 'documents:proposal:', activity: 'act-proposal-', versions: VERSIONS_COLLECTION } as const
export const SAVED_GROUP_MS: number = 10 * 60_000

export type DocumentKind = 'document' | 'deck'
export type VersionReason = 'saved' | 'conflict' | 'agent' | 'agent_not_applied' | 'restore'
export type VersionContent = { body: DocumentBody } | { slides: Slide[] } | { design: DeckFile }

export type VersionSummary = {
  document: string
  n: number
  kind: DocumentKind
  reason: VersionReason
  by: string | null
  agent?: AgentSignature
  run: string | null
  restoredFrom: number | null
  rev: number | null
  applied: boolean
  kept: boolean
  why: string | null
  unchecked: boolean
  checks: VersionChecks | null
  proposals: ProposedIssue[] | null
  title: string
  bytes: number
  at: string
}

export type DocumentVersion = VersionSummary & { body?: DocumentBody; slides?: Slide[]; design?: DeckFile }

export type NewVersion = {
  kind: DocumentKind
  reason: VersionReason
  by: string | null
  agent?: AgentSignature
  run?: string | null
  restoredFrom?: number | null
  rev: number | null
  title: string
  content: VersionContent
  kept?: boolean
  why?: string | null
  unchecked?: boolean
  checks?: VersionChecks | null
  proposals?: ProposedIssue[] | null
  outside: boolean
  usedWeb?: boolean | null
}

type VersionRow = {
  document_id: string
  n: number
  kind: DocumentKind
  reason: VersionReason
  by: string | null
  agent: AgentSignature | null
  run_id: string | null
  restored_from: number | null
  doc_rev: string | null
  why: string | null
  unchecked: boolean
  checks: VersionChecks | null
  proposals: ProposedIssue[] | null
  title: string
  bytes: number
  kept: boolean
  opened_at: Date
  at: Date
  used_web?: boolean | null
  content?: VersionContent
}

const SUMMARY = 'document_id, n, kind, reason, by, agent, run_id, restored_from, doc_rev, why, unchecked, checks, proposals, title, bytes, kept, opened_at, at'

export const strongerMark = (one: boolean | null, other: boolean | null): boolean | null => (one || other ? true : one === null || other === null ? null : false)

const APPLIED = "reason not in ('conflict', 'agent_not_applied')"
const NOT_APPLIED: ReadonlySet<VersionReason> = new Set(['conflict', 'agent_not_applied'])

function summary(row: VersionRow): VersionSummary {
  return {
    document: row.document_id,
    n: row.n,
    kind: row.kind,
    reason: row.reason,
    by: row.by,
    ...(row.agent && { agent: row.agent }),
    run: row.run_id,
    restoredFrom: row.restored_from,
    rev: row.doc_rev === null ? null : Number(row.doc_rev),
    applied: !NOT_APPLIED.has(row.reason),
    kept: row.kept,
    why: row.why,
    unchecked: row.unchecked,
    checks: row.checks,
    proposals: row.proposals,
    title: row.title,
    bytes: row.bytes,
    at: row.at.toISOString(),
  }
}

export const versionRecordId = (documentId: string, n: number): string =>
  `ver_${createHash('sha256').update(documentId).digest('hex').slice(0, 24)}_${n}`

function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value)
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`
  const obj = value as Record<string, unknown>
  const keys = Object.keys(obj).filter(key => obj[key] !== undefined).toSorted()
  return `{${keys.map(key => `${JSON.stringify(key)}:${canonicalJson(obj[key])}`).join(',')}}`
}

export const contentHash = (content: VersionContent): string => createHash('sha256').update(canonicalJson(whole(content))).digest('hex')

export type Versions = {
  latest(q: Queryable, accountId: AccountId, documentId: string, options?: { applied?: boolean; upTo?: number | null }): Promise<(VersionSummary & { openedAt: Date; usedWeb: boolean | null }) | null>
  add(tx: Tx, accountId: AccountId, documentId: string, version: NewVersion): Promise<VersionSummary>
  replace(tx: Tx, accountId: AccountId, documentId: string, n: number, version: NewVersion): Promise<VersionSummary>
  matches(q: Queryable, accountId: AccountId, documentId: string, n: number, state: { title: string; content: VersionContent }): Promise<boolean>
  keep(tx: Tx, accountId: AccountId, documentId: string, n: number): Promise<VersionSummary>
  proposals(q: Queryable, accountId: AccountId, documentId: string, n: number): Promise<ProposedIssue[] | null>
  decide(tx: Tx, accountId: AccountId, documentId: string, n: number, proposals: ProposedIssue[]): Promise<void>
  list(q: Queryable, accountId: AccountId, documentId: string): Promise<VersionSummary[]>
  one(q: Queryable, accountId: AccountId, documentId: string, n: number): Promise<DocumentVersion | null>
  origin(q: Queryable, accountId: AccountId, documentId: string, n: number): Promise<{ run: string | null; outside: boolean | null; usedWeb: boolean | null; rev: number | null } | null>
  unjudged(q: Queryable, accountId: AccountId, documentIds: readonly string[]): Promise<string[]>
  webBehind(q: Queryable, accountId: AccountId, documents: ReadonlyMap<string, number>, issues: readonly string[]): Promise<boolean>
  usedWeb(q: Queryable, accountId: AccountId, documentIds: readonly string[]): Promise<ReadonlyMap<string, boolean | null>>
}

export function createVersions(records: WorkspaceHandle, now: () => Date): Versions {
  const mirror = async (tx: Tx, accountId: AccountId, version: VersionSummary) => {
    const { document, ...rest } = version
    await records.mutate(accountId, 'server:documents', [{
      mutationId: `documents:${randomUUID()}`,
      collection: VERSIONS_COLLECTION,
      id: versionRecordId(document, version.n),
      op: 'put',
      data: { document, ...rest },
    }], { tx })
  }

  const write = async (tx: Tx, accountId: AccountId, documentId: string, n: number | null, sent: NewVersion) => {
    const version = whole(sent)
    const content = JSON.stringify(version.content)
    const sha256 = contentHash(version.content)
    const at = now()
    const params = [accountId, documentId, version.kind, version.reason, version.by, version.run ?? null, version.restoredFrom ?? null, version.rev, version.title, content, Buffer.byteLength(content), at, version.kept ?? false, sha256, version.why ?? null, version.unchecked ?? false, version.checks ? JSON.stringify(version.checks) : null, version.outside, version.proposals ? JSON.stringify(version.proposals) : null, version.usedWeb ?? null, version.agent ? JSON.stringify(version.agent) : null]
    const { rows } = n === null
      ? await tx.query<VersionRow & Row>(
        `insert into documents_versions (account_id, document_id, n, kind, reason, by, run_id, restored_from, doc_rev, title, content, bytes, opened_at, at, kept, content_sha256, why, unchecked, checks, outside, proposals, used_web, agent)
         values ($1, $2, coalesce((select max(n) from documents_versions where account_id = $1 and document_id = $2), 0) + 1, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21)
         returning ${SUMMARY}`, params)
      : await tx.query<VersionRow & Row>(
        `update documents_versions set kind = $3, reason = $4, by = $5, run_id = $6, restored_from = $7, doc_rev = $8, title = $9, content = $10, bytes = $11, at = $12, kept = $13, content_sha256 = $14, why = $15, unchecked = $16, checks = $17, outside = $18, proposals = $19, used_web = $20, agent = $21
         where account_id = $1 and document_id = $2 and n = $22
         returning ${SUMMARY}`, [...params, n])
    const row = rows[0]
    if (!row) throw new Error('A document version was not written.')
    const written = summary(row)
    await mirror(tx, accountId, written)
    return written
  }

  return {
    async latest(q, accountId, documentId, options = {}) {
      const applied = options.applied ? `and ${APPLIED}` : ''
      const { rows } = await q.query<VersionRow & Row>(
        `select ${SUMMARY}, used_web from documents_versions where account_id = $1 and document_id = $2 ${applied} and ($3::bigint is null or doc_rev <= $3) order by n desc limit 1`,
        [accountId, documentId, options.upTo ?? null],
      )
      return rows[0] ? { ...summary(rows[0]), openedAt: rows[0].opened_at, usedWeb: rows[0].used_web ?? null } : null
    },
    add: (tx, accountId, documentId, version) => write(tx, accountId, documentId, null, version),
    replace: (tx, accountId, documentId, n, version) => write(tx, accountId, documentId, n, version),
    async matches(q, accountId, documentId, n, state) {
      const { rows } = await q.query<{ title: string; content_sha256: string | null } & Row>(
        'select title, content_sha256 from documents_versions where account_id = $1 and document_id = $2 and n = $3',
        [accountId, documentId, n],
      )
      const row = rows[0]
      if (!row || row.title !== whole(state.title)) return false
      if (row.content_sha256 !== null) return row.content_sha256 === contentHash(state.content)
      const fallback = await q.query<{ n: number } & Row>(
        'select n from documents_versions where account_id = $1 and document_id = $2 and n = $3 and content = $4::jsonb',
        [accountId, documentId, n, JSON.stringify(whole(state.content))],
      )
      return fallback.rows.length > 0
    },
    async keep(tx, accountId, documentId, n) {
      const { rows } = await tx.query<VersionRow & Row>(
        `update documents_versions set kept = true where account_id = $1 and document_id = $2 and n = $3 returning ${SUMMARY}`,
        [accountId, documentId, n],
      )
      const row = rows[0]
      if (!row) throw new Error('A document version was not kept.')
      const kept = summary(row)
      await mirror(tx, accountId, kept)
      return kept
    },
    async proposals(q, accountId, documentId, n) {
      const { rows } = await q.query<Pick<VersionRow, 'proposals'> & Row>('select proposals from documents_versions where account_id = $1 and document_id = $2 and n = $3', [accountId, documentId, n])
      return rows[0]?.proposals ?? null
    },
    async decide(tx, accountId, documentId, n, proposals) {
      const { rows } = await tx.query<VersionRow & Row>(
        `update documents_versions set proposals = $4 where account_id = $1 and document_id = $2 and n = $3 returning ${SUMMARY}`,
        [accountId, documentId, n, JSON.stringify(proposals)],
      )
      const row = rows[0]
      if (!row) throw new Error('A proposal was not decided.')
      await mirror(tx, accountId, summary(row))
    },
    async list(q, accountId, documentId) {
      const { rows } = await q.query<VersionRow & Row>(
        `select ${SUMMARY} from documents_versions where account_id = $1 and document_id = $2 order by n desc`,
        [accountId, documentId],
      )
      return rows.map(summary)
    },
    async one(q, accountId, documentId, n) {
      const { rows } = await q.query<VersionRow & Row>(
        `select ${SUMMARY}, content from documents_versions where account_id = $1 and document_id = $2 and n = $3`,
        [accountId, documentId, n],
      )
      const row = rows[0]
      return row ? { ...summary(row), ...row.content } : null
    },
    async origin(q, accountId, documentId, n) {
      const { rows } = await q.query<{ run: string | null; outside: boolean | null; used_web: boolean | null; rev: string | null } & Row>(
        'select run_id as run, outside, used_web, doc_rev as rev from documents_versions where account_id = $1 and document_id = $2 and n = $3',
        [accountId, documentId, n],
      )
      const row = rows[0]
      return row ? { run: row.run, outside: row.outside, usedWeb: row.used_web, rev: row.rev === null ? null : Number(row.rev) } : null
    },
    async unjudged(q, accountId, documentIds) {
      const { rows } = await q.query<{ id: string }>('select distinct document_id as id from documents_versions where account_id = $1 and document_id = any($2) and outside is null', [accountId, documentIds])
      return rows.map(row => row.id)
    },
    async webBehind(q, accountId, documents, issues) {
      const proposals = await records.proposalVersions(accountId, issues, PROPOSAL_SOURCE, { tx: q })
      if (!documents.size && !proposals.length) return false
      const { rows } = await q.query<{ marked: boolean }>(
        `with proposals as (
           select p.document, p.live, v.n, v.used_web from jsonb_to_recordset($4::jsonb) as p(document text, n int, live boolean)
           left join documents_versions v on v.account_id = $1 and v.document_id = p.document and v.n = p.n
         ), sources as (
           select * from unnest($2::text[], $3::bigint[]) as d(id, rev)
           union all select document, null from proposals where n is null and live
         )
         select exists(select 1 from proposals where used_web) or exists(
           select 1 from documents_versions v join sources s on v.document_id = s.id
           where v.account_id = $1 and (s.rev is null or v.doc_rev <= s.rev) and v.used_web and ${APPLIED}) as marked`,
        [accountId, [...documents.keys()], [...documents.values()], JSON.stringify(proposals)],
      )
      return rows[0]?.marked === true
    },
    async usedWeb(q, accountId, documentIds) {
      const { rows } = await q.query<{ id: string; used_web: boolean | null }>(
        `select document_id as id, case when bool_or(used_web) then true when bool_and(used_web is not null) then false end as used_web
         from documents_versions where account_id = $1 and document_id = any($2) and ${APPLIED} group by document_id`,
        [accountId, documentIds],
      )
      const known = new Map(rows.map(row => [row.id, row.used_web]))
      return new Map(documentIds.map(id => [id, known.get(id) ?? null]))
    },
  }
}
