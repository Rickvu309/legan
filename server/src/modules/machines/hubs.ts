import { createHash, randomUUID } from 'node:crypto'
import { isIPv4, isIPv6 } from 'node:net'
import { isDeepStrictEqual } from 'node:util'
import type { Context } from 'hono'
import { z } from 'zod'
import type { Hub, HubJoinState, HubLimit, HubReason, HubRefusal, HubReport, HubWanted } from '../../../../shared/index.ts'
import { HttpError, newId, parseId, type AccountId, type Env, type Id, type MachineId, type Queryable, type Tx } from '../../platform/index.ts'
import { heldEntry } from './entries.ts'
import { HUB_ENDS_GUESTS_FROM, isBehind } from './install.ts'
import { cleanName, holdsKey, strangerName, TEAMMATE } from './names.ts'
import { movedAsks, shownAsks } from './hub-asks.ts'
import type { HubFollowers, HubPressing, MachineRef, Part, PartContext } from './parts.ts'
import { hostAndPort, text, type Report } from './poll.ts'
import { computerOwner, REVOKED_CHANNEL, sameOwner } from './store.ts'

export { heldEntry }

const COLLECTION = 'hubs'
const NOTICE = 'hub:'
const USED_STEP_MS = 15 * 60_000
const MAX_ACCOUNTS = 50
const MAX_CALLERS = 200
const MAX_ALLOWED = 200
export const MAX_GUESTS = 200
const MAX_SEEN_LIMITS = 20
const MAX_ENDED = 100
const MAX_BEFORE = 5
const MAX_LET_IN = 500

type JoinId = Id<'join'>
type Shown = Omit<Hub, 'id'>
export type JoinPlace = 'current' | 'next' | 'leaving'
type JoinRow = { id: JoinId; place: JoinPlace; go: boolean; account_id: AccountId; caller_id: MachineId; hub_id: MachineId; state: HubJoinState; hash: string | null; address: string | null; refused_by: HubRefusal['by'] | null; refusal: HubRefusal['reason'] | null }
type Guest = NonNullable<HubReport['guests']>[number]
type Change = NonNullable<HubWanted['limits']>[number]
type Link = Pick<JoinRow, 'id' | 'place' | 'go' | 'caller_id' | 'hub_id' | 'state' | 'hash' | 'address'> & { caller: string; hub: string; hub_address: string | null }
type Standing = { turn: string | null; off: HubWanted['off'] | null; answering: boolean | null; listed: boolean; report: HubReport | null; links: Link[]; removed: string[]; limits: Change[]; let_in: string[]; own: boolean }

const refusalReason = z.enum(['other_user', 'tagged', 'subnet_router', 'not_found', 'tailscale_off', 'other_device', 'removed_on_hub', 'too_old', 'windows_hub'])

const accountSchema = z
  .object({ id: z.string().regex(/^[\w-]{1,64}$/), label: text(80), kind: z.enum(['key', 'local']), form: z.enum(['anthropic', 'responses', 'chat']), on: z.boolean() })
  .refine(account => !holdsKey(account))

const usedAt = z.iso.datetime().transform(at => new Date(Math.floor(Date.parse(at) / USED_STEP_MS) * USED_STEP_MS).toISOString()).nullable().catch(null)

const callerSchema = z.object({
  join: z.string().refine(id => parseId('join', id) !== null),
  lastUsedAt: usedAt,
  refused: refusalReason.nullable().catch(null),
})

const allowedSchema = z.object({ id: z.string().regex(/^[\w-]{1,64}$/), name: cleanName(80).transform(name => name ?? 'A device without a name') })

const atMost = z.int().min(1).max(1e15)
const limitSchema: z.ZodType<HubLimit | null> = z
  .strictObject({ tokens: z.strictObject({ max: atMost, per: z.enum(['day', 'week']) }).nullable(), requests: atMost.nullable() })
  .transform(limit => (limit.tokens || limit.requests ? limit : null))
  .nullable()

const guestSchema: z.ZodType<Guest> = z.object({
  id: z.string().regex(TEAMMATE),
  by: z.enum(['code', 'command']).catch('code'),
  name: cleanName(80),
  computer: strangerName(100),
  lastUsedAt: usedAt,
  limit: limitSchema.optional().catch(undefined),
  used: z.object({ tokens: z.int().min(0), until: z.iso.datetime() }).nullable().catch(null),
  reached: z.boolean().catch(false),
  change: z.string().regex(/^[\w-]{1,64}$/).nullable().catch(null),
  before: z.array(z.string().regex(TEAMMATE)).max(MAX_BEFORE).optional().catch(undefined),
}).transform(({ limit, before, ...guest }) => ({ ...guest, ...(limit !== undefined && { limit }), ...(before && { before }) }))

function readableList<T>(schema: z.ZodType<T>, value: unknown, max: number): T[] {
  if (!Array.isArray(value)) return []
  return value.slice(0, max).flatMap(item => {
    const read = schema.safeParse(item)
    return read.success ? [read.data] : []
  })
}

const reportSchema = (loopback: boolean): z.ZodType<HubReport | null> =>
  z
    .object({
      address: hostAndPort(loopback),
      version: z.string().regex(/^\d{1,4}\.\d{1,4}\.\d{1,4}$/).nullable().catch(null),
      accounts: z.unknown().transform(value => readableList(accountSchema, value, MAX_ACCOUNTS)),
      callers: z.unknown().transform(value => readableList(callerSchema, value, MAX_CALLERS)),
      allowed: z.unknown().optional().transform(value => (Array.isArray(value) ? readableList(allowedSchema, value, MAX_ALLOWED) : undefined)),
      guests: z.unknown().optional().transform(value => (Array.isArray(value) ? readableList(guestSchema, value, MAX_GUESTS) : undefined)),
    })
    .transform(({ allowed, guests, ...report }) => ({ ...report, ...(allowed && { allowed }), ...(guests && { guests }) }))
    .nullable()
    .catch(null)

const fieldSchema = z.looseObject({ rev: z.string().max(64).nullable().catch(null), on: z.boolean().nullable().catch(null), turn: z.int().min(0).nullable().catch(null) })

export const hubIsSetOn = (hub: unknown): boolean | null => fieldSchema.safeParse(hub).data?.on ?? null

export const KEPT_ENDS: readonly HubReason[] = ['is_off', 'turned_off', 'codes_kept', 'turned_on_since']
export const isKept = (row: string): string => `${row}.kept and (${row}.answered_at is null or ${row}.reason is not null and ${row}.reason not in (${KEPT_ENDS.map(reason => `'${reason}'`).join(', ')}))`

const deviceAddress = (loopback: boolean) =>
  z.string().max(45).refine(value => (isIPv4(value) || isIPv6(value)) && hostAndPort(loopback).safeParse(`${isIPv6(value) ? `[${value}]` : value}:1`).success, 'must be this computer’s own Tailscale address')

const limitBody = z.object({ limit: limitSchema })
const chooseBody = z.object({ hub: z.string() })
const offerBody = (loopback: boolean) => z.object({ join: z.string(), hash: z.string().length(64).regex(/^[0-9a-f]+$/), address: deviceAddress(loopback) })
const movedBody = z.object({ join: z.string() })
const answerBody = z.union([z.object({ join: z.string(), joined: z.literal(true) }), z.object({ join: z.string(), refused: refusalReason })])

export const closed = () => new HttpError(403, 'hub_closed', 'Hubs are not open for this workspace yet.')
export const notFound = () => new HttpError(404, 'computer_not_found', 'This computer is not in your account.')
const ofAnother = () => new HttpError(403, 'hub_of_another', 'This hub belongs to another person. To use it, ask them to invite you.')
const gone = () => new HttpError(404, 'hub_join_gone', 'This computer has no such request to use a hub. It may have been stopped in Legan.')
const listUnknown = () => new HttpError(503, 'hub_list_unknown', 'The hub hasn’t said yet who uses it, so nothing was changed. Try again.')
const guestGone = () => new HttpError(404, 'hub_guest_gone', 'This person no longer uses the hub.')
const alreadyRefused = () => new HttpError(409, 'hub_join_refused', 'This request was refused. Choose the hub again in Legan to start a new one.')

const halfOf = ({ id, hub, hub_address, state, hash }: Link) => ({ id, hub: { name: hub, address: hub_address ?? '' }, state, hash })

function wantedOf(machineId: MachineId, { links, removed, limits }: Pick<Standing, 'links' | 'removed' | 'limits'>): HubWanted {
  const callers = links.flatMap(link => (link.hub_id === machineId && link.hash && link.address ? [{ join: link.id, name: link.caller, hash: link.hash, address: link.address, state: link.state }] : []))
  const mine = links.filter(link => link.caller_id === machineId)
  const own = mine.find(({ place }) => place === 'current')
  const next = mine.find(({ place }) => place === 'next')
  const leaving = mine.flatMap(({ id, place }) => (place === 'leaving' ? [id] : []))
  const join = own ? halfOf(own) : null
  const moves = { ...(next && { next: { ...halfOf(next), go: next.go } }), ...(leaving.length && { leaving }) }
  const ends = { ...(removed.length && { removed }), ...(limits.length && { limits }) }
  return { rev: createHash('sha256').update(JSON.stringify([callers, join, ...removed, ...limits, ...(Object.keys(moves).length ? [moves] : [])])).digest('hex').slice(0, 32), callers, join, ...moves, ...ends }
}

type Heirs = Record<string, string[]>

function heirsOf(guests: readonly Guest[]): Heirs {
  const listed = new Set(guests.map(({ id }) => id))
  const heirs: Heirs = {}
  for (const { id, before = [] } of guests) for (const mark of new Set(before)) if (!listed.has(mark)) (heirs[mark] ??= []).push(id)
  return heirs
}

function waitingLimits(limits: readonly Change[], guests: readonly Guest[], heirs: Heirs): Change[] {
  const now = limits.map(one => {
    const [heir, ...more] = heirs[one.guest] ?? []
    return heir && !more.length ? { ...one, guest: heir } : one
  })
  return now.filter((one, at) => !now.slice(at + 1).some(later => later.guest === one.guest) && guests.some(guest => guest.id === one.guest && guest.change !== one.change))
}

const waitingRemovals = (removed: readonly string[], guests: readonly Guest[], heirs: Heirs): string[] =>
  [...new Set(removed.flatMap(id => heirs[id] ?? [id]))].filter(id => guests.some(guest => guest.id === id))

const removedNow = (guests: string, heirs: string) => `array(select id from (
  select coalesce(heir, old) as id, min(n * 1000 + coalesce(m, 0)) as place from unnest(machines_hubs.removed) with ordinality each(old, n)
  left join lateral jsonb_array_elements_text(${heirs}::jsonb->old) with ordinality heirs(heir, m) on true group by 1) now
  where ${guests} @> jsonb_build_array(jsonb_build_object('id', id)) order by place)`

async function standings(db: Queryable, machineIds: readonly MachineId[]): Promise<Map<MachineId, Standing>> {
  const { rows } = await db.query<Standing & { machine_id: MachineId }>(
    `select m.id as machine_id, h.turn, (select jsonb_build_object('request', r.id, 'turn', r.turn) from machines_hub_requests r where r.machine_id = m.id and ${isKept('r')}) as off, h.answering, h.shown is not null as listed, h.report, coalesce(h.removed, '{}') as removed, coalesce(h.limits, '[]') as limits, coalesce(h.let_in, '{}') as let_in,
       coalesce((select coalesce(c.owner_id, c.account_id) = c.account_id from machines_computers c where c.id = m.id), true) as own, coalesce((
       select jsonb_agg(jsonb_build_object('id', j.id, 'place', j.place, 'go', j.go, 'caller_id', j.caller_id, 'hub_id', j.hub_id, 'state', j.state, 'hash', j.hash, 'address', j.address,
         'caller', caller.name, 'hub', holder.name, 'hub_address', at.report->>'address') order by j.id)
       from machines_hub_joins j
       join machines_computers caller on caller.id = j.caller_id
       join machines_computers holder on holder.id = j.hub_id and ${sameOwner('caller', 'holder')}
       left join machines_hubs at on at.machine_id = j.hub_id
       where j.caller_id = m.id or j.hub_id = m.id), '[]') as links
     from unnest($1::text[]) m(id) left join machines_hubs h on h.machine_id = m.id`,
    [machineIds],
  )
  return new Map(rows.map(({ machine_id, ...each }) => [machine_id, each]))
}

const NOTHING: Standing = { turn: null, off: null, answering: null, listed: false, report: null, links: [], removed: [], limits: [], let_in: [], own: true }

const standing = async (db: Queryable, machineId: MachineId): Promise<Standing> => (await standings(db, [machineId])).get(machineId) ?? NOTHING

export const NEXT_IN_ORDER = "nextval('machines_hub_order')::int"

const IS_OWN = '(select coalesce(owner_id, account_id) = $2 from machines_computers where id = $1)'

const lockHubs = (tx: Tx, machineIds: readonly MachineId[]) => tx.query('select 1 from machines_hubs where machine_id = any($1) order by machine_id for update', [machineIds])

const remember = (tx: Tx, { id, caller_id, hub_id }: Pick<JoinRow, 'id' | 'caller_id' | 'hub_id'>) =>
  tx.query(
    `update machines_hubs set ended = (select jsonb_object_agg(key, value) from (select * from jsonb_each(ended || jsonb_build_object($2::text, $3::text)) order by key desc limit $4) kept)
     where machine_id = $1`,
    [hub_id, id, caller_id, MAX_ENDED],
  )

const takenOut = (tx: Tx, accountId: AccountId, callerId: MachineId, hubId: MachineId) =>
  tx.query('insert into machines_hub_taken_out (machine_id, hub_id, account_id) values ($1, $2, $3) on conflict do nothing', [callerId, hubId, accountId])

async function ended(tx: Tx, machineId: MachineId, ids: readonly string[], guests: readonly Guest[], heirs: Heirs) {
  if (!ids.length) return
  await tx.query(
    `update machines_hubs set removed = ${removedNow('$3::jsonb', '$4')},
       report = jsonb_set(report, '{guests}', (select coalesce(jsonb_agg(guest order by n), '[]') from jsonb_array_elements(report->'guests') with ordinality each(guest, n) where guest->>'id' <> all($2)))
     where machine_id = $1`,
    [machineId, ids, JSON.stringify(guests), JSON.stringify(heirs)],
  )
}

const touch = (tx: Tx, machineIds: readonly MachineId[]) =>
  tx.query('select pg_notify($1, $2 || id) from unnest($3::text[]) id', [REVOKED_CHANNEL, NOTICE, [...new Set(machineIds)]])

type Hold = { accountId: AccountId; rev: string | null; news: string | null; cut: AbortController }
export type HubHold = { signal: AbortSignal; news(): { hub?: string }; end(): void }

const UNTOLD: HubHold = { signal: new AbortController().signal, news: () => ({}), end: () => {} }

async function letGo(tx: Tx, callerId: MachineId, joinId: string) {
  const { rows } = await tx.query<JoinRow>("update machines_hub_joins set go = true where caller_id = $1 and id = $2 and place = 'next' and state = 'joined' and not go returning *", [callerId, joinId])
  if (rows.length) await touch(tx, [callerId])
}

export type Hubs = ReturnType<typeof createHubs>

export function createHubs({ platform, records, requireReader, requireMachine }: PartContext, pressing: HubPressing, costs: () => HubFollowers['costs']) {
  const { db, clock, log, config } = platform
  const holding = new Map<MachineId, Set<Hold>>()
  const reported = reportSchema(config.loopbackProxies)
  const offered = offerBody(config.loopbackProxies)

  const open = (accountId: AccountId): boolean => config.hub.mode === 'on' || (config.hub.mode === 'list' && config.hub.accounts.has(accountId))

  const allowed = (accountId: AccountId, now: Standing): Standing => (open(accountId) ? now : { ...NOTHING, removed: now.removed })

  const wantedNow = (accountId: AccountId, machineId: MachineId, now: Standing | undefined) => wantedOf(machineId, allowed(accountId, now ?? NOTHING))

  function tell(machineId: MachineId, rev: string, from: 'report' | 'notice' = 'report') {
    for (const waiting of holding.get(machineId) ?? []) {
      if (from === 'notice' && waiting.news !== null) continue
      waiting.news = rev === waiting.rev ? null : rev
      if (waiting.news) waiting.cut.abort()
    }
  }

  async function recheck(machineId?: MachineId) {
    const waiting = [...holding].flatMap(([id, [first]]) => (first && (machineId === undefined || machineId === id) ? [{ id, accountId: first.accountId }] : []))
    if (!waiting.length) return
    const now = await standings(db, waiting.map(({ id }) => id))
    for (const { id, accountId } of waiting) tell(id, wantedNow(accountId, id, now.get(id)).rev, 'notice')
  }

  function hold(machineId: MachineId, accountId: AccountId, report: Report): HubHold {
    const field = fieldSchema.safeParse(report.hub)
    if (!field.success) return UNTOLD
    const own: Hold = { accountId, rev: field.data.rev, news: null, cut: new AbortController() }
    const set = holding.get(machineId) ?? new Set()
    holding.set(machineId, set.add(own))
    return {
      signal: own.cut.signal,
      news: () => (own.news ? { hub: own.news } : {}),
      end() {
        set.delete(own)
        if (!set.size && holding.get(machineId) === set) holding.delete(machineId)
      },
    }
  }

  async function mirror(tx: Tx, accountId: AccountId, machineId: MachineId, next: Shown | null) {
    const target = { mutationId: `machines:hub:${machineId}:${randomUUID()}`, collection: COLLECTION, id: machineId } as const
    const [result] = await records.mutate(accountId, 'server:machines', [next ? { ...target, op: 'put', person: await computerOwner(tx, accountId, machineId), data: next } : { ...target, op: 'delete' }], { tx })
    if (result && result.status !== 'applied' && result.status !== 'duplicate') log.warn('machines.hub_mirror_refused', { machineId, status: result.status })
  }

  async function forget(tx: Tx, accountId: AccountId, machineId: MachineId): Promise<string[]> {
    const { rows: [kept] } = await tx.query<{ shown: Shown | null; removed: string[] }>('delete from machines_hubs where machine_id = $1 returning shown, removed', [machineId])
    if (kept?.shown) await mirror(tx, accountId, machineId, null)
    return kept?.removed ?? []
  }

  async function reconcile(tx: Tx, machineId: MachineId) {
    const { rows } = await tx.query<{ account_id: AccountId; answering: boolean; report: HubReport | null; shown: Shown | null; removed: string[]; limits: Change[]; leaving: boolean }>(
      'select account_id, answering, report, shown, removed, limits, exists (select 1 from machines_hub_plans p where p.from_id = machine_id) as leaving from machines_hubs where machine_id = $1 for update',
      [machineId],
    )
    const row = rows[0]
    if (!row) return
    const { rows: joins } = await tx.query<JoinRow & { name: string }>(
      `select j.*, caller.name from machines_hub_joins j
       join machines_computers caller on caller.id = j.caller_id
       join machines_computers holder on holder.id = j.hub_id and ${sameOwner('caller', 'holder')}
       where j.hub_id = $1 order by j.id`,
      [machineId],
    )
    const { rows: out } = await tx.query<{ id: MachineId }>(
      `select c.id from machines_hub_taken_out t join machines_computers c on c.id = t.machine_id and c.revoked_at is null
       join machines_computers holder on holder.id = t.hub_id and ${sameOwner('c', 'holder')} where t.hub_id = $1 order by c.id`,
      [machineId],
    )
    const report = row.answering || joins.length || row.leaving ? row.report : null
    const asks = report ? await shownAsks(tx, machineId, report.accounts, costs()) : []
    const next: Shown | null = report && open(row.account_id) ? {
      machine: machineId, on: row.answering, address: report.address, version: report.version, accounts: report.accounts,
      callers: joins.filter(({ place }) => place === 'current').map(join => {
        const heard = report.callers.find(caller => caller.join === join.id)
        const refusal: HubRefusal | null = join.refused_by && join.refusal ? { by: join.refused_by, reason: join.refusal } : heard?.refused ? { by: 'hub', reason: heard.refused } : null
        return { join: join.id, machine: join.caller_id, name: join.name, state: join.state, refusal, lastUsedAt: heard?.lastUsedAt ?? null }
      }),
      ...(report.allowed && { allowed: report.allowed }),
      ...(asks.length > 0 && { asks }),
      ...(out.length > 0 && { leftOut: out.map(({ id }) => id) }),
      ...(report.guests && { guests: report.guests.map(one => {
        const { change: _, before: _before, ...guest } = one
        const waits = row.limits.find(change => change.guest === guest.id)
        return { ...guest, removed: row.removed.includes(guest.id), ...(waits && { wanted: { limit: waits.limit } }) }
      }) }),
      ...(report.guests && !isBehind(report.version, HUB_ENDS_GUESTS_FROM) && { guestsEnd: true as const }),
    } : null
    const same = isDeepStrictEqual(row.shown, next)
    if (!same) await mirror(tx, row.account_id, machineId, next)
    const kept = next || !report?.guests ? report : { ...report, guests: report.guests.map(({ before: _before, ...guest }) => guest) }
    if (!same || kept !== row.report) await tx.query('update machines_hubs set report = $2, shown = $3 where machine_id = $1', [machineId, kept && JSON.stringify(kept), next && JSON.stringify(next)])
  }

  async function mayUse(tx: Tx, accountId: AccountId, person: AccountId, from: string, to: string) {
    if (!open(accountId)) throw closed()
    const [callerId, hubId] = [parseId('mach', from), parseId('mach', to)]
    if (!callerId || !hubId) throw notFound()
    const { rows } = await tx.query<{ id: MachineId; owner: AccountId; name: string; os: string; revoked_at: Date | null; paused_at: Date | null; answering: boolean | null; heard: HubReport['callers'] | null }>(
      `select c.id, coalesce(c.owner_id, c.account_id) as owner, c.name, c.os, c.revoked_at, c.paused_at, h.answering, h.report->'callers' as heard from machines_computers c left join machines_hubs h on h.machine_id = c.id and c.last_seen_at is not null
       where c.account_id = $1 and c.id = any($2) order by c.id for no key update of c`,
      [accountId, [callerId, hubId]],
    )
    const caller = rows.find(row => row.id === callerId)
    const hub = rows.find(row => row.id === hubId)
    if (!caller || !hub || caller.owner !== person) throw notFound()
    if (hub.owner !== person) throw ofAnother()
    for (const { name, revoked_at } of [caller, hub]) if (revoked_at) throw new HttpError(409, 'computer_removed', `${name} was removed from Legan. Connect it again, then try again.`)
    if (/windows/i.test(hub.os)) throw new HttpError(409, 'windows_hub', `${hub.name} runs Windows. It can use a hub, but it can’t be one.`)
    for (const { name, paused_at, answering } of [caller, hub]) {
      if (paused_at) throw new HttpError(409, 'computer_paused', `${name} is paused in Legan. Resume it, then try again.`)
      if (answering === null) throw new HttpError(409, 'computer_too_old', `Legan on ${name} doesn’t know hubs yet. Update it there, then try again.`)
    }
    if (!hub.answering) throw new HttpError(409, 'hub_off', `${hub.name} isn’t a hub now. Turn its hub on, then try again.`)
    const { rowCount: wasOut } = await tx.query('delete from machines_hub_taken_out where machine_id = $1 and hub_id = $2', [caller.id, hub.id])
    return { caller, hub, wasOut: wasOut > 0 }
  }

  async function choose(tx: Tx, accountId: AccountId, person: AccountId, from: string, to: string) {
    const { caller, hub, wasOut } = await mayUse(tx, accountId, person, from, to)
    const { rows: [before] } = await tx.query<JoinRow>("select * from machines_hub_joins where caller_id = $1 and place = 'current' for update", [caller.id])
    const turnedAway = before?.state === 'refused' || (before?.state === 'joined' && hub.heard?.some(({ join, refused }) => join === before.id && refused))
    if (before?.hub_id === hub.id && !turnedAway) {
      if (wasOut) await reconcile(tx, hub.id)
      return { id: before.id, hub: hub.id, state: before.state }
    }
    if (before) await tx.query('delete from machines_hub_joins where id = $1', [before.id])
    const id = newId('join', clock.now().getTime())
    await tx.query("insert into machines_hub_joins (id, account_id, caller_id, hub_id, state) values ($1, $2, $3, $4, 'asked')", [id, accountId, caller.id, hub.id])
    const hubs = [...new Set([hub.id, ...(before ? [before.hub_id] : [])])]
    await lockHubs(tx, hubs)
    if (before) await remember(tx, before)
    for (const each of hubs) await reconcile(tx, each)
    await touch(tx, [caller.id, ...hubs])
    return { id, hub: hub.id, state: 'asked' }
  }

  async function joinToday(accountId: AccountId, person: AccountId, from: string, to: string) {
    const [callerId, hubId] = [parseId('mach', from), parseId('mach', to)]
    if (!callerId || !hubId) throw notFound()
    return db.tx(tx => pressing(tx, accountId, person, [callerId, hubId], async () => ({ result: await choose(tx, accountId, person, callerId, hubId), press: { computer: callerId, hub: hubId } })))
  }

  async function joinsChanged(tx: Tx, joins: readonly JoinRow[], isOver: boolean) {
    const hubIds = [...new Set(joins.map(join => join.hub_id))].toSorted()
    await lockHubs(tx, hubIds)
    if (isOver) for (const join of joins) await remember(tx, join)
    for (const hubId of hubIds) await reconcile(tx, hubId)
    await touch(tx, joins.flatMap(join => [join.caller_id, join.hub_id]))
  }

  async function endJoins(tx: Tx, callerId: MachineId, places: readonly JoinPlace[], how: 'taken out' | 'dropped' = 'dropped') {
    const { rows } = await tx.query<JoinRow>('delete from machines_hub_joins where caller_id = $1 and place = any($2) returning *', [callerId, places])
    if (how === 'taken out') for (const join of rows) await takenOut(tx, join.account_id, callerId, join.hub_id)
    if (rows.length) await joinsChanged(tx, rows, true)
  }

  async function prepare(tx: Tx, accountId: AccountId, person: AccountId, from: string, to: string) {
    const { caller, hub } = await mayUse(tx, accountId, person, from, to)
    await endJoins(tx, caller.id, ['next'])
    const id = newId('join', clock.now().getTime())
    const { rows } = await tx.query<JoinRow>("insert into machines_hub_joins (id, account_id, caller_id, hub_id, state, place) values ($1, $2, $3, $4, 'asked', 'next') returning *", [id, accountId, caller.id, hub.id])
    await joinsChanged(tx, rows, false)
    return { id, hub: hub.id, state: 'asked' as const }
  }

  async function goBack(tx: Tx, callerId: MachineId) {
    const { rows } = await tx.query<JoinRow>(
      `update machines_hub_joins set place = 'current' where caller_id = $1 and place = 'leaving'
       and not exists (select 1 from machines_hub_joins own where own.caller_id = $1 and own.place = 'current') returning *`,
      [callerId],
    )
    if (rows.length) await joinsChanged(tx, rows, false)
  }

  async function changedOver(machineId: MachineId, asked: string) {
    const id = parseId('join', asked)
    if (!id) throw gone()
    const { rows: at } = await db.query<Pick<JoinRow, 'account_id' | 'hub_id'> & { person: AccountId }>(
      'select j.account_id, j.hub_id, coalesce(c.owner_id, c.account_id) as person from machines_hub_joins j join machines_computers c on c.id = j.caller_id where j.caller_id = $1 order by j.id',
      [machineId],
    )
    const [first] = at
    if (!first) throw gone()
    return db.tx(tx => pressing(tx, first.account_id, first.person, [machineId, ...at.map(({ hub_id }) => hub_id)], async () => {
      const { rows: joins } = await tx.query<JoinRow>('select * from machines_hub_joins where caller_id = $1 order by id for update', [machineId])
      const inPlace = (place: JoinPlace) => joins.find(join => join.place === place)
      const [now, next] = [inPlace('current'), inPlace('next')]
      if (now?.id === id) return { result: { join: id, state: now.state }, press: null }
      if (next?.id !== id || !next.go || inPlace('leaving')) throw gone()
      if (now) await tx.query("update machines_hub_joins set place = 'leaving' where id = $1", [now.id])
      await tx.query("update machines_hub_joins set place = 'current', go = false where id = $1", [id])
      await joinsChanged(tx, [next, ...(now ? [now] : [])], false)
      return { result: { join: id, state: next.state }, press: null }
    }))
  }

  async function stop(accountId: AccountId, person: AccountId, from: string) {
    const callerId = parseId('mach', from)
    if (!callerId) throw notFound()
    await db.tx(tx => pressing(tx, accountId, person, [callerId], async () => {
      const { rowCount } = await tx.query('select 1 from machines_computers where account_id = $1 and coalesce(owner_id, account_id) = $2 and id = $3 and revoked_at is null for no key update', [accountId, person, callerId])
      if (!rowCount) throw notFound()
      await endJoins(tx, callerId, ['current', 'next', 'leaving'], 'taken out')
      return { result: null, press: { computer: callerId, hub: null } }
    }))
  }

  async function changeGuest(accountId: AccountId, person: AccountId, asked: string, id: string, change: (guests: readonly Guest[], now: Pick<Standing, 'listed' | 'removed' | 'limits'>) => Pick<Standing, 'removed' | 'limits'> | null) {
    const hubId = parseId('mach', asked)
    if (!hubId) throw notFound()
    await db.tx(async tx => {
      const hub = await heldEntry(tx, accountId, person, hubId)
      if (!hub) throw notFound()
      const { rows: [now] } = await tx.query<Pick<Standing, 'report' | 'listed' | 'removed' | 'limits'>>('select report, shown is not null as listed, removed, limits from machines_hubs where machine_id = $1 for update', [hub])
      if (TEAMMATE.test(id) && !now?.report?.guests && !now?.removed.includes(id)) throw listUnknown()
      const next = change(now?.report?.guests ?? [], now ?? NOTHING)
      if (!next) return
      await tx.query('update machines_hubs set removed = $2, limits = $3 where machine_id = $1', [hub, next.removed, JSON.stringify(next.limits)])
      await reconcile(tx, hub)
      await touch(tx, [hub])
    })
  }

  const removeGuest = (accountId: AccountId, person: AccountId, hubId: string, id: string) =>
    changeGuest(accountId, person, hubId, id, (guests, { listed, removed, limits }) => {
      const own = guests.filter(guest => guest.id === id)
      const meant = own.length ? own : guests.filter(({ before }) => before?.includes(id))
      if (!meant.length && !listed && TEAMMATE.test(id) && !removed.includes(id)) throw listUnknown()
      const ending = meant.filter(guest => !removed.includes(guest.id))
      if (!ending.length) return null
      if (ending.some(({ by }) => by === 'command')) throw new HttpError(409, 'hub_guest_by_command', 'This computer was let in on the hub’s own computer. End it there with legan hub forget.')
      return { removed: [...removed, ...ending.map(guest => guest.id)], limits: limits.filter(one => !ending.some(guest => guest.id === one.guest)) }
    })

  const limitGuest = (accountId: AccountId, person: AccountId, hubId: string, id: string, limit: HubLimit | null) =>
    changeGuest(accountId, person, hubId, id, (guests, { removed, limits }) => {
      const guest = guests.find(one => one.id === id)
      if (!guest || removed.includes(id)) throw guestGone()
      if (guest.limit === undefined) throw new HttpError(409, 'hub_limit_unknown', 'The hub can’t say which limits it has now. Check that Legan on its computer is up to date, then try again.')
      const waits = limits.find(one => one.guest === id)
      if (isDeepStrictEqual(waits ? waits.limit : guest.limit, limit)) return null
      const seen = [guest.limit, ...(waits ? [...waits.was, waits.limit] : [])]
      const was = seen.filter((one, at) => seen.findIndex(other => isDeepStrictEqual(other, one)) === at).filter((_one, at, all) => at === 0 || at > all.length - MAX_SEEN_LIMITS)
      return { removed, limits: [...limits.filter(one => one !== waits), { guest: id, change: randomUUID(), limit, was }] }
    })

  async function settle(asked: string, machineId: MachineId, decide: (join: JoinRow) => JoinRow) {
    const id = parseId('join', asked)
    if (!id) throw gone()
    const { rows: [at] } = await db.query<Pick<JoinRow, 'account_id' | 'caller_id' | 'hub_id'> & { person: AccountId }>(
      `select j.account_id, j.caller_id, j.hub_id, coalesce(c.owner_id, c.account_id) as person from machines_hub_joins j join machines_computers c on c.id = j.caller_id where j.id = $1 and (j.caller_id = $2 or j.hub_id = $2)`,
      [id, machineId],
    )
    if (!at) throw gone()
    return db.tx(tx => pressing(tx, at.account_id, at.person, [at.caller_id, at.hub_id], async () => {
      const { rows: [join] } = await tx.query<JoinRow>(
        `select j.* from machines_hub_joins j
         join machines_computers caller on caller.id = j.caller_id
         join machines_computers holder on holder.id = j.hub_id and ${sameOwner('caller', 'holder')}
         where j.id = $1 and (j.caller_id = $2 or j.hub_id = $2) for update of j`,
        [id, machineId],
      )
      if (!join) throw gone()
      const next = decide(join)
      if (next !== join) {
        await tx.query('update machines_hub_joins set state = $2, hash = $3, address = $4, refused_by = $5, refusal = $6 where id = $1', [id, next.state, next.hash, next.address, next.refused_by, next.refusal])
        if (next.refusal === 'removed_on_hub') await takenOut(tx, join.account_id, join.caller_id, join.hub_id)
        await reconcile(tx, join.hub_id)
        await touch(tx, [join.caller_id, join.hub_id])
      }
      return { result: { join: join.id, state: next.state }, press: next !== join && next.refusal === 'removed_on_hub' ? { computer: join.caller_id, hub: null } : null }
    }))
  }

  const offer = (machineId: MachineId, { join: id, hash, address }: z.output<typeof offered>) =>
    settle(id, machineId, join => {
      if (join.caller_id !== machineId) throw gone()
      if (join.state === 'refused') throw alreadyRefused()
      if (join.hash === hash && (join.state === 'joined' || join.address === address)) return join
      return { ...join, state: 'offered', hash, address }
    })

  const answer = (machineId: MachineId, body: z.output<typeof answerBody>) =>
    settle(body.join, machineId, join => {
      if ('refused' in body) {
        if (join.state === 'refused') return join
        const by = join.hub_id === machineId && (join.caller_id !== machineId || join.state !== 'asked') ? 'hub' : 'caller'
        return { ...join, state: 'refused', hash: null, address: null, refused_by: by, refusal: body.refused }
      }
      if (join.hub_id !== machineId) throw new HttpError(403, 'hub_only', 'Only the hub can let a computer in.')
      if (join.state === 'refused') throw alreadyRefused()
      if (join.state === 'asked') throw new HttpError(409, 'hub_not_offered', 'The other computer has not sent its half yet.')
      return join.state === 'joined' ? join : { ...join, state: 'joined' }
    })

  async function fromMachine<T extends z.ZodType>(c: Context<Env>, schema: T) {
    const machine = await requireMachine(c)
    const body: unknown = await c.req.json()
    if (holdsKey(body)) throw new HttpError(400, 'key_refused', 'Legan’s server never takes a key. Send only its SHA-256 hash.')
    return { ...machine, body: schema.parse(body) as z.output<T> }
  }

  const part: Part = {
    async reported(tx, { accountId, machineId }: MachineRef, { hub }) {
      const field = fieldSchema.safeParse(hub)
      if (!field.success) return
      const now = await standing(tx, machineId)
      if (!now.own) {
        if (now.answering !== null) await forget(tx, accountId, machineId)
        return tell(machineId, wantedNow(accountId, machineId, { ...now, removed: [], limits: [] }).rev)
      }
      const { turn } = field.data
      if (turn !== null && now.answering !== null && String(turn) !== now.turn) await tx.query('update machines_hubs set turn = $2 where machine_id = $1', [machineId, turn])
      const state = reported.parse(field.data['state'] ?? null)
      const guests = state?.guests ?? now.report?.guests
      const report = state ? { ...state, ...(guests && { guests }) } : now.report
      const heirs = heirsOf(state?.guests ?? [])
      const left = state?.guests ? waitingRemovals(now.removed, state.guests, heirs) : now.removed
      const waits = state?.guests ? waitingLimits(now.limits, state.guests, heirs) : now.limits
      tell(machineId, wantedNow(accountId, machineId, { ...now, removed: left, limits: waits }).rev)
      if (!open(accountId)) return ended(tx, machineId, now.removed.filter(id => !left.includes(id)), state?.guests ?? [], heirs)
      const letIn = new Set(state?.guests?.flatMap(({ id, by }) => (by === 'command' && !now.let_in.includes(id) ? [id] : [])))
      if (!letIn.size && now.answering === (state !== null) && isDeepStrictEqual(now.report, report) && (now.listed || !state)) return
      await tx.query(
        `insert into machines_hubs (machine_id, account_id, answering, report, let_in, turned_at, turned)
         values ($1, $2, $3, $4, $7, case when $3 and ${IS_OWN} then $9::timestamptz end, case when $3 and ${IS_OWN} then ${NEXT_IN_ORDER} end)
         on conflict (machine_id) do update set answering = excluded.answering, report = excluded.report,
           turned_at = case when machines_hubs.answering = excluded.answering then machines_hubs.turned_at when ${IS_OWN} then $9 end,
           turned = case when machines_hubs.answering = excluded.answering then machines_hubs.turned when ${IS_OWN} then ${NEXT_IN_ORDER} end,
           removed = case when $5 then ${removedNow("excluded.report->'guests'", '$6')} else machines_hubs.removed end,
           limits = case when $5 then (select coalesce(jsonb_agg(one order by n), '[]') from (
             select distinct on (guest) jsonb_set(one, '{guest}', to_jsonb(guest)) as one, n
             from (select one, n, coalesce(case when jsonb_array_length($6::jsonb->(one->>'guest')) = 1 then $6::jsonb->(one->>'guest')->>0 end, one->>'guest') as guest from jsonb_array_elements(machines_hubs.limits) with ordinality each(one, n)) named
             order by guest, n desc) last
             where excluded.report->'guests' @> jsonb_build_array(jsonb_build_object('id', one->'guest'))
               and not excluded.report->'guests' @> jsonb_build_array(jsonb_build_object('id', one->'guest', 'change', one->'change'))) else machines_hubs.limits end,
           let_in = case when cardinality(excluded.let_in) = 0 then machines_hubs.let_in else array(select id from (
             select id, min(n) as n from unnest(machines_hubs.let_in || excluded.let_in) with ordinality each(id, n) group by id order by n desc limit $8) kept order by n) end`,
        [machineId, accountId, state !== null, report && JSON.stringify(report), !!state?.guests, JSON.stringify(heirs), [...letIn], MAX_LET_IN, clock.now()],
      )
      await reconcile(tx, machineId)
      if (now.report?.address !== report?.address) await touch(tx, now.links.flatMap(link => (link.hub_id === machineId ? [link.caller_id] : [])))
    },
    async replaced(tx, before, after) {
      await movedAsks(tx, before.machineId, after.machineId)
      const { rows: [earlier] } = await tx.query<{ shown: Shown | null }>(
        `select h.shown from machines_hubs h join machines_computers c on c.id = h.machine_id
         where h.machine_id = $1 and c.account_id = $2 and coalesce(c.owner_id, c.account_id) = (select coalesce(owner_id, account_id) from machines_computers where id = $3)`,
        [before.machineId, after.accountId, after.machineId],
      )
      if (!earlier || (await tx.query('select 1 from machines_hubs where machine_id = $1', [after.machineId])).rowCount) return
      await tx.query('update machines_hubs set machine_id = $2, shown = null where machine_id = $1', [before.machineId, after.machineId])
      if (earlier.shown) await mirror(tx, after.accountId, before.machineId, null)
      await reconcile(tx, after.machineId)
      await touch(tx, [after.machineId])
    },
    async returned(tx, before, after) {
      await movedAsks(tx, before.machineId, after.machineId)
      await tx.query('update machines_hubs set machine_id = $2 where machine_id = $1', [before.machineId, after.machineId])
    },
    async changed(tx, { accountId, machineId }, change) {
      if (change !== 'revoked') return
      const { rows: joins } = await tx.query<JoinRow>('delete from machines_hub_joins where caller_id = $1 or hub_id = $1 returning *', [machineId])
      const removed = await forget(tx, accountId, machineId)
      if (removed.length) await tx.query('insert into machines_hubs (machine_id, account_id, removed) values ($1, $2, $3)', [machineId, accountId, removed])
      const others = joins.filter(join => join.hub_id !== machineId)
      for (const join of others) await remember(tx, join)
      const { rows: out } = await tx.query<Pick<JoinRow, 'hub_id'>>('select hub_id from machines_hub_taken_out where machine_id = $1', [machineId])
      for (const hub of [...new Set([...others, ...out].map(({ hub_id }) => hub_id))].toSorted()) await reconcile(tx, hub)
      await touch(tx, joins.flatMap(join => [join.caller_id, join.hub_id]).filter(id => id !== machineId))
    },
    routes(app) {
      app.put('/machines/:id/hub', async c => {
        const { workspace: accountId, person } = await requireReader(c)
        const { hub } = chooseBody.parse(await c.req.json())
        return c.json({ join: await joinToday(accountId, person, c.req.param('id'), hub) })
      })
      app.delete('/machines/:id/hub', async c => {
        const { workspace: accountId, person } = await requireReader(c)
        await stop(accountId, person, c.req.param('id'))
        return c.body(null, 204)
      })
      app.delete('/machines/:id/hub/guests/:guest', async c => {
        const { workspace: accountId, person } = await requireReader(c)
        await removeGuest(accountId, person, c.req.param('id'), c.req.param('guest'))
        return c.body(null, 204)
      })
      app.put('/machines/:id/hub/guests/:guest/limit', async c => {
        const { workspace: accountId, person } = await requireReader(c)
        if (!open(accountId)) throw closed()
        await limitGuest(accountId, person, c.req.param('id'), c.req.param('guest'), limitBody.parse(await c.req.json()).limit)
        return c.body(null, 204)
      })
      app.get('/runner/hub', async c => {
        const { machineId, accountId } = await requireMachine(c)
        const now = await standing(db, machineId)
        return c.json({ ...wantedNow(accountId, machineId, now), ...(now.off && open(accountId) && { off: now.off }) } satisfies HubWanted)
      })
      app.post('/runner/hub/moved', async c => {
        const { machineId, accountId, body } = await fromMachine(c, movedBody)
        if (!open(accountId)) throw closed()
        return c.json(await changedOver(machineId, body.join))
      })
      app.post('/runner/hub/offer', async c => {
        const { machineId, accountId, body } = await fromMachine(c, offered)
        if (!open(accountId)) throw closed()
        return c.json(await offer(machineId, body))
      })
      app.post('/runner/hub/answer', async c => {
        const { machineId, accountId, body } = await fromMachine(c, answerBody)
        if ('joined' in body && !open(accountId)) throw closed()
        return c.json(await answer(machineId, body))
      })
    },
  }

  return {
    part,
    open,
    fromMachine,
    hold,
    choose,
    endJoins,
    prepare,
    letGo,
    goBack,
    reconcile,
    async lock(tx: Tx, machineIds: readonly MachineId[]) {
      const { rows } = await tx.query<Pick<JoinRow, 'hub_id'>>('select hub_id from machines_hub_joins where caller_id = any($1) or hub_id = any($1) order by id for update', [machineIds])
      await tx.query(
        'select 1 from machines_hubs where machine_id = any($1) or machine_id in (select hub_id from machines_hub_taken_out where machine_id = any($2)) order by machine_id for update',
        [[...machineIds, ...rows.map(row => row.hub_id)], machineIds],
      )
      await tx.query('select 1 from machines_hub_uses where machine_id = any($1) order by machine_id for update', [machineIds])
    },
    heard(payload: string | null) {
      if (payload !== null && !payload.startsWith(NOTICE)) return
      const machineId = payload === null ? undefined : parseId('mach', payload.slice(NOTICE.length))
      if (machineId !== null) recheck(machineId).catch(error => log.warn('machines.hub_recheck_failed', { error }))
    },
    async sweep(): Promise<number> {
      const { rows } = await db.query<{ machine_id: MachineId }>(
        'select machine_id from machines_hubs where report is not null and (shown is not null) <> ($1 or account_id = any($2))',
        [config.hub.mode === 'on', config.hub.mode === 'list' ? [...config.hub.accounts] : []],
      )
      for (const { machine_id } of rows) await db.tx(tx => reconcile(tx, machine_id))
      return rows.length
    },
  }
}
