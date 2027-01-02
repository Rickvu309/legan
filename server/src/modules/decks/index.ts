import { createHash, randomBytes } from 'node:crypto'
import type { Context } from 'hono'
import { HttpError, parseId, takesUpTo, type AccountId, type Env, type Module, type RunId, type Tx } from '../../platform/index.ts'
import { listed } from '../../platform/agents/agentList.ts'
import { identity } from '../identity/index.ts'
import { runs, type RunsHandle, type RunView } from '../runs/index.ts'
import { createEngine, DeckEngineError, missedPicture, type EngineRequest, type DeckFile, type DeckOutline, type PaintedDeck, type SlideEdit, type EditOutcome } from './engine.ts'
import { mayFit, type OldSlides } from './legacyReader.ts'
import { DECK_FONT } from './look.ts'
import toolList from './toolList.json' with { type: 'json' }
import { asksForDeck } from './wants.ts'
import { MAX_DECK_BYTES } from './wire.ts'

type ToolsRun = Parameters<Parameters<RunsHandle['tools']>[0]>[1]

export { asksForDeck, DECK_FONT, DeckEngineError }
export type { DeckFile }

type DeckDraft = { deck: DeckFile; rev: number; complete: boolean; beganEmpty: boolean }
type DeckTarget = { deck: DeckFile | null; title: string; opened?: (tx: Tx) => Promise<void> }
type TargetRun = { runId: string; readDocument(id: string, rev: number): Promise<void> } & Pick<RunView, 'sessionId' | 'issueId' | 'documentId' | 'message' | 'tool'>

export type DecksHandle = {
  on: boolean
  check(accountId: AccountId, deck: unknown): Promise<DeckFile | null>
  fromSlides(accountId: AccountId, key: string, old: OldSlides): Promise<DeckFile | null>
  outline(accountId: AccountId, deck: DeckFile): Promise<DeckOutline>
  paint(accountId: AccountId, key: string, deck: DeckFile): Promise<PaintedDeck>
  edit(accountId: AccountId, deck: DeckFile, edit: SlideEdit): Promise<EditOutcome>
  file(accountId: AccountId, kind: 'pptx' | 'pdf', deck: DeckFile): Promise<Uint8Array>
  draft(accountId: AccountId, runId: string): Promise<DeckDraft | null>
  hasDraft(tx: Tx, accountId: AccountId, runId: string): Promise<boolean>
  kept(tx: Tx, accountId: AccountId, runId: string): Promise<void>
  targets(provider: (accountId: AccountId, run: TargetRun, options: { tx: Tx }) => Promise<DeckTarget | null>): void
}

const TOOLS = ['airdesign_execute', 'airdesign_read_skill', 'airdesign_get_app_state', 'airdesign_stop_run', 'airdesign_undo_run']
const DECK_TOOLS = TOOLS.map(name => `mcp__legan__${name}`)
const METHODS = ['initialize', 'notifications/initialized', 'ping', 'server/discover', 'tools/list', 'tools/call', 'subscriptions/listen']
const nameIn = (names: readonly string[], name: unknown): string | undefined => (name === undefined ? undefined : names.find(each => each === name) ?? 'other')

const TOOLS_PATH = '/api/decks/tools'
const DECK_RUNNER = [0, 2, 21]
const MAX_REQUEST_BYTES = 4_000_000
const PAINTED_KEPT = 20
const PASSED_HEADERS = new Set(['content-type', 'mcp-session-id', 'mcp-protocol-version', 'cache-control'])

const sha256 = (value: string) => createHash('sha256').update(value).digest('hex')
const notFound = () => new HttpError(404, 'not_found', 'Nothing is here.')
const closed = () => new HttpError(401, 'deck_closed', 'This deck is closed, because the run that was building it has ended.')

function atLeast(version: string | null, least: readonly number[]): boolean {
  const have = /^(\d+)\.(\d+)\.(\d+)/.exec(version ?? '')?.slice(1).map(Number)
  if (!have) return false
  const at = least.findIndex((part, i) => part !== have[i])
  return at < 0 || (have[at] as number) > (least[at] as number)
}

const TOO_LARGE = 'That change was too large for the slide tools, so it was not made. The deck is as it was before it. Make the change in smaller steps, with fewer slides or screenshots at a time.'

const FAILED: Readonly<Record<string, string>> = {
  no_slot: 'Legan is building too many decks just now, so that change was not made. Send it again.',
  over_message: TOO_LARGE,
  over_text: TOO_LARGE,
  over_waiting: TOO_LARGE,
  over_from_painter: TOO_LARGE,
  timeout: 'That change took too long, so it was not made. The deck is as it was before it. Make the change in smaller steps.',
  limit: 'That change asked for something the slide tools may not do, so it was not made. The deck is as it was before it. Make the change in another way.',
  stopped: 'Legan is restarting, so that change was not made. The deck is as it was before it. Send it again.',
}

const SWITCHED_OFF = 'The slide tools were switched off while you worked, and they will not come back in this run. Do not call them again. If you were told how to save slides as deck.json, make the whole deck again that way, with everything you already worked out: Legan keeps that file and drops the unfinished one. If you were changing a deck that already exists, change nothing. In your reply, say only what the person has now. Do not name these tools, and do not ask the person to connect or sign in to anything.'

type Asked = { id: unknown; method: string; tool: string | undefined }

function notMade(asked: Asked | null, status: 409 | 413 | 503, text: string): Response {
  if (asked?.method !== 'tools/call') throw new HttpError(status, 'deck_call_failed', text)
  return Response.json({ jsonrpc: '2.0', id: asked.id, result: { resultType: 'complete', content: [{ type: 'text', text }], isError: true } })
}

function methodOf(body: Uint8Array): Asked | null {
  try {
    const { id, method, params } = JSON.parse(new TextDecoder().decode(body)) as { id?: unknown; method?: unknown; params?: { name?: unknown } }
    return typeof method === 'string' ? { id: id ?? null, method: method.slice(0, 60), tool: nameIn(TOOLS, params?.name) } : null
  } catch {
    return null
  }
}

type DraftRow = { run_id: string; account_id: AccountId; session_id: string; document_id: string | null; title: string; deck: DeckFile | null; rev: number }

const tokenOf = (c: Context<Env>): string => {
  const token = /^Bearer (deck_[\w-]{43})$/.exec(c.req.header('authorization') ?? '')?.[1]
  if (!token || c.req.header('origin') !== undefined || c.req.header('cookie') !== undefined) throw closed()
  return sha256(token)
}

export const decks: Module<DecksHandle> = {
  name: 'decks',
  migrations: new URL('./migrations/', import.meta.url),
  start(platform, use) {
    const { db, clock, log } = platform
    const accounts = use(identity)
    const agentRuns = use(runs)
    const engine = createEngine(platform.config.decks, log)
    platform.shutdown.addEventListener('abort', () => engine.end(), { once: true })
    let target: ((accountId: AccountId, run: TargetRun, options: { tx: Tx }) => Promise<DeckTarget | null>) | null = null
    const painted = new Map<string, Promise<PaintedDeck>>()

    let outlined: { key: string; made: Promise<DeckOutline> } | null = null
    const outlineOf = (accountId: AccountId, key: string, deck: DeckFile): Promise<DeckOutline> => {
      if (outlined?.key === key) return outlined.made
      const made = engine.outline(accountId, deck)
      outlined = { key, made }
      made.catch(() => { if (outlined?.made === made) outlined = null })
      return made
    }

    const read = new Map<string, Promise<DeckFile | null>>()
    const fromSlides: DecksHandle['fromSlides'] = (accountId, key, old) => {
      const held = read.get(key)
      if (held) return held
      const convert = async () => {
        const began = performance.now()
        try {
          const design = mayFit(old) && (await engine.fromSlides(accountId, old))
          if (design) {
            log.info('decks.old_read', { slides: old.slides.length, ms: Math.round(performance.now() - began) })
            return design
          }
          log.info('decks.stays_old', { reason: design === null ? 'not_whole' : 'too_large' })
        } catch (error) {
          read.delete(key)
          log.warn('decks.stays_old', error instanceof DeckEngineError ? error.kind : { reason: 'other' })
          throw error
        }
        return null
      }
      const made = convert()
      read.set(key, made)
      for (const first of [...read.keys()].slice(0, -PAINTED_KEPT)) read.delete(first)
      return made
    }

    const paint = (accountId: AccountId, key: string, deck: DeckFile): Promise<PaintedDeck> => {
      const held = painted.get(key)
      if (held) return held
      const made = engine.paint(accountId, deck)
      painted.set(key, made)
      made.catch(() => painted.delete(key))
      for (const old of [...painted.keys()].slice(0, -PAINTED_KEPT)) painted.delete(old)
      return made
    }

    async function begin(tx: Tx, run: ToolsRun): Promise<DeckTarget | null> {
      const agent = listed(run.agent)
      if (!platform.config.decks.on || run.factory || run.mode === 'chat' || !agent?.can.slideTools || !atLeast(run.runnerVersion, DECK_RUNNER) || !atLeast(run.agentVersion, agent.oldest.split('.').map(Number))) return null
      const wanted = await target?.(run.accountId, run, { tx })
      if (!wanted) return null
      run.expects('slides')
      return wanted
    }

    agentRuns.tools(async (tx, run) => {
      const wanted = await begin(tx, run)
      if (!wanted) return null
      const token = `deck_${randomBytes(32).toString('base64url')}`
      const now = clock.now()
      const { rows: drafts } = await tx.query<{ first: boolean }>(
        `insert into decks_drafts (run_id, account_id, session_id, document_id, title, token_hash, deck, began_empty, created_at, updated_at) values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $9)
         on conflict (run_id) do update set token_hash = excluded.token_hash, complete_rev = null, updated_at = excluded.updated_at
         returning xmax = 0 as first`,
        [run.runId, run.accountId, run.sessionId, run.documentId, wanted.title, sha256(token), wanted.deck && JSON.stringify(wanted.deck), wanted.deck === null, now],
      )
      if (drafts[0]?.first) await wanted.opened?.(tx)
      engine.close(run.runId)
      engine.warm(run.accountId, run.runId)
      return { path: TOOLS_PATH, token, allow: DECK_TOOLS }
    }, { path: TOOLS_PATH, ...toolList }, async (tx, run) => void await begin(tx, run))

    agentRuns.slidesReady(async (accountId, runId) => {
      await db.query('update decks_drafts set complete_rev = rev where account_id = $1 and run_id = $2 and rev > 0', [accountId, runId])
    })

    const draftOf = async (tokenHash: string): Promise<DraftRow | null> => {
      const { rows } = await db.query<DraftRow>('select run_id, account_id, session_id, document_id, title, deck, rev from decks_drafts where token_hash = $1', [tokenHash])
      const row = rows[0]
      const run = row && (await agentRuns.get(row.account_id, row.run_id as RunId))
      return row && run?.state === 'running' ? row : null
    }
    const openDraft = async (tokenHash: string) => (platform.config.decks.on ? draftOf(tokenHash) : null)

    const turns = new Map<string, Promise<unknown>>()
    const inTurn = <T>(runId: string, work: () => Promise<T>): Promise<T> => {
      const mine = (turns.get(runId) ?? Promise.resolve()).then(work)
      const settled = mine
        .catch(() => null)
        .finally(() => {
          if (turns.get(runId) === settled) turns.delete(runId)
        })
      turns.set(runId, settled)
      return mine
    }

    const unfinished = async (row: DraftRow): Promise<DeckFile | null> => {
      const { rows } = await db.query<{ run_id: string; deck: DeckFile }>(
        'select run_id, deck from decks_drafts where account_id = $1 and session_id = $2 and run_id <> $3 and document_id is not distinct from $4 and rev > 0 and not kept and began_empty order by updated_at desc limit 5',
        [row.account_id, row.session_id, row.run_id, row.document_id],
      )
      const shut = await agentRuns.closedRuns(row.account_id, rows.map(begun => begun.run_id), { asked: row.document_id })
      return rows.find(begun => !shut.has(begun.run_id))?.deck ?? null
    }

    const save = (row: DraftRow, tokenHash: string, deck: string): Promise<'saved' | 'closed' | 'behind'> => db.tx(async tx => {
      if (!(await agentRuns.holdRunning(tx, row.account_id, row.run_id as RunId))) return 'closed'
      const { rows } = await tx.query<{ rev: number }>('select rev from decks_drafts where run_id = $1 and token_hash = $2 for update', [row.run_id, tokenHash])
      if (!rows[0]) return 'closed'
      if (rows[0].rev !== row.rev) return 'behind'
      await tx.query('update decks_drafts set deck = $2, rev = rev + 1, updated_at = $3 where run_id = $1', [row.run_id, deck, clock.now()])
      return 'saved'
    })

    const change = async (tokenHash: string, request: EngineRequest, asked: Asked | null, signal: AbortSignal): Promise<Response> => {
      const row = await openDraft(tokenHash)
      if (!row) throw closed()
      const runId = row.run_id
      const open = async () => (await openDraft(tokenHash)) !== null
      const began = performance.now()
      const report = (event: string, more: object) => log[event === 'decks.call' ? 'info' : 'warn'](event, { runId, method: nameIn(METHODS, asked?.method), tool: asked?.tool, ms: Math.round(performance.now() - began), ...more })
      let reply
      try {
        reply = await engine.request({ account: row.account_id, runId, request, rev: row.rev, deck: async start => row.deck ?? (await unfinished(row)) ?? start(row.title), open, signal })
      } catch (error) {
        if (!(error instanceof DeckEngineError)) throw error
        report('decks.call_failed', error.kind)
        if (error.reason === 'closed' || error.reason === 'left') throw closed()
        return notMade(asked, 503, FAILED[error.reason] ?? 'That change could not be made. The deck is as it was before it. Try it again, or in smaller steps.')
      }
      if (reply.changed) {
        const deck = JSON.stringify(reply.changed)
        if (Buffer.byteLength(deck) > MAX_DECK_BYTES) {
          engine.close(runId)
          return notMade(asked, 413, 'The deck has grown too large, so this change was not kept. Use fewer slides or simpler drawings.')
        }
        const saved = await save(row, tokenHash, deck)
        if (saved !== 'saved') {
          engine.close(runId)
          if (saved === 'closed') throw closed()
          report('decks.call_behind', { rev: row.rev })
          return notMade(asked, 409, 'The deck changed at the same moment, so this change was not kept. Read the slide again, then make the change once more.')
        }
        engine.saved(runId, row.rev + 1)
      }
      report('decks.call', { changed: reply.changed !== null })
      const unseen = missedPicture(reply.body)
      if (unseen) log.error('decks.no_picture', { runId, tool: asked?.tool, ...unseen })
      return new Response(reply.body.byteLength ? (reply.body as Uint8Array<ArrayBuffer>) : null, { status: reply.status, headers: reply.headers.filter(([name]) => PASSED_HEADERS.has(name)) })
    }

    const tools = async (c: Context<Env>): Promise<Response> => {
      const tokenHash = tokenOf(c)
      const row = await draftOf(tokenHash)
      if (!row) throw closed()
      const body = new Uint8Array(await c.req.arrayBuffer())
      const asked = methodOf(body)
      if (!platform.config.decks.on) return notMade(asked, 503, SWITCHED_OFF)
      if (asked?.method === 'subscriptions/listen') return c.json({ jsonrpc: '2.0', id: asked.id, error: { code: -32601, message: 'These tools do not send updates.' } })
      const headers = [...c.req.raw.headers].filter(([name]) => name !== 'authorization' && name !== 'content-length')
      return inTurn(row.run_id, () => change(tokenHash, { url: `https://legan.app${TOOLS_PATH}`, method: c.req.method, headers, body }, asked, c.req.raw.signal))
    }

    const draft: DecksHandle['draft'] = async (accountId, runId) => {
      const { rows } = await db.query<{ deck: DeckFile; rev: number; complete: boolean; beganEmpty: boolean }>('select deck, rev, complete_rev is not null as complete, began_empty as "beganEmpty" from decks_drafts where account_id = $1 and run_id = $2 and rev > 0', [accountId, runId])
      return rows[0] ?? null
    }

    return {
      get on() {
        return platform.config.decks.on
      },
      check: engine.check,
      fromSlides,
      outline: engine.outline,
      paint,
      edit: engine.edit,
      file: engine.file,
      draft,
      hasDraft: async (tx, accountId, runId) => (await tx.query('select 1 from decks_drafts where account_id = $1 and run_id = $2 and rev > 0', [accountId, runId])).rowCount > 0,
      async kept(tx, accountId, runId) {
        await tx.query('update decks_drafts set kept = true where account_id = $1 and run_id = $2', [accountId, runId])
        engine.close(runId)
      },
      targets(provider) {
        if (target) throw new Error('decks already has a target provider')
        target = provider
      },
      routes(app) {
        app.all('/decks/tools', takesUpTo(MAX_REQUEST_BYTES, 'This change to the deck is too large. Make it in smaller steps.'), c => tools(c))
        app.get('/decks/runs/:id', async c => {
          const { workspace: accountId, person } = await accounts.requireReader(c)
          const runId = parseId('run', c.req.param('id'))
          const found = runId && (await agentRuns.openToStarter(accountId, runId, person)) && (await draft(accountId, runId))
          if (!found) throw notFound()
          c.header('cache-control', 'no-store')
          const [drawn, outline] = await Promise.all([paint(accountId, `run:${runId}:${found.rev}`, found.deck), outlineOf(accountId, `${runId}:${found.rev}`, found.deck)])
          if (!await agentRuns.openToStarter(accountId, runId, person)) throw notFound()
          const ready = new Set(outline.filter(slide => slide.texts.length > 1).map(slide => slide.id))
          return c.json({ rev: found.rev, waiting: engine.waiting(runId), ...drawn, slides: drawn.slides.map(({ texts: _texts, charts: _charts, ...slide }) => ({ ...slide, ready: ready.has(slide.id) })) })
        })
      },
    }
  },
}
