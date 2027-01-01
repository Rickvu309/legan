import { createHash, randomUUID } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import type { Context } from 'hono'
import { z } from 'zod'
import type { AgentAccount, AgentAccountState, AgentId, DetectedAccount, WorkFailure } from '../../../../shared/index.ts'
import { AGENT_IDS, AGENTS, isAgent, listed, nameOf } from '../../platform/agents/agentList.ts'
import { HttpError, newId, parseId, type AccountId, type Env, type Id, type MachineId, type Queryable, type Tx } from '../../platform/index.ts'
import { credentialKind, type CredentialKind } from './credential.ts'
import type { RunSpec } from './index.ts'
import { freshness, OFFLINE_AFTER_MS } from './freshness.ts'
import { ADDRESS_FROM, isBehind } from './install.ts'
import { EARLIER_ENTRIES, holdLater, sourceMoved, type MachineRef, type Part, type PartContext } from './parts.ts'
import type { ComputerAgent } from './mirror.ts'
import { reportedTime } from './reported-time.ts'
import { addressSchema, CUSTOM_ADDRESS, OWN_PROVIDER, markSchema, PLAN_SIGN_INS, sharedBy, sourceKey, holds, type SignInFacts } from './sources.ts'
import { ownComputer } from './store.ts'
import { notOwnAccount, whoseSchema, type Whose } from './whose.ts'
import { privatePersonSql } from './management.ts'

const COLLECTION = 'agentAccounts'
const ENDED_TOPIC = 'machines.account.ended'

type SignInId = Id<'agac'>
type Detected = DetectedAccount & { agent: AgentId; whose?: Whose; unreported?: true }
type SignIn = Pick<DetectedAccount, 'agent' | 'method' | 'fingerprint' | 'mark' | 'address'>
type Choice = 'on' | 'off' | 'asks'

export type Unnamed = NonNullable<SignInFacts['unnamed']>
export type AccountNow = { machine: MachineId; owner: AccountId; agent: Detected['agent']; state: AgentAccountState; refusal: WorkFailure | null; unnamed?: Unnamed; lostName?: true; expiresAt: string | null; plan: boolean | null; credential?: CredentialKind } & Pick<SignIn, 'method' | 'fingerprint'>
export type SignInNow = SignInFacts & { machine: MachineId; agent: Detected['agent']; expects: RunSpec['signIn']; elsewhere: string | null }

export const UNREAD = 'unread'
export const API_KEY = 'api_key'

function currentCredential({ audience, agent, connected, detected }: Row): { credential?: CredentialKind } {
  if (audience === 'person') return {}
  const credential = connected && credentialKind(agent, { method: connected.method }) === 'personal' ? 'personal' : credentialKind(agent, detected)
  return { credential }
}

const LABELS: Record<string, string> = {
  ...Object.fromEntries(AGENT_IDS.map(id => [AGENTS[id].planSignIn.method, AGENTS[id].planSignIn.label])),
  oauth_token: 'Token set on this computer',
  [API_KEY]: 'API key',
  api_key_helper: 'API key from a script',
  third_party: 'Cloud provider',
  [OWN_PROVIDER]: 'Own provider in Codex’s settings',
  other: 'Another sign-in method',
  [UNREAD]: 'Account Legan can’t read',
}
const MASKED = /^[\p{L}\p{N}_]•••@[\p{L}\p{N}]•••\.(?:\p{L}{2,12}|xn--[a-z0-9]{2,8})$/u
const PLANS = ['free', 'go', 'plus', 'pro', 'prolite', 'promax', 'max', 'ultra', 'team', 'business', 'enterprise', 'edu', 'edu_pro'] as const

const accountSchema = z
  .object({
    agent: z.enum(AGENT_IDS),
    method: z.string().transform(value => (Object.hasOwn(LABELS, value) ? value : 'other')),
    plan: z.enum(PLANS).nullable().catch(null),
    label: z.unknown(),
    fingerprint: z.string().regex(/^[0-9a-f]{64}$/).nullable().catch(null),
    mark: markSchema,
    address: addressSchema,
    expiresAt: reportedTime.nullable(),
    refused: z.boolean().optional().catch(undefined),
    whose: whoseSchema,
  })
  .transform(({ label, whose, ...reported }): Detected => {
    const personal = PLAN_SIGN_INS.has(reported.method)
    const account = sharedBy({ ...reported, fingerprint: personal ? reported.fingerprint : null })
    const masked = personal && typeof label === 'string' && MASKED.test(label) ? label : null
    const says = whose !== null && isUnclear(account) && account.method === AGENTS[account.agent].planSignIn.method
    return { ...account, ...(says && { whose }), plan: personal ? account.plan : null, label: masked ?? (account.address?.custom ? CUSTOM_ADDRESS : LABELS[account.method] ?? 'Another sign-in method') }
  })

export function readableAccounts(value: unknown): Detected[] | null {
  if (value === null) return null
  if (!Array.isArray(value)) return []
  const found = new Map<string, Detected>()
  for (const item of value.slice(0, 10)) {
    const account = accountSchema.safeParse(item)
    if (account.success && !found.has(account.data.agent)) found.set(account.data.agent, account.data)
  }
  return [...found.values()]
}

function reportedAccounts(agents: readonly ComputerAgent[], accounts: readonly Detected[], known: ReadonlyMap<string, Detected | null>): Detected[] {
  const unreported = AGENT_IDS.flatMap((agent): Detected[] => {
    if (accounts.some(a => a.agent === agent)) return []
    const program = agents.find(a => a.id === agent)
    const was = known.get(agent)
    const unread = { agent, method: UNREAD, plan: null, label: LABELS[UNREAD] ?? '', fingerprint: null, expiresAt: null }
    const named = listed(agent)?.needsFingerprint
    if (!program) return was?.method === UNREAD ? [was] : was && named ? [unread] : []
    if (program.problem === 'signed_out') return []
    if (was && (program.problem || !named)) return [credentialKind(agent, was) === 'key' ? { ...was, unreported: true } : was]
    return program.problem ? [] : [unread]
  })
  return [...accounts, ...unreported]
}

function withoutUnreadAddress(account: Detected, version: string | null): Detected {
  const from = ADDRESS_FROM[account.agent]
  if (from === null || !isBehind(version, from)) return account
  const { address: _unread, ...rest } = account
  return rest
}

const agree = (before: string | null | undefined, now: string | null | undefined) => !before || !now || before === now
const customHost = ({ address }: SignIn) => (address?.custom ? address.host : null)

export const isUnclear = ({ agent, fingerprint }: Pick<SignIn, 'agent' | 'fingerprint'>): boolean => !fingerprint && (listed(agent)?.needsFingerprint ?? true)

export const usesPlanOnly = (agent: AgentId): string => `Legan uses ${nameOf(agent)} only with a ${AGENTS[agent].planSignIn.label}.`

function agrees(before: SignIn, now: SignIn): boolean {
  if (before.method === UNREAD || now.method === UNREAD) return true
  if (before.method !== now.method || !agree(before.fingerprint, now.fingerprint) || !agree(before.mark, now.mark)) return false
  return before.address === undefined || now.address === undefined || customHost(before) === customHost(now)
}

export const sameSignIn = (before: SignIn, now: SignIn): boolean => !isUnclear(before) && !isUnclear(now) && agrees(before, now)

const expectsOf = (facts: SignIn): RunSpec['signIn'] => {
  if (facts.method === UNREAD) return undefined
  const { method, fingerprint, mark = null, address } = facts
  return { method, fingerprint, mark, ...(address !== undefined && { address: customHost(facts) }) }
}

const elsewhereOf = ({ detected, connected }: Pick<Row, 'detected' | 'connected'>): string | null =>
  (detected?.address === undefined ? connected : detected)?.address?.host ?? null

const addressTells = ({ agent, fingerprint }: SignIn) => !fingerprint && listed(agent)?.addressTells === true
const saysLess = (now: SignIn, before: SignIn) =>
  (now.method === UNREAD && before.method !== UNREAD) || (!now.fingerprint && !!before.fingerprint) || (!now.mark && !!before.mark) || (now.address === undefined && before.address !== undefined && addressTells(before))

type Standing<S> = { choice: Choice; connected: S | null }

export function followSignIn<S extends SignIn>({ choice, connected }: Standing<S>, detected: S | null): Standing<S> {
  if (!detected) return { choice, connected }
  if (isUnclear(detected)) return { choice: choice === 'on' && connected && !agrees(connected, detected) ? 'asks' : choice, connected }
  if (!connected) return { choice, connected: detected }
  if (choice === 'off') return { choice, connected }
  if (!sameSignIn(connected, detected)) return { choice: 'asks', connected }
  if (!saysLess(detected, connected)) return { choice: 'on', connected: detected }
  return { choice, connected }
}

export function joinedSignIn(earlier: Pick<Row, 'choice' | 'connected' | 'version' | 'held'>, newer: Pick<Row, 'choice' | 'connected' | 'detected' | 'held'>): Pick<Row, 'choice' | 'connected' | 'version' | 'held'> {
  const { version, connected } = earlier
  if (newer.held || (earlier.choice !== 'off' && newer.choice !== 'off')) return { ...followSignIn(earlier, newer.detected), version, held: earlier.held }
  if (newer.choice === 'off') return { choice: 'off', connected, version, held: false }
  const replaces = connected !== null && newer.connected !== null && !sameSignIn(connected, newer.connected)
  return { choice: newer.choice, connected: newer.connected, version: version + (replaces ? 1 : 0), held: false }
}

export function accountState(facts: { online: boolean; choice: Choice; detected: Pick<DetectedAccount, 'expiresAt'> | null; now: Date }): AgentAccountState {
  const { online, choice, detected, now } = facts
  if (choice === 'off') return 'disconnected'
  if (!online) return 'unknown'
  if (!detected) return 'signed_out'
  if (choice === 'asks') return 'changed'
  return detected.expiresAt !== null && Date.parse(detected.expiresAt) <= now.getTime() ? 'expired' : 'ready'
}

const REFUSALS: Record<AgentAccountState, WorkFailure | null> = {
  ready: null,
  signed_out: 'account_signed_out',
  expired: 'account_expired',
  changed: 'account_changed',
  disconnected: 'account_disconnected',
  unknown: 'machine_offline',
}

type Row = {
  id: SignInId
  account_id: AccountId
  machine_id: MachineId
  agent: Detected['agent']
  choice: Choice
  held: boolean
  version: number
  detected: Detected | null
  connected: Detected | null
  connected_at: Date | null
  checked_at: Date
  shown: Shown | null
  shown_rev: number
  last_seen_at: Date | null
  owner: AccountId
  audience: 'person' | 'team' | 'workspace'
}
type LockedRow = Row & { was_offline: boolean }
type Shown = Omit<AgentAccount, 'id'>

const FIELDS = `a.id, a.account_id, a.machine_id, a.agent, a.choice, a.held, a.version, a.detected, a.connected, a.connected_at, a.checked_at, a.shown, a.shown_rev, c.last_seen_at, ${privatePersonSql('c')} as owner, c.audience
  from machines_accounts a join machines_computers c on c.id = a.machine_id and c.revoked_at is null`

const unclear = ({ choice, detected }: Row): Unnamed | null => (choice === 'off' || !detected || !isUnclear(detected) ? null : detected.method === API_KEY ? 'key' : detected.whose ?? 'account')

const nameless = (detected: Detected | null) => detected !== null && detected.method !== UNREAD && isUnclear(detected)
const lostName = ({ choice, detected }: Row) => choice === 'on' && nameless(detected)

const saying = (shown: Shown) => ({ ...shown, checkedAt: null, ...(ADDRESS_FROM[shown.agent] && { address: shown.address ?? null }) })
const same = (a: Shown | null, b: Shown, exactTime: boolean) => a !== null && (!exactTime || a.checkedAt === b.checkedAt) && isDeepStrictEqual(saying(a), saying(b))

const personOf = (row: Pick<Row, 'id'>, { fingerprint }: SignIn): string | null => fingerprint && createHash('sha256').update(`${row.id}:${fingerprint}`).digest('hex').slice(0, 32)

const connectBody = z.object({ agent: z.enum(AGENT_IDS), method: z.string().max(40), label: z.string().max(80), person: z.string().max(64).nullable() })

const stopsOnlyBuilds = (state: AgentAccountState | 'unnamed', detected: Pick<DetectedAccount, 'refused'> | null) => state === 'expired' && detected?.refused !== false

const missing = () => new HttpError(404, 'not_found', 'Nothing is here.')

async function lockMachine(tx: Tx, accountId: AccountId, machineId: MachineId) {
  const { rows } = await tx.query<{ last_seen_at: Date | null }>('select last_seen_at from machines_computers where account_id = $1 and id = $2 and revoked_at is null for no key update', [accountId, machineId])
  return rows[0] ?? null
}

const rowsOf = async (tx: Tx, machineId: MachineId) => (await tx.query<LockedRow>(`select c.shown->>'status' is not distinct from 'offline' as was_offline, ${FIELDS} where a.machine_id = $1 order by a.agent for update of a`, [machineId])).rows

const machineIdOf = (c: Context<Env>) => {
  const machineId = parseId('mach', c.req.param('id'))
  if (!machineId) throw missing()
  return machineId
}

export function createAccounts({ platform, records, requireReader, requireMachine }: PartContext) {
  const { db, clock, log } = platform

  const online = (row: Row) => freshness(row.last_seen_at, clock.now()).status === 'online'
  const stateOf = (row: Row) => unclear(row) && row.choice !== 'asks' ? 'unknown' : accountState({ online: online(row), choice: row.choice, detected: row.detected, now: clock.now() })

  function shownOf(row: Row): Shown | null {
    const facts = row.detected ?? row.connected
    if (!facts) return null
    return {
      machine: row.machine_id, agent: row.agent, method: facts.method, plan: facts.plan, label: facts.label, person: personOf(row, facts), source: sourceKey({ id: row.id, version: row.version, agent: row.agent, mark: facts.mark }), ...(facts.address !== undefined && { address: facts.address }), ...(facts.whose && { whose: facts.whose }), state: stateOf(row),
      connectedAt: row.connected_at?.toISOString() ?? null, checkedAt: row.checked_at.toISOString(), expiresAt: facts.expiresAt,
    }
  }

  async function mirror(tx: Tx, row: Row, next: Shown | null) {
    const mutationId = `machines:account:${row.id}:${randomUUID()}`
    const target = { mutationId, collection: COLLECTION, id: row.id } as const
    const [result] = await records.mutate(row.account_id, 'server:machines', [next ? { ...target, op: 'put', person: row.owner, data: next } : { ...target, op: 'delete' }], { tx })
    if (result && result.status !== 'applied' && result.status !== 'duplicate') log.warn('machines.account_mirror_refused', { machineId: row.machine_id, status: result.status })
  }

  const announce = (tx: Tx, row: Row, state: AgentAccountState | 'unnamed', key: string) =>
    platform.outbox.add(tx, ENDED_TOPIC, `${row.id}:${key}`, { account: row.id, accountId: row.account_id, machine: row.machine_id, agent: row.agent, state, ...(state === 'unnamed' && row.detected?.whose && { unnamed: row.detected.whose }), onlyBuilds: stopsOnlyBuilds(state, row.detected), at: clock.now().toISOString() })

  async function reconcile(tx: Tx, row: LockedRow, before: Detected | null = row.detected): Promise<Shown | null> {
    const next = shownOf(row)
    const was = row.shown?.state
    const state = next?.state ?? 'disconnected'
    const worse = was === 'expired' && stopsOnlyBuilds(was, before) && !stopsOnlyBuilds(state, row.detected)
    const lost = lostName(row) && !nameless(before)
    const exactTime = !online(row) || (row.was_offline && state === 'unknown')
    if (next && !worse && !lost && same(row.shown, next, exactTime)) return next
    if (row.shown || next) await mirror(tx, row, next)
    await tx.query('update machines_accounts set shown = $2, shown_rev = shown_rev + 1 where id = $1', [row.id, next && JSON.stringify(next)])
    if (was && (was !== state || worse) && was !== 'disconnected' && state !== 'ready' && state !== 'unknown') {
      await announce(tx, row, state, `${row.shown_rev + 1}`)
    }
    if (was && lost) await announce(tx, row, 'unnamed', `${row.shown_rev + 1}`)
    return next
  }

  async function connect(accountId: AccountId, machineId: MachineId, wanted: z.output<typeof connectBody>): Promise<AgentAccount> {
    return db.tx(async tx => {
      const machine = await lockMachine(tx, accountId, machineId)
      if (!machine) throw missing()
      if (freshness(machine.last_seen_at, clock.now()).status !== 'online') throw new HttpError(409, 'computer_offline', 'This computer is offline, so Legan can’t check the sign-in. Wake it or start Legan on it, then try again.')
      const row = (await rowsOf(tx, machineId)).find(r => r.agent === wanted.agent)
      if (!row?.detected || row.detected.method !== wanted.method || row.detected.label !== wanted.label || personOf(row, row.detected) !== wanted.person) {
        throw new HttpError(409, 'account_moved', 'The sign-in on this computer has changed. Check which account it is now, then try again.')
      }
      if (isUnclear(row.detected)) throw new HttpError(409, 'account_unnamed', row.detected.method === API_KEY ? usesPlanOnly(row.agent) : notOwnAccount(row.detected.whose, { agent: row.agent, computer: 'this computer', next: ', or choose another agent' }) ?? `${nameOf(row.agent)} on this computer doesn’t say which account it uses, so Legan can’t connect it. Check the sign-in there, then try again.`)
      const replaces = row.connected !== null && !sameSignIn(row.connected, row.detected)
      const change = { choice: 'on' as const, version: row.version + (replaces ? 1 : 0), connected: row.detected, connected_at: row.choice === 'on' ? row.connected_at : clock.now() }
      await tx.query('update machines_accounts set choice = $2, version = $3, connected = $4, connected_at = $5, held = false where id = $1', [row.id, change.choice, change.version, JSON.stringify(change.connected), change.connected_at])
      const next = await reconcile(tx, { ...row, ...change })
      if (!next) throw missing()
      return { id: row.id, ...next }
    })
  }

  async function disconnect(accountId: AccountId, machineId: MachineId, wanted: (row: Row) => boolean): Promise<boolean> {
    return db.tx(async tx => {
      if (!(await lockMachine(tx, accountId, machineId))) return false
      const later = await holdLater(tx, machineId)
      const row = (await rowsOf(tx, machineId)).find(wanted)
      if (!row) return false
      if (row.choice === 'off') {
        await tx.query('update machines_accounts set held = false where id = $1 and held', [row.id])
        return true
      }
      await tx.query("update machines_accounts set choice = 'off', connected_at = null where id = $1", [row.id])
      await reconcile(tx, { ...row, choice: 'off', connected_at: null })
      for (const each of later) {
        for (const one of await rowsOf(tx, each)) {
          if (one.agent !== row.agent || one.choice === 'off') continue
          await tx.query("update machines_accounts set choice = 'off', connected_at = null, held = true where id = $1", [one.id])
          await reconcile(tx, { ...one, choice: 'off', connected_at: null, held: true })
        }
      }
      return true
    })
  }

  async function sweep(): Promise<number> {
    const { rows } = await db.query<{ id: MachineId; account_id: AccountId }>(
      `select c.id, c.account_id from machines_computers c
       where c.revoked_at is null and c.last_seen_at <= $1 and (
         select true from machines_accounts a where a.machine_id = c.id and a.choice <> 'off'
           and (a.shown->>'state' is distinct from 'unknown' or (a.shown->>'checkedAt')::timestamptz is distinct from a.checked_at)
         order by a.agent limit 1
       )`,
      [new Date(clock.now().getTime() - OFFLINE_AFTER_MS)],
    )
    for (const { id, account_id } of rows) {
      await db.tx(async tx => {
        if (await lockMachine(tx, account_id, id)) for (const row of await rowsOf(tx, id)) await reconcile(tx, row)
      })
    }
    return rows.length
  }

  const part: Part = {
    async reported(tx, machine: MachineRef, report) {
      if (!report.accounts) {
        if (machine.audience && machine.audience !== 'person') {
          await tx.query(`update machines_accounts set detected = detected || '{"unreported":true}'::jsonb
            where machine_id = $1 and detected is not null and not (detected ? 'unreported')`, [machine.machineId])
        }
        return
      }
      const now = clock.now()
      const { rows: before } = await tx.query<Pick<Row, 'agent' | 'detected'>>('select agent, detected from machines_accounts where machine_id = $1', [machine.machineId])
      const found = reportedAccounts(report.agents, report.accounts.map(account => withoutUnreadAddress(account, report.version ?? null)), new Map(before.map(row => [row.agent, row.detected]))).filter(({ agent }) => report.open(agent))
      for (const detected of found) {
        await tx.query(
          `${EARLIER_ENTRIES} insert into machines_accounts (id, account_id, machine_id, agent, checked_at, choice, held)
           select $2, $3, $1, $4, $5, case when off then 'off' else 'on' end, off
           from (select coalesce((select a.choice = 'off' from earlier join machines_accounts a on a.machine_id = earlier.id and a.agent = $4 order by earlier.step limit 1), false) as off) nearest
           on conflict (machine_id, agent) do nothing`,
          [machine.machineId, newId('agac', now.getTime()), machine.accountId, detected.agent, now],
        )
      }
      for (const row of await rowsOf(tx, machine.machineId)) {
        if (!isAgent(row.agent) || !report.open(row.agent)) continue
        const detected = found.find(a => a.agent === row.agent) ?? null
        const { choice, connected } = followSignIn(row, detected)
        const connected_at = choice === 'off' ? null : row.connected_at ?? now
        await tx.query('update machines_accounts set choice = $2, connected = $3, connected_at = $4, detected = $5, checked_at = $6 where id = $1', [row.id, choice, connected && JSON.stringify(connected), connected_at, detected && JSON.stringify(detected), now])
        await reconcile(tx, { ...row, choice, connected, connected_at, detected, checked_at: now }, row.detected)
      }
    },
    async replaced(tx, before, after) {
      const own = await rowsOf(tx, after.machineId)
      for (const row of await rowsOf(tx, before.machineId)) {
        const newer = own.find(one => one.agent === row.agent)
        if (newer) {
          await tx.query('delete from machines_accounts where id = $1', [newer.id])
          if (newer.shown) await mirror(tx, newer, null)
        }
        const joined = newer ? joinedSignIn(row, newer) : { choice: row.choice, connected: row.connected, version: row.version, held: row.held }
        const connected_at = joined.choice === 'off' ? null : row.connected_at ?? newer?.connected_at ?? null
        const next = { ...row, ...joined, connected_at, machine_id: after.machineId, detected: newer?.detected ?? null, checked_at: newer?.checked_at ?? clock.now() }
        await tx.query(
          'update machines_accounts set machine_id = $2, detected = $3, checked_at = $4, choice = $5, connected = $6, connected_at = $7, version = $8, held = $9 where id = $1',
          [row.id, next.machine_id, next.detected && JSON.stringify(next.detected), next.checked_at, next.choice, next.connected && JSON.stringify(next.connected), next.connected_at, next.version, next.held],
        )
        if (newer) await sourceMoved(platform, tx, row.account_id, newer, next)
      }
      for (const row of await rowsOf(tx, after.machineId)) {
        const newer = own.find(one => one.agent === row.agent && one.id !== row.id && !one.held)
        const state = (await reconcile(tx, row))?.state
        if (newer && row.shown?.state === 'disconnected' && state && state !== 'ready' && state !== 'unknown') await announce(tx, row, state, newer.id)
      }
    },
    async changed(tx, machine, change) {
      if (change !== 'revoked') return
      const { rows } = await tx.query<Row>('delete from machines_accounts where machine_id = $1 returning *', [machine.machineId])
      for (const row of rows) if (row.shown) await mirror(tx, row, null)
    },
    async settled(tx, { machineId }, turnOn) {
      const { rows } = await tx.query<{ id: string }>(
        `${EARLIER_ENTRIES} update machines_accounts own set held = false where own.machine_id = $1 and own.held
           and not coalesce((select a.choice = 'off' from earlier join machines_accounts a on a.machine_id = earlier.id and a.agent = own.agent order by earlier.step limit 1), false) returning own.id`,
        [machineId],
      )
      if (!turnOn || !rows.length) return
      const connected_at = clock.now()
      for (const row of await rowsOf(tx, machineId)) {
        if (!rows.some(({ id }) => id === row.id)) continue
        const standing = followSignIn({ choice: 'on', connected: row.connected }, row.detected)
        await tx.query('update machines_accounts set choice = $2, connected = $3, connected_at = $4 where id = $1', [row.id, standing.choice, standing.connected && JSON.stringify(standing.connected), connected_at])
        await reconcile(tx, { ...row, ...standing, connected_at })
      }
    },
    routes(app) {
      app.post('/machines/:id/accounts', async c => {
        const { workspace: accountId, person } = await requireReader(c)
        const [asked, wanted] = [machineIdOf(c), connectBody.parse(await c.req.json())]
        const machineId = await ownComputer(db, accountId, person, asked)
        if (!machineId) throw missing()
        return c.json({ account: await connect(accountId, machineId, wanted) })
      })
      app.delete('/machines/:id/accounts/:accountId', async c => {
        const { workspace: accountId, person } = await requireReader(c)
        const id = c.req.param('accountId')
        const machineId = await ownComputer(db, accountId, person, c.req.param('id'))
        if (!machineId || !(await disconnect(accountId, machineId, row => row.id === id))) throw missing()
        return c.body(null, 204)
      })
      app.get('/runner/accounts', async c => {
        const { machineId } = await requireMachine(c)
        const { rows } = await db.query<Row>(`select ${FIELDS} where a.machine_id = $1 order by a.agent`, [machineId])
        return c.json({ accounts: rows.map(row => ({ id: row.id, ...shownOf(row) })) })
      })
      app.delete('/runner/accounts/:agent', async c => {
        const { machineId, accountId } = await requireMachine(c)
        const agent = c.req.param('agent')
        if (!(await disconnect(accountId, machineId, row => row.agent === agent))) throw missing()
        return c.body(null, 204)
      })
    },
  }

  const buildRefusalOf = (row: Row): WorkFailure | null => (unclear(row) ? 'account_unnamed' : REFUSALS[stateOf(row)])

  function refusalOf(row: Row): WorkFailure | null {
    if (unclear(row)) return 'account_unnamed'
    const state = stateOf(row)
    return state === 'unknown' || stopsOnlyBuilds(state, row.detected) ? null : REFUSALS[state]
  }

  return {
    part,
    sweep,
    async list(q: Queryable, owner: AccountId, machineId: MachineId | null = null): Promise<SignInNow[]> {
      const { rows } = await q.query<Row>(`select ${FIELDS} where a.account_id = $1 and ($2::text is null or a.machine_id = $2) order by a.id`, [owner, machineId])
      return rows.flatMap(row => {
        const facts = row.connected ?? row.detected
        return facts ? [{ id: row.id, machine: row.machine_id, agent: row.agent, version: row.version, mark: facts.mark, label: facts.label, ...currentCredential(row), on: row.choice === 'on', expects: expectsOf(facts), elsewhere: elsewhereOf(row), refusal: refusalOf(row), unnamed: unclear(row), ...(lostName(row) && { lostName: true as const }), buildRefusal: buildRefusalOf(row) ?? (facts.method === OWN_PROVIDER ? 'account_signed_out' : null) }] : []
      })
    },
    async now(tx: Tx, owner: AccountId, id: string, source?: string | null): Promise<AccountNow | null> {
      const { rows } = await tx.query<Row>(`select ${FIELDS} where a.id = $1 and a.account_id = $2`, [id, owner])
      const row = rows[0]
      const facts = row?.connected ?? row?.detected
      if (!row || !facts) return null
      const [state, unnamed] = [stateOf(row), unclear(row)]
      const changed = source && !holds({ id, version: row.version, mark: facts.mark, agent: row.agent }, source)
      return { machine: row.machine_id, owner: row.owner, agent: row.agent, method: facts.method, ...currentCredential(row), plan: facts.method === UNREAD ? null : PLAN_SIGN_INS.has(facts.method), fingerprint: facts.fingerprint, state: changed ? 'changed' : state, refusal: changed ? 'account_changed' : buildRefusalOf(row), expiresAt: row.detected?.expiresAt ?? null, ...(unnamed && { unnamed }), ...(lostName(row) && { lostName: true }) }
    },
  }
}
