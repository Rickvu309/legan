import { createHash } from 'node:crypto'
import type { AccountId, Platform, RunId } from '../../platform/index.ts'
import type { FilesHandle } from '../files/index.ts'
import type { RunFile, RunsHandle } from '../runs/index.ts'
import type { WorkspaceHandle } from '../workspace/index.ts'
import { FILE_FOR, REFERENCE_FOLDER, startOf, startedAfter } from './agent.ts'
import { ConvertError, writeReports, type ConvertTurn } from './convert.ts'
import { deckToJson } from './deckJson.ts'
import { OVER_LIMIT, TIMEOUT } from './files.ts'
import { DOCUMENTS_COLLECTION, type WroteOutside } from './store.ts'
import type { DocumentBody, Slide } from './model.ts'
import type { DocumentKind, VersionContent } from './versions.ts'

export const JUDGE_EVERY_MS = 10_000

const VERSION_CHUNK = 24

const HOLDS = `(v.reason not in ('conflict', 'agent_not_applied')
  or exists (select 1 from documents_versions r where r.account_id = v.account_id and r.document_id = v.document_id and r.restored_from = v.n))`

const sha256 = (text: string): string => createHash('sha256').update(text).digest('hex')

async function reportHashes(bodies: readonly DocumentBody[], turn: ConvertTurn): Promise<string[]> {
  try {
    return (await writeReports(bodies, turn)).map(sha256)
  } catch (error) {
    if (bodies.length <= 1 || !(error instanceof ConvertError) || (error.reason !== OVER_LIMIT && error.reason !== TIMEOUT)) throw error
    const middle = Math.floor(bodies.length / 2)
    const first = await reportHashes(bodies.slice(0, middle), turn)
    const second = await reportHashes(bodies.slice(middle), turn)
    return first.concat(second)
  }
}

type Handed = { document_id: string; kind: DocumentKind; file_id: string | null }
type CandidateRow = { document_id: string; n: number; run_id: string | null; content_sha256: string | null }
type ContentRow = { document_id: string; n: number; content_sha256: string | null; content: VersionContent }

const versionKey = (documentId: string, n: number): string => `${documentId}\0${n}`

export function judgeOf({ db }: Pick<Platform, 'db'>, records: Pick<WorkspaceHandle, 'get' | 'isOutside'>, stored: Pick<FilesHandle, 'meta'>, runs: Pick<RunsHandle, 'wroteOutside'>, line: ConvertTurn['line'] = 'downloads'): WroteOutside {
  const matchVersions = async (accountId: AccountId, runId: string, documentId: string | null, wantedHashes: readonly string[]): Promise<Map<string, Set<string>>> => {
    const found = new Map<string, Set<string>>(wantedHashes.map(hash => [hash, new Set<string>()]))
    if (!wantedHashes.length) return found
    const { rows } = await db.query<CandidateRow>(
      `select document_id, n, run_id, content_sha256 from documents_versions
       where account_id = $1 and case when $2::text is null then at < $3 else document_id = $2 end and reason not in ('conflict', 'agent_not_applied') and not (content ? 'design') order by document_id, n desc`,
      [accountId, documentId, startOf(runId)],
    )
    const eligible = rows.filter(row => row.run_id === null || startedAfter(runId, row.run_id))
    const wanted = new Set(wantedHashes)
    const byContentHash = new Map<string, string>()
    const allFoundFor = (id: string): boolean => {
      for (const set of found.values()) if (!set.has(id)) return false
      return true
    }
    const record = (id: string, textHash: string | null): void => {
      if (textHash && wanted.has(textHash)) found.get(textHash)!.add(id)
    }

    let cursor = 0
    while (cursor < eligible.length) {
      const batch: CandidateRow[] = []
      const toFetch: CandidateRow[] = []
      const fetchShas = new Set<string>()
      while (cursor < eligible.length && toFetch.length < VERSION_CHUNK) {
        const row = eligible[cursor++]!
        if (allFoundFor(row.document_id)) continue
        if (row.content_sha256 !== null && byContentHash.has(row.content_sha256)) {
          record(row.document_id, byContentHash.get(row.content_sha256)!)
          continue
        }
        batch.push(row)
        if (row.content_sha256 !== null) {
          if (fetchShas.has(row.content_sha256)) continue
          fetchShas.add(row.content_sha256)
        }
        toFetch.push(row)
      }
      if (!toFetch.length) continue
      const { rows: loaded } = await db.query<ContentRow>(
        `select v.document_id, v.n, v.content_sha256, v.content
         from documents_versions v
         join unnest($2::text[], $3::int[]) as pick(document_id, n)
           on v.document_id = pick.document_id and v.n = pick.n
         where v.account_id = $1 and ($4::text is not null or v.at < $5)`,
        [accountId, toFetch.map(r => r.document_id), toFetch.map(r => r.n), documentId, startOf(runId)],
      )
      const computedByKey = new Map<string, string | null>(toFetch.map(row => [versionKey(row.document_id, row.n), null]))
      const remember = (row: ContentRow, hash: string): void => {
        computedByKey.set(versionKey(row.document_id, row.n), hash)
        if (row.content_sha256 !== null) byContentHash.set(row.content_sha256, hash)
      }
      const bodyRows: ContentRow[] = []
      const bodies: DocumentBody[] = []
      for (const row of loaded) {
        const { content } = row
        if ('design' in content) continue
        if ('slides' in content) {
          remember(row, sha256(deckToJson({ slides: content.slides as Slide[] })))
          continue
        }
        bodyRows.push(row)
        bodies.push(content.body)
      }
      if (bodies.length) {
        const hashes = await reportHashes(bodies, { line, account: accountId })
        for (let i = 0; i < bodyRows.length; i++) remember(bodyRows[i]!, hashes[i]!)
      }
      const retry: CandidateRow[] = []
      for (const row of batch) {
        const own = computedByKey.get(versionKey(row.document_id, row.n))
        if (own !== undefined) record(row.document_id, own)
        else if (row.content_sha256 !== null && byContentHash.has(row.content_sha256)) record(row.document_id, byContentHash.get(row.content_sha256)!)
        else retry.push(row)
      }
      for (let i = retry.length - 1; i >= 0; i--) eligible[--cursor] = retry[i]!
    }
    return found
  }

  const named = async (accountId: AccountId, runId: string, inputs: readonly RunFile[]): Promise<RunFile[]> => {
    if (inputs.every(file => file.document)) return [...inputs]
    const { rows } = await db.query<Handed>('select document_id, kind, file_id from documents_runs where account_id = $1 and run_id = $2', [accountId, runId])
    const handed = rows[0]
    const resolved = await Promise.all(inputs.map(async file => {
      if (file.document) return { file, kind: 'named' as const, sha256: null as string | null }
      const working = handed?.file_id === file.fileId && file.path === FILE_FOR[handed.kind]
      if (!working && !file.path.startsWith(`${REFERENCE_FOLDER}/`)) return { file, kind: 'skip' as const, sha256: null as string | null }
      const meta = await stored.meta(accountId, file.fileId)
      if (meta?.source !== 'export') return { file, kind: 'skip' as const, sha256: null as string | null }
      return { file, kind: working ? 'working' as const : 'reference' as const, sha256: meta.sha256 }
    }))
    const workingHashes = [...new Set(resolved.filter(r => r.kind === 'working' && r.sha256).map(r => r.sha256!))]
    const referenceHashes = [...new Set(resolved.filter(r => r.kind === 'reference' && r.sha256).map(r => r.sha256!))]
    const workingMatches = workingHashes.length && handed ? await matchVersions(accountId, runId, handed.document_id, workingHashes) : new Map<string, Set<string>>()
    const referenceMatches = referenceHashes.length ? await matchVersions(accountId, runId, null, referenceHashes) : new Map<string, Set<string>>()
    const judged: RunFile[] = []
    for (const item of resolved) {
      const ids = item.kind === 'working' && item.sha256
        ? [...(workingMatches.get(item.sha256) ?? [])]
        : item.kind === 'reference' && item.sha256
          ? [...(referenceMatches.get(item.sha256) ?? [])]
          : []
      judged.push(...(ids.length ? ids.map(document => ({ ...item.file, document })) : [item.file]))
    }
    return judged
  }

  const wasClean = async (accountId: AccountId, documentId: string, runId: string): Promise<boolean> => {
    const data = (await records.get<string>(accountId, DOCUMENTS_COLLECTION, documentId))?.data
    if (!data || records.isOutside({ ...data, outside: undefined })) return false
    const { rows } = await db.query<{ run_id: string | null }>(
      `select v.run_id from documents_versions v where v.account_id = $1 and v.document_id = $2 and v.outside is distinct from false and ${HOLDS}`,
      [accountId, documentId],
    )
    if (!rows.length) return data['outside'] !== true
    return rows.every(version => version.run_id !== null && (version.run_id === runId || startedAfter(version.run_id, runId)))
  }

  return async (accountId, runId) => runId === null || runs.wroteOutside(accountId, runId as RunId, {
    afresh: true,
    held: { named: (id, inputs) => named(accountId, id, inputs), clean: id => wasClean(accountId, id, runId) },
  })
}

export function createJudging({ db, log, shutdown }: Pick<Platform, 'db' | 'log' | 'shutdown'>, records: Pick<WorkspaceHandle, 'markInPlace' | 'unmarkInPlace'>, wroteOutside: WroteOutside) {
  const keep = (accountId: AccountId, runId: string | null, outside: boolean) => db.tx(async tx => {
    const { rows } = await tx.query<{ document_id: string }>(
      'update documents_versions set outside = $3 where account_id = $1 and outside is null and run_id is not distinct from $2 returning document_id',
      [accountId, runId, outside],
    )
    if (!rows.length) return
    const ids = rows.map(row => row.document_id)
    const holding = async (): Promise<Set<string>> => {
      const { rows: held } = await tx.query<{ document_id: string }>(
        `select distinct v.document_id from documents_versions v where v.account_id = $1 and v.document_id = any($2) and ${outside ? 'v.outside' : 'v.outside is distinct from false'} and ${HOLDS}`,
        [accountId, ids],
      )
      return new Set(held.map(row => row.document_id))
    }
    if (outside) return records.markInPlace(tx, accountId, DOCUMENTS_COLLECTION, [...await holding()])
    await records.unmarkInPlace(tx, accountId, DOCUMENTS_COLLECTION, async () => {
      const held = await holding()
      return ids.filter(id => !held.has(id))
    })
  })

  async function judgeAccount(accountId: AccountId): Promise<void> {
    const { rows } = await db.query<{ run_id: string | null }>(
      `select distinct run_id collate "C" as run_id from documents_versions where account_id = $1 and outside is null order by 1 nulls first`,
      [accountId],
    )
    for (const { run_id: runId } of rows) {
      if (shutdown.aborted) return
      await keep(accountId, runId, await wroteOutside(accountId, runId))
    }
    log.info('documents.versions_judged', { accountId, runs: rows.length })
  }

  async function judgeEveryone(): Promise<void> {
    const { rows } = await db.query<{ account_id: AccountId }>('select distinct account_id from documents_versions where outside is null')
    for (const { account_id: accountId } of rows) {
      if (shutdown.aborted) return
      await judgeAccount(accountId).catch((error: unknown) => log.warn('documents.account_not_judged', { accountId, error }))
    }
  }

  let judging: Promise<void> | null = null
  const judgeAll = (): Promise<void> => {
    judging ??= judgeEveryone().finally(() => {
      judging = null
    })
    return judging
  }
  return { judgeAll }
}
