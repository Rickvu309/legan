import type { SubagentsEarlierTalks, SubagentsTalk, SubagentsTalkSign } from '../../../../shared/index.ts'
import { newId, type AccountId, type Platform, type Queryable, type RunId, type Tx } from '../../platform/index.ts'
import type { RunsHandle } from '../runs/index.ts'
import type { Reader, WorkspaceHandle } from '../workspace/index.ts'
import { TALKS_SHOWN } from './limits.ts'
import { firstRequest } from './mayWrite.ts'
import { requestIn } from './request.ts'
import { roundsOf, stoppedReviews } from './reviews.ts'
import { standingOf, type Standing } from './rounds.ts'
import { talkOf, type Store } from './store.ts'
import { talksIn, type Pair, type Talk, type TalkRow } from './talkRows.ts'
import { askEnd, isGoing, shownOf, workEnd, type Asking, type RowEnd, type Shown } from './talkState.ts'
import { closedTo } from './titles.ts'
import { toldOf } from './told.ts'
import { synthetic, workItems, type WorkItem } from './work.ts'

type Deps = {
  platform: Pick<Platform, 'db' | 'clock' | 'outbox'>
  store: Pick<Store, 'on' | 'hold' | 'works' | 'askersOf'>
  records: Pick<WorkspaceHandle, 'get'>
  runs: Pick<RunsHandle, 'chats' | 'asks' | 'line' | 'closedRuns' | 'get'>
}
export type Seen = { talk: Talk; shown: Shown; standing: Standing | null; at: Date }

export const TALKS_TOPIC = 'subagents.talks'
const NEEDS = '(needs_you and main_session = $2)'
const CHOSEN = `account_id = $1 and (main_session = $2 or asked_session = $2) order by goes_on or ${NEEDS} desc, changed_at desc, id limit $3`
type TalksChanged = { accountId: AccountId; main: string }

export async function worksIn(q: Queryable, deps: { store: Pick<Store, 'works'>; runs: Pick<RunsHandle, 'chats' | 'line' | 'get'> }, accountId: AccountId, rows: readonly TalkRow[], options: { tx?: Tx } = {}): Promise<ReadonlyMap<string, WorkItem>> {
  const items = new Map<string, WorkItem>()
  for (const main of new Set(rows.map(row => row.main))) for (const item of await workItems(q, deps, accountId, main, rows.filter(row => row.main === main))) if (item.isNewest) items.set(item.line, item)
  for (const main of new Set(rows.flatMap(row => (items.has(row.run) ? [] : [row.main])))) for (const line of await deps.runs.line.of(q, accountId, main)) {
    const run = line.run && !items.has(line.id) && rows.some(row => row.run === line.id) ? await deps.runs.get(accountId, line.run, options) : null
    if (run) items.set(line.id, { line: line.id, progress: synthetic(line, { runId: run.id, state: run.state, text: run.text, error: run.error, reason: run.reason, endedAt: run.endedAt ? new Date(run.endedAt) : null }), isNewest: true, stoppedBy: null })
  }
  return items
}

export function createTalks({ platform: { db, clock, outbox }, store, records, runs }: Deps) {
  const isThere = async (accountId: AccountId, session: string, options: { tx?: Tx }): Promise<boolean> => !!(await records.get(accountId, 'agentSessions', session, options))?.data

  async function askingOf(q: Queryable, accountId: AccountId, main: string, last: TalkRow, isUndecided: boolean): Promise<Asking> {
    const now = (await runs.chats.newest(q, accountId, [main])).get(main)
    const isRead = (await toldOf(q, accountId, main)).some(({ run, what }) => run === last.run && what === 'done')
    return { goesOn: !!now?.goesOn, hasRead: isRead, isSameRequest: isUndecided && !!now && (await firstRequest(q, runs.chats, accountId, now.runId)).run === last.requestRun }
  }

  async function seen(q: Queryable, accountId: AccountId, talks: readonly Talk[], options: { tx?: Tx } = {}): Promise<Seen[]> {
    const rows = [...new Map(talks.flatMap(({ latest, review }) => [...latest, ...review]).map(row => [row.run, row])).values()]
    const works = await worksIn(q, { store, runs }, accountId, rows.filter(({ kind }) => kind === 'work'), options)
    const asks = await runs.asks.read(q, accountId, rows.flatMap(({ kind, run }) => (kind === 'ask' ? [run] : [])))
    const about = [...asks.keys(), ...[...works.values()].flatMap(({ line, progress: { runId } }) => (runId === line ? [] : [runId]))]
    const closed = new Set<string>()
    for (const person of new Set(talks.map(talk => talk.person))) for (const run of await closedTo(runs, { accountId, person, documentId: null }, about, options)) closed.add(run)
    const ends = new Map<string, RowEnd>(rows.map(({ run, kind }) => [run, kind === 'work' ? workEnd(works.get(run), closed.has(works.get(run)?.progress.runId ?? '')) : askEnd(asks.get(run), closed.has(run))]))
    const stopped = await stoppedReviews(q, accountId, talks.flatMap(({ review }) => review[0]?.review ?? []))
    const endedAt = ({ run, at }: TalkRow): Date => asks.get(run)?.endedAt ?? works.get(run)?.progress.endedAt ?? at
    const found: Seen[] = []
    for (const talk of talks) {
      const last = talk.review.at(-1)
      const standing = last ? standingOf(await roundsOf(q, { runs }, accountId, talk.review, options.tx)) : null
      const asking = last ? await askingOf(q, accountId, talk.main, last, standing?.is === 'undecided') : { goesOn: false, hasRead: true, isSameRequest: false }
      const at = new Date(Math.max(...talk.latest.map(row => endedAt(row).getTime())))
      found.push({ talk, shown: shownOf(talk, ends, standing, !!last?.review && stopped.has(last.review), asking), standing, at })
    }
    return found
  }

  async function sign(tx: Tx, accountId: AccountId, sessions: readonly string[]): Promise<void> {
    for (const session of [...new Set(sessions)].toSorted()) {
      await tx.query("select pg_advisory_xact_lock(hashtextextended('subagents:talks:' || $1 || ':' || $2, 0))", [accountId, session])
      const { rows } = await tx.query<{ id: string; rev: number; needsYou: boolean }>(
        `select id, rev, ${NEEDS} as "needsYou" from subagents_talks where ${CHOSEN}`, [accountId, session, TALKS_SHOWN])
      await runs.chats.showTalks(tx, accountId, session, rows.map(({ id, rev, needsYou }): SubagentsTalkSign => ({ id, rev, ...(needsYou && { needsYou: true as const }) })))
    }
  }

  async function refresh(accountId: AccountId, main: string): Promise<void> {
    if (!store.on(accountId) || !(await talksIn(db, accountId, main, 'asks', 1)).length) return
    await db.tx(async tx => {
      await store.hold(tx, accountId, main)
      const known = new Map((await tx.query<{ id: string; shown: string; isOpen: boolean }>('select id, shown, goes_on or needs_you as "isOpen" from subagents_talks where account_id = $1 and main_session = $2', [accountId, main])).rows.map(row => [row.id, row]))
      const all = (await talksIn(tx, accountId, main, 'asks', null)).filter(({ asked }, i) => i < TALKS_SHOWN || (known.get(talkOf(main, asked))?.isOpen ?? true))
      const changed: string[] = []
      for (const { talk: { person, asked, latest, review }, shown } of await seen(tx, accountId, all, { tx })) {
        const id = talkOf(main, asked)
        const now = JSON.stringify([{ ...shown, why: null }, latest.at(-1)!.run, review.at(-1)?.run ?? null, await isThere(accountId, asked, { tx })])
        if (known.get(id)?.shown === now) continue
        await tx.query(
          `insert into subagents_talks (account_id, id, person_id, main_session, asked_session, shown, needs_you, changed_at, goes_on) values ($1, $2, $3, $4, $5, $6, $7, $8, $9)
           on conflict (account_id, id) do update set rev = subagents_talks.rev + 1, shown = excluded.shown, needs_you = excluded.needs_you, goes_on = excluded.goes_on, changed_at = excluded.changed_at`,
          [accountId, id, person, main, asked, now, shown.needsYou, clock.now(), isGoing(shown)],
        )
        changed.push(asked)
      }
      if (changed.length) await sign(tx, accountId, [main, ...changed])
    })
  }

  async function split({ workspace, person }: Reader, session: string): Promise<{ all: Talk[]; chosen: Seen[] }> {
    const all = (await talksIn(db, workspace, session, 'either', null)).filter(talk => talk.person === person)
    if (!all.length) return { all, chosen: [] }
    const places = new Map((await db.query<{ id: string }>(`select id from subagents_talks where ${CHOSEN}`, [workspace, session, null])).rows.map(({ id }, i) => [id, i]))
    const placeOf = ({ main, asked }: Talk): number => places.get(talkOf(main, asked)) ?? -1
    const first = all.toSorted((a, b) => placeOf(a) - placeOf(b)).slice(0, TALKS_SHOWN)
    const since = await lastWords(workspace, session)
    return { all, chosen: (await seen(db, workspace, first)).filter(({ talk, shown, at }) => isGoing(shown) || (shown.needsYou && talk.main === session) || !since || at >= since) }
  }

  async function lastWords(accountId: AccountId, session: string): Promise<Date | null> {
    const turns = await runs.chats.progress(db, accountId, [session])
    const last = turns.findLast(({ writtenBy }) => !writtenBy)
    const request = last && requestIn(turns)(last)
    return turns.find(({ runId }) => runId === request)?.createdAt ?? null
  }

  async function rowsOf(accountId: AccountId, list: readonly Seen[], session: string): Promise<SubagentsTalk[]> {
    const rows: (SubagentsTalk | null)[] = []
    for (const one of list) rows.push(await rowOf(accountId, one, session))
    return rows.filter(row => row !== null)
  }

  return {
    seen,
    refresh,

    changed: (tx: Tx, accountId: AccountId, main: string): Promise<void> => outbox.add(tx, TALKS_TOPIC, newId('req'), { accountId, main } satisfies TalksChanged),

    listen(): void {
      outbox.on<TalksChanged>(TALKS_TOPIC, ({ payload }) => refresh(payload.accountId, payload.main))
    },

    async shown(reader: Reader, session: string): Promise<{ talks: SubagentsTalk[]; earlierTalks?: number } | null> {
      const { all, chosen } = await split(reader, session)
      const talks = await rowsOf(reader.workspace, chosen, session)
      return all.length ? { talks, ...(all.length > chosen.length && { earlierTalks: all.length - chosen.length }) } : null
    },

    async earlier(reader: Reader, session: string, before: string | null): Promise<SubagentsEarlierTalks> {
      const { all, chosen } = await split(reader, session)
      const listed = new Set(chosen.map(({ talk }) => talkOf(talk.main, talk.asked)))
      const rest = all.filter(({ main, asked, latest }) => !listed.has(talkOf(main, asked)) && (before === null || BigInt(latest.at(-1)!.n) < BigInt(before)))
      const page = rest.slice(0, TALKS_SHOWN)
      return { talks: await rowsOf(reader.workspace, await seen(db, reader.workspace, page), session), before: rest.length > page.length ? page.at(-1)!.latest.at(-1)!.n : null }
    },

    rowOf,

    async pairs({ workspace, person }: Reader, session: string): Promise<(Pair & { id: string })[]> {
      return (await talksIn(db, workspace, session, 'either', null)).flatMap(talk => (talk.person === person ? [{ id: talkOf(talk.main, talk.asked), main: talk.main, asked: talk.asked }] : []))
    },

    async removed(accountId: AccountId, session: string): Promise<void> {
      await db.tx(async tx => {
        await store.hold(tx, accountId, session)
        const { rows } = await tx.query<{ asked: string }>('delete from subagents_talks where account_id = $1 and main_session = $2 returning asked_session as asked', [accountId, session])
        await sign(tx, accountId, rows.map(({ asked }) => asked))
      })
      for (const main of new Set((await store.askersOf(db, accountId, session)).map(row => row.main))) await refresh(accountId, main)
    },
  }

  async function rowOf(accountId: AccountId, { talk: { main, asked, latest }, shown, at }: Seen, session: string): Promise<SubagentsTalk | null> {
    const isAsking = main === session
    const other = isAsking ? asked : main
    const run = isAsking ? await answererOf(accountId, latest.at(-1)!) : latest.at(-1)!.mainRun
    const agent = run && (await runs.chats.agentsOf(db, accountId, [run])).get(run)
    return agent ? { id: talkOf(main, asked), chat: await isThere(accountId, other, {}) ? other : null, agent, asks: isAsking ? 'this' : 'other', ...shown, at: at.toISOString() } : null
  }

  async function answererOf(accountId: AccountId, { kind, run, asked }: TalkRow): Promise<RunId | null> {
    return kind === 'ask' ? run : (await runs.chats.newest(db, accountId, [asked])).get(asked)?.runId ?? null
  }
}

export type Talks = ReturnType<typeof createTalks>
