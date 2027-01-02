import type { Context, Hono } from 'hono'
import { z } from 'zod'
import { HttpError, newId, type AccountId, type Env, type ErrorBody, type Platform } from '../../platform/index.ts'
import { CODE_TTL, MAIL_LIMITS, codeHash, isSpent, newCode, retryAfter, tryCode } from './codes.ts'
import { confirmMail } from './signInMail.ts'

const HOUR = 60 * 60_000
const CONFIRMED_FOR_MS = HOUR

type Asker = { accountId: AccountId; hash: Buffer }
type Row = { id: string; code_hash: Buffer; tries: number; created_at: Date; expires_at: Date; sent_at: Date | null; used_at: Date | null }

const verifyBody = z.object({ code: z.string().max(32) }).strict()

const REFUSED = {
  invalid: () => new HttpError(400, 'auth_code_invalid', 'That code is wrong, used or expired. Check the newest email, or ask for a new code.'),
  tries: () => new HttpError(400, 'auth_too_many_tries', 'Too many wrong codes. Ask for a new code.'),
  ended: () => new HttpError(401, 'unauthenticated', 'Sign in to continue.'),
}

const inWords = (seconds: number): string => {
  const [n, unit] = seconds < 60 ? [seconds, 'second'] : [Math.ceil(seconds / 60), 'minute']
  return `${n} ${unit}${n === 1 ? '' : 's'}`
}

export function hiddenAddress(address: string): string {
  return `${String.fromCodePoint(address.codePointAt(0) ?? 0x2026)}…${address.slice(address.lastIndexOf('@'))}`
}

export function createConfirm({ db, clock, log, mail }: Platform, signedInAs: (c: Context<Env>) => Promise<Asker>) {
  async function isLately({ hash }: Asker): Promise<boolean> {
    const now = clock.now()
    const { rows: [row] } = await db.query<{ at: Date }>(
      'select greatest(coalesce(signed_in_at, created_at), confirmed_at) as at from identity_sessions where token_hash = $1 and expires_at > $2',
      [hash, now],
    )
    if (!row) throw REFUSED.ended()
    return now.getTime() - row.at.getTime() < CONFIRMED_FOR_MS
  }

  async function start(c: Context<Env>) {
    const asker = await signedInAs(c)
    c.header('cache-control', 'no-store')
    if (await isLately(asker)) return c.json({ confirmed: true })
    const now = clock.now()
    const code = newCode()
    const id = newId('confirm', now.getTime())
    const asked = await db.tx(async tx => {
      await tx.query('select pg_advisory_xact_lock(hashtextextended($1, 0))', [`identity:confirm:${asker.accountId}`])
      const { rows: [account] } = await tx.query<{ email: string }>('select email from identity_accounts where id = $1', [asker.accountId])
      if (!account) throw REFUSED.ended()
      const { rows } = await tx.query<Row & { session_hash: Buffer }>(
        'select * from identity_confirmations where account_id = $1 and created_at > $2 order by created_at desc, id desc',
        [asker.accountId, new Date(now.getTime() - HOUR)],
      )
      const wait = retryAfter(rows.map(row => row.created_at), MAIL_LIMITS, now.getTime())
      const open = rows.find(row => row.sent_at && row.session_hash.equals(asker.hash))
      const works = !!open && !open.used_at && open.expires_at > now && !isSpent(open.tries)
      if (!wait) {
        await tx.query('insert into identity_confirmations (id, account_id, session_hash, code_hash, created_at, expires_at) values ($1, $2, $3, $4, $5, $6)', [
          id, asker.accountId, asker.hash, codeHash(id, code), now, new Date(now.getTime() + CODE_TTL),
        ])
      }
      return { email: account.email, wait, works }
    })
    const to = hiddenAddress(asked.email)
    if (asked.wait) {
      log.info('identity.confirm_limited', { accountId: asker.accountId, retryAfter: asked.wait })
      if (asked.works) return c.json({ confirmed: false, to, sent: false, wait: asked.wait })
      const body: ErrorBody = { error: { code: 'auth_rate_limited', message: `Too many emails with a code. Try again in ${inWords(asked.wait)}.` } }
      return c.json(body, 429, { 'retry-after': String(asked.wait) })
    }
    try {
      await mail.send({ ...confirmMail(asked.email, code), idempotencyKey: id })
    } catch (error) {
      log.error('identity.confirm_mail_failed', { confirmationId: id, error })
      throw new HttpError(503, 'mail_failed', 'We could not send the email with the code. Try again in a minute.')
    }
    const opened = () => db.query('update identity_confirmations set sent_at = $2 where id = $1', [id, clock.now()])
    await opened().catch(opened)
    log.info('identity.confirm_sent', { accountId: asker.accountId, confirmationId: id })
    return c.json({ confirmed: false, to, sent: true, wait: retryAfter([now], MAIL_LIMITS, clock.now().getTime()) })
  }

  async function verify(c: Context<Env>) {
    const asker = await signedInAs(c)
    const { code } = verifyBody.parse(await c.req.json())
    if (await isLately(asker)) return c.body(null, 204)
    const now = clock.now()
    const refused = await db.tx(async (tx): Promise<keyof typeof REFUSED | null> => {
      const { rows: [row] } = await tx.query<Row>(
        'select * from identity_confirmations where session_hash = $1 and account_id = $2 and sent_at is not null order by created_at desc, id desc limit 1 for update',
        [asker.hash, asker.accountId],
      )
      if (!row || row.used_at || row.expires_at <= now) return 'invalid'
      const tried = tryCode(row, code)
      if (tried === 'wrong' || tried === 'last_wrong') await tx.query('update identity_confirmations set tries = tries + 1 where id = $1', [row.id])
      if (tried !== 'right') return tried === 'spent' || tried === 'last_wrong' ? 'tries' : 'invalid'
      const confirmed = await tx.query('update identity_sessions set confirmed_at = $2 where token_hash = $1 and expires_at > $2', [asker.hash, now])
      if (!confirmed.rowCount) return 'ended'
      await tx.query('update identity_confirmations set used_at = $2 where id = $1', [row.id, now])
      return null
    })
    if (refused && !(await isLately(asker))) {
      log.info('identity.confirm_refused', { accountId: asker.accountId, reason: refused })
      throw REFUSED[refused]()
    }
    log.info('identity.confirmed', { accountId: asker.accountId })
    return c.body(null, 204)
  }

  return {
    lately: async (c: Context<Env>) => isLately(await signedInAs(c)),
    routes(app: Hono<Env>) {
      app.post('/auth/confirm', c => start(c))
      app.post('/auth/confirm/verify', c => verify(c))
    },
  }
}
