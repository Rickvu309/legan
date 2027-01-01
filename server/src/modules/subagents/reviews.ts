import type { AccountId, Platform, Queryable, RunId, Tx } from '../../platform/index.ts'
import type { RunsHandle } from '../runs/index.ts'
import { endsOf } from './askEnds.ts'
import { roundText } from './askText.ts'
import { NOT_TAKEN_MS } from './limits.ts'
import { closedByNo } from './mayWrite.ts'
import { standingOf, verdictIn, type Round, type Standing } from './rounds.ts'
import type { StillGoes } from './stillGoes.ts'
import { filesOf, type AskRow, type Store } from './store.ts'
import { closedTo } from './titles.ts'
import { toldOf } from './told.ts'

export type Pair = { accountId: AccountId; main: string; asked: string; request: string }
export type Review = { id: string; round: number; standing: Standing }
type NewReview = Pair & { id: string; person: AccountId; at: Date }
type Reads = { runs: Pick<RunsHandle, 'asks' | 'closedRuns' | 'chats'> }

const OVER: ReadonlySet<string> = new Set(['done', 'failed', 'stopped'])
const NO_POINTS = { isAgreed: false, points: [] }

const knows = (row: AskRow, before: AskRow): boolean => filesOf(before).every(file => filesOf(row).some(({ id, document }) => id === file.id && document === file.document))

export async function roundsOf(q: Queryable, { runs }: Reads, accountId: AccountId, rows: readonly AskRow[], tx?: Tx): Promise<Round[]> {
  const ids = rows.map(({ run }) => run)
  if (!ids.length) return []
  const ends = await runs.asks.read(q, accountId, ids)
  const closed = new Set<string>()
  for (const person of new Set(rows.map(({ startedBy }) => startedBy))) for (const run of await closedTo(runs, { accountId, person, documentId: null }, rows.flatMap(row => (row.startedBy === person ? [row.run] : [])), tx ? { tx } : {})) closed.add(run)
  return rows.map((row, i) => {
    const { run } = row
    const end = ends.get(run)
    return { run, verdict: end?.state !== 'done' ? null : closed.has(run) ? NO_POINTS : verdictIn(end.text ?? ''), forgets: new Set(rows.slice(0, i).flatMap(before => (knows(row, before) ? [] : [before.run]))) }
  })
}

export async function isStopped(q: Queryable, { accountId, main, asked, request }: Pair): Promise<boolean> {
  const { rows } = await q.query<{ is: boolean }>(
    `select exists (select 1 from subagents_reviews where account_id = $1 and main_session = $2 and asked_session = $3 and request_run = $4 and stopped_at is not null)
       or exists (select 1 from subagents_asks where account_id = $1 and main_session = $2 and asked_session = $3 and request_run = $4 and stopped_by = 'person') as is`,
    [accountId, main, asked, request],
  )
  return !!rows[0]?.is
}

export async function reviewNow(q: Queryable, deps: Reads, { accountId, asked, request }: Pair, all: readonly AskRow[], tx?: Tx): Promise<{ id: string; standing: Standing } | null> {
  const rows = all.filter(row => row.asked === asked && row.requestRun === request && row.review)
  const id = rows.at(-1)?.review
  return id ? { id, standing: standingOf(await roundsOf(q, deps, accountId, rows.filter(row => row.review === id), tx)) } : null
}

export async function addReview(tx: Tx, { id, accountId, person, main, asked, request, at }: NewReview): Promise<void> {
  await tx.query('insert into subagents_reviews (id, account_id, person_id, main_session, asked_session, request_run, created_at) values ($1, $2, $3, $4, $5, $6, $7) on conflict (id) do nothing', [id, accountId, person, main, asked, request, at])
}

export async function forgetReviews(tx: Tx, accountId: AccountId, session: string): Promise<void> {
  await tx.query('delete from subagents_reviews where account_id = $1 and (main_session = $2 or asked_session = $2)', [accountId, session])
}

export const stoppedReviews = async (q: Queryable, accountId: AccountId, reviews: readonly string[]): Promise<ReadonlySet<string>> =>
  new Set(!reviews.length ? [] : (await q.query<{ id: string }>('select id from subagents_reviews where account_id = $1 and id = any($2) and stopped_at is not null', [accountId, reviews])).rows.map(({ id }) => id))

export async function reviewNotes(q: Queryable, deps: Reads & Parameters<typeof closedByNo>[1], accountId: AccountId, main: string, rows: readonly AskRow[], tx?: Tx): Promise<Map<RunId, string>> {
  const reviewed = rows.filter(({ review }) => review)
  if (!reviewed.length) return new Map()
  const rounds = new Map((await roundsOf(q, deps, accountId, reviewed, tx)).map(round => [round.run, round]))
  const stopped = await stoppedReviews(q, accountId, reviewed.map(({ review }) => review!))
  const closedBy = async ({ review, asked, mainRun, startedBy: person }: AskRow): Promise<'stop' | 'no' | null> => (stopped.has(review!) ? 'stop' : await closedByNo(q, deps, { accountId, main, person, asked, run: mainRun }, tx) ? 'no' : null)
  const newest = new Map<RunId, Awaited<ReturnType<typeof closedBy>>>()
  for (const row of new Map(reviewed.map(one => [one.review, one])).values()) newest.set(row.run, await closedBy(row))
  return new Map(reviewed.flatMap(({ run, review }, i): [RunId, string][] => {
    if (!rounds.get(run)?.verdict) return []
    const soFar = reviewed.slice(0, i + 1).flatMap(row => (row.review === review ? [rounds.get(row.run)!] : []))
    return [[run, roundText(standingOf(soFar), newest.get(run) ?? null)]]
  }))
}

type Deps = Reads & {
  platform: Pick<Platform, 'db' | 'clock'>
  store: Pick<Store, 'hold' | 'asks' | 'works' | 'askersOf' | 'stopped'>
  runs: Pick<RunsHandle, 'asks' | 'chats' | 'closedRuns' | 'line'>
  stillGoes: StillGoes
  lookLater: (tx: Tx, accountId: AccountId, mainSession: string, at: Date) => Promise<void>
}

export const TALK_STOPPED = 'talk_stopped'

export const createTalkStop = ({ platform: { db, clock }, store, runs, stillGoes, lookLater }: Deps) => {
  async function stopIn(tx: Tx, accountId: AccountId, main: string, asked: string, until: Date): Promise<boolean> {
    await store.hold(tx, accountId, main)
    const all = (await store.asks(tx, accountId, main)).filter(row => row.asked === asked)
    const request = all.findLast(row => row.at <= until)?.requestRun
    const rows = all.filter(row => row.requestRun === request)
    const last = rows.at(-1)
    if (!last || !request) return false
    const ends = await endsOf(tx, { runs, clock }, accountId, rows)
    const open = rows.filter(({ run }) => !OVER.has(ends.get(run)?.state ?? 'done')).map(({ run }) => run)
    const isNews = !(await toldOf(tx, accountId, main)).some(({ run }) => run === last.run)
    const failed = isNews && ends.get(last.run)?.state === 'failed' ? [last.run] : []
    const goesOn = open.length > 0 || isNews || await stillGoes(tx, accountId, { main, request, by: last.mainRun })
    const { rowCount } = goesOn ? await stopReview(tx, { accountId, main, asked, request }, rows) : { rowCount: 0 }
    if (open.length || failed.length) await store.stopped(tx, accountId, [...open, ...failed], 'person')
    if (open.length) await runs.asks.stop(tx, accountId, open, NOT_TAKEN_MS)
    if (!open.length && !rowCount) return false
    await lookLater(tx, accountId, main, clock.now())
    return true
  }

  async function stopWaiting(tx: Tx, accountId: AccountId, main: string, asked: string): Promise<boolean> {
    await store.hold(tx, accountId, main)
    const rows = (await store.works(tx, accountId, main)).filter(row => row.asked === asked)
    const taken = await runs.line.stop(tx, accountId, rows.map(({ run }) => run), TALK_STOPPED)
    if (!taken.length) return false
    await store.stopped(tx, accountId, taken as RunId[], 'person')
    await lookLater(tx, accountId, main, clock.now())
    return true
  }

  async function stopReview(tx: Tx, pair: Pair, rows: readonly AskRow[]): Promise<{ rowCount: number | null }> {
    const now = await reviewNow(tx, { runs }, pair, rows, tx)
    if (!now || now.standing.is === 'agreed' || now.standing.is === 'undecided') return { rowCount: 0 }
    return tx.query('update subagents_reviews set stopped_at = $3 where account_id = $1 and id = $2 and stopped_at is null', [pair.accountId, now.id, clock.now()])
  }

  const stopTalk = async (accountId: AccountId, main: string, asked: string): Promise<boolean> => {
    const isEnded = await db.tx(tx => stopIn(tx, accountId, main, asked, clock.now()))
    return await db.tx(tx => stopWaiting(tx, accountId, main, asked)) || isEnded
  }

  const afterAsked = async ({ accountId, sessionId, runId }: { accountId: AccountId; sessionId: string; runId: RunId }): Promise<void> => {
    const mains = [...new Set((await store.askersOf(db, accountId, sessionId)).map(({ main }) => main))]
    if (!mains.length) return
    const run = (await runs.chats.progress(db, accountId, [sessionId])).find(one => one.runId === runId)
    if (!run?.stopAsked || run.isMoved) return
    const until = run.endedAt ?? clock.now()
    for (const main of mains) await db.tx(tx => stopIn(tx, accountId, main, sessionId, until))
  }

  return { stopTalk, afterAsked }
}
