import type { Context } from 'hono'
import { z } from 'zod'
import { HttpError, parseId, type AccountId, type Env, type MachineId, type Module } from '../../platform/index.ts'
import { files } from '../files/index.ts'
import { identity } from '../identity/index.ts'
import { runs, type RunView } from '../runs/index.ts'
import { workspace } from '../workspace/index.ts'
import { SETTLED_TOPIC, createAgentWork } from './agent.ts'
import { contentDisposition, createExporter } from './exporting.ts'
import type { ExportedFile } from './files.ts'
import { DOCUMENTS_COLLECTION, createStore, notFound } from './store.ts'
import { VERSIONS_COLLECTION } from './versions.ts'

export {
  LAYOUTS, LIMITS, parseDeck, parseDocumentBody,
  type Block, type BlockType, type Chart, type Column, type Deck, type DeckFile, type DocumentBody, type Layout, type Problem,
  type Result, type Slide, type SlideTable, type TextBlock,
} from './model.ts'
export { blocksToMarkdown, markdownToBlocks, type MarkdownToBlocksOptions } from './markdown.ts'
export { deckFromJson, deckFromValue, deckToJson, type DeckFromJsonOptions } from './deckJson.ts'
export { exportDocx, type ExportableDocument } from './docx.ts'
export { exportPptx, type ExportableDeck } from './pptx.ts'
export type { ExportedFile, ExportOptions } from './files.ts'
export { agentInstructions, FILE_FOR } from './agent.ts'
export { DOCUMENTS_COLLECTION, type RestoreResult, type SaveResult } from './store.ts'
export { SAVED_GROUP_MS, VERSIONS_COLLECTION, type DocumentKind, type DocumentVersion, type VersionReason, type VersionSummary } from './versions.ts'

export type DocumentsHandle = {
  exportFor(accountId: AccountId, documentId: string): Promise<ExportedFile | null>
}

const MAX_SAVE_BODY = 2_000_000

const recordId = z.string().regex(/^(?!\s)\P{Cc}{1,128}$/u)
const requestId = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,100}$/)
const saveBody = z.object({
  requestId,
  baseRev: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
  title: z.string().max(500).optional(),
  body: z.unknown().optional(),
  slides: z.unknown().optional(),
  newVersion: z.boolean().optional(),
})
const restoreBody = z.object({ requestId })
const askBody = z.object({
  requestId,
  sessionId: recordId,
  message: z.string().max(50_000),
  agent: z.enum(['claude', 'codex']),
  model: z.string().regex(/^[a-z0-9][a-z0-9._:-]{0,63}$/i).nullish(),
  machineId: z.string().refine(value => parseId('mach', value) !== null, 'Not a computer id.').nullish(),
  issueId: recordId.nullish(),
})

function documentParam(c: Context<Env>): string {
  const id = c.req.param('id')
  if (!id || !recordId.safeParse(id).success) throw notFound()
  return id
}

function versionParam(c: Context<Env>): number {
  const n = Number(c.req.param('n'))
  if (!Number.isSafeInteger(n) || n < 1) throw notFound()
  return n
}

export const documents: Module<DocumentsHandle> = {
  name: 'documents',
  migrations: new URL('./migrations/', import.meta.url),
  start(platform, use) {
    const accounts = use(identity)
    const records = use(workspace)
    const stored = use(files)
    const agentRuns = use(runs)
    records.policy(DOCUMENTS_COLLECTION, { strictFields: ['body', 'slides'] })
    records.policy(VERSIONS_COLLECTION, { serverOwned: true })
    const store = createStore(platform, records)
    const work = createAgentWork(platform, store, records, stored, agentRuns)
    const exportFor = createExporter(store, records, platform.clock)
    platform.outbox.on(SETTLED_TOPIC, work.onSettled)
    agentRuns.promptRules(work.promptRules)

    const handle: DocumentsHandle = { exportFor }

    return {
      ...handle,
      routes(app) {
        app.post('/documents/:id/save', async c => {
          const accountId = await accounts.requireAccount(c)
          const id = documentParam(c)
          if (Number(c.req.header('content-length') ?? 0) > MAX_SAVE_BODY) throw new HttpError(413, 'too_large', 'This document is too large to save. Split it into two documents.')
          const body = saveBody.parse(await c.req.json())
          return c.json(await store.save(accountId, id, accountId, body))
        })
        app.get('/documents/:id/versions', async c => {
          const accountId = await accounts.requireAccount(c)
          const id = documentParam(c)
          const versions = await store.versions.list(platform.db, accountId, id)
          if (!versions.length && !(await store.read(accountId, id))) throw notFound()
          return c.json({ versions })
        })
        app.get('/documents/:id/versions/:n', async c => {
          const accountId = await accounts.requireAccount(c)
          const version = await store.versions.one(platform.db, accountId, documentParam(c), versionParam(c))
          if (!version) throw notFound()
          return c.json({ version })
        })
        app.post('/documents/:id/versions/:n/restore', async c => {
          const accountId = await accounts.requireAccount(c)
          const id = documentParam(c)
          const n = versionParam(c)
          const body = restoreBody.parse(await c.req.json())
          return c.json(await store.restore(accountId, id, n, accountId, body.requestId))
        })
        app.post('/documents/:id/ask', async c => {
          const accountId = await accounts.requireAccount(c)
          const id = documentParam(c)
          const body = askBody.parse(await c.req.json())
          const run: RunView = await work.ask(accountId, id, { ...body, machineId: (body.machineId ?? null) as MachineId | null })
          return c.json({ run })
        })
        app.get('/documents/:id/export', async c => {
          const accountId = await accounts.requireAccount(c)
          const file = await exportFor(accountId, documentParam(c))
          if (!file) throw notFound()
          return new Response(new Blob([file.bytes as Uint8Array<ArrayBuffer>]), {
            headers: {
              'content-type': file.contentType,
              'content-length': String(file.bytes.byteLength),
              'content-disposition': contentDisposition(file.fileName),
              'cache-control': 'no-store',
            },
          })
        })
      },
    }
  },
}
