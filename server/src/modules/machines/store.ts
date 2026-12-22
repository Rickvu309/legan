import { createHash, randomBytes, randomInt } from 'node:crypto'
import type { Mirror } from './mirror.ts'
import { installCommands, isBehind, type InstallCommands } from './install.ts'
import { HttpError, newId, type AccountId, type MachineId, type Platform } from '../../platform/index.ts'

const CODE_ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ'
const CODE_LENGTH = 8
const CODE_TTL_MS = 10 * 60_000
export const OFFLINE_AFTER_MS: number = 45_000
const PAIR_FAILURE_LIMIT = 10
const PAIR_FAILURE_WINDOW_MS = 10 * 60_000
const TOKEN_PREFIX = 'lgn_'

export type ComputerStatus = 'online' | 'offline'

export type ComputerAgent = { id: string; name: string; version: string; model: string | null; problem?: string; models?: string[] }

export type Computer = {
  id: MachineId
  name: string
  os: string
  status: ComputerStatus
  lastSeenAt: string | null
  agents: ComputerAgent[]
  runnerVersion: string | null
  updateAvailable: boolean
}

export type PairingCode = { code: string; expiresAt: string; commands: InstallCommands }

export type PairInput = { code: string; name: string; os: string; previousToken?: string | undefined }

type ComputerRow = { id: MachineId; name: string; os: string; agents: ComputerAgent[]; last_seen_at: Date | null; runner_version: string | null }

const sha256 = (value: string): string => createHash('sha256').update(value).digest('hex')

function normalizeCode(value: string): string {
  return value.toUpperCase().replaceAll(/[\s-]/g, '')
}

function newCode(): string {
  let code = ''
  for (let i = 0; i < CODE_LENGTH; i++) code += CODE_ALPHABET[randomInt(CODE_ALPHABET.length)]
  return code
}

const newToken = (): string => TOKEN_PREFIX + randomBytes(32).toString('base64url')

export type Store = {
  createPairingCode(accountId: AccountId): Promise<PairingCode>
  pair(client: string, input: PairInput, onRevoked: (machineId: MachineId) => void): Promise<{ token: string; machineId: MachineId }>
  byToken(token: string): Promise<{ machineId: MachineId; accountId: AccountId; name: string } | null>
  heartbeat(machineId: MachineId, agents: ComputerAgent[], runnerVersion: string | null): Promise<boolean>
  list(accountId: AccountId): Promise<Computer[]>
  get(accountId: AccountId, machineId: MachineId): Promise<Computer | null>
  revoke(accountId: AccountId, machineId: MachineId, onRevoked: () => void): Promise<boolean>
  revokedAmong(machineIds: MachineId[]): Promise<MachineId[]>
}

export const REVOKED_CHANNEL: string = 'machines_revoked'

export function createStore(platform: Platform, mirror: Mirror): Store {
  const { db, clock } = platform

  const toComputer = (row: ComputerRow): Computer => {
    const seen = row.last_seen_at
    const online = seen !== null && clock.now().getTime() - seen.getTime() < OFFLINE_AFTER_MS
    return {
      id: row.id, name: row.name, os: row.os, status: online ? 'online' : 'offline', lastSeenAt: seen?.toISOString() ?? null, agents: row.agents,
      runnerVersion: row.runner_version, updateAvailable: seen !== null && isBehind(row.runner_version),
    }
  }

  const COLUMNS = 'id, name, os, agents, last_seen_at, runner_version'

  return {
    async createPairingCode(accountId: AccountId): Promise<PairingCode> {
      const now = clock.now()
      const expiresAt = new Date(now.getTime() + CODE_TTL_MS)
      await db.query('delete from machines_pairing_codes where account_id = $1 and (expires_at <= $2 or used_at is not null)', [accountId, now])
      for (;;) {
        const code = newCode()
        const { rowCount } = await db.query(
          'insert into machines_pairing_codes (code_hash, account_id, created_at, expires_at) values ($1, $2, $3, $4) on conflict do nothing',
          [sha256(code), accountId, now, expiresAt],
        )
        if (rowCount === 1) return { code, expiresAt: expiresAt.toISOString(), commands: installCommands(platform.config.siteOrigin, code) }
      }
    },

    async pair(client: string, input: PairInput, onRevoked: (machineId: MachineId) => void): Promise<{ token: string; machineId: MachineId }> {
      const now = clock.now()
      const since = new Date(now.getTime() - PAIR_FAILURE_WINDOW_MS)
      const { rows } = await db.query<{ n: number }>('select count(*)::int as n from machines_pair_failures where client = $1 and failed_at > $2', [client, since])
      if ((rows[0]?.n ?? 0) >= PAIR_FAILURE_LIMIT) {
        throw new HttpError(429, 'too_many_tries', 'Too many wrong pairing codes from this address. Wait ten minutes, then try again with a new code.')
      }
      const token = newToken()
      const machineId = newId('mach', now.getTime())
      const paired = await db.tx(async tx => {
        const used = await tx.query<{ account_id: AccountId }>(
          'update machines_pairing_codes set used_at = $2 where code_hash = $1 and used_at is null and expires_at > $2 returning account_id',
          [sha256(normalizeCode(input.code)), now],
        )
        const accountId = used.rows[0]?.account_id
        if (!accountId) return false
        await tx.query(
          'insert into machines_computers (id, account_id, name, os, token_hash, created_at) values ($1, $2, $3, $4, $5, $6)',
          [machineId, accountId, input.name, input.os, sha256(token), now],
        )
        await mirror.reconcile(tx, machineId)
        if (input.previousToken) {
          const replaced = await tx.query<{ id: MachineId }>(
            'update machines_computers set revoked_at = $3 where token_hash = $1 and account_id = $2 and revoked_at is null returning id',
            [sha256(input.previousToken), accountId, now],
          )
          for (const { id } of replaced.rows) {
            await mirror.reconcile(tx, id)
            await tx.query('select pg_notify($1, $2)', [REVOKED_CHANNEL, id])
            tx.afterCommit(() => onRevoked(id))
          }
        }
        return true
      })
      if (!paired) {
        await db.query('delete from machines_pair_failures where client = $1 and failed_at <= $2', [client, since])
        await db.query('insert into machines_pair_failures (client, failed_at) values ($1, $2)', [client, now])
        throw new HttpError(400, 'pairing_code_invalid', 'That pairing code is not valid. It may be mistyped, used already, or older than 10 minutes.')
      }
      return { token, machineId }
    },

    async byToken(token: string): Promise<{ machineId: MachineId; accountId: AccountId; name: string } | null> {
      const { rows } = await db.query<{ id: MachineId; account_id: AccountId; name: string }>(
        'select id, account_id, name from machines_computers where token_hash = $1 and revoked_at is null',
        [sha256(token)],
      )
      const row = rows[0]
      return row ? { machineId: row.id, accountId: row.account_id, name: row.name } : null
    },

    async heartbeat(machineId: MachineId, agents: ComputerAgent[], runnerVersion: string | null): Promise<boolean> {
      return db.tx(async tx => {
        const { rowCount } = await tx.query(
          'update machines_computers set last_seen_at = $2, agents = $3, runner_version = $4 where id = $1 and revoked_at is null',
          [machineId, clock.now(), JSON.stringify(agents), runnerVersion],
        )
        if (rowCount !== 1) return false
        await mirror.reconcile(tx, machineId)
        return true
      })
    },

    async list(accountId: AccountId): Promise<Computer[]> {
      const { rows } = await db.query<ComputerRow>(
        `select ${COLUMNS} from machines_computers where account_id = $1 and revoked_at is null order by created_at, id`,
        [accountId],
      )
      return rows.map(toComputer)
    },

    async get(accountId: AccountId, machineId: MachineId): Promise<Computer | null> {
      const { rows } = await db.query<ComputerRow>(
        `select ${COLUMNS} from machines_computers where account_id = $1 and id = $2 and revoked_at is null`,
        [accountId, machineId],
      )
      return rows[0] ? toComputer(rows[0]) : null
    },

    async revoke(accountId: AccountId, machineId: MachineId, onRevoked: () => void): Promise<boolean> {
      return db.tx(async tx => {
        const { rows } = await tx.query<{ revoked_at: Date | null }>(
          'select revoked_at from machines_computers where account_id = $1 and id = $2 for update',
          [accountId, machineId],
        )
        const row = rows[0]
        if (!row) return false
        if (row.revoked_at) return true
        await tx.query('update machines_computers set revoked_at = $2 where id = $1', [machineId, clock.now()])
        await mirror.reconcile(tx, machineId)
        await tx.query('select pg_notify($1, $2)', [REVOKED_CHANNEL, machineId])
        tx.afterCommit(onRevoked)
        return true
      })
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

