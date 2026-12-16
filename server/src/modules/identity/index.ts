import { createHash, randomBytes, randomInt, timingSafeEqual } from 'node:crypto'
import type { Context, Hono } from 'hono'
import { deleteCookie, getCookie, setCookie } from 'hono/cookie'
import { z } from 'zod'
import { HttpError, newId, type AccountId, type Env, type ErrorBody, type MailMessage, type Module, type Platform } from '../../platform/index.ts'

export type Account = { id: AccountId; email: string }

export type TestPlatform = Pick<Platform, 'config'> & { mail: { sent: readonly MailMessage[] } }

export type TestSignIn = { accountId: AccountId; cookie: string; headers: Record<string, string> }

export type IdentityHandle = {
  requireAccount(c: Context<Env>): Promise<AccountId>
  testSignIn(app: Hono<Env>, platform: TestPlatform, email?: string): Promise<TestSignIn>
  account(accountId: AccountId): Promise<Account | null>
  accountByEmail(email: string): Promise<Account | null>
}

const MINUTE = 60_000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR
const SIGN_IN_TTL = 10 * MINUTE
const SESSION_TTL = 30 * DAY
const SESSION_EXTEND_AFTER = HOUR
const MAX_CODE_TRIES = 5
const COOKIE = 'legan_session'
const EMAIL_LIMITS = [
  { window: MINUTE, max: 1 },
  { window: HOUR, max: 5 },
]
const CLIENT_LIMITS = [
  { window: MINUTE, max: 10 },
  { window: HOUR, max: 50 },
]

const email = z
  .string()
  .max(320)
  .transform(value => value.trim().normalize('NFC').toLowerCase())
  .pipe(z.email().max(254))

const startBody = z.object({ email })
const verifyBody = z.union([z.object({ token: z.string().min(1).max(200) }), z.object({ email, code: z.string().max(32) })])

const sha256 = (value: string) => createHash('sha256').update(value).digest()
const codeHash = (signInId: string, code: string) => sha256(`${signInId}:${code}`)
const same = (a: Buffer, b: Buffer) => a.length === b.length && timingSafeEqual(a, b)

const invalidCode = () => new HttpError(400, 'auth_code_invalid', 'That code or link is wrong, used or expired. Check the newest email, or ask for a new code.')
const tooManyTries = () => new HttpError(400, 'auth_too_many_tries', 'Too many wrong codes. Ask for a new code.')
const unauthenticated = () => new HttpError(401, 'unauthenticated', 'Sign in to continue.')

type SignInRow = { id: string; code_hash: Buffer; tries: number; expires_at: Date; closed_at: Date | null; closed_reason: string | null }

function retryAfter(times: Date[], limits: typeof EMAIL_LIMITS, now: number): number {
  let wait = 0
  for (const { window, max } of limits) {
    const inside = times.filter(time => now - time.getTime() < window)
    const blocking = inside[max - 1]
    if (blocking) wait = Math.max(wait, blocking.getTime() + window - now)
  }
  return Math.ceil(wait / 1000)
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, char => `&#${char.charCodeAt(0)};`)
}

function signInMail(to: string, code: string, link: string) {
  const text = [
    'Sign in to Legan',
    '',
    'Enter this code to sign in:',
    '',
    code,
    '',
    'Or open this link:',
    link,
    '',
    'The code and the link work once and expire in 10 minutes.',
    'If you did not try to sign in, you can ignore this email.',
  ].join('\n')
  const html = `<!doctype html>
<html><body style="margin:0;padding:32px 16px;background:#ffffff;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif;color:#1b1b1f">
<div style="max-width:420px;margin:0 auto">
<h1 style="font-size:20px;font-weight:600;margin:0 0 24px">Sign in to Legan</h1>
<p style="font-size:15px;line-height:22px;margin:0 0 16px">Enter this code to sign in:</p>
<p style="font-size:28px;font-weight:600;letter-spacing:6px;font-family:ui-monospace,Menlo,Consolas,monospace;margin:0 0 24px">${escapeHtml(code)}</p>
<p style="font-size:15px;line-height:22px;margin:0 0 24px"><a href="${escapeHtml(link)}" style="display:inline-block;background:#1b1b1f;color:#ffffff;text-decoration:none;padding:10px 18px;border-radius:6px;font-weight:500">Sign in to Legan</a></p>
<p style="font-size:13px;line-height:20px;color:#6b6b76;margin:0">The code and the link work once and expire in 10 minutes. If you did not try to sign in, you can ignore this email.</p>
</div>
</body></html>`
  return { to, subject: 'Sign in to Legan', text, html }
}

function setSessionCookie(c: Context<Env>, token: string) {
  setCookie(c, COOKIE, token, { prefix: 'host', httpOnly: true, secure: true, sameSite: 'Lax', path: '/', maxAge: SESSION_TTL / 1000 })
}

function readSessionToken(c: Context<Env>): string | null {
  const token = getCookie(c, COOKIE, 'host')
  return token && /^[A-Za-z0-9_-]{43}$/.test(token) ? token : null
}
export async function testSignIn(app: Hono<Env>, testPlatform: TestPlatform, address?: string): Promise<TestSignIn> {
  const to = address ?? `test-${randomBytes(6).toString('hex')}@legan.test`
  const headers = { origin: testPlatform.config.siteOrigin, 'content-type': 'application/json' }
  const started = await app.request('/api/auth/start', { method: 'POST', headers, body: JSON.stringify({ email: to }) })
  if (started.status !== 204) throw new Error(`testSignIn: start answered ${started.status}: ${await started.text()}`)
  const message = testPlatform.mail.sent.findLast(sent => sent.to === to.trim().normalize('NFC').toLowerCase())
  const code = message?.text.match(/^(\d{6})$/m)?.[1]
  if (!code) throw new Error('testSignIn: no sign-in code was mailed.')
  const verified = await app.request('/api/auth/verify', { method: 'POST', headers, body: JSON.stringify({ email: to, code }) })
  if (verified.status !== 200) throw new Error(`testSignIn: verify answered ${verified.status}: ${await verified.text()}`)
  const { account } = (await verified.json()) as { account: { id: AccountId } }
  const cookie = (verified.headers.get('set-cookie') ?? '').split(';')[0] ?? ''
  return { accountId: account.id, cookie, headers: { ...headers, cookie } }
}

function createIdentity(platform: Platform): IdentityHandle & { routes(app: Hono<Env>): void } {
  const { db, clock, log, mail, config } = platform

  async function cleanUp(now: Date) {
    await db.query(`delete from identity_sign_ins where id in (select id from identity_sign_ins where created_at < $1 limit 500)`, [new Date(now.getTime() - DAY)])
    await db.query(`delete from identity_sessions where token_hash in (select token_hash from identity_sessions where expires_at <= $1 limit 500)`, [now])
  }

  async function start(c: Context<Env>) {
    const { email: address } = startBody.parse(await c.req.json())
    const now = clock.now()
    const ip = c.req.header('x-legan-client-ip')?.trim()
    const clientHash = ip ? sha256(`client:${ip}`) : null
    await cleanUp(now)

    const code = String(randomInt(0, 1_000_000)).padStart(6, '0')
    const token = randomBytes(32).toString('base64url')
    const signInId = newId('signin', now.getTime())

    const wait = await db.tx(async tx => {
      await tx.query(`select pg_advisory_xact_lock(hashtextextended($1, 0))`, [`identity:email:${address}`])
      if (clientHash) await tx.query(`select pg_advisory_xact_lock(hashtextextended($1, 0))`, [`identity:client:${clientHash.toString('hex')}`])
      const hourAgo = new Date(now.getTime() - HOUR)
      const byEmail = await tx.query<{ created_at: Date }>(`select created_at from identity_sign_ins where email = $1 and created_at > $2 order by created_at desc`, [address, hourAgo])
      let seconds = retryAfter(byEmail.rows.map(row => row.created_at), EMAIL_LIMITS, now.getTime())
      if (clientHash) {
        const byClient = await tx.query<{ created_at: Date }>(`select created_at from identity_sign_ins where client_hash = $1 and created_at > $2 order by created_at desc`, [clientHash, hourAgo])
        seconds = Math.max(seconds, retryAfter(byClient.rows.map(row => row.created_at), CLIENT_LIMITS, now.getTime()))
      }
      if (seconds > 0) return seconds
      await tx.query(
        `insert into identity_sign_ins (id, email, client_hash, code_hash, token_hash, created_at, expires_at) values ($1, $2, $3, $4, $5, $6, $7)`,
        [signInId, address, clientHash, codeHash(signInId, code), sha256(token), now, new Date(now.getTime() + SIGN_IN_TTL)],
      )
      return 0
    })
    if (wait > 0) {
      log.info('identity.sign_in_limited', { retryAfter: wait, byClient: Boolean(clientHash) })
      const body: ErrorBody = { error: { code: 'auth_rate_limited', message: `Too many sign-in emails. Try again in ${wait} seconds.` } }
      return c.json(body, 429, { 'retry-after': String(wait) })
    }

    try {
      await mail.send({ ...signInMail(address, code, `${config.siteOrigin}/login#token=${token}`), idempotencyKey: signInId })
    } catch (error) {
      await db.query(`delete from identity_sign_ins where id = $1`, [signInId])
      log.error('identity.mail_failed', { signInId, error })
      throw new HttpError(503, 'mail_failed', 'We could not send the sign-in email. Try again in a minute.')
    }
    await db.query(`update identity_sign_ins set closed_at = $3, closed_reason = 'replaced' where email = $1 and id <> $2 and closed_at is null`, [address, signInId, now])
    log.info('identity.sign_in_sent', { signInId })
    return c.body(null, 204)
  }

  async function verify(c: Context<Env>) {
    const body = verifyBody.parse(await c.req.json())
    const now = clock.now()
    const outcome = await db.tx(async tx => {
      let row: (SignInRow & { email: string }) | undefined
      if ('token' in body) {
        row = (await tx.query<SignInRow & { email: string }>(`select * from identity_sign_ins where token_hash = $1 for update`, [sha256(body.token)])).rows[0]
        if (!row || row.closed_at || row.expires_at <= now) return { error: 'invalid' as const }
      } else {
        row = (await tx.query<SignInRow & { email: string }>(`select * from identity_sign_ins where email = $1 order by created_at desc limit 1 for update`, [body.email])).rows[0]
        if (!row || row.expires_at <= now) return { error: 'invalid' as const }
        if (row.closed_reason === 'tries') return { error: 'tries' as const }
        if (row.closed_at) return { error: 'invalid' as const }
        const code = body.code.trim()
        if (!/^\d{6}$/.test(code)) return { error: 'invalid' as const }
        if (!same(codeHash(row.id, code), row.code_hash)) {
          const tries = row.tries + 1
          const dead = tries >= MAX_CODE_TRIES
          await tx.query(`update identity_sign_ins set tries = $2, closed_at = $3, closed_reason = $4 where id = $1`, [row.id, tries, dead ? now : null, dead ? 'tries' : null])
          return { error: dead ? ('tries' as const) : ('invalid' as const) }
        }
      }
      await tx.query(`update identity_sign_ins set closed_at = $2, closed_reason = 'used' where id = $1`, [row.id, now])
      await tx.query(`insert into identity_accounts (id, email, created_at) values ($1, $2, $3) on conflict (email) do nothing`, [newId('acct', now.getTime()), row.email, now])
      const account = (await tx.query<{ id: AccountId; email: string }>(`select id, email from identity_accounts where email = $1`, [row.email])).rows[0]
      if (!account) throw new Error('The account was not saved.')
      const token = randomBytes(32).toString('base64url')
      await tx.query(`insert into identity_sessions (token_hash, account_id, created_at, expires_at, extended_at) values ($1, $2, $3, $4, $3)`, [
        sha256(token),
        account.id,
        now,
        new Date(now.getTime() + SESSION_TTL),
      ])
      return { account, token, signInId: row.id }
    })
    if ('error' in outcome) {
      log.info('identity.verify_refused', { reason: outcome.error, method: 'token' in body ? 'link' : 'code' })
      throw outcome.error === 'tries' ? tooManyTries() : invalidCode()
    }
    setSessionCookie(c, outcome.token)
    log.info('identity.signed_in', { accountId: outcome.account.id, signInId: outcome.signInId, method: 'token' in body ? 'link' : 'code' })
    return c.json({ account: { id: outcome.account.id, email: outcome.account.email } })
  }

  async function requireAccount(c: Context<Env>): Promise<AccountId> {
    const token = readSessionToken(c)
    if (!token) throw unauthenticated()
    const now = clock.now()
    const hash = sha256(token)
    const row = (await db.query<{ account_id: AccountId; extended_at: Date }>(`select account_id, extended_at from identity_sessions where token_hash = $1 and expires_at > $2`, [hash, now])).rows[0]
    if (!row) throw unauthenticated()
    if (now.getTime() - row.extended_at.getTime() >= SESSION_EXTEND_AFTER) {
      await db.query(`update identity_sessions set expires_at = $2, extended_at = $3 where token_hash = $1`, [hash, new Date(now.getTime() + SESSION_TTL), now])
      setSessionCookie(c, token)
    }
    return row.account_id
  }

  async function session(c: Context<Env>) {
    const accountId = await requireAccount(c)
    const account = (await db.query<Account>(`select id, email from identity_accounts where id = $1`, [accountId])).rows[0]
    if (!account) throw unauthenticated()
    return c.json({ account: { id: account.id, email: account.email } })
  }

  async function signOut(c: Context<Env>) {
    const token = readSessionToken(c)
    if (token) await db.query(`delete from identity_sessions where token_hash = $1`, [sha256(token)])
    deleteCookie(c, COOKIE, { prefix: 'host', httpOnly: true, secure: true, sameSite: 'Lax', path: '/' })
    return c.body(null, 204)
  }

  async function accountById(accountId: AccountId): Promise<Account | null> {
    return (await db.query<Account>(`select id, email from identity_accounts where id = $1`, [accountId])).rows[0] ?? null
  }

  async function accountWithEmail(address: string): Promise<Account | null> {
    const parsed = email.safeParse(address)
    if (!parsed.success) return null
    return (await db.query<Account>(`select id, email from identity_accounts where email = $1`, [parsed.data])).rows[0] ?? null
  }

  return {
    requireAccount,
    testSignIn,
    account: accountById,
    accountByEmail: accountWithEmail,
    routes(app) {
      app.post('/auth/start', c => start(c))
      app.post('/auth/verify', c => verify(c))
      app.post('/auth/sign-out', c => signOut(c))
      app.get('/auth/session', c => session(c))
    },
  }
}

export const identity: Module<IdentityHandle> = {
  name: 'identity',
  migrations: new URL('./migrations/', import.meta.url),
  start: platform => createIdentity(platform),
}
