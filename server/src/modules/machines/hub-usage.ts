import { z } from 'zod'
import type { HubUsageWeek } from '../../../../shared/index.ts'
import { HttpError, parseId, takesUpTo, type AccountId, type MachineId } from '../../platform/index.ts'
import { closed, notFound, type Hubs } from './hubs.ts'
import type { Part, PartContext } from './parts.ts'
import { text } from './poll.ts'

const DAY_MS = 24 * 60 * 60_000
export const WEEK_DAYS = 7
const MAX_AGE_DAYS = 400
const MAX_DAYS = 31
const MAX_PER_DAY = 1000
const MAX_PER_CALL = 2000
export const MAX_KEPT_PER_DAY = 3000
const MAX_BODY = 8_000_000

const id = z.string().regex(/^[\w-]{1,64}$/)
const count = z.int().min(0)
export const counts = z.object({ fresh: count, cached: count, written: count, output: count, requests: count.min(1), notCounted: count })
export const LEDGER = /^[\w-]{8,64}$/
const total = z
  .object({ caller: id, account: id, model: text(100), kind: z.string().regex(/^[a-z_]{1,32}$/).nullable(), ...counts.shape })
  .refine(({ requests, notCounted }) => notCounted <= requests, 'more requests are not counted than there were')

const keyOf = ({ caller, account, model, kind }: z.output<typeof total>) => JSON.stringify([caller, account, model, kind])

export const daysOf = <T extends z.ZodType>(one: T, key: (total: z.output<T>) => string) =>
  z
    .array(z.object({ day: z.iso.date(), totals: z.array(one).max(MAX_PER_DAY).refine(totals => new Set(totals.map(key)).size === totals.length, 'the same total is there twice') }))
    .min(1)
    .max(MAX_DAYS)
    .refine(days => new Set(days.map(({ day }) => day)).size === days.length, 'the same day is there twice')
    .refine(days => days.reduce((sum, { totals }) => sum + totals.length, 0) <= MAX_PER_CALL, 'too many totals')

const usageBody = z.object({
  ledger: z.string().regex(LEDGER),
  names: z.record(id, text(100)).refine(names => Object.keys(names).length <= MAX_PER_CALL, 'too many names').default({}),
  days: daysOf(total, keyOf),
})

export const weekQuery = z.object({ from: z.iso.date() })

export const tooMany = () => new HttpError(400, 'hub_usage_too_many', 'Legan keeps no more different counts for this day.')

const keptFrom = (now: Date) => new Date(now.getTime() - MAX_AGE_DAYS * DAY_MS)

export function inRange(days: readonly { day: string }[], now: Date) {
  for (const { day } of days) {
    const at = Date.parse(day)
    if (at < keptFrom(now).getTime() || at > now.getTime() + DAY_MS) throw new HttpError(400, 'hub_day_out_of_range', `Legan keeps no count for ${day}. Check the date of this computer.`)
  }
}

type WeekRow = { first: string | null; callers: HubUsageWeek['callers'] | null; accounts: HubUsageWeek['accounts'] | null; rows: HubUsageWeek['rows'] | null }

export function createHubUsage({ platform, requireAccount }: PartContext, { open, fromMachine }: Pick<Hubs, 'open' | 'fromMachine'>): Part {
  const { db, clock, log } = platform

  const deleteOld = () =>
    db.query("delete from machines_hub_usage where day < $1::timestamptz at time zone 'UTC'", [keptFrom(clock.now())]).catch((error: unknown) => log.warn('machines.hub_usage_not_deleted', { error }))
  platform.every(DAY_MS, deleteOld, { atOnce: true })

  async function save(accountId: AccountId, hubId: MachineId, { ledger, names, days }: z.output<typeof usageBody>) {
    inRange(days, clock.now())
    const totals = days.flatMap(({ day, totals: all }) => all.map(({ notCounted, kind, ...each }) => ({
      ...each, day, kind: kind ?? '', not_counted: notCounted, caller_name: names[each.caller] ?? null, account_name: names[each.account] ?? null,
    })))
    await db.tx(async tx => {
      const { rowCount } = await tx.query('select 1 from machines_computers where id = $1 and account_id = $2 and revoked_at is null for no key update', [hubId, accountId])
      if (!rowCount) throw notFound()
      await tx.query(
        `with sent as (
           select * from jsonb_to_recordset($4) t (day date, caller text, account text, model text, kind text, caller_name text, account_name text,
             fresh bigint, cached bigint, written bigint, output bigint, requests bigint, not_counted bigint)
         ), ended as (
           select distinct caller from sent where caller like 'join\\_%' and not exists (select 1 from machines_hub_joins j where j.id = sent.caller and j.hub_id = $1)
         ), before as (
           select caller, max(u.caller_machine) as machine from ended join machines_hub_usage u using (caller) where u.hub_id = $1 group by caller
         )
         insert into machines_hub_usage as kept (hub_id, account_id, ledger, day, caller, account, model, kind, caller_machine, caller_name, account_name, fresh, cached, written, output, requests, not_counted)
         select $1, $2, $3, t.day, t.caller, t.account, t.model, t.kind, coalesce(j.caller_id, b.machine, h.ended->>t.caller), t.caller_name, t.account_name, t.fresh, t.cached, t.written, t.output, t.requests, t.not_counted
         from sent t
         left join machines_hub_joins j on j.id = t.caller and j.hub_id = $1
         left join before b on b.caller = t.caller
         left join machines_hubs h on h.machine_id = $1
         order by t.day, t.caller, t.account, t.model, t.kind
         on conflict (hub_id, day, ledger, caller, account, model, kind) do update set
           caller_machine = coalesce(excluded.caller_machine, kept.caller_machine),
           caller_name = case when excluded.requests >= kept.requests then coalesce(excluded.caller_name, kept.caller_name) else kept.caller_name end,
           account_name = case when excluded.requests >= kept.requests then coalesce(excluded.account_name, kept.account_name) else kept.account_name end,
           fresh = greatest(kept.fresh, excluded.fresh), cached = greatest(kept.cached, excluded.cached), written = greatest(kept.written, excluded.written),
           output = greatest(kept.output, excluded.output), requests = greatest(kept.requests, excluded.requests), not_counted = greatest(kept.not_counted, excluded.not_counted)`,
        [hubId, accountId, ledger, JSON.stringify(totals)],
      )
      const { rowCount: full } = await tx.query('select 1 from machines_hub_usage where hub_id = $1 and day = any($2::date[]) group by day having count(*) > $3', [hubId, days.map(({ day }) => day), MAX_KEPT_PER_DAY])
      if (full) throw tooMany()
    })
  }

  async function week(accountId: AccountId, hub: string, from: string): Promise<HubUsageWeek> {
    const hubId = parseId('mach', hub)
    if (!hubId) throw notFound()
    const { rows: [found] } = await db.query<WeekRow>(
      `with week as (
         select * from machines_hub_usage where hub_id = $1 and day >= $3::date and day < $3::date + $4::int
       ), people as (
         select caller, max(caller_machine) as machine, (array_agg(caller_name order by day desc) filter (where caller_name is not null))[1] as name from week group by caller
       ), called as (
         select p.caller, coalesce(p.machine, p.caller) as id, p.machine, coalesce(c.name, p.name) as name from people p left join machines_computers c on c.id = p.machine
       ), sums as (
         select to_char(w.day, 'YYYY-MM-DD') as day, c.id as caller, w.account, w.model, nullif(w.kind, '') as kind, sum(w.fresh)::float8 as fresh, sum(w.cached)::float8 as cached,
           sum(w.written)::float8 as written, sum(w.output)::float8 as output, sum(w.requests)::float8 as requests, sum(w.not_counted)::float8 as "notCounted"
         from week w join called c using (caller) group by w.day, c.id, w.account, w.model, w.kind order by w.day, c.id, w.account, w.model, w.kind
       )
       select (select to_char(min(day), 'YYYY-MM-DD') from machines_hub_usage where hub_id = h.id) as first,
         (select jsonb_agg(one) from (select id, max(machine) as machine, max(name) as name from called group by id order by id) one) as callers,
         (select jsonb_agg(one) from (select account as id, (array_agg(account_name order by day desc) filter (where account_name is not null))[1] as name from week group by account order by account) one) as accounts,
         (select jsonb_agg(sums) from sums) as rows
       from machines_computers h where h.id = $1 and h.account_id = $2 and h.revoked_at is null`,
      [hubId, accountId, from, WEEK_DAYS],
    )
    if (!found) throw notFound()
    return { from, first: found.first, callers: found.callers ?? [], accounts: found.accounts ?? [], rows: found.rows ?? [] }
  }

  return {
    async changed(tx, { machineId }, change) {
      if (change === 'revoked') await tx.query('delete from machines_hub_usage where hub_id = $1', [machineId])
    },
    routes(app) {
      app.post('/runner/hub/usage', takesUpTo(MAX_BODY), async c => {
        const { machineId, accountId, body } = await fromMachine(c, usageBody)
        if (!open(accountId)) throw closed()
        await save(accountId, machineId, body)
        return c.json({ ok: true })
      })
      app.get('/machines/:id/hub/usage', async c => {
        const accountId = await requireAccount(c)
        if (!open(accountId)) throw closed()
        return c.json(await week(accountId, c.req.param('id'), weekQuery.parse(c.req.query()).from))
      })
    },
  }
}
