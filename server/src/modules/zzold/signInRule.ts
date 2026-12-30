import type { Context } from 'hono'
import type { Env, Platform } from '../../platform/index.ts'
import { readFamilyMark } from './familyTag.ts'
import { liveSessions, readSessionToken } from './session.ts'
import { sha256 } from './secrets.ts'

export type SignInRule = 'anywhere' | 'nobody' | { since: Date; family: string | null }
export type SignInMade = { signedInAt: Date; signedInOrigin: string | null; mark: string | null }

export type MadeRow = { signed_in_at: Date; signed_in_origin: string | null; family_mark: Buffer | null }
export const MADE = `coalesce(s.signed_in_at, s.created_at) as signed_in_at, s.signed_in_origin, s.family_mark`
export const madeOf = (row: MadeRow): SignInMade => ({ signedInAt: row.signed_in_at, signedInOrigin: row.signed_in_origin, mark: row.family_mark?.toString('hex') ?? null })

export type Connection = { ended: AbortSignal; close: () => void }

const HEADER = 'x-legan-sign-in'
const CLOCKS_APART_MS = 5_000
const BEAT_MS = 15_000

export function createSignInRule({ config, db, clock, log, every }: Platform) {
  const open = new Set<{ since: number; openedAt: number; session: string | null; end: AbortController }>()
  const recorded = new Set<number>()

  async function latest(): Promise<number | null> {
    return (await db.query<{ since: Date | null }>(`select max(since) as since from identity_switches`)).rows[0]?.since?.getTime() ?? null
  }

  function endOpenedBefore(since: number) {
    for (const entry of open) if (entry.since < since) entry.end.abort()
  }

  async function read(c: Context<Env>): Promise<SignInRule> {
    if (!config.edgeSecret) return 'anywhere'
    const said = c.req.header(HEADER)
    if (said === 'anywhere') return said
    if (said === undefined) return (await latest()) === null ? 'anywhere' : 'nobody'
    const now = clock.now()
    const since = Number(/^site;since=(\d{1,15})$/.exec(said)?.[1] ?? Infinity)
    if (since > now.getTime() + CLOCKS_APART_MS) return 'nobody'
    if (!recorded.has(since)) {
      await db.query(`insert into identity_switches (since, seen_at) values ($1, $2) on conflict (since) do nothing`, [new Date(since), now])
      recorded.add(since)
    }
    endOpenedBefore(since)
    const { mark, unclear } = readFamilyMark(c)
    if (unclear) log.warn('identity.family_unclear')
    return { since: new Date(since), family: mark }
  }

  const rules = new WeakMap<Request, Promise<SignInRule>>()
  function of(c: Context<Env>): Promise<SignInRule> {
    const known = rules.get(c.req.raw)
    if (known) return known
    const rule = read(c)
    rules.set(c.req.raw, rule)
    return rule
  }

  const stands = (rule: SignInRule, made: SignInMade): boolean => {
    if (typeof rule === 'string') return rule === 'anywhere'
    return made.signedInOrigin === config.siteOrigin && made.signedInAt > rule.since && made.mark !== null
  }

  const counts = (rule: SignInRule, made: SignInMade): boolean => stands(rule, made) && (typeof rule === 'string' || made.mark === rule.family)

  function endConnections(tokenHashes: Iterable<string>) {
    const ended = new Set(tokenHashes)
    for (const entry of open) if (entry.session && ended.has(entry.session)) entry.end.abort()
  }

  async function connection(c: Context<Env>): Promise<Connection> {
    const rule = await of(c)
    const token = readSessionToken(c)
    const entry = { since: typeof rule === 'object' ? rule.since.getTime() : 0, openedAt: clock.now().getTime(), session: token && sha256(token).toString('hex'), end: new AbortController() }
    const forget = () => void open.delete(entry)
    open.add(entry)
    entry.end.signal.addEventListener('abort', forget, { once: true })
    c.req.raw.signal.addEventListener('abort', forget, { once: true })
    if (c.req.raw.signal.aborted) forget()
    return { ended: entry.end.signal, close: forget }
  }

  async function beat() {
    if (!open.size) return
    const since = await latest()
    if (since === null) return
    for (const entry of open) if (entry.since < since && entry.openedAt <= since) entry.end.abort()
    const held = [...open].filter(entry => entry.since > 0 && entry.session).map(entry => entry.session ?? '')
    if (!held.length) return
    const live = await liveSessions(db, held, clock.now())
    endConnections(held.filter(session => !live.has(session)))
  }
  every(BEAT_MS, beat)

  return { of, stands, counts, connection, endConnections }
}

export type SignInRules = ReturnType<typeof createSignInRule>
