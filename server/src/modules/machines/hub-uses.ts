import { randomUUID } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { z } from 'zod'
import type { HubUse, HubUsedWeek } from '../../../../shared/index.ts'
import type { AccountId, MachineId, Queryable, Tx } from '../../platform/index.ts'
import { closed, notFound, type Hubs } from './hubs.ts'
import { counts, daysOf, inRange, LEDGER, MAX_KEPT_PER_DAY, tooMany, WEEK_DAYS, weekQuery } from './hub-usage.ts'
import { GUEST, strangerName } from './names.ts'
import type { Part, PartContext } from './parts.ts'
import { text } from './poll.ts'
import { computerOwner, ownComputer } from './store.ts'

const COLLECTION = 'hubUses'
const MAX_FORMS = 6

const mark = z.string().regex(GUEST)
const name = strangerName(60)

const formSchema = z.object({ form: z.enum(['anthropic', 'responses', 'chat']), kind: z.enum(['key', 'local']) })

const useSchema = z.object({
  mark,
  name,
  state: z.enum(['answers', 'refused', 'silent']),
  forms: z.array(formSchema).max(MAX_FORMS).nullable().default(null),
  limited: z.object({ until: z.iso.datetime() }).nullable().catch(null),
})

const fieldSchema = z.object({ uses: useSchema.nullable() })

const total = z
  .object({ model: text(100), kind: z.string().regex(/^[a-z_]{1,40}$/).nullable(), ...counts.shape })
  .refine(({ requests, notCounted }) => notCounted <= requests, 'more requests are not counted than there were')

const usedBody = z.object({ mark, name, ledger: z.string().regex(LEDGER), days: daysOf(total, ({ model, kind }) => JSON.stringify([model, kind])) })

export type UseRow = { machine_id: MachineId; mark: string; name: string | null; state: HubUse['state']; forms: HubUse['forms']; limited: HubUse['limited'] }

const USE_COLUMNS = 'machine_id, mark, name, state, forms, limited'

const shown = ({ machine_id, mark: by, name: called, state, forms, limited }: UseRow): Omit<HubUse, 'id'> => ({ machine: machine_id, mark: by, name: called, state, forms, limited })

export async function usesOf(q: Queryable, accountId: AccountId, machineIds: readonly string[] | null, lock: '' | 'for share'): Promise<UseRow[]> {
  const { rows } = await q.query<UseRow>(`select ${USE_COLUMNS} from machines_hub_uses u
     where account_id = $1 and ($2::text[] is null or machine_id = any($2))
       and exists (select 1 from machines_computers c where c.id = u.machine_id and coalesce(c.owner_id, c.account_id) = $1)
     order by machine_id ${lock}`, [accountId, machineIds])
  return rows
}

type WeekRow = { first: string | null; hubs: HubUsedWeek['hubs'] | null; rows: HubUsedWeek['rows'] | null }

async function forgetUsed(tx: Tx, machineId: MachineId) {
  await tx.query('delete from machines_hub_used where machine_id = $1', [machineId])
}

export function createHubUses({ platform, records, requireReader }: PartContext, { open, fromMachine }: Pick<Hubs, 'open' | 'fromMachine'>): Part {
  const { db, clock, log } = platform

  async function mirror(tx: Tx, accountId: AccountId, machineId: MachineId, next: UseRow | null) {
    const target = { mutationId: `machines:hub-use:${machineId}:${randomUUID()}`, collection: COLLECTION, id: machineId } as const
    const [result] = await records.mutate(accountId, 'server:machines', [next ? { ...target, op: 'put', person: await computerOwner(tx, accountId, machineId), data: shown(next) } : { ...target, op: 'delete' }], { tx })
    if (result && result.status !== 'applied' && result.status !== 'duplicate') log.warn('machines.hub_use_mirror_refused', { machineId, status: result.status })
  }

  async function end(tx: Tx, accountId: AccountId, machineId: MachineId) {
    const { rowCount } = await tx.query('delete from machines_hub_uses where machine_id = $1', [machineId])
    if (rowCount) await mirror(tx, accountId, machineId, null)
  }

  async function save(accountId: AccountId, machineId: MachineId, { mark: by, name: called, ledger, days }: z.output<typeof usedBody>) {
    inRange(days, clock.now())
    const totals = days.flatMap(({ day, totals: all }) => all.map(({ notCounted, kind, ...each }) => ({ ...each, day, kind: kind ?? '', not_counted: notCounted })))
    await db.tx(async tx => {
      const { rowCount } = await tx.query('select 1 from machines_computers where id = $1 and account_id = $2 and revoked_at is null for no key update', [machineId, accountId])
      if (!rowCount) throw notFound()
      if ((await computerOwner(tx, accountId, machineId)) !== accountId) return forgetUsed(tx, machineId)
      await tx.query(
        `insert into machines_hub_used as kept (machine_id, account_id, mark, ledger, name, day, model, kind, fresh, cached, written, output, requests, not_counted)
         select $1, $2, $3, $4, $5, t.* from jsonb_to_recordset($6) t (day date, model text, kind text, fresh bigint, cached bigint, written bigint, output bigint, requests bigint, not_counted bigint)
         order by t.day, t.model, t.kind
         on conflict (machine_id, day, mark, ledger, model, kind) do update set name = coalesce(excluded.name, kept.name),
           fresh = greatest(kept.fresh, excluded.fresh), cached = greatest(kept.cached, excluded.cached), written = greatest(kept.written, excluded.written),
           output = greatest(kept.output, excluded.output), requests = greatest(kept.requests, excluded.requests), not_counted = greatest(kept.not_counted, excluded.not_counted)`,
        [machineId, accountId, by, ledger, called, JSON.stringify(totals)],
      )
      const { rowCount: full } = await tx.query('select 1 from machines_hub_used where machine_id = $1 and day = any($2::date[]) group by day having count(*) > $3', [machineId, days.map(({ day }) => day), MAX_KEPT_PER_DAY])
      if (full) throw tooMany()
    })
  }

  async function week(accountId: AccountId, person: AccountId, asked: string, from: string): Promise<HubUsedWeek> {
    const machineId = await ownComputer(db, accountId, person, asked)
    if (!machineId) throw notFound()
    const { rows: [found] } = await db.query<WeekRow>(
      `with week as (
         select * from machines_hub_used where machine_id = $1 and day >= $3::date and day < $3::date + $4::int
       ), sums as (
         select to_char(day, 'YYYY-MM-DD') as day, mark as hub, model, nullif(kind, '') as kind, sum(fresh)::float8 as fresh, sum(cached)::float8 as cached,
           sum(written)::float8 as written, sum(output)::float8 as output, sum(requests)::float8 as requests, sum(not_counted)::float8 as "notCounted"
         from week w group by w.day, w.mark, w.model, w.kind order by w.day, w.mark, w.model, w.kind
       )
       select (select to_char(min(day), 'YYYY-MM-DD') from machines_hub_used where machine_id = c.id) as first,
         (select jsonb_agg(one) from (select mark as id, (array_agg(name order by day desc) filter (where name is not null))[1] as name from week group by mark order by mark) one) as hubs,
         (select jsonb_agg(sums) from sums) as rows
       from machines_computers c where c.id = $1 and c.account_id = $2 and c.revoked_at is null`,
      [machineId, accountId, from, WEEK_DAYS],
    )
    if (!found) throw notFound()
    return { from, first: found.first, hubs: found.hubs ?? [], rows: found.rows ?? [] }
  }

  return {
    async reported(tx, { accountId, machineId }, { hub }) {
      const field = fieldSchema.safeParse(hub)
      if (!field.success) return
      const { uses } = field.data
      if (!uses || !open(accountId) || await computerOwner(tx, accountId, machineId) !== accountId) return end(tx, accountId, machineId)
      const [before] = await usesOf(tx, accountId, [machineId], '')
      const forms = uses.forms ?? (before?.mark === uses.mark ? before.forms : [])
      const next: UseRow = { machine_id: machineId, ...uses, forms }
      if (isDeepStrictEqual(before, next)) return
      await tx.query(
        `insert into machines_hub_uses (machine_id, account_id, mark, name, state, forms, limited) values ($1, $2, $3, $4, $5, $6, $7)
         on conflict (machine_id) do update set mark = excluded.mark, name = excluded.name, state = excluded.state, forms = excluded.forms, limited = excluded.limited`,
        [machineId, accountId, next.mark, next.name, next.state, JSON.stringify(forms), next.limited && JSON.stringify(next.limited)],
      )
      await mirror(tx, accountId, machineId, next)
    },
    async replaced(tx, before, after) {
      const { rows } = await tx.query<UseRow>(
        `update machines_hub_uses set machine_id = $2, state = case when state = 'refused' then state else 'silent' end where machine_id = $1 and account_id = $3
           and not exists (select 1 from machines_hub_uses own where own.machine_id = $2) returning ${USE_COLUMNS}`,
        [before.machineId, after.machineId, after.accountId],
      )
      if (!rows[0]) return
      await mirror(tx, after.accountId, before.machineId, null)
      await mirror(tx, after.accountId, after.machineId, rows[0])
    },
    async changed(tx, { accountId, machineId }, change) {
      if (change !== 'revoked') return
      await end(tx, accountId, machineId)
      await forgetUsed(tx, machineId)
    },
    routes(app) {
      app.post('/runner/hub/used', async c => {
        const { machineId, accountId, body } = await fromMachine(c, usedBody)
        if (!open(accountId)) throw closed()
        await save(accountId, machineId, body)
        return c.json({ ok: true })
      })
      app.get('/machines/:id/hub/used', async c => {
        const { workspace: accountId, person } = await requireReader(c)
        if (!open(accountId)) throw closed()
        return c.json(await week(accountId, person, c.req.param('id'), weekQuery.parse(c.req.query()).from))
      })
    },
  }
}
