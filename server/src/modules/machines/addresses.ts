import { isIP } from 'node:net'
import { z } from 'zod'
import type { AddressCheck, AddressPlace, AddressState, AddressStates, NetworkFacts } from '../../../../shared/index.ts'
import { HttpError, type AccountId, type MachineId } from '../../platform/index.ts'
import { isCheckId, newCheckId } from './checkIds.ts'
import { freshness } from './freshness.ts'
import type { Part, PartContext } from './parts.ts'
import { CHECK, ownComputer, REVOKED_CHANNEL } from './store.ts'
import { privatePersonSql } from './management.ts'

const SEND_WITHIN_MS = 30_000
const ANSWER_WITHIN_MS = 45_000

const RESULTS = ['answers', 'name', 'connection', 'certificate', 'silent', 'missing'] as const
export type CheckResult = (typeof RESULTS)[number]

const answerBody = z.object({ check: z.string(), result: z.enum(RESULTS) })

type Row = {
  id: string
  host: string
  kind: 'key' | 'local'
  local_id: string
  rev: number
  name: string
  last_seen_at: Date | null
  facts: NetworkFacts | null
  check_rev: number | null
  asked_at: Date | null
  result: CheckResult | null
  checked_at: Date | null
}

const nameIn = (host: string): string | null => {
  const [name] = host.replace(/:\d+$/, '').split('.')
  return host.startsWith('[') || isIP(host.replace(/:\d+$/, '')) || !name ? null : name
}

export function placeText({ on }: Pick<AddressPlace, 'on'>, host: string, computer: string): string {
  const name = nameIn(host)
  if (on === 'this') return `It’s on ${computer}.`
  if (on === 'device') return name ? `It’s on ${name}, a device of yours in Tailscale.` : 'It’s on another device of yours in Tailscale.'
  if (on === 'none') return 'It’s on none of your own devices in Tailscale.'
  if (on === 'unknown') return `Legan can’t read Tailscale on ${computer}, so it doesn’t know which device this is.`
  return 'It’s on your own network.'
}

const CHECKED: Record<CheckResult, (host: string, computer: string) => string> = {
  answers: (host, computer) => `A server answers ${computer} at ${host}. Legan sent it no key, so it doesn’t know if yours works.`,
  name: (host, computer) => `${computer} can’t find the name ${host}. Check the address.`,
  connection: (host, computer) => `${computer} finds ${host} but can’t connect. Check that the model server runs and that no firewall blocks it.`,
  certificate: (host, computer) => `${computer} connects to ${host}, but its certificate isn’t valid there. Renew it, or use the name it was made for.`,
  silent: (host, computer) => `${computer} connects to ${host}, but no web server answers. Check that the port is the one of your model server.`,
  missing: (_host, computer) => `This address is no longer on ${computer}.`,
}

export function checkOf(row: Pick<Row, 'host' | 'name' | 'rev' | 'check_rev' | 'asked_at' | 'result' | 'checked_at'>, now: Date): AddressCheck | null {
  if (!row.asked_at || row.check_rev !== row.rev) return null
  if (row.result) return { state: row.result === 'answers' ? 'answers' : 'fails', text: CHECKED[row.result](row.host, row.name), at: row.checked_at?.toISOString() ?? null }
  if (now.getTime() - row.asked_at.getTime() < ANSWER_WITHIN_MS) return { state: 'checking', text: `${row.name} is checking it.`, at: null }
  return { state: 'late', text: `${row.name} didn’t answer in time. Try again.`, at: null }
}

export type AddressAsk = { type: 'check'; check: string; source: string }

export type Addressing = { part: Part; asks(on: { machineId: MachineId; accountId: AccountId }, checking: readonly string[]): Promise<AddressAsk[]> }

const placeIn = ({ facts, local_id, rev }: Row) => facts?.addresses?.find(place => place.id === local_id && place.rev === rev) ?? null
const online = ({ last_seen_at }: Row, now: Date) => freshness(last_seen_at, now).status === 'online'

const OPEN = 'This address is open to the whole internet. If you don’t want that, turn off Funnel for it in Tailscale.'

function shown(row: Row, now: Date): AddressState[] {
  const place = placeIn(row)
  if (!place) return []
  return [{ source: row.id, text: row.kind === 'local' ? null : placeText(place, row.host, row.name), warning: place.open ? OPEN : null, mayCheck: online(row, now), check: checkOf(row, now) }]
}

export function createAddressing({ platform, requireReader, requireMachine }: PartContext, inUse: (accountId: AccountId) => boolean): Addressing {
  const { db, clock } = platform

  const rowsOf = async (accountId: AccountId, machineId: MachineId) => (!inUse(accountId) ? [] : (await db.query<Row>(
    `select s.id, s.host, s.kind, s.local_id, s.rev, c.name, c.last_seen_at, n.facts, k.rev as check_rev, k.asked_at, k.result, k.checked_at
     from machines_sources s join machines_computers c on c.id = s.machine_id and c.revoked_at is null
       left join machines_networks n on n.machine_id = c.id left join machines_address_checks k on k.source_id = s.id
     where s.account_id = $1 and ${privatePersonSql('c')} = $1 and s.machine_id = $2 and s.gone_at is null order by s.id`,
    [accountId, machineId],
  )).rows)

  return {
    async asks({ machineId, accountId }, checking) {
      if (!inUse(accountId)) return []
      const { rows } = await db.query<{ id: string; local_id: string }>(
        `select k.id, s.local_id from machines_address_checks k join machines_sources s on s.id = k.source_id and s.rev = k.rev
         where s.machine_id = $1 and s.gone_at is null and k.result is null and k.asked_at > $2 and k.id <> all($3) order by k.id`,
        [machineId, new Date(clock.now().getTime() - SEND_WITHIN_MS), checking.filter(id => isCheckId('chk', id))],
      )
      return rows.map(({ id, local_id }) => ({ type: 'check', check: id, source: local_id }))
    },
    part: {
      routes(app) {
        app.get('/machines/:id/addresses', async c => {
          const { workspace: accountId, person } = await requireReader(c)
          const machineId = await ownComputer(db, accountId, person, c.req.param('id'))
          const rows = machineId ? await rowsOf(accountId, machineId) : []
          const now = clock.now()
          return c.json({ addresses: rows.flatMap(row => shown(row, now)) } satisfies AddressStates, 200, { 'cache-control': 'no-store' })
        })
        app.post('/machines/:id/sources/:sourceId/check', async c => {
          const { workspace: accountId, person } = await requireReader(c)
          const machineId = await ownComputer(db, accountId, person, c.req.param('id'))
          const row = machineId && (await rowsOf(accountId, machineId)).find(({ id }) => id === c.req.param('sourceId'))
          if (!row) throw new HttpError(404, 'not_found', 'Nothing is here.')
          const now = clock.now()
          if (!online(row, now)) throw new HttpError(409, 'computer_offline', `${row.name} is offline, so it can’t check the address.`)
          if (!placeIn(row)) throw new HttpError(409, 'not_checkable', 'Legan checks only addresses on your own network.')
          await db.tx(async tx => {
            const { rowCount } = await tx.query(
              `insert into machines_address_checks as k (source_id, id, rev, asked_at) values ($1, $2, $3, $4)
               on conflict (source_id) do update set id = excluded.id, rev = excluded.rev, asked_at = excluded.asked_at, result = null, checked_at = null
                 where k.result is not null or k.rev <> excluded.rev or k.asked_at <= $5`,
              [row.id, newCheckId('chk'), row.rev, now, new Date(now.getTime() - ANSWER_WITHIN_MS)],
            )
            if (rowCount) await tx.query('select pg_notify($1, $2)', [REVOKED_CHANNEL, `${CHECK}${machineId}`])
          })
          return c.body(null, 202)
        })
        app.post('/runner/checks', async c => {
          const { machineId, accountId } = await requireMachine(c)
          const { check, result } = answerBody.parse(await c.req.json())
          if (isCheckId('chk', check) && inUse(accountId)) await db.query(
            `update machines_address_checks k set result = $3, checked_at = $4 from machines_sources s
             where s.id = k.source_id and s.machine_id = $1 and k.id = $2 and k.result is null`,
            [machineId, check, result, clock.now()],
          )
          return c.body(null, 204)
        })
      },
    },
  }
}
