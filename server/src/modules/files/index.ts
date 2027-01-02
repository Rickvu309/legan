import type { Readable } from 'node:stream'
import type { AccountId, FileId, Module, Tx } from '../../platform/index.ts'
import { identity } from '../identity/index.ts'
import { workspace, type Reader } from '../workspace/index.ts'
import { fileRights, type FindHolders } from './access.ts'
import { PARTIAL_IDLE_MS, sweepPartials } from './partials.ts'
import { fileRoutes, readingRoutes } from './routes.ts'
import { STORE_LIMITS, WAITING_EVERY_MS, fileStore, isGone, toRef, type FileMeta, type FileRef, type FileText, type PutInput } from './store.ts'
import { dailyCount } from './unrecorded.ts'

export type { FileKind, TextLine, TextStatus } from './text.ts'
export type { FileMeta, FileRef, FileSource, FileText, PutInput } from './store.ts'

export type FilesHandle = {
  readingRoutes(app: Parameters<typeof readingRoutes>[0], path: string, allows: (account: AccountId, entry: string, file: string) => Promise<boolean>): void
  openIn(tx: Tx, reader: Reader, fileIds: readonly FileId[]): Promise<ReadonlySet<FileId>>
  heldBy(find: FindHolders): void
  limits: { answerMs: number }
  put(accountId: AccountId, input: PutInput): Promise<FileRef>
  kept(accountId: AccountId, idempotencyKey: string, outside: boolean): Promise<FileMeta | null>
  meta(accountId: AccountId, fileId: FileId, options?: { until?: AbortSignal }): Promise<FileMeta | null>
  readyUploads(accountId: AccountId, fileIds: readonly FileId[]): Promise<ReadonlyMap<FileId, FileMeta>>
  metas(tx: Tx, accountId: AccountId, fileIds: readonly FileId[]): Promise<ReadonlyMap<FileId, FileMeta>>
  origins(accountId: AccountId, fileIds: readonly FileId[], options?: { tx?: Tx }): Promise<Pick<FileMeta, 'id' | 'name' | 'source' | 'outside'>[]>
  marked(tx: Tx, accountId: AccountId, fileIds: readonly FileId[]): Promise<boolean>
  present(tx: Tx, accountId: AccountId, fileIds: readonly FileId[]): Promise<ReadonlySet<FileId>>
  firstRead(accountId: AccountId, fileIds: readonly FileId[], tx?: Tx): Promise<ReadonlyMap<FileId, boolean>>
  open(accountId: AccountId, fileId: FileId): Promise<{ meta: FileMeta; stream: Readable } | null>
  readLimitMs(): number
  isGone(error: unknown): boolean
  text(accountId: AccountId, fileId: FileId, options?: { until?: AbortSignal }): Promise<FileText | null>
  remove(accountId: AccountId, fileId: FileId): Promise<void>
}

export const files: Module<FilesHandle> = {
  name: 'files',
  migrations: new URL('./migrations/', import.meta.url),
  start(platform, use) {
    const accounts = use(identity)
    const store = fileStore(platform)
    const records = use(workspace)
    const rights = fileRights(platform.db, accounts, records)
    records.onFilesLinked(rights)
    let sweeping: Promise<unknown> | null = null
    const sweep = () =>
      (sweeping ??= sweepPartials(platform)
        .catch((error: unknown) => platform.log.warn('files.partials_sweep_failed', { error }))
        .finally(() => (sweeping = null)))
    void sweep()
    const count = dailyCount(platform)
    platform.every(PARTIAL_IDLE_MS, () => Promise.all([sweep(), count()]))
    platform.every(WAITING_EVERY_MS, store.readWaiting)
    return {
      limits: STORE_LIMITS,
      put: async (accountId, input) => toRef(await store.put(accountId, input)),
      kept: store.kept,
      meta: store.meta,
      readyUploads: store.readyUploads,
      metas: store.metas,
      marked: async (tx, accountId, fileIds) => (await store.origins(accountId, fileIds, { tx })).some(file => file.outside),
      present: store.present,
      firstRead: store.firstRead,
      origins: store.origins,
      open: store.open,
      readLimitMs: () => STORE_LIMITS.ms,
      isGone,
      text: store.text,
      remove: store.remove,
      openIn: rights.openIn,
      heldBy: rights.heldBy,
      readingRoutes: (app, path, allows) => readingRoutes(app, store, path, async (c, file) => {
        const accountId = await accounts.requireAccount(c)
        const entry = c.req.param('entry')
        return file && entry && await allows(accountId, entry, file) ? accountId : null
      }),
      routes: app => fileRoutes(app, store, accounts, rights.opens),
    }
  },
}
