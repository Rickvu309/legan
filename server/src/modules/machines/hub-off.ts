import type { Silence } from '../../../../shared/index.ts'
import type { AccountId, MachineId, Platform, Queryable, Tx } from '../../platform/index.ts'
import { OFFLINE_AFTER_MS } from './freshness.ts'
import type { Hubs } from './hubs.ts'
import { sameOwner } from './store.ts'

const MINUTE_MS = 60_000
const HOUR_MS = 60 * MINUTE_MS
const DAY_MS = 24 * HOUR_MS

const SILENT_FOR_MS = 10 * MINUTE_MS
const AGAIN_AFTER_MS = DAY_MS
const NIGHTS_IN_A_ROW = 3
const SAME_MOMENT_MS = MINUTE_MS
const SAME_TIME_OF_DAY_MS = 2 * HOUR_MS
const OLD_NEWS_MS = 2 * DAY_MS

type Row = {
  machine_id: MachineId
  account_id: AccountId
  person: AccountId
  name: string
  paused: boolean
  started_at: Date
  ended_at: Date | null
  ended: Silence | null
  told_at: Date | null
  told_nights: boolean
  next_at: Date | null
  set_on: boolean | null
  computer_is_on: boolean
  computer_since: Date | null
}

export type HubStretch = { machineId: MachineId; startedAt: string; since: string }
export type OffHub = HubStretch & { accountId: AccountId; person: AccountId; name: string; habit: 'asleep' | 'off' | null; computerIsOn: boolean }

export type HubsOff = {
  list(): Promise<OffHub[]>
  check(q: Queryable, stretch: HubStretch): Promise<OffHub | 'wait' | null>
  told(tx: Tx, hub: OffHub): Promise<boolean>
  notTold(q: Queryable, stretch: HubStretch): Promise<void>
}

const STRETCHES = `select s.machine_id, c.account_id, coalesce(c.owner_id, c.account_id) as person, c.name, c.paused_at is not null as paused,
    s.started_at, coalesce(s.ended_at, case when c.last_seen_at <= $1 then greatest(s.started_at, c.last_seen_at) end) as ended_at, s.ended, s.told_at, s.told_nights,
    lead(s.started_at) over (partition by s.machine_id order by s.started_at) as next_at,
    s.set_on, coalesce(c.last_seen_at > $1, false) as computer_is_on,
    (select max(started_at) from machines_on_times where machine_id = s.machine_id and kind = 'computer') as computer_since
  from machines_on_times s join machines_computers c on c.id = s.machine_id
  where s.kind = 'hub' and c.revoked_at is null
    and not exists (select 1 from machines_computers later where later.same_as = c.id and later.revoked_at is null and ${sameOwner('later', 'c')})`

const isGone = (row: Row): row is Row & { ended_at: Date } => row.ended_at !== null && !row.next_at && row.set_on === true && !row.paused

const machinesOf = (rows: readonly Row[]): number => new Set(rows.map(row => row.machine_id)).size

function wasLegan(since: number, rows: readonly Row[], now: number): boolean {
  const on = rows.filter(row => row.started_at.getTime() <= since && (!row.ended_at || row.ended_at.getTime() >= since - SAME_MOMENT_MS))
  const fell = on.filter(row => row.set_on !== false && row.ended_at && row.ended_at.getTime() <= since + SAME_MOMENT_MS && (!row.next_at || now - row.next_at.getTime() < SILENT_FOR_MS))
  return new Set(fell.map(row => row.person)).size > 1 && machinesOf(fell) * 2 > machinesOf(on)
}

function nightsBefore(rows: readonly Row[], since: number): { seen: Row[]; nights: Row[] } {
  const silences = rows.flatMap(row => {
    if (!row.ended_at || !row.next_at || row.set_on !== true || row.ended === 'no_internet') return []
    const [from, to] = [row.ended_at.getTime(), row.next_at.getTime()]
    return to <= since && to - from >= SILENT_FOR_MS ? [{ row, from, to }] : []
  })
  const seen: Row[] = []
  const nights: Row[] = []
  for (let at = since - DAY_MS; ; at -= DAY_MS) {
    const then = silences.filter(({ from, to }) => from <= at + SAME_TIME_OF_DAY_MS && to >= at - SAME_TIME_OF_DAY_MS)
    if (!then.length) return { seen, nights }
    seen.push(...then.map(({ row }) => row))
    const own = then.find(({ row, from, to }) => to - from < DAY_MS && !nights.includes(row))
    if (own) nights.push(own.row)
  }
}

export function createHubsOff({ db, clock }: Pick<Platform, 'db' | 'clock'>, { open }: Pick<Hubs, 'open'>): HubsOff {
  const serverStartedAt = clock.now().getTime()
  const quietSince = () => new Date(clock.now().getTime() - OFFLINE_AFTER_MS)

  async function lately(q: Queryable, now: number): Promise<Row[]> {
    const from = new Date(now - OLD_NEWS_MS - AGAIN_AFTER_MS - SAME_MOMENT_MS)
    return (await q.query<Row>(`${STRETCHES} and (s.ended_at is null or s.ended_at >= $2) order by s.machine_id, s.started_at`, [quietSince(), from])).rows
  }

  function sinceOf(row: Row, rows: readonly Row[], now: number): number | 'wait' | null {
    if (!isGone(row) || !open(row.account_id)) return null
    const since = row.ended_at.getTime()
    if (now - since > OLD_NEWS_MS) return null
    const newest = Math.max(serverStartedAt, since, row.computer_since?.getTime() ?? 0)
    return now - newest < SILENT_FOR_MS || wasLegan(since, rows, now) ? 'wait' : since
  }

  async function habitOf(q: Queryable, machineId: MachineId, since: number): Promise<OffHub['habit'] | 'told'> {
    const { rows } = await q.query<Row>(`${STRETCHES} and s.machine_id = $2 order by s.started_at`, [quietSince(), machineId])
    const { seen, nights } = nightsBefore(rows, since)
    if (seen.some(row => row.told_nights)) return 'told'
    if (nights.length < NIGHTS_IN_A_ROW - 1) return null
    return nights.slice(0, NIGHTS_IN_A_ROW - 1).every(night => night.ended === 'asleep') ? 'asleep' : 'off'
  }

  async function offHub(q: Queryable, row: Row, since: number): Promise<OffHub | null> {
    const habit = await habitOf(q, row.machine_id, since)
    if (habit === 'told') return null
    return { machineId: row.machine_id, accountId: row.account_id, person: row.person, name: row.name, startedAt: row.started_at.toISOString(), since: new Date(since).toISOString(), habit, computerIsOn: row.computer_is_on }
  }

  async function check(q: Queryable, { machineId, startedAt, since }: HubStretch): Promise<OffHub | 'wait' | null> {
    const now = clock.now().getTime()
    const rows = await lately(q, now)
    const row = rows.find(one => one.machine_id === machineId && one.started_at.getTime() === Date.parse(startedAt))
    if (!row || row.ended_at?.getTime() !== Date.parse(since)) return null
    const found = sinceOf(row, rows, now)
    return typeof found === 'number' ? offHub(q, row, found) : found
  }

  return {
    async list() {
      const now = clock.now().getTime()
      const rows = await lately(db, now)
      const toldToday = new Set(rows.flatMap(row => (row.told_at && now - row.told_at.getTime() < AGAIN_AFTER_MS ? [row.machine_id] : [])))
      const found: OffHub[] = []
      for (const row of rows) {
        const since = toldToday.has(row.machine_id) ? null : sinceOf(row, rows, now)
        const hub = typeof since === 'number' ? await offHub(db, row, since) : null
        if (hub) found.push(hub)
      }
      return found
    },
    check,
    async told(tx, hub) {
      const still = await check(tx, hub)
      if (!still || still === 'wait') return false
      const { rowCount } = await tx.query(
        "update machines_on_times set told_at = $4, told_nights = $5 where machine_id = $1 and kind = 'hub' and started_at = $2 and (told_at is null or told_at < $3)",
        [hub.machineId, hub.startedAt, hub.since, clock.now(), hub.habit !== null],
      )
      return rowCount > 0
    },
    async notTold(q, { machineId, startedAt }) {
      await q.query("update machines_on_times set told_at = null, told_nights = false where machine_id = $1 and kind = 'hub' and started_at = $2", [machineId, startedAt])
    },
  }
}
