import { HttpError, type AccountId, type Platform, type Queryable } from '../../platform/index.ts'
import type { IdentityHandle } from '../identity/index.ts'
import type { Bots, TelegramState } from './telegram/bots.ts'
import { base32Token, sha256 } from './crypto.ts'
import { normalizeAddress } from './email/email.ts'
import type { ChannelsHandle } from './index.ts'

export const VERIFY_TTL_MS: number = 24 * 60 * 60_000
const MAX_SENDERS = 20

export type EmailSender = { address: string; status: 'allowed' | 'pending'; verifyAddress?: string; verifyExpiresAt?: string }

export type ChannelState = {
  email: { available: false } | { available: true; address: string; senders: EmailSender[] }
  telegram: TelegramState
}

type SenderRow = { address: string; verified_at: Date | null; verify_expires_at: Date | null }

export function emailOn(platform: Platform): boolean {
  return platform.config.channels.emailSecret !== null
}

const unavailable = (channel: string) => new HttpError(404, 'channel_unavailable', `${channel} isn’t available yet.`)

export type Accounts = Pick<ChannelsHandle, 'state' | 'addSender' | 'removeSender'>

export type AccountLookup = Pick<IdentityHandle, 'account' | 'accountByEmail'>

export async function seedSigninAddress(tx: Queryable, accountId: AccountId, address: string, now: Date): Promise<boolean> {
  const normal = normalizeAddress(address)
  const first = await tx.query('insert into channels_accounts (account_id, seeded_at) values ($1, $2) on conflict do nothing', [accountId, now])
  if (!normal) return false
  if (!first.rowCount) return (await tx.query('select 1 from channels_email_senders where account_id = $1 and address = $2 and verified_at is not null', [accountId, normal])).rowCount > 0
  const taken = await tx.query('select 1 from channels_email_senders where address = $1 and verified_at is not null', [normal])
  if (taken.rowCount) return false
  await tx.query(
    `insert into channels_email_senders (account_id, address, verified_at, created_at) values ($1, $2, $3, $3)
     on conflict (account_id, address) do update set verified_at = excluded.verified_at, verify_hash = null, verify_expires_at = null`,
    [accountId, normal, now],
  )
  return true
}

export function createAccounts(platform: Platform, lookup: AccountLookup, bots: Pick<Bots, 'state'>): Accounts {
  const { db, clock } = platform
  const domain = platform.config.channels.taskEmailDomain

  async function seeded(accountId: AccountId): Promise<void> {
    const done = await db.query('select 1 from channels_accounts where account_id = $1', [accountId])
    if (done.rowCount) return
    const account = await lookup.account(accountId)
    if (!account) return
    await db.tx(tx => seedSigninAddress(tx, accountId, account.email, clock.now()))
  }

  async function senders(accountId: AccountId): Promise<EmailSender[]> {
    const { rows } = await db.query<SenderRow>(
      'select address, verified_at, verify_expires_at from channels_email_senders where account_id = $1 order by created_at, address',
      [accountId],
    )
    return rows.map(row => (row.verified_at ? { address: row.address, status: 'allowed' } : { address: row.address, status: 'pending', ...(row.verify_expires_at ? { verifyExpiresAt: row.verify_expires_at.toISOString() } : {}) }))
  }

  return {
    async state(accountId: AccountId): Promise<ChannelState> {
      await seeded(accountId)
      const email: ChannelState['email'] = emailOn(platform) ? { available: true, address: `task@${domain}`, senders: await senders(accountId) } : { available: false }
      const telegram = await bots.state(accountId)
      return { email, telegram }
    },

    async addSender(accountId: AccountId, address: string): Promise<EmailSender> {
      if (!emailOn(platform)) throw unavailable('Email')
      const normal = normalizeAddress(address)
      if (!normal) throw new HttpError(400, 'invalid_address', 'Enter one email address, like an@example.com.')
      await seeded(accountId)
      return db.tx(async tx => {
        await tx.query('select pg_advisory_xact_lock(hashtext($1))', [`channels.senders.${accountId}`])
        const own = await tx.query<SenderRow>('select address, verified_at, verify_expires_at from channels_email_senders where account_id = $1 and address = $2', [accountId, normal])
        if (own.rows[0]?.verified_at) return { address: normal, status: 'allowed' }
        const count = await tx.query<{ n: number }>('select count(*)::int as n from channels_email_senders where account_id = $1', [accountId])
        if (!own.rowCount && (count.rows[0]?.n ?? 0) >= MAX_SENDERS) throw new HttpError(409, 'too_many_senders', `An account can allow at most ${MAX_SENDERS} addresses. Remove one first.`)
        const code = base32Token()
        const now = clock.now()
        const expires = new Date(now.getTime() + VERIFY_TTL_MS)
        await tx.query(
          `insert into channels_email_senders (account_id, address, verify_hash, verify_expires_at, created_at) values ($1, $2, $3, $4, $5)
           on conflict (account_id, address) do update set verify_hash = excluded.verify_hash, verify_expires_at = excluded.verify_expires_at`,
          [accountId, normal, sha256(code), expires, now],
        )
        return { address: normal, status: 'pending', verifyAddress: `task+v-${code}@${domain}`, verifyExpiresAt: expires.toISOString() }
      })
    },

    async removeSender(accountId: AccountId, address: string): Promise<boolean> {
      const normal = normalizeAddress(address)
      if (!normal) return false
      await seeded(accountId)
      const { rowCount } = await db.query('delete from channels_email_senders where account_id = $1 and address = $2', [accountId, normal])
      return rowCount > 0
    },
  }
}
