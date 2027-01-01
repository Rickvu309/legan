import type { OnStretch, OnTimes, Silence } from '../../../../shared/index.ts'
import type { AccountId, MachineId, Tx } from '../../platform/index.ts'
import { OFFLINE_AFTER_MS } from './freshness.ts'
import { hubIsSetOn, notFound } from './hubs.ts'
import type { Part, PartContext } from './parts.ts'
import type { Report } from './poll.ts'
import { ownComputer } from './store.ts'
import { privatePersonSql } from './management.ts'

const DAY_MS = 24 * 60 * 60_000
const KEEP_DAYS = 90
const KEPT_MS = KEEP_DAYS * DAY_MS
const ALL_BACK_MS = 90_000

type Kind = 'computer' | 'hub'
type Row = { kind: Kind; started_at: Date; ended_at: Date | null; ended: Silence | null }
type Now = { own: boolean; computer: boolean; hub: boolean; answering: boolean; was_hub: boolean; set_on: boolean | null }

const HEARD_EARLIER = '(select max(earlier.last_seen_at) from machines_computers earlier where earlier.replaced_by = machine_id)'
const LAST_HEARD = `coalesce((select last_seen_at from machines_computers where id = machine_id), ${HEARD_EARLIER})`

async function heard(tx: Tx, machineId: MachineId, when: string): Promise<Date | null> {
  const { rows: [row] } = await tx.query<{ at: Date | null }>(`select ${when} as at from (select $1::text as machine_id) asked`, [machineId])
  return row?.at ?? null
}

async function move(tx: Tx, before: MachineId, after: MachineId) {
  const { rows: [own] } = await tx.query<{ at: Date | null }>("select min(started_at) as at from machines_on_times where machine_id = $1 and kind = 'computer'", [after])
  if (own?.at) {
    await tx.query('delete from machines_on_times where machine_id = $1 and started_at >= $2', [before, own.at])
    await tx.query(
      `update machines_on_times set ended_at = least($2, coalesce(ended_at, greatest(started_at, ${LAST_HEARD}))), ended = coalesce(ended, 'not_heard')
       where machine_id = $1 and (ended_at is null or ended_at > $2)`,
      [before, own.at],
    )
  }
  await tx.query('update machines_on_times set machine_id = $2 where machine_id = $1', [before, after])
}

async function start(tx: Tx, accountId: AccountId, machineId: MachineId, kind: Kind, now: Date, on: boolean | null = null) {
  const { rowCount } = await tx.query(
    `update machines_on_times set ended_at = null, ended = null
     where machine_id = $1 and kind = $2 and ended_at > $3 and started_at = (select max(started_at) from machines_on_times where machine_id = $1 and kind = $2)`,
    [machineId, kind, new Date(now.getTime() - OFFLINE_AFTER_MS)],
  )
  if (!rowCount) await tx.query('insert into machines_on_times (machine_id, account_id, kind, started_at, set_on) values ($1, $2, $3, $4, $5) on conflict do nothing', [machineId, accountId, kind, now, on])
}

const explain = (tx: Tx, machineId: MachineId, { why, agoMs }: NonNullable<Report['silence']>, now: Date) =>
  tx.query(
    `with first as (
       select coalesce(max(started_at), $3::timestamptz) as at from machines_on_times where machine_id = $1 and kind = 'computer' and started_at < $3
     ), gap as (
       select ended_at, ended, lead(started_at) over (order by started_at) as back_at from machines_on_times
       where machine_id = $1 and kind = 'computer' and started_at >= (select at from first)
     )
     update machines_on_times silent set ended = case
       when $2 = 'no_internet' and silent.kind = 'hub' and not exists (select 1 from machines_on_times back where back.machine_id = $1 and back.kind = 'hub' and back.started_at = gap.back_at) then 'not_running'
       else $2 end
     from gap
     where silent.machine_id = $1 and silent.kind in ('computer', 'hub') and silent.started_at >= (select at from first)
       and silent.ended = 'not_heard' and gap.ended = 'not_heard' and silent.ended_at = gap.ended_at and gap.back_at >= $3`,
    [machineId, why, new Date(now.getTime() - Math.min(agoMs, KEPT_MS))],
  )

function hubEnding(on: boolean | null, before: boolean | null): Silence {
  if (on === null) return 'not_running'
  return on && before !== false ? 'stopped' : 'turned_off'
}

const keepSetting = (tx: Tx, machineId: MachineId, on: boolean | null) =>
  tx.query(
    "update machines_on_times set set_on = $2 where machine_id = $1 and kind = 'hub' and started_at = (select max(started_at) from machines_on_times where machine_id = $1 and kind = 'hub')",
    [machineId, on],
  )

export function createOnTimes({ platform, requireReader }: PartContext): Part {
  const { db, clock, log } = platform
  const startedAt = clock.now().getTime()
  let heardBefore: Promise<number> | null = null

  const deleteOld = () =>
    db.query(`delete from machines_on_times where coalesce(ended_at, ${LAST_HEARD}, started_at) < $1`, [new Date(clock.now().getTime() - KEPT_MS)]).catch((error: unknown) => log.warn('machines.on_times_not_deleted', { error }))
  platform.every(DAY_MS, deleteOld, { atOnce: true })

  async function newestBefore(tx: Tx, machineId: MachineId, last: Date | null): Promise<number> {
    heardBefore ??= tx
      .query<{ at: Date | null }>('select max(last_seen_at) as at from machines_computers where id <> $1', [machineId])
      .then(({ rows }) => Math.max(rows[0]?.at?.getTime() ?? 0, last?.getTime() ?? 0))
      .catch((error: unknown) => {
        heardBefore = null
        throw error
      })
    return heardBefore
  }

  async function serverWasAway(tx: Tx, machineId: MachineId, last: Date | null): Promise<boolean> {
    const newest = await newestBefore(tx, machineId, last)
    return last !== null && last.getTime() < startedAt && clock.now().getTime() - startedAt < ALL_BACK_MS && newest - last.getTime() < OFFLINE_AFTER_MS
  }

  const isQuiet = (last: Date | null): last is Date => last !== null && clock.now().getTime() - last.getTime() >= OFFLINE_AFTER_MS

  async function read(tx: Tx, machineId: MachineId): Promise<OnTimes> {
    const last = await heard(tx, machineId, LAST_HEARD)
    const isOn = !isQuiet(last) || (await serverWasAway(tx, machineId, last))
    const { rows } = await tx.query<Row>('select kind, started_at, ended_at, ended from machines_on_times where machine_id = $1 order by started_at', [machineId])
    const stretch = ({ started_at: from, ended_at: to, ended }: Row): OnStretch => {
      if (to || isOn) return { from: from.toISOString(), to: to?.toISOString() ?? null, ended }
      return { from: from.toISOString(), to: new Date(Math.max(from.getTime(), last.getTime())).toISOString(), ended: 'not_heard' }
    }
    const of = (kind: Kind) => rows.filter(row => row.kind === kind).map(stretch)
    return { since: (rows[0]?.started_at ?? clock.now()).toISOString(), computer: of('computer'), hub: of('hub') }
  }

  return {
    async reported(tx, { machineId, accountId }, { silence, hub }, seenBefore) {
      const at = clock.now()
      const last = seenBefore ?? (await heard(tx, machineId, HEARD_EARLIER))
      const serverAway = await serverWasAway(tx, machineId, last)
      const wasOff = isQuiet(last) && (!serverAway || (silence !== undefined && silence.why !== 'no_internet'))
      const { rows: [now] } = await tx.query<Now>(
        `select (select ${privatePersonSql('c')} = account_id from machines_computers c where id = $1) as own,
           coalesce(bool_or(kind = 'computer'), false) as computer, coalesce(bool_or(kind = 'hub'), false) as hub,
           coalesce((select answering from machines_hubs where machine_id = $1), false) as answering,
           exists (select 1 from machines_on_times where machine_id = $1 and kind = 'hub') as was_hub,
           (select set_on from machines_on_times where machine_id = $1 and kind = 'hub' order by started_at desc limit 1) as set_on
         from machines_on_times where machine_id = $1 and ended_at is null`,
        [machineId],
      )
      if (!now?.own) return
      if (wasOff) await tx.query("update machines_on_times set ended_at = greatest(started_at, $2), ended = 'not_heard' where machine_id = $1 and ended_at is null", [machineId, last])
      const running = wasOff ? { computer: false, hub: false } : now
      if (!running.computer) await start(tx, accountId, machineId, 'computer', at)
      const on = hubIsSetOn(hub)
      if (now.answering && !running.hub) await start(tx, accountId, machineId, 'hub', at, on)
      if (!now.answering && running.hub) await tx.query("update machines_on_times set ended_at = greatest(started_at, $2), ended = $3 where machine_id = $1 and kind = 'hub' and ended_at is null", [machineId, isQuiet(last) ? last : at, hubEnding(on, now.set_on)])
      const setOn = now.answering || now.set_on !== false ? on : false
      if (now.was_hub && setOn !== now.set_on) await keepSetting(tx, machineId, setOn)
      if (silence) await explain(tx, machineId, silence, at)
    },
    replaced: (tx, before, after) => move(tx, before.machineId, after.machineId),
    returned: (tx, before, after) => move(tx, before.machineId, after.machineId),
    routes(app) {
      app.get('/machines/:id/on-times', async c => {
        const { workspace, person } = await requireReader(c)
        const machineId = workspace === person ? await ownComputer(db, workspace, person, c.req.param('id'), true) : null
        if (!machineId) throw notFound()
        return c.json((await db.tx(tx => read(tx, machineId))) satisfies OnTimes)
      })
    },
  }
}
