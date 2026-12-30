import { z } from 'zod'
import type { HubHour, HubHours } from '../../../../shared/index.ts'
import { HttpError, type AccountId, type MachineId, type Tx } from '../../platform/index.ts'
import { closed, notFound, type Hubs } from './hubs.ts'
import { hubIn } from './names.ts'
import type { Part, PartContext } from './parts.ts'
import { computerOwner, ownComputer } from './store.ts'

const HOUR_MS = 60 * 60_000
const DAY_MS = 24 * HOUR_MS
const QUARTER_MS = 15 * 60_000
const KEPT_DAYS = 8
const MAX_QUARTERS = 2 * 25 * 4

const count = z.int().min(0)
const quarter = z.object({ at: z.iso.datetime().refine(at => Date.parse(at) % QUARTER_MS === 0, 'not the start of a quarter of an hour'), tokens: count, requests: count.min(1) })
export const hoursSchema = z.array(quarter).max(MAX_QUARTERS).refine(hours => new Set(hours.map(({ at }) => Date.parse(at))).size === hours.length, 'the same quarter of an hour is there twice')

const hoursQuery = z.object({ zone: z.string().regex(/^[A-Za-z][\w+/-]{0,63}$/, 'Not a time zone.') })

type Span = { yesterday: Date; today: Date; tomorrow: Date }
type JobHoursAsk = { signIns: readonly string[]; from: Date; to: Date; zone: string }
type JobHour = { at: Date; source: string | null; tokens: number; jobs: number; notCounted: number }
export type ReadJobHours = (accountId: AccountId, ask: JobHoursAsk) => Promise<JobHour[]>
export type SaveHours = (tx: Tx, hub: { hubId: MachineId; accountId: AccountId; ledger: string }, hours: z.output<typeof hoursSchema>) => Promise<void>

const isUnknownZone = (error: unknown): boolean => error instanceof Error && 'code' in error && error.code === '22023'

export function createHubHours({ platform, requireReader }: PartContext, { open }: Pick<Hubs, 'open'>, jobHours: ReadJobHours): { part: Part; save: SaveHours } {
  const { db, clock, log } = platform
  const keptFrom = () => clock.now().getTime() - KEPT_DAYS * DAY_MS

  const deleteOld = () =>
    db.query('delete from machines_hub_hours where at < $1', [new Date(keptFrom())]).catch((error: unknown) => log.warn('machines.hub_hours_not_deleted', { error }))
  platform.every(HOUR_MS, deleteOld, { atOnce: true })

  async function spanOf(zone: string): Promise<Span> {
    try {
      const { rows: [span] } = await db.query<Span>(
        `select (day - 1)::timestamp at time zone $2 as yesterday, day::timestamp at time zone $2 as today, (day + 1)::timestamp at time zone $2 as tomorrow
         from (select ($1::timestamptz at time zone $2)::date as day) now`,
        [clock.now(), zone],
      )
      if (!span) throw new Error('The database gave no day.')
      return span
    } catch (error) {
      if (isUnknownZone(error)) throw new HttpError(400, 'unknown_time_zone', 'Legan doesn’t know this time zone.')
      throw error
    }
  }

  async function hoursOf(accountId: AccountId, person: AccountId, hub: string, zone: string): Promise<HubHours> {
    const hubId = await ownComputer(db, accountId, person, hub, true)
    if (!hubId) throw notFound()
    const { yesterday, today, tomorrow } = await spanOf(zone)
    const { rows: signIns } = await db.query<{ id: string }>('select id from machines_accounts where machine_id = $1 and account_id = $2', [hubId, accountId])
    const [{ rows: through }, { rows: [reports] }, ended] = await Promise.all([
      db.query<{ at: Date; tokens: number; requests: number }>(
        `select date_trunc('hour', at, $4) as at, sum(tokens)::float8 as tokens, sum(requests)::float8 as requests
         from machines_hub_hours where hub_id = $1 and at >= $2 and at < $3 group by 1`,
        [hubId, yesterday, tomorrow, zone],
      ),
      db.query<{ known: boolean }>(
        `select exists (select 1 from machines_hub_hours where hub_id = $1) or not exists (select 1 from machines_hub_usage where hub_id = $1 and day >= ($2::timestamptz at time zone 'UTC')::date) as known`,
        [hubId, yesterday],
      ),
      jobHours(accountId, { signIns: signIns.map(({ id }) => id), from: yesterday, to: tomorrow, zone }),
    ])
    const jobs = ended.flatMap(({ source, ...one }) => {
      const used = source && hubIn(source)
      if (!used) return [one]
      return used === hubId ? [{ at: one.at, tokens: 0, jobs: one.jobs + one.notCounted, notCounted: 0 }] : []
    })
    const hours = new Map<number, HubHour>()
    const add = ({ at, tokens = 0, requests = 0, jobs: used = 0 }: { at: Date; tokens?: number; requests?: number; jobs?: number }) => {
      const before = hours.get(at.getTime()) ?? { at: at.toISOString(), tokens: 0, requests: 0, jobs: 0 }
      hours.set(at.getTime(), { ...before, tokens: before.tokens + tokens, requests: before.requests + requests, jobs: before.jobs + used })
    }
    for (const one of through) add(one)
    for (const one of jobs) if (one.jobs) add(one)
    const sorted = [...hours].toSorted(([a], [b]) => a - b)
    const between = (from: Date, to: Date) => sorted.flatMap(([at, one]) => (at >= from.getTime() && at < to.getTime() ? [one] : []))
    return { today: between(today, tomorrow), yesterday: between(yesterday, today), notCounted: jobs.reduce((sum, { at, notCounted }) => sum + (at >= today ? notCounted : 0), 0), known: !!reports?.known }
  }

  return {
    async save(tx, { hubId, accountId, ledger }, hours) {
      const now = clock.now().getTime()
      const kept = hours.filter(({ at }) => Date.parse(at) >= keptFrom() && Date.parse(at) <= now + DAY_MS)
      if (!kept.length || (await computerOwner(tx, accountId, hubId)) !== accountId) return
      await tx.query(
        `insert into machines_hub_hours as kept (hub_id, at, ledger, account_id, tokens, requests)
         select $1, t.at, $2, $3, t.tokens, t.requests from jsonb_to_recordset($4) t (at timestamptz, tokens bigint, requests bigint) order by t.at
         on conflict (hub_id, at, ledger) do update set tokens = greatest(kept.tokens, excluded.tokens), requests = greatest(kept.requests, excluded.requests)`,
        [hubId, ledger, accountId, JSON.stringify(kept)],
      )
    },
    part: {
      async changed(tx, { machineId }, change) {
        if (change === 'revoked') await tx.query('delete from machines_hub_hours where hub_id = $1', [machineId])
      },
      routes(app) {
        app.get('/machines/:id/hub/hours', async c => {
          const { workspace: accountId, person } = await requireReader(c)
          if (!open(accountId)) throw closed()
          return c.json(await hoursOf(accountId, person, c.req.param('id'), hoursQuery.parse(c.req.query()).zone))
        })
      },
    },
  }
}
