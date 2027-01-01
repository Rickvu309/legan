import { createHash, randomBytes } from 'node:crypto'
import { z } from 'zod'
import type { ConnectionCheck, OtherComputer, OtherComputers, OtherConnection, OtherReason } from '../../../../shared/index.ts'
import { HttpError, parseId, type AccountId, type MachineId, type Tx } from '../../platform/index.ts'
import { LEGAN } from './availability.ts'
import { isCheckId, newCheckId } from './checkIds.ts'
import { freshness } from './freshness.ts'
import { CONNECT_FROM, isBehind } from './install.ts'
import type { Side } from './network.ts'
import type { Part, PartContext } from './parts.ts'
import { CHECK, ownComputer, REVOKED_CHANNEL } from './store.ts'

const START_WITHIN_MS = 7_000
const ANSWER_WITHIN_MS = 20_000
const TICKET_MS = 30_000
const NEWEST_FOR_MS = 10 * 60_000

const FAILURES = ['refused', 'blocked', 'unreachable', 'stranger', 'unsure'] as const
type Failure = (typeof FAILURES)[number]
export type Way = 'accounts' | 'hub'
export type ConnectionResult = Failure | 'key' | 'reachable'

const secret = z.string().regex(/^[A-Za-z0-9_-]{43}$/)
const mark = z.string().regex(/^[0-9a-f]{64}$/)

const pressBody = z.object({ way: z.enum(['accounts', 'hub']) })
const startBody = z.object({ check: z.string() })
const redeemBody = z.object({ ticket: z.string().regex(/^lgc_[A-Za-z0-9_-]{43}$/), mark })
const answerBody = z.union([
  z.object({ check: z.string(), result: z.literal('answered'), word: secret, mark }),
  z.object({ check: z.string(), result: z.enum([...FAILURES, 'key', 'reachable']) }),
])

const sha256 = (value: string) => createHash('sha256').update(value).digest('hex')
const ago = (now: Date, ms: number) => new Date(now.getTime() - ms)
const refused = () => new HttpError(403, 'grant_refused', 'Legan gave no permission for this check.')
const random = () => randomBytes(32).toString('base64url')

export type CheckRow = { holder_id: MachineId; way: Way; asked_at: Date; result: ConnectionResult | null; checked_at: Date | null; unchanged: boolean; elsewhere: boolean }

type Sentence = (holder: string, caller: string) => string

const CAN_NOT_REACH: Sentence = holder => `${holder} can’t be reached over Tailscale. Check on both computers that Tailscale is connected.`

const SAYS: Record<Way, Record<ConnectionResult, Sentence>> = {
  accounts: {
    reachable: (holder, caller) => `Reachable. Legan on ${holder} answers ${caller}.`,
    refused: holder => `Legan isn’t running on ${holder}, or it doesn’t share its accounts. On ${holder}, run ${LEGAN} start, then ${LEGAN} proxy on.`,
    blocked: (holder, caller) => `${holder} answers over Tailscale, but something blocks ${caller} from Legan there: a network rule, blocked incoming connections or a firewall. Check the rules of your Tailscale network, then the firewall on ${holder}.`,
    unreachable: CAN_NOT_REACH,
    stranger: holder => `Something else answers at ${holder}’s address. Restart Legan on ${holder}. If this stays, check in Tailscale which device has that address.`,
    unsure: holder => `${holder}’s address answered, but it couldn’t prove in time that it’s ${holder}. Try again in a minute.`,
    key: holder => `${holder} gave no clear answer. Try again in a minute.`,
  },
  hub: {
    reachable: (holder, caller) => `The hub on ${holder} answers ${caller}.`,
    refused: holder => `The hub on ${holder} is off, or its service doesn’t run. On ${holder}, run ${LEGAN} hub on.`,
    blocked: (holder, caller) => `${holder} answers over Tailscale, but something blocks ${caller} from the hub there: a network rule, blocked incoming connections or a firewall. Check the rules of your Tailscale network, then the firewall on ${holder}.`,
    unreachable: CAN_NOT_REACH,
    stranger: holder => `Something else answers at the address of the hub on ${holder}. Turn the hub off and on again there. If this stays, check in Tailscale which device has that address.`,
    unsure: holder => `The address of the hub on ${holder} answered, but the hub was too busy to say more. Try again in a minute.`,
    key: (holder, caller) => `The hub on ${holder} doesn’t accept the key of ${caller}. On the hub’s page, choose Stop using if it’s there, then let ${caller} use the hub again.`,
  },
}

const USES_ANOTHER: Sentence = (holder, caller) => `${caller} uses a teammate’s hub now, so it has no key for the hub on ${holder}. To use the hub on ${holder} instead, choose Stop using on that hub’s page if it’s there, then let ${caller} use the hub again. To go back to the teammate’s hub later, ${caller} needs a new code from them.`

const NO_NETWORK: readonly OtherReason[] = ['offline', 'tailscale_missing', 'tailscale_stopped', 'tailscale_key_expired', 'tailscale_signed_out', 'tailscale_needs_approval', 'tailscale_unreadable']
const EXPLAINED: Partial<Record<ConnectionResult, readonly OtherReason[]>> = {
  refused: [...NO_NETWORK, 'sharing_off', 'no_address', 'hub_off'],
  blocked: [...NO_NETWORK, 'blocks_incoming'],
  unreachable: [...NO_NETWORK, 'blocks_incoming'],
  key: ['hub_removed', 'hub_refused', 'hub_waiting'],
}

type Reach = Pick<OtherComputer, 'reason' | 'text'>

export function checkOf(row: CheckRow | undefined, own: Side, holder: Side, reach: Reach, now: Date): ConnectionCheck | null {
  if (!row) return null
  if (row.result) {
    const state = row.result === 'reachable' || row.result === 'unsure' ? row.result : 'fails'
    const newest = row.unchanged && row.checked_at !== null && now.getTime() - row.checked_at.getTime() < NEWEST_FOR_MS
    const explained = reach.reason !== null && EXPLAINED[row.result]?.includes(reach.reason)
    const says = row.way === 'hub' && row.result === 'key' && row.elsewhere ? USES_ANOTHER : SAYS[row.way][row.result]
    return { state, text: explained ? reach.text : says(holder.name, own.name), at: row.checked_at?.toISOString() ?? null, newest }
  }
  if (now.getTime() - row.asked_at.getTime() < ANSWER_WITHIN_MS) return { state: 'checking', text: `${own.name} is checking the connection to ${holder.name}.`, at: null, newest: true }
  return { state: 'unsure', text: `${own.name} didn’t answer in time. Try again.`, at: null, newest: true }
}

const isWindows = ({ os }: Side) => /^windows\b/i.test(os)
const isOffline = ({ lastSeenAt }: Side, now: Date) => freshness(lastSeenAt, now).status === 'offline'

export function connectionOf(way: Way, own: Side, holder: Side, reach: Reach, row: CheckRow | undefined, now: Date): OtherConnection {
  const last = checkOf(row, own, holder, reach, now)
  if (reach.reason === 'not_open' || isOffline(own, now) || isOffline(holder, now)) return { mayCheck: false, text: null, check: last }
  if (way === 'accounts' && (isWindows(own) || isWindows(holder) || !holder.address || !holder.facts?.sharing)) return { mayCheck: false, text: null, check: last }
  const old = [own, ...(way === 'accounts' ? [holder] : [])].find(({ version }) => isBehind(version, CONNECT_FROM))
  if (old) return { mayCheck: false, text: `Legan on ${old.name} is too old to check the connection. Update Legan on ${old.name}.`, check: null }
  return { mayCheck: true, text: null, check: last }
}

export type ConnectionAsk = { type: 'connect'; check: string }
export type ConnectionStart = { way: 'accounts'; address: string; ticket: string } | { way: 'hub'; join: string }

export const checksFrom = async (tx: Tx, callerId: MachineId): Promise<CheckRow[]> =>
  (await tx.query<CheckRow>('select holder_id, way, asked_at, result, checked_at, told is not null as unchanged, exists (select 1 from machines_hub_uses where machine_id = caller_id) as elsewhere from machines_connection_checks where caller_id = $1', [callerId])).rows

const TOLD = `(select md5(jsonb_build_array(
    mine.facts - '{addresses,sharing}'::text[],
    theirs.facts - '{addresses,sharing}'::text[],
    case k.way when 'hub' then jsonb_build_array(hub.answering, hub.report->'address') else jsonb_build_array(holder.proxy->'address', theirs.facts->'sharing') end
  )::text)
  from machines_computers holder left join machines_networks theirs on theirs.machine_id = holder.id
    left join machines_networks mine on mine.machine_id = k.caller_id left join machines_hubs hub on hub.machine_id = holder.id
  where holder.id = k.holder_id)`

export type Connecting = { part: Part; asks(machineId: MachineId, checking: readonly string[]): Promise<ConnectionAsk[]> }

type Others = (tx: Tx, accountId: AccountId, machineId: MachineId | null) => Promise<OtherComputers | null>

export function createConnecting({ platform, requireReader, requireMachine }: PartContext, others: Others): Connecting {
  const { db, clock } = platform

  const start = (machineId: MachineId, id: string): Promise<ConnectionStart | null> => db.tx(async tx => {
    const now = clock.now()
    const { rows: [row] } = await tx.query<{ way: Way; address: string | null; join: string | null }>(
      `select k.way, h.proxy->>'address' as address, k.join_id as join
       from machines_connection_checks k join machines_computers h on h.id = k.holder_id and h.revoked_at is null
       where k.id = $1 and k.caller_id = $2 and k.started_at is null and k.asked_at > $3 for update of k`,
      [id, machineId, ago(now, START_WITHIN_MS)],
    )
    const ticket = `lgc_${random()}`
    const started: ConnectionStart | null = row?.join ? { way: 'hub', join: row.join } : row?.address ? { way: 'accounts', address: row.address, ticket } : null
    if (started) await tx.query('update machines_connection_checks set started_at = $2, ticket_hash = $3 where id = $1', [id, now, started.way === 'accounts' ? sha256(ticket) : null])
    else if (row) await tx.query(`update machines_connection_checks k set started_at = $2, checked_at = $2, result = 'refused', told = ${TOLD} where id = $1`, [id, now])
    return started
  })

  return {
    async asks(machineId, checking) {
      const { rows } = await db.query<{ id: string }>('select id from machines_connection_checks where caller_id = $1 and started_at is null and asked_at > $2 and id <> all($3) order by id', [machineId, ago(clock.now(), START_WITHIN_MS), checking.filter(id => isCheckId('con', id))])
      return rows.map(({ id }) => ({ type: 'connect', check: id }))
    },
    part: {
      async reported(tx, { machineId }) {
        const { rows } = await tx.query<{ id: string }>('select id from machines_connection_checks where (caller_id = $1 or holder_id = $1) and told is not null and checked_at > $2', [machineId, ago(clock.now(), NEWEST_FOR_MS)])
        if (rows.length) await tx.query(
          `update machines_connection_checks set told = null where id in (
             select k.id from machines_connection_checks k where k.id = any($1) and k.told <> ${TOLD} for update of k skip locked)`,
          [rows.map(({ id }) => id)],
        )
      },
      async changed(tx, { machineId }, change) {
        if (change === 'revoked') await tx.query('delete from machines_connection_checks where caller_id = $1 or holder_id = $1', [machineId])
      },
      routes(app) {
        app.post('/machines/:id/connections/:holderId/check', async c => {
          const { workspace: accountId, person } = await requireReader(c)
          const callerId = await ownComputer(db, accountId, person, c.req.param('id'))
          const holderId = parseId('mach', c.req.param('holderId'))
          if (!callerId || !holderId) throw new HttpError(404, 'not_found', 'Nothing is here.')
          const { way } = pressBody.parse(await c.req.json())
          await db.tx(async tx => {
            const { rowCount: here } = await tx.query('select 1 from machines_computers where account_id = $1 and id = any($2) and revoked_at is null order by id for share', [accountId, [callerId, holderId]])
            if (here !== 2) throw new HttpError(404, 'not_found', 'Nothing is here.')
            const found = await others(tx, accountId, callerId)
            const line = way === 'hub' ? found?.hub : found?.others.find(({ id }) => id === holderId)
            if (!line || line.id !== holderId) throw new HttpError(404, 'not_found', 'Nothing is here.')
            if (!line.connection?.mayCheck) throw new HttpError(409, 'not_checkable', line.connection?.text ?? line.text)
            const now = clock.now()
            const { rowCount } = await tx.query(
              `insert into machines_connection_checks as k (account_id, caller_id, holder_id, way, id, asked_at, join_id) values ($1, $2, $3, $4, $5, $6, (select id from machines_hub_joins where caller_id = $2 and hub_id = $3 and place = 'current' and $4 = 'hub'))
               on conflict (caller_id, holder_id, way) do update set id = excluded.id, join_id = excluded.join_id, asked_at = excluded.asked_at, started_at = null, ticket_hash = null, redeemed_at = null, word_hash = null, caller_mark = null, result = null, checked_at = null, told = null
                 where k.result is not null or k.asked_at <= $7`,
              [accountId, callerId, holderId, way, newCheckId('con'), now, ago(now, ANSWER_WITHIN_MS)],
            )
            if (rowCount) await tx.query('select pg_notify($1, $2)', [REVOKED_CHANNEL, `${CHECK}${callerId}`])
          })
          return c.body(null, 202)
        })
        app.post('/runner/connections/start', async c => {
          const { machineId } = await requireMachine(c)
          const { check } = startBody.parse(await c.req.json())
          const started = isCheckId('con', check) ? await start(machineId, check) : null
          if (!started) throw refused()
          return c.json(started)
        })
        app.post('/runner/connections/redeem', async c => {
          const { machineId } = await requireMachine(c)
          const body = redeemBody.parse(await c.req.json())
          const now = clock.now()
          const word = random()
          const { rowCount } = await db.query(
            `update machines_connection_checks set redeemed_at = $4, word_hash = $5, caller_mark = $3
             where ticket_hash = $1 and holder_id = $2 and redeemed_at is null and result is null and started_at > $6`,
            [sha256(body.ticket), machineId, body.mark, now, sha256(word), ago(now, TICKET_MS)],
          )
          if (!rowCount) throw refused()
          return c.json({ word })
        })
        app.post('/runner/connections/answer', async c => {
          const { machineId } = await requireMachine(c)
          const body = answerBody.parse(await c.req.json())
          const now = clock.now()
          const proof = body.result === 'answered' ? { word: sha256(body.word), mark: body.mark } : null
          if (isCheckId('con', body.check)) await db.query(
            `update machines_connection_checks k set checked_at = $4, told = ${TOLD}, ticket_hash = null, word_hash = null, caller_mark = null,
               result = case when $3 <> 'answered' then $3 when redeemed_at is not null and word_hash = $5 and caller_mark = $6 then 'reachable' else 'stranger' end
             where id = $1 and caller_id = $2 and result is null and started_at > $7
               and case way when 'hub' then $3 <> 'answered' else $3 not in ('reachable', 'key') end`,
            [body.check, machineId, body.result, now, proof?.word ?? null, proof?.mark ?? null, ago(now, TICKET_MS)],
          )
          return c.body(null, 204)
        })
      },
    },
  }
}
