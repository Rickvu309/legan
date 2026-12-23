import { createHash, randomBytes } from 'node:crypto'
import type { Context } from 'hono'
import { deleteCookie, getCookie, setCookie } from 'hono/cookie'
import { newId, type AccountId, type Db, type Env, type Queryable } from '../../platform/index.ts'
import type { SignInMade } from './signInRule.ts'

const MINUTE = 60_000
const DAY = 24 * 60 * MINUTE
const SESSION_TTL = 30 * DAY
const COOKIE = 'legan_session'
const SIGNED_OUT_COOKIE = 'legan_signed_out'
const COOKIE_SECONDS = (400 * DAY) / 1000

const TOKEN = /^[A-Za-z0-9_-]{43}$/

export const sha256 = (value: string): Buffer => createHash('sha256').update(value).digest()
export const newToken = (): string => randomBytes(32).toString('base64url')
export const asToken = (value: string | undefined): string | null => (value && TOKEN.test(value) ? value : null)

export function setSessionCookie(c: Context<Env>, token: string): void {
  setCookie(c, COOKIE, token, { prefix: 'host', httpOnly: true, secure: true, sameSite: 'Lax', path: '/', maxAge: COOKIE_SECONDS })
}

export function setSignedOut(c: Context<Env>, at: Date): void {
  setCookie(c, SIGNED_OUT_COOKIE, String(at.getTime()), { prefix: 'host', httpOnly: true, secure: true, sameSite: 'Lax', path: '/', maxAge: COOKIE_SECONDS })
}

export function clearSession(c: Context<Env>, at: Date): void {
  setSignedOut(c, at)
  deleteCookie(c, COOKIE, { prefix: 'host', httpOnly: true, secure: true, sameSite: 'Lax', path: '/' })
}

export function readSignedOut(c: Context<Env>, now: Date): Date | 'broken' | null {
  const value = getCookie(c, SIGNED_OUT_COOKIE, 'host')
  if (value === undefined) return null
  const at = /^\d{1,15}$/.test(value) ? Number(value) : Infinity
  return at <= now.getTime() ? new Date(at) : 'broken'
}

export const readSessionToken = (c: Context<Env>): string | null => asToken(getCookie(c, COOKIE, 'host'))

export type Family = { linkId: string | null; expiresAt: Date; extendedAt: Date }

export const newFamily = (now: Date): Family => ({ linkId: null, expiresAt: new Date(now.getTime() + SESSION_TTL), extendedAt: now })

export async function joinFamily(tx: Queryable, sourceHash: Buffer, now: Date): Promise<Family | null> {
  const source = (
    await tx.query<{ link_id: string; expires_at: Date; extended_at: Date }>(
      `update identity_sessions set link_id = coalesce(link_id, $2) where token_hash = $1 returning link_id, expires_at, extended_at`,
      [sourceHash, newId('link', now.getTime())],
    )
  ).rows[0]
  return source ? { linkId: source.link_id, expiresAt: source.expires_at, extendedAt: source.extended_at } : null
}

export async function openSession(tx: Queryable, accountId: AccountId, now: Date, made: SignInMade, family: Family): Promise<string> {
  const token = newToken()
  await tx.query(`insert into identity_sessions (token_hash, account_id, created_at, expires_at, extended_at, link_id, signed_in_at, signed_in_origin) values ($1, $2, $3, $4, $5, $6, $7, $8)`, [
    sha256(token),
    accountId,
    now,
    family.expiresAt,
    family.extendedAt,
    family.linkId,
    made.signedInAt,
    made.signedInOrigin,
  ])
  return token
}

export async function lockSessions(tx: Queryable, accountId: AccountId): Promise<void> {
  await tx.query(`select pg_advisory_xact_lock(hashtextextended($1, 0))`, [`identity:sessions:${accountId}`])
}

export async function endLinkedSessions(tx: Queryable, tokenHash: Buffer, named: string | null): Promise<Buffer[]> {
  const owner = (await tx.query<{ account_id: AccountId }>(`select account_id from identity_sessions where token_hash = $1 and account_id = coalesce($2, account_id)`, [tokenHash, named])).rows[0]
  if (!owner) return []
  await lockSessions(tx, owner.account_id)
  const ended = await tx.query<{ token_hash: Buffer }>(
    `delete from identity_sessions where token_hash = $1 or link_id = (select link_id from identity_sessions where token_hash = $1) returning token_hash`,
    [tokenHash],
  )
  return ended.rows.map(row => row.token_hash)
}

export async function endUncounted(tx: Queryable, accountId: AccountId, origin: string, since: Date): Promise<Buffer[]> {
  const ended = await tx.query<{ token_hash: Buffer }>(
    `delete from identity_sessions where account_id = $1 and (signed_in_origin is distinct from $2 or coalesce(signed_in_at, created_at) <= $3) returning token_hash`,
    [accountId, origin, since],
  )
  return ended.rows.map(row => row.token_hash)
}

export async function extendFamily(db: Db, accountId: AccountId, tokenHash: Buffer, now: Date): Promise<number> {
  const { expiresAt } = newFamily(now)
  await db.tx(async tx => {
    await lockSessions(tx, accountId)
    await tx.query(
      `update identity_sessions set expires_at = $2, extended_at = $3
       where token_hash = $1 or link_id = (select link_id from identity_sessions where token_hash = $1)`,
      [tokenHash, expiresAt, now],
    )
  })
  return expiresAt.getTime()
}

export async function endExpiredFamilies(db: Queryable, now: Date): Promise<void> {
  await db.query(
    `with expired as (select token_hash, link_id from identity_sessions where expires_at <= $1 limit 500)
     delete from identity_sessions where token_hash in (select token_hash from expired) or link_id in (select link_id from expired)`,
    [now],
  )
}
