import { isDeepStrictEqual } from 'node:util'
import { z } from 'zod'
import type { NetworkFacts, StaysOn, StaysOnFacts, StaysOnFix, StaysOnLine, StaysOnWhy } from '../../../../shared/index.ts'
import { HttpError, type AccountId } from '../../platform/index.ts'
import { freshness } from './freshness.ts'
import { isBehind, STAYS_ON_CHANGES_FROM } from './install.ts'
import type { Part, PartContext } from './parts.ts'
import { computerOwner, ownComputer } from './store.ts'

const WHY = ['kept_by_hub', 'without_hub', 'own_desktop', 'idle', 'on_battery', 'login_screen', 'other_desktop', 'at_sign_in', 'hub_off', 'encrypted', 'filevault', 'automatic_login', 'by_hand', 'unreadable'] as const satisfies readonly StaysOnWhy[]
const FIXES = ['keep_awake', 'mac_never_sleeps', 'stop_sleep', 'start_after_restart'] as const satisfies readonly StaysOnFix[]

const SHORTEST_SLEEP = '10 minutes'
const SLEPT_WITHIN_MS = 7 * 24 * 60 * 60_000

const YES: StaysOnLine = { state: 'yes', why: null, fix: null }
const no = (why: StaysOnWhy, fix: StaysOnFix | null = null): StaysOnLine => ({ state: 'no', why, fix })
const unknown = (why: StaysOnWhy): StaysOnLine => ({ state: 'unknown', why, fix: null })

const lineSchema = z
  .object({ state: z.enum(['yes', 'no', 'unknown']), why: z.enum(WHY).nullable().catch('unreadable'), fix: z.enum(FIXES).nullable().catch(null) })
  .transform((line): StaysOnLine => (line.state === 'yes' ? line.why === 'kept_by_hub' || line.why === 'own_desktop' ? { ...YES, why: line.why, fix: line.why === 'own_desktop' ? 'stop_sleep' : null } : YES : { ...line, why: line.why ?? 'unreadable' }))
  .catch(unknown('unreadable'))

const staysOnSchema = z.object({
  sleep: lineSchema,
  restart: lineSchema,
  power: lineSchema,
  battery: z.boolean().nullable().catch(null),
})

export function readableStaysOn(value: unknown): StaysOnFacts | null {
  const read = staysOnSchema.safeParse(value)
  return read.success ? read.data : null
}

export type Known = { version: string | null; lastSeenAt: Date | null; facts: StaysOnFacts | null; network: NetworkFacts | null; sleptAt: Date | null }

function signInOf(network: NetworkFacts | null, missing: StaysOnWhy, now: Date): Pick<StaysOn, 'signIn' | 'signInEndsAt'> {
  if (!network) return { signIn: unknown(missing), signInEndsAt: null }
  const { tailscale, keyExpiresAt: signInEndsAt } = network
  if (signInEndsAt && Date.parse(signInEndsAt) <= now.getTime()) return { signIn: no('sign_in_ended'), signInEndsAt }
  if (tailscale === 'signed_out') return { signIn: no('signed_out'), signInEndsAt: null }
  if (signInEndsAt) return { signIn: no('sign_in_ends', 'keep_signed_in'), signInEndsAt }
  return { signIn: tailscale === 'running' ? YES : unknown(tailscale === 'unreadable' ? 'unreadable' : 'tailscale_off'), signInEndsAt: null }
}

export function staysOn({ version, lastSeenAt, facts, network, sleptAt }: Known, now: Date): StaysOn {
  const isOffline = freshness(lastSeenAt, now).status === 'offline'
  const missing = isBehind(version) ? 'too_old' : isOffline ? 'offline' : 'not_reported'
  const { sleep, restart, power, battery } = facts ?? { sleep: unknown(missing), restart: unknown(missing), power: unknown(missing), battery: null }
  return {
    sleep: isOffline && sleep.why === 'kept_by_hub' ? unknown('offline') : sleep, sleptAt: sleptAt?.toISOString() ?? null,
    restart, power: facts && isOffline ? unknown('offline') : power, battery, ...signInOf(network, missing, now), changes: !isBehind(version, STAYS_ON_CHANGES_FROM),
  }
}

export function createStaysOn({ platform, requireReader }: PartContext, open: (accountId: AccountId) => boolean): Part {
  const { db, clock } = platform
  return {
    async reported(tx, { accountId, machineId }, { staysOn: facts }) {
      if (!facts || !open(accountId) || (await computerOwner(tx, accountId, machineId)) !== accountId) {
        await tx.query('delete from machines_stays_on where machine_id = $1', [machineId])
        return
      }
      const { rows } = await tx.query<{ facts: StaysOnFacts }>('select facts from machines_stays_on where machine_id = $1', [machineId])
      if (isDeepStrictEqual(rows[0]?.facts, facts)) return
      await tx.query('insert into machines_stays_on (machine_id, facts) values ($1, $2) on conflict (machine_id) do update set facts = excluded.facts', [machineId, JSON.stringify(facts)])
    },
    async changed(tx, { machineId }, change) {
      if (change === 'revoked') await tx.query('delete from machines_stays_on where machine_id = $1', [machineId])
    },
    routes(app) {
      app.get('/machines/:id/stays-on', async c => {
        const { workspace: accountId, person } = await requireReader(c)
        if (!open(accountId)) throw new HttpError(403, 'hub_closed', 'Hubs are not open for this workspace yet.')
        const machineId = await ownComputer(db, accountId, person, c.req.param('id'), true)
        const now = clock.now()
        const { rows: [known] } = await db.query<Known>(
          `select c.runner_version as version, c.last_seen_at as "lastSeenAt", s.facts, n.facts as network,
             (select max(slept.ended_at) from (
               select ended_at, ended, lead(started_at) over (order by started_at) as back_at from machines_on_times where machine_id = c.id and kind = 'computer'
             ) slept where slept.ended = 'asleep' and slept.back_at > $2 and slept.back_at >= slept.ended_at + $3::interval) as "sleptAt"
           from machines_computers c left join machines_stays_on s on s.machine_id = c.id left join machines_networks n on n.machine_id = c.id where c.id = $1`,
          [machineId, new Date(now.getTime() - SLEPT_WITHIN_MS), SHORTEST_SLEEP],
        )
        if (!known) throw new HttpError(404, 'computer_not_found', 'This computer is not in your account.')
        return c.json(staysOn(known, now) satisfies StaysOn, 200, { 'cache-control': 'no-store' })
      })
    },
  }
}
