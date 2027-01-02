import type { Context, Hono } from 'hono'
import { getCookie, setCookie } from 'hono/cookie'
import type { AccountId, Env, Platform } from '../../platform/index.ts'
import { checkSlug } from './address.ts'
import { asToken, newToken, sha256 } from './secrets.ts'
import { endLinkedSessions, endUncounted, joinFamily, lockSessions, openSession, readSessionToken, readSignedOut, setSessionCookie, setSignedOut } from './session.ts'
import { MADE, madeOf, type MadeRow, type SignInRules } from './signInRule.ts'

const HANDOVER_COOKIE = 'legan_handover'
const HANDOVER_COOKIE_SECONDS = 120
const HANDOVER_TTL = 60_000
const MAX_ROUNDS = 3
const LIMIT = { window: 60_000, max: 20 }
const ROUTE = '/auth/handover'
const WAITING_PAGE = '<!doctype html><title>Legan</title>'

const isConsent = (next: string | undefined): next is `/oauth/authorize?ask=${string}` => next !== undefined && /^\/oauth\/authorize\?ask=[A-Za-z0-9_-]{43}$/.test(next)

export function safeNext(next: string | undefined, origin: string): string | null {
  if (isConsent(next)) return next
  if (!next?.startsWith('/') || next.startsWith('//') || next.includes('\\') || !URL.canParse(next, origin)) return null
  const url = new URL(next, origin)
  const first = url.pathname.split('/')[1] ?? ''
  if (url.origin !== origin || (first !== 'app' && checkSlug(first))) return null
  return url.pathname + url.search + url.hash
}

const fromElsewhere = (c: Context<Env>) => c.req.header('sec-fetch-site') === 'cross-site'

const navigates = (c: Context<Env>) => c.req.method === 'GET' && [undefined, 'document'].includes(c.req.header('sec-fetch-dest'))

const withNext = (path: string, next: string | null) => (next ? `${path}${path.includes('?') ? '&' : '?'}next=${encodeURIComponent(next)}` : path)

export type Goal = { app: string | null; next: string | null }

export const onward = ({ app, next }: Goal): string => withNext(app ? `/login?open&app=${app}` : '/login?open', next)

type Round = { secret: string; round: number }

function setRound(c: Context<Env>, { secret, round }: Round): void {
  setCookie(c, HANDOVER_COOKIE, `${secret}.${round}`, { prefix: 'host', httpOnly: true, secure: true, sameSite: 'Lax', path: '/', maxAge: HANDOVER_COOKIE_SECONDS })
}

function readRound(c: Context<Env>): Round | null {
  const [secret, round] = getCookie(c, HANDOVER_COOKIE, 'host')?.split('.') ?? []
  const known = asToken(secret)
  return known && /^\d{1,2}$/.test(round ?? '') ? { secret: known, round: Number(round) } : null
}

export function startCountAgain(c: Context<Env>): void {
  const held = readRound(c)
  if (held?.round) setRound(c, { ...held, round: 0 })
}

export function createHandover({ config, db, clock, log }: Platform, rules: SignInRules, forget: (tokenHashes: Buffer[]) => void) {
  const hub = config.siteOrigin
  const apps = new Map(Object.entries(config.apps))
  const nameOf = (origin: string | null) => [...apps].find(([, known]) => known === origin)?.[0] ?? null

  function reachedAt(c: Context<Env>): string | null {
    const named = config.edgeSecret ? c.req.header('x-legan-origin') : undefined
    return named !== undefined && (named === hub || nameOf(named)) ? named : null
  }

  function goal(app: string | undefined, next: string | undefined): Goal | null {
    const origin = app === undefined ? undefined : apps.get(app)
    if (app !== undefined && origin) return { app, next: safeNext(next, origin) }
    return isConsent(next) ? { app: null, next } : null
  }

  const goalOf = (c: Context<Env>) => goal(c.req.query('app'), c.req.query('next'))

  function toFallback(c: Context<Env>, origin: string | null) {
    return c.redirect((origin ?? '') + withNext('/login?here', safeNext(c.req.query('next'), origin ?? hub)))
  }

  async function signedIn(c: Context<Env>): Promise<Buffer | null> {
    const token = readSessionToken(c)
    if (!token) return null
    const hash = sha256(token)
    const row = (await db.query<MadeRow>(`select ${MADE} from identity_sessions s where s.token_hash = $1 and s.expires_at > $2`, [hash, clock.now()])).rows[0]
    return row && rules.counts(await rules.of(c), madeOf(row)) ? hash : null
  }

  const HAS_WORKSPACE = `(exists (select 1 from identity_workspaces w where w.account_id = s.account_id)
    or exists (select 1 from identity_members m join identity_workspaces w on w.account_id = m.account_id where m.person_id = s.account_id and m.role <> 'Guest'))`

  async function begin(c: Context<Env>) {
    const here = reachedAt(c)
    const app = nameOf(here)
    if (!here || !app || !navigates(c)) return toFallback(c, here)
    const next = safeNext(c.req.query('next'), here)
    const held = readRound(c)
    const standing = await signedIn(c)
    const placed = standing && (await db.query(`select 1 from identity_sessions s where s.token_hash = $1 and ${HAS_WORKSPACE}`, [standing])).rowCount > 0
    if (placed) {
      if (!next) {
        if (held && held.round >= MAX_ROUNDS) {
          log.warn('identity.handover_stopped')
          return toFallback(c, here)
        }
        const { secret, round } = held ?? { secret: newToken(), round: 0 }
        setRound(c, { secret, round: round + 1 })
      }
      return c.redirect(here + (next ?? '/'))
    }
    if (held && held.round >= MAX_ROUNDS) {
      log.warn('identity.handover_stopped')
      return toFallback(c, here)
    }
    const { secret, round } = held ?? { secret: newToken(), round: 0 }
    setRound(c, { secret, round })
    const issueUrl = hub + withNext(`/api${ROUTE}/issue?app=${app}&challenge=${sha256(secret).toString('base64url')}`, next)
    if (!fromElsewhere(c)) return c.redirect(issueUrl)
    c.header('content-security-policy', "default-src 'none'; frame-ancestors 'none'")
    c.header('refresh', `0; url=${issueUrl}`)
    return c.html(WAITING_PAGE)
  }

  async function issue(c: Context<Env>) {
    const here = reachedAt(c)
    const asked = goalOf(c)
    const to = asked?.app && apps.get(asked.app)
    if (here !== hub || !to) return toFallback(c, here)
    const challenge = asToken(c.req.query('challenge'))
    if (!challenge || !navigates(c) || fromElsewhere(c)) return toFallback(c, to)
    const source = await signedIn(c)
    const now = clock.now()
    const token = newToken()
    const outcome = await db.tx(async tx => {
      const owner = source && (await tx.query<{ account_id: AccountId }>(`select s.account_id from identity_sessions s where s.token_hash = $1 and ${HAS_WORKSPACE}`, [source])).rows[0]
      if (!owner) return 'signed_out'
      await lockSessions(tx, owner.account_id)
      const made = await tx.query(
        `insert into identity_handovers (token_hash, account_id, source_hash, target, challenge, created_at, expires_at)
         select $1, account_id, token_hash, $3, $4, $5, $6 from identity_sessions
         where token_hash = $2 and expires_at > $5
           and (select count(*) from identity_handovers where source_hash = $2 and created_at > $7) < $8`,
        [sha256(token), source, to, Buffer.from(challenge, 'base64url'), now, new Date(now.getTime() + HANDOVER_TTL), new Date(now.getTime() - LIMIT.window), LIMIT.max],
      )
      return made.rowCount === 1 ? 'issued' : 'limited'
    })
    log.info(`identity.handover_${outcome}`)
    if (outcome === 'signed_out') return c.redirect(hub + withNext(`/login?app=${asked.app}`, asked.next))
    return outcome === 'issued' ? c.redirect(to + withNext(`/api${ROUTE}/finish?token=${token}`, asked.next)) : toFallback(c, to)
  }

  type Redeemed = { session: string } | { older: Buffer[] } | null
  async function redeem(tokenHash: Buffer, challenge: Buffer | null, here: string | null, signedOutAt: Date | null, since: Date, now: Date): Promise<Redeemed> {
    return db.tx(async tx => {
      const owner = (await tx.query<{ account_id: AccountId }>(`select account_id from identity_handovers where token_hash = $1`, [tokenHash])).rows[0]
      if (!owner) return null
      await lockSessions(tx, owner.account_id)
      const source = (
        await tx.query<{ source_hash: Buffer; signed_in_at: Date; signed_in_origin: string | null; older: boolean }>(
          `update identity_handovers h set used_at = $2 from identity_sessions s
           where h.token_hash = $1 and h.used_at is null and h.expires_at > $2 and h.target = $3 and h.challenge = $4
             and s.token_hash = h.source_hash and s.expires_at > $2
           returning h.source_hash, coalesce(s.signed_in_at, s.created_at) as signed_in_at, s.signed_in_origin,
             coalesce(coalesce(s.signed_in_at, s.created_at) <= $5::timestamptz, false) as older`,
          [tokenHash, now, here, challenge, signedOutAt],
        )
      ).rows[0]
      if (!source) {
        await tx.query(`update identity_handovers set used_at = $2 where token_hash = $1 and used_at is null`, [tokenHash, now])
        return null
      }
      if (source.older) return { older: [...(await endLinkedSessions(tx, source.source_hash, null)), ...(await endUncounted(tx, owner.account_id, hub, since))] }
      const family = await joinFamily(tx, source.source_hash, now)
      if (!family) return null
      const made = { signedInAt: source.signed_in_at, signedInOrigin: source.signed_in_origin }
      return { session: await openSession(tx, owner.account_id, now, made, family) }
    })
  }

  async function finish(c: Context<Env>) {
    const rule = await rules.of(c)
    if (typeof rule !== 'object') return toFallback(c, reachedAt(c))
    const here = reachedAt(c)
    const next = here && safeNext(c.req.query('next'), here)
    const token = asToken(c.req.query('token'))
    const held = fromElsewhere(c) ? null : readRound(c)
    const standing = !fromElsewhere(c) && (await signedIn(c)) !== null
    if (held && !standing) setRound(c, { ...held, round: held.round + 1 })
    const now = clock.now()
    const mark = readSignedOut(c, now)
    if (mark === 'broken') setSignedOut(c, now)
    const made = token && (await redeem(sha256(token), held && !standing ? sha256(held.secret) : null, here, mark === 'broken' ? now : mark, rule.since, now))
    if (made && 'older' in made) {
      forget(made.older)
      log.info('identity.handover_older')
      return c.redirect((here ?? '') + withNext('/login', next))
    }
    log.info(made ? 'identity.handover_finished' : 'identity.handover_refused')
    if (!here || (!made && !standing)) return toFallback(c, here)
    if (made) setSessionCookie(c, made.session)
    return c.redirect(here + (next ?? '/'))
  }

  const step = (answer: (c: Context<Env>) => Promise<Response>, back = reachedAt) => async (c: Context<Env>) => {
    c.header('cache-control', 'no-store')
    c.header('referrer-policy', 'no-referrer')
    try {
      if (typeof (await rules.of(c)) !== 'object') return toFallback(c, reachedAt(c))
      return await answer(c)
    } catch (error) {
      log.error('identity.handover_failed', { error })
      return toFallback(c, back(c))
    }
  }

  return {
    reachedAt,
    goal,
    routes(app: Hono<Env>) {
      app.get(`${ROUTE}/begin`, step(begin))
      app.get(`${ROUTE}/issue`, step(issue, c => apps.get(goalOf(c)?.app ?? '') ?? reachedAt(c)))
      app.get(`${ROUTE}/finish`, step(finish))
    },
  }
}
