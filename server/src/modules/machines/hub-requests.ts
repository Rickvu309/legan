import { z } from 'zod'
import type { HubAction, HubNotAsked, HubReason, HubRequest, HubRequests, HubRunnerReason, StaysOnFacts } from '../../../../shared/index.ts'
import { HttpError, parseId, type AccountId, type MachineId, type Queryable, type Tx } from '../../platform/index.ts'
import { howItUpdates } from '../../platform/updates/updates.ts'
import { isCheckId, newCheckId } from './checkIds.ts'
import { freshness } from './freshness.ts'
import { closed, isKept, KEPT_ENDS, NEXT_IN_ORDER, notFound, type Hubs } from './hubs.ts'
import { HUB_REQUESTS_FROM, isBehind, STAYS_ON_CHANGES_FROM, waitsForCommand } from './install.ts'
import type { HubPressing, Part, PartContext } from './parts.ts'
import { CHECK, ownComputer, REVOKED_CHANNEL, sameOwner, type Computer } from './store.ts'

const START_WITHIN_MS = 30_000
const ANSWER_WITHIN_MS = 60_000
const LATE_ANSWER_MS = 10 * 60_000
const SHOWN_FOR_MS = 10 * 60_000
export const REPORT_WITHIN_MS = 10_000
const KEPT_AGAIN_MS = 10 * 60_000

type Reported = { answering: boolean; turned: number | null; turned_at: Date | null; facts: StaysOnFacts | null }
type Action = { from: string; turns: boolean; isDone: (reported: Reported) => boolean }

const POWER = { from: HUB_REQUESTS_FROM, turns: true, isDone: ({ answering }) => answering } satisfies Action
const CHANGE = { from: STAYS_ON_CHANGES_FROM, turns: false }
const ACTION = {
  hub_on: POWER,
  hub_off: { ...POWER, isDone: ({ answering }) => !answering },
  hub_restart: POWER,
  keep_awake: { ...CHANGE, isDone: ({ facts }) => facts?.sleep.state === 'yes' },
  start_after_restart: { ...CHANGE, isDone: ({ facts }) => facts?.restart.state === 'yes' || facts?.restart.why === 'encrypted' },
} satisfies Record<HubAction, Action>
const ACTIONS = Object.keys(ACTION) as HubAction[]

const REASONS = Object.keys({
  not_connected: 1, revoked: 1, legan_unreachable: 1, legan_refused: 1, not_open: 1, windows: 1,
  no_tailscale: 1, waits_for_tailscale: 1, tailscale_off: 1, port_taken: 1, no_free_port: 1, no_start_time: 1,
  another_legan: 1, no_systemd: 1, service_refused: 1, stuck: 1, earlier_ending: 1, not_listening: 1, not_running: 1,
  still_stopping: 1, codes_kept: 1, is_off: 1, turned_off: 1, turned_on_since: 1, busy: 1, needs_password: 1, not_changed: 1, not_known: 1, failed: 1,
} satisfies Record<HubRunnerReason, 1>) as HubRunnerReason[]

const pressBody = z.object({ action: z.enum(ACTIONS) })
const startBody = z.object({ request: z.string() })
const answerBody = z.union([
  z.object({ request: z.string(), done: z.literal(true) }),
  z.object({ request: z.string(), failed: z.string().transform((word): HubRunnerReason => REASONS.find(reason => reason === word) ?? 'failed') }),
])

export type AskedAction = HubAction | 'tailscale_sign_in'

export type RequestRow = { id: string; machine_id: MachineId; action: HubAction; asked_at: Date; started_at: Date | null; answered_at: Date | null; reason: HubReason | null; asked: number; answered: number | null; kept: boolean } & Reported
export type HubAsk = { type: 'hub_request'; request: string }

type Known = Pick<Computer, 'name' | 'os' | 'lastSeenAt' | 'runnerVersion' | 'notTaken'>

const ago = (now: Date, ms: number) => new Date(now.getTime() - ms)
const over = () => new HttpError(409, 'hub_request_over', 'This request has ended, or this computer was never asked.')

function stateOf({ action, asked_at, started_at, answered_at, reason, asked, answered, kept, ...reported }: RequestRow, now: Date): Pick<HubRequest, 'state' | 'reason'> {
  const { isDone, turns } = ACTION[action]
  const asWanted = isDone(reported)
  const turnedSince = (press: number | null) => turns && reported.turned !== null && reported.turned > (press ?? asked)
  if (kept && (!reason || KEPT_ENDS.includes(reason))) return { state: answered_at ? 'done' : started_at && now.getTime() - started_at.getTime() < ANSWER_WITHIN_MS ? 'working' : 'asked', reason: reason === 'turned_on_since' ? reason : null }
  if (reason) return answered_at && reason !== 'codes_kept' && asWanted && turnedSince(answered) ? { state: 'done', reason: null } : { state: 'failed', reason }
  if (answered_at) return { state: !asWanted && !turnedSince(answered) && now.getTime() - answered_at.getTime() < REPORT_WITHIN_MS ? 'working' : 'done', reason: null }
  if (now.getTime() - asked_at.getTime() >= ANSWER_WITHIN_MS) return asWanted && turnedSince(asked) ? { state: 'done', reason: null } : { state: 'failed', reason: 'no_answer' }
  return { state: started_at ? 'working' : 'asked', reason: null }
}

export const requestOf = (row: RequestRow, now: Date): HubRequest => ({ id: row.id, machineId: row.machine_id, action: row.action, ...stateOf(row, now), askedAt: row.asked_at.toISOString(), ...(row.kept && { kept: true }) })

export const isOpen = ({ state }: HubRequest): boolean => state === 'asked' || state === 'working'

export function whyNot(open: boolean, { os, lastSeenAt, runnerVersion }: Known, now: Date, from = HUB_REQUESTS_FROM): HubNotAsked | null {
  if (!open) return 'not_open'
  if (/^windows\b/i.test(os)) return 'windows'
  if (isBehind(runnerVersion, from)) return 'too_old'
  return freshness(lastSeenAt === null ? null : new Date(lastSeenAt), now).status === 'offline' ? 'offline' : null
}

export function refusalOf(not: HubNotAsked, { name, runnerVersion, notTaken }: Known): HttpError {
  if (not === 'not_open') return closed()
  if (not === 'windows') return new HttpError(409, 'windows_hub', `${name} runs Windows. It can use a hub, but it can’t be one.`)
  if (not === 'offline') return new HttpError(409, 'computer_offline', `${name} is offline. Turn it on and check that it’s connected to the internet, then try again.`)
  return new HttpError(409, 'computer_too_old', `Legan on ${name} is too old for this. ${howItUpdates('online', waitsForCommand(runnerVersion, notTaken))}`)
}

export async function requestRows(q: Queryable, machineId: MachineId, since: Date): Promise<RequestRow[]> {
  const { rows } = await q.query<RequestRow>(
    `select r.id, r.machine_id, r.action, r.asked_at, r.started_at, r.answered_at, r.reason, r.kept, r.asked, r.answered, coalesce(h.answering, false) as answering, h.turned, h.turned_at, s.facts
     from machines_hub_requests r left join machines_hubs h on h.machine_id = r.machine_id left join machines_stays_on s on s.machine_id = r.machine_id
     where r.machine_id = $1 and (coalesce(r.answered_at, r.asked_at) > $2 or ${isKept('r')}) and r.action = any($3) order by r.asked desc`,
    [machineId, since, ACTIONS],
  )
  return rows
}

const rowsOf = (q: Queryable, machineId: MachineId, now: Date) => requestRows(q, machineId, ago(now, SHOWN_FOR_MS))

export async function holdComputer(tx: Tx, machineId: MachineId): Promise<void> {
  const { rowCount } = await tx.query('select 1 from machines_computers where id = $1 and revoked_at is null for no key update', [machineId])
  if (!rowCount) throw notFound()
}

export async function askComputer(tx: Tx, { machineId, accountId }: { machineId: MachineId; accountId: AccountId }, action: AskedAction, now: Date): Promise<string> {
  const id = newCheckId('hrq')
  await tx.query(
    `insert into machines_hub_requests (machine_id, account_id, action, id, asked_at) values ($1, $2, $3, $4, $5)
     on conflict (machine_id, action) do update set id = excluded.id, asked_at = excluded.asked_at, asked = excluded.asked, started_at = null, answered_at = null, answered = null, reason = null, kept = false, turn = null`,
    [machineId, accountId, action, id, now],
  )
  await tx.query('select pg_notify($1, $2)', [REVOKED_CHANNEL, `${CHECK}${machineId}`])
  return id
}

export type HubRequesting = {
  part: Part
  known(accountId: AccountId, person: AccountId, asked: string): Promise<{ machineId: MachineId; found: Computer }>
  keepOff(tx: Tx, accountId: AccountId, machineId: MachineId): Promise<string>
  dropKept(tx: Tx, machineId: MachineId): Promise<boolean>
  press(tx: Tx, accountId: AccountId, person: AccountId, asked: string, action: HubAction): Promise<HubRequest>
  asks(machineId: MachineId, working: readonly string[]): Promise<HubAsk[]>
}

const mayStart = (row: string, [fresh, again, later]: readonly [string, string, string]) => `(${row}.kept and (${row}.started_at is null or ${row}.started_at <= case when coalesce(${row}.reason, 'busy') = 'busy' then ${again}::timestamptz else ${later}::timestamptz end) and ${isKept(row)}
  or not ${row}.kept and ${row}.started_at is null and ${row}.asked_at > ${fresh})`
const since = (now: Date) => [ago(now, START_WITHIN_MS), ago(now, ANSWER_WITHIN_MS), ago(now, KEPT_AGAIN_MS)]

export function createHubRequests({ platform, requireReader, requireMachine, computer }: PartContext, { open, fromMachine }: Pick<Hubs, 'open' | 'fromMachine'>, pressing: HubPressing): HubRequesting {
  const { db, clock } = platform

  async function known(q: Queryable, accountId: AccountId, person: AccountId, asked: string) {
    const machineId = await ownComputer(q, accountId, person, asked, true)
    const found = machineId && (await computer(accountId, machineId, q))
    if (!machineId || !found) throw notFound()
    return { machineId, found }
  }

  async function press(tx: Tx, accountId: AccountId, person: AccountId, asked: string, action: HubAction): Promise<HubRequest> {
    const { machineId, found } = await known(tx, accountId, person, asked)
    const not = whyNot(open(accountId), found, clock.now(), ACTION[action].from)
    if (not) throw refusalOf(not, found)
    await holdComputer(tx, machineId)
    const now = clock.now()
    if (action !== 'hub_off') await dropKept(tx, machineId)
    const [newest] = await rowsOf(tx, machineId, now)
    const running = newest && isOpen(requestOf(newest, now)) ? newest : null
    if (running?.action === action) return requestOf(running, now)
    if (running && !running.answered_at) throw new HttpError(409, 'hub_request_open', `${found.name} is still busy with the last press. Wait until that has ended, then try again.`)
    const id = await askComputer(tx, { machineId, accountId }, action, now)
    return { id, machineId, action, state: 'asked', reason: null, askedAt: now.toISOString() }
  }

  const dropKept = async (tx: Tx, machineId: MachineId): Promise<boolean> => {
    await tx.query(`delete from machines_hub_requests r where machine_id = $1 and ${isKept('r')} and (started_at is null or answered_at is not null or started_at <= $2)`, [machineId, ago(clock.now(), ANSWER_WITHIN_MS)])
    const { rowCount } = await tx.query(`select 1 from machines_hub_requests r where machine_id = $1 and ${isKept('r')}`, [machineId])
    return rowCount > 0
  }

  async function keepOff(tx: Tx, accountId: AccountId, machineId: MachineId): Promise<string> {
    const id = newCheckId('hrq')
    await tx.query(
      `insert into machines_hub_requests (machine_id, account_id, action, id, asked_at, kept, turn) values ($1, $2, 'hub_off', $3, $4, true, (select turn from machines_hubs where machine_id = $1))
       on conflict (machine_id, action) do update set id = excluded.id, asked_at = excluded.asked_at, asked = excluded.asked, started_at = null, answered_at = null, answered = null, reason = null, kept = true, turn = excluded.turn`,
      [machineId, accountId, id, clock.now()],
    )
    await tx.query('select pg_notify($1, $2)', [REVOKED_CHANNEL, `${CHECK}${machineId}`])
    return id
  }

  async function takeBack(accountId: AccountId, person: AccountId, asked: string, request: string) {
    const machineId = parseId('mach', asked)
    if (!machineId) throw notFound()
    await db.tx(tx => pressing(tx, accountId, person, [machineId], async () => {
      await known(tx, accountId, person, machineId)
      const { rowCount } = isCheckId('hrq', request) ? await tx.query(`delete from machines_hub_requests r where id = $1 and machine_id = $2 and ${isKept('r')} and (started_at is null or answered_at is not null)`, [request, machineId]) : { rowCount: 0 }
      if (!rowCount) throw over()
      return { result: null, press: { hub: machineId, action: 'hub_on' } }
    }))
  }

  return {
    known: (accountId, person, asked) => known(db, accountId, person, asked),
    press,
    keepOff,
    dropKept,
    async asks(machineId, working) {
      const { rows } = await db.query<{ id: string }>(
        `select id from machines_hub_requests r where machine_id = $1 and id <> all($2) and ${mayStart('r', ['$3', '$4', '$5'])} order by asked`,
        [machineId, working.filter(id => isCheckId('hrq', id)), ...since(clock.now())],
      )
      return rows.map(({ id }) => ({ type: 'hub_request', request: id }))
    },
    part: {
      async replaced(tx, before, after) {
        await tx.query(
          `update machines_hub_requests r set machine_id = $2, started_at = null, answered_at = null, answered = null, reason = null
           from machines_computers was, machines_computers now where r.machine_id = $1 and ${isKept('r')} and was.id = $1 and now.id = $2 and ${sameOwner('was', 'now')}
             and not exists (select 1 from machines_hub_requests other where other.machine_id = $2 and other.action = r.action)`,
          [before.machineId, after.machineId],
        )
      },
      async changed(tx, { machineId }, change) {
        if (change === 'revoked') await tx.query('delete from machines_hub_requests where machine_id = $1', [machineId])
      },
      routes(app) {
        app.get('/machines/:id/hub/requests', async c => {
          const { workspace: accountId, person } = await requireReader(c)
          const { machineId, found } = await known(db, accountId, person, c.req.param('id'))
          const now = clock.now()
          const not = whyNot(open(accountId), found, now)
          return c.json({ not, requests: (await rowsOf(db, machineId, now)).map(row => requestOf(row, now)) } satisfies HubRequests, 200, { 'cache-control': 'no-store' })
        })
        app.post('/machines/:id/hub/requests', async c => {
          const { workspace: accountId, person } = await requireReader(c)
          const { action } = pressBody.parse(await c.req.json())
          const machineId = parseId('mach', c.req.param('id'))
          if (!machineId) throw notFound()
          const request = await db.tx(tx => pressing(tx, accountId, person, [machineId], async () => ({ result: await press(tx, accountId, person, machineId, action), press: { hub: machineId, action } })))
          return c.json({ request }, 202)
        })
        app.delete('/machines/:id/hub/requests/:request', async c => {
          const { workspace: accountId, person } = await requireReader(c)
          await takeBack(accountId, person, c.req.param('id'), c.req.param('request'))
          return c.body(null, 204)
        })
        app.post('/runner/hub/requests/start', async c => {
          const { machineId, accountId } = await requireMachine(c)
          const { request } = startBody.parse(await c.req.json())
          const now = clock.now()
          const { rows: [started] } = open(accountId) && isCheckId('hrq', request) ? await db.query<{ action: AskedAction; kept: boolean; turn: string | null }>(
            `update machines_hub_requests r set started_at = $3, answered_at = null, answered = null, reason = null where id = $1 and machine_id = $2 and ${mayStart('r', ['$4', '$5', '$6'])} returning action, kept, turn`,
            [request, machineId, now, ...since(now)],
          ) : { rows: [] }
          if (!started) throw over()
          return c.json({ action: started.action, ...(started.kept && { turn: Number(started.turn ?? 0) }) })
        })
        app.post('/runner/hub/requests/answer', async c => {
          const { machineId, body } = await fromMachine(c, answerBody)
          const now = clock.now()
          const { rowCount } = isCheckId('hrq', body.request) ? await db.query(
            `update machines_hub_requests set answered_at = $3, answered = ${NEXT_IN_ORDER}, reason = $4 where id = $1 and machine_id = $2 and answered_at is null and started_at > $5`,
            [body.request, machineId, now, 'failed' in body ? body.failed : null, ago(now, LATE_ANSWER_MS)],
          ) : { rowCount: 0 }
          if (!rowCount) throw over()
          return c.body(null, 204)
        })
      },
    },
  }
}
