import { AGENT_IDS, can, isAgent } from '../../platform/agents/agentList.ts'
import type { AccountId, Platform, Tx } from '../../platform/index.ts'
import type { MachinesHandle } from '../machines/index.ts'
import type { WorkspaceHandle } from '../workspace/index.ts'
import type { PickedAccount } from './accountOrder.ts'
import type { Bound } from './rule.ts'
import { giveBack, holdsWork, leftAt, moveThere, readKept, settingsNeed, stillLeft, type Kept, type Left } from './hubKept.ts'
import { newWorkOf, type Known } from './hubAlone.ts'
import { sessionKey } from './store.ts'
import type { Wake } from './wake.ts'

type Followers = Parameters<MachinesHandle['hubFollowers']>[0]
type Move = Parameters<Followers['follow']>[1]
type HubNeed = Awaited<ReturnType<Followers['needs']>>[number]
type Place = { bound: Moving; picked_account: PickedAccount | null }
type Row = { id: string; source: string; bound: Moving | null; picked_account: PickedAccount | null; work: Record<string, unknown> | null }

const ORIGIN = 'server:runs'
const BATCH = 500
const NOW_LIVE = "(state in ('running', 'stopping') or (state = 'lost' and lease_hash is not null))"
const NOT_WAITING = "coalesce(claimed_by, machine_id, bound->>'only', '') <> all($3)"
const IS_KEPT = "coalesce(bound#>>'{before,plan}', '') = $6"
const KEPT_WORK = "agent || case when bound#>'{before,paid}' is null then '' else '/paid' end"
const GOES = `case when ${IS_KEPT}
  then case when bound#>>'{before,account}' is null then ${KEPT_WORK} <> all($7) else bound#>>'{before,account}' <> all($8) end
  else case when bound->>'account' is null then agent <> all($5) else bound->>'account' = any($4) end end`
const IS_LEFT = "($9::text[] is null or case when state = 'queued' then id = any($9) else n <= $10 end)"

const namesOf = (hub: string) => AGENT_IDS.map(agent => `${agent}/hub/${hub}`)
const workKey = ({ agent, paid }: Move['lost']['work'][number]) => `${agent}${paid ? '/paid' : ''}`

type Rest = Left & { jobs: string[]; n: number }
const restOf = ({ rest }: Pick<Move, 'rest'>) => rest as Rest | null

function goesOf(move: Move) {
  const { accountId, from, waiting, accounts, without, back, plan, lost } = move
  const rest = restOf(move)
  return [accountId, namesOf(from), waiting, Object.keys(accounts), without, back ? plan : '-', lost.work.map(workKey), lost.accounts, rest?.jobs ?? null, rest?.n ?? null]
}

type Name = { source: string | null; account?: string; model?: string | null }
type Before = { plan: string; account: string | null; paid?: true; byOrder?: Bound['byOrder']; picked?: PickedAccount }
type Moving = Bound & { before?: Before }

const atHub = (source: string, to: string) => `${source.slice(0, source.lastIndexOf('/') + 1)}${to}`

const agentOf = (source: string | null) => source?.split('/')[0] ?? ''

function renamed<T extends Name>(one: T, move: Move): T {
  const { from, to, accounts } = move
  if (!one.source?.endsWith(`/hub/${from}`)) return one
  const source = atHub(one.source, to)
  if (one.account === undefined) return holdsWork(move.without, agentOf(one.source)) ? one : { ...one, source }
  const account = Object.hasOwn(accounts, one.account) ? accounts[one.account]?.to : undefined
  return account === undefined ? one : { ...one, source, account }
}

function placeAt({ bound: { before, ...bound }, picked_account: picked }: Place, move: Move): Place {
  const { byOrder, account, ...rest } = bound
  if (move.back && before?.plan === move.plan) {
    return { bound: { ...rest, source: rest.source && atHub(rest.source, move.to), ...(before.account !== null && { account: before.account }), ...(before.byOrder && { byOrder: before.byOrder }) }, picked_account: before.picked ?? null }
  }
  const { was, skipped } = byOrder ?? {}
  const next: Moving = {
    ...renamed({ ...rest, ...(account !== undefined && { account }) }, move),
    ...(byOrder && { byOrder: { ...byOrder, ...(was && { was: renamed(was, move) }), ...(skipped && { skipped: skipped.map(one => renamed(one, move)) }) } }),
    ...(!move.back && { before: { plan: move.plan, account: account ?? null, ...(account === undefined && holdsWork(move.paid, agentOf(rest.source)) && { paid: true }), ...(byOrder && { byOrder }), ...(picked && { picked }) } }),
  }
  return { bound: next, picked_account: picked && renamed(picked, move) }
}

const savePlaces = (tx: Tx, rows: readonly (Place & { id: string })[]) =>
  tx.query('update runs_runs r set bound = one.bound, picked_account = one.picked_account from jsonb_to_recordset($1) one (id text, bound jsonb, picked_account jsonb) where r.id = one.id', [JSON.stringify(rows)])

export async function renameEnded(tx: Tx, accountId: AccountId, from: string, to: string): Promise<boolean> {
  const { rows } = await tx.query<Place & { id: string }>(
    `select id, bound, picked_account from runs_runs where account_id = $1 and bound->>'source' = any($2) and bound->>'source' like '%/hub/%' and state <> 'queued' and not ${NOW_LIVE} order by n desc limit ${BATCH} for update skip locked`,
    [accountId, namesOf(from)],
  )
  if (rows.length) await savePlaces(tx, rows.map(({ id, bound, picked_account: picked }) => ({ id, bound: { ...bound, source: bound.source && atHub(bound.source, to) }, picked_account: picked && picked.source === bound.source ? { ...picked, source: atHub(picked.source, to) } : picked })))
  return rows.length > 0
}

async function followEnded(tx: Tx, move: Move): Promise<boolean> {
  const { rows } = await tx.query<Place & { id: string }>(
    `select id, bound, picked_account from runs_runs where account_id = $1 and bound->>'source' = any($2) and bound->>'source' like '%/hub/%' and ${NOT_WAITING}
       and state <> 'queued' and not ${NOW_LIVE} and ${GOES} and ${IS_LEFT} order by n desc limit ${BATCH} for update skip locked`,
    goesOf(move),
  )
  if (rows.length) await savePlaces(tx, rows.map(row => ({ id: row.id, ...placeAt(row, move) })))
  return rows.length < BATCH
}

export function createHubMoving(records: WorkspaceHandle, wake: Pick<Wake, 'notify'>, { db, config: { bot } }: Pick<Platform, 'db' | 'config'>, costsMoney: MachinesHandle['costsMoney']): Followers {
  const knownOf = async (accountId: AccountId, options: { tx?: Tx } = {}): Promise<Known> => ({
    talks: bot.thread === 'on' || (bot.thread === 'list' && bot.accounts.has(accountId)),
    waiting: (await (options.tx ?? db).query<Known['waiting'][number]>("select distinct agent, kind from runs_runs where account_id = $1 and state = 'queued' and bound is not null and bound->>'source' is null", [accountId])).rows,
    settings: (await records.get(accountId, 'settings', 'computer', options))?.data,
    features: (await records.get(accountId, 'storeValues', 'settings', options))?.data,
  })

  async function followSettings(tx: Tx, move: Move): Promise<Kept> {
    const { accountId, to } = move
    const kept = readKept(move.kept)
    let settings = await records.get(accountId, 'settings', 'computer', { tx })
    for (;;) {
      const moved = settings && (move.back ? giveBack : moveThere)(settings.data, move, kept, restOf(move))
      if (!settings || !moved) return kept
      const [result] = await records.mutate(accountId, ORIGIN, [{ mutationId: `runs:hub-move:${to}:${settings.rev}`, collection: 'settings', id: 'computer', op: 'patch', baseRev: settings.rev, data: moved.data }], { tx })
      if (result?.status !== 'conflict') return moved.kept
      settings = await records.get(accountId, 'settings', 'computer', { tx })
    }
  }

  async function followWaiting(tx: Tx, move: Move): Promise<boolean> {
    const { accountId, to } = move
    const { rows: named } = await tx.query<{ id: string }>(`select id from runs_runs where account_id = $1 and state = 'queued' and source = any($2) and ${NOT_WAITING} and ${GOES} and ${IS_LEFT} order by n limit ${BATCH}`, goesOf(move))
    if (!named.length) return true
    const { rows } = await tx.query<Row>(
      `with named as materialized (select id, session_id from runs_runs where id = any($2)),
         free as materialized (select id from named where pg_try_advisory_xact_lock(${sessionKey('$1', 'named.session_id')}))
       select r.id, r.source, r.bound, r.picked_account, r.work from runs_runs r join free using (id) where r.state = 'queued' for update of r skip locked`,
      [accountId, named.map(({ id }) => id)],
    )
    const next = rows.map(({ id, source, bound, picked_account, work }) => ({
      id, source: atHub(source, to), ...(bound ? placeAt({ bound, picked_account }, move) : { bound, picked_account }),
      work: work && work['account'] === source ? { ...work, account: atHub(source, to) } : work,
    }))
    if (next.length) {
      await tx.query('update runs_runs r set source = one.source, bound = one.bound, picked_account = one.picked_account, work = one.work from jsonb_to_recordset($1) one (id text, source text, bound jsonb, picked_account jsonb, work jsonb) where r.id = one.id', [JSON.stringify(next)])
      await wake.notify(tx, accountId)
    }
    return next.length === named.length && named.length < BATCH
  }

  return {
    async needs(tx, move) {
      const { accountId, from, only, back, plan } = move
      const held = readKept(move.kept)
      const settings = await records.get(accountId, 'settings', 'computer', { tx })
      const { rows } = await tx.query<{ agent: string; source: string; account: string | null; kept: boolean; paid: boolean }>(
        `select distinct agent, source, k.kept, k.kept and bound#>'{before,paid}' is not null as paid, case when k.kept then bound#>>'{before,account}' else bound->>'account' end as account
         from runs_runs, lateral (select $3 and coalesce(bound#>>'{before,plan}', '') = $4 as kept) k where account_id = $1 and state = 'queued' and source = any($2) and ($5::text[] is null or id = any($5))`,
        [accountId, [...namesOf(from), ...only], back, plan, restOf(move)?.jobs ?? null],
      )
      const waiting = rows.flatMap(({ agent, source, account, kept, paid }): HubNeed[] => (isAgent(agent) ? [{ by: 'waiting', agent, account, ...(only.includes(source) && { signIn: source }), ...(kept && { kept, paid }) }] : []))
      const known = await knownOf(accountId, { tx })
      const fresh = AGENT_IDS.filter(agent => can(agent, 'hub')).map((agent): HubNeed => ({
        by: 'new', agent, account: null, work: newWorkOf(known, agent), ...((back || held.paid || move.unanswered.includes(agent)) && { paid: holdsWork(held.paid ?? [], agent) }),
      }))
      return [...settingsNeed(settings?.data, move, held, restOf(move)), ...waiting, ...fresh]
    },
    async jobs(q, { accountId, from }, guests) {
      const { rows } = await q.query<{ id: string; machine: string | null }>(
        `select id, claimed_by as machine from runs_runs where account_id = $1 and ${NOW_LIVE} and source = any($2)
         union all select r.id, null from jsonb_to_recordset($3) u (machine text, mark text) join runs_runs r on r.claimed_by = u.machine where ${NOW_LIVE.replaceAll(/\b(state|lease_hash)\b/g, 'r.$1')} and split_part(r.source, '/hub/', 2) = u.mark
         order by id`,
        [accountId, namesOf(from), JSON.stringify(guests)],
      )
      return rows
    },
    newWork: async (accountId, agent) => newWorkOf(await knownOf(accountId), agent),
    async rest(tx, { accountId, from, only, rest }) {
      const last = restOf({ rest })
      const settings = await records.get(accountId, 'settings', 'computer', { tx })
      const now = leftAt(settings?.data, from, only)
      const left = last ? stillLeft(now, last, from) : now
      if (!left) return null
      const { rows: [found] } = await tx.query<{ jobs: string[]; n: number; again: boolean }>(
        `select array(select id from runs_runs where account_id = $1 and state = 'queued' and source = any($2) and ($4::text[] is null or id = any($4)) order by n) as jobs,
           coalesce($5::bigint, (select max(n) from runs_runs where account_id = $1), 0)::float8 as n,
           $4::text[] is not null and exists (select 1 from runs_runs where account_id = $1 and bound->>'source' = any($3) and bound->>'source' like '%/hub/%'
             and (n > $5 and source_reason in ('picked', 'sent_by_hand') or state = 'queued' and source_reason = 'sent_by_hand' and id <> all($4))) as again`,
        [accountId, [...namesOf(from), ...only], namesOf(from), last?.jobs ?? null, last?.n ?? null],
      )
      return !found || found.again ? null : { ...left, jobs: found.jobs, n: found.n } satisfies Rest
    },
    costs: kind => costsMoney({ own: '', hub: 'hub', ...(kind === 'local' && { hubRuns: kind }) }, []),
    async follow(tx, move) {
      const kept = await followSettings(tx, move)
      const waiting = await followWaiting(tx, move)
      const paid = readKept(move.kept).paid ?? (move.back ? [] : move.paid.filter(agent => !move.unanswered.includes(agent)))
      return { done: (await followEnded(tx, move)) && waiting, kept: { ...kept, paid } }
    },
  }
}
