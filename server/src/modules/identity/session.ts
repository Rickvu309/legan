import type { Context } from 'hono'
import { deleteCookie, getCookie, setCookie } from 'hono/cookie'
import { newId, type AccountId, type Db, type Env, type Queryable } from '../../platform/index.ts'
import { familyMark } from './familyTag.ts'
import { asToken, COOKIE_SECONDS, newToken, sha256 } from './secrets.ts'
import type { SignInMade } from './signInRule.ts'

const MINUTE = 60_000
const DAY = 24 * 60 * MINUTE
const SESSION_TTL = 30 * DAY
const COOKIE = 'legan_session'
const SIGNED_OUT_COOKIE = 'legan_signed_out'

export function setSessionCookie(c: Context<Env>, token: string): void {
  setCookie(c, COOKIE, token, { prefix: 'host', httpOnly: true, secure: true, sameSite: 'Lax', path: '/', maxAge: COOKIE_SECONDS })
}

export function setSignedOut(c: Context<Env>, at: Date): void {
  setCookie(c, SIGNED_OUT_COOKIE, String(at.getTime()), { prefix: 'host', httpOnly: true, secure: true, sameSite: 'Lax', path: '/', maxAge: COOKIE_SECONDS })
}

export function clearSession(c: Context<Env>, at: Date): void {
  setSignedOut(c, at)
  dropSessionCookie(c)
}

export function dropSessionCookie(c: Context<Env>): void {
  deleteCookie(c, COOKIE, { prefix: 'host', httpOnly: true, secure: true, sameSite: 'Lax', path: '/' })
}

export function readSignedOut(c: Context<Env>, now: Date): Date | 'broken' | null {
  const value = getCookie(c, SIGNED_OUT_COOKIE, 'host')
  if (value === undefined) return null
  const at = /^\d{1,15}$/.test(value) ? Number(value) : Infinity
  return at <= now.getTime() ? new Date(at) : 'broken'
}

export const readSessionToken = (c: Context<Env>): string | null => asToken(getCookie(c, COOKIE, 'host'))

export type Family = { linkId: string | null; expiresAt: Date; extendedAt: Date; mark: Buffer | null; browser: string | null }

const newEnd = (now: Date): Date => new Date(now.getTime() + SESSION_TTL)

export async function joinFamily(tx: Queryable, sourceHash: Buffer, now: Date): Promise<Family | null> {
  const source = (
    await tx.query<{ link_id: string; expires_at: Date; extended_at: Date; family_mark: Buffer | null; browser: string | null }>(
      `update identity_sessions set link_id = coalesce(link_id, $2) where token_hash = $1 returning link_id, expires_at, extended_at, family_mark, browser`,
      [sourceHash, newId('link', now.getTime())],
    )
  ).rows[0]
  return source ? { linkId: source.link_id, expiresAt: source.expires_at, extendedAt: source.extended_at, mark: source.family_mark, browser: source.browser } : null
}

export async function openSession(tx: Queryable, accountId: AccountId, now: Date, made: Pick<SignInMade, 'signedInAt' | 'signedInOrigin'>, from: Family | { browser: string | null }, token: string = newToken()): Promise<string> {
  const family = 'expiresAt' in from ? from : { linkId: null, expiresAt: newEnd(now), extendedAt: now, mark: familyMark(token), browser: from.browser }
  await tx.query(`insert into identity_sessions (token_hash, account_id, created_at, expires_at, extended_at, link_id, signed_in_at, signed_in_origin, family_mark, browser) values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`, [
    sha256(token),
    accountId,
    now,
    family.expiresAt,
    family.extendedAt,
    family.linkId,
    made.signedInAt,
    made.signedInOrigin,
    family.mark,
    family.browser,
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

export async function extendFamily(db: Db, accountId: AccountId, tokenHash: Buffer, browser: string | null, now: Date): Promise<number> {
  const expiresAt = newEnd(now)
  await db.tx(async tx => {
    await lockSessions(tx, accountId)
    await tx.query(
      `update identity_sessions set expires_at = $2, extended_at = $3, browser = coalesce(browser, $4)
       where token_hash = $1 or link_id = (select link_id from identity_sessions where token_hash = $1)`,
      [tokenHash, expiresAt, now, browser],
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

export async function endMarkedFamilies(tx: Queryable, marks: string[]): Promise<Buffer[]> {
  if (!marks.length) return []
  const held = await tx.query<{ token_hash: Buffer }>(`select distinct on (family_mark) token_hash from identity_sessions where family_mark = any($1)`, [marks.map(mark => Buffer.from(mark, 'hex'))])
  const ended = []
  for (const { token_hash } of held.rows) ended.push(...(await endLinkedSessions(tx, token_hash, null)))
  return ended
}

export async function isFamilyOfAnother(db: Queryable, mark: string, accountId: string, now: Date): Promise<boolean> {
  return (await db.query(`select 1 from identity_sessions where family_mark = $1 and account_id <> $2 and expires_at > $3 limit 1`, [Buffer.from(mark, 'hex'), accountId, now])).rowCount === 1
}

export async function liveSessions(db: Queryable, tokenHashes: string[], now: Date): Promise<Set<string>> {
  const rows = await db.query<{ token_hash: Buffer }>(`select token_hash from identity_sessions where token_hash = any($1) and expires_at > $2`, [tokenHashes.map(hash => Buffer.from(hash, 'hex')), now])
  return new Set(rows.rows.map(row => row.token_hash.toString('hex')))
}
