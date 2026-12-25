import type { Context } from 'hono'
import { z } from 'zod'
import type { Block } from '../../../../shared/index.ts'
import { HttpError, parseId, type AccountId, type Env, type MachineId, type Module, type Queryable } from '../../platform/index.ts'
import { decks } from '../decks/index.ts'
import { files } from '../files/index.ts'
import { identity } from '../identity/index.ts'
import { modelName } from '../machines/index.ts'
import { runs, type RunView } from '../runs/index.ts'
import { workspace } from '../workspace/index.ts'
import { SETTLED_TOPIC, createAgentWork, toldOutside, type AgentOutcome } from './agent.ts'
import { CHECKS_FILE } from './checks.ts'
import { contentDisposition, createExporter } from './exporting.ts'
import type { ExportedFile } from './files.ts'
import { ConvertError, readReport, writeReport } from './convert.ts'
import type { DocumentBody } from './model.ts'
import { createProposals } from './proposals.ts'
import { createSamples } from './samples.ts'
import { checkTool, toolsFor } from './tools.ts'
import { nameOf } from './templates.ts'
import { createSlideEdits, slideEditBody } from './slideEdits.ts'
import { behindRun, keepsOrigins } from './origins.ts'
import { JUDGE_EVERY_MS, createJudging, judgeOf } from './outside.ts'
import { DOCUMENTS_COLLECTION, createStore, notFound } from './store.ts'
import { VERSIONS_COLLECTION } from './versions.ts'

export { READ_BACK_FILES, type AgentOutcome } from './agent.ts'
export type { ExportedFile }

export type DocumentsHandle = {
  exportFor(accountId: AccountId, documentId: string, version?: number | null): Promise<(ExportedFile & { outside: boolean }) | null>
  agentOutcome(accountId: AccountId, runId: string): Promise<AgentOutcome | null>
  toldOutside(text: string): string
  toolsFor(came: ReadonlyArray<'thread' | 'file'>): string[]
  markdown(body: Block[]): Promise<string>
  dayFrom(read: (accountId: AccountId) => Promise<string>): void
  unjudged(q: Queryable, accountId: AccountId, ids: readonly string[]): Promise<string[]>
  blocks(markdown: string, previous: Block[]): Promise<{ ok: true; body: Block[] } | { ok: false; problems: string[] }>
}

const MAX_SAVE_BODY = 2_000_000
const MAX_VERSION = 2_147_483_647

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
const answerBody = z.object({ decision: z.enum(['accept', 'decline', 'reopen']), person: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/) })
const restoreBody = z.object({ requestId })
const askBody = z.object({
  requestId,
  sessionId: recordId,
  message: z.string().max(50_000),
  pick: z.unknown().optional(),
  agent: z.enum(['claude', 'codex']).optional(),
  model: modelName.nullish(),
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
  if (!Number.isInteger(n) || n < 1 || n > MAX_VERSION) throw notFound()
  return n
}

const blocks: DocumentsHandle['blocks'] = async (markdown, previous) => {
  try {
    const read = await readReport(markdown, previous as DocumentBody, null)
    if (!read.ok) return { ok: false, problems: read.problems.map(item => item.message) }
    const known = new Map(previous.map(block => [block.id, block]))
    return { ok: true, body: read.value.map(block => known.get(block.id) ?? (block as Block)) }
  } catch (error) {
    if (error instanceof ConvertError) return { ok: false, problems: ['The text is too long or too complex to read. Make it shorter or simpler.'] }
    throw error
  }
}

export const documents: Module<DocumentsHandle> = {
  name: 'documents',
  migrations: new URL('./migrations/', import.meta.url),
  start(platform, use) {
    const accounts = use(identity)
    const records = use(workspace)
    const stored = use(files)
    const agentRuns = use(runs)
    const engine = use(decks)
    records.policy(DOCUMENTS_COLLECTION, { owner: 'documents', strictFields: ['body', 'slides', 'design'], serverOwnedFields: ['sample'], marks: { outside: records.isOutside }, rewrite: keepsOrigins(records) })
    records.policy(VERSIONS_COLLECTION, { owner: 'documents', serverOwned: true })
    const behind = behindRun(records, agentRuns)
    const wroteOutside = judgeOf(platform, records, stored, agentRuns)
    const store = createStore(platform, records, wroteOutside, behind)
    accounts.onWorkspaceCreated(createSamples(records, store, platform.clock))
    const { judgeAll } = createJudging(platform, records, wroteOutside)
    const judge = () => judgeAll().catch((error: unknown) => platform.log.warn('documents.judging_failed', { error }))
    void judge()
    platform.every(JUDGE_EVERY_MS, judge)
    let dayOf: ((accountId: AccountId) => Promise<string>) | null = null
    const known = async (accountId: AccountId) => ({
      from: await nameOf(records, accountId, (await accounts.account(accountId))?.email),
      date: ((await dayOf?.(accountId)) ?? '').split('-').toReversed().join('/'),
    })
    const work = createAgentWork(platform, store, records, stored, agentRuns, engine, behind, known)
    const proposals = createProposals(platform, store, records, agentRuns, wroteOutside, behind)
    const editSlides = createSlideEdits(platform.db, store, engine)
    const slidesOf = async (accountId: AccountId, doc: { id: string; rev: number; content: { design: Parameters<typeof engine.paint>[1] } }) => ({ rev: doc.rev, ...(await engine.paint(`doc:${accountId}:${doc.id}:${doc.rev}`, doc.content.design)) })
    const exportFor = createExporter(store, records, engine, platform.clock, platform.db)
    platform.outbox.on(SETTLED_TOPIC, work.onSettled)
    agentRuns.promptRules(work.promptRules)
    agentRuns.handed(async (accountId, runIds, tx) => (await tx.query<{ run: string; id: string }>('select run_id as run, document_id as id from documents_runs where account_id = $1 and run_id = any($2)', [accountId, runIds])).rows)
    agentRuns.written(async (tx, accountId, runIds) => (await tx.query<{ id: string }>(
      `select v.document_id as id from unnest($2::text[]) with ordinality as run(id, n) join documents_versions v on v.account_id = $1 and v.run_id = run.id
       group by v.document_id order by bool_and(v.unchecked) desc, max(run.n), max(v.at), v.document_id`,
      [accountId, runIds],
    )).rows.map(({ id }) => id))
    agentRuns.checkTool((accountId, tool, options) => checkTool(records, accountId, tool, options), CHECKS_FILE)
    agentRuns.keepResults()

    const handle: DocumentsHandle = { exportFor: (accountId, documentId, version = null) => exportFor(accountId, documentId, { version, sharedOnly: true }), agentOutcome: (accountId, runId) => work.outcome(accountId, runId), toldOutside, toolsFor, markdown: body => writeReport(body as DocumentBody), unjudged: store.versions.unjudged, blocks, dayFrom: read => { dayOf = read } }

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
        app.get('/documents/:id/slides', async c => {
          const accountId = await accounts.requireAccount(c)
          const doc = await store.read(accountId, documentParam(c))
          if (!doc || !('design' in doc.content)) throw notFound()
          c.header('cache-control', 'no-store')
          return c.json(await slidesOf(accountId, { ...doc, content: doc.content }))
        })
        app.post('/documents/:id/slides/edit', async c => {
          const accountId = await accounts.requireAccount(c)
          const id = documentParam(c)
          if (Number(c.req.header('content-length') ?? 0) > MAX_SAVE_BODY) throw new HttpError(413, 'too_large', 'This change is too large for a slide.')
          const { status, doc } = await editSlides(accountId, id, slideEditBody.parse(await c.req.json()))
          return c.json({ status, deck: await slidesOf(accountId, doc) })
        })
        app.get('/documents/:id/versions/:n/slides', async c => {
          const accountId = await accounts.requireAccount(c)
          const id = documentParam(c)
          const version = await store.versions.one(platform.db, accountId, id, versionParam(c))
          if (!version?.design) throw notFound()
          c.header('cache-control', 'no-store')
          const painted = await engine.paint(`version:${accountId}:${id}:${version.n}:${version.at}`, version.design)
          return c.json({ rev: version.n, ...painted, slides: painted.slides.map(({ texts: _texts, charts: _charts, ...slide }) => slide) })
        })
        app.post('/documents/:id/versions/:n/restore', async c => {
          const accountId = await accounts.requireAccount(c)
          const id = documentParam(c)
          const n = versionParam(c)
          const body = restoreBody.parse(await c.req.json())
          return c.json(await store.restore(accountId, id, n, accountId, body.requestId))
        })
        app.post('/documents/:id/versions/:n/proposals/:proposal', async c => {
          const accountId = await accounts.requireAccount(c)
          const given = answerBody.parse(await c.req.json())
          return c.json({ proposal: await proposals.answer(accountId, documentParam(c), versionParam(c), c.req.param('proposal'), given) })
        })
        app.post('/documents/:id/ask', async c => {
          const accountId = await accounts.requireAccount(c)
          const id = documentParam(c)
          const body = askBody.parse(await c.req.json())
          const run: RunView = await work.ask(accountId, id, { ...body, pick: agentRuns.readPick(body.pick), machineId: (body.machineId ?? null) as MachineId | null })
          return c.json({ run })
        })
        app.get('/documents/:id/export', async c => {
          const accountId = await accounts.requireAccount(c)
          const file = await exportFor(accountId, documentParam(c), { nameProject: true, format: c.req.query('format') === 'pdf' ? 'pdf' : undefined })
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
