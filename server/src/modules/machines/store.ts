import { createHash, randomBytes, randomInt } from 'node:crypto'
import type { Computer as SharedComputer } from '../../../../shared/index.ts'
import { HttpError, newId, parseId, type AccountId, type MachineId, type Platform, type Queryable, type Tx } from '../../platform/index.ts'
import days from './days.json' with { type: 'json' }
import { presentEntry } from './entries.ts'
import { installCommands, isBehind, type InstallCommands } from './install.ts'
import { COMPUTER_COLUMNS, shownComputer, type ComputerRow, type Mirror, type Shown } from './mirror.ts'
import type { ChangeHandler, MachineRef, Part } from './parts.ts'
import type { Report } from './poll.ts'

const CODE_ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ'
const CODE_LENGTH = 8
const CODE_TTL_MS = 10 * 60_000
const PAIR_FAILURE_LIMIT = 10
const PAIR_FAILURE_WINDOW_MS = days.pairingFailureMinutes * 60_000
const TOKEN_PREFIX = 'lgn_'

export type ComputerAgent = SharedComputer['agents'][number]

export type Computer = Shown & { id: MachineId; owner: AccountId }

export type PairingCode = { code: string; expiresAt: string; commands: InstallCommands }

export type PairInput = { code: string; name: string; os: string; previousToken?: string | undefined }

type EarlierRow = { id: MachineId; name: string; account_id: AccountId; owner: AccountId; revoked: boolean; replaced_by: MachineId | null }

const EARLIER = 'id, name, account_id, coalesce(owner_id, account_id) as owner, revoked_at is not null as revoked, replaced_by'
const ONE_PAIRING = "select pg_advisory_xact_lock(hashtextextended('machines:pair:' || account_id, 0)) from machines_computers where token_hash = $1"
const ALL_ENTRIES = `with linked as (select id, replaced_by from machines_computers where token_hash = $1)
  select 1 from machines_computers where id in (
    select id from linked union select replaced_by from linked
    union select c.id from machines_computers c join linked l on c.replaced_by in (l.id, l.replaced_by))
  order by revoked_at is null, id for update`

type ListedRow = ComputerRow & { id: MachineId; owner: AccountId }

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
  byToken(token: string): Promise<{ machineId: MachineId; accountId: AccountId; name: string; os: string } | null>
  heartbeat(machineId: MachineId, report: Report): Promise<boolean>
  list(accountId: AccountId, q?: Queryable): Promise<Computer[]>
  get(accountId: AccountId, machineId: MachineId, q?: Queryable): Promise<Computer | null>
  revoke(accountId: AccountId, machineId: MachineId, onRevoked: () => void): Promise<{ pairedAgain: boolean } | null>
  setPaused(accountId: AccountId, machineId: MachineId, paused: boolean): Promise<Computer | null>
  askToLook(accountId: AccountId, machineId: MachineId): Promise<boolean>
  setAtOnce(accountId: AccountId, machineId: MachineId, atOnce: number): Promise<Computer | null>
  mayClaim(tx: Tx, machineId: MachineId): Promise<{ owner: AccountId; open: boolean } | null>
  hold(tx: Tx, accountId: AccountId, person: AccountId | 'account', ids: readonly string[] | null, hub?: MachineId | null): Promise<Computer[]>
  revokedAmong(machineIds: MachineId[]): Promise<MachineId[]>
}

export async function ownComputer(q: Queryable, accountId: AccountId, person: AccountId, asked: string, linked = false): Promise<MachineId | null> {
  const { rows } = await q.query<{ id: MachineId }>('select id from machines_computers where account_id = $1 and coalesce(owner_id, account_id) = $2 and id = $3 and (not $4 or revoked_at is null)', [accountId, person, parseId('mach', asked), linked])
  return rows[0]?.id ?? null
}

export const sameOwner = (one: string, other: string): string => `coalesce(${one}.owner_id, ${one}.account_id) = coalesce(${other}.owner_id, ${other}.account_id)`

export const REVOKED_CHANNEL: string = 'machines_revoked'
export const LOOK: string = 'look:'
export const CHECK: string = 'check:'

export function createStore(platform: Platform, mirror: Mirror, changed: ChangeHandler, reported: NonNullable<Part['reported']>, takeOver: NonNullable<Part['replaced']>, comeBack: NonNullable<Part['returned']>): Store {
  const { db, clock } = platform

  const toComputer = ({ id, owner, ...row }: ListedRow): Computer => ({ id, owner, ...shownComputer(row, clock.now(), platform.config.siteOrigin) })

  const COLUMNS = `id, coalesce(owner_id, account_id) as owner, ${COMPUTER_COLUMNS}`

  async function drop(tx: Tx, machine: MachineRef, onRevoked: () => void) {
    await tx.query('update machines_computers set revoked_at = $2 where id = $1', [machine.machineId, clock.now()])
    await changed(tx, machine, 'revoked')
    await mirror.reconcile(tx, machine.machineId)
    await tx.query('select pg_notify($1, $2)', [REVOKED_CHANNEL, machine.machineId])
    tx.afterCommit(onRevoked)
  }

  return {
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
      const paired = await db.tx(async tx => {
        if (input.previousToken) for (const lock of [ONE_PAIRING, ALL_ENTRIES]) await tx.query(lock, [sha256(input.previousToken)])
        const used = await tx.query<{ account_id: AccountId; owner: AccountId }>(
          'update machines_pairing_codes set used_at = $2 where code_hash = $1 and used_at is null and expires_at > $2 returning account_id, coalesce(owner_id, account_id) as owner',
          [sha256(normalizeCode(input.code)), now],
        )
        const code = used.rows[0]
        if (!code) return null
        const { account_id: accountId, owner } = code
        await tx.query(
          'insert into machines_computers (id, account_id, owner_id, name, os, token_hash, created_at) values ($1, $2, $3, $4, $5, $6, $7)',
          [machineId, accountId, owner, input.name, input.os, sha256(token), now],
        )
        const linked = input.previousToken && (await tx.query<EarlierRow>(
          `select ${EARLIER} from machines_computers where token_hash = $1 for update`,
          [sha256(input.previousToken)],
        )).rows[0]
        const sameAccount = !!linked && linked.account_id === accountId && linked.owner === owner
        const neverReported = async (id: MachineId) => (await tx.query<EarlierRow>(
          `select ${EARLIER} from machines_computers
           where id = $1 and account_id = $2 and coalesce(owner_id, account_id) = $3 and last_seen_at is null for update`,
          [id, accountId, owner],
        )).rows[0]
        const earlier = linked && linked.revoked && sameAccount && linked.replaced_by ? await neverReported(linked.replaced_by) : linked
        if (earlier) {
          const before = { accountId: earlier.account_id, machineId: earlier.id, name: earlier.name }
          if (sameAccount) {
            await (earlier.revoked ? comeBack : takeOver)(tx, before, { accountId, machineId, name: input.name })
            if (!earlier.revoked) await tx.query('update machines_computers entry set paused_at = was.paused_at, at_once = was.at_once from machines_computers was where entry.id = $2 and was.id = $1', [before.machineId, machineId])
            await tx.query('update machines_computers set replaced_by = $2 where account_id = $3 and (id = $1 or replaced_by = $1)', [before.machineId, machineId, accountId])
          }
          if (!earlier.revoked) await drop(tx, before, () => onRevoked(before.machineId))
        }
        await mirror.reconcile(tx, machineId)
        return { sameAccount }
      })
      if (!paired) {
        await db.query('insert into machines_pair_failures (client, failed_at) values ($1, $2)', [client, now])
        throw new HttpError(400, 'pairing_code_invalid', 'That pairing code is not valid. It may be mistyped, used already, or older than 10 minutes.')
      }
      return { token, machineId, ...paired }
    },

    async byToken(token: string): Promise<{ machineId: MachineId; accountId: AccountId; name: string; os: string } | null> {
      const { rows } = await db.query<{ id: MachineId; account_id: AccountId; name: string; os: string }>(
        'select id, account_id, name, os from machines_computers where token_hash = $1 and revoked_at is null',
        [sha256(token)],
      )
      const row = rows[0]
      return row ? { machineId: row.id, accountId: row.account_id, name: row.name, os: row.os } : null
    },

    async heartbeat(machineId: MachineId, report: Report): Promise<boolean> {
      return db.tx(async tx => {
        const { rows } = await tx.query<{ account_id: AccountId; name: string }>(
          `update machines_computers set last_seen_at = $2, agents = $3, runner_version = $4, repos = $5, proxy = $6, commands = $7, github = $8, looked_at = case when looked_mark = $10 then looked_at else $9 end, looked_mark = $10, not_taken = $11
           where id = $1 and revoked_at is null returning account_id, name`,
          [machineId, clock.now(), JSON.stringify(report.agents), report.version ?? null, report.repos && JSON.stringify(report.repos), report.proxy && JSON.stringify(report.proxy), report.commands, report.github && JSON.stringify(report.github), report.looked && new Date(clock.now().getTime() - report.looked.agoMs), report.looked?.mark ?? null, newerNotTaken(report)],
        )
        const row = rows[0]
        if (!row) return false
        await reported(tx, { accountId: row.account_id, machineId, name: row.name }, report)
        await mirror.reconcile(tx, machineId)
        return true
      })
    },

    async list(accountId: AccountId, q: Queryable = db): Promise<Computer[]> {
      const { rows } = await q.query<ListedRow>(
        `select ${COLUMNS} from machines_computers where account_id = $1 and revoked_at is null order by created_at, id`,
        [accountId],
      )
      return rows.map(toComputer)
    },

    async get(accountId: AccountId, machineId: MachineId, q: Queryable = db): Promise<Computer | null> {
      const { rows } = await q.query<ListedRow>(
        `select ${COLUMNS} from machines_computers where account_id = $1 and id = $2 and revoked_at is null`,
        [accountId, machineId],
      )
      return rows[0] ? toComputer(rows[0]) : null
    },

    async revoke(accountId: AccountId, machineId: MachineId, onRevoked: () => void): Promise<{ pairedAgain: boolean } | null> {
      return db.tx(async tx => {
        const { rows } = await tx.query<{ revoked_at: Date | null; name: string; owner: AccountId }>(
          'select revoked_at, name, coalesce(owner_id, account_id) as owner from machines_computers where account_id = $1 and id = $2 for update',
          [accountId, machineId],
        )
        const row = rows[0]
        if (!row) return null
        if (row.revoked_at) return { pairedAgain: (await presentEntry(tx, accountId, row.owner, machineId)) !== null }
        await drop(tx, { accountId, machineId, name: row.name }, onRevoked)
        return { pairedAgain: false }
      })
    },

    async setPaused(accountId: AccountId, machineId: MachineId, paused: boolean): Promise<Computer | null> {
      return db.tx(async tx => {
        const { rows } = await tx.query<ListedRow>(
          `select ${COLUMNS} from machines_computers where account_id = $1 and id = $2 and revoked_at is null for update`,
          [accountId, machineId],
        )
        const row = rows[0]
        if (!row || (row.paused_at !== null) === paused) return row ? toComputer(row) : null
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

    async setAtOnce(accountId: AccountId, machineId: MachineId, atOnce: number): Promise<Computer | null> {
      return db.tx(async tx => {
        const { rows } = await tx.query<ListedRow>(
          `update machines_computers set at_once = $3 where account_id = $1 and id = $2 and revoked_at is null returning ${COLUMNS}`,
          [accountId, machineId, atOnce],
        )
        const row = rows[0]
        if (!row) return null
        await changed(tx, { accountId, machineId, name: row.name }, 'limit')
        await mirror.reconcile(tx, machineId)
        return toComputer(row)
      })
    },

    async mayClaim(tx: Tx, machineId: MachineId): Promise<{ owner: AccountId; open: boolean } | null> {
      const { rows } = await tx.query<{ owner: AccountId; open: boolean }>('select coalesce(owner_id, account_id) as owner, paused_at is null as open from machines_computers where id = $1 and revoked_at is null for share', [machineId])
      return rows[0] ?? null
    },

    async hold(tx: Tx, accountId: AccountId, person: AccountId | 'account', ids: readonly string[] | null, hub: MachineId | null = null): Promise<Computer[]> {
      const { rows } = await tx.query<ListedRow>(
        `select ${COLUMNS} from machines_computers where account_id = $1 and ($2::text[] is null or id = any($2)) and revoked_at is null
         and ($3::text is null or coalesce(owner_id, account_id) = $3)
         and ($4::text is null or exists (select 1 from machines_computers h where h.id = $4 and h.account_id = $1 and h.revoked_at is null and ${sameOwner('machines_computers', 'h')}))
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

