import type { Context } from 'hono'
import { z } from 'zod'
import { pageAgents } from '../../platform/pageAgents/pageAgents.ts'
import { AGENT_IDS } from '../../platform/agents/agentList.ts'
import type { Block } from '../../../../shared/index.ts'
import { HttpError, parseId, takesUpTo, whole, type AccountId, type Env, type MachineId, type Module, type Outbox, type Queryable, type RunId, type Tx } from '../../platform/index.ts'
import { decks } from '../decks/index.ts'
import { files } from '../files/index.ts'
import { identity } from '../identity/index.ts'
import { modelName } from '../machines/index.ts'
import { runs, type RunView } from '../runs/index.ts'
import { workspace, type Reader, type WorkspaceRecord } from '../workspace/index.ts'
import { SETTLED_TOPIC, createAgentWork, needsConverter, notOpened, toldOutside, type AgentOutcome } from './agent.ts'
import { CHECKS_FILE } from './checks.ts'
import { contentDisposition, createExporter, designOf } from './exporting.ts'
import type { ExportedFile } from './files.ts'
import { ConvertError, messageDeadline, readReport, writeReports } from './convert.ts'
import { BUSY, LOST } from './files.ts'
import { CONVERT_LIMITS } from './limits.ts'
import type { DocumentBody } from './model.ts'
import { createPageCheck } from './pages.ts'
import { createPictures } from './pictures.ts'
import { heldPictures, holdPictures, saidPictures } from './pictureWords.ts'
import { createProposals } from './proposals.ts'
import { createSamples } from './samples.ts'
import { checkTool, toolsFor } from './tools.ts'
import { nameOf } from './templates.ts'
import { createSlideEdits, slideEditBody } from './slideEdits.ts'
import { behindRun, keepsOrigins } from './origins.ts'
import { JUDGE_EVERY_MS, createJudging, judgeOf } from './outside.ts'
import { DOCUMENTS_COLLECTION, createStore, docState, notFound } from './store.ts'
import { VERSIONS_COLLECTION, type VersionSummary } from './versions.ts'
import { closesWithoutPlace } from './visibility.ts'

export { READ_BACK_FILES, type AgentOutcome } from './agent.ts'
export type { ExportedFile }

export type DocumentsHandle = {
  exportFor(accountId: AccountId, documentId: string, version?: number | null, until?: number, format?: 'pdf'): Promise<(ExportedFile & { outside: boolean }) | null>
  ownDocument(accountId: AccountId, runId: string): Promise<{ document: string; outside: boolean } | null>
  messageDeadline(): number
  agentOutcome(accountId: AccountId, runId: string): Promise<AgentOutcome | null>
  resultTries(accountId: AccountId, runId: string): ReturnType<Outbox['tries']>
  needsConverter(payload: { converts?: boolean }): readonly 'converter'[]
  handsText(accountId: AccountId, issueId: string, sessionId: string): Promise<boolean>
  toldOutside(text: string): string
  toolsFor(came: ReadonlyArray<'thread' | 'file'>): string[]
  markdown(accountId: AccountId, bodies: readonly Block[][]): Promise<string[]>
  dayFrom(read: (accountId: AccountId) => Promise<string>): void
  hasVersionPicture(reader: Reader, documentId: string, version: number, fileId: string): Promise<boolean>
  unjudged(q: Queryable, accountId: AccountId, ids: readonly string[]): Promise<string[]>
  markedProposal(accountId: AccountId, issue: string): Promise<boolean>
  usedWeb(accountId: AccountId, ids: readonly string[], options?: { tx?: Tx }): Promise<ReadonlyMap<string, boolean | null>>
  blocks(accountId: AccountId, markdown: string, previous: Block[], until?: number): Promise<{ ok: true; body: Block[] } | { ok: false; problems: string[] }>
}

const MAX_SAVE_BODY = 2_000_000
const MAX_ASK_BODY = 1_000_000
const MAX_VERSION = 2_147_483_647

const recordId = z.string().regex(/^(?!\s)\P{Cc}{1,128}$/u)
const requestId = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,100}$/)
const saveBody = z.object({
  requestId,
  baseRev: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
  title: z.string().optional(),
  body: z.unknown().optional(),
  slides: z.unknown().optional(),
  newVersion: z.boolean().optional(),
})
const answerBody = z.object({ decision: z.enum(['accept', 'decline', 'reopen']), person: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/) })
const restoreBody = z.object({ requestId })
const webBody = z.object({ requestId, allowed: z.boolean(), seen: z.number().int().min(0).max(MAX_VERSION) })
const askBody = z.object({
  requestId,
  sessionId: recordId,
  message: z.string().max(50_000),
  pick: z.unknown().optional(),
  agent: z.enum(AGENT_IDS).optional(),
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

const shown = <V extends VersionSummary>(version: V, isAlone: boolean): V => (isAlone ? version : { ...version, run: null, checks: null })

const blocks: DocumentsHandle['blocks'] = async (accountId, markdown, previous, until) => {
  const { held, back } = holdPictures(previous as DocumentBody)
  const asked = heldPictures(markdown, held)
  if (asked.problems.length) return { ok: false, problems: asked.problems }
  try {
    const read = await readReport(asked.markdown, held, null, until === undefined ? { line: 'starts', account: accountId } : { line: 'results', account: accountId, until })
    if (!read.ok) return { ok: false, problems: read.problems.map(item => item.message) }
    const known = new Map(previous.map(block => [block.id, block]))
    return { ok: true, body: read.value.map(block => known.get(block.id) ?? (back(block) as Block)) }
  } catch (error) {
    if (error instanceof ConvertError && (error.reason === BUSY || error.reason === LOST)) return { ok: false, problems: ['Legan could not read the text just now. Try again.'] }
    if (error instanceof ConvertError) return { ok: false, problems: ['The text is too long or too complex to read. Make it shorter or simpler.'] }
    throw error
  }
}

const markdown: DocumentsHandle['markdown'] = async (accountId, bodies) =>
  (await writeReports(bodies.map(body => holdPictures(body as DocumentBody).held), { line: 'starts', account: accountId }).catch((error: unknown) => { throw notOpened(error) })).map(saidPictures)

export const documents: Module<DocumentsHandle> = {
  name: 'documents',
  migrations: new URL('./migrations/', import.meta.url),
  start(platform, use) {
    const accounts = use(identity)
    const records = use(workspace)
    const stored = use(files)
    const agentRuns = use(runs)
    const engine = use(decks)
    const keeps = keepsOrigins(records)
    records.policy(DOCUMENTS_COLLECTION, { owner: 'documents', reads: 'document', titleField: 'title', strictFields: ['body', 'slides', 'design'], serverOwnedFields: ['sample', 'web'], undeletedFields: ['web'], marks: { outside: records.isOutside }, rewrite: async change => keeps({ ...change, next: await closesWithoutPlace(change) }) })
    records.policy(VERSIONS_COLLECTION, { owner: 'documents', reads: 'document', serverOwned: true })
    const behind = behindRun(records, agentRuns)
    const judged = judgeOf(platform, records, stored, agentRuns)
    const wroteOutside: typeof judged = (accountId, runId) => judged(accountId, runId).catch((error: unknown) => { throw notOpened(error) })
    const pictures = createPictures(stored)
    const store = createStore(platform, records, wroteOutside, behind, pictures, (accountId, version) => designOf(engine, accountId, version))
    accounts.onWorkspaceCreated(createSamples(records, store, platform.clock))
    const { judgeAll } = createJudging(platform, records, judgeOf(platform, records, stored, agentRuns, 'background'))
    const judge = () => judgeAll().catch((error: unknown) => platform.log.warn('documents.judging_failed', { error }))
    void judge()
    platform.every(JUDGE_EVERY_MS, judge)
    let dayOf: ((accountId: AccountId) => Promise<string>) | null = null
    const known = async (accountId: AccountId) => ({
      from: await nameOf(records, accountId, (await accounts.account(accountId))?.email),
      date: ((await dayOf?.(accountId)) ?? '').split('-').toReversed().join('/'),
    })
    const work = createAgentWork(platform, store, records, stored, agentRuns, engine, behind, known, createPageCheck(platform, records, pictures))
    const proposals = createProposals(platform, store, records, agentRuns, wroteOutside, behind)
    const editSlides = createSlideEdits(platform.db, store, engine)
    const slidesOf = async (accountId: AccountId, doc: { id: string; rev: number; content: { design: Parameters<typeof engine.paint>[2] } }) => ({ rev: doc.rev, ...(await engine.paint(accountId, `doc:${accountId}:${doc.id}:${doc.rev}`, doc.content.design)) })
    const opened = <T>(reader: Reader, id: string, read: (tx: Tx, live: WorkspaceRecord | null, isAlone: boolean) => Promise<T>): Promise<T> => platform.db.tx(async tx => {
      await tx.query('set transaction isolation level repeatable read, read only')
      const member = await accounts.membershipIn(tx, reader)
      const isAlone = member?.sole === true && member.role === 'Owner'
      const live = await records.get<string>(reader, DOCUMENTS_COLLECTION, id, { tx })
      if (!live && !isAlone) throw notFound()
      return read(tx, live, isAlone)
    })
    const stillOpen = (reader: Reader, id: string) => opened(reader, id, async () => {})
    const hasVersionPicture: DocumentsHandle['hasVersionPicture'] = async (reader, id, n, fileId) => {
      const version = await opened(reader, id, tx => store.versions.one(tx, reader.workspace, id, n)).catch((error: unknown) => {
        if (error instanceof HttpError && error.status === 404) return null
        throw error
      })
      return version?.body?.some(block => block.type === 'picture' && block.file === fileId) ?? false
    }
    const exportFor = createExporter(store, pictures, records, engine, platform.clock, platform.db, platform.log)
    const ownDocument: DocumentsHandle['ownDocument'] = async (accountId, runId) => {
      const { rows } = await platform.db.query<{ id: string }>('select document_id as id from documents_runs where account_id = $1 and run_id = $2', [accountId, runId])
      const doc = rows[0] ? await store.read(accountId, rows[0].id) : null
      return doc && !(await records.closedDocuments(accountId, [doc.id])).has(doc.id) ? { document: doc.id, outside: doc.outside } : null
    }
    platform.outbox.atMost('converter', CONVERT_LIMITS.concurrent)
    platform.outbox.on(SETTLED_TOPIC, work.onSettled, needsConverter)
    agentRuns.promptRules(work.promptRules)
    agentRuns.handed(async (accountId, runIds, tx) => (await tx.query<{ run: string; id: string }>('select run_id as run, document_id as id from documents_runs where account_id = $1 and run_id = any($2)', [accountId, runIds])).rows, store.versions.webBehind)
    agentRuns.written(async (tx, accountId, runIds) => (await tx.query<{ id: string }>(
      `select v.document_id as id from unnest($2::text[]) with ordinality as run(id, n) join documents_versions v on v.account_id = $1 and v.run_id = run.id
       group by v.document_id order by bool_and(v.unchecked) desc, max(run.n), max(v.at), v.document_id`,
      [accountId, runIds],
    )).rows.map(({ id }) => id))
    agentRuns.checkTool((accountId, tool, options) => checkTool(records, accountId, tool, options), CHECKS_FILE)
    agentRuns.keepResults(engine.hasDraft)

    const handle: DocumentsHandle = { exportFor: (accountId, documentId, version = null, until = messageDeadline(), format) => exportFor(accountId, documentId, { version, format, sharedOnly: true, turn: { line: 'results', account: accountId, until } }), ownDocument, messageDeadline, agentOutcome: (accountId, runId) => work.outcome(accountId, runId), resultTries: async (accountId, runId) => ((await agentRuns.get(accountId, runId as RunId)) ? platform.outbox.tries(SETTLED_TOPIC, runId) : null), needsConverter, handsText: work.handsText, toldOutside, toolsFor, markdown, hasVersionPicture, unjudged: store.versions.unjudged, markedProposal: (accountId, issue) => store.versions.webBehind(platform.db, accountId, new Map(), [issue]), usedWeb: (accountId, ids, { tx } = {}) => store.versions.usedWeb(tx ?? platform.db, accountId, ids), blocks, dayFrom: read => { dayOf = read } }

    return {
      ...handle,
      routes(app) {
        app.post('/documents/:id/save', takesUpTo(MAX_SAVE_BODY, 'This document is too large to save. Split it into two documents.'), async c => {
          const accountId = await accounts.requireAccount(c)
          const id = documentParam(c)
          const body = saveBody.parse(await c.req.json())
          return c.json(await store.save(accountId, id, accountId, body))
        })
        app.get('/documents/:id/versions', async c => {
          const reader = await accounts.requireReader(c)
          const id = documentParam(c)
          const versions = await opened(reader, id, async (tx, live, isAlone) => {
            const listed = await store.versions.list(tx, reader.workspace, id)
            if (!listed.length && !live) throw notFound()
            return listed.map(version => shown(version, isAlone))
          })
          return c.json({ versions })
        })
        app.get('/documents/:id/versions/:n', async c => {
          const reader = await accounts.requireReader(c)
          const [id, n] = [documentParam(c), versionParam(c)]
          const version = await opened(reader, id, async (tx, _live, isAlone) => {
            const found = await store.versions.one(tx, reader.workspace, id, n)
            return found && shown(found, isAlone)
          })
          if (!version) throw notFound()
          return c.json({ version })
        })
        app.get('/documents/:id/slides', async c => {
          const reader = await accounts.requireReader(c)
          const id = documentParam(c)
          const doc = await opened(reader, id, async (_tx, live) => docState(live))
          if (!doc || !('design' in doc.content)) throw notFound()
          const slides = await slidesOf(reader.workspace, { ...doc, content: doc.content })
          await stillOpen(reader, id)
          c.header('cache-control', 'no-store')
          return c.json(slides)
        })
        app.post('/documents/:id/slides/edit', takesUpTo(MAX_SAVE_BODY, 'This change is too large for a slide.'), async c => {
          const accountId = await accounts.requireAccount(c)
          const id = documentParam(c)
          const { status, doc } = await editSlides(accountId, id, slideEditBody.parse(await c.req.json()))
          return c.json({ status, deck: await slidesOf(accountId, doc) })
        })
        app.get('/documents/:id/versions/:n/slides', async c => {
          const reader = await accounts.requireReader(c)
          const accountId = reader.workspace
          const [id, n] = [documentParam(c), versionParam(c)]
          const version = await opened(reader, id, tx => store.versions.one(tx, accountId, id, n))
          const design = version && (await designOf(engine, accountId, version))
          if (!design) throw notFound()
          const painted = await engine.paint(accountId, `version:${accountId}:${id}:${version.n}:${version.at}`, design)
          await stillOpen(reader, id)
          c.header('cache-control', 'no-store')
          return c.json({ rev: version.n, ...painted, slides: painted.slides.map(({ texts: _texts, charts: _charts, ...slide }) => slide) })
        })
        app.post('/documents/:id/versions/:n/restore', async c => {
          const accountId = await accounts.requireAccount(c)
          const id = documentParam(c)
          const n = versionParam(c)
          const body = restoreBody.parse(await c.req.json())
          return c.json(await store.restore(accountId, id, n, accountId, body.requestId))
        })
        app.post('/documents/:id/web', async c => {
          const accountId = await accounts.requireAccount(c)
          await store.allowWeb(accountId, documentParam(c), webBody.parse(await c.req.json()))
          return c.json({})
        })
        app.post('/documents/:id/versions/:n/proposals/:proposal', async c => {
          const accountId = await accounts.requireAccount(c)
          const given = answerBody.parse(await c.req.json())
          return c.json({ proposal: await proposals.answer(accountId, documentParam(c), versionParam(c), c.req.param('proposal'), given) })
        })
        app.post('/documents/:id/ask', takesUpTo(MAX_ASK_BODY), async c => {
          const { workspace: accountId, person } = await accounts.requireReader(c)
          const id = documentParam(c)
          const body = askBody.parse(whole(await c.req.json()))
          await agentRuns.checkStart(accountId, body)
          const page = pageAgents(c)
          const run: RunView = await work.ask(accountId, id, { ...body, knows: page.knows, pick: agentRuns.readPick(body.pick), machineId: (body.machineId ?? null) as MachineId | null, startedBy: person })
          return c.json({ run: page.run(run) })
        })
        app.get('/documents/:id/export', async c => {
          const accountId = await accounts.requireAccount(c)
          const file = await exportFor(accountId, documentParam(c), { nameProject: true, format: c.req.query('format') === 'pdf' ? 'pdf' : undefined, turn: { line: 'downloads', account: accountId, signal: c.req.raw.signal } })
          if (!file) throw notFound()
          return new Response(new Blob([file.bytes as Uint8Array<ArrayBuffer>]), {
            headers: {
              'content-type': file.contentType,
              'content-length': String(file.bytes.byteLength),
              'content-disposition': contentDisposition(file.fileName),
              'cache-control': 'no-store',
              'x-content-type-options': 'nosniff',
            },
          })
        })
      },
    }
  },
}
