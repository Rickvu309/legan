import { createHash, randomBytes, randomInt } from 'node:crypto'
import { HttpError, newId, parseId, retryLocks, type AccountId, type MachineId, type Platform, type Queryable, type Tx } from '../../platform/index.ts'
import days from './days.json' with { type: 'json' }
import type { ComputerAudienceFacts, WorkBlock } from '../../../../shared/index.ts'
import { audienceFactsSql, detailsBelongTo, mayUseComputerSql, type ComputerReader, type ManageAction } from './audience.ts'
import { presentEntry } from './entries.ts'
import { freshness, OFFLINE_AFTER_MS } from './freshness.ts'
import { installCommands, isBehind, type InstallCommands } from './install.ts'
import { COMPUTER_COLUMNS, isInstalled, shownComputer, type ComputerAgent, type ComputerRow, type Mirror, type Shown } from './mirror.ts'
import { holdLater, type AudienceHandler, type ChangeHandler, type JoiningHandler, type MachineRef, type Part } from './parts.ts'
import type { Report } from './poll.ts'
import { AUDIENCE_COLUMNS, checkShareTeam, checkManagement, collaborationSql, gone, managedColumns, privatePersonSql, sharingRequest, staysShared, type AudienceChange, type AudienceRow, type PageRow } from './management.ts'

const CODE_ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ'
const CODE_LENGTH = 8
const CODE_TTL_MS = 10 * 60_000
const PAIR_FAILURE_LIMIT = 10
const PAIR_FAILURE_WINDOW_MS = days.pairingFailureMinutes * 60_000
const AT_ONCE = 2
const PAIR_ATTEMPTS = 3
const TOKEN_PREFIX = 'lgn_'

export type Computer = Shown & { id: MachineId; owner: AccountId; audience?: ComputerAudienceFacts; sharedLinux?: boolean | null; missing?: ComputerAgent[]; planPerson?: AccountId | null; management?: PageRow }

export type PairingCode = { code: string; expiresAt: string; commands: InstallCommands }

export type PairInput = { code: string; name: string; os: string; previousToken?: string | undefined }

type EarlierRow = { id: MachineId; name: string; account_id: AccountId; owner: AccountId; audience: Scope; revoked: boolean; replaced_by: MachineId | null }

const EARLIER = 'id, name, account_id, coalesce(owner_id, account_id) as owner, audience, revoked_at is not null as revoked, replaced_by'
const ONE_ACCOUNT = "select pg_advisory_xact_lock(hashtextextended('machines:pair:' || $1, 0))"
const BOTH_ACCOUNTS = `select pg_advisory_xact_lock(key) from (
  select distinct hashtextextended('machines:pair:' || account_id, 0) as key from (
    select account_id from machines_pairing_codes where code_hash = $1 union all select account_id from machines_computers where token_hash = $2) named
  order by key) ordered`
const ALL_ENTRIES = `with linked as (select id, replaced_by from machines_computers where token_hash = $1)
  select 1 from machines_computers where id in (
    select id from linked union select replaced_by from linked
    union select c.id from machines_computers c join linked l on c.replaced_by in (l.id, l.replaced_by))
  order by revoked_at is null, id for no key update`

type ListedRow = ComputerRow & AudienceRow & { id: MachineId; audience_facts?: ComputerAudienceFacts }
type Claim = { owner: AccountId; planPerson: AccountId | null; audience: ComputerAudienceFacts; open: boolean; os: string; commands: boolean | null; runnerVersion: string | null; sharedLinux: boolean | null; agents: ComputerAgent[] }
type Scope = ComputerAudienceFacts['kind']

const sha256 = (value: string): string => createHash('sha256').update(value).digest('hex')

function normalizeCode(value: string): string {
  return value.toUpperCase().replaceAll(/[\s-]/g, '')
}

function newCode(): string {
  let code = ''
  for (let i = 0; i < CODE_LENGTH; i++) code += CODE_ALPHABET[randomInt(CODE_ALPHABET.length)]
  return code
}

const newerNotTaken = ({ version, notTaken }: Report): string | null => version && notTaken && isBehind(version, notTaken.version) ? JSON.stringify(notTaken) : null

const newToken = (): string => TOKEN_PREFIX + randomBytes(32).toString('base64url')
export const isToken = (value: string): boolean => value.startsWith(TOKEN_PREFIX) && /^[\w-]{43}$/.test(value.slice(TOKEN_PREFIX.length))

export type Store = {
  createPairingCode(accountId: AccountId, owner?: AccountId): Promise<PairingCode>
  forgetPairFailures(): Promise<void>
  pair(client: string, input: PairInput, onRevoked: (machineId: MachineId) => void): Promise<{ token: string; machineId: MachineId; sameAccount: boolean }>
  byToken(token: string): Promise<{ machineId: MachineId; accountId: AccountId; owner: AccountId; name: string; os: string; stored: string[]; shared: boolean } | null>
  heartbeat(machineId: MachineId, report: Report): Promise<Scope | null>
  list(accountId: AccountId, q?: Queryable): Promise<Computer[]>
  listFor(accountId: AccountId, person: AccountId, managing?: boolean): Promise<Computer[]>
<<<<<<< HEAD
  affectedAudiences(tx: Tx, accountId: AccountId, machine: MachineId | null, teams: readonly string[]): Promise<{ id: MachineId; owner: AccountId; audience: ComputerAudienceFacts }[]>
=======
  affectedAudiences(tx: Tx, accountId: AccountId, machines: readonly MachineId[], teams: readonly string[], hold?: boolean): Promise<{ id: MachineId; owner: AccountId; audience: ComputerAudienceFacts }[]>
>>>>>>> origin/leg-1132-manage-computers
  setAudience(accountId: AccountId, machineId: MachineId, audience: Scope, team: string | null): Promise<boolean>
  changeAudience(accountId: AccountId, machineId: MachineId, person: AccountId, change: AudienceChange): Promise<void>
  get(accountId: AccountId, machineId: MachineId, q?: Queryable): Promise<Computer | null>
  revoke(accountId: AccountId, machineId: MachineId, onRevoked: () => void, person?: AccountId): Promise<{ pairedAgain: boolean } | null>
  differs(accountId: AccountId, machineId: MachineId, earlier: string): Promise<boolean>
  joins(accountId: AccountId, machineId: MachineId, earlier: string, onRevoked: (machineId: MachineId) => void): Promise<'joined' | 'busy' | 'gone'>
  setPaused(accountId: AccountId, machineId: MachineId, paused: boolean, person?: AccountId): Promise<Computer | null>
  askToLook(accountId: AccountId, machineId: MachineId): Promise<boolean>
  setAtOnce(accountId: AccountId, machineId: MachineId, atOnce: number, person: AccountId): Promise<Computer | null>
  mayClaim(tx: Tx, machineId: MachineId): Promise<Claim | null>
  hold(tx: Tx, accountId: AccountId, person: AccountId | 'account', ids: readonly string[] | null, hub?: MachineId | null): Promise<Computer[]>
  drop(tx: Tx, machine: MachineRef, onRevoked: () => void): Promise<void>
  revokedAmong(machineIds: MachineId[]): Promise<MachineId[]>
}

export async function computerOwner(q: Queryable, accountId: AccountId, machineId: MachineId): Promise<AccountId> {
  const { rows } = await q.query<{ owner: AccountId }>(`select ${privatePersonSql('c')} as owner from machines_computers c where account_id = $1 and id = $2`, [accountId, machineId])
  if (!rows[0]) throw new Error('The computer needs an owner.')
  return rows[0].owner
}

export async function ownComputer(q: Queryable, accountId: AccountId, person: AccountId, asked: string, linked = false): Promise<MachineId | null> {
  const { rows } = await q.query<{ id: MachineId }>(`select id from machines_computers c where account_id = $1 and ${privatePersonSql('c')} = $2 and id = $3 and (not $4 or revoked_at is null)`, [accountId, person, parseId('mach', asked), linked])
  return rows[0]?.id ?? null
}

export async function usableComputer(q: Queryable, accountId: AccountId, person: AccountId, asked: string): Promise<MachineId | null> {
  const { rows } = await q.query<{ id: MachineId }>(
    `select id from machines_computers c where account_id = $1 and id = $2 and revoked_at is null and ${mayUseComputerSql('c', '$3')}`,
    [accountId, parseId('mach', asked), person],
  )
  return rows[0]?.id ?? null
}

export const sameOwner = (one: string, other: string): string => `${privatePersonSql(one)} = ${privatePersonSql(other)}`

export const REVOKED_CHANNEL: string = 'machines_revoked'
export const LOOK: string = 'look:'
export const CHECK: string = 'check:'

async function laterThan(tx: Tx, earlier: MachineId, pairedBefore: Date | null = null): Promise<MachineId[]> {
  const { rows } = await tx.query<{ id: MachineId }>('select id from machines_computers where same_as = $1 and revoked_at is null and ($2::timestamptz is null or created_at <= $2) order by id for no key update', [earlier, pairedBefore])
  return rows.map(({ id }) => id)
}

export function createStore(platform: Platform, mirror: Mirror, lockPlan: (tx: Tx, machineId: MachineId) => Promise<void>, changed: ChangeHandler, reported: NonNullable<Part['reported']>, takeOver: NonNullable<Part['replaced']>, comeBack: NonNullable<Part['returned']>, settled: NonNullable<Part['settled']>, joining: JoiningHandler, audienceMoved: (tx: Tx, workspace: AccountId) => Promise<void>, mayShare: (tx: Tx, workspace: AccountId, computer: Computer) => Promise<WorkBlock | null>, announceAudience: AudienceHandler, access: {
  lock(tx: Tx, workspace: AccountId): Promise<unknown>
  role(tx: Tx, workspace: AccountId, person: AccountId): Promise<ComputerReader['role']>
  team(tx: Tx, workspace: AccountId, team: string): Promise<Record<string, unknown> | null>
}): Store {
  const { db, clock } = platform

  const toComputer = (row: ListedRow): Computer => {
    const { id, owner, audience_facts: audience } = row
    const missing = row.agents.filter(agent => !isInstalled(agent))
    const computer: Computer = { id, owner, ...shownComputer(row, clock.now(), platform.config.siteOrigin), ...(missing.length > 0 && { missing }) }
    if (audience) Object.defineProperty(computer, 'audience', { value: audience })
    if (row.shared_linux !== undefined) Object.defineProperty(computer, 'sharedLinux', { value: row.shared_linux })
    if (row.plan_person_id) Object.defineProperty(computer, 'planPerson', { value: row.plan_person_id })
    if ('reader_role' in row) Object.defineProperty(computer, 'management', { value: row })
    return computer
  }

  const COLUMNS = `id, coalesce(owner_id, account_id) as owner, ${COMPUTER_COLUMNS}`
  const WITH_AUDIENCE = `${COLUMNS}, ${audienceFactsSql('c', '$1')}, ${AUDIENCE_COLUMNS}`

  async function requireManagement(tx: Tx, workspace: AccountId, row: AudienceRow, person: AccountId, action: ManageAction) {
    const role = await access.role(tx, workspace, person)
    checkManagement(row, { person, role }, action)
    return role
  }

  async function forControl(tx: Tx, accountId: AccountId, id: MachineId, person: AccountId | undefined, action: ManageAction) {
    const { rows: [row] } = await tx.query<ListedRow>(
      `select ${COLUMNS}, ${AUDIENCE_COLUMNS} from machines_computers where account_id = $1 and id = $2 and revoked_at is null for no key update`,
      [accountId, id],
    )
    if (row && person) await requireManagement(tx, accountId, row, person, action)
    return row
  }

  async function qualifies(tx: Tx, accountId: AccountId, row: ListedRow) {
    const blocked = await mayShare(tx, accountId, toComputer(row))
    if (blocked) throw new HttpError(422, blocked.reason, blocked.text)
  }

  async function updateAudience(tx: Tx, accountId: AccountId, machineId: MachineId, audience: Scope, team: string | null) {
    const { rows: [before] } = await tx.query<{ audience: Scope; changed: boolean }>(
      `update machines_computers c set audience = $3, audience_team = $4, audience_request = null
       from (select id, audience, (audience, audience_team) is distinct from ($3, $4) as changed
         from machines_computers where account_id = $1 and id = $2 and revoked_at is null
           and ((audience, audience_team) is distinct from ($3, $4) or audience_request is not null) for no key update) was
       where c.id = was.id returning was.audience, was.changed`, [accountId, machineId, audience, team],
    )
    if (!before) return false
    await mirror.reconcile(tx, machineId, true)
    await audienceMoved(tx, accountId)
    if (before.changed) await announceAudience(tx, accountId, machineId, audience)
    return true
  }

  async function settle(tx: Tx, machineId: MachineId, turnOn: boolean) {
    const { rows } = await tx.query<{ id: MachineId; name: string; account_id: AccountId }>('update machines_computers set same_as = null where id = $1 returning id, name, account_id', [machineId])
    for (const { id, name, account_id: accountId } of rows) await settled(tx, { accountId, machineId: id, name }, turnOn)
    await mirror.reconcile(tx, machineId)
    if (!turnOn) return
    const { rows: later } = await tx.query<{ id: MachineId; name: string; account_id: AccountId }>('select id, name, account_id from machines_computers where id = any($1) order by id', [await holdLater(tx, machineId)])
    for (const { id, name, account_id: accountId } of later) {
      await settled(tx, { accountId, machineId: id, name }, true)
      await mirror.reconcile(tx, id)
    }
  }

  async function settleLater(tx: Tx, later: readonly MachineId[], turnOn: boolean) {
    for (const id of later) await settle(tx, id, turnOn)
  }

  async function sameNamed(tx: Tx, accountId: AccountId, machineId: MachineId, name: string): Promise<MachineId | null> {
    const { rows } = await tx.query<{ id: MachineId }>(
      `select id from machines_computers
       where account_id = $1 and coalesce(plan_person_id, owner_id, account_id) = $1 and id <> $2 and normalize(name) = normalize($3) and revoked_at is null and last_seen_at is not null
       order by last_seen_at > $4, last_seen_at desc, id desc limit 1 for no key update`,
      [accountId, machineId, name, new Date(clock.now().getTime() - OFFLINE_AFTER_MS)],
    )
    return rows[0]?.id ?? null
  }

  async function drop(tx: Tx, machine: MachineRef, onRevoked: () => void) {
    await tx.query('update machines_computers set revoked_at = $2, same_as = null where id = $1', [machine.machineId, clock.now()])
    await holdLater(tx, machine.machineId)
    await changed(tx, machine, 'revoked')
    await mirror.reconcile(tx, machine.machineId)
    await settleLater(tx, await laterThan(tx, machine.machineId), false)
    await tx.query('select pg_notify($1, $2)', [REVOKED_CHANNEL, machine.machineId])
    tx.afterCommit(onRevoked)
  }

  return {
    drop,

    async createPairingCode(accountId: AccountId, owner = accountId): Promise<PairingCode> {
      const now = clock.now()
      const expiresAt = new Date(now.getTime() + CODE_TTL_MS)
      await db.query('delete from machines_pairing_codes where account_id = $1 and (expires_at <= $2 or used_at is not null)', [accountId, now])
      for (;;) {
        const code = newCode()
        const { rowCount } = await db.query(
          'insert into machines_pairing_codes (code_hash, account_id, owner_id, created_at, expires_at) values ($1, $2, $3, $4, $5) on conflict do nothing',
          [sha256(code), accountId, owner, now, expiresAt],
        )
        if (rowCount === 1) return { code, expiresAt: expiresAt.toISOString(), commands: installCommands(platform.config.siteOrigin, code) }
      }
    },

    async forgetPairFailures(): Promise<void> {
      await db.query('delete from machines_pair_failures where failed_at <= $1', [new Date(clock.now().getTime() - PAIR_FAILURE_WINDOW_MS)])
    },

    async pair(client: string, input: PairInput, onRevoked: (machineId: MachineId) => void): Promise<{ token: string; machineId: MachineId; sameAccount: boolean }> {
      const now = clock.now()
      const since = new Date(now.getTime() - PAIR_FAILURE_WINDOW_MS)
      const { rows } = await db.query<{ n: number }>('select count(*)::int as n from machines_pair_failures where client = $1 and failed_at > $2', [client, since])
      if ((rows[0]?.n ?? 0) >= PAIR_FAILURE_LIMIT) {
        throw new HttpError(429, 'too_many_tries', 'Too many wrong pairing codes from this address. Wait ten minutes, then try again with a new code.')
      }
      const token = newToken()
      const machineId = newId('mach', now.getTime())
      const paired = await retryLocks(PAIR_ATTEMPTS, () => db.tx(async tx => {
        const [given, previous] = [sha256(normalizeCode(input.code)), input.previousToken ? sha256(input.previousToken) : null]
        await tx.query(BOTH_ACCOUNTS, [given, previous])
        if (previous) await tx.query(ALL_ENTRIES, [previous])
        const used = await tx.query<{ account_id: AccountId; owner: AccountId }>(
          'update machines_pairing_codes set used_at = $2 where code_hash = $1 and used_at is null and expires_at > $2 returning account_id, coalesce(owner_id, account_id) as owner',
          [given, now],
        )
        const code = used.rows[0]
        if (!code) return null
        const { account_id: accountId, owner } = code
        await tx.query(
          'insert into machines_computers (id, account_id, owner_id, name, os, token_hash, created_at) values ($1, $2, $3, $4, $5, $6, $7)',
          [machineId, accountId, owner, input.name, input.os, sha256(token), now],
        )
        const linked = previous && (await tx.query<EarlierRow>(
          `select ${EARLIER} from machines_computers where token_hash = $1 for no key update`,
          [previous],
        )).rows[0]
        const sameAccount = !!linked && linked.account_id === accountId && linked.owner === owner
        const neverReported = async (id: MachineId) => (await tx.query<EarlierRow>(
          `select ${EARLIER} from machines_computers
           where id = $1 and account_id = $2 and coalesce(owner_id, account_id) = $3 and last_seen_at is null for no key update`,
          [id, accountId, owner],
        )).rows[0]
        const earlier = linked && linked.revoked && sameAccount && linked.replaced_by ? await neverReported(linked.replaced_by) : linked
        if (earlier) {
          const before = { accountId: earlier.account_id, machineId: earlier.id, name: earlier.name }
          if (!earlier.revoked) await holdLater(tx, before.machineId)
          if (sameAccount) {
<<<<<<< HEAD
            await tx.query(
              `update machines_computers entry set audience = was.audience, audience_team = was.audience_team, plan_person_id = was.plan_person_id,
                 paused_at = case when $3 then entry.paused_at else was.paused_at end,
                 at_once = case when $3 then entry.at_once else was.at_once end,
                 same_as = case when $3 then entry.same_as else was.same_as end
               from machines_computers was where entry.id = $2 and was.id = $1`,
              [before.machineId, machineId, earlier.revoked],
            )
            await (earlier.revoked ? comeBack : takeOver)(tx, before, { accountId, machineId, name: input.name })
=======
            const next = { accountId, machineId, name: input.name }
            if (!earlier.revoked) {
              await tx.query(
                `update machines_computers entry set audience = was.audience, audience_team = was.audience_team, plan_person_id = was.plan_person_id,
                   audience_request = was.audience_request, audience_requested_at = was.audience_requested_at,
                   paused_at = was.paused_at, at_once = was.at_once, same_as = was.same_as
                 from machines_computers was where entry.id = $2 and was.id = $1`,
                [before.machineId, machineId],
              )
              await takeOver(tx, before, next)
            } else if (earlier.audience === 'person') await comeBack(tx, before, next)
>>>>>>> origin/leg-1132-manage-computers
            await tx.query('update machines_computers set replaced_by = $2 where account_id = $3 and (id = $1 or replaced_by = $1)', [before.machineId, machineId, accountId])
            if (!earlier.revoked) await settleLater(tx, await laterThan(tx, before.machineId), true)
          }
          if (!earlier.revoked) await drop(tx, before, () => onRevoked(before.machineId))
        }
        const same = linked || owner !== accountId ? null : await sameNamed(tx, accountId, machineId, input.name)
        if (same) await tx.query('update machines_computers set same_as = $2 where id = $1', [machineId, same])
        await mirror.reconcile(tx, machineId)
        return { sameAccount }
      }), () => new HttpError(503, 'pairing_busy', 'Something else changed at the same time. Run the same command again.'))
      if (!paired) {
        await db.query('insert into machines_pair_failures (client, failed_at) values ($1, $2)', [client, now])
        throw new HttpError(400, 'pairing_code_invalid', 'That pairing code is not valid. It may be mistyped, used already, or older than 10 minutes.')
      }
      return { token, machineId, ...paired }
    },

    async byToken(token) {
      const { rows } = await db.query<{ id: MachineId; account_id: AccountId; owner: AccountId; name: string; os: string; stored: string[]; shared: boolean }>(
        `select id, account_id, coalesce(owner_id, account_id) as owner, name, os, audience <> 'person' as shared,
           array(select agent from machines_accounts where machine_id = c.id union select agent from machines_sources where machine_id = c.id and gone_at is null) as stored
         from machines_computers c where token_hash = $1 and revoked_at is null`,
        [sha256(token)],
      )
      const row = rows[0]
      return row ? { machineId: row.id, accountId: row.account_id, owner: row.owner, name: row.name, os: row.os, stored: row.stored, shared: row.shared } : null
    },

    async heartbeat(machineId: MachineId, report: Report): Promise<Scope | null> {
      return db.tx(async tx => {
        const { rows } = await tx.query<{ account_id: AccountId; name: string; seen_before: Date | null; planned: boolean; audience: Scope }>(
          `update machines_computers set last_seen_at = $2, agents = $3, runner_version = $4, repos = $5, proxy = $6, commands = $7, github = $8, looked_at = case when looked_mark = $10 then looked_at else $9 end, looked_mark = $10, not_taken = $11, shared_linux = $12
           from (select id as entry, last_seen_at as seen_before from machines_computers where id = $1 for no key update) was
           where id = entry and revoked_at is null returning account_id, name, audience, seen_before,
             exists (select 1 from machines_hub_plans p where p.account_id = machines_computers.account_id and p.person = coalesce(owner_id, machines_computers.account_id)) as planned`,
          [machineId, clock.now(), JSON.stringify([...report.agents, ...report.missing ?? []]), report.version ?? null, report.repos && JSON.stringify(report.repos), report.proxy && JSON.stringify(report.proxy), report.commands, report.github && JSON.stringify(report.github), report.looked && new Date(clock.now().getTime() - report.looked.agoMs), report.looked?.mark ?? null, newerNotTaken(report), report.sharedLinux ?? null],
        )
        const row = rows[0]
        if (!row) return null
        await holdLater(tx, machineId)
        const later = await laterThan(tx, machineId, new Date(clock.now().getTime() - OFFLINE_AFTER_MS))
        if (row.planned || later.length) await lockPlan(tx, machineId)
        await settleLater(tx, later, true)
        await reported(tx, { accountId: row.account_id, machineId, name: row.name, planned: row.planned, audience: row.audience }, report, row.seen_before)
        await mirror.reconcile(tx, machineId)
        return row.audience
      })
    },

    async list(accountId: AccountId, q: Queryable = db): Promise<Computer[]> {
      const { rows } = await q.query<ListedRow>(
        `select ${WITH_AUDIENCE} from machines_computers c where account_id = $1 and revoked_at is null order by created_at, id`,
        [accountId],
      )
      return rows.map(toComputer)
    },

    async listFor(accountId, person, managing = false) {
      const { rows } = await db.query<ListedRow>(
        `select ${COLUMNS}, ${audienceFactsSql('c', '$1')}, ${managing ? managedColumns('$1', '$2', collaborationSql('$1')) : AUDIENCE_COLUMNS}
         from machines_computers c where account_id = $1 and revoked_at is null
         and (${managing ? `coalesce(owner_id, account_id) = $2
           or ((c.audience <> 'person' or c.audience_request is not null) and (select identity_member_role($1, $2)) in ('Owner', 'Admin')) or ` : ''}${mayUseComputerSql('c', '$2')})
         order by created_at, id`,
        [accountId, person],
      )
      return rows.map(toComputer)
    },

<<<<<<< HEAD
    async affectedAudiences(tx, accountId, machine, teams) {
      const { rows } = await tx.query<{ id: MachineId; owner: AccountId; audience_facts: ComputerAudienceFacts }>(
        `select id, coalesce(owner_id, account_id) as owner, ${audienceFactsSql('c', '$1')}
         from machines_computers c where account_id = $1 and revoked_at is null
           and (id = $2 or (audience = 'team' and audience_team = any($3)))`, [accountId, machine, teams],
=======
    async affectedAudiences(tx, accountId, machines, teams, hold = false) {
      const { rows } = await tx.query<{ id: MachineId; owner: AccountId; audience_facts: ComputerAudienceFacts }>(
        `select id, coalesce(owner_id, account_id) as owner, ${audienceFactsSql('c', '$1')}
         from machines_computers c where account_id = $1 and revoked_at is null
           and (id = any($2) or (audience = 'team' and audience_team = any($3)))
         ${hold ? 'order by id for share' : ''}`, [accountId, machines, teams],
>>>>>>> origin/leg-1132-manage-computers
      )
      return rows.map(({ audience_facts: audience, ...row }) => ({ ...row, audience }))
    },

    async setAudience(accountId, machineId, audience, team) {
      return db.tx(async tx => {
        const row = await forControl(tx, accountId, machineId, undefined, 'share')
        if (!row) return false
        if (audience === 'person' && row.plan_person_id) throw staysShared()
        if (audience !== 'person' && (audience !== 'team' || team !== null)) await qualifies(tx, accountId, row)
        return updateAudience(tx, accountId, machineId, audience, team)
      })
    },

    async changeAudience(accountId, machineId, person, asked) {
      await retryLocks(PAIR_ATTEMPTS, () => db.tx(async tx => {
        const row = await forControl(tx, accountId, machineId, undefined, 'share')
        if (!row) throw gone()
        const role = await requireManagement(tx, accountId, row, person, 'yes' in asked ? 'answer' : 'share')
        if ('yes' in asked) {
          const request = sharingRequest(row)
          if (!request || request.requestedAt !== asked.requestedAt) throw new HttpError(409, 'sharing_request_changed', 'The sharing request changed. Read it again before answering.')
          if (!asked.yes) return updateAudience(tx, accountId, machineId, 'person', null)
          const connector = await access.role(tx, accountId, row.owner)
          if (connector !== 'Member' && connector !== 'Admin' && connector !== 'Owner') throw gone()
          await access.lock(tx, accountId)
<<<<<<< HEAD
          if (request.team !== null) checkShareTeam(accountId, await access.team(tx, accountId, request.team), row.owner)
=======
          if (request.team !== null) checkShareTeam(accountId, await access.team(tx, accountId, request.team), row.owner, true)
>>>>>>> origin/leg-1132-manage-computers
          await qualifies(tx, accountId, row)
          return updateAudience(tx, accountId, machineId, request.kind, request.team)
        }
        if (asked.kind === 'person') {
          if (row.plan_person_id) throw staysShared()
          if (!detailsBelongTo({ owner: row.owner, planPerson: row.plan_person_id }, person)) throw gone()
          return updateAudience(tx, accountId, machineId, 'person', null)
        }
        if (role === 'Member' && row.audience !== 'person') {
          throw new HttpError(403, 'computer_sharing_managed', 'The Owner or an Admin can change who this computer is shared with.')
        }
        await access.lock(tx, accountId)
        if (asked.team !== null) checkShareTeam(accountId, await access.team(tx, accountId, asked.team), role === 'Member' ? person : null)
        await qualifies(tx, accountId, row)
        if (role !== 'Member') return updateAudience(tx, accountId, machineId, asked.kind, asked.team)
        const after = (row.audience_requested_at?.getTime() ?? 0) + 1
        await tx.query('update machines_computers set audience_request = $2, audience_requested_at = $3 where id = $1',
          [machineId, asked.team ?? '', new Date(Math.max(clock.now().getTime(), after))])
        await mirror.reconcile(tx, machineId, true)
        await audienceMoved(tx, accountId)
        return true
      }), () => new HttpError(503, 'computer_busy', 'Something else changed at the same time. Try again.'))
    },

    async get(accountId: AccountId, machineId: MachineId, q: Queryable = db): Promise<Computer | null> {
      const { rows } = await q.query<ListedRow>(
        `select ${WITH_AUDIENCE} from machines_computers c where account_id = $1 and id = $2 and revoked_at is null`,
        [accountId, machineId],
      )
      return rows[0] ? toComputer(rows[0]) : null
    },

    async revoke(accountId, machineId, onRevoked, person) {
      return db.tx(async tx => {
        const { rows } = await tx.query<AudienceRow & { revoked_at: Date | null; name: string }>(
          `select revoked_at, name, coalesce(owner_id, account_id) as owner, ${AUDIENCE_COLUMNS} from machines_computers where account_id = $1 and id = $2 for no key update`,
          [accountId, machineId],
        )
        const row = rows[0]
        if (!row) return null
        if (person) await requireManagement(tx, accountId, row, person, 'remove')
        if (person && row.revoked_at && row.owner !== person) return null
        if (row.revoked_at) return { pairedAgain: (await presentEntry(tx, accountId, row.owner, machineId, '', false)) !== null }
        await drop(tx, { accountId, machineId, name: row.name, audience: row.audience }, onRevoked)
        return { pairedAgain: false }
      })
    },

    async differs(accountId: AccountId, machineId: MachineId, earlier: string): Promise<boolean> {
      return db.tx(async tx => {
        const { rowCount } = await tx.query(`select 1 from machines_computers c
          where c.account_id = $1 and coalesce(c.owner_id, c.account_id) = $1 and c.id = $2 and c.same_as = $3 and c.revoked_at is null
          and exists (select 1 from machines_computers e where e.account_id = $1 and coalesce(e.owner_id, e.account_id) = $1 and e.id = $3 and e.revoked_at is null)
          for no key update`, [accountId, machineId, earlier])
        if (!rowCount) return false
        await holdLater(tx, machineId)
        await settle(tx, machineId, true)
        return true
      })
    },

    async joins(accountId: AccountId, machineId: MachineId, earlier: string, onRevoked: (machineId: MachineId) => void) {
      return db.tx(async tx => {
        await tx.query(ONE_ACCOUNT, [accountId])
        const { rows } = await tx.query<{ id: MachineId; name: string; same_as: MachineId | null; last_seen_at: Date | null } & Pick<AudienceRow, 'audience' | 'audience_team' | 'audience_request' | 'audience_requested_at'>>(
          'select id, name, same_as, last_seen_at, audience, audience_team, audience_request, audience_requested_at from machines_computers where account_id = $1 and coalesce(owner_id, account_id) = $1 and revoked_at is null order by id for no key update',
          [accountId],
        )
        const now = rows.find(row => row.id === machineId)
        const was = rows.find(row => row.id === earlier)
        if (!now || !was || now.same_as !== was.id || freshness(was.last_seen_at, clock.now()).status === 'online') return 'gone'
        const { rows: twice } = await tx.query<{ id: string; kept: string }>(
          `select n.id, o.id as kept from machines_accounts n join machines_accounts o on o.agent = n.agent where n.machine_id = $1 and o.machine_id = $2
           union all select n.id, o.id from machines_sources n join machines_sources o on o.local_id = n.local_id where n.machine_id = $1 and o.machine_id = $2`,
          [machineId, was.id],
        )
        const { busy } = await joining(tx, { accountId, from: was.id, to: machineId, kept: new Map(twice.map(({ id, kept }) => [id, kept])) })
        if (busy) return 'busy'
        const before = { accountId, machineId: was.id, name: was.name }
        await takeOver(tx, before, { accountId, machineId, name: now.name })
        await tx.query(
          `update machines_computers entry set paused_at = coalesce(entry.paused_at, was.paused_at), at_once = case when entry.at_once = $3 then was.at_once else entry.at_once end, same_as = was.same_as,
<<<<<<< HEAD
             audience = was.audience, audience_team = was.audience_team, plan_person_id = was.plan_person_id
=======
             audience = was.audience, audience_team = was.audience_team, plan_person_id = was.plan_person_id,
             audience_request = was.audience_request, audience_requested_at = was.audience_requested_at
>>>>>>> origin/leg-1132-manage-computers
           from machines_computers was where entry.id = $2 and was.id = $1`,
          [was.id, machineId, AT_ONCE],
        )
        if (!was.same_as) await settled(tx, { accountId, machineId, name: now.name }, false)
        await tx.query('update machines_computers set replaced_by = $2 where account_id = $3 and (id = $1 or replaced_by = $1)', [was.id, machineId, accountId])
        await drop(tx, before, () => onRevoked(was.id))
        const audienceChanged = now.audience !== was.audience || now.audience_team !== was.audience_team ||
          now.audience_request !== was.audience_request || now.audience_requested_at?.getTime() !== was.audience_requested_at?.getTime()
        await mirror.reconcile(tx, machineId, audienceChanged)
        if (audienceChanged) await audienceMoved(tx, accountId)
        return 'joined'
      })
    },

    async setPaused(accountId, machineId, paused, person) {
      return db.tx(async tx => {
        const row = await forControl(tx, accountId, machineId, person, 'pause')
        if (!row || (row.paused_at !== null) === paused) return row ? toComputer(row) : null
        await holdLater(tx, machineId)
        const next = { ...row, paused_at: paused ? clock.now() : null }
        await tx.query('update machines_computers set paused_at = $2 where id = $1', [machineId, next.paused_at])
        await changed(tx, { accountId, machineId, name: row.name }, paused ? 'paused' : 'resumed')
        await mirror.reconcile(tx, machineId)
        return toComputer(next)
      })
    },

    async askToLook(accountId: AccountId, machineId: MachineId): Promise<boolean> {
      const { rowCount } = await db.query(
        'select pg_notify($3, $4 || id) from machines_computers where account_id = $1 and id = $2 and revoked_at is null',
        [accountId, machineId, REVOKED_CHANNEL, LOOK],
      )
      return rowCount === 1
    },

    async setAtOnce(accountId, machineId, atOnce, person) {
      return db.tx(async tx => {
        const { rows: [row] } = await tx.query<ListedRow & Pick<PageRow, 'reader_role'>>(
          `select ${COLUMNS}, ${AUDIENCE_COLUMNS}, identity_member_role($1, $3) as reader_role
           from machines_computers where account_id = $1 and id = $2 and revoked_at is null for no key update`,
          [accountId, machineId, person],
        )
        if (!row) return null
        if (row.audience === 'person') checkManagement(row, { person, role: row.reader_role }, 'limit')
        else await requireManagement(tx, accountId, row, person, 'limit')
        await tx.query('update machines_computers set at_once = $2 where id = $1', [machineId, atOnce])
        await holdLater(tx, machineId)
        await changed(tx, { accountId, machineId, name: row.name }, 'limit')
        await mirror.reconcile(tx, machineId)
        return toComputer({ ...row, at_once: atOnce })
      })
    },

    async mayClaim(tx: Tx, machineId: MachineId): Promise<Claim | null> {
      const { rows } = await tx.query<Omit<Claim, 'audience'> & { audience_facts: ComputerAudienceFacts }>(
        `select coalesce(owner_id, account_id) as owner, plan_person_id as "planPerson", paused_at is null as open, os, commands, agents, runner_version as "runnerVersion", shared_linux as "sharedLinux", ${audienceFactsSql('c')}
         from machines_computers c where id = $1 and revoked_at is null for share`,
        [machineId],
      )
      const found = rows[0]
      if (!found) return null
      const { audience_facts: audience, ...claim } = found
      return { ...claim, audience }
    },

    async hold(tx: Tx, accountId: AccountId, person: AccountId | 'account', ids: readonly string[] | null, hub: MachineId | null = null): Promise<Computer[]> {
      const { rows } = await tx.query<ListedRow>(
        `select ${WITH_AUDIENCE} from machines_computers c where account_id = $1 and ($2::text[] is null or id = any($2)) and revoked_at is null
         and ($3::text is null or ${mayUseComputerSql('c', '$3')})
         and ($4::text is null or (coalesce(c.owner_id, c.account_id) = $3 and exists (
           select 1 from machines_computers h where h.id = $4 and h.account_id = $1 and h.revoked_at is null and ${sameOwner('c', 'h')})))
         order by id for share`,
        [accountId, ids, person === 'account' ? null : person, hub],
      )
      return rows.map(toComputer)
    },

    async revokedAmong(machineIds: MachineId[]): Promise<MachineId[]> {
      if (!machineIds.length) return []
      const { rows } = await db.query<{ id: MachineId }>(
        'select m.id from unnest($1::text[]) as m(id) left join machines_computers c on c.id = m.id where c.id is null or c.revoked_at is not null',
        [machineIds],
      )
      return rows.map(row => row.id)
    },
  }
}

