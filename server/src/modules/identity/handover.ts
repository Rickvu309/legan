import type { Context, Hono } from 'hono'
import { getCookie, setCookie } from 'hono/cookie'
import { newId, type AccountId, type Env, type Platform } from '../../platform/index.ts'
import { checkSlug } from './address.ts'
import { asToken, lockSessions, newToken, openSession, readSessionToken, readSignedOut, setSessionCookie, setSignedOut, sha256 } from './session.ts'

const HANDOVER_COOKIE = 'legan_handover'
const HANDOVER_COOKIE_SECONDS = 120
const HANDOVER_TTL = 60_000
const LIMIT = { window: 60_000, max: 5 }
const ROUTE = '/auth/handover'
const WAITING_PAGE = '<!doctype html><title>Legan</title>'

export function safeNext(next: string | undefined, origin: string): string | null {
  if (!next?.startsWith('/') || next.startsWith('//') || next.includes('\\') || !URL.canParse(next, origin)) return null
  const url = new URL(next, origin)
  const first = url.pathname.split('/')[1] ?? ''
  if (url.origin !== origin || (first !== 'app' && checkSlug(first))) return null
  return url.pathname + url.search + url.hash
}

const fromElsewhere = (c: Context<Env>) => c.req.header('sec-fetch-site') === 'cross-site'

const navigates = (c: Context<Env>) => c.req.method === 'GET' && [undefined, 'document'].includes(c.req.header('sec-fetch-dest'))

export function handoverRoutes(app: Hono<Env>, { config, db, clock, log }: Platform): void {
  const trusted = [...new Set([config.siteOrigin, config.taskOrigin])]
  const trustedOrigin = (origin: string | undefined) => trusted.find(known => known === origin) ?? null
  const reachedAt = (c: Context<Env>) => (config.edgeSecret ? trustedOrigin(c.req.header('x-legan-origin')) : null)

  const splitIsOn = (c: Context<Env>) => config.edgeSecret !== null && /^site(;|$)/.test(c.req.header('x-legan-sign-in') ?? '')

  const askedBy = (c: Context<Env>) => {
    const asker = trustedOrigin(c.req.query('to'))
    return asker === reachedAt(c) ? null : asker
  }

  function toLogin(c: Context<Env>, origin: string | null) {
    const next = safeNext(c.req.query('next'), origin ?? config.siteOrigin)
    return c.redirect(`${origin ?? ''}/login?here${next ? `&next=${encodeURIComponent(next)}` : ''}`)
  }

  function handoverUrl(c: Context<Env>, origin: string, step: 'issue' | 'finish', query: Record<string, string>): string {
    const url = new URL(`/api${ROUTE}/${step}`, origin)
    for (const [name, value] of Object.entries(query)) url.searchParams.set(name, value)
    const next = safeNext(c.req.query('next'), origin)
    if (next) url.searchParams.set('next', next)
    return url.toString()
  }

  async function signedIn(c: Context<Env>): Promise<boolean> {
    const token = readSessionToken(c)
    if (!token) return false
    return (await db.query(`select 1 from identity_sessions where token_hash = $1 and expires_at > $2`, [sha256(token), clock.now()])).rows.length > 0
  }

  async function begin(c: Context<Env>) {
    const here = reachedAt(c)
    const other = trusted.find(origin => origin !== here)
    if (!here || !other || !navigates(c) || getCookie(c, HANDOVER_COOKIE, 'host') !== undefined || (await signedIn(c))) return toLogin(c, here)
    const secret = newToken()
    setCookie(c, HANDOVER_COOKIE, secret, { prefix: 'host', httpOnly: true, secure: true, sameSite: 'Lax', path: '/', maxAge: HANDOVER_COOKIE_SECONDS })
    const issueUrl = handoverUrl(c, other, 'issue', { to: here, challenge: sha256(secret).toString('base64url') })
    if (!fromElsewhere(c)) return c.redirect(issueUrl)
    c.header('content-security-policy', "default-src 'none'; frame-ancestors 'none'")
    c.header('refresh', `0; url=${issueUrl}`)
    return c.html(WAITING_PAGE)
  }

  async function issue(c: Context<Env>) {
    const here = reachedAt(c)
    const to = askedBy(c)
    if (!here || !to) return toLogin(c, here)
    const challenge = asToken(c.req.query('challenge'))
    const session = readSessionToken(c)
    if (!challenge || !session || !navigates(c) || fromElsewhere(c)) return toLogin(c, to)
    const now = clock.now()
    const source = sha256(session)
    const token = newToken()
    const issued = await db.tx(async tx => {
      const owner = (await tx.query<{ account_id: AccountId }>(`select account_id from identity_sessions where token_hash = $1`, [source])).rows[0]
      if (!owner) return false
      await lockSessions(tx, owner.account_id)
      const made = await tx.query(
        `insert into identity_handovers (token_hash, account_id, source_hash, target, challenge, created_at, expires_at)
         select $1, account_id, token_hash, $3, $4, $5, $6 from identity_sessions
         where token_hash = $2 and expires_at > $5
           and (select count(*) from identity_handovers where source_hash = $2 and created_at > $7) < $8`,
        [sha256(token), source, to, Buffer.from(challenge, 'base64url'), now, new Date(now.getTime() + HANDOVER_TTL), new Date(now.getTime() - LIMIT.window), LIMIT.max],
      )
      return made.rowCount === 1
    })
    log.info(issued ? 'identity.handover_issued' : 'identity.handover_not_issued')
    return issued ? c.redirect(handoverUrl(c, to, 'finish', { token })) : toLogin(c, to)
  }

  async function redeem(tokenHash: Buffer, challenge: Buffer | null, here: string | null, signedOutAt: Date | null, now: Date): Promise<string | null> {
    return db.tx(async tx => {
      const owner = (await tx.query<{ account_id: AccountId }>(`select account_id from identity_handovers where token_hash = $1`, [tokenHash])).rows[0]
      if (!owner) return null
      await lockSessions(tx, owner.account_id)
      const used = (
        await tx.query<{ source_hash: Buffer }>(
          `update identity_handovers h set used_at = $2 from identity_sessions s
           where h.token_hash = $1 and h.used_at is null and h.expires_at > $2 and h.target = $3 and h.challenge = $4
             and s.token_hash = h.source_hash and s.expires_at > $2
             and ($5::timestamptz is null or coalesce(s.signed_in_at, s.created_at) > $5)
           returning h.source_hash`,
          [tokenHash, now, here, challenge, signedOutAt],
        )
      ).rows[0]
      if (!used) {
        await tx.query(`update identity_handovers set used_at = $2 where token_hash = $1 and used_at is null`, [tokenHash, now])
        return null
      }
      const source = (
        await tx.query<{ link_id: string; signed_in_at: Date }>(`update identity_sessions set link_id = coalesce(link_id, $2) where token_hash = $1 returning link_id, coalesce(signed_in_at, created_at) as signed_in_at`, [
          used.source_hash,
          newId('link', now.getTime()),
        ])
      ).rows[0]
      return source ? openSession(tx, owner.account_id, now, { linkId: source.link_id, signedInAt: source.signed_in_at }) : null
    })
  }

  async function finish(c: Context<Env>) {
    const here = reachedAt(c)
    const token = asToken(c.req.query('token'))
    const secret = fromElsewhere(c) ? null : asToken(getCookie(c, HANDOVER_COOKIE, 'host'))
    const standing = !fromElsewhere(c) && (await signedIn(c))
    const now = clock.now()
    const signedOut = readSignedOut(c, now)
    if (signedOut === 'broken') setSignedOut(c, now)
    const allowed = secret && !standing && signedOut !== 'broken'
    const session = token && (await redeem(sha256(token), allowed ? sha256(secret) : null, here, signedOut === 'broken' ? null : signedOut, now))
    log.info(session ? 'identity.handover_finished' : 'identity.handover_refused')
    if (!here || (!session && !standing)) return toLogin(c, here)
    if (session) setSessionCookie(c, session)
    const next = safeNext(c.req.query('next'), here)
    if (!next) return toLogin(c, here)
    return c.redirect(here + (next.includes('#') ? next : next + '#'))
  }

  const step = (answer: (c: Context<Env>) => Promise<Response>, back = reachedAt) => async (c: Context<Env>) => {
    c.header('cache-control', 'no-store')
    c.header('referrer-policy', 'no-referrer')
    if (!splitIsOn(c)) return toLogin(c, reachedAt(c))
    try {
      return await answer(c)
    } catch (error) {
      log.error('identity.handover_failed', { error })
      return toLogin(c, back(c))
    }
  }

  app.get(`${ROUTE}/begin`, step(begin))
  app.get(`${ROUTE}/issue`, step(issue, c => askedBy(c) ?? reachedAt(c)))
  app.get(`${ROUTE}/finish`, step(finish))
}
