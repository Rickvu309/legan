import { z } from 'zod'
import { AGENT_IDS, AGENTS, listed } from '../../platform/agents/agentList.ts'
import { HttpError, type AccountId, type Db, type Queryable, type RunId } from '../../platform/index.ts'
import type { JobTokens, TokenCounts, TokenWeek } from '../../../../shared/index.ts'
import type { MachinesHandle } from '../machines/index.ts'
import type { Reader } from '../workspace/index.ts'
import { AGENT_ACTIONS } from './work.ts'

type Totals = Record<string, TokenCounts>

export type Reported = { total: Totals; turn?: TokenCounts | undefined }

export type StoredTokens = { total: Totals; own: Totals | null }

export type JobBefore = { began: boolean; finished: boolean; cost: number | null; total: Totals | null }

const count = z.int().min(0).max(1e12)
const counts = z.object({ fresh: count, cached: count, written: count, output: count })
const reportSchema = z.object({
  total: z.record(z.string().max(100).regex(/^\P{Cc}*$/u), counts).refine(total => { const models = Object.keys(total).length; return models > 0 && models <= 20 }),
  turn: counts.optional().catch(undefined),
})

export const reportedTokens = (value: unknown): Reported | null => reportSchema.safeParse(value).data ?? null

const KEYS = ['fresh', 'cached', 'written', 'output'] as const
const NONE: TokenCounts = { fresh: 0, cached: 0, written: 0, output: 0 }

const isSame = (a: TokenCounts, b: TokenCounts): boolean => KEYS.every(key => a[key] === b[key])
const plus = (a: TokenCounts, b: TokenCounts): TokenCounts => ({ fresh: a.fresh + b.fresh, cached: a.cached + b.cached, written: a.written + b.written, output: a.output + b.output })
const used = (own: Totals): Totals | null => {
  const some = Object.entries(own).filter(([, one]) => !isSame(one, NONE))
  return some.length ? Object.fromEntries(some) : null
}

function since(total: Totals, before: Totals): Totals | null {
  const own: Totals = {}
  for (const [model, now] of Object.entries(total)) {
    const then = before[model] ?? NONE
    if (KEYS.some(key => now[key] < then[key])) return null
    own[model] = { fresh: now.fresh - then.fresh, cached: now.cached - then.cached, written: now.written - then.written, output: now.output - then.output }
  }
  return Object.keys(before).some(model => !Object.hasOwn(total, model)) ? null : own
}

const isSameUse = (a: Totals, b: Totals): boolean => Object.entries(a).every(([model, one]) => isSame(one, b[model] ?? NONE))

const isTurn = (own: Totals, turn: TokenCounts): boolean => Object.values(own).some(one => isSame(one, turn))

type Held = { total: Totals; cost: number | null }

const NOTHING: Held = { total: {}, cost: 0 }

function afterFinished({ total, turn }: Reported, before: Held): Held | null {
  const own = since(total, before.total)
  if (!turn || (own && isTurn(own, turn))) return own ? before : NOTHING
  return isTurn(total, turn) ? NOTHING : own && before
}

function afterUnfinished({ total, turn }: Reported, before: readonly JobBefore[]): Held | null {
  const at = before.findIndex(job => job.finished || job.began || !job.total)
  const oldest = before[at]
  if (!oldest?.total) return null
  const held: Held[] = before.slice(0, at + 1).flatMap(job => job.total ? [{ total: job.total, cost: job.cost }] : [])
  if (!oldest.finished) held.push(NOTHING)
  const possible = held.flatMap(one => { const own = since(total, one.total); return own ? [{ one, own }] : [] })
  const fitting = turn ? possible.filter(({ own }) => isTurn(own, turn)) : possible
  const [first] = fitting
  if (first && !fitting.every(({ own }) => isSameUse(own, first.own) && isSameUse(first.own, own))) return null
  if (first) return fitting.every(({ one }) => one.cost === first.one.cost) ? first.one : { ...first.one, cost: null }
  return !turn || isTurn(total, turn) ? NOTHING : null
}

export function heldBefore(reported: Reported, before: readonly JobBefore[]): Held | null {
  const [last] = before
  if (!last?.total) return null
  return last.finished ? afterFinished(reported, { total: last.total, cost: last.cost }) : afterUnfinished(reported, before)
}

function ofCodex(total: Totals, before: Totals): Totals {
  const sum = (all: Totals) => ({ all: Object.values(all).reduce(plus, NONE) })
  const own = since(sum(total), sum(before))
  return own?.['all'] ? { [Object.keys(total)[0] ?? '']: own['all'] } : total
}

export function ownTokens(reported: Reported, { agent, resumed, before }: { agent: string; resumed: boolean; before: readonly JobBefore[] }): Totals | null {
  const way = listed(agent)?.tokens
  if (!resumed || way === 'of_one_run') return used(reported.total)
  const [last] = before
  if (!last?.total) return null
  if (way === 'in_one_sum') return used(ofCodex(reported.total, last.total))
  if (way !== 'by_model') return null
  const held = heldBefore(reported, before)
  const own = held && since(reported.total, held.total)
  return own && used(own)
}

export const shownTokens = (stored: StoredTokens | null): JobTokens[] | null =>
  stored?.own ? Object.entries(stored.own).map(([model, one]) => ({ model, ...one })) : null

export const BEGAN = "claimed_by is not null and (state = 'done' or (state = 'waiting_input' and agreed is distinct from 'asked') or exists (select 1 from runs_events e where e.run_id = runs_runs.id and e.type = 'started') or coalesce(late ? 'session' or late ? 'began' or late->'end'->>'type' in ('done', 'question'), false))"

export async function usedBy(q: Queryable, accountId: AccountId, runIds: readonly RunId[], others: readonly RunId[] = []): Promise<{ all: number; cached: number; notCounted: number; others?: number }> {
  const { rows: [sum] } = await q.query<{ all: number; cached: number; notCounted: number; others: number }>(
    `select (select count(*)::int from runs_runs where account_id = $1 and id in (
       select unnest($3::text[]) union all select run_id from runs_waiting where account_id = $1 and id = any($3) and state = 'started'
     ) and ${BEGAN}) as others, coalesce(sum(t.fresh + t.cached + t.written + t.output), 0) as all, coalesce(sum(t.cached), 0) as cached, (count(*) filter (where t.cached is null))::int as "notCounted"
     from runs_runs r left join lateral (
       select sum((o.counts->>'fresh')::float8) as fresh, sum((o.counts->>'cached')::float8) as cached, sum((o.counts->>'written')::float8) as written, sum((o.counts->>'output')::float8) as output
       from jsonb_each(${OWN}) as o(model, counts)) t on true
     where r.account_id = $1 and r.id = any($2) and r.ended_at is not null and r.claimed_at is not null and (r.agent_session_id is not null or r.tokens is not null)`,
    [accountId, runIds, others],
  )
  const { all, cached, notCounted, others: began } = sum!
  return { all, cached, notCounted, ...(began && { others: began }) }
}

const ZONE = /^[A-Za-z][\w+/-]{0,63}$/

function isZone(zone: string): boolean {
  try {
    return ZONE.test(zone) && !!new Intl.DateTimeFormat('en', { timeZone: zone })
  } catch {
    return false
  }
}

const weekQuery = z.object({ from: z.iso.date().refine(day => day >= '2000', 'Too early.'), days: z.string().regex(/^\d{1,2}$/).transform(Number).pipe(z.number().int().min(1).max(31)).default(7), zone: z.string().refine(isZone, 'Not a time zone.') })

const isUnknownZone = (error: unknown): boolean => error instanceof Error && 'code' in error && error.code === '22023'

const RAN = "claimed_by is not null and (agent_session_id is not null or tokens is not null) and (work is null or work->>'action' = any($6))"
const ownJobs = (person: string) => `account_id = $1 and coalesce(started_by, account_id) = ${person}`
const OWN = "case when jsonb_typeof(r.tokens->'own') = 'object' then r.tokens->'own' end"

export async function tokenWeek(db: Db, { workspace, person }: Reader, query: Record<string, string | undefined>): Promise<TokenWeek> {
  const { from, days, zone } = weekQuery.parse(query)
  const own = ownJobs('$2')
  const ran = `${own} and ${RAN}`
  const began = `select min(ended_at) from runs_runs where ${own} and ended_at is not null and tokens is not null`
  try {
    const [{ rows: firsts }, { rows }] = await Promise.all([
      db.query<{ first: Date | null }>(`select (${began}) as first`, [workspace, person]),
      db.query<TokenWeek['rows'][number]>(
        `select to_char(r.ended_at at time zone $3, 'YYYY-MM-DD') as day, r.claimed_by as machine, r.agent, r.kind, r.source, r.source_label as label, t.model,
           coalesce(sum((t.counts->>'fresh')::float8), 0) as fresh, coalesce(sum((t.counts->>'cached')::float8), 0) as cached,
           coalesce(sum((t.counts->>'written')::float8), 0) as written, coalesce(sum((t.counts->>'output')::float8), 0) as output,
           (count(*) filter (where t.model is null))::int as "notCounted"
         from (select ended_at, claimed_by, agent, source, source_label, tokens,
             coalesce(kind, case when work is not null then 'build' when factory is not null then 'factory_chat' when document_id is not null then 'document' else 'chat' end) as kind
           from runs_runs where ${ran} and ended_at >= $4::date::timestamp at time zone $3 and ended_at < ($4::date + $5::int)::timestamp at time zone $3 and ended_at >= (${began})) r
         left join lateral jsonb_each(${OWN}) as t(model, counts) on true
         group by 1, 2, 3, 4, 5, 6, 7 order by 1, 2, 3, 4, 5, 6, 7`,
        [workspace, person, zone, from, days, AGENT_ACTIONS],
      ),
    ])
    return { from, first: firsts[0]?.first?.toISOString() ?? null, rows }
  } catch (error) {
    if (isUnknownZone(error)) throw new HttpError(400, 'unknown_time_zone', 'Legan doesn’t know this time zone.')
    throw error
  }
}

const PLAN_LABELS = AGENT_IDS.map(id => AGENTS[id].planSignIn.label)
const ON_PLAN = "coalesce(on_plan, source_label = any($7) or source_label like '_•••@_•••.%')"

type ReadJobHours = Parameters<MachinesHandle['jobHours']>[0]

export async function jobHours(db: Db, accountId: AccountId, { signIns, from, to, zone }: Parameters<ReadJobHours>[1]): ReturnType<ReadJobHours> {
  const { rows } = await db.query<Awaited<ReturnType<ReadJobHours>>[number]>(
    `select date_trunc('hour', r.ended_at, $2) as at, r.source, coalesce(sum(t.tokens), 0) as tokens, (count(t.tokens))::int as jobs, (count(*) filter (where t.tokens is null))::int as "notCounted"
     from (select ended_at, source, tokens from runs_runs
       where account_id = $1 and ${RAN} and ended_at >= $3 and ended_at < $4 and ended_at >= (select min(ended_at) from runs_runs where ${ownJobs('$1')} and ended_at is not null and tokens is not null)
         and ((split_part(sign_in, '/', 1) = any($5) and ${ON_PLAN}) or source like '%/hub/%')) r
     cross join lateral (select sum((counts->>'fresh')::float8 + (counts->>'cached')::float8 + (counts->>'written')::float8 + (counts->>'output')::float8) as tokens from jsonb_each(${OWN}) as own(model, counts)) t
     group by 1, 2`,
    [accountId, zone, from, to, signIns, AGENT_ACTIONS, PLAN_LABELS],
  )
  return rows
}
