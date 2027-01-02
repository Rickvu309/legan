import { isDeepStrictEqual } from 'node:util'
import { z } from 'zod'
import type { Computer, HubJoinState, HubRefusalReason, NetworkFacts, OtherComputer, OtherComputers, OtherReason } from '../../../../shared/index.ts'
import { HttpError, type AccountId, type MachineId, type Tx } from '../../platform/index.ts'
import { howItUpdates } from '../../platform/updates/updates.ts'
import { LEGAN } from './availability.ts'
import { checksFrom, connectionOf, type Way } from './connections.ts'
import { freshness } from './freshness.ts'
import { isBehind, waitsForCommand } from './install.ts'
import type { Part, PartContext } from './parts.ts'
import { ownComputer } from './store.ts'
import { privatePersonSql } from './management.ts'

const DAY_MS = 24 * 60 * 60_000
const EXPIRES_SOON_MS = 14 * DAY_MS

const networkSchema: z.ZodType<NetworkFacts> = z.object({
  tailscale: z.enum(['running', 'missing', 'stopped', 'signed_out', 'needs_approval', 'unreadable']),
  keyExpiresAt: z.iso.datetime().nullable().catch(null),
  blocksIncoming: z.boolean().nullable().catch(null),
  mark: z.string().regex(/^[0-9a-f]{64}$/).nullable().catch(null),
  sharing: z.boolean(),
  addresses: z.array(z.object({ id: z.string().regex(/^[a-z0-9_-]{4,40}$/i), rev: z.number().int().min(1), on: z.enum(['this', 'device', 'none', 'unknown', 'network']), open: z.boolean().nullable() })).max(20).optional().catch(undefined),
}).transform(({ addresses, ...facts }) => ({ ...facts, ...(addresses?.length && { addresses }) }))

export function readableNetwork(value: unknown): NetworkFacts | null {
  const read = networkSchema.safeParse(value)
  return read.success ? read.data : null
}

export type Side = {
  name: string
  os: string
  lastSeenAt: Date | null
  paused: boolean
  version: string | null
  command?: boolean
  address: boolean
  accounts: boolean
  facts: NetworkFacts | null
}

type Verdict = Pick<OtherComputer, 'reason' | 'on' | 'text' | 'warning'>
type Found = { reason: OtherReason; text: string }

export function tailscaleReason({ name, version, command = false, facts }: Side, now: Date): Found | null {
  if (!facts) return isBehind(version)
    ? { reason: 'runner_outdated', text: `Legan on ${name} is too old to say. ${howItUpdates('online', command)}` }
    : { reason: 'not_reported', text: `${name} hasn’t said yet if Tailscale works there. Look again in a minute.` }
  const { tailscale, keyExpiresAt } = facts
  if (tailscale === 'missing') return { reason: 'tailscale_missing', text: `Legan can’t find Tailscale on ${name}. Install it there.` }
  if (tailscale === 'stopped') return { reason: 'tailscale_stopped', text: `Tailscale isn’t running on ${name}. Start it there.` }
  if (keyExpiresAt && Date.parse(keyExpiresAt) <= now.getTime()) return { reason: 'tailscale_key_expired', text: `${name}’s Tailscale key has expired. Sign in to Tailscale there again.` }
  if (tailscale === 'signed_out') return { reason: 'tailscale_signed_out', text: `Tailscale is signed out on ${name}. Sign in there.` }
  if (tailscale === 'needs_approval') return { reason: 'tailscale_needs_approval', text: `${name} waits for approval in Tailscale. An admin of your Tailscale network has to approve it.` }
  if (tailscale === 'unreadable') return { reason: 'tailscale_unreadable', text: `Legan can’t read the state of Tailscale on ${name}. Open Tailscale there and check it.` }
  return null
}

type ReasonOf = (side: Side, now: Date) => Found | null

const offlineReason: ReasonOf = ({ name, lastSeenAt }, now) =>
  freshness(lastSeenAt, now).status === 'offline' ? { reason: 'offline', text: `${name} is offline. Turn it on and check that it’s connected to the internet.` } : null

const blockedReason: ReasonOf = ({ name, facts }) => (facts?.blocksIncoming ? { reason: 'blocks_incoming', text: `${name} blocks incoming connections. Allow them in Tailscale there.` } : null)

const computerReasons: ReasonOf[] = [
  ({ name, os }) => (/^windows\b/i.test(os) ? { reason: 'windows', text: `${name} runs Windows, and builds need macOS or Linux.` } : null),
  offlineReason,
  ({ name, paused }) => (paused ? { reason: 'paused', text: `${name} is paused, so it takes no new work. Resume it on its page.` } : null),
  tailscaleReason,
]

function lendingReason({ name, facts, address, accounts }: Side): Found | null {
  if (!facts?.sharing) return { reason: 'sharing_off', text: `${name} doesn’t share its accounts. On ${name}, run ${LEGAN} proxy on.` }
  if (!address) return { reason: 'no_address', text: `${name} shares its accounts, but Legan isn’t reachable on its Tailscale address yet. Restart Legan there if this stays.` }
  if (!accounts) return { reason: 'no_account', text: `No account on ${name} can be used now. Check its accounts on its page.` }
  return null
}

function expiryWarning(sides: readonly Side[], now: Date): string | null {
  const [soonest] = sides
    .flatMap(({ name, facts }) => (facts?.keyExpiresAt ? [{ name, left: Date.parse(facts.keyExpiresAt) - now.getTime() }] : []))
    .filter(({ left }) => left <= EXPIRES_SOON_MS)
    .toSorted((a, b) => a.left - b.left)
  if (!soonest) return null
  const days = Math.floor(soonest.left / DAY_MS)
  return `${soonest.name}’s Tailscale key expires ${days < 1 ? 'in less than a day' : days === 1 ? 'in 1 day' : `in ${days} days`}.`
}

const notOpen = (text: string): Verdict => ({ reason: 'not_open', on: null, text, warning: null })

function firstReason(reasons: readonly ReasonOf[], own: Side, other: Side, now: Date): Verdict | null {
  for (const reasonOf of reasons) {
    for (const [on, side] of [['this', own], ['other', other]] as const) {
      const found = reasonOf(side, now)
      if (found) return { ...found, on, warning: null }
    }
  }
  return null
}

function twoNetworks(own: Side, other: Side): Verdict | null {
  const [mine, theirs] = [own.facts?.mark, other.facts?.mark]
  if (!mine || !theirs || mine === theirs) return null
  return { reason: 'two_networks', on: 'both', text: `${own.name} and ${other.name} are on two different Tailscale networks. It works only if ${other.name} is shared with the network of ${own.name}.`, warning: null }
}

const onOther = (found: Found | null): Verdict | null => found && { ...found, on: 'other', warning: null }

export type HubJoin = { state: HubJoinState; refusal: HubRefusalReason | null; answering: boolean; accounts: boolean }

function hubReason(caller: string, holder: string, { state, refusal, answering, accounts }: HubJoin): Found | null {
  if (!answering) return { reason: 'hub_off', text: `The hub on ${holder} is off, or its service doesn’t run. On ${holder}, run ${LEGAN} hub on.` }
  if (refusal === 'removed_on_hub') return { reason: 'hub_removed', text: `${caller} was removed on the hub on ${holder}. Choose Try again on the hub’s page to make a new key.` }
  if (refusal) return { reason: 'hub_refused', text: `${caller} and the hub on ${holder} didn’t accept each other. The hub’s page says why. Choose Try again there after you fix it.` }
  if (state !== 'joined') return { reason: 'hub_waiting', text: `${caller} has asked to use the hub on ${holder}. Both computers still have to check each other.` }
  if (!accounts) return { reason: 'hub_no_account', text: `The hub on ${holder} has no account that is on. Add one there, or turn one on.` }
  return null
}

export function hubReachOf(own: Side, holder: Side, join: HubJoin, open: boolean, now: Date): Verdict {
  if (!open) return notOpen('Hubs aren’t open for your account yet.')
  return firstReason([offlineReason, tailscaleReason], own, holder, now)
    ?? onOther(blockedReason(holder, now) ?? hubReason(own.name, holder.name, join))
    ?? twoNetworks(own, holder)
    ?? { reason: null, on: null, text: `${own.name} can use the hub on ${holder.name}, as far as Legan knows.`, warning: expiryWarning([own, holder], now) }
}

export function reachOf(own: Side, other: Side, open: boolean, now: Date): Verdict {
  if (!open) return notOpen('Building isn’t open for your account yet.')
  const reason = firstReason(computerReasons, own, other, now) ?? onOther(blockedReason(other, now) ?? lendingReason(other)) ?? twoNetworks(own, other)
  return reason ?? { reason: null, on: null, text: `${own.name} can use the accounts on ${other.name}, as far as Legan knows.`, warning: expiryWarning([own, other], now) }
}

type Row = { id: MachineId; owner: AccountId; name: string; os: string; last_seen_at: Date | null; paused: boolean; runner_version: string | null; not_taken: Computer['notTaken'] | null; address: boolean; accounts: boolean; facts: NetworkFacts | null }

const sideOf = (row: Row): Side => ({ name: row.name, os: row.os, lastSeenAt: row.last_seen_at, paused: row.paused, version: row.runner_version, command: waitsForCommand(row.runner_version, row.not_taken), address: row.address, accounts: row.accounts, facts: row.facts })

type JoinRow = HubJoin & { hub: MachineId }

export type Networks = { part: Part; others(tx: Tx, accountId: AccountId, machineId: MachineId | null): Promise<OtherComputers | null> }

export function createNetworks({ platform, requireReader, mayBuild }: PartContext, hubsOpen: (accountId: AccountId) => boolean, addressesInUse: (accountId: AccountId) => boolean): Networks {
  const { db, clock } = platform

  async function others(tx: Tx, accountId: AccountId, machineId: MachineId | null): Promise<OtherComputers | null> {
    const now = clock.now()
    const { rows } = await tx.query<Row>(
      `select c.id, ${privatePersonSql('c')} as owner, c.name, c.os, c.last_seen_at, c.paused_at is not null as paused, c.runner_version, c.not_taken, c.proxy is not null as address, n.facts,
         exists (select 1 from machines_accounts a where a.machine_id = c.id and a.choice = 'on' and a.detected is not null
           and (a.detected->>'expiresAt' is null or (a.detected->>'expiresAt')::timestamptz > $2)) as accounts
       from machines_computers c left join machines_networks n on n.machine_id = c.id
       where c.account_id = $1 and ${privatePersonSql('c')} = $1 and c.revoked_at is null order by c.created_at, c.id`,
      [accountId, now],
    )
    const own = rows.find(row => row.id === machineId)
    if (!own) return null
    const open = (await mayBuild(tx, accountId)) === null
    const { rows: [join] } = await tx.query<JoinRow>(
      `select j.hub_id as hub, j.state, h.answering is true as answering,
         coalesce(j.refusal, (select one->>'refused' from jsonb_array_elements(h.report->'callers') one where one->>'join' = j.id)) as refusal,
         exists (select 1 from jsonb_array_elements(h.report->'accounts') one where one->>'on' = 'true') as accounts
       from machines_hub_joins j left join machines_hubs h on h.machine_id = j.hub_id where j.caller_id = $1 and j.place = 'current'`,
      [own.id],
    )
    const holder = rows.find(row => row.id === join?.hub)
    const checks = await checksFrom(tx, own.id)
    const lineOf = (row: Row, verdict: Verdict, way: Way): OtherComputer => ({
      id: row.id, name: row.name, seenAt: row.last_seen_at?.toISOString() ?? null, ...verdict,
      connection: connectionOf(way, sideOf(own), sideOf(row), verdict, checks.find(check => check.holder_id === row.id && check.way === way), now),
    })
    return {
      others: rows.filter(row => row !== own).map(row => lineOf(row, reachOf(sideOf(own), sideOf(row), open, now), 'accounts')),
      hub: join && holder ? lineOf(holder, hubReachOf(sideOf(own), sideOf(holder), join, hubsOpen(accountId), now), 'hub') : null,
      signIn: own.facts?.tailscale === 'running' ? { endsAt: own.facts.keyExpiresAt } : null,
    }
  }

  const part: Part = {
    async reported(tx, { accountId, machineId }, report) {
      if (!report.network) return
      const { addresses, ...facts } = report.network
      const network: NetworkFacts = { ...facts, ...(addresses && addressesInUse(accountId) && { addresses }) }
      const { rows } = await tx.query<{ facts: NetworkFacts }>('select facts from machines_networks where machine_id = $1', [machineId])
      if (isDeepStrictEqual(rows[0]?.facts, network)) return
      await tx.query(
        'insert into machines_networks (machine_id, facts) values ($1, $2) on conflict (machine_id) do update set facts = excluded.facts',
        [machineId, JSON.stringify(network)],
      )
    },
    async changed(tx, { machineId }, change) {
      if (change === 'revoked') await tx.query('delete from machines_networks where machine_id = $1', [machineId])
    },
    routes(app) {
      app.get('/machines/:id/others', async c => {
        const { workspace: accountId, person } = await requireReader(c)
        const machineId = await ownComputer(db, accountId, person, c.req.param('id'))
        const answer = machineId ? await db.tx(tx => others(tx, accountId, machineId)) : null
        if (!answer) throw new HttpError(404, 'not_found', 'Nothing is here.')
        return c.json(answer, 200, { 'cache-control': 'no-store' })
      })
    },
  }

  return { part, others }
}
