import type { AccountId, Queryable } from '../../platform/index.ts'
import { withCarried, type AskRow, type Stored } from './store.ts'

export type TalkRow = AskRow & { n: string; kind: 'ask' | 'work'; main: string }
export type Pair = Pick<TalkRow, 'main' | 'asked'>
export type Talk = Pair & { person: AccountId; messages: number; latest: readonly TalkRow[]; review: readonly TalkRow[] }

const FIELDS = 'n, kind, main_session as main, request_key as key, run_id as run, asked_session as asked, talk, main_run as "mainRun", request_run as "requestRun", review, started_by as "startedBy", tries, stopped_by as "stoppedBy", created_at as at, files, ended_run as "endedRun"'

const KINDS = 2
export const CURSOR = /^\d{1,18}$/

export async function talksIn(q: Queryable, accountId: AccountId, session: string, side: 'asks' | 'either', most: number | null, asked: string | null = null): Promise<Talk[]> {
  const { rows } = await q.query<Stored<TalkRow> & { messages: number; newestReview: string | null }>(
    `select ${FIELDS}, messages, "newestReview" from (
       select *, count(*) over pair ::int as messages, max(n) over pair as newest, row_number() over (partition by main_session, asked_session, kind order by n desc) as place,
         first_value(review) over (pair order by review is null, n desc) as "newestReview"
       from subagents_asks where account_id = $1 and (main_session = $2 or ($3 and asked_session = $2)) and ($5::text is null or asked_session = $5) window pair as (partition by main_session, asked_session)) each_one
     where place = 1 order by newest desc, n limit $4`,
    [accountId, session, side === 'either', most && most * KINDS, asked],
  )
  const reviews = await roundsIn(q, accountId, rows.flatMap(({ newestReview }) => newestReview ?? []))
  const talks = new Map<string, Talk>()
  for (const { messages, newestReview, ...row } of rows.map(withCarried)) {
    const { main, startedBy: person } = row
    const pair = `${main} ${row.asked}`
    const before = talks.get(pair)?.latest ?? []
    talks.set(pair, { main, asked: row.asked, person, messages, latest: [...before, row], review: reviews.filter(({ review }) => review === newestReview) })
  }
  return [...talks.values()].slice(0, most ?? undefined)
}

export async function rowsOfTalks(q: Queryable, accountId: AccountId, main: string | null): Promise<TalkRow[]> {
  return (await q.query<Stored<TalkRow>>(`select ${FIELDS} from subagents_asks where account_id = $1 and ($2::text is null or main_session = $2) order by n`, [accountId, main])).rows.map(withCarried)
}

export async function roundsIn(q: Queryable, accountId: AccountId, reviews: readonly string[]): Promise<TalkRow[]> {
  if (!reviews.length) return []
  return (await q.query<Stored<TalkRow>>(`select ${FIELDS} from subagents_asks where account_id = $1 and review = any($2) order by n`, [accountId, reviews])).rows.map(withCarried)
}

export async function pageOf(q: Queryable, accountId: AccountId, { main, asked }: Pair, before: string | null, most: number): Promise<TalkRow[]> {
  return (await q.query<Stored<TalkRow>>(`select ${FIELDS} from subagents_asks where account_id = $1 and main_session = $2 and asked_session = $3 and ($4::bigint is null or n < $4) order by n desc limit $5`, [accountId, main, asked, before, most])).rows.map(withCarried).toReversed()
}
