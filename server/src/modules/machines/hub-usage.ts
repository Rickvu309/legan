import { z } from 'zod'
import type { HubUsageWeek } from '../../../../shared/index.ts'
import { HttpError, parseId, takesUpTo, type AccountId, type MachineId, type Tx } from '../../platform/index.ts'
import { hoursSchema, type SaveHours } from './hub-hours.ts'
import { closed, heldEntry, MAX_GUESTS, notFound, type Hubs } from './hubs.ts'
import { GUEST, TEAMMATE } from './names.ts'
import type { Part, PartContext } from './parts.ts'
import { text } from './poll.ts'
import { computerOwner, ownComputer } from './store.ts'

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
  hours: hoursSchema.default([]),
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

const guestStays = () => new HttpError(409, 'hub_guest_stays', 'The hub hasn’t said that this person is gone. If they still stand under Teammates, end their access first. Then try again once the hub no longer lists them.')

const LISTED = `select h.removed, h.let_in, h.report->'guests' as guests, h.shown is not null and coalesce(jsonb_array_length(h.report->'guests') < ${MAX_GUESTS}, false) as whole from machines_hubs h where h.machine_id = $1`
const STAYS = (caller: string) => `(not l.whole or ${caller} = any(l.removed) or l.guests @> jsonb_build_array(jsonb_build_object('id', ${caller})) or l.guests @> jsonb_build_array(jsonb_build_object('before', jsonb_build_array(${caller}))))`

type Former = { id: string; name: string }
type WeekRow = { first: string | null; callers: (Omit<HubUsageWeek['callers'][number], 'former'> & { former: boolean })[] | null; accounts: HubUsageWeek['accounts'] | null; rows: HubUsageWeek['rows'] | null }

async function forget(tx: Tx, hubId: MachineId) {
  await tx.query('delete from machines_hub_usage where hub_id = $1', [hubId])
  await tx.query('delete from machines_hub_unnamed where hub_id = $1', [hubId])
}

export function createHubUsage({ platform, requireReader }: PartContext, { open, fromMachine }: Pick<Hubs, 'open' | 'fromMachine'>, saveHours: SaveHours): Part {
  const { db, clock, log } = platform

  const deleteOld = () =>
    db.query("delete from machines_hub_usage where day < $1::timestamptz at time zone 'UTC'", [keptFrom(clock.now())]).catch((error: unknown) => log.warn('machines.hub_usage_not_deleted', { error }))
  platform.every(DAY_MS, deleteOld, { atOnce: true })

  async function save(accountId: AccountId, hubId: MachineId, { ledger, names, days, hours }: z.output<typeof usageBody>) {
    inRange(days, clock.now())
    const totals = days.flatMap(({ day, totals: all }) => all.map(({ notCounted, kind, ...each }) => ({
      ...each, day, kind: kind ?? '', not_counted: notCounted, caller_name: names[each.caller] ?? null, account_name: names[each.account] ?? null,
    })))
    await db.tx(async tx => {
      const { rowCount } = await tx.query('select 1 from machines_computers where id = $1 and account_id = $2 and revoked_at is null for no key update', [hubId, accountId])
      if (!rowCount) throw notFound()
      if ((await computerOwner(tx, accountId, hubId)) !== accountId) return forget(tx, hubId)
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
         select $1, $2, $3, t.day, t.caller, t.account, t.model, t.kind, coalesce(j.caller_id, b.machine, h.ended->>t.caller), case when m.caller is null then t.caller_name end, t.account_name, t.fresh, t.cached, t.written, t.output, t.requests, t.not_counted
         from sent t
         left join machines_hub_joins j on j.id = t.caller and j.hub_id = $1
         left join before b on b.caller = t.caller
         left join machines_hubs h on h.machine_id = $1
         left join machines_hub_unnamed m on m.hub_id = $1 and m.caller = t.caller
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
      await saveHours(tx, { hubId, accountId, ledger }, hours)
    })
  }

  async function week(accountId: AccountId, person: AccountId, hub: string, from: string): Promise<HubUsageWeek> {
    const hubId = await ownComputer(db, accountId, person, hub)
    if (!hubId) throw notFound()
    const { rows: [found] } = await db.query<WeekRow>(
      `with week as (
         select * from machines_hub_usage where hub_id = $1 and day >= $3::date and day < $3::date + $4::int
       ), people as (
         select caller, max(caller_machine) as machine, (array_agg(caller_name order by day desc) filter (where caller_name is not null))[1] as name from week group by caller
       ), listed as (
         select mark as caller, max(g->>'name') as name from machines_hubs h, jsonb_array_elements(h.report->'guests') g, jsonb_array_elements_text(jsonb_build_array(g->'id') || coalesce(g->'before', '[]')) mark
         where h.machine_id = $1 group by mark
       ), called as (
         select p.caller, coalesce(p.machine, p.caller) as id, p.machine, coalesce(c.name, case when m.caller is null then p.name else l.name end) as name, m.caller is not null and l.caller is null as former
         from people p left join machines_computers c on c.id = p.machine left join machines_hub_unnamed m on m.hub_id = $1 and m.caller = p.caller left join listed l on l.caller = p.caller
       ), sums as (
         select to_char(w.day, 'YYYY-MM-DD') as day, c.id as caller, w.account, w.model, nullif(w.kind, '') as kind, sum(w.fresh)::float8 as fresh, sum(w.cached)::float8 as cached,
           sum(w.written)::float8 as written, sum(w.output)::float8 as output, sum(w.requests)::float8 as requests, sum(w.not_counted)::float8 as "notCounted"
         from week w join called c using (caller) group by w.day, c.id, w.account, w.model, w.kind order by w.day, c.id, w.account, w.model, w.kind
       )
       select (select to_char(min(day), 'YYYY-MM-DD') from machines_hub_usage where hub_id = h.id) as first,
         (select jsonb_agg(one) from (select id, max(machine) as machine, max(name) as name, bool_or(former) as former from called group by id order by id) one) as callers,
         (select jsonb_agg(one) from (select account as id, (array_agg(account_name order by day desc) filter (where account_name is not null))[1] as name from week group by account order by account) one) as accounts,
         (select jsonb_agg(sums) from sums) as rows
       from machines_computers h where h.id = $1 and h.account_id = $2 and h.revoked_at is null`,
      [hubId, accountId, from, WEEK_DAYS],
    )
    if (!found) throw notFound()
    return { from, first: found.first, callers: (found.callers ?? []).map(({ former, ...one }) => (former ? { ...one, former } : one)), accounts: found.accounts ?? [], rows: found.rows ?? [] }
  }

  async function formers(accountId: AccountId, person: AccountId, hub: string): Promise<Former[]> {
    const asked = parseId('mach', hub)
    const hubId = asked && await db.tx(tx => heldEntry(tx, accountId, person, asked))
    if (!hubId) throw notFound()
    const { rows: [found] } = await db.query<{ guests: Former[] | null }>(
      `with listed as (${LISTED}), named as (
         select u.caller as id, (array_agg(u.caller_name order by u.day desc))[1] as name from machines_hub_usage u, listed l
         where u.hub_id = $1 and (u.caller like 'guest\\_%' or u.caller = any(l.let_in)) and u.caller_name is not null and not ${STAYS('u.caller')} group by u.caller
       )
       select (select jsonb_agg(named order by name, id) from named) as guests from machines_computers where id = $1 and account_id = $2 and revoked_at is null`,
      [hubId, accountId],
    )
    if (!found) throw notFound()
    return found.guests ?? []
  }

  async function unname(accountId: AccountId, person: AccountId, hub: string, guest: string) {
    const asked = parseId('mach', hub)
    if (!asked) throw notFound()
    await db.tx(async tx => {
      const hubId = await heldEntry(tx, accountId, person, asked)
      if (!hubId) throw notFound()
      if (!TEAMMATE.test(guest)) return
      const { rows: [now] } = await tx.query<{ stays: boolean; let_in: boolean }>(`select ${STAYS('$2::text')} as stays, $2 = any(l.let_in) as let_in from (${LISTED} order by h.machine_id for update) l`, [hubId, guest])
      if (!now?.let_in && !GUEST.test(guest)) return
      if (!now || now.stays) throw guestStays()
      await tx.query(
        `insert into machines_hub_unnamed (hub_id, caller, account_id)
         select $1, $2, $3 where exists (select 1 from machines_hub_usage where hub_id = $1 and caller = $2) on conflict do nothing`,
        [hubId, guest, accountId],
      )
      await tx.query('update machines_hub_usage set caller_name = null where hub_id = $1 and caller = $2 and caller_name is not null', [hubId, guest])
    })
  }

  return {
    async replaced(tx, before, after) {
      await tx.query('insert into machines_hub_unnamed (hub_id, caller, account_id) select $2, caller, account_id from machines_hub_unnamed where hub_id = $1 and account_id = $3 on conflict do nothing', [before.machineId, after.machineId, after.accountId])
    },
    async changed(tx, { machineId }, change) {
      if (change !== 'revoked') return
      await forget(tx, machineId)
    },
    routes(app) {
      app.post('/runner/hub/usage', takesUpTo(MAX_BODY), async c => {
        const { machineId, accountId, body } = await fromMachine(c, usageBody)
        if (!open(accountId)) throw closed()
        await save(accountId, machineId, body)
        return c.json({ ok: true })
      })
      app.get('/machines/:id/hub/usage', async c => {
        const { workspace: accountId, person } = await requireReader(c)
        if (!open(accountId)) throw closed()
        return c.json(await week(accountId, person, c.req.param('id'), weekQuery.parse(c.req.query()).from))
      })
      app.get('/machines/:id/hub/former', async c => {
        const { workspace: accountId, person } = await requireReader(c)
        if (!open(accountId)) throw closed()
        return c.json({ guests: await formers(accountId, person, c.req.param('id')) })
      })
      app.delete('/machines/:id/hub/former/:guest/name', async c => {
        const { workspace: accountId, person } = await requireReader(c)
        await unname(accountId, person, c.req.param('id'), c.req.param('guest'))
        return c.body(null, 204)
      })
    },
  }
}
