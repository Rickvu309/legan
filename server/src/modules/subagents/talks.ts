import { waitingForConsent } from './workConsent.ts'
import type { SubagentsEarlierTalks, SubagentsTalk, SubagentsTalkSign } from '../../../../shared/index.ts'
import { createHash } from 'node:crypto'
import { newId, type AccountId, type Platform, type Queryable, type RunId, type Tx } from '../../platform/index.ts'
import type { RunsHandle } from '../runs/index.ts'
import type { Reader, WorkspaceHandle } from '../workspace/index.ts'
import { endsOf } from './askEnds.ts'
import { TALKS_SHOWN } from './limits.ts'
import { firstRequest, shutBy } from './mayWrite.ts'
import { requestIn } from './request.ts'
import { reachIn } from './rights.ts'
import type { StillGoes } from './stillGoes.ts'
import { roundsOf, stoppedReviews } from './reviews.ts'
import { standingOf, type Standing } from './rounds.ts'
import { talkOf, type Store } from './store.ts'
import { createOwnPairs, isThere as isChatThere } from './talkPairs.ts'
import { rowsOfTalks, talksIn, type Pair, type Talk, type TalkRow } from './talkRows.ts'
import { askEnd, isGoing, shownOf, workEnd, type Asking, type RowEnd, type Shown } from './talkState.ts'
import { closedTo } from './titles.ts'
import { synthetic, workItems, type WorkDeps, type WorkItem } from './work.ts'
import type { Follow } from './workEnds.ts'

type Deps = {
  platform: Pick<Platform, 'db' | 'clock' | 'outbox'>
  store: Pick<Store, 'on' | 'hold' | 'works' | 'begun' | 'goesOnIn' | 'askersOf' | 'latest'>
  records: Pick<WorkspaceHandle, 'get'>
  stillGoes: StillGoes
  follow: Follow
  runs: Pick<RunsHandle, 'chats' | 'asks' | 'line' | 'closedRuns' | 'get' | 'search'>
}
export type Seen = { talk: Talk; shown: Shown; standing: Standing | null; at: Date; closed: string }

export const TALKS_TOPIC = 'subagents.talks'
export const CLOSED_TOPIC = 'subagents.talks.closed'
const NEEDS = '(needs_you and main_session = $2)'
const CHOSEN = `account_id = $1 and (main_session = $2 or asked_session = $2) order by goes_on or ${NEEDS} desc`
type Settings = Parameters<typeof reachIn>[0]
type TalksChanged = { accountId: AccountId; main: string; closed?: true }

const runsBehind = ({ run, mainRun }: TalkRow, works: ReadonlyMap<string, WorkItem>): string[] => [mainRun, works.get(run)?.progress.runId ?? run]

function markOf(rows: readonly TalkRow[], works: ReadonlyMap<string, WorkItem>, closed: ReadonlySet<string>): string {
  const runs = [...new Set(rows.flatMap(row => runsBehind(row, works)))].filter(run => closed.has(run)).toSorted()
  return runs.length ? createHash('sha256').update(runs.join('\n')).digest('hex').slice(0, 16) : ''
}

export async function worksIn(q: Queryable, deps: WorkDeps & { runs: Pick<RunsHandle, 'get'> }, accountId: AccountId, rows: readonly TalkRow[], options: { tx?: Tx } = {}): Promise<ReadonlyMap<string, WorkItem>> {
  const items = new Map<string, WorkItem>()
  for (const main of new Set(rows.map(row => row.main))) for (const item of await workItems(q, deps, accountId, main, { these: rows.filter(row => row.main === main), isShown: true, ...options })) if (item.isNewest) items.set(item.line, item)
  for (const main of new Set(rows.flatMap(row => (items.has(row.run) ? [] : [row.main])))) for (const line of await deps.runs.line.of(q, accountId, main)) {
    const run = line.run && !items.has(line.id) && rows.some(row => row.run === line.id) ? await deps.runs.get(accountId, line.run, options) : null
    if (run) items.set(line.id, { line: line.id, progress: synthetic(line, { runId: run.id, state: run.state, text: run.text, error: run.error, reason: run.reason, endedAt: run.endedAt ? new Date(run.endedAt) : null }), isNewest: true, stoppedBy: null })
  }
  await waitingForConsent(q, accountId, items)
  return items
}

export function createTalks({ platform: { db, clock, outbox }, store, records, runs, stillGoes, follow }: Deps) {
  const isThere = (accountId: AccountId, session: string, options: { tx?: Tx }): Promise<boolean> => isChatThere({ records }, accountId, session, options)
  const ownPairs = createOwnPairs({ records, runs })

  async function askingOf(q: Queryable, accountId: AccountId, main: string, last: TalkRow, is: Standing['is'] | undefined, tx?: Tx): Promise<Asking> {
    const goes = (at: Tx) => stillGoes(at, accountId, { main, request: last.requestRun, by: last.mainRun })
    if (is === 'open') {
      const shut = await shutBy(q, { db, records, runs, store }, { accountId, main, person: last.startedBy, asked: last.asked, run: last.mainRun }, tx)
      const goesOn = shut !== 'no' && await (tx ? goes(tx) : db.tx(goes))
      return { goesOn: goesOn && !shut, isSameRequest: false, ...(shut && (goesOn || shut === 'no') && { shutBy: shut }) }
    }
    const now = is === 'undecided' ? (await runs.chats.newest(q, accountId, [main])).get(main) : undefined
    return { goesOn: false, isSameRequest: !!now && (await firstRequest(q, runs.chats, accountId, now.runId)).run === last.requestRun }
  }

  async function seen(q: Queryable, accountId: AccountId, talks: readonly Talk[], options: { tx?: Tx } = {}): Promise<Seen[]> {
    const rows = [...new Map(talks.flatMap(({ latest, review }) => [...latest, ...review]).map(row => [row.run, row])).values()]
    const works = await worksIn(q, { store, runs, follow }, accountId, rows.filter(({ kind }) => kind === 'work'), options)
    const asks = await endsOf(q, { runs, clock }, accountId, rows.filter(({ kind }) => kind === 'ask'))
    const about = [...asks.keys(), ...[...works.values()].flatMap(({ line, progress: { runId } }) => (runId === line ? [] : [runId]))]
    const closed = new Set<string>()
    for (const person of new Set(talks.map(talk => talk.person))) for (const run of await closedTo(runs, { accountId, person, documentId: null }, [...new Set([...about, ...rows.map(({ mainRun }) => mainRun)])], options)) closed.add(run)
    const ends = new Map<string, RowEnd>(rows.map(({ run, kind }) => [run, kind === 'work' ? workEnd(works.get(run), closed.has(works.get(run)?.progress.runId ?? '')) : askEnd(asks.get(run), closed.has(run))]))
    const stopped = await stoppedReviews(q, accountId, talks.flatMap(({ review }) => review[0]?.review ?? []))
    const endedAt = ({ run, at }: TalkRow): Date => asks.get(run)?.endedAt ?? works.get(run)?.progress.endedAt ?? at
    const found: Seen[] = []
    for (const talk of talks) {
      const last = talk.review.at(-1)
      const standing = last ? standingOf(await roundsOf(q, { runs }, accountId, talk.review, options.tx)) : null
      const asking = last ? await askingOf(q, accountId, talk.main, last, standing?.is, options.tx) : { goesOn: false, isSameRequest: false }
      const at = new Date(Math.max(...talk.latest.map(row => endedAt(row).getTime())))
      found.push({ talk, shown: shownOf(talk, ends, standing, !!last?.review && stopped.has(last.review), asking), standing, at, closed: markOf([...talk.latest, ...talk.review], works, closed) })
    }
    return found
  }

  async function ownOf<T extends Pair & { person: AccountId }>(tx: Tx, accountId: AccountId, pairs: readonly T[]): Promise<ReadonlySet<T>> {
    const own = new Set<T>()
    for (const [person, theirs] of Map.groupBy(pairs, pair => pair.person)) for (const pair of await ownPairs({ workspace: accountId, person }, theirs, { tx })) own.add(pair)
    return own
  }

  async function sign(tx: Tx, accountId: AccountId, sessions: readonly string[]): Promise<void> {
    for (const session of [...new Set(sessions)].toSorted()) {
      await tx.query("select pg_advisory_xact_lock(hashtextextended('subagents:talks:' || $1 || ':' || $2, 0))", [accountId, session])
      const { rows } = await tx.query<Pair & { id: string; rev: number; person: AccountId; needsYou: boolean }>(
        `select id, rev, person_id as person, main_session as main, asked_session as asked, ${NEEDS} as "needsYou" from subagents_talks where ${CHOSEN}, greatest(changed_at, closed_at) desc, id`, [accountId, session])
      const own = await ownOf(tx, accountId, rows)
      await runs.chats.showTalks(tx, accountId, session, rows.filter(row => own.has(row)).slice(0, TALKS_SHOWN).map(({ id, rev, needsYou }): SubagentsTalkSign => ({ id, rev, ...(needsYou && { needsYou: true as const }) })))
    }
  }

  async function refresh(accountId: AccountId, main: string, { moved = new Map(), also = null }: { moved?: ReadonlyMap<string, string>; also?: string | null } = {}): Promise<void> {
    if (!store.on(accountId) || !(await talksIn(db, accountId, main, 'asks', 1)).length) return
    await db.tx(async tx => {
      await store.hold(tx, accountId, main)
      const known = new Map((await tx.query<{ id: string; shown: string; isOpen: boolean }>('select id, shown, goes_on or needs_you as "isOpen" from subagents_talks where account_id = $1 and main_session = $2', [accountId, main])).rows.map(row => [row.id, row]))
      const all = (await talksIn(tx, accountId, main, 'asks', null)).filter(({ asked }, i) => i < TALKS_SHOWN || asked === also || moved.has(talkOf(main, asked)) || (known.get(talkOf(main, asked))?.isOpen ?? true))
      const own = await ownOf(tx, accountId, all)
      const changed: string[] = []
      for (const { talk, shown, closed } of await seen(tx, accountId, all, { tx })) {
        const { person, asked, latest, review } = talk
        const id = talkOf(main, asked)
        const now = JSON.stringify([{ ...shown, why: null }, latest.at(-1)!.run, review.at(-1)?.run ?? null, await isThere(accountId, asked, { tx }), own.has(talk), closed])
        const mark = moved.get(id) ?? null
        if (known.get(id)?.shown === now && mark === null) continue
        await tx.query(
          `insert into subagents_talks (account_id, id, person_id, main_session, asked_session, shown, needs_you, changed_at, goes_on, closed, closed_at) values ($1, $2, $3, $4, $5, $6, $7, $8, $9, coalesce($10::text, ''), case when $10::text is not null then $8::timestamptz end)
           on conflict (account_id, id) do update set rev = subagents_talks.rev + 1, shown = excluded.shown, needs_you = excluded.needs_you, goes_on = excluded.goes_on,
             changed_at = case when $10::text is null then excluded.changed_at else subagents_talks.changed_at end, closed = coalesce($10::text, subagents_talks.closed), closed_at = coalesce(excluded.closed_at, subagents_talks.closed_at)`,
          [accountId, id, person, main, asked, now, shown.needsYou, clock.now(), isGoing(shown), mark],
        )
        changed.push(asked)
      }
      if (changed.length) await sign(tx, accountId, [main, ...changed])
    })
  }

  async function movedIn(accountId: AccountId, only: string | null): Promise<ReadonlyMap<string, ReadonlyMap<string, string>>> {
    const moved = new Map<string, Map<string, string>>()
    if (!store.on(accountId)) return moved
    const known = await db.query<{ id: string; closed: string }>('select id, closed from subagents_talks where account_id = $1', [accountId])
    if (!known.rows.length) return moved
    const rows = await rowsOfTalks(db, accountId, only)
    const works = await worksIn(db, { store, runs, follow }, accountId, rows.filter(({ kind }) => kind === 'work'))
    const lines = new Set(rows.flatMap(({ kind, run }) => (kind === 'work' ? [run as string] : [])))
    const closed = new Map<AccountId, ReadonlySet<string>>()
    for (const [person, theirs] of Map.groupBy(rows, row => row.startedBy)) closed.set(person, await closedTo(runs, { accountId, person, documentId: null }, [...new Set(theirs.flatMap(row => runsBehind(row, works)))].filter(run => !lines.has(run)) as RunId[]))
    const before = new Map(known.rows.map(row => [row.id, row.closed]))
    for (const [id, its] of Map.groupBy(rows, row => talkOf(row.main, row.asked))) {
      const [{ main, startedBy }] = its as [TalkRow]
      const mark = markOf(its, works, closed.get(startedBy)!)
      if (before.has(id) && before.get(id) !== mark) moved.set(main, (moved.get(main) ?? new Map<string, string>()).set(id, mark))
    }
    return moved
  }

  async function lookAgain(accountId: AccountId): Promise<void> {
    const mains = [...(await movedIn(accountId, null)).keys()]
    if (mains.length) await db.tx(tx => outbox.addAll(tx, TALKS_TOPIC, mains.map(main => ({ key: newId('req'), payload: { accountId, main, closed: true } satisfies TalksChanged }))))
  }

  async function closedIn(accountId: AccountId, main: string): Promise<void> {
    const moved = (await movedIn(accountId, main)).get(main)
    if (moved) await refresh(accountId, main, { moved })
  }

  const ownTalks = async (reader: Reader, session: string): Promise<Talk[]> => ownPairs(reader, (await talksIn(db, reader.workspace, session, 'either', null)).filter(talk => talk.person === reader.person))

  async function split(reader: Reader, session: string): Promise<{ all: Talk[]; chosen: Seen[] }> {
    const { workspace } = reader
    const all = await ownTalks(reader, session)
    if (!all.length) return { all, chosen: [] }
    const places = new Map((await db.query<{ id: string }>(`select id from subagents_talks where ${CHOSEN}, changed_at desc, id`, [workspace, session])).rows.map(({ id }, i) => [id, i]))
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
    ownPairs,

    changed: (tx: Tx, accountId: AccountId, main: string): Promise<void> => outbox.add(tx, TALKS_TOPIC, newId('req'), { accountId, main } satisfies TalksChanged),

    async rightsMoved(tx: Tx, accountId: AccountId): Promise<void> {
      if (store.on(accountId) && (await tx.query('select 1 from subagents_talks where account_id = $1 limit 1', [accountId])).rows.length) await outbox.add(tx, CLOSED_TOPIC, newId('req'), { accountId })
    },

    async settingsWritten(tx: Tx, accountId: AccountId, before: Settings, after: Settings): Promise<void> {
      if (!store.on(accountId) || reachIn(before) === reachIn(after)) return
      const { rows } = await tx.query<{ main: string }>("select distinct main_session as main from subagents_talks where account_id = $1 and (goes_on or shown::jsonb -> 0 ->> 'state' = 'stopped') order by main", [accountId])
      await outbox.addAll(tx, TALKS_TOPIC, rows.map(({ main }) => ({ key: newId('req'), payload: { accountId, main } satisfies TalksChanged })))
    },

    lookAgain,

    listen(): void {
      outbox.on<{ accountId: AccountId }>(CLOSED_TOPIC, async ({ payload: { accountId } }) => {
        const waiting = await outbox.waiting<{ accountId: AccountId }>([CLOSED_TOPIC])
        if (waiting.filter(one => one.accountId === accountId).length <= 1) await lookAgain(accountId)
      })
      outbox.on<TalksChanged>(TALKS_TOPIC, ({ payload: { accountId, main, closed } }) => (closed ? closedIn : refresh)(accountId, main))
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

    async pairs(reader: Reader, session: string): Promise<(Pair & { id: string })[]> {
      return (await ownTalks(reader, session)).map(({ main, asked }) => ({ id: talkOf(main, asked), main, asked }))
    },

    async removed(accountId: AccountId, session: string): Promise<void> {
      await db.tx(async tx => {
        await store.hold(tx, accountId, session)
        if (await isThere(accountId, session, { tx })) return sign(tx, accountId, [session])
        const { rows } = await tx.query<{ asked: string }>('delete from subagents_talks where account_id = $1 and main_session = $2 returning asked_session as asked', [accountId, session])
        await sign(tx, accountId, rows.map(({ asked }) => asked))
      })
      for (const main of new Set((await store.askersOf(db, accountId, session)).map(row => row.main))) await refresh(accountId, main, { also: session })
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
