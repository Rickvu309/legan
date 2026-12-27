import { createHash } from 'node:crypto'
import type { AccountId, Platform, RunId } from '../../platform/index.ts'
import type { FilesHandle } from '../files/index.ts'
import type { RunFile, RunsHandle } from '../runs/index.ts'
import type { WorkspaceHandle } from '../workspace/index.ts'
import { FILE_FOR, REFERENCE_FOLDER, fileText, startOf, startedAfter } from './agent.ts'
import type { ConvertTurn } from './convert.ts'
import { DOCUMENTS_COLLECTION, type WroteOutside } from './store.ts'
import type { DocumentKind, VersionContent } from './versions.ts'

export const JUDGE_EVERY_MS = 10_000

const HOLDS = `(v.reason not in ('conflict', 'agent_not_applied')
  or exists (select 1 from documents_versions r where r.account_id = v.account_id and r.document_id = v.document_id and r.restored_from = v.n))`

const sha256 = (text: string): string => createHash('sha256').update(text).digest('hex')

type Handed = { document_id: string; kind: DocumentKind; file_id: string | null }

export function judgeOf({ db }: Pick<Platform, 'db'>, records: Pick<WorkspaceHandle, 'get' | 'isOutside'>, stored: Pick<FilesHandle, 'meta'>, runs: Pick<RunsHandle, 'wroteOutside'>, line: ConvertTurn['line'] = 'downloads'): WroteOutside {
  const documentsWithText = async (accountId: AccountId, runId: string, file: RunFile, handed: Handed | undefined): Promise<string[]> => {
    const working = handed?.file_id === file.fileId && file.path === FILE_FOR[handed.kind]
    if (!working && !file.path.startsWith(`${REFERENCE_FOLDER}/`)) return []
    const meta = await stored.meta(accountId, file.fileId)
    if (meta?.source !== 'export') return []
    const { rows } = await db.query<{ document_id: string; n: number; run_id: string | null }>(
      `select document_id, n, run_id from documents_versions
       where account_id = $1 and case when $2::text is null then at < $3 else document_id = $2 end and reason not in ('conflict', 'agent_not_applied') order by document_id, n desc`,
      [accountId, working ? handed.document_id : null, startOf(runId)],
    )
    const found = new Set<string>()
    for (const { document_id: id, n, run_id: writer } of rows) {
      if (found.has(id) || (writer !== null && !startedAfter(runId, writer))) continue
      const { rows: [version] } = await db.query<{ content: VersionContent }>('select content from documents_versions where account_id = $1 and document_id = $2 and n = $3', [accountId, id, n])
      if (version && !('design' in version.content) && sha256(await fileText(version.content, { line, account: accountId })) === meta.sha256) found.add(id)
    }
    return [...found]
  }

  const named = async (accountId: AccountId, runId: string, inputs: readonly RunFile[]): Promise<RunFile[]> => {
    if (inputs.every(file => file.document)) return [...inputs]
    const { rows } = await db.query<Handed>('select document_id, kind, file_id from documents_runs where account_id = $1 and run_id = $2', [accountId, runId])
    const judged: RunFile[] = []
    for (const file of inputs) {
      const ids = file.document ? [] : await documentsWithText(accountId, runId, file, rows[0])
      judged.push(...(ids.length ? ids.map(document => ({ ...file, document })) : [file]))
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
